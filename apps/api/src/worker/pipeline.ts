import type { Browser, BrowserContext, Page } from "playwright";
import {
  AUDIT_STAGES,
  SEVERITIES,
  buildActionPlan,
  type AuditError,
  type AuditReport,
  type AuditStageId,
  type CheckResult,
  type Finding,
  type PageSummary,
  type PageType,
  type PerformanceReport,
  type StageProgress,
  type WebVitalsLab,
} from "@website-audit/shared";
import { logger } from "../lib/logger.js";
import { storagePaths, uploadVerified, type ScreenshotName } from "../lib/storage.js";
import type { WorkerRepository } from "../services/auditRepository.js";
import type { Resolver } from "../services/urlSafety.js";
import {
  DESKTOP,
  MOBILE,
  NavigationError,
  attachDiagnostics,
  dismissOverlays,
  installGuard,
  isSameSite,
  launchBrowser,
  resetDiagnostics,
  safeGoto,
  scrollThrough,
  settleAfterClick,
  siteRoot,
  type GuardLog,
  type PageDiagnostics,
} from "./browser.js";
import { CHECKOUT_CTA, runChecks, type AuditEvidence, type CapturedPage, type CartPageTest, type CartTest, type CheckoutTest } from "./checks.js";
import { findCandidates, looksLikePdp, looksLikePlp, productLinksOn } from "./discover.js";
import { collectEvidence, collectScrolledState, simulateFirstInteraction, type PageEvidence } from "./evidence.js";
import { renderReportPdf, type ShotMap } from "./pdf.js";
import { measureLab, runPageSpeed, VITALS_INIT_SCRIPT } from "./perf.js";
import { PixelMonitor } from "./pixel.js";
import { analyzeWithGemini, GeminiAnalysisError } from "./gemini.js";

export interface PipelineConfig {
  maxAuditMs: number;
  navTimeoutMs: number;
  browserProxy: string;
  pageSpeedApiKey: string;
  geminiApiKey: string;
  geminiModel: string;
}

export interface PipelineDeps {
  repo: WorkerRepository;
  resolver: Resolver;
  config: PipelineConfig;
}

class AuditFailure extends Error {
  constructor(public readonly error: AuditError) {
    super(error.message);
  }
}

const BOT_WALL = /(access denied|just a moment|attention required|are you a robot|verify you are human|captcha|request blocked|pardon our interruption|bot detection)/i;
const ATC_RE = /\b(add to (cart|bag|basket)|add to shopping bag)\b/i;
const BUY_NOW_RE = /\bbuy (it )?now\b/i;
const CURRENCY_G = /(₹|rs\.?\s?(?=\d)|inr\s?(?=\d)|\$\s?(?=\d)|€|£)\s?\d[\d,]*(\.\d+)?/gi;

/** Tracks real stage states and persists them. Progress is derived from completed stages only. */
class Stages {
  readonly list: StageProgress[];
  current: AuditStageId | null = null;
  constructor(private readonly id: string, private readonly repo: WorkerRepository) {
    this.list = AUDIT_STAGES.map((s) => ({ id: s.id, label: s.label, state: "pending" as const }));
    this.list[0] = { ...this.list[0]!, state: "completed" }; // URL validation happened at submission
  }
  private get(id: AuditStageId) {
    return this.list.find((s) => s.id === id)!;
  }
  async set(id: AuditStageId, state: StageProgress["state"], note?: string, extra: { status?: "running"; websiteTitle?: string | null } = {}) {
    const s = this.get(id);
    const now = new Date().toISOString();
    if (state === "running") Object.assign(s, { state, startedAt: now, note: note ?? null });
    else Object.assign(s, { state, finishedAt: now, ...(note !== undefined ? { note } : {}) });
    this.current = state === "running" ? id : this.current === id ? null : this.current;
    await this.repo.saveProgress(this.id, { stages: this.list, currentStage: this.current, ...extra }).catch((err) =>
      logger.error("progress save failed", { auditId: this.id, err }),
    );
  }
}

