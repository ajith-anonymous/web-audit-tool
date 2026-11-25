import type { Page } from "playwright";

/** Raw facts gathered from a rendered page. Checks run on this in Node so they can be unit-tested. */
export interface PageEvidence {
  url: string;
  title: string;
  metaDescription: string | null;
  headings: { level: number; text: string }[];
  text: string; // visible text, whitespace-collapsed, capped
  mainText: string; // text without header/nav/footer, so footer links don't count as on-page evidence
  firstScreenText: string; // text whose box starts in the first viewport
  links: { href: string; text: string; inNav: boolean; visible: boolean; top: number }[];
  ctas: { text: string; hint: string; top: number; width: number; height: number; tag: string; disabled: boolean; fixed: boolean }[];
  qtySteppers: number;
  images: { src: string; naturalWidth: number; displayWidth: number; top: number; visible: boolean }[];
  inputs: { tag: string; type: string; name: string; placeholder: string; label: string; autocomplete: string }[];
  selects: number;
  radioGroups: string[];
  fixedElements: { top: number; height: number; width: number; coverage: number; text: string; zIndex: number; edge: "top" | "bottom" | "middle" }[];
  strikePrices: number;
  videos: number;
  jsonLdTypes: string[];
  product: { name: string | null; price: string | null; currency: string | null; availability: string | null; ratingValue: string | null; reviewCount: string | null; images: number } | null;
  platform: string | null;
  fbqPresent: boolean;
  fbqPixelIds: string[];
  scrollHeight: number;
  viewport: { width: number; height: number };
}

