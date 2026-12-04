import type {
  CheckResult,
  Confidence,
  Effort,
  Finding,
  FindingCategory,
  PerformanceReport,
  PixelReport,
  Severity,
} from "@website-audit/shared";
import type { PageEvidence } from "./evidence.js";
import { classifyUrl } from "./discover.js";

/* ------------------------------------------------------------------ */
/* Evidence gathered by the pipeline                                   */
/* ------------------------------------------------------------------ */

export interface ScrolledState {
  topBar: string | null;
  bottomBar: string | null;
}
export interface CapturedPage {
  ev: PageEvidence;
  screenshotPath: string | null;
  scrolled?: ScrolledState;
}
export interface CartTest {
  attempted: boolean;
  pdpUrl: string | null;
  buttonText: string | null;
  /** true = confirmed added; false = clicked but nothing was added; null = could not tell */
  added: boolean | null;
  addedSignal: string | null;
  confirmation: string | null;
  variantValidation: "enforced" | "not_enforced" | "preselected" | "not_applicable" | "unknown";
  variantNote: string | null;
  error: string | null;
}
export interface CartPageTest {
  page: CapturedPage | null;
  quantityChange: "updated" | "no_change" | "not_tested";
  emptyCart: boolean;
}
export interface CheckoutTest {
  reached: boolean;
  page: CapturedPage | null;
  note: string | null;
}
export interface AuditEvidence {
  root: string;
  home: (CapturedPage & { popups: PageEvidence["fixedElements"]; horizontalOverflowPx: number; pageErrors: number }) | null;
  plps: CapturedPage[];
  pdps: CapturedPage[];
  cartTest: CartTest;
  cartPage: CartPageTest;
  checkout: CheckoutTest;
  pixel: PixelReport;
  performance: PerformanceReport;
  sameSiteFailedRequests: { url: string; status: number | null; error: string | null }[];
  pageErrorSamples: string[];
}

/* ------------------------------------------------------------------ */
/* Rule definitions                                                    */
/* ------------------------------------------------------------------ */

interface Rule {
  id: string;
  category: FindingCategory;
  title: string;
  severity: Severity;
  effort: Effort;
  userImpact: string;
  recommendation: string;
}

