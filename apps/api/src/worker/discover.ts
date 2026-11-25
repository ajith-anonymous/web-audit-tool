import type { PageEvidence } from "./evidence.js";
import { isSameSite } from "./browser.js";

const PRODUCT_PATTERNS = [
  /\/products?\/[^/?#]+/i,
  /\/p\/[^/?#]+/i,
  /\/pd\/[^/?#]+/i,
  /\/item\/[^/?#]+/i,
  /-p-?\d{3,}(?:\.html)?(?:[?#]|$)/i,
  /\/dp\/[A-Z0-9]{6,}/,
  /\/[a-z0-9-]+-\d{4,}\.html(?:[?#]|$)/i,
  /\/[a-z0-9-]+[~_]\d{3,}(?:\.html?)?(?:[?#]|$)/i, // e.g. /rings/the-gianna-ring~29595.html
  /\/[a-z0-9-]+\/\d{6,}\/buy\/?(?:[?#]|$)/i, // e.g. /men-jackets/name/10377040920738/buy
  /\/[a-z0-9-]{8,}\/\d{6,}\/?(?:[?#]|$)/i, // slug followed by a long numeric product id
];
const COLLECTION_PATTERNS = [
  /\/collections\/(?!all\/?$)[^/?#]+\/?(?:[?#]|$)/i,
  /\/collections\/all\/?(?:[?#]|$)/i,
  /\/(?:category|categories|c|shop|catalog|department)\/[^?#]+/i,
  /\/(?:jewellery|jewelry|rings|earrings|necklaces|pendants|bracelets|bangles|men|women|kids|sale|new-arrivals|bestsellers?)(?:[/?#]|$)/i,
];
const EXCLUDE = /\/(?:account|login|signin|sign-in|register|signup|wishlist|blogs?|pages\/(?:contact|about|faq|privacy|terms|refund|shipping)|policies|search|cart|checkout|track|orders?)(?:[/?#]|$)|\.(?:pdf|jpg|png|zip)(?:[?#]|$)|^mailto:|^tel:/i;

export function classifyUrl(href: string): "product" | "collection" | "cart" | "checkout" | "other" {
  let u: URL;
  try {
    u = new URL(href);
  } catch {
    return "other";
  }
  const path = u.pathname;
  if (/\/checkouts?(?:[/?#]|$)/i.test(path)) return "checkout";
  if (/\/(?:cart|bag|basket)(?:[/?#.]|$)/i.test(path)) return "cart";
  if (EXCLUDE.test(path)) return "other";
  if (PRODUCT_PATTERNS.some((r) => r.test(path))) return "product";
  if (COLLECTION_PATTERNS.some((r) => r.test(path))) return "collection";
  return "other";
}

function normalize(href: string) {
  try {
    const u = new URL(href);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|ref|_pos|_sid|_ss|variant|fbclid|gclid)/i.test(k)) u.searchParams.delete(k);
    return u.toString().replace(/\/$/, "");
  } catch {
    return href;
  }
}

export interface Candidates {
  collections: string[];
  products: string[];
  cart: string | null;
  checkout: string | null;
}

/** Rank same-site links by what they look like. Navigation links rank first for collections. */
export function findCandidates(ev: PageEvidence, root: string): Candidates {
  const seen = new Set<string>();
  const collections: { url: string; score: number }[] = [];
  const products: { url: string; score: number }[] = [];
  let cart: string | null = null;
  let checkout: string | null = null;

  for (const l of ev.links) {
    let host: string;
    try {
      host = new URL(l.href).hostname;
    } catch {
      continue;
    }
    if (!isSameSite(host, root)) continue;
    const url = normalize(l.href);
    const kind = /^(cart|bag|basket|my cart|my bag|shopping bag)$/i.test(l.text) ? "cart" : classifyUrl(url);
    if (kind === "cart") cart ??= url;
    if (kind === "checkout") checkout ??= url;
    if (seen.has(url)) continue;
    seen.add(url);
    if (kind === "collection") collections.push({ url, score: (l.inNav ? 10 : 0) + (l.visible ? 2 : 0) - (/sale|gift|offer/i.test(url) ? 3 : 0) });
    if (kind === "product") products.push({ url, score: (l.visible ? 2 : 0) + (l.top < 3000 ? 1 : 0) });
  }
  // Links repeated on the page (menu + body) are the store's main categories.
  const freq = new Map<string, number>();
  for (const l of ev.links) {
    const u = normalize(l.href);
    freq.set(u, (freq.get(u) ?? 0) + 1);
  }
  for (const c of collections) c.score += Math.min(3, (freq.get(c.url) ?? 1) - 1) * 2 - (/watch|coin|gift|card|voucher|sale|offer|blog/i.test(c.url) ? 6 : 0);

  // No category links (e.g. JavaScript-only menus)? Derive them from product URLs like /men-jackets/<name>/<id>.
  if (collections.length === 0) {
    const parents = new Map<string, number>();
    for (const p of products) {
      const u = new URL(p.url);
      const first = u.pathname.split("/").filter(Boolean)[0];
      if (first && !/^(products?|p|pd|item|dp|buy|shop)$/i.test(first) && u.pathname.split("/").filter(Boolean).length >= 2) {
        const parent = `${u.origin}/${first}`;
        parents.set(parent, (parents.get(parent) ?? 0) + 1);
      }
    }
    for (const [url, n] of parents) if (n >= 2) collections.push({ url, score: n });
  }
  const byScore = (a: { score: number }, b: { score: number }) => b.score - a.score;
  return {
    collections: collections.sort(byScore).map((c) => c.url),
    products: products.sort(byScore).map((p) => p.url),
    cart,
    checkout,
  };
}

/** Does a rendered page look like a product listing? */
export function looksLikePlp(ev: PageEvidence, root: string) {
  const productLinks = new Set(
    ev.links.filter((l) => classifyUrl(l.href) === "product" && isSameSite(new URL(l.href).hostname, root)).map((l) => normalize(l.href)),
  );
  return productLinks.size >= 4 || ev.jsonLdTypes.includes("ItemList") || ev.jsonLdTypes.includes("CollectionPage");
}

const ATC = /\b(add to (cart|bag|basket)|add to shopping bag|buy now)\b/i;
/** Does a rendered page look like a product detail page? */
export function looksLikePdp(ev: PageEvidence) {
  return ev.jsonLdTypes.includes("Product") || ev.ctas.some((c) => ATC.test(c.text));
}

export function productLinksOn(ev: PageEvidence, root: string): string[] {
  const out: string[] = [];
  for (const l of ev.links) {
    if (!l.visible || classifyUrl(l.href) !== "product") continue;
    try {
      if (!isSameSite(new URL(l.href).hostname, root)) continue;
    } catch {
      continue;
    }
    const u = normalize(l.href);
    if (!out.includes(u)) out.push(u);
  }
  return out;
}
