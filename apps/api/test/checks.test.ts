import { describe, expect, it } from "vitest";
import { classifyUrl, findCandidates } from "../src/worker/discover.js";
import { runChecks, type AuditEvidence, type CapturedPage } from "../src/worker/checks.js";
import type { PageEvidence } from "../src/worker/evidence.js";

describe("classifyUrl", () => {
  it.each([
    ["https://shop.com/products/silver-ring", "product"],
    ["https://www.bluestone.com/rings/the-gianna-ring~29595.html", "product"],
    ["https://shop.com/p/blue-shirt", "product"],
    ["https://www.snitch.com/men-jackets/textured-regular-fit-jacket-4jk0004-02/10377040920738/buy", "product"],
    ["https://shop.com/collections/rings", "collection"],
    ["https://www.bluestone.com/jewellery/rings.html", "collection"],
    ["https://shop.com/cart", "cart"],
    ["https://shop.com/checkouts/cn/abc", "checkout"],
    ["https://shop.com/pages/contact", "other"],
    ["https://shop.com/account/login", "other"],
  ])("%s → %s", (url, kind) => expect(classifyUrl(url)).toBe(kind));
});

const ev = (over: Partial<PageEvidence> = {}): PageEvidence => ({
  url: "https://shop.com/products/x", title: "X", metaDescription: null, headings: [{ level: 1, text: "X" }], text: "", mainText: "", firstScreenText: "",
  links: [], ctas: [], qtySteppers: 0, images: [], inputs: [], selects: 0, radioGroups: [], fixedElements: [], strikePrices: 0, videos: 0,
  jsonLdTypes: ["Product"], product: null, platform: null, fbqPresent: false, fbqPixelIds: [], scrollHeight: 4000, viewport: { width: 390, height: 844 }, ...over,
});
const page = (e: PageEvidence, extra: Partial<CapturedPage> = {}): CapturedPage => ({ ev: e, screenshotPath: null, ...extra });
const base = (over: Partial<AuditEvidence>): AuditEvidence => ({
  root: "shop.com", home: null, plps: [], pdps: [],
  cartTest: { attempted: false, pdpUrl: null, buttonText: null, added: null, addedSignal: null, confirmation: null, variantValidation: "unknown", variantNote: null, error: null },
  cartPage: { page: null, quantityChange: "not_tested", emptyCart: false }, checkout: { reached: false, page: null, note: null },
  pixel: { pixelScriptLoaded: false, pixelIds: [], events: [] }, performance: { lab: [], pageSpeed: null, pageSpeedError: null, notes: [] },
  sameSiteFailedRequests: [], pageErrorSamples: [], ...over,
});
const status = (r: ReturnType<typeof runChecks>, id: string) => r.checks.find((c) => c.id === id)?.status;
const atc = (top: number, fixed = false) => ({ text: "Add to Cart", hint: "", top, width: 300, height: 48, tag: "button", disabled: false, fixed });

describe("runChecks false-positive guards", () => {
  it("does not flag ATC below the fold when a sticky ATC bar is visible", () => {
    const r = runChecks(base({ pdps: [page(ev({ ctas: [atc(2100), atc(790, true)] }))] }));
    expect(status(r, "pdp.atc_fold")).toBe("pass");
  });

  it("flags ATC below the fold when the only button is far down", () => {
    const r = runChecks(base({ pdps: [page(ev({ ctas: [atc(1600)] }))] }));
    expect(status(r, "pdp.atc_fold")).toBe("issue");
  });

  it("ignores footer-only shipping mentions (uses main content text)", () => {
    const r = runChecks(base({ pdps: [page(ev({ text: "Footer: Shipping and Handling", mainText: "Silver ring ₹999" }))] }));
    expect(status(r, "pdp.shipping")).toBe("issue");
  });

  it("treats icon-only quantity steppers as quantity controls", () => {
    const cart = page(ev({ url: "https://shop.com/cart", qtySteppers: 1, text: "Free Delivery ₹1099 Checkout securely", ctas: [{ ...atc(800), text: "Checkout securely" }] }));
    const r = runChecks(base({ cartPage: { page: cart, quantityChange: "not_tested", emptyCart: false } }));
    expect(status(r, "cart.quantity")).toBe("pass");
    expect(status(r, "cart.free_shipping_threshold")).toBe("pass");
    expect(status(r, "cart.remove")).toBe("not_verified");
  });

  it("reports pixel events as not verifiable inside Shopify sandboxed pixels", () => {
    const r = runChecks(base({ pixel: { pixelScriptLoaded: true, sandboxedPixels: true, pixelIds: ["1"], events: [{ name: "AddToCart", state: "not_detected", detail: "x" }] } }));
    expect(status(r, "tracking.addtocart")).toBe("not_verified");
  });

  it("never reports crawler-only LCP as a finding", () => {
    const lab = { url: "u", lcpMs: 9000, cls: 0, ttfbMs: null, domContentLoadedMs: null, loadMs: null, requestCount: 1, transferKb: 1, largeImages: [], oversizedImages: [] };
    const r = runChecks(base({ performance: { lab: [lab], pageSpeed: null, pageSpeedError: "quota", notes: [] } }));
    expect(status(r, "perf.lcp")).toBe("not_verified");
  });
});

describe("findCandidates", () => {
  it("recognises a cart link by its label", () => {
    const c = findCandidates(ev({ links: [{ href: "https://shop.com/order", text: "Cart", inNav: true, visible: false, top: 10 }] }), "shop.com");
    expect(c.cart).toBe("https://shop.com/order");
  });
});

describe("checkout login wall", () => {
  it("reports a mandatory login once and leaves later checkout checks unverified", () => {
    const login = page(ev({ url: "https://shop.com/login", firstScreenText: "Login Enter mobile number Get OTP", inputs: [{ tag: "input", type: "tel", name: "phone", placeholder: "Mobile", label: "", autocomplete: "tel" }] }));
    const r = runChecks(base({ checkout: { reached: true, page: login, note: null } }));
    expect(status(r, "checkout.guest")).toBe("issue");
    expect(status(r, "checkout.order_summary")).toBe("not_verified");
    expect(r.findings.find((f) => f.checkId === "checkout.guest")?.issue).toBe("Checkout starts with a mandatory login");
  });
});