const R = (r: Rule) => r;
export const RULES = {
  // Homepage
  homeSticky: R({ id: "home.sticky_nav", category: "Homepage", title: "No sticky header on mobile", severity: "Medium", effort: "Low",
    userImpact: "Once shoppers scroll, menu, search and cart disappear, so moving to another category or checking out takes extra scrolling.",
    recommendation: "Make the mobile header (logo, menu, search, cart) stick to the top on scroll, or reveal it on scroll-up." }),
  homeCategories: R({ id: "home.category_nav", category: "Homepage", title: "Key categories are hard to reach from the homepage", severity: "High", effort: "Medium",
    userImpact: "Visitors arriving from an ad can't jump straight to the category they came for, which increases bounce.",
    recommendation: "Expose the top 4–8 categories as links in the header menu and as a tappable category strip near the top of the homepage." }),
  homeDiscovery: R({ id: "home.product_discovery", category: "Homepage", title: "Few products featured on the homepage", severity: "Medium", effort: "Medium",
    userImpact: "Without bestsellers or new arrivals on the homepage, shoppers must browse menus before seeing a single product.",
    recommendation: "Add Bestsellers / New Arrivals product rails with price and image directly on the homepage." }),
  homeSocialProof: R({ id: "home.social_proof", category: "Homepage", title: "No visible social proof on the homepage", severity: "Medium", effort: "Low",
    userImpact: "New visitors from ads have no reason to trust an unfamiliar brand, which lowers conversion from cold traffic.",
    recommendation: "Add a reviews/testimonials section, star ratings on featured products, or a customer count / press mentions block." }),
  homeDirect: R({ id: "home.direct_conversion", category: "Homepage", title: "No direct shopping actions on the homepage", severity: "Low", effort: "Low",
    userImpact: "Shoppers ready to buy need extra taps to reach a product they already want.",
    recommendation: "Add Shop Now buttons on hero banners and Quick Add / Add to Cart on featured product cards." }),
  homePopups: R({ id: "home.popups", category: "Homepage", title: "Pop-up interrupts the first visit", severity: "Medium", effort: "Low",
    userImpact: "A large overlay on a phone hides the page right after the ad click; many visitors close the tab instead of the pop-up.",
    recommendation: "Delay the pop-up (e.g. after 30–45s or on exit intent), make it a small bottom sheet on mobile, and keep the close button large and obvious." }),
  homeOverflow: R({ id: "home.mobile_overflow", category: "Homepage", title: "Page scrolls sideways on mobile", severity: "High", effort: "Low",
    userImpact: "Horizontal scrolling makes the layout feel broken and can hide content or buttons off-screen.",
    recommendation: "Find the element wider than the viewport (often a carousel, table or fixed-width banner) and constrain it to 100% width." }),
  homeValueProp: R({ id: "home.value_prop", category: "Homepage", title: "First screen has almost no readable text", severity: "Medium", effort: "Medium",
    userImpact: "If the offer only exists inside an image, it can be unreadable on small screens and isn't read by search engines or screen readers.",
    recommendation: "Put a short live-text headline in the hero that says what you sell and why it's different, with one clear Shop CTA." }),

  // PLP
  plpPrice: R({ id: "plp.price_visibility", category: "Product Listing Page", title: "Prices are not visible on product cards", severity: "High", effort: "Low",
    userImpact: "Shoppers can't compare products without opening each one, so many leave the listing.",
    recommendation: "Show selling price (and MRP with discount where applicable) on every product card." }),
  plpFilters: R({ id: "plp.filters", category: "Product Listing Page", title: "No filters on the product listing page", severity: "High", effort: "Medium",
    userImpact: "Shoppers can't narrow by size, price, colour or material, so finding a suitable product takes too long.",
    recommendation: "Add a Filter button on mobile with the attributes that matter for this catalogue (price, size, colour, material/metal, type)." }),
  plpSort: R({ id: "plp.sorting", category: "Product Listing Page", title: "No sorting options on the product listing page", severity: "Medium", effort: "Low",
    userImpact: "Price-sensitive or trend-seeking shoppers can't reorder products to what they care about.",
    recommendation: "Add Sort with Price (low–high, high–low), Bestselling/Popularity and Newest." }),
  plpQuickAtc: R({ id: "plp.quick_atc", category: "Product Listing Page", title: "No Quick Add to Cart on product cards", severity: "Low", effort: "Medium",
    userImpact: "Every purchase needs a full PDP visit, which slows down repeat or decisive buyers.",
    recommendation: "Add a Quick Add button on cards (with a variant picker sheet for multi-variant products)." }),
  plpWishlist: R({ id: "plp.wishlist", category: "Product Listing Page", title: "No wishlist on product cards", severity: "Low", effort: "Medium",
    userImpact: "Browsers not ready to buy have no easy way to save products and come back.",
    recommendation: "Once core funnel issues are fixed, add a wishlist heart on product cards and PDPs." }),
  plpBadges: R({ id: "plp.badges", category: "Product Listing Page", title: "No product badges on listings", severity: "Low", effort: "Low",
    userImpact: "Without Bestseller / New / Low stock labels, shoppers get no cues about what's popular or scarce.",
    recommendation: "Add genuine badges such as Bestseller, New Arrival or Only few left on product cards." }),
  plpDiscount: R({ id: "plp.discount", category: "Product Listing Page", title: "Discount information not shown on product cards", severity: "Medium", effort: "Low",
    userImpact: "Shoppers don't see savings at a glance, which weakens the pull of offers advertised in ads.",
    recommendation: "Show MRP struck through next to the selling price and a % OFF tag on discounted products." }),

  // Search (site-wide)
  search: R({ id: "site.search", category: "Product Listing Page", title: "No visible search", severity: "Medium", effort: "Medium",
    userImpact: "Shoppers looking for a specific product have to browse category by category.",
    recommendation: "Add a search icon in the mobile header that opens a search field with product suggestions." }),

  // PDP
  pdpPrice: R({ id: "pdp.price", category: "Product Detail Page", title: "Price not visible in the first screen of the product page", severity: "High", effort: "Low",
    userImpact: "Shoppers have to scroll to find the price, the first thing most people check.",
    recommendation: "Place product name and price (with MRP and discount) directly below the main image." }),
  pdpMrp: R({ id: "pdp.mrp_discount", category: "Product Detail Page", title: "No MRP or discount shown on product pages", severity: "Medium", effort: "Low",
    userImpact: "If products are discounted, shoppers don't see the saving; if not, there is no anchor price.",
    recommendation: "Show MRP struck through with the % discount next to the selling price where a discount applies." }),
  pdpImages: R({ id: "pdp.images", category: "Product Detail Page", title: "Too few product images", severity: "High", effort: "Medium",
    userImpact: "Shoppers can't judge the product from one angle, which raises hesitation and returns.",
    recommendation: "Show at least 4–6 images (angles, close-ups, on-model/in-hand scale shots)." }),
  pdpVideo: R({ id: "pdp.video", category: "Product Detail Page", title: "No product video", severity: "Low", effort: "Medium",
    userImpact: "Video shows sparkle, fit and movement better than photos, especially for jewellery and apparel.",
    recommendation: "Add a short (10–20s) product video to the image gallery for key products." }),
  pdpSizeGuide: R({ id: "pdp.size_guide", category: "Product Detail Page", title: "Size options without a size guide", severity: "Medium", effort: "Low",
    userImpact: "Shoppers unsure of their size either abandon or order the wrong size and return it.",
    recommendation: "Add a Size Guide link next to the size selector with measurements and how-to-measure instructions." }),
  pdpDescription: R({ id: "pdp.description", category: "Product Detail Page", title: "Product details are thin or hard to find", severity: "Medium", effort: "Medium",
    userImpact: "Shoppers can't confirm material, dimensions or care, and leave to research elsewhere.",
    recommendation: "Add a clear Product Details section (material, dimensions, weight, care, what's included) in collapsible tabs." }),
  pdpRelated: R({ id: "pdp.related", category: "Product Detail Page", title: "No related product recommendations", severity: "Low", effort: "Medium",
    userImpact: "Shoppers who don't like this product hit a dead end instead of discovering alternatives.",
    recommendation: "Add 'You may also like' and 'Complete the look' rails below the product details." }),
  pdpCod: R({ id: "pdp.cod", category: "Product Detail Page", title: "Cash on Delivery availability not mentioned", severity: "High", effort: "Low",
    userImpact: "Many Indian shoppers only buy when COD is available; if it isn't stated they assume it isn't offered.",
    recommendation: "State 'Cash on Delivery available' near the Add to Cart button (and any COD fee)." }),
  pdpReturns: R({ id: "pdp.returns", category: "Product Detail Page", title: "Return / exchange policy not shown near purchase", severity: "High", effort: "Low",
    userImpact: "Uncertainty about returns is a top reason first-time buyers hesitate.",
    recommendation: "Add a short line or icon row near Add to Cart (e.g. 'Easy 15-day returns & exchange') linking to the policy." }),
  pdpShipping: R({ id: "pdp.shipping", category: "Product Detail Page", title: "Shipping / delivery information missing on product page", severity: "Medium", effort: "Low",
    userImpact: "Shoppers don't know when the product will arrive or whether shipping costs extra.",
    recommendation: "Show delivery timeline and shipping charges (or 'Free shipping') near the price." }),
  pdpPincode: R({ id: "pdp.pincode", category: "Product Detail Page", title: "No pincode delivery checker", severity: "Medium", effort: "Medium",
    userImpact: "Shoppers can't confirm delivery to their area and date before adding to cart.",
    recommendation: "Add a pincode checker that returns serviceability, COD availability and an estimated delivery date." }),
  pdpReviews: R({ id: "pdp.reviews", category: "Product Detail Page", title: "No reviews or ratings on product pages", severity: "High", effort: "Medium",
    userImpact: "Without reviews shoppers lack the social proof that most strongly drives purchase decisions.",
    recommendation: "Install a reviews app, show the star rating and count under the product title, and request reviews post-delivery." }),
  pdpUgc: R({ id: "pdp.ugc", category: "Product Detail Page", title: "No customer photos or videos", severity: "Low", effort: "Medium",
    userImpact: "Real customer imagery shows the product as it looks in real life and builds trust.",
    recommendation: "Collect photo reviews and show customer photos/Instagram UGC on the PDP." }),
  pdpAtcMissing: R({ id: "pdp.atc_missing", category: "Product Detail Page", title: "No Add to Cart button found on product page", severity: "Critical", effort: "Medium",
    userImpact: "Shoppers can't buy from the product page.",
    recommendation: "Make sure every in-stock product page shows a clear Add to Cart button." }),
  pdpAtcBelowFold: R({ id: "pdp.atc_fold", category: "Product Detail Page", title: "Add to Cart is below the first screen", severity: "Medium", effort: "Low",
    userImpact: "Shoppers must scroll before they even see how to buy.",
    recommendation: "Move the Add to Cart button higher, or add a sticky Add to Cart bar on mobile." }),
  pdpBuyNow: R({ id: "pdp.buy_now", category: "Product Detail Page", title: "No Buy Now option", severity: "Low", effort: "Low",
    userImpact: "Decisive shoppers from ads can't skip the cart and go straight to checkout.",
    recommendation: "Add a Buy Now button next to Add to Cart that goes directly to checkout." }),
  pdpSticky: R({ id: "pdp.sticky_cta", category: "Product Detail Page", title: "No sticky Add to Cart on mobile", severity: "High", effort: "Low",
    userImpact: "After scrolling through images, details and reviews, the buy button is far off-screen when the shopper decides.",
    recommendation: "Add a sticky bottom bar on mobile with price and Add to Cart / Buy Now once the main button scrolls out of view." }),

  // Cart
  atcFails: R({ id: "cart.atc_function", category: "Cart", title: "Add to Cart did not add the product", severity: "Critical", effort: "Medium",
    userImpact: "Shoppers who try to buy can't, so every such visit is lost revenue.",
    recommendation: "Reproduce on mobile, check the browser console and the cart API response, and fix the Add to Cart flow." }),
  variantValidation: R({ id: "cart.variant_validation", category: "Cart", title: "Product can be added without choosing a required variant", severity: "High", effort: "Low",
    userImpact: "Shoppers end up with the wrong size/colour, causing returns and support load.",
    recommendation: "Disable Add to Cart until a variant is selected and show a clear 'Please select a size' message." }),
  cartConfirm: R({ id: "cart.confirmation", category: "Cart", title: "No clear confirmation after Add to Cart", severity: "High", effort: "Low",
    userImpact: "Shoppers aren't sure the item was added and tap again or leave.",
    recommendation: "Open a cart drawer or show a toast with the product, price and a View Cart / Checkout button after adding." }),
  cartAccess: R({ id: "cart.access", category: "Cart", title: "Cart icon not found in the header", severity: "High", effort: "Low",
    userImpact: "Shoppers can't easily get back to their cart from other pages.",
    recommendation: "Keep a cart icon with item count in the top-right of the header on every page." }),
  cartQty: R({ id: "cart.quantity", category: "Cart", title: "No quantity controls in the cart", severity: "Medium", effort: "Low",
    userImpact: "Shoppers can't change quantity without removing and re-adding the product.",
    recommendation: "Add − / + quantity steppers to each cart line." }),
  cartRemove: R({ id: "cart.remove", category: "Cart", title: "No obvious way to remove items from the cart", severity: "Medium", effort: "Low",
    userImpact: "Shoppers who can't remove an item may abandon the whole cart.",
    recommendation: "Add a visible Remove (or trash icon) control on each cart line." }),
  cartShipping: R({ id: "cart.shipping", category: "Cart", title: "Shipping charges not explained in the cart", severity: "Medium", effort: "Low",
    userImpact: "Unexpected shipping costs at checkout are a leading cause of cart abandonment.",
    recommendation: "Show shipping charges (or 'Free shipping') in the cart summary before checkout." }),
  cartFreeShip: R({ id: "cart.free_shipping_threshold", category: "Cart", title: "No free-shipping progress message", severity: "Low", effort: "Low",
    userImpact: "A 'You're ₹X away from free shipping' prompt raises average order value.",
    recommendation: "If you offer free shipping above a threshold, show a progress bar/message in the cart." }),
  cartCheckout: R({ id: "cart.checkout_cta", category: "Cart", title: "Checkout button not found in the cart", severity: "Critical", effort: "Low",
    userImpact: "Shoppers can't progress from cart to payment.",
    recommendation: "Show a prominent Checkout / Place Order button, sticky at the bottom of the cart on mobile." }),

  // Checkout
  coGuest: R({ id: "checkout.guest", category: "Checkout", title: "Checkout requires an account", severity: "High", effort: "Medium",
    userImpact: "Forced sign-up is one of the most common reasons for checkout abandonment.",
    recommendation: "Allow guest checkout with phone/email only; offer account creation after the order." }),
  coSummary: R({ id: "checkout.order_summary", category: "Checkout", title: "Order summary not visible at checkout", severity: "Medium", effort: "Low",
    userImpact: "Shoppers want to re-check items, discounts and the total before paying.",
    recommendation: "Show an order summary (items, discounts, shipping, total) on every checkout step, collapsible on mobile." }),
  coCoupon: R({ id: "checkout.coupon", category: "Checkout", title: "No coupon / promo code field at checkout", severity: "Low", effort: "Low",
    userImpact: "Shoppers with an ad or influencer code can't apply it and may abandon to look for help.",
    recommendation: "Add a compact 'Apply coupon' field in the order summary." }),
  coShipping: R({ id: "checkout.shipping_info", category: "Checkout", title: "Delivery timeline / charges not shown at checkout", severity: "Medium", effort: "Low",
    userImpact: "Shoppers don't know when the order will arrive or what shipping costs before paying.",
    recommendation: "Show estimated delivery date and shipping charges before the payment step." }),
  coTrust: R({ id: "checkout.trust", category: "Checkout", title: "Few trust signals at checkout", severity: "Medium", effort: "Low",
    userImpact: "Payment is the highest-anxiety moment; missing security and return cues increase drop-off.",
    recommendation: "Add secure-payment badges, a short returns line and a support contact near the pay button." }),
  coCod: R({ id: "checkout.cod", category: "Checkout", title: "Cash on Delivery not found anywhere in the journey", severity: "High", effort: "Medium",
    userImpact: "For many Indian shoppers COD is a requirement; without it they won't place a first order.",
    recommendation: "Offer COD (with a small fee if needed to deter fake orders) and make it visible on PDP, cart and payment step." }),

  // Tracking
  pixelMissing: R({ id: "tracking.pixel", category: "Tracking", title: "Meta Pixel not detected", severity: "Critical", effort: "Low",
    userImpact: "Meta ads can't optimise for conversions or retarget visitors without the Pixel, so ad spend is used inefficiently.",
    recommendation: "Install the Meta Pixel (via the platform's Meta app or GTM) with PageView, ViewContent, AddToCart, InitiateCheckout and Purchase, plus the Conversions API." }),
  pixelEvent: R({ id: "tracking.event", category: "Tracking", title: "Meta Pixel event not firing", severity: "High", effort: "Low",
    userImpact: "Meta can't see this step of the funnel, which weakens optimisation and retargeting audiences.",
    recommendation: "Fire the standard event on this action and verify it in Meta Events Manager > Test Events." }),

  // Performance
  perfLcp: R({ id: "perf.lcp", category: "Performance", title: "Slow Largest Contentful Paint on mobile", severity: "High", effort: "Medium",
    userImpact: "The main content appears late; on ad traffic, every extra second of loading loses visitors.",
    recommendation: "Compress and correctly size the hero image (WebP/AVIF, srcset), preload it, and defer non-critical scripts and apps." }),
  perfCls: R({ id: "perf.cls", category: "Performance", title: "Layout shifts while the page loads", severity: "Medium", effort: "Medium",
    userImpact: "Content jumps while loading, causing mis-taps and a broken feel.",
    recommendation: "Reserve space for images, banners and app widgets (width/height or aspect-ratio) and avoid injecting content above existing content." }),
  perfScore: R({ id: "perf.score", category: "Performance", title: "Low mobile PageSpeed performance score", severity: "High", effort: "High",
    userImpact: "Slow mobile pages lower conversion rate and increase ad costs (landing page experience).",
    recommendation: "Audit third-party apps/scripts, compress images, lazy-load below-the-fold media and reduce JavaScript." }),
  perfImages: R({ id: "perf.large_images", category: "Performance", title: "Very large images", severity: "Medium", effort: "Low",
    userImpact: "Heavy images slow down pages on mobile data and burn shoppers' data.",
    recommendation: "Serve images under ~200 KB in WebP/AVIF at the size they're displayed." }),
  perfOversized: R({ id: "perf.oversized_images", category: "Performance", title: "Images much larger than their display size", severity: "Low", effort: "Low",
    userImpact: "The browser downloads far more pixels than needed, wasting bandwidth.",
    recommendation: "Use responsive images (srcset/sizes or the platform's image CDN width parameter)." }),
  perfFailed: R({ id: "perf.failed_requests", category: "Performance", title: "Broken requests on the site", severity: "Medium", effort: "Low",
    userImpact: "Missing files can mean broken images, scripts or tracking.",
    recommendation: "Fix or remove the failing URLs listed below." }),
  perfJsErrors: R({ id: "perf.js_errors", category: "Performance", title: "JavaScript errors on page load", severity: "Medium", effort: "Medium",
    userImpact: "Script errors can break menus, add-to-cart or tracking for some users.",
    recommendation: "Check the errors listed below in the browser console and fix the failing scripts or apps." }),
} satisfies Record<string, Rule>;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const has = (text: string, re: RegExp) => re.test(text);
const CURRENCY = /(₹|rs\.?\s?\d|inr\s?\d|\$\s?\d|€\s?\d|£\s?\d)/i;
const CURRENCY_G = /(₹|rs\.?\s?(?=\d)|inr\s?(?=\d)|\$\s?(?=\d)|€|£)\s?\d[\d,]*/gi;
const ATC = /\b(add to (cart|bag|basket)|add to shopping bag)\b/i;
const BUY_NOW = /\bbuy (it )?now\b/i;
export const CHECKOUT_CTA = /check ?out|place order|proceed|continue|select (delivery )?address|pay now|buy now|confirm order|go to payment/i;
const quote = (s: string, n = 90) => `“${s.length > n ? s.slice(0, n - 1) + "…" : s}”`;

