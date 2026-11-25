import { useEffect, useRef, useState } from "react";
import type { AuditPublicView } from "@website-audit/shared";
import { api, ApiError } from "./api";

const BASE_INTERVAL = 2500;
const MAX_INTERVAL = 30000;

/** Polls GET /api/audits/:id until the audit finishes. Backs off on errors and while the tab is hidden. */
export function useAuditPolling(id: string) {
  const [audit, setAudit] = useState<AuditPublicView | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const delay = useRef(BASE_INTERVAL);

  useEffect(() => {
    let timer: number | undefined;
    let cancelled = false;
    const ctrl = new AbortController();

    const tick = async () => {
      if (cancelled) return;
      if (document.visibilityState === "hidden") {
        timer = window.setTimeout(tick, BASE_INTERVAL);
        return;
      }
      try {
        const next = await api.getAudit(id, ctrl.signal);
        if (cancelled) return;
        setAudit(next);
        setError(null);
        delay.current = BASE_INTERVAL;
        if (next.status === "completed" || next.status === "failed") return; // stop polling
      } catch (e) {
        if (cancelled) return;
        const err = e instanceof ApiError ? e : new ApiError(0, "unknown", "Something went wrong.");
        setError(err);
        if (err.status === 404) return; // nothing to poll
        delay.current = Math.min(delay.current * 2, MAX_INTERVAL);
      }
      timer = window.setTimeout(tick, delay.current);
    };

    tick();
    return () => {
      cancelled = true;
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [id]);

  return { audit, error };
}