export async function runAuditPipeline(auditId: string, deps: PipelineDeps): Promise<void> {
  const { repo, resolver, config } = deps;
  const job = await repo.getForRun(auditId);
  if (!job) return logger.warn("audit vanished before run", { auditId });
  if (job.status !== "queued") return logger.warn("audit not queued, skipping", { auditId, status: job.status });

  const started = Date.now();
  const deadline = started + config.maxAuditMs;
  const stages = new Stages(auditId, repo);
  const root = siteRoot(job.hostname);
  const origin = new URL(job.websiteUrl).origin;
  const log = (msg: string, f: Record<string, unknown> = {}) => logger.info(msg, { auditId, ...f });

  let browser: Browser | null = null;
  const hardKill = setTimeout(() => {
    logger.error("audit hard timeout; closing browser", { auditId });
    browser?.close().catch(() => {});
  }, config.maxAuditMs + 60_000);

  const guardLog: GuardLog = { blocked: [], unsafeRedirects: [] };
  const pixel = new PixelMonitor();
  const pages: PageSummary[] = [];
  const shots: ShotMap = {};
  const lab: WebVitalsLab[] = [];
  const failedSameSite: AuditEvidence["sameSiteFailedRequests"] = [];
  const pageErrorSamples: string[] = [];
  const limitations: string[] = [];
  let websiteTitle: string | null = null;
  let platform: string | null = null;

  const evidence: AuditEvidence = {
    root,
    home: null,
    plps: [],
    pdps: [],
    cartTest: { attempted: false, pdpUrl: null, buttonText: null, added: null, addedSignal: null, confirmation: null, variantValidation: "unknown", variantNote: null, error: null },
    cartPage: { page: null, quantityChange: "not_tested", emptyCart: false },
    checkout: { reached: false, page: null, note: null },
    pixel: pixel.report(),
    performance: { lab: [], pageSpeed: null, pageSpeedError: null, notes: [] },
    sameSiteFailedRequests: failedSameSite,
    pageErrorSamples,
  };

  /** Run one stage; skip it if the time budget is spent; a failure marks the stage failed but the audit continues. */
  const stage = async (id: AuditStageId, fn: () => Promise<string | void>, opts: { fatal?: boolean } = {}) => {
    if (Date.now() > deadline) {
      await stages.set(id, "skipped", "Skipped: the audit time limit was reached.");
      limitations.push(`${AUDIT_STAGES.find((s) => s.id === id)!.label} was skipped because the time limit was reached.`);
      return;
    }
    await stages.set(id, "running");
    try {
      const note = await fn();
      await stages.set(id, "completed", note ?? undefined);
    } catch (err) {
      const msg =
        err instanceof AuditFailure
          ? err.error.message
          : err instanceof NavigationError || err instanceof GeminiAnalysisError
            ? err.message
            : "This step failed unexpectedly.";
      logger.warn("stage failed", { auditId, stage: id, err });
      await stages.set(id, "failed", msg);
      if (opts.fatal) throw err instanceof AuditFailure ? err : new AuditFailure(toAuditError(err));
      limitations.push(`${AUDIT_STAGES.find((s) => s.id === id)!.label}: ${msg}`);
    }
  };

  let mobile: BrowserContext;
  let page: Page;
  let diag: PageDiagnostics;

  const recordPage = (type: PageType, ev: PageEvidence | null, url: string, status: number | null, shot: ScreenshotName | null, notes: string[] = []) => {
    for (const f of diag.failedRequests) {
      try {
        if (isSameSite(new URL(f.url).hostname, root) && failedSameSite.length < 40 && !failedSameSite.some((x) => x.url === f.url)) failedSameSite.push(f);
      } catch {
        /* ignore */
      }
    }
    for (const e of diag.pageErrors) if (pageErrorSamples.length < 20 && !pageErrorSamples.includes(e)) pageErrorSamples.push(e);
    pages.push({
      type,
      url: ev?.url ?? url,
      title: ev?.title || null,
      metaDescription: ev?.metaDescription ?? null,
      h1: ev?.headings.find((h) => h.level === 1)?.text ?? null,
      httpStatus: status,
      screenshot: shot && shots[shot] ? shot : null,
      consoleErrors: diag.consoleErrors.length,
      pageErrors: diag.pageErrors.length,
      failedRequests: diag.failedRequests.length,
      notes,
    });
  };

  /** Screenshot the viewport, upload (verified) and keep a JPEG copy for the PDF. Upload failure never fails the audit. */
  const shoot = async (p: Page, name: ScreenshotName): Promise<string | null> => {
    try {
      const png = await p.screenshot({ type: "png", timeout: 15_000 });
      const jpeg = await p.screenshot({ type: "jpeg", quality: 60, timeout: 15_000 });
      const path = storagePaths.screenshot(auditId, name);
      shots[name] = { jpeg, path: null };
      await uploadVerified(path, png, "image/png");
      shots[name]!.path = path;
      return path;
    } catch (err) {
      logger.warn("screenshot/upload failed", { auditId, name, err });
      limitations.push(`Screenshot ${name} could not be saved to storage.`);
      return null;
    }
  };

  const visit = async (url: string, interact = true) => {
    resetDiagnostics(diag);
    const status = await safeGoto(page, url, config.navTimeoutMs, 1);
    await page.waitForTimeout(1500);
    if (interact) await simulateFirstInteraction(page);
    return status;
  };

  let psiPromise: Promise<void> | null = null;

  try {
    await stages.set("launch", "running", undefined, { status: "running" });
    await stage(
      "launch",
      async () => {
        browser = await launchBrowser(config.browserProxy);
        mobile = await browser.newContext({ ...MOBILE, serviceWorkers: "block", acceptDownloads: false, locale: "en-IN", timezoneId: "Asia/Kolkata" });
        mobile.setDefaultTimeout(15_000);
        await mobile.addInitScript(VITALS_INIT_SCRIPT);
        await installGuard(mobile, root, resolver, guardLog);
        pixel.attach(mobile);
        page = await mobile.newPage();
        diag = attachDiagnostics(page);
        return "Chromium started with a 390×844 mobile profile (touch enabled).";
      },
      { fatal: true },
    );

    // Lighthouse runs on Google's side; start it now so it overlaps with the crawl.
    const perf: PerformanceReport = evidence.performance;
    psiPromise = runPageSpeed(job.websiteUrl, config.pageSpeedApiKey)
      .then((r) => void (perf.pageSpeed = r))
      .catch((err) => void (perf.pageSpeedError = `PageSpeed Insights could not be run: ${(err as Error).message}`));

    // ---------------- Homepage ----------------
    let home: PageEvidence;
    await stage(
      "homepage",
      async () => {
        pixel.setStep("homepage");
        let status: number | null;
        try {
          status = await visit(job.websiteUrl, false);
        } catch (err) {
          throw new AuditFailure(toAuditError(err));
        }
        await page.waitForTimeout(3500); // give pop-ups a chance to appear, as a real visitor would see them
        const before = await collectEvidence(page);
        if ((status && status >= 400) || BOT_WALL.test(before.title + " " + before.text.slice(0, 600))) {
          await shoot(page, "homepage-mobile");
          throw new AuditFailure(
            status === 403 || status === 429 || BOT_WALL.test(before.title + before.text.slice(0, 600))
              ? { code: "blocked_by_site", message: `The website blocked our automated browser${status ? ` (HTTP ${status})` : ""}. We don't bypass bot protection, so this site can't be audited automatically.` }
              : { code: "http_error", message: `The website returned HTTP ${status} for its homepage.` },
          );
        }
        if (before.text.length < 80 && before.links.length < 3) {
          throw new AuditFailure({ code: "empty_site", message: "The homepage loaded but has almost no content or links to analyse." });
        }
        const shotPath = await shoot(page, "homepage-mobile");
        lab.push(await measureLab(page)); // before our own scrolling, which would otherwise add layout shifts
        await simulateFirstInteraction(page);
        await dismissOverlays(page);
        await scrollThrough(page);
        home = await collectEvidence(page);
        const scrolled = await collectScrolledState(page);
        const overflow = (await page.evaluate("document.documentElement.scrollWidth - window.innerWidth")) as number;
        websiteTitle = home.title || null;
        platform = home.platform;
        evidence.home = { ev: home, screenshotPath: shotPath, scrolled, popups: before.fixedElements, horizontalOverflowPx: Math.max(0, overflow), pageErrors: diag.pageErrors.length };
        recordPage("homepage", home, job.websiteUrl, status, "homepage-mobile");
        pixel.markVisited("homepage");
        await stages.set("homepage", "running", "Homepage loaded; capturing desktop view…", { websiteTitle });

        // Desktop screenshot (secondary configuration)
        const desktop = await browser!.newContext({ ...DESKTOP, serviceWorkers: "block", acceptDownloads: false });
        try {
          await installGuard(desktop, root, resolver, guardLog);
          const dp = await desktop.newPage();
          await safeGoto(dp, home.url, config.navTimeoutMs, 0);
          await dp.waitForTimeout(2500);
          await shoot(dp, "homepage-desktop");
        } catch (err) {
          limitations.push("The desktop homepage screenshot could not be captured.");
          logger.warn("desktop capture failed", { auditId, err });
        } finally {
          await desktop.close().catch(() => {});
        }
        return `Loaded “${(websiteTitle ?? job.hostname).slice(0, 60)}”${platform ? ` (${platform})` : ""}.`;
      },
      { fatal: true },
    );

    // ---------------- Discovery ----------------
    let cands = findCandidates(home!, root);
    await stage("discover", async () => {
      if (platform === "Shopify" && !cands.collections.some((c) => /\/collections\/all$/.test(c))) cands.collections.push(`${origin}/collections/all`);
      if (cands.collections.length === 0 && cands.products.length === 0) {
        return "No category or product links found on the homepage.";
      }
      return `Found ${cands.collections.length} category link(s) and ${cands.products.length} product link(s) on the homepage.`;
    });

    // ---------------- PLPs ----------------
    const plpProducts: string[] = [];
    await stage("plp", async () => {
      pixel.setStep("collection");
      const names: ScreenshotName[] = ["collection-mobile", "collection-2-mobile"];
      for (const url of cands.collections.slice(0, 6)) {
        if (evidence.plps.length >= 2 || Date.now() > deadline) break;
        let status: number | null = null;
        try {
          status = await visit(url);
        } catch (err) {
          log("plp candidate failed", { url, err: (err as Error).message });
          continue;
        }
        await dismissOverlays(page);
        const name = names[evidence.plps.length]!;
        const labBefore = lab.length < 2 ? await measureLab(page) : null;
        await scrollThrough(page);
        const ev = await collectEvidence(page);
        if (!looksLikePlp(ev, root)) continue;
        const shot = await shoot(page, name);
        evidence.plps.push({ ev, screenshotPath: shot });
        if (labBefore) lab.push(labBefore);
        recordPage("collection", ev, url, status, name);
        pixel.markVisited("collection");
        for (const p of productLinksOn(ev, root)) if (!plpProducts.includes(p)) plpProducts.push(p);
      }
      if (evidence.plps.length === 0) {
        limitations.push("No product listing page could be identified.");
        return "No product listing page could be identified from the homepage links.";
      }
      return `Analysed ${evidence.plps.length} listing page(s).`;
    });

    // ---------------- PDPs ----------------
    await stage("pdp", async () => {
      pixel.setStep("product");
      const names: ScreenshotName[] = ["product-mobile", "product-2-mobile", "product-3-mobile"];
      const queue = [...plpProducts.slice(0, 8), ...cands.products.filter((p) => !plpProducts.includes(p)).slice(0, 6)];
      for (const url of queue.slice(0, 7)) {
        if (evidence.pdps.length >= 3 || Date.now() > deadline) break;
        let status: number | null = null;
        try {
          status = await visit(url);
        } catch (err) {
          log("pdp candidate failed", { url, err: (err as Error).message });
          continue;
        }
        await dismissOverlays(page);
        const ev = await collectEvidence(page);
        if (!looksLikePdp(ev)) continue;
        const name = names[evidence.pdps.length]!;
        const shot = await shoot(page, name);
        const labBefore = lab.length < 3 ? await measureLab(page) : null;
        const scrolled = await collectScrolledState(page);
        await scrollThrough(page); // load lazy sections (reviews, related products, UGC) before reading the page
        const full = await collectEvidence(page);
        evidence.pdps.push({ ev: { ...full, firstScreenText: ev.firstScreenText }, screenshotPath: shot, scrolled });
        if (labBefore) lab.push(labBefore);
        recordPage("product", full, url, status, name);
        pixel.markVisited("product");
      }
      if (evidence.pdps.length === 0) {
        limitations.push("No product detail page could be identified.");
        return "No product detail page could be identified.";
      }
      return `Analysed ${evidence.pdps.length} product page(s).`;
    });

    // ---------------- Cart ----------------
    await stage("cart", async () => {
      const pdp =
        evidence.pdps.find((p) => p.ev.ctas.some((c) => ATC_RE.test(c.text) && !c.disabled)) ??
        evidence.pdps.find((p) => p.ev.ctas.some((c) => BUY_NOW_RE.test(c.text) && !c.disabled));
      if (!pdp) {
        evidence.cartTest.error = "No product page with an enabled Add to Cart button was found.";
        return "Skipped Add to Cart: no product with an enabled Add to Cart button.";
      }
      evidence.cartTest = await testAddToCart(page, pdp, config.navTimeoutMs, pixel, diag);
      if (evidence.cartTest.attempted) pixel.markVisited("add_to_cart");
      if (evidence.cartTest.added) await shoot(page, "add-to-cart-mobile");

      pixel.setStep("cart");
      const cartUrl = cands.cart ?? (platform === "Shopify" ? `${origin}/cart` : null);
      if (!cartUrl) return `Add to Cart: ${describeAdd(evidence.cartTest)}. Cart page URL not found.`;
      const status = await visit(cartUrl);
      await dismissOverlays(page);
      const ev = await collectEvidence(page);
      const finalPath = new URL(page.url()).pathname + new URL(page.url()).search;
      const redirectedAway = !/(cart|bag|basket|checkout|order)/i.test(finalPath) || /empty/i.test(finalPath);
      const saysEmpty = /(your (cart|bag|basket) is (currently )?empty|(cart|bag) is empty|no items in (your )?(cart|bag)|nothing in (your )?(cart|bag))/i.test(ev.text);
      // Only inspect cart controls when we know there's something in the cart; otherwise every check would be a false positive.
      const empty = redirectedAway || (saysEmpty && !ev.ctas.some((c) => CHECKOUT_CTA.test(c.text))) || (evidence.cartTest.added !== true && !ev.ctas.some((c) => CHECKOUT_CTA.test(c.text)));
      const shot = await shoot(page, "cart-mobile");
      const cp: CartPageTest = { page: { ev, screenshotPath: shot }, quantityChange: "not_tested", emptyCart: empty };
      if (!empty) cp.quantityChange = await tryQuantityIncrease(page);
      if (cp.quantityChange === "updated") cp.page = { ev: await collectEvidence(page), screenshotPath: shot };
      evidence.cartPage = cp;
      if (!empty) pixel.markVisited("cart");
      recordPage("cart", ev, cartUrl, status, "cart-mobile", empty ? [redirectedAway ? `The cart URL redirected to ${finalPath.slice(0, 80)} (cart appears empty).` : "Cart was empty when inspected."] : []);
      return `Add to Cart: ${describeAdd(evidence.cartTest)}. Cart ${empty ? "was empty" : "inspected"}.`;
    });

    // ---------------- Checkout ----------------
    await stage("checkout", async () => {
      evidence.checkout = await openCheckout(page, evidence, origin, platform, config.navTimeoutMs, pixel, guardLog);
      if (evidence.checkout.reached) {
        pixel.markVisited("checkout");
        await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
        const shot = await shoot(page, "checkout-mobile");
        if (evidence.checkout.page) evidence.checkout.page.screenshotPath = shot;
        recordPage("checkout", evidence.checkout.page?.ev ?? null, page.url(), null, "checkout-mobile", ["Inspected only. No details were entered and no order was placed."]);
        return "Checkout entry page inspected (no details entered, no order placed).";
      }
      limitations.push(evidence.checkout.note ?? "Checkout could not be reached.");
      return evidence.checkout.note ?? "Checkout could not be reached.";
    });

    // ---------------- Performance ----------------
    await stage("performance", async () => {
      const remaining = Math.max(5_000, deadline - Date.now());
      await Promise.race([psiPromise, new Promise((r) => setTimeout(r, Math.min(remaining, 100_000)))]);
      if (!perf.pageSpeed && !perf.pageSpeedError) perf.pageSpeedError = "PageSpeed Insights did not finish in time.";
      perf.lab = lab;
      perf.notes.push("Crawler lab metrics are measured in an emulated phone without network throttling; use the PageSpeed (Lighthouse) figures for benchmarking.");
      perf.notes.push("INP needs real user interactions; it is shown only when Google has field data (CrUX) for the site.");
      return perf.pageSpeed ? `Lighthouse mobile performance score ${perf.pageSpeed.performanceScore ?? "n/a"}.` : perf.pageSpeedError!;
    });

    evidence.pixel = pixel.report();
    const { checks, findings }: { checks: CheckResult[]; findings: Finding[] } = runChecks(evidence);
    let ai: AuditReport["ai"] = {
      used: false,
      note: config.geminiApiKey
        ? "Gemini analysis did not complete; automated findings and priorities are unchanged."
        : "No Gemini API key configured; findings come from automated SOP checks only.",
    };

    // ---------------- AI ----------------
    if (!config.geminiApiKey) {
      await stages.set("ai", "skipped", "Skipped: no Gemini API key is configured. Findings below come from automated checks only.");
    } else {
      await stage("ai", async () => {
        const analysis = await analyzeWithGemini(config.geminiApiKey, config.geminiModel, {
          hostname: job.hostname,
          platform,
          checks,
          findings,
          performance: perf,
        });
        ai = {
          used: true,
          note: "Gemini-generated synthesis supplements the automated findings; it does not change finding counts or priorities.",
          ...analysis,
        };
        return `Gemini generated ${analysis.insights.length} cross-finding insight(s).`;
      });
    }

    // ---------------- Report ----------------
    await stage(
      "report",
      async () => {
        const safety = guardLog.blocked.filter((b) => b.reason !== "off-site-navigation");
        if (safety.length) {
          const hosts = [...new Set(safety.map((b) => { try { return new URL(b.url).hostname; } catch { return b.url.slice(0, 40); } }))].slice(0, 5);
          const dnsOnly = safety.every((b) => b.reason === "dns-failed");
          limitations.push(`${safety.length} request(s) were not loaded because ${dnsOnly ? "their domain could not be resolved" : "our safety rules refused them (private/internal address, unresolvable domain or unsupported scheme)"}: ${hosts.join(", ")}.`);
        }
        if (guardLog.unsafeRedirects.length) limitations.push(`${guardLog.unsafeRedirects.length} redirect(s) pointed to addresses our safety rules disallow.`);
        limitations.push("Purchase tracking and the Ads Manager Pixel match cannot be verified without placing a test order and Ads Manager access.");
        limitations.push("Checkout was inspected without entering any details; payment options shown only after address entry were not checked.");
        const bySeverity = Object.fromEntries(SEVERITIES.map((s) => [s, findings.filter((f) => f.severity === s).length])) as AuditReport["summary"]["bySeverity"];
        const report: AuditReport = {
          generatedAt: new Date().toISOString(),
          platform,
          summary: {
            total: findings.length,
            bySeverity,
            checksRun: checks.length,
            passed: checks.filter((c) => c.status === "pass").length,
            notVerified: checks.filter((c) => c.status === "not_verified").length,
          },
          pages,
          performance: perf,
          pixel: evidence.pixel,
          findings,
          checks,
          actionPlan: buildActionPlan(findings),
          ai,
          limitations: [...new Set(limitations)],
        };
        let reportPath: string | null = null;
        try {
          const pdf = await renderReportPdf(browser!, { report, websiteUrl: job.websiteUrl, hostname: job.hostname, websiteTitle, auditId }, shots);
          reportPath = storagePaths.report(auditId);
          await uploadVerified(reportPath, pdf, "application/pdf");
        } catch (err) {
          logger.error("pdf generation/upload failed", { auditId, err });
          reportPath = null;
          report.limitations.push("The PDF could not be generated or saved; the online report is still available.");
        }
        await stages.set("report", "completed", `${findings.length} findings from ${checks.length} checks.`);
        await repo.saveReport(auditId, report, reportPath, stages.list, websiteTitle);
      },
      { fatal: true },
    );
    log("audit completed", { ms: Date.now() - started });
  } catch (err) {
    const error = err instanceof AuditFailure ? err.error : toAuditError(err);
    logger.warn("audit failed", { auditId, error });
    for (const s of stages.list) if (s.state === "pending" || s.state === "running") Object.assign(s, { state: "skipped", note: s.note ?? "Not run because the audit stopped." });
    await repo.fail(auditId, error, stages.list, { pages, performance: { ...evidence.performance, lab } }).catch((e) => logger.error("fail save failed", { auditId, e }));
  } finally {
    clearTimeout(hardKill);
    await (browser as Browser | null)?.close().catch(() => {});
  }
}