class Collector {
  checks: CheckResult[] = [];
  findings: Finding[] = [];
  private n = 0;

  pass(rule: Rule, detail: string, pageUrl: string | null) {
    this.checks.push({ id: rule.id, category: rule.category, title: rule.title, status: "pass", detail, pageUrl });
  }
  notVerified(rule: Rule, detail: string, pageUrl: string | null) {
    this.checks.push({ id: rule.id, category: rule.category, title: rule.title, status: "not_verified", detail, pageUrl });
  }
  issue(rule: Rule, observation: string, pageUrl: string | null, screenshotPath: string | null, confidence: Confidence, overrides: Partial<Rule> = {}) {
    const r = { ...rule, ...overrides };
    this.checks.push({ id: r.id, category: r.category, title: r.title, status: "issue", detail: observation, pageUrl });
    this.findings.push({
      id: `F${String(++this.n).padStart(2, "0")}`,
      checkId: r.id,
      category: r.category,
      issue: r.title,
      severity: r.severity,
      observation,
      userImpact: r.userImpact,
      recommendation: r.recommendation,
      pageUrl,
      screenshotPath,
      confidence,
      effort: r.effort,
      source: "automated-check",
    });
  }
}

/** Evaluate a presence check across several pages of one type. */
function acrossPages(
  c: Collector,
  rule: Rule,
  pages: CapturedPage[],
  test: (p: CapturedPage) => string | null, // returns evidence snippet if found
  missingText: (n: number) => string,
  confidence: Confidence = "medium",
) {
  if (pages.length === 0) return c.notVerified(rule, "No page of this type could be analysed.", null);
  const hits = pages.map((p) => ({ p, hit: test(p) }));
  const found = hits.filter((h) => h.hit);
  if (found.length > 0) {
    return c.pass(rule, `Found on ${found.length} of ${pages.length} page(s): ${found[0]!.hit}`, found[0]!.p.ev.url);
  }
  c.issue(rule, missingText(pages.length), pages[0]!.ev.url, pages[0]!.screenshotPath, confidence);
}

