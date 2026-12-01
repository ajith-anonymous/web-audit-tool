import type { Browser } from "playwright";
import { FINDING_CATEGORIES, type AuditReport, type Finding, type Severity } from "@website-audit/shared";
import type { ScreenshotName } from "../lib/storage.js";

export type ShotMap = Partial<Record<ScreenshotName, { jpeg: Buffer; path: string | null }>>;

interface PdfInput {
  report: AuditReport;
  websiteUrl: string;
  hostname: string;
  websiteTitle: string | null;
  auditId: string;
}

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const SEV_COLOR: Record<Severity, string> = { Critical: "#b91c1c", High: "#c2410c", Medium: "#a16207", Low: "#475569" };

const CATEGORY_SHOTS: Record<string, ScreenshotName[]> = {
  Homepage: ["homepage-mobile", "homepage-desktop"],
  "Product Listing Page": ["collection-mobile", "collection-2-mobile"],
  "Product Detail Page": ["product-mobile", "product-2-mobile", "product-3-mobile"],
  Cart: ["add-to-cart-mobile", "cart-mobile"],
  Checkout: ["checkout-mobile"],
};

function shotTag(shots: ShotMap, name: ScreenshotName, cls = "shot") {
  const s = shots[name];
  if (!s) return "";
  return `<figure class="${cls}"><img src="data:image/jpeg;base64,${s.jpeg.toString("base64")}" alt="${esc(name)}"><figcaption>${esc(name.replace(/-/g, " "))}</figcaption></figure>`;
}

function findingCard(f: Finding) {
  return `<div class="finding">
    <div class="f-head"><span class="sev" style="background:${SEV_COLOR[f.severity]}">${f.severity}</span><h4>${esc(f.issue)}</h4><span class="fid">${f.id}</span></div>
    <dl>
      <dt>Observation</dt><dd>${esc(f.observation)}</dd>
      <dt>User impact</dt><dd>${esc(f.userImpact)}</dd>
      <dt>Recommendation</dt><dd>${esc(f.recommendation)}</dd>
    </dl>
    <div class="f-meta">${f.pageUrl ? `Page: ${esc(f.pageUrl)} · ` : ""}Effort: ${f.effort} · Confidence: ${f.confidence}</div>
  </div>`;
}