const COLLECT = `(() => {
  const vw = window.innerWidth, vh = window.innerHeight;
  const clean = (s) => (s || "").replace(/\\s+/g, " ").trim();
  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  const absTop = (el) => Math.round(el.getBoundingClientRect().top + window.scrollY);
  const labelOf = (el) => {
    const id = el.id && document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
    return clean((id && id.innerText) || el.getAttribute("aria-label") || (el.closest("label") && el.closest("label").innerText) || "").slice(0, 80);
  };

  const text = clean(document.body ? document.body.innerText : "").slice(0, 40000);
  const mainRoot = document.querySelector("main, [role=main], #MainContent, #main-content") || document.body;
  let mainText = clean(mainRoot ? mainRoot.innerText : "");
  for (const el of Array.from((mainRoot || document).querySelectorAll("header, footer, nav, [role=contentinfo], [class*=footer i], [id*=footer i]"))) {
    const t = clean(el.innerText);
    if (t.length > 20) mainText = mainText.split(t).join(" ");
  }
  mainText = mainText.slice(0, 40000);
  const fixedAncestor = (el) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const p = getComputedStyle(e).position; if (p === "fixed" || p === "sticky") return true; } return false; };

  let firstScreen = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n, budget = 4000;
  while ((n = walker.nextNode()) && budget > 0) {
    const t = clean(n.textContent);
    if (!t || !n.parentElement) continue;
    const r = n.parentElement.getBoundingClientRect();
    if (r.top < vh && r.bottom > 0 && r.width > 0 && r.height > 0 && isVisible(n.parentElement)) {
      firstScreen.push(t); budget -= t.length;
    }
  }

  const links = Array.from(document.querySelectorAll("a[href]")).slice(0, 2000).map((a) => ({
    href: a.href, text: clean(a.innerText || a.getAttribute("aria-label") || a.title).slice(0, 80),
    inNav: !!a.closest("header, nav, [role=navigation], [class*=menu i], [class*=nav i]"),
    visible: isVisible(a), top: absTop(a),
  })).filter((l) => l.href.startsWith("http"));

  const ctas = Array.from(document.querySelectorAll('button, a, input[type=submit], input[type=button], [role=button]'))
    .filter(isVisible).slice(0, 1200).map((el) => {
      const r = el.getBoundingClientRect();
      const svgUse = el.querySelector("use");
      const hint = [el.getAttribute("aria-label"), el.title, el.getAttribute("name"), el.getAttribute("data-action"), typeof el.className === "string" ? el.className : "",
        el.querySelector("svg") && el.querySelector("svg").getAttribute("class"), svgUse && (svgUse.getAttribute("href") || svgUse.getAttribute("xlink:href"))]
        .filter(Boolean).join(" ").slice(0, 160);
      return { text: clean(el.innerText || el.value || el.getAttribute("aria-label") || el.title).slice(0, 60), hint,
        top: absTop(el), width: Math.round(r.width), height: Math.round(r.height), tag: el.tagName.toLowerCase(),
        disabled: !!el.disabled || el.getAttribute("aria-disabled") === "true", fixed: fixedAncestor(el) };
    }).filter((c) => c.text || c.hint);
  // A small number flanked by two clickable elements is a quantity stepper, even when the buttons are icon-only.
  const isClickable = (e) => e && (e.matches("button, a, [role=button], input[type=button]") || !!e.querySelector("button, svg"));
  const qtySteppers = Array.from(document.querySelectorAll("span, div, p, input")).filter((el) => {
    const v = el.tagName === "INPUT" ? el.value : (el.children.length === 0 ? el.textContent : "");
    return /^\s*\d{1,2}\s*$/.test(v || "") && isVisible(el) && isClickable(el.previousElementSibling) && isClickable(el.nextElementSibling);
  }).length;

  const images = Array.from(document.images).slice(0, 400).map((i) => {
    const r = i.getBoundingClientRect();
    return { src: (i.currentSrc || i.src || "").slice(0, 400), naturalWidth: i.naturalWidth, displayWidth: Math.round(r.width), top: absTop(i), visible: isVisible(i) };
  });

  const inputs = Array.from(document.querySelectorAll("input, textarea, select")).filter(isVisible).slice(0, 200).map((el) => ({
    tag: el.tagName.toLowerCase(), type: (el.getAttribute("type") || "").toLowerCase(), name: el.name || "",
    placeholder: el.getAttribute("placeholder") || "", label: labelOf(el), autocomplete: el.getAttribute("autocomplete") || "",
  }));
  const radioGroups = Array.from(new Set(Array.from(document.querySelectorAll('input[type=radio]')).map((r) => r.name).filter(Boolean))).slice(0, 20);

  const fixedElements = [];
  for (const el of Array.from(document.querySelectorAll("body *")).slice(0, 8000)) {
    const s = getComputedStyle(el);
    if (s.position !== "fixed" && s.position !== "sticky") continue;
    if (!isVisible(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= vh) continue;
    const visW = Math.min(r.right, vw) - Math.max(r.left, 0), visH = Math.min(r.bottom, vh) - Math.max(r.top, 0);
    if (visW <= 0 || visH <= 0) continue;
    if (el.parentElement && fixedElements.some((f) => f._el && f._el.contains(el))) continue;
    fixedElements.push({ _el: el, top: Math.round(r.top), height: Math.round(r.height), width: Math.round(r.width),
      coverage: Math.round((visW * visH) / (vw * vh) * 100) / 100, text: clean(el.innerText).slice(0, 160),
      zIndex: parseInt(s.zIndex, 10) || 0, edge: r.top <= 5 ? "top" : r.bottom >= vh - 5 ? "bottom" : "middle" });
  }

  const strikePrices = Array.from(document.querySelectorAll('s, del, strike, [class*="compare" i], [class*="mrp" i], [class*="was-price" i], [class*="original-price" i], [class*="strike" i]'))
    .filter((el) => isVisible(el) && /\\d/.test(el.innerText || "")).length;
  const videos = document.querySelectorAll('video, iframe[src*="youtube"], iframe[src*="vimeo"]').length;

  const ld = [];
  document.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try { const j = JSON.parse(s.textContent); (Array.isArray(j) ? j : [j]).forEach((x) => { if (x && x["@graph"]) ld.push(...x["@graph"]); else if (x) ld.push(x); }); } catch (e) {}
  });
  const types = ld.flatMap((x) => [].concat(x["@type"] || [])).map(String);
  const p = ld.find((x) => [].concat(x["@type"] || []).includes("Product"));
  let product = null;
  if (p) {
    const offer = [].concat(p.offers || [])[0] || {};
    const o2 = offer.offers ? [].concat(offer.offers)[0] : offer;
    const ar = p.aggregateRating || {};
    product = { name: p.name || null, price: String(o2.price ?? offer.lowPrice ?? "") || null, currency: o2.priceCurrency || offer.priceCurrency || null,
      availability: o2.availability || null, ratingValue: ar.ratingValue != null ? String(ar.ratingValue) : null,
      reviewCount: ar.reviewCount != null ? String(ar.reviewCount) : ar.ratingCount != null ? String(ar.ratingCount) : null,
      images: [].concat(p.image || []).length };
  }

  const html = document.documentElement.outerHTML.slice(0, 400000);
  const platform = window.Shopify ? "Shopify" : /wp-content|woocommerce/i.test(html) ? "WooCommerce" : /Magento_|\\/static\\/version\\d+\\/frontend\\/|mage\\/cookies/.test(html) ? "Magento"
    : /cdn\\.bigcommerce/.test(html) ? "BigCommerce" : /wix\\.com|wixstatic/.test(html) ? "Wix" : /__NEXT_DATA__|\\/_next\\/static\\//.test(html) ? "Next.js (custom)" : null;
  let fbqPixelIds = [];
  try { if (window.fbq && window.fbq.getState) fbqPixelIds = window.fbq.getState().pixels.map((p) => String(p.id)); } catch (e) {}

  return {
    url: location.href, title: document.title || "",
    metaDescription: (document.querySelector('meta[name="description"]') || {}).content || null,
    headings: Array.from(document.querySelectorAll("h1, h2, h3")).filter(isVisible).slice(0, 60).map((h) => ({ level: +h.tagName[1], text: clean(h.innerText).slice(0, 140) })).filter((h) => h.text),
    text, mainText, firstScreenText: firstScreen.join(" ").slice(0, 4000), links, ctas, qtySteppers, images, inputs,
    selects: document.querySelectorAll("select").length, radioGroups,
    fixedElements: fixedElements.map(({ _el, ...f }) => f).slice(0, 30), strikePrices, videos,
    jsonLdTypes: Array.from(new Set(types)).slice(0, 30), product, platform,
    fbqPresent: typeof window.fbq === "function", fbqPixelIds,
    scrollHeight: document.body ? document.body.scrollHeight : 0, viewport: { width: vw, height: vh },
  };
})()`;