function toAuditError(err: unknown): AuditError {
  if (err instanceof AuditFailure) return err.error;
  if (err instanceof NavigationError) {
    const map: Record<NavigationError["code"], string> = {
      timeout: "timeout",
      blocked: "unsafe_redirect",
      http: "http_error",
      ssl: "ssl_error",
      unreachable: "site_unavailable",
      failed: "navigation_failed",
    };
    return { code: map[err.code], message: err.message };
  }
  return { code: "internal", message: "The audit stopped because of an unexpected error." };
}

function describeAdd(t: CartTest) {
  return t.added === true ? "product added" : t.added === false ? "product was NOT added" : "result unclear";
}

/* ---------------- Interactions ---------------- */

/** Visible drawer/pop-up/toast that confirms an add-to-cart. Returns its text or null. */
const CONFIRMATION_PROBE = `(() => {
  const vw = innerWidth, vh = innerHeight;
  const re = /(added to (your )?(cart|bag|basket)|view (cart|bag)|check ?out|your (cart|bag)|subtotal|item added)/i;
  for (const el of Array.from(document.querySelectorAll("body *")).slice(0, 8000)) {
    const s = getComputedStyle(el);
    if (s.position !== "fixed" && s.position !== "absolute" && s.position !== "sticky") continue;
    const r = el.getBoundingClientRect();
    if (r.width < vw * 0.4 || r.height < 30 || r.bottom <= 0 || r.top >= vh || s.visibility === "hidden" || s.display === "none" || Number(s.opacity) < 0.1) continue;
    const t = (el.innerText || "").replace(/\\s+/g, " ");
    if (re.test(t) && !/^(cart|bag)$/i.test(t.trim())) return t.slice(0, 120);
  }
  const m = document.body.innerText.match(/(added to (your )?(cart|bag|basket)|item added)[^\\n]{0,40}/i);
  return m ? m[0] : null;
})()`;

