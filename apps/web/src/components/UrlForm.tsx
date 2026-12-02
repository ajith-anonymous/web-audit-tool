import { useId, useMemo, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { normalizeWebsiteUrl } from "@website-audit/shared";
import { api, ApiError } from "../lib/api";

export function UrlForm() {
  const [value, setValue] = useState("");
  const [touched, setTouched] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const navigate = useNavigate();
  const inputId = useId();
  const errorId = useId();

  const result = useMemo(() => normalizeWebsiteUrl(value), [value]);
  const clientError = touched && value.trim() !== "" && !result.ok ? result.error : null;
  const message = serverError ?? clientError;
  const canSubmit = result.ok && !submitting;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!result.ok || submitting) return;
    setSubmitting(true);
    setServerError(null);
    // A sleeping backend (free hosting plans) can take ~1 minute to wake; tell the user instead of looking frozen.
    const slowTimer = window.setTimeout(() => setSlow(true), 5000);
    try {
      const { id } = await api.createAudit(result.url);
      navigate(`/audits/${id}`);
    } catch (err) {
      setServerError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setSubmitting(false);
    } finally {
      window.clearTimeout(slowTimer);
      setSlow(false);
    }
  }

  return (
    <form className="url-form" onSubmit={onSubmit} noValidate>
      <label htmlFor={inputId} className="sr-only">
        Website URL
      </label>
      <div className={`url-field${message ? " has-error" : ""}`}>
        <svg className="url-icon" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
          <path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3Z" fill="none" stroke="currentColor" strokeWidth="1.8" />
        </svg>
        <input
          id={inputId}
          type="text"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://yourwebsite.com"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setServerError(null);
          }}
          onBlur={() => setTouched(true)}
          aria-invalid={Boolean(message)}
          aria-describedby={message ? errorId : undefined}
          maxLength={2048}
        />
        <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
          {submitting ? (
            <>
              <span className="spinner" aria-hidden="true" /> Starting…
            </>
          ) : (
            "Analyse Website"
          )}
        </button>
      </div>
      <p id={errorId} className="field-message" role={message ? "alert" : undefined}>
        {message ??
          (slow ? (
            <span className="muted">Waking up the audit server… this can take up to a minute the first time.</span>
          ) : (
            <span className="muted">Works with or without https:// — e.g. yourstore.com</span>
          ))}
      </p>
    </form>
  );
}
