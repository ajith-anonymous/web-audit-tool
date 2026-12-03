import { isIP } from "node:net";
import { chromium, type Browser, type BrowserContext, type Page, type Route } from "playwright";
import { logger } from "../lib/logger.js";
import { isBlockedAddress, isBlockedHostname, type Resolver } from "../services/urlSafety.js";

export const MOBILE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
} as const;
export const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false } as const;

export async function launchBrowser(proxy: string): Promise<Browser> {
  return chromium.launch({
    headless: true,
    ...(proxy ? { proxy: { server: proxy } } : {}),
    // Small containers (e.g. Render 512 MB): avoid /dev/shm exhaustion and GPU/extension overhead.
    args: ["--disable-dev-shm-usage", "--disable-gpu", "--disable-extensions", "--mute-audio"],
  });
}

/** Registrable-ish site key: strips a leading "www." so shop.brand.com and brand.com share a site. */
export function siteRoot(hostname: string) {
  return hostname.toLowerCase().replace(/^www\./, "");
}
export function isSameSite(hostname: string, root: string) {
  const h = hostname.toLowerCase();
  return h === root || h.endsWith(`.${root}`);
}

export interface GuardLog {
  blocked: { url: string; reason: string }[];
  /** Redirect hops that pointed somewhere the guard would have refused (detected after the fact). */
  unsafeRedirects: string[];
}

/**
 * Application-level SSRF guard for the crawler's browser context.
 *  - Every request's host must be public (DNS-checked) and use http/https on 80/443.
 *  - Top-level navigations must stay on the audited site; their redirects are followed manually so each hop is checked.
 *  - Sub-resource redirects cannot be intercepted by Playwright; they are detected and logged, and production
 *    deployments must also route the browser through an egress proxy/firewall (CRAWLER_PROXY).
 */
export async function installGuard(context: BrowserContext, root: string, resolver: Resolver, log: GuardLog) {
  const decisions = new Map<string, Promise<string | null>>();

  const checkHost = (url: URL): Promise<string | null> => {
    const key = `${url.protocol}//${url.host}`;
    let d = decisions.get(key);
    if (!d) {
      d = (async () => {
        if (url.protocol !== "http:" && url.protocol !== "https:") return "scheme";
        if (url.port && url.port !== "80" && url.port !== "443") return "port";
        const host = url.hostname.replace(/^\[|\]$/g, "");
        if (isIP(host)) return isBlockedAddress(host) ? "private-ip" : null;
        if (isBlockedHostname(host)) return "blocked-hostname";
        try {
          const addrs = await resolver(host);
          return addrs.length === 0 || addrs.some(isBlockedAddress) ? "private-dns" : null;
        } catch {
          return "dns-failed";
        }
      })();
      decisions.set(key, d);
    }
    return d;
  };

  const refuse = (route: Route, url: string, reason: string) => {
    log.blocked.push({ url: url.slice(0, 300), reason });
    return route.abort("blockedbyclient");
  };

  await context.route("**/*", async (route) => {
    const req = route.request();
    const urlStr = req.url();
    if (urlStr.startsWith("data:") || urlStr.startsWith("blob:")) return route.continue();
    // Video/audio files are never needed for the checks (video *elements* are still counted) and cost lots of memory.
    if (req.resourceType() === "media") return route.abort("blockedbyclient");
    let url: URL;
    try {
      url = new URL(urlStr);
    } catch {
      return refuse(route, urlStr, "bad-url");
    }
    const reason = await checkHost(url);
    if (reason) return refuse(route, urlStr, reason);

    // Service-worker and worker requests have no frame; they're sub-resources for our purposes.
    let frame: import("playwright").Frame | null = null;
    try {
      frame = req.frame();
    } catch {
      frame = null;
    }
    const isTopNav = frame !== null && req.isNavigationRequest() && frame.parentFrame() === null;
    if (!isTopNav || !frame) return route.continue();

    if (!isSameSite(url.hostname, root)) return refuse(route, urlStr, "off-site-navigation");
    // Fetch the document ourselves without following redirects so every hop is validated.
    try {
      const resp = await route.fetch({ maxRedirects: 0, timeout: 30_000 });
      const status = resp.status();
      if (status >= 300 && status < 400 && resp.headers()["location"]) {
        const next = new URL(resp.headers()["location"]!, urlStr);
        const nextReason = (await checkHost(next)) ?? (isSameSite(next.hostname, root) ? null : "off-site-redirect");
        if (nextReason) return refuse(route, next.toString(), nextReason);
        // Hand the redirect to the page: abort this hop and navigate to the validated target.
        pendingRedirects.set(frame.page(), next.toString());
        return route.abort("aborted");
      }
      return route.fulfill({ response: resp });
    } catch (err) {
      logger.debug("guarded fetch failed", { url: urlStr, err });
      return route.abort("failed");
    }
  });

  await context.routeWebSocket(/.*/, async (ws) => {
    const url = new URL(ws.url());
    const reason = await checkHost(new URL(url.toString().replace(/^ws/, "http")));
    if (reason) {
      log.blocked.push({ url: ws.url().slice(0, 300), reason });
      return ws.close();
    }
    ws.connectToServer();
  });

  context.on("response", async (resp) => {
    const prev = resp.request().redirectedFrom();
    if (!prev) return;
    const reason = await checkHost(new URL(resp.url())).catch(() => "unknown");
    if (reason) log.unsafeRedirects.push(resp.url().slice(0, 300));
  });
}