export async function collectEvidence(page: Page): Promise<PageEvidence> {
  return (await page.evaluate(COLLECT)) as PageEvidence;
}

/** Facts that only show up after scrolling: is there a sticky header / sticky purchase bar? */
export async function collectScrolledState(page: Page): Promise<{ topBar: string | null; bottomBar: string | null }> {
  return (await page.evaluate(`(async () => {
    window.scrollTo(0, Math.min(document.body.scrollHeight - window.innerHeight, Math.max(1400, window.innerHeight * 2)));
    await new Promise((r) => setTimeout(r, 900));
    const vw = window.innerWidth, vh = window.innerHeight;
    let topBar = null, bottomBar = null;
    for (const el of Array.from(document.querySelectorAll("body *")).slice(0, 8000)) {
      const s = getComputedStyle(el);
      if (s.position !== "fixed" && s.position !== "sticky") continue;
      if (s.visibility === "hidden" || s.display === "none" || Number(s.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < vw * 0.6 || r.height < 30 || r.height > vh * 0.4) continue;
      const t = (el.innerText || "").replace(/\\s+/g, " ").trim().slice(0, 160) || (el.querySelector("a,button") ? "[icons]" : "");
      if (!t) continue;
      if (r.top <= 2 && r.bottom > 20 && !topBar) topBar = t;
      if (r.bottom >= vh - 2 && r.top < vh - 20 && !bottomBar) bottomBar = t;
    }
    window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 300));
    return { topBar, bottomBar };
  })()`)) as { topBar: string | null; bottomBar: string | null };
}

/**
 * Behave like a visitor's first touch: many stores delay tracking and app scripts until the first
 * scroll/touch/mouse event. Without this, a headless visit can under-report Pixel events.
 */
export async function simulateFirstInteraction(page: Page) {
  await page.mouse.move(200, 400).catch(() => {});
  await page.mouse.wheel(0, 250).catch(() => {});
  await page
    .evaluate(`(() => {
      for (const t of ["touchstart", "mousemove", "keydown", "scroll", "wheel", "pointerdown"]) {
        try { window.dispatchEvent(new Event(t)); document.dispatchEvent(new Event(t)); } catch (e) {}
      }
    })()`)
    .catch(() => {});
  await page.waitForTimeout(1500);
}