async function testAddToCart(page: Page, pdp: CapturedPage, navTimeoutMs: number, pixel: PixelMonitor, diag: PageDiagnostics): Promise<CartTest> {
  const t: CartTest = { attempted: true, pdpUrl: pdp.ev.url, buttonText: null, added: null, addedSignal: null, confirmation: null, variantValidation: "unknown", variantNote: null, error: null };
  resetDiagnostics(diag);
  await safeGoto(page, pdp.ev.url, navTimeoutMs, 1);
  await page.waitForTimeout(1500);
  await dismissOverlays(page);
  pixel.setStep("add_to_cart");

  const isShopify = (await page.evaluate("!!window.Shopify")) as boolean;
  const cartCount = async (): Promise<number | null> =>
    isShopify ? ((await page.evaluate("fetch('/cart.js',{credentials:'same-origin'}).then(r=>r.json()).then(j=>j.item_count).catch(()=>null)")) as number | null) : null;

  const addRequests: string[] = [];
  const onResp = (r: import("playwright").Response) => {
    const req = r.request();
    if (req.method() !== "POST" || r.status() >= 400) return;
    if (/cart\/add|addtocart|add-to-cart|add_to_cart|cart\/items|\/cart\/?(\?|$)|basket\/add|checkout\/cart\/add/i.test(r.url()) || (/graphql/i.test(r.url()) && /cartLinesAdd|addToCart|cartCreate/i.test(req.postData() ?? ""))) {
      addRequests.push(r.url());
    }
  };
  page.on("response", onResp);

  try {
    const candidates = page.locator('button, [role="button"], input[type="submit"], a');
    let btn = candidates.filter({ hasText: ATC_RE }).locator("visible=true").first();
    // Some stores only offer "Buy Now" (adds to cart and goes to checkout); use it when there's no Add to Cart.
    if ((await btn.count()) === 0) btn = candidates.filter({ hasText: BUY_NOW_RE }).locator("visible=true").first();
    if ((await btn.count()) === 0) {
      t.attempted = false;
      t.error = "The Add to Cart button could not be located for clicking.";
      return t;
    }
    t.buttonText = ((await btn.innerText().catch(() => "")) || "Add to Cart").trim().slice(0, 40);

    // Variant state: unselected <select> placeholder or radio groups with nothing checked.
    const variantState = (await page.evaluate(`(() => {
      const form = document.querySelector('form[action*="/cart/add"]') || document;
      const selects = Array.from(form.querySelectorAll("select")).filter((s) => s.offsetParent !== null);
      const unselectedSelect = selects.some((s) => !s.value || /select|choose/i.test((s.options[s.selectedIndex] || {}).text || ""));
      const groups = new Map();
      form.querySelectorAll('input[type=radio]').forEach((r) => { if (!r.name) return; groups.set(r.name, (groups.get(r.name) || false) || r.checked); });
      const unselectedRadio = Array.from(groups.values()).some((v) => !v);
      return { hasVariants: selects.length > 0 || groups.size > 0, unselected: unselectedSelect || unselectedRadio };
    })()`)) as { hasVariants: boolean; unselected: boolean };

    const before = await cartCount();
    let seenConfirmation: string | null = null;
    const clickAndObserve = async () => {
      addRequests.length = 0;
      const startUrl = page.url();
      await btn.scrollIntoViewIfNeeded().catch(() => {});
      seenConfirmation = null;
      const baseline = (await page.evaluate(CONFIRMATION_PROBE).catch(() => null)) as string | null;
      await btn.click({ timeout: 8000 });
      // Watch for a toast/drawer right away: many confirmations disappear after 2–3 seconds.
      for (let i = 0; i < 10 && !seenConfirmation; i++) {
        const probe = (await page.evaluate(CONFIRMATION_PROBE).catch(() => null)) as string | null;
        seenConfirmation = probe && probe !== baseline ? probe : null; // ignore UI that was already on screen
        if (!seenConfirmation) await page.waitForTimeout(400);
      }
      await page.waitForTimeout(1500);
      await settleAfterClick(page, navTimeoutMs);
      const after = await cartCount();
      const navigatedToCart = page.url() !== startUrl && /\/(cart|bag|basket|checkout)/i.test(page.url());
      const countUp = before != null && after != null && after > before;
      return { added: addRequests.length > 0 || countUp || navigatedToCart, countUp, navigatedToCart, after };
    };

    if (!variantState.hasVariants) t.variantValidation = "not_applicable";
    else if (!variantState.unselected) {
      t.variantValidation = "preselected";
      t.variantNote = "A variant was already selected when the page loaded, so mandatory selection could not be tested.";
    }

    let r = await clickAndObserve();
    if (variantState.unselected) {
      if (r.added) {
        t.variantValidation = "not_enforced";
        t.variantNote = "Clicking Add to Cart without choosing a variant still added the product to the cart.";
      } else {
        const msg = (await page.evaluate("document.body.innerText.match(/(please )?(select|choose) (a |your )?(size|colou?r|variant|option)[^\\n]{0,40}/i)?.[0] || null")) as string | null;
        t.variantValidation = "enforced";
        t.variantNote = msg ? `Adding without a variant was blocked with the message “${msg.trim()}”.` : "Adding without a variant did not add the product.";
        // Pick the first available option in each group, then try again.
        await page.evaluate(`(() => {
          const form = document.querySelector('form[action*="/cart/add"]') || document;
          form.querySelectorAll("select").forEach((s) => { const o = Array.from(s.options).find((o) => o.value && !o.disabled && !/select|choose/i.test(o.text)); if (o) { s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); } });
          const seen = new Set();
          form.querySelectorAll('input[type=radio]').forEach((r) => { if (!r.name || seen.has(r.name) || r.disabled) return; seen.add(r.name); const l = r.id && document.querySelector('label[for="' + CSS.escape(r.id) + '"]'); (l || r).click(); });
        })()`);
        await page.waitForTimeout(800);
        r = await clickAndObserve();
      }
    }

    if (r.added) {
      t.added = true;
      t.addedSignal = r.countUp ? "cart item count increased" : r.navigatedToCart ? "the page moved to the cart" : "the store's add-to-cart request succeeded";
      const conf = seenConfirmation as string | null; // assigned inside clickAndObserve
      if (r.navigatedToCart) t.confirmation = "The shopper is taken to the cart page after adding.";
      else if (conf) t.confirmation = `A cart drawer/pop-up appeared: “${conf.trim()}”`;

    } else {
      // Shopify exposes cart.js, so "nothing added" is certain there; elsewhere we only know no known cart request was seen.
      t.added = isShopify ? false : null;
      if (diag.pageErrors.length) t.error = `JavaScript error after clicking: “${diag.pageErrors[0]!.slice(0, 120)}”`;
    }
    return t;
  } catch (err) {
    t.error = `Clicking Add to Cart failed: ${(err as Error).message.split("\n")[0]!.slice(0, 120)}`;
    t.added = null;
    return t;
  } finally {
    page.off("response", onResp);
  }
}