function textMatch(text: string, re: RegExp): string | null {
  const m = re.exec(text);
  if (!m) return null;
  const start = Math.max(0, m.index - 30);
  return quote(text.slice(start, m.index + m[0].length + 40).trim());
}

/* ------------------------------------------------------------------ */
/* The audit                                                           */
/* ------------------------------------------------------------------ */

export function runChecks(e: AuditEvidence): { checks: CheckResult[]; findings: Finding[] } {
  const c = new Collector();
  homepageChecks(c, e);
  plpChecks(c, e);
  pdpChecks(c, e);
  cartChecks(c, e);
  checkoutChecks(c, e);
  trackingChecks(c, e);
  performanceChecks(c, e);
  return c;
}

function homepageChecks(c: Collector, e: AuditEvidence) {
  const h = e.home;
  if (!h) {
    for (const r of [RULES.homeSticky, RULES.homeCategories, RULES.homeDiscovery, RULES.homeSocialProof, RULES.homeDirect, RULES.homePopups, RULES.homeOverflow])
      c.notVerified(r, "The homepage could not be analysed.", null);
    return;
  }
  const { ev } = h;
  const shot = h.screenshotPath;

  if (h.scrolled?.topBar) c.pass(RULES.homeSticky, `A header stays pinned after scrolling: ${quote(h.scrolled.topBar, 60)}`, ev.url);
  else c.issue(RULES.homeSticky, "After scrolling down the homepage on a 390px-wide phone, no header or menu bar remained fixed at the top of the screen.", ev.url, shot, "high");

  const navCollections = new Set(ev.links.filter((l) => l.inNav && classifyUrl(l.href) === "collection").map((l) => l.href.split("?")[0]));
  const menuButton = ev.ctas.find((x) => /\b(menu|hamburger|navigation|categories)\b/i.test(`${x.text} ${x.hint}`) && x.top < 200);
  if (navCollections.size >= 3) c.pass(RULES.homeCategories, `${navCollections.size} category links found in the header/menu.`, ev.url);
  else if (menuButton)
    c.notVerified(RULES.homeCategories, `Fewer than 3 category links are in the page markup, but there is a menu button (${quote(menuButton.text || "menu icon", 30)}) whose contents may load on tap. Check the menu manually.`, ev.url);
  else
    c.issue(RULES.homeCategories, navCollections.size === 0
      ? "No links to category/collection pages were found in the homepage header or menu."
      : `Only ${navCollections.size} category link(s) were found in the header/menu.`, ev.url, shot, "medium");

  const productLinks = new Set(ev.links.filter((l) => l.visible && classifyUrl(l.href) === "product").map((l) => l.href.split("?")[0]));
  if (productLinks.size >= 4) c.pass(RULES.homeDiscovery, `${productLinks.size} product links featured on the homepage.`, ev.url);
  else c.issue(RULES.homeDiscovery, `Only ${productLinks.size} product link(s) were visible on the homepage.`, ev.url, shot, "medium");

  const sp = textMatch(ev.text, /(\d[\d,.]*\+?\s*(happy )?(customers|reviews|ratings)|testimonials?|what our customers say|customer reviews|verified (buyer|purchase)|★|⭐|rated \d|\d(\.\d)?\s*\/\s*5|trustpilot|google reviews)/i);
  if (sp) c.pass(RULES.homeSocialProof, sp, ev.url);
  else c.issue(RULES.homeSocialProof, "No reviews, ratings, testimonials or customer counts were found in the homepage text.", ev.url, shot, "medium");

  const direct = ev.ctas.find((x) => /\b(shop now|add to (cart|bag)|quick (add|shop|view)|buy now|shop the)\b/i.test(x.text));
  if (direct) c.pass(RULES.homeDirect, `Found a direct action: ${quote(direct.text, 40)}`, ev.url);
  else c.issue(RULES.homeDirect, "No Shop Now, Quick Add or Add to Cart buttons were found on the homepage.", ev.url, shot, "medium");

  const blocking = h.popups.filter((p) => p.coverage >= 0.3 && p.edge !== "top");
  if (blocking.length) {
    const p = blocking[0]!;
    c.issue(RULES.homePopups, `About 5 seconds after load, an overlay covering ${Math.round(p.coverage * 100)}% of the phone screen appeared${p.text ? `: ${quote(p.text, 100)}` : "."}`, ev.url, shot, "high");
  } else c.pass(RULES.homePopups, "No large overlay covered the page in the first seconds after load.", ev.url);

  if (h.horizontalOverflowPx > 8) c.issue(RULES.homeOverflow, `The page is ${h.horizontalOverflowPx}px wider than the 390px phone screen.`, ev.url, shot, "high");
  else c.pass(RULES.homeOverflow, "No horizontal overflow at 390px width.", ev.url);

  if (ev.firstScreenText.replace(/\s/g, "").length < 40 && !ev.headings.some((x) => x.level === 1))
    c.issue(RULES.homeValueProp, `The first screen contains very little live text (${quote(ev.firstScreenText || "—", 80)}) and the page has no H1 heading.`, ev.url, shot, "low");
  else c.notVerified(RULES.homeValueProp, "Whether the first screen communicates a clear value proposition needs a visual review (AI stage).", ev.url);
}

