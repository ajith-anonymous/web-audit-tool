import type { ApiErrorBody, AuditPublicView, CreateAuditResponse } from "@website-audit/shared";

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

export const api = {
  createAudit: (url: string) => request<CreateAuditResponse>("/api/audits", { method: "POST", body: JSON.stringify({ url }) }),
  getAudit: (id: string, signal?: AbortSignal) => request<AuditPublicView>(`/api/audits/${encodeURIComponent(id)}`, { signal }),
};