async function tryQuantityIncrease(page: Page): Promise<CartPageTest["quantityChange"]> {
  // Only click a "+" that sits right next to a quantity number; other "+" buttons are often Quick Add on recommendations.
  const marked = (await page
    .evaluate(`(() => {
      const isClickable = (e) => e && (e.matches("button, a, [role=button], input[type=button]") || !!e.querySelector("button, svg"));
      for (const el of Array.from(document.querySelectorAll("span, div, p, input"))) {
        const v = el.tagName === "INPUT" ? el.value : (el.children.length === 0 ? el.textContent : "");
        if (!/^\\s*\\d{1,2}\\s*$/.test(v || "")) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const next = el.nextElementSibling;
        if (isClickable(el.previousElementSibling) && isClickable(next)) { next.setAttribute("data-wa-qty-plus", "1"); return true; }
      }
      return false;
    })()`)
    .catch(() => false)) as boolean;
  if (!marked) return "not_tested";
  const amounts = async () => ((await page.evaluate("document.body.innerText")) as string).match(CURRENCY_G)?.join("|") ?? "";
  const before = await amounts();
  try {
    await page.locator("[data-wa-qty-plus]").first().click({ timeout: 5000 });
    await page.waitForTimeout(3000);
  } catch {
    return "not_tested";
  }
  return (await amounts()) !== before ? "updated" : "no_change";
}

