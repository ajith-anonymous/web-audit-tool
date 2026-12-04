import { AUDIT_STAGES, computeProgress, normalizeWebsiteUrl } from "@website-audit/shared";
import type { ApiErrorBody, AuditPublicView, AuditReport, CreateAuditResponse, StageProgress } from "@website-audit/shared";

export interface ReportResponse {
  audit: AuditPublicView;
  report: AuditReport;
  pdfAvailable: boolean;
}

const BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";
let activeSession: { id: string; token: string } | null = null;

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function sessionHeaders(id: string) {
  const headers = new Headers();
  if (activeSession?.id === id) headers.set("x-audit-session", activeSession.token);
  return headers;
}

async function request<T>(path: string, init?: RequestInit, sessionId?: string): Promise<T> {
  let res: Response;
  try {
    const headers = new Headers(init?.headers);
    headers.set("content-type", "application/json");
    if (sessionId && activeSession?.id === sessionId) {
      headers.set("x-audit-session", activeSession.token);
    }
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers,
    });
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
  async createAudit(url: string) {
    const created = await request<CreateAuditResponse>("/api/audits", { method: "POST", body: JSON.stringify({ url }) });
    endActiveSession();
    activeSession = { id: created.id, token: created.sessionToken };
    return created;
  },
  getAudit: (id: string, signal?: AbortSignal) => request<AuditPublicView>(`/api/audits/${encodeURIComponent(id)}`, { signal }, id),
  getReport: (id: string) => request<ReportResponse>(`/api/audits/${encodeURIComponent(id)}/report`, undefined, id),
  async downloadPdf(id: string) {
    let response: Response;
    try {
      response = await fetch(`${BASE}/api/audits/${encodeURIComponent(id)}/report.pdf`, { headers: sessionHeaders(id) });
    } catch {
      throw new ApiError(0, "network", "We couldn't reach the audit service. Check your connection and try again.");
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const err = (body as ApiErrorBody | null)?.error;
      throw new ApiError(response.status, err?.code ?? "unknown", err?.message ?? `Request failed (${response.status}).`);
    }
    const blobUrl = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    const filename = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "website-audit-report.pdf";
    link.href = blobUrl;
    link.download = filename;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  },
};

function endActiveSession() {
  if (!activeSession || typeof navigator === "undefined") return;
  const { id, token } = activeSession;
  activeSession = null;
  const body = new URLSearchParams({ sessionToken: token });
  const path = `${BASE}/api/audits/${encodeURIComponent(id)}/session/end`;
  if (!navigator.sendBeacon(path, body)) {
    void fetch(path, { method: "POST", body, keepalive: true });
  }
}

if (typeof window !== "undefined") window.addEventListener("pagehide", endActiveSession);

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
    return { id, status: "queued", sessionToken: id };
  },
  async getAudit(id) {
    const a = previewStore.get(id);
    if (!a) throw new ApiError(404, "not_found", "Audit not found.");
    return a;
  },
  async getReport() {
    throw new ApiError(409, "report_not_ready", "Reports need the backend, which isn't connected in this preview.");
  },
  async downloadPdf() {
    throw new ApiError(501, "not_implemented", "PDF downloads need the backend, which isn't connected in this preview.");
  },
};

export const api = IS_PREVIEW ? previewApi : httpApi;
