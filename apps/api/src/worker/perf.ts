import type { Page } from "playwright";
import type { PageSpeedResult, WebVitalsLab } from "@website-audit/shared";
import { logger } from "../lib/logger.js";

/** Registered before any page script runs, so LCP and CLS entries are buffered from the start. */
export const VITALS_INIT_SCRIPT = `(() => {
  window.__waVitals = { lcp: null, cls: 0 };
  try {
    new PerformanceObserver((l) => { const e = l.getEntries(); const last = e[e.length - 1]; if (last) window.__waVitals.lcp = last.startTime; })
      .observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__waVitals.cls += e.value; })
      .observe({ type: "layout-shift", buffered: true });
  } catch (e) {}
})();`;

export async function measureLab(page: Page): Promise<WebVitalsLab> {
  const raw = (await page.evaluate(`(() => {
    const nav = performance.getEntriesByType("navigation")[0] || {};
    const res = performance.getEntriesByType("resource");
    let bytes = 0, known = 0;
    const large = [];
    for (const r of res) {
      const size = r.transferSize || r.encodedBodySize || 0;
      if (size > 0) { bytes += size; known++; }
      if (r.initiatorType === "img" || /\\.(jpe?g|png|webp|avif|gif)(\\?|$)/i.test(r.name)) {
        const b = r.encodedBodySize || r.transferSize || 0;
        if (b > 300 * 1024) large.push({ url: r.name.slice(0, 300), kb: Math.round(b / 1024) });
      }
    }
    const oversized = Array.from(document.images)
      .map((i) => ({ url: (i.currentSrc || i.src).slice(0, 300), naturalWidth: i.naturalWidth, displayWidth: Math.round(i.getBoundingClientRect().width) }))
      .filter((i) => i.displayWidth >= 40 && i.naturalWidth > i.displayWidth * 3 * Math.max(1, Math.min(devicePixelRatio, 2)) / 2 && i.naturalWidth > 1000);
    const v = window.__waVitals || {};
    return {
      url: location.href,
      lcpMs: v.lcp != null ? Math.round(v.lcp) : null,
      cls: typeof v.cls === "number" ? Math.round(v.cls * 1000) / 1000 : null,
      ttfbMs: nav.responseStart ? Math.round(nav.responseStart) : null,
      domContentLoadedMs: nav.domContentLoadedEventEnd ? Math.round(nav.domContentLoadedEventEnd) : null,
      loadMs: nav.loadEventEnd ? Math.round(nav.loadEventEnd) : null,
      requestCount: res.length + 1,
      transferKb: known ? Math.round(bytes / 1024) : null,
      largeImages: large.slice(0, 15),
      oversizedImages: oversized.slice(0, 15),
    };
  })()`)) as WebVitalsLab;
  return raw;
}

/**
 * Lighthouse via the PageSpeed Insights API (Google runs Lighthouse on its own infrastructure).
 * Works without a key at low volume; PAGESPEED_API_KEY raises the quota.
 */
export async function runPageSpeed(url: string, apiKey: string, timeoutMs = 90_000): Promise<PageSpeedResult> {
  const qs = new URLSearchParams({ url, strategy: "mobile" });
  for (const c of ["performance", "accessibility", "best-practices", "seo"]) qs.append("category", c);
  if (apiKey) qs.set("key", apiKey);
  const res = await fetch(`https://www.googleapis.com/pagespeedonline/v5/runPagespeed?${qs}`, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    logger.warn("pagespeed failed", { status: res.status, body: body.slice(0, 300) });
    throw new Error(res.status === 429 ? "PageSpeed Insights quota exceeded (add PAGESPEED_API_KEY)." : `PageSpeed Insights returned HTTP ${res.status}.`);
  }
  type Psi = {
    lighthouseResult?: { categories?: Record<string, { score: number | null }>; audits?: Record<string, { numericValue?: number }> };
    loadingExperience?: { overall_category?: string; metrics?: Record<string, { percentile?: number }> };
  };
  const j = (await res.json()) as Psi;
  const cat = (k: string) => {
    const s = j.lighthouseResult?.categories?.[k]?.score;
    return s == null ? null : Math.round(s * 100);
  };
  const audit = (k: string) => {
    const v = j.lighthouseResult?.audits?.[k]?.numericValue;
    return v == null ? null : Math.round(v * (k === "cumulative-layout-shift" ? 1000 : 1)) / (k === "cumulative-layout-shift" ? 1000 : 1);
  };
  const fm = j.loadingExperience?.metrics;
  return {
    url,
    strategy: "mobile",
    performanceScore: cat("performance"),
    accessibilityScore: cat("accessibility"),
    bestPracticesScore: cat("best-practices"),
    seoScore: cat("seo"),
    lab: {
      lcpMs: audit("largest-contentful-paint"),
      cls: audit("cumulative-layout-shift"),
      tbtMs: audit("total-blocking-time"),
      fcpMs: audit("first-contentful-paint"),
      speedIndexMs: audit("speed-index"),
    },
    field: fm
      ? {
          lcpMs: fm.LARGEST_CONTENTFUL_PAINT_MS?.percentile ?? null,
          cls: fm.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile != null ? fm.CUMULATIVE_LAYOUT_SHIFT_SCORE.percentile / 100 : null,
          inpMs: fm.INTERACTION_TO_NEXT_PAINT?.percentile ?? null,
          category: j.loadingExperience?.overall_category ?? null,
        }
      : null,
  };
}
