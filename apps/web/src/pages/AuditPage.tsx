import { useEffect } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AUDIT_STAGES } from "@website-audit/shared";
import { StageList } from "../components/StageList";
import { useAuditPolling } from "../lib/useAuditPolling";

const STATUS_TEXT = {
  queued: "Queued",
  running: "Analysing",
  completed: "Completed",
  failed: "Failed",
} as const;

export function AuditPage() {
  const { id = "" } = useParams();
  const { audit, error } = useAuditPolling(id);
  const navigate = useNavigate();
  useEffect(() => {
    if (audit?.status === "completed") {
      const t = setTimeout(() => navigate(`/audits/${id}/report`), 1200);
      return () => clearTimeout(t);
    }
  }, [audit?.status, id, navigate]);

  if (error?.status === 404) {
    return (
      <div className="container narrow page-pad">
        <div className="card empty-state">
          <h1>Audit not found</h1>
          <p>This audit session ended or the server restarted. Start a new audit.</p>
          <Link to="/" className="btn btn-primary">
            Start a new audit
          </Link>
        </div>
      </div>
    );
  }

  if (!audit) {
    return (
      <div className="container narrow page-pad" aria-busy="true">
        <div className="card skeleton" />
        {error && <p className="field-message">{error.message}</p>}
      </div>
    );
  }

  const current = AUDIT_STAGES.find((s) => s.id === audit.currentStage);
  const completed = audit.stages.filter((s) => s.state === "completed" || s.state === "skipped").length;

  return (
    <div className="container narrow page-pad">
      <div className="card audit-card">
        <div className="audit-site">
          <span className="site-avatar" aria-hidden="true">
            {audit.hostname.replace(/^www\./, "").charAt(0).toUpperCase()}
          </span>
          <div className="audit-site-text">
            <p className="eyebrow">Website being analysed</p>
            <h1 className="audit-host">{audit.websiteTitle ?? audit.hostname}</h1>
            <a href={audit.websiteUrl} target="_blank" rel="noopener noreferrer nofollow" className="muted audit-url">
              {audit.websiteUrl}
            </a>
          </div>
          <span className={`status-badge status-${audit.status}`}>{STATUS_TEXT[audit.status]}</span>
        </div>

        <div className="progress-block">
          <div className="progress-meta">
            <span>{current ? current.label : audit.status === "queued" ? "Waiting for the browser engine" : STATUS_TEXT[audit.status]}</span>
            <span>
              {completed} of {audit.stages.length} steps · {audit.progress}%
            </span>
          </div>
          <div className="progress-track" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={audit.progress} aria-label="Audit progress">
            <div className="progress-fill" style={{ width: `${audit.progress}%` }} />
          </div>
        </div>

        {audit.status === "queued" && (
          <div className="notice">
            Your website passed validation and the audit is queued. Progress updates here as each step actually finishes. Keep this page open; refreshing or closing it ends this temporary session.
          </div>
        )}
        {audit.status === "failed" && audit.error && (
          <div className="notice notice-error">
            {audit.error.message}{" "}
            <Link to="/">Start a new audit</Link>
          </div>
        )}
        {audit.status === "completed" && (
          <div className="notice notice-success">
            Audit complete. Opening your report…{" "}
            <Link to={`/audits/${id}/report`}>View report</Link>
          </div>
        )}
        {error && error.status !== 404 && <div className="notice notice-warn">Connection issue: {error.message} Retrying…</div>}

        <StageList stages={audit.stages} />

        <p className="muted small">
          Audit ID <code>{audit.id}</code> · Started {new Date(audit.createdAt).toLocaleString()} · Mobile (390×844)
        </p>
      </div>
    </div>
  );
}
