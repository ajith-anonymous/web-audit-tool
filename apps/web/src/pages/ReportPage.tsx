import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FINDING_CATEGORIES, SEVERITIES, type CheckResult, type Finding, type FindingCategory, type Severity } from "@website-audit/shared";
import { api, ApiError, pdfUrl, screenshotUrl, type ReportResponse } from "../lib/api";

const shotName = (path: string | null) => (path ? (path.split("/").pop() ?? "").replace(/\.png$/, "") : null);
const fmtS = (ms: number | null | undefined) => (ms == null ? "—" : `${(ms / 1000).toFixed(1)} s`);
const sevClass = (s: Severity) => `sev sev-${s.toLowerCase()}`;

const CATEGORY_SHOTS: Partial<Record<FindingCategory, string[]>> = {
  Homepage: ["homepage-mobile", "homepage-desktop"],
  "Product Listing Page": ["collection-mobile", "collection-2-mobile"],
  "Product Detail Page": ["product-mobile", "product-2-mobile", "product-3-mobile"],
  Cart: ["add-to-cart-mobile", "cart-mobile"],
  Checkout: ["checkout-mobile"],
};

export function ReportPage() {
  const { id = "" } = useParams();
  const [data, setData] = useState<ReportResponse | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);

  useEffect(() => {
    api.getReport(id).then(setData, (e) => setError(e instanceof ApiError ? e : new ApiError(0, "unknown", "Could not load the report.")));
  }, [id]);

  const available = useMemo(() => new Set((data?.report.pages ?? []).map((p) => p.screenshot).filter(Boolean) as string[]), [data]);

  if (error) {
    return (
      <div className="container narrow page-pad">
        <div className="card empty-state">
          <h1>{error.status === 409 ? "Report not ready" : "Report unavailable"}</h1>
          <p>{error.message}</p>
          <Link to={`/audits/${id}`} className="btn btn-primary">View audit progress</Link>
        </div>
      </div>
    );
  }
  if (!data) return <div className="container page-pad" aria-busy="true"><div className="card skeleton" /></div>;

  const { audit, report: r } = data;
  const psi = r.performance.pageSpeed;
  const lab = r.performance.lab[0];
  const checksBy = (cat: FindingCategory, status: CheckResult["status"]) => r.checks.filter((c) => c.category === cat && c.status === status);
  // Screenshots captured by the crawler but not tied to a page summary (e.g. desktop, add-to-cart) are still offered if present.
  const shots = (cat: FindingCategory) => (CATEGORY_SHOTS[cat] ?? []).filter((n) => available.has(n) || n === "homepage-desktop" || n === "add-to-cart-mobile");

  return (
    <div className="container page-pad report">
      <header className="report-head card">
        <div>
          <p className="eyebrow">Website audit report</p>
          <h1>{audit.websiteTitle ?? audit.hostname}</h1>
          <p className="muted report-meta">
            <a href={audit.websiteUrl} target="_blank" rel="noopener noreferrer nofollow">{audit.websiteUrl}</a>
            <span>{new Date(r.generatedAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</span>
            <span>Mobile 390×844</span>
            {r.platform && <span>{r.platform}</span>}
          </p>
        </div>
        {data.pdfAvailable && (
          <a className="btn btn-primary" href={pdfUrl(id)} download>
            Download PDF
          </a>
        )}
      </header>

      <section className="report-section">
        <h2>Executive summary</h2>
        <div className="tiles">
          <div className="tile"><b>{r.summary.total}</b><span>Total findings</span></div>
          {SEVERITIES.map((s) => (
            <div key={s} className={`tile tile-${s.toLowerCase()}`}><b>{r.summary.bySeverity[s]}</b><span>{s}</span></div>
          ))}
        </div>
        <p className="muted small">
          {r.summary.checksRun} SOP checks run: {r.summary.passed} passed, {r.summary.total} issues, {r.summary.notVerified} could not be verified automatically. {r.ai.note}
        </p>
      </section>

      {r.ai.used && r.ai.executiveSummary && (
        <section className="report-section ai-analysis">
          <h2>Gemini analysis</h2>
          <p>{r.ai.executiveSummary}</p>
          {r.ai.insights && r.ai.insights.length > 0 && (
            <ul className="ai-insights">
              {r.ai.insights.map((insight, index) => (
                <li key={`${insight.title}-${index}`}>
                  <h3>{insight.title}</h3>
                  <p>{insight.observation}</p>
                  <p><strong>Recommended action:</strong> {insight.recommendation}</p>
                  <p className="muted small">
                    Related findings:{" "}
                    {insight.relatedFindingIds.map((findingId, referenceIndex) => {
                      const finding = r.findings.find((item) => item.id === findingId);
                      return finding ? (
                        <span key={findingId}>
                          {referenceIndex > 0 ? ", " : ""}
                          <a href={`#${findingId}`}>{finding.issue}</a>
                        </span>
                      ) : null;
                    })}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="report-section">
        <h2>Performance overview</h2>
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Metric</th><th>Lighthouse (mobile)</th><th>Real users (CrUX)</th><th>Crawler</th></tr></thead>
            <tbody>
              <tr><td>Performance score</td><td>{psi?.performanceScore != null ? `${psi.performanceScore}/100` : "—"}</td><td>—</td><td>—</td></tr>
              <tr><td>Largest Contentful Paint</td><td>{fmtS(psi?.lab.lcpMs)}</td><td>{fmtS(psi?.field?.lcpMs)}</td><td>{fmtS(lab?.lcpMs)}</td></tr>
              <tr><td>Cumulative Layout Shift</td><td>{psi?.lab.cls ?? "—"}</td><td>{psi?.field?.cls ?? "—"}</td><td>{lab?.cls ?? "—"}</td></tr>
              <tr><td>Interaction to Next Paint</td><td>not measurable in lab</td><td>{psi?.field?.inpMs != null ? `${psi.field.inpMs} ms` : "—"}</td><td>—</td></tr>
              <tr><td>Requests / data (homepage)</td><td>—</td><td>—</td><td>{lab ? `${lab.requestCount} / ${lab.transferKb ?? "?"} KB` : "—"}</td></tr>
            </tbody>
          </table>
        </div>
        {r.performance.pageSpeedError && <p className="muted small">{r.performance.pageSpeedError}</p>}
      </section>

      <section className="report-section">
        <h2>Meta Pixel</h2>
        <p className="muted small">
          {r.pixel.pixelScriptLoaded || r.pixel.pixelIds.length ? `Pixel detected${r.pixel.pixelIds.length ? `: ${r.pixel.pixelIds.join(", ")}` : ""}.` : "No Meta Pixel detected."}
        </p>
        <ul className="pixel-list">
          {r.pixel.events.map((e) => (
            <li key={e.name}>
              <span className="pixel-name">{e.name}</span>
              <span className={`chip chip-${e.state}`}>{e.state.replace(/_/g, " ")}</span>
              <span className="muted small">{e.detail}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="report-section">
        <h2>Action plan</h2>
        {r.actionPlan.length === 0 ? (
          <p className="muted">No issues were found by the automated checks.</p>
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Priority</th><th>Issue</th><th>Area</th><th>Severity</th><th>Effort</th></tr></thead>
              <tbody>
                {r.actionPlan.map((a) => (
                  <tr key={a.findingId}>
                    <td><span className={`chip chip-prio-${a.priority.replace(/\s/g, "").toLowerCase()}`}>{a.priority}</span></td>
                    <td><a href={`#${a.findingId}`}>{a.issue}</a></td>
                    <td>{a.category}</td>
                    <td><span className={sevClass(a.severity)}>{a.severity}</span></td>
                    <td>{a.effort}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {FINDING_CATEGORIES.map((cat) => {
        const fs = r.findings.filter((f) => f.category === cat);
        const passed = checksBy(cat, "pass");
        const nv = checksBy(cat, "not_verified");
        if (!fs.length && !passed.length && !nv.length) return null;
        return (
          <section key={cat} className="report-section">
            <h2>{cat}</h2>
            <p className="muted small">{fs.length} finding{fs.length === 1 ? "" : "s"} · {passed.length} passed · {nv.length} not verified</p>
            {shots(cat).length > 0 && (
              <div className="shot-row">
                {shots(cat).map((n) => (
                  <button key={n} className="shot" onClick={() => setZoom(n)} aria-label={`Enlarge ${n} screenshot`}>
                    <img src={screenshotUrl(id, n)} alt={`${n} screenshot`} loading="lazy" onError={(e) => ((e.currentTarget.parentElement as HTMLElement).hidden = true)} />
                    <span>{n.replace(/-/g, " ")}</span>
                  </button>
                ))}
              </div>
            )}
            {fs.map((f) => <FindingCard key={f.id} f={f} onZoom={setZoom} />)}
            {(passed.length > 0 || nv.length > 0) && (
              <details className="checks">
                <summary>Passed and not-verified checks ({passed.length + nv.length})</summary>
                <ul>
                  {[...passed, ...nv].map((c) => (
                    <li key={c.id + c.title}>
                      <span className={`chip chip-${c.status}`}>{c.status === "pass" ? "passed" : "not verified"}</span> {c.detail}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
        );
      })}

      <section className="report-section">
        <h2>Pages audited</h2>
        <ul className="page-list">
          {r.pages.map((p) => (
            <li key={p.type + p.url}><span className="chip">{p.type}</span> <a href={p.url} target="_blank" rel="noopener noreferrer nofollow">{p.url}</a></li>
          ))}
        </ul>
        {r.limitations.length > 0 && (
          <>
            <h3>Limitations</h3>
            <ul className="muted small">{r.limitations.map((l) => <li key={l}>{l}</li>)}</ul>
          </>
        )}
      </section>

      {zoom && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Screenshot" onClick={() => setZoom(null)}>
          <img src={screenshotUrl(id, zoom)} alt={`${zoom} screenshot`} />
          <button className="btn" onClick={() => setZoom(null)}>Close</button>
        </div>
      )}
    </div>
  );
}

function FindingCard({ f, onZoom }: { f: Finding; onZoom: (n: string) => void }) {
  const shot = shotName(f.screenshotPath);
  return (
    <article className="finding card" id={f.id}>
      <header>
        <span className={sevClass(f.severity)}>{f.severity}</span>
        <h3>{f.issue}</h3>
      </header>
      <dl>
        <dt>Observation</dt><dd>{f.observation}</dd>
        <dt>User impact</dt><dd>{f.userImpact}</dd>
        <dt>Recommendation</dt><dd>{f.recommendation}</dd>
      </dl>
      <footer className="muted small">
        {f.pageUrl && <a href={f.pageUrl} target="_blank" rel="noopener noreferrer nofollow">{new URL(f.pageUrl).pathname || "/"}</a>}
        <span>Effort: {f.effort}</span>
        <span>Confidence: {f.confidence}</span>
        {shot && <button className="link-btn" onClick={() => onZoom(shot)}>View screenshot</button>}
      </footer>
    </article>
  );
}