export function reportHtml(input: PdfInput, shots: ShotMap): string {
  const { report: r } = input;
  const date = new Date(r.generatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  const psi = r.performance.pageSpeed;
  const lab0 = r.performance.lab[0];
  const fmtMs = (v: number | null | undefined) => (v == null ? "—" : `${(v / 1000).toFixed(1)} s`);

  const categories = FINDING_CATEGORIES.map((cat) => {
    const fs = r.findings.filter((f) => f.category === cat);
    const passed = r.checks.filter((c) => c.category === cat && c.status === "pass").length;
    const nv = r.checks.filter((c) => c.category === cat && c.status === "not_verified").length;
    const shotsHtml = (CATEGORY_SHOTS[cat] ?? []).map((n) => shotTag(shots, n)).join("");
    return `<section class="cat">
      <h2>${esc(cat)}</h2>
      <p class="muted">${fs.length} finding${fs.length === 1 ? "" : "s"} · ${passed} check${passed === 1 ? "" : "s"} passed · ${nv} not verified</p>
      ${shotsHtml ? `<div class="shots">${shotsHtml}</div>` : ""}
      ${fs.map(findingCard).join("") || `<p class="ok">No issues found by the automated checks in this area.</p>`}
    </section>`;
  }).join("");

  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Inter", "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; font-size: 10pt; line-height: 1.45; margin: 0; }
  h1 { font-size: 22pt; margin: 0 0 4pt; letter-spacing: -0.02em; }
  h2 { font-size: 14pt; margin: 0 0 2pt; color: #312e81; }
  h3 { font-size: 11pt; margin: 14pt 0 6pt; }
  h4 { font-size: 10.5pt; margin: 0; flex: 1; }
  .muted { color: #5b6478; margin: 0 0 8pt; }
  .brand { color: #4f46e5; font-weight: 700; font-size: 10pt; letter-spacing: .06em; text-transform: uppercase; }
  .cover { border-bottom: 2px solid #4f46e5; padding-bottom: 10pt; margin-bottom: 14pt; }
  .meta { display: flex; gap: 18pt; color: #5b6478; font-size: 9pt; flex-wrap: wrap; }
  .tiles { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6pt; margin: 10pt 0; }
  .tile { border: 1px solid #e6e8ef; border-radius: 8pt; padding: 8pt; }
  .tile b { display: block; font-size: 18pt; }
  .tile span { font-size: 8.5pt; color: #5b6478; }
  table { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-size: 9pt; }
  th, td { text-align: left; padding: 4pt 6pt; border-bottom: 1px solid #e6e8ef; vertical-align: top; }
  th { color: #5b6478; font-weight: 600; }
  td.num { font-variant-numeric: tabular-nums; }
  section.cat { break-before: page; }
  .shots { display: flex; gap: 8pt; margin: 6pt 0 10pt; flex-wrap: wrap; }
  .shot { margin: 0; width: 128pt; }
  .shot img { width: 100%; border: 1px solid #d4d8e3; border-radius: 6pt; max-height: 260pt; object-fit: cover; object-position: top; }
  .shot figcaption { font-size: 7.5pt; color: #5b6478; text-align: center; }
  .finding { border: 1px solid #e6e8ef; border-radius: 8pt; padding: 8pt 10pt; margin: 0 0 8pt; break-inside: avoid; }
  .f-head { display: flex; align-items: center; gap: 8pt; margin-bottom: 4pt; }
  .sev { color: #fff; border-radius: 99pt; padding: 1pt 7pt; font-size: 8pt; font-weight: 700; }
  .fid { color: #5b6478; font-size: 8pt; }
  dl { margin: 0; display: grid; grid-template-columns: 76pt 1fr; gap: 2pt 8pt; }
  dt { color: #5b6478; font-weight: 600; font-size: 8.5pt; }
  dd { margin: 0; }
  .f-meta { color: #5b6478; font-size: 8pt; margin-top: 4pt; word-break: break-all; }
  .ok { color: #15803d; }
  .pill { display: inline-block; padding: 0 6pt; border-radius: 99pt; font-size: 8pt; font-weight: 600; }
  .detected { background: #e8f7ee; color: #15803d; } .not_detected { background: #fff1ea; color: #c2410c; } .not_verifiable { background: #f1f5f9; color: #475569; }
  ul.lim { padding-left: 14pt; color: #5b6478; font-size: 9pt; }
  .appendix td:first-child { width: 34%; }
  </style></head><body>
  <div class="cover">
    <div class="brand">Website Audit</div>
    <h1>${esc(input.websiteTitle ?? input.hostname)}</h1>
    <div class="meta"><span>${esc(input.websiteUrl)}</span><span>Audit date: ${esc(date)}</span><span>Device: Mobile 390×844 (+ desktop 1440×900 homepage)</span>${r.platform ? `<span>Platform: ${esc(r.platform)}</span>` : ""}</div>
  </div>

  <h3>Executive summary</h3>
  <div class="tiles">
    <div class="tile"><b>${r.summary.total}</b><span>Total findings</span></div>
    ${(["Critical", "High", "Medium", "Low"] as Severity[]).map((s) => `<div class="tile"><b style="color:${SEV_COLOR[s]}">${r.summary.bySeverity[s]}</b><span>${s}</span></div>`).join("")}
  </div>
  <p class="muted">${r.summary.checksRun} SOP checks run: ${r.summary.passed} passed, ${r.summary.total} issues, ${r.summary.notVerified} could not be verified automatically. ${esc(r.ai.note)}</p>
  ${r.ai.used && r.ai.executiveSummary ? `<h3>Gemini analysis</h3>
    <p>${esc(r.ai.executiveSummary)}</p>
    ${(r.ai.insights ?? []).map((insight) => `<div class="finding"><h4>${esc(insight.title)}</h4><p>${esc(insight.observation)}</p><p><b>Recommended action:</b> ${esc(insight.recommendation)}</p><p class="f-meta">Related finding IDs: ${insight.relatedFindingIds.map(esc).join(", ")}</p></div>`).join("")}
    <p class="muted">AI-generated synthesis supplements the automated findings; it does not change finding counts or priorities.</p>` : ""}

  <h3>Performance overview</h3>
  <table>
    <tr><th>Metric</th><th>Lighthouse (mobile, via PageSpeed Insights)</th><th>Real users (Chrome UX Report)</th><th>Crawler measurement</th></tr>
    <tr><td>Performance score</td><td class="num">${psi?.performanceScore ?? "—"}${psi ? "/100" : ""}</td><td>—</td><td>—</td></tr>
    <tr><td>Largest Contentful Paint</td><td class="num">${fmtMs(psi?.lab.lcpMs)}</td><td class="num">${fmtMs(psi?.field?.lcpMs)}</td><td class="num">${fmtMs(lab0?.lcpMs)}</td></tr>
    <tr><td>Cumulative Layout Shift</td><td class="num">${psi?.lab.cls ?? "—"}</td><td class="num">${psi?.field?.cls ?? "—"}</td><td class="num">${lab0?.cls ?? "—"}</td></tr>
    <tr><td>Interaction to Next Paint</td><td>not measured in lab</td><td class="num">${psi?.field?.inpMs != null ? `${psi.field.inpMs} ms` : "—"}</td><td>—</td></tr>
    <tr><td>Total Blocking Time</td><td class="num">${psi?.lab.tbtMs != null ? `${psi.lab.tbtMs} ms` : "—"}</td><td>—</td><td>—</td></tr>
    <tr><td>Requests / transfer (homepage)</td><td>—</td><td>—</td><td class="num">${lab0 ? `${lab0.requestCount} / ${lab0.transferKb ?? "?"} KB` : "—"}</td></tr>
  </table>
  ${r.performance.pageSpeedError ? `<p class="muted">${esc(r.performance.pageSpeedError)}</p>` : ""}

  <h3>Meta Pixel</h3>
  <p class="muted">${r.pixel.pixelScriptLoaded || r.pixel.pixelIds.length ? `Pixel detected${r.pixel.pixelIds.length ? `: ${esc(r.pixel.pixelIds.join(", "))}` : ""}.` : "No Meta Pixel detected."}</p>
  <table>${r.pixel.events.map((e) => `<tr><td>${esc(e.name)}</td><td><span class="pill ${e.state}">${e.state.replace(/_/g, " ")}</span></td><td>${esc(e.detail)}</td></tr>`).join("")}</table>

  <h3>Pages audited</h3>
  <table>${r.pages.map((p) => `<tr><td>${esc(p.type)}</td><td style="word-break:break-all">${esc(p.url)}</td><td>${p.httpStatus ?? ""}</td></tr>`).join("")}</table>

  <h3>Action plan</h3>
  <table><tr><th>Priority</th><th>Issue</th><th>Area</th><th>Severity</th><th>Effort</th></tr>
  ${r.actionPlan.map((a) => `<tr><td>${a.priority}</td><td>${esc(a.issue)}</td><td>${esc(a.category)}</td><td style="color:${SEV_COLOR[a.severity]}">${a.severity}</td><td>${a.effort}</td></tr>`).join("") || `<tr><td colspan="5">No issues found.</td></tr>`}
  </table>

  ${categories}

  <section class="cat appendix">
    <h2>Checks passed and not verified</h2>
    <table><tr><th>Check</th><th>Result</th><th>Evidence</th></tr>
    ${r.checks.filter((c) => c.status !== "issue").map((c) => `<tr><td>${esc(c.category)}: ${esc(c.title.replace(/^No |not |Too few /i, ""))}</td><td>${c.status === "pass" ? "Passed" : "Not verified"}</td><td>${esc(c.detail)}</td></tr>`).join("")}
    </table>
    <h3>Limitations</h3>
    <ul class="lim">${r.limitations.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>
    <p class="muted">Audit ID ${esc(input.auditId)}. Findings are generated only from evidence collected on the pages listed above.</p>
  </section>
  </body></html>`;
}

/** Render with a network-less context: only the inline HTML and data: images are used. */
export async function renderReportPdf(browser: Browser, input: PdfInput, shots: ShotMap): Promise<Buffer> {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  try {
    await ctx.route("**/*", (r) => (r.request().url().startsWith("data:") ? r.continue() : r.abort()));
    const page = await ctx.newPage();
    await page.setContent(reportHtml(input, shots), { waitUntil: "load" });
    return await page.pdf({ format: "A4", printBackground: true, displayHeaderFooter: true, headerTemplate: "<span></span>",
      footerTemplate: `<div style="font-size:7pt;color:#94a3b8;width:100%;text-align:center">Website Audit · ${esc(input.hostname)} · page <span class="pageNumber"></span> of <span class="totalPages"></span></div>`,
      margin: { top: "16mm", bottom: "16mm", left: "14mm", right: "14mm" } });
  } finally {
    await ctx.close();
  }
}