async function openCheckout(page: Page, e: AuditEvidence, origin: string, platform: string | null, navTimeoutMs: number, pixel: PixelMonitor, guardLog: GuardLog): Promise<CheckoutTest> {
  if (!e.cartTest.added && !e.cartPage.page) return { reached: false, page: null, note: "Checkout was not tested because no product could be added to the cart." };
  if (e.cartPage.emptyCart) return { reached: false, page: null, note: "Checkout was not tested because the cart was empty." };
  pixel.setStep("checkout");
  const blockedBefore = guardLog.blocked.length;
  const startUrl = page.url();
  const btn = page
    .locator('button, [role="button"], input[type="submit"], a')
    .filter({ hasText: CHECKOUT_CTA })
    .locator("visible=true")
    .first();
  try {
    if (await btn.count()) {
      await btn.click({ timeout: 8000 });
      await page.waitForTimeout(4000);
      await settleAfterClick(page, navTimeoutMs);
    } else if (platform === "Shopify") {
      await safeGoto(page, `${origin}/checkout`, navTimeoutMs, 0);
      await page.waitForTimeout(3000);
    } else {
      return { reached: false, page: null, note: "No checkout button was found in the cart." };
    }
  } catch (err) {
    const offsite = guardLog.blocked.slice(blockedBefore).find((b) => b.reason === "off-site-navigation" || b.reason === "off-site-redirect");
    if (offsite) return { reached: false, page: null, note: `Checkout opens on another domain (${new URL(offsite.url).hostname}), which this tool does not visit.` };
    return { reached: false, page: null, note: `The checkout button could not be clicked: ${(err as Error).message.split("\n")[0]!.slice(0, 100)}` };
  }
  const offsite = guardLog.blocked.slice(blockedBefore).find((b) => b.reason === "off-site-navigation" || b.reason === "off-site-redirect");
  if (offsite && page.url() === startUrl) return { reached: false, page: null, note: `Checkout opens on another domain (${new URL(offsite.url).hostname}), which this tool does not visit.` };

  const ev = await collectEvidence(page);
  // Include text and fields from checkout iframes/pop-ups (e.g. one-click checkout widgets). Read-only.
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    const extra = (await f
      .evaluate(`(() => ({ text: (document.body ? document.body.innerText : "").replace(/\\s+/g, " ").slice(0, 8000),
        inputs: Array.from(document.querySelectorAll("input")).filter((i) => i.offsetParent !== null).slice(0, 50).map((i) => ({ tag: "input", type: (i.type || "").toLowerCase(), name: i.name || "", placeholder: i.placeholder || "", label: i.getAttribute("aria-label") || "", autocomplete: i.autocomplete || "" })) }))()`)
      .catch(() => null)) as { text: string; inputs: PageEvidence["inputs"] } | null;
    if (extra && extra.text.length > 40) {
      ev.text += " " + extra.text;
      ev.inputs.push(...extra.inputs);
    }
  }
  const reached = /\/checkouts?\b/i.test(page.url()) || /(contact information|shipping address|delivery address|mobile number|phone number|payment|order summary|express checkout)/i.test(ev.text);
  if (!reached) return { reached: false, page: null, note: "After clicking checkout, no checkout screen could be identified." };
  return { reached: true, page: { ev, screenshotPath: null }, note: null };
}
