import type { BrowserContext, Request } from "playwright";
import type { PixelReport } from "@website-audit/shared";

export type FunnelStep = "homepage" | "collection" | "product" | "add_to_cart" | "cart" | "checkout";

/** Watches Meta Pixel network traffic for a browser context. */
export class PixelMonitor {
  scriptLoaded = false;
  /** Shopify web pixels run in sandboxed workers/iframes whose requests may not be observable. */
  sandboxedPixels = false;
  ids = new Set<string>();
  events: { name: string; pixelId: string | null; step: FunnelStep; url: string }[] = [];
  step: FunnelStep = "homepage";
  visited = new Set<FunnelStep>();

  attach(context: BrowserContext) {
    context.on("request", (r) => this.onRequest(r));
  }
  /** Attribute subsequent events to this step. */
  setStep(step: FunnelStep) {
    this.step = step;
  }
  /** Call only once a page of this step was actually loaded/performed. */
  markVisited(step: FunnelStep) {
    this.visited.add(step);
  }

  private onRequest(r: Request) {
    const url = r.url();
    if (/\/web-pixels(@|\/strict\/)/.test(url)) this.sandboxedPixels = true;
    if (/connect\.facebook\.net\/[^/]+\/fbevents\.js/.test(url) || /connect\.facebook\.net\/signals\/config\//.test(url)) {
      this.scriptLoaded = true;
      const m = /signals\/config\/(\d+)/.exec(url);
      if (m) this.ids.add(m[1]!);
      return;
    }
    if (!/^https:\/\/(www\.)?facebook\.com\/tr\/?/.test(url)) return;
    const params = new URLSearchParams(url.split("?")[1] ?? "");
    const body = r.postData();
    if (body && !params.get("ev")) {
      try {
        new URLSearchParams(body).forEach((v, k) => params.set(k, v));
      } catch {
        /* multipart bodies are ignored */
      }
    }
    const ev = params.get("ev");
    const id = params.get("id");
    if (id) this.ids.add(id);
    if (ev) this.events.push({ name: ev, pixelId: id, step: this.step, url: (params.get("dl") ?? "").slice(0, 200) });
  }

  report(): PixelReport {
    const seen = (name: string) => this.events.filter((e) => e.name === name);
    const stepLabel: Record<FunnelStep, string> = {
      homepage: "homepage", collection: "listing page", product: "product page", add_to_cart: "Add to Cart click", cart: "cart page", checkout: "checkout page",
    };
    const describe = (name: string, step: FunnelStep, needs: string) => {
      const hits = seen(name);
      if (hits.length) {
        const steps = [...new Set(hits.map((h) => stepLabel[h.step]))].join(", ");
        return { name, state: "detected" as const, detail: `${name} fired ${hits.length}× (on ${steps}).` };
      }
      if (!this.visited.has(step)) return { name, state: "not_verifiable" as const, detail: `Not verifiable: the ${needs} step could not be reached.` };
      if (this.sandboxedPixels)
        return { name, state: "not_verifiable" as const, detail: `Not verifiable: no ${name} request was seen, but this store sends tracking from Shopify's sandboxed web pixels, which this tool can't fully observe. Check Meta Events Manager > Test Events.` };
      if (this.events.length === 0)
        return { name, state: "not_verifiable" as const, detail: `Not verifiable: the Pixel script loaded but sent no events at all during our visit (it may load late, wait for cookie consent, or fire server-side).` };
      return { name, state: "not_detected" as const, detail: `No ${name} request to facebook.com/tr was sent during the ${needs} step.` };
    };
    return {
      pixelScriptLoaded: this.scriptLoaded,
      sandboxedPixels: this.sandboxedPixels,
      pixelIds: [...this.ids],
      events: [
        describe("PageView", "homepage", "homepage"),
        describe("ViewContent", "product", "product page"),
        describe("AddToCart", "add_to_cart", "Add to Cart"),
        describe("InitiateCheckout", "checkout", "checkout"),
        {
          name: "Purchase",
          state: "not_verifiable",
          detail: "Not verifiable: confirming Purchase requires placing a real test order, which this tool never does. Verify with a test order and Meta Events Manager.",
        },
      ],
    };
  }
}