function plpChecks(c: Collector, e: AuditEvidence) {
  const pages = e.plps;
  acrossPages(c, RULES.plpPrice, pages, (p) => {
    const prices = p.ev.text.match(CURRENCY_G) ?? [];
    return prices.length >= 4 ? `${prices.length} price labels on the listing (e.g. ${quote(prices[0]!, 20)}).` : null;
  }, () => "Fewer than 4 price labels were found on the product listing page(s), even though products are listed.", "medium");

  acrossPages(c, RULES.plpFilters, pages, (p) => {
    const f = p.ev.ctas.find((x) => /\bfilters?\b|refine/i.test(x.text));
    return f ? `Filter control ${quote(f.text, 30)}` : null;
  }, () => "No Filter button or filter panel was found on the listing page(s) on mobile.", "high");

  acrossPages(c, RULES.plpSort, pages, (p) => {
    const s = p.ev.ctas.find((x) => /\bsort\b/i.test(x.text)) ?? (/\bsort by\b/i.test(p.ev.text) ? { text: "Sort by" } : null);
    return s ? `Sorting control ${quote(s.text, 30)}` : null;
  }, () => "No Sort control was found on the listing page(s).", "high");

  acrossPages(c, RULES.plpDiscount, pages, (p) =>
    p.ev.strikePrices > 0 ? `${p.ev.strikePrices} struck-through/compare-at prices.` : textMatch(p.ev.text, /\d+\s?%\s?off/i),
  () => "No struck-through MRP or % OFF labels were found on product cards. This is only an issue if products are discounted.", "low");

  acrossPages(c, RULES.plpQuickAtc, pages, (p) => {
    const n = p.ev.ctas.filter((x) => ATC.test(x.text) || /quick (add|shop|view)|^\+?\s*add$/i.test(x.text)).length;
    return n >= 2 ? `${n} quick-add buttons on cards.` : null;
  }, () => "No Add to Cart / Quick Add buttons were found on product cards.", "high");

  acrossPages(c, RULES.plpWishlist, pages, (p) => {
    const w = p.ev.ctas.find((x) => /wish ?list|save for later|favou?rite/i.test(x.text)) ?? (p.ev.links.find((l) => /wishlist/i.test(l.href)) ? { text: "wishlist link" } : null);
    return w ? `Wishlist control ${quote(w.text, 30)}` : null;
  }, () => "No wishlist control was found on the listing page(s).", "medium");

  acrossPages(c, RULES.plpBadges, pages, (p) => textMatch(p.ev.text, /\b(best ?sellers?|new arrivals?|new in|trending|low stock|only \d+ left|limited edition|top rated)\b/i),
    () => "No product badges such as Bestseller, New or Low stock were found on the listing page(s).", "medium");

  const searchPages = [e.home, ...pages].filter(Boolean) as CapturedPage[];
  if (searchPages.length === 0) c.notVerified(RULES.search, "No page could be analysed.", null);
  else {
    const hit = searchPages.find((p) =>
      p.ev.inputs.some((i) => i.type === "search" || /^(q|s|search)$/i.test(i.name) || /search/i.test(i.placeholder + i.label)) ||
      p.ev.ctas.some((x) => /search/i.test(x.text)) ||
      p.ev.links.some((l) => /\/search(\b|\?)/i.test(l.href)),
    );
    if (hit) c.pass(RULES.search, "A search field or search icon is present.", hit.ev.url);
    else c.issue(RULES.search, "No search field, search icon or search link was found on the homepage or listing pages.", searchPages[0]!.ev.url, searchPages[0]!.screenshotPath, "medium");
  }
}