const pendingRedirects = new WeakMap<Page, string>();

export interface PageDiagnostics {
  consoleErrors: string[];
  pageErrors: string[];
  failedRequests: { url: string; status: number | null; error: string | null; resourceType: string }[];
}

export function attachDiagnostics(page: Page): PageDiagnostics {
  const d: PageDiagnostics = { consoleErrors: [], pageErrors: [], failedRequests: [] };
  page.on("console", (m) => {
    if (m.type() === "error" && d.consoleErrors.length < 50) d.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => {
    if (d.pageErrors.length < 50) d.pageErrors.push(e.message.slice(0, 300));
  });
  page.on("requestfailed", (r) => {
    const err = r.failure()?.errorText ?? "failed";
    if (err.includes("ERR_BLOCKED_BY_CLIENT") || err.includes("ERR_ABORTED")) return; // our own guard/aborts
    if (d.failedRequests.length < 100) d.failedRequests.push({ url: r.url().slice(0, 300), status: null, error: err, resourceType: r.resourceType() });
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && d.failedRequests.length < 100) {
      d.failedRequests.push({ url: r.url().slice(0, 300), status: r.status(), error: null, resourceType: r.request().resourceType() });
    }
  });
  return d;
}

export function resetDiagnostics(d: PageDiagnostics) {
  d.consoleErrors.length = 0;
  d.pageErrors.length = 0;
  d.failedRequests.length = 0;
}

export class NavigationError extends Error {
  constructor(
    public readonly code: "timeout" | "blocked" | "http" | "ssl" | "unreachable" | "failed",
    message: string,
    public readonly status: number | null = null,
  ) {
    super(message);
  }
}

/**
 * Navigate with retries, following guard-validated redirects. Returns the HTTP status of the final document.
 */
export async function safeGoto(page: Page, url: string, timeoutMs: number, retries = 1): Promise<number | null> {
  let target = url;
  for (let attempt = 0; ; attempt++) {
    try {
      for (let hop = 0; hop < 6; hop++) {
        pendingRedirects.delete(page);
        let status: number | null = null;
        try {
          const resp = await page.goto(target, { waitUntil: "domcontentloaded", timeout: timeoutMs });
          status = resp?.status() ?? null;
        } catch (err) {
          const next = pendingRedirects.get(page);
          if (next) {
            target = next;
            continue;
          }
          throw err;
        }
        const next = pendingRedirects.get(page);
        if (next && status === null) {
          target = next;
          continue;
        }
        await page.waitForLoadState("load", { timeout: Math.min(15_000, timeoutMs) }).catch(() => {});
        return status;
      }
      throw new NavigationError("failed", "Too many redirects");
    } catch (err) {
      const msg = (err as Error).message ?? String(err);
      const mapped =
        err instanceof NavigationError
          ? err
          : /Timeout/i.test(msg)
            ? new NavigationError("timeout", "The page took too long to load.")
            : /ERR_BLOCKED_BY_CLIENT/.test(msg)
              ? new NavigationError("blocked", "The page redirected somewhere we are not allowed to visit.")
              : /ERR_CERT|SSL|ERR_SSL/i.test(msg)
                ? new NavigationError("ssl", "The website's SSL certificate could not be verified.")
                : /ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_ADDRESS|ERR_TUNNEL/i.test(msg)
                  ? new NavigationError("unreachable", "The website could not be reached.")
                  : new NavigationError("failed", msg.split("\n")[0]!.slice(0, 200));
      if (attempt >= retries || mapped.code === "blocked" || mapped.code === "ssl") throw mapped;
      logger.warn("navigation retry", { url: target, attempt, err: mapped.message });
    }
  }
}

/** After a click that may navigate, follow any guard-validated redirect the click produced. */
export async function settleAfterClick(page: Page, timeoutMs: number) {
  await page.waitForLoadState("domcontentloaded", { timeout: timeoutMs }).catch(() => {});
  await page.waitForTimeout(1500);
  const next = pendingRedirects.get(page);
  if (next) await safeGoto(page, next, timeoutMs, 0).catch(() => {});
}

/** Close a dismissible pop-up if one is covering the page (Escape, then a visible close button). */
export async function dismissOverlays(page: Page) {
  await page.keyboard.press("Escape").catch(() => {});
  const close = page
    .locator(
      '[aria-label*="close" i]:visible, button[class*="close" i]:visible, [class*="popup" i] [class*="close" i]:visible, [data-dismiss]:visible',
    )
    .first();
  if (await close.count().catch(() => 0)) await close.click({ timeout: 2000 }).catch(() => {});
}

export async function scrollThrough(page: Page) {
  await page
    .evaluate(`(async () => {
      const step = Math.round(window.innerHeight * 0.8);
      for (let y = 0; y < Math.min(document.body.scrollHeight, 12000); y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 120));
      }
      window.scrollTo(0, 0);
    })()`)
    .catch(() => {});
}
