import { AUDIT_STAGES, computeProgress, normalizeWebsiteUrl } from "@website-audit/shared";
import type { ApiErrorBody, AuditPublicView, AuditReport, CreateAuditResponse, StageProgress } from "@website-audit/shared";

export interface ReportResponse {
  audit: AuditPublicView;
  report: AuditReport;
  pdfAvailable: boolean;
}

/**
 * Where the API lives. Empty = same origin (local dev via the Vite proxy).
 * Common mistakes are tolerated: trailing slashes and a trailing "/api" are removed.
 */
export const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "").trim().replace(/\/+$/, "").replace(/\/api$/i, "");
const BASE = API_BASE;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit, timeoutMs = 100_000): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      // Only send a JSON content type when there is a body, so plain GETs don't need a CORS preflight.
      headers: { ...(init?.body ? { "content-type": "application/json" } : {}), ...init?.headers },
      signal: init?.signal ?? AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    if ((e as Error).name === "AbortError" && init?.signal?.aborted) throw e;
    throw new ApiError(
      0,
      "network",
      "We couldn't reach the audit service. It may be starting up or blocked by its CORS settings; please try again in a minute.",
    );
  }
  const isJson = (res.headers.get("content-type") ?? "").includes("application/json");
  if (!isJson) {
    // Typically the frontend host answered with its own index.html: the API address isn't configured.
    throw new ApiError(
      res.status,
      "bad_api_url",
      res.status === 502 || res.status === 503
        ? "The audit server is starting up. Please try again in a minute."
        : "The website is not connected to the audit API (it received a web page instead of API data). Set VITE_API_BASE_URL to the backend URL and redeploy.",
    );
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? "unknown", err?.message ?? `Request failed (${res.status}).`);
  }
  return body as T;
}

/** Fire-and-forget request that wakes a sleeping backend (e.g. Render free plan) while the visitor reads the page. */
export function wakeBackend() {
  fetch(`${BASE}/api/healthz`, { signal: AbortSignal.timeout(90_000) }).catch(() => {});
}

export const IS_PREVIEW = import.meta.env.VITE_PREVIEW_MODE === "1";

const httpApi = {
  createAudit: (url: string) => request<CreateAuditResponse>("/api/audits", { method: "POST", body: JSON.stringify({ url }) }),
  getAudit: (id: string, signal?: AbortSignal) => request<AuditPublicView>(`/api/audits/${encodeURIComponent(id)}`, { signal }),
  getReport: (id: string) => request<ReportResponse>(`/api/audits/${encodeURIComponent(id)}/report`),
};

/**
 * Preview builds can ship one real, finished audit so the report page can be explored without a backend.
 * The hosting page sets window.__WA_SAMPLE__ = { report: <GET /report response>, shots: { name: dataUri } }.
 */
interface SampleBundle {
  report: ReportResponse;
  shots: Record<string, string>;
}
export const SAMPLE_ID = "sample";
export const previewSample = (): SampleBundle | null =>
  IS_PREVIEW ? ((window as unknown as { __WA_SAMPLE__?: SampleBundle }).__WA_SAMPLE__ ?? null) : null;

export const screenshotUrl = (id: string, name: string) =>
  (id === SAMPLE_ID && previewSample()?.shots[name]) || `${BASE}/api/audits/${encodeURIComponent(id)}/screenshots/${encodeURIComponent(name)}`;
export const pdfUrl = (id: string) => `${BASE}/api/audits/${encodeURIComponent(id)}/report.pdf`;

/**
 * Preview builds (VITE_PREVIEW_MODE=1) have no backend. This stand-in keeps audits in memory and
 * mirrors what the Phase 1 API returns for a valid URL: validation done, everything else pending.
 * DNS and private-network checks only exist on the real server, so they are not simulated.
 */
const previewStore = new Map<string, AuditPublicView>();
const previewApi: typeof httpApi = {
  async createAudit(url) {
    const norm = normalizeWebsiteUrl(url);
    if (!norm.ok) throw new ApiError(400, "invalid_url", norm.error);
    await new Promise((r) => setTimeout(r, 600));
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_");
    const now = new Date().toISOString();
    const stages: StageProgress[] = AUDIT_STAGES.map((st, i) =>
      i === 0 ? { id: st.id, label: st.label, state: "completed", startedAt: now, finishedAt: now } : { id: st.id, label: st.label, state: "pending" },
    );
    previewStore.set(id, {
      id, websiteUrl: norm.url, hostname: norm.hostname, websiteTitle: null, status: "queued", progress: computeProgress(stages),
      currentStage: null, stages, device: "mobile", createdAt: now, updatedAt: now, completedAt: null, error: null,
    });
    return { id, status: "queued" };
  },
  async getAudit(id) {
    const a = previewStore.get(id);
    if (!a) throw new ApiError(404, "not_found", "Audit not found.");
    return a;
  },
  async getReport(id) {
    const sample = previewSample();
    if (id === SAMPLE_ID && sample) return { ...sample.report, pdfAvailable: false };
    throw new ApiError(409, "report_not_ready", "Reports need the backend, which isn't connected in this preview.");
  },
};

export const api = IS_PREVIEW ? previewApi : httpApi;