function pdpChecks(c: Collector, e: AuditEvidence) {
  const pages = e.pdps;
  const vh = (p: CapturedPage) => p.ev.viewport.height;

  acrossPages(c, RULES.pdpPrice, pages, (p) => {
    const m = CURRENCY.exec(p.ev.firstScreenText);
    return m ? `Price visible in the first screen (${quote(p.ev.firstScreenText.slice(Math.max(0, m.index - 5), m.index + 15), 30)}).` : null;
  }, () => "No price was visible within the first screen (390×844) of the product page(s).", "medium");

  acrossPages(c, RULES.pdpMrp, pages, (p) =>
    p.ev.strikePrices > 0 ? "A struck-through MRP/compare-at price is shown." : textMatch(p.ev.text, /\b(mrp|\d+\s?%\s?off|you save)\b/i),
  () => "No MRP, compare-at price or % OFF was found on the product page(s). This is only an issue if the products are discounted.", "low");

  acrossPages(c, RULES.pdpImages, pages, (p) => {
    const big = new Set(p.ev.images.filter((i) => i.displayWidth >= p.ev.viewport.width * 0.5 && i.top < vh(p) * 3).map((i) => i.src.split("?")[0]));
    const n = Math.max(big.size, p.ev.product?.images ?? 0);
    return n >= 3 ? `${n} product images found.` : null;
  }, () => "Fewer than 3 product images were found in the product gallery.", "medium");

  acrossPages(c, RULES.pdpVideo, pages, (p) => (p.ev.videos > 0 ? `${p.ev.videos} video element(s).` : null),
    () => "No product video was found on the product page(s).", "medium");

  const sizey = (p: CapturedPage) => /\b(select size|choose size|size\s*:|ring size|\bsize\b)/i.test(p.ev.text) && (p.ev.selects > 0 || p.ev.radioGroups.length > 0 || p.ev.ctas.filter((x) => /^(xxs|xs|s|m|l|xl|xxl|\d{1,2}(\.\d)?)$/i.test(x.text)).length >= 3);
  const sizedPages = pages.filter(sizey);
  if (sizedPages.length === 0) c.notVerified(RULES.pdpSizeGuide, "No size selector was detected, so a size guide may not apply.", pages[0]?.ev.url ?? null);
  else acrossPages(c, RULES.pdpSizeGuide, sizedPages, (p) => textMatch(p.ev.text, /size (guide|chart|help)|find your (ring )?size|know your (ring )?size|how to measure|measure your|ring sizer|not sure (of|about) (the |your )?size/i),
    () => "The product has size options but no Size Guide / Size Chart link was found.", "high");

  acrossPages(c, RULES.pdpDescription, pages, (p) =>
    textMatch(p.ev.mainText, /\b(product details|description|specifications|details|material|dimensions|metal|purity|fabric)\b/i),
  () => "No Description / Product Details section was found on the product page(s).", "medium");

  acrossPages(c, RULES.pdpRelated, pages, (p) => textMatch(p.ev.mainText, /(you may also like|related products|similar products|recommended for you|complete the look|frequently bought|customers also (bought|viewed)|more from)/i),
    () => "No related or recommended products section was found on the product page(s).", "medium");

  const allText = [...pages, ...(e.cartPage.page ? [e.cartPage.page] : [])].map((p) => p.ev.text).join(" ");
  const codLater = textMatch([e.cartPage.page?.ev.text ?? "", e.checkout.page?.ev.text ?? ""].join(" "), /cash on delivery|\bcod\b/i);
  acrossPages(c, RULES.pdpCod, pages, (p) => textMatch(p.ev.mainText, /cash on delivery|\bcod\b/i),
    () => codLater
      ? `COD is offered later in the journey (${codLater}), but the product page(s) never mention it, so shoppers deciding on the PDP don't know.`
      : "The words “Cash on Delivery” or “COD” do not appear on the product page(s).", "medium");

  acrossPages(c, RULES.pdpReturns, pages, (p) => textMatch(p.ev.mainText, /\b(returns?|exchange|refund)\b/i),
    () => "No return, exchange or refund information was found on the product page(s).", "medium");

  acrossPages(c, RULES.pdpShipping, pages, (p) => textMatch(p.ev.mainText, /\b(free shipping|shipping|delivery|dispatch(ed)?|ships (in|within))\b/i),
    () => "No shipping or delivery information was found on the product page(s).", "medium");

  acrossPages(c, RULES.pdpPincode, pages, (p) =>
    p.ev.inputs.some((i) => /pin ?code|postal|zip|delivery/i.test(i.name + i.placeholder + i.label)) ? "Pincode input found." : textMatch(p.ev.mainText, /(check (delivery|pincode|availability)|enter (your )?pincode|pin ?code)/i),
  () => "No pincode / delivery availability checker was found on the product page(s).", "medium");

  acrossPages(c, RULES.pdpReviews, pages, (p) =>
    p.ev.product?.ratingValue ? `Rating ${p.ev.product.ratingValue}${p.ev.product.reviewCount ? ` from ${p.ev.product.reviewCount} reviews` : ""} (structured data).` : textMatch(p.ev.mainText, /(\d+\s+reviews?|\d+\s+ratings?|customer reviews|write a review|★|⭐|\d(\.\d)?\s*\/\s*5)/i),
  () => "No ratings, review count or reviews section was found on the product page(s).", "medium");

  acrossPages(c, RULES.pdpUgc, pages, (p) => textMatch(p.ev.mainText, /(customer (photos|images|videos)|photos from (our )?customers|shop (the|our) (look|instagram)|as seen on|#\w{3,} on instagram|real customers)/i),
    () => "No customer photo/video (UGC) section was found on the product page(s).", "low");

  // Add to Cart presence and position
  if (pages.length === 0) c.notVerified(RULES.pdpAtcMissing, "No product page could be analysed.", null);
  else {
    // Use the highest Add to Cart on the page (product cards further down also have ATC buttons); a fixed/sticky bar counts as visible.
    const atcPages = pages.map((p) => {
      const btns = p.ev.ctas.filter((x) => ATC.test(x.text) || BUY_NOW.test(x.text));
      const btn = btns.find((b) => b.fixed) ?? btns.sort((a, b) => a.top - b.top)[0];
      return { p, btn };
    });
    const missing = atcPages.filter((x) => !x.btn);
    if (missing.length === pages.length) {
      const oos = pages.some((p) => /out of stock|sold out|notify me/i.test(p.ev.text));
      if (oos) c.notVerified(RULES.pdpAtcMissing, "No Add to Cart button, but the product appears to be out of stock.", pages[0]!.ev.url);
      else c.issue(RULES.pdpAtcMissing, "None of the analysed product pages showed an Add to Cart or Buy Now button.", pages[0]!.ev.url, pages[0]!.screenshotPath, "medium");
    } else {
      c.pass(RULES.pdpAtcMissing, `Add to Cart found on ${pages.length - missing.length} of ${pages.length} product pages.`, atcPages.find((x) => x.btn)!.p.ev.url);
      const below = atcPages.filter((x) => x.btn && !x.btn.fixed && x.btn.top > vh(x.p));
      const stickyAfterScroll = below.find((x) => x.p.scrolled?.bottomBar && (ATC.test(x.p.scrolled.bottomBar) || BUY_NOW.test(x.p.scrolled.bottomBar)));
      if (below.length && stickyAfterScroll) {
        const x = stickyAfterScroll;
        c.pass(RULES.pdpAtcBelowFold, `The main ${quote(x.btn!.text, 30)} button starts ${x.btn!.top}px down the page, but a sticky Add to Cart bar appears once the shopper scrolls.`, x.p.ev.url);
      } else if (below.length && below.length === atcPages.filter((x) => x.btn).length) {
        const x = below[0]!;
        c.issue(RULES.pdpAtcBelowFold, `The ${quote(x.btn!.text, 30)} button starts ${x.btn!.top}px down the page, below the ${vh(x.p)}px first screen.`, x.p.ev.url, x.p.screenshotPath, "high");
      } else c.pass(RULES.pdpAtcBelowFold, "Add to Cart is visible within the first screen.", atcPages[0]!.p.ev.url);
    }
  }

  acrossPages(c, RULES.pdpBuyNow, pages, (p) => {
    const b = p.ev.ctas.find((x) => BUY_NOW.test(x.text));
    return b ? quote(b.text, 30) : null;
  }, () => "No Buy Now button was found next to Add to Cart.", "high");

  acrossPages(c, RULES.pdpSticky, pages, (p) =>
    p.scrolled?.bottomBar && (ATC.test(p.scrolled.bottomBar) || BUY_NOW.test(p.scrolled.bottomBar)) ? `Sticky bar: ${quote(p.scrolled.bottomBar, 60)}` : null,
  () => "After scrolling the product page on a 390px phone, no Add to Cart / Buy Now bar stayed fixed at the bottom of the screen.", "high");

  void allText;
}

function cartChecks(c: Collector, e: AuditEvidence) {
  const t = e.cartTest;
  const pdp = e.pdps.find((p) => p.ev.url === t.pdpUrl) ?? e.pdps[0] ?? null;

  if (!t.attempted) c.notVerified(RULES.atcFails, t.error ?? "Add to Cart could not be tested because no product page with an Add to Cart button was found.", t.pdpUrl);
  else if (t.added === true) c.pass(RULES.atcFails, `Clicking ${quote(t.buttonText ?? "Add to Cart", 30)} added the product (${t.addedSignal}).`, t.pdpUrl);
  else if (t.added === false) c.issue(RULES.atcFails, `After clicking ${quote(t.buttonText ?? "Add to Cart", 30)}, no cart request succeeded and the cart did not change.${t.error ? ` ${t.error}` : ""}`, t.pdpUrl, pdp?.screenshotPath ?? null, "medium");
  else c.notVerified(RULES.atcFails, `Clicked ${quote(t.buttonText ?? "Add to Cart", 30)}, but could not confirm whether the product was added.`, t.pdpUrl);

  if (t.variantValidation === "not_enforced") c.issue(RULES.variantValidation, t.variantNote ?? "The product was added to the cart without a variant being selected.", t.pdpUrl, pdp?.screenshotPath ?? null, "medium");
  else if (t.variantValidation === "enforced") c.pass(RULES.variantValidation, t.variantNote ?? "Adding without a variant was blocked.", t.pdpUrl);
  else c.notVerified(RULES.variantValidation, t.variantNote ?? (t.variantValidation === "preselected" ? "A variant was pre-selected, so mandatory selection could not be tested." : t.variantValidation === "not_applicable" ? "No unselected dropdown or radio-button variant inputs were detected, so mandatory selection could not be tested." : "Could not be tested."), t.pdpUrl);

  if (t.added === true) {
    if (t.confirmation) c.pass(RULES.cartConfirm, t.confirmation, t.pdpUrl);
    else c.issue(RULES.cartConfirm, "The product was added (cart request succeeded) but no cart drawer, pop-up, message or redirect was shown to the shopper.", t.pdpUrl, pdp?.screenshotPath ?? null, "medium");
  } else c.notVerified(RULES.cartConfirm, "Depends on a successful Add to Cart.", t.pdpUrl);

  const headerPages = [e.home, ...e.plps, ...e.pdps].filter(Boolean) as CapturedPage[];
  if (headerPages.length) {
    const cartWord = /\b(cart|bag|basket)\b/i;
    const hit = headerPages.find(
      (p) =>
        p.ev.links.some((l) => (l.inNav || l.top < 200) && (classifyUrl(l.href) === "cart" || cartWord.test(l.text))) ||
        p.ev.ctas.some((x) => x.top < 200 && cartWord.test(`${x.text} ${x.hint}`) && !/video call/i.test(x.text)),
    );
    if (hit) c.pass(RULES.cartAccess, "A cart link/icon is present in the header.", hit.ev.url);
    else c.issue(RULES.cartAccess, "No cart link or cart icon was identified in the page header.", headerPages[0]!.ev.url, headerPages[0]!.screenshotPath, "low");
  }

  const cp = e.cartPage.page;
  const cartRules = [RULES.cartQty, RULES.cartRemove, RULES.cartShipping, RULES.cartFreeShip, RULES.cartCheckout];
  if (!cp || e.cartPage.emptyCart) {
    for (const r of cartRules) c.notVerified(r, cp ? "The cart was empty, so cart controls could not be inspected." : "The cart page could not be opened with a product in it.", cp?.ev.url ?? null);
    return;
  }
  const ev = cp.ev;
  const shot = cp.screenshotPath;
  const qty =
    e.cartPage.quantityChange === "updated" ||
    ev.qtySteppers > 0 ||
    ev.inputs.some((i) => /qty|quantity/i.test(i.name + i.label) || i.type === "number") ||
    ev.ctas.some((x) => /^[+−-]$|increase|decrease|increment|decrement|plus|minus|quantity|qty/i.test(`${x.text} ${x.hint}`));
  if (qty) c.pass(RULES.cartQty, `Quantity controls present${e.cartPage.quantityChange === "updated" ? "; increasing quantity updated the totals" : ""}.`, ev.url);
  else c.notVerified(RULES.cartQty, "No labelled quantity input or − / + buttons were identified. Icon-only controls without labels can't be identified reliably; review the cart controls manually.", ev.url);

  const rm = ev.ctas.find((x) => /\b(remove|delete)\b|trash|bin\b|close|cross|^[×✕x]$/i.test(`${x.text} ${x.hint}`)) ?? (ev.links.find((l) => /\/cart\/change.*quantity=0|remove/i.test(l.href)) ? { text: "remove link" } : null);
  if (rm) c.pass(RULES.cartRemove, `Remove control found (${quote(rm.text || "icon", 30)}).`, ev.url);
  else c.notVerified(RULES.cartRemove, "No labelled Remove / Delete control was identified. Icon-only controls without labels can't be identified reliably; review the cart controls manually.", ev.url);

  const ship = textMatch(ev.text, /\b(free shipping|shipping|delivery charges?|delivery)\b/i);
  if (ship) c.pass(RULES.cartShipping, ship, ev.url);
  else c.issue(RULES.cartShipping, "The cart does not mention shipping or delivery charges.", ev.url, shot, "medium");

  const fs = textMatch(ev.text, /(away from free (shipping|delivery)|add .{0,30} (more )?(for|to get) free (shipping|delivery)|free (shipping|delivery) (on|above|over))/i);
  const alreadyFree = textMatch(ev.text, /\bfree (shipping|delivery)\b|\b(shipping|delivery)( charges?)?\s*:?\s*free\b/i);
  if (fs) c.pass(RULES.cartFreeShip, fs, ev.url);
  else if (alreadyFree) c.pass(RULES.cartFreeShip, `Shipping is already free for this cart: ${alreadyFree}`, ev.url);
  else c.issue(RULES.cartFreeShip, "No free-shipping threshold or progress message was found in the cart.", ev.url, shot, "low");

  const co = ev.ctas.find((x) => CHECKOUT_CTA.test(x.text));
  if (co) c.pass(RULES.cartCheckout, `Checkout button ${quote(co.text, 30)}`, ev.url);
  else c.issue(RULES.cartCheckout, "No Checkout / Place Order button was found in the cart.", ev.url, shot, "medium");
}

function checkoutChecks(c: Collector, e: AuditEvidence) {
  const rules = [RULES.coGuest, RULES.coSummary, RULES.coCoupon, RULES.coShipping, RULES.coTrust];
  const p = e.checkout.page;
  const journeyText = [e.home, ...e.pdps, e.cartPage.page, p].filter(Boolean).map((x) => x!.ev.text).join(" ");
  const codAnywhere = textMatch(journeyText, /cash on delivery|\bcod\b/i);

  if (!e.checkout.reached || !p) {
    for (const r of rules) c.notVerified(r, e.checkout.note ?? "The checkout page could not be reached.", null);
    if (codAnywhere) c.pass(RULES.coCod, `COD mentioned in the journey: ${codAnywhere}`, null);
    else c.notVerified(RULES.coCod, "Checkout payment options could not be inspected, and COD was not mentioned on the pages visited.", null);
    return;
  }
  const ev = p.ev;
  const shot = p.screenshotPath;
  const loginWall =
    /\/(login|signin|sign-in|account\/login|auth)(\b|\/|\?|$)/i.test(new URL(ev.url).pathname) ||
    (/\b(log ?in|sign ?in|verify (your )?(mobile|phone|number)|enter otp|get otp|send otp)\b/i.test(ev.firstScreenText) &&
      !ev.inputs.some((i) => /address|pin ?code|postal|city/i.test(i.name + i.placeholder + i.label + i.autocomplete)));
  if (loginWall) {
    c.issue(
      { ...RULES.coGuest, title: "Checkout starts with a mandatory login", severity: "Medium" },
      `Clicking the cart's checkout button opened a login screen (${new URL(ev.url).pathname}) asking the shopper to sign in or verify a phone number/OTP before seeing address, shipping or payment steps.`,
      ev.url, shot, "high",
    );
    for (const r of [RULES.coSummary, RULES.coCoupon, RULES.coShipping, RULES.coTrust])
      c.notVerified(r, "Checkout begins with a login/OTP step, and this tool doesn't sign in, so later checkout screens couldn't be inspected.", ev.url);
    if (codAnywhere) c.pass(RULES.coCod, `COD mentioned: ${codAnywhere}`, ev.url);
    else c.notVerified(RULES.coCod, "Payment options are behind the login step and COD was not mentioned on the pages visited.", ev.url);
    return;
  }
  const hasPassword = ev.inputs.some((i) => i.type === "password");
  const guestOk = /guest|continue without|checkout as guest/i.test(ev.text) || ev.inputs.some((i) => /email|phone|mobile|tel/i.test(i.type + i.name + i.placeholder + i.label + i.autocomplete));
  if (hasPassword && !/guest/i.test(ev.text)) c.issue(RULES.coGuest, "The checkout entry page shows a password field and no guest checkout option.", ev.url, shot, "medium");
  else if (guestOk) c.pass(RULES.coGuest, "Checkout starts with contact details (email/phone) without requiring an account.", ev.url);
  else c.notVerified(RULES.coGuest, "The checkout entry screen didn't show contact fields or a login wall we could identify.", ev.url);

  const sum = textMatch(ev.text, /\b(order summary|subtotal|total|price details|bill details)\b/i);
  if (sum) c.pass(RULES.coSummary, sum, ev.url);
  else c.issue(RULES.coSummary, "No order summary, subtotal or total was shown on the checkout entry screen.", ev.url, shot, "medium");

  const cp = textMatch(ev.text, /(coupon|promo|discount code|gift card|apply code|offers?)/i);
  if (cp) c.pass(RULES.coCoupon, cp, ev.url);
  else c.issue(RULES.coCoupon, "No coupon / promo code field was found on the checkout entry screen.", ev.url, shot, "medium");

  const sh = textMatch(ev.text, /(shipping|delivery (by|in|charges?)|estimated delivery|arrives)/i);
  if (sh) c.pass(RULES.coShipping, sh, ev.url);
  else c.notVerified(RULES.coShipping, "Shipping details were not shown on the first checkout screen; they may appear after entering an address (not submitted by this tool).", ev.url);

  const tr = textMatch(`${ev.text} ${e.cartPage.page?.ev.text ?? ""}`, /(secure|ssl|encrypted|safe (payment|checkout)|100% (safe|secure)|razorpay|paytm|phonepe|gokwik|shiprocket|refund|return policy|support|help)/i);
  if (tr) c.pass(RULES.coTrust, tr, ev.url);
  else c.issue(RULES.coTrust, "No secure-payment, refund or support cues were found in the cart or on the checkout entry screen.", ev.url, shot, "medium");

  if (codAnywhere) c.pass(RULES.coCod, `COD mentioned: ${codAnywhere}`, ev.url);
  else c.notVerified(RULES.coCod, "COD was not mentioned on any page visited; payment options only appear after entering contact/address details, which this tool does not submit.", ev.url);
}

function trackingChecks(c: Collector, e: AuditEvidence) {
  const px = e.pixel;
  if (!px.pixelScriptLoaded && px.pixelIds.length === 0) {
    c.issue(RULES.pixelMissing, "No Meta Pixel script (connect.facebook.net/fbevents.js) loaded and no Pixel requests (facebook.com/tr) were sent on any page visited.", e.home?.ev.url ?? null, e.home?.screenshotPath ?? null, "high");
  } else {
    c.pass(RULES.pixelMissing, `Meta Pixel detected${px.pixelIds.length ? ` (ID${px.pixelIds.length > 1 ? "s" : ""} ${px.pixelIds.join(", ")})` : ""}. Whether this matches the Pixel in Ads Manager can only be confirmed with Ads Manager access.`, e.home?.ev.url ?? null);
  }
  for (const ev of px.events) {
    const rule = { ...RULES.pixelEvent, id: `tracking.${ev.name.toLowerCase()}`, title: `Meta Pixel ${ev.name} event not detected` };
    if (ev.state === "detected") c.pass(rule, ev.detail, null);
    else if (ev.state === "not_verifiable") c.notVerified(rule, ev.detail, null);
    else if (px.sandboxedPixels)
      c.notVerified(rule, `${ev.detail} This store runs tracking inside Shopify's sandboxed web pixels, whose network traffic this tool can't fully observe, so a missing event here is not proof it isn't firing. Verify in Meta Events Manager > Test Events.`, null);
    else if (px.pixelScriptLoaded || px.pixelIds.length)
      c.issue(rule, `${ev.detail} The Pixel itself is installed, so this event is likely missing or misconfigured. Events sent only server-side (Conversions API) are not visible to this check.`, null, null, "medium");
    else c.notVerified(rule, "No Pixel installed.", null);
  }
}

function performanceChecks(c: Collector, e: AuditEvidence) {
  const perf = e.performance;
  const psi = perf.pageSpeed;
  const homeLab = perf.lab[0] ?? null;
  const url = psi?.url ?? homeLab?.url ?? null;
  const shot = e.home?.screenshotPath ?? null;

  const lcp = psi?.lab.lcpMs ?? homeLab?.lcpMs ?? null;
  const lcpSrc = psi?.lab.lcpMs != null ? "Lighthouse via PageSpeed Insights, mobile" : "measured by our crawler, mobile emulation without throttling";
  if (lcp == null) c.notVerified(RULES.perfLcp, "LCP could not be measured.", url);
  else if (psi?.lab.lcpMs == null) c.notVerified(RULES.perfLcp, `Our crawler measured ${(lcp / 1000).toFixed(1)}s, but without Lighthouse (PageSpeed Insights) this isn't reliable enough to report: crawler timing depends on its own network.`, url);
  else if (lcp > 4000) c.issue(RULES.perfLcp, `Homepage LCP is ${(lcp / 1000).toFixed(1)}s (${lcpSrc}); Google's \"poor\" threshold is 4.0s.`, url, shot, "high");
  else if (lcp > 2500) c.issue(RULES.perfLcp, `Homepage LCP is ${(lcp / 1000).toFixed(1)}s (${lcpSrc}); the \"good\" threshold is 2.5s.`, url, shot, "high", { severity: "Medium" });
  else c.pass(RULES.perfLcp, `Homepage LCP ${(lcp / 1000).toFixed(1)}s (${lcpSrc}).`, url);

  const cls = psi?.lab.cls ?? homeLab?.cls ?? null;
  if (cls == null) c.notVerified(RULES.perfCls, "CLS could not be measured.", url);
  else if (cls > 0.1) c.issue(RULES.perfCls, `Homepage CLS is ${cls.toFixed(3)} (${psi?.lab.cls != null ? "Lighthouse, mobile" : "measured by our crawler during load, before any scrolling"}); good is ≤ 0.1, poor is > 0.25.`, url, shot, "high", { severity: cls > 0.25 ? "High" : "Medium" });
  else c.pass(RULES.perfCls, `Homepage CLS ${cls.toFixed(3)}.`, url);

  if (psi?.performanceScore != null) {
    if (psi.performanceScore < 50) c.issue(RULES.perfScore, `Mobile PageSpeed performance score is ${psi.performanceScore}/100 (Lighthouse).`, url, shot, "high");
    else if (psi.performanceScore < 75) c.issue(RULES.perfScore, `Mobile PageSpeed performance score is ${psi.performanceScore}/100 (Lighthouse).`, url, shot, "high", { severity: "Medium" });
    else c.pass(RULES.perfScore, `Mobile PageSpeed performance score ${psi.performanceScore}/100.`, url);
  } else c.notVerified(RULES.perfScore, perf.pageSpeedError ?? "PageSpeed Insights was not run.", url);

  const large = perf.lab.flatMap((l) => l.largeImages);
  if (large.length) c.issue(RULES.perfImages, `${large.length} image(s) over 300 KB, e.g. ${large.slice(0, 3).map((i) => `${i.url.split("/").pop()?.split("?")[0]} (${i.kb} KB)`).join(", ")}.`, perf.lab[0]?.url ?? null, shot, "high");
  else c.pass(RULES.perfImages, "No images over 300 KB on the pages measured.", perf.lab[0]?.url ?? null);

  const over = perf.lab.flatMap((l) => l.oversizedImages);
  if (over.length >= 3) c.issue(RULES.perfOversized, `${over.length} images are delivered at more than 3× their display width, e.g. ${over[0]!.naturalWidth}px wide shown at ${over[0]!.displayWidth}px.`, perf.lab[0]?.url ?? null, shot, "high");
  else c.pass(RULES.perfOversized, "Images are reasonably sized for their display width.", perf.lab[0]?.url ?? null);

  const failed = e.sameSiteFailedRequests.filter((f) => f.status != null && f.status >= 400 && f.status < 500 && ![401, 403, 429].includes(f.status));
  const transient = e.sameSiteFailedRequests.filter((f) => !failed.includes(f));
  if (!failed.length && transient.length)
    c.notVerified(RULES.perfFailed, `${transient.length} request(s) failed with server or network errors (e.g. ${transient[0]!.url.split("?")[0]} → ${transient[0]!.status ?? transient[0]!.error}). These can be temporary or caused by bot protection, so they're not reported as broken.`, e.home?.ev.url ?? null);
  else if (failed.length) c.issue(RULES.perfFailed, `${failed.length} request(s) to the site failed, e.g. ${failed.slice(0, 3).map((f) => `${f.url.split("?")[0]} (${f.status ?? f.error})`).join("; ")}.`, e.home?.ev.url ?? null, null, "high");
  else c.pass(RULES.perfFailed, "No failed requests to the site's own domain.", e.home?.ev.url ?? null);

  if (e.pageErrorSamples.length) c.issue(RULES.perfJsErrors, `${e.pageErrorSamples.length} uncaught JavaScript error(s), e.g. ${quote(e.pageErrorSamples[0]!, 120)}`, e.home?.ev.url ?? null, null, "high");
  else c.pass(RULES.perfJsErrors, "No uncaught JavaScript errors on the pages visited.", e.home?.ev.url ?? null);
}
