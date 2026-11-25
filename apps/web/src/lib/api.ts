import { AUDIT_STAGES, computeProgress, normalizeWebsiteUrl } from "@website-audit/shared";
import type { ApiErrorBody, AuditPublicView, AuditReport, CreateAuditResponse, StageProgress } from "@website-audit/shared";

export interface ReportResponse {
  audit: AuditPublicView;
  report: AuditReport;
  pdfAvailable: boolean;
}

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  } catch {
    throw new ApiError(0, "network", "We couldn't reach the audit service. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    throw new ApiError(res.status, err?.code ?? "unknown", err?.message ?? `Request failed (${res.status}).`);
  }
  return body as T;
}

export const IS_PREVIEW = import.meta.env.VITE_PREVIEW_MODE === "1";

const httpApi = {
  createAudit: (url: string) => request<CreateAuditResponse>("/api/audits", { method: "POST", body: JSON.stringify({ url }) }),
  getAudit: (id: string, signal?: AbortSignal) => request<AuditPublicView>(`/api/audits/${encodeURIComponent(id)}`, { signal }),
  getReport: (id: string) => request<ReportResponse>(`/api/audits/${encodeURIComponent(id)}/report`),
};

export const screenshotUrl = (id: string, name: string) => `${BASE}/api/audits/${encodeURIComponent(id)}/screenshots/${encodeURIComponent(name)}`;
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
  async getReport() {
    throw new ApiError(409, "report_not_ready", "Reports need the backend, which isn't connected in this preview.");
  },
};

export const api = IS_PREVIEW ? previewApi : httpApi;
