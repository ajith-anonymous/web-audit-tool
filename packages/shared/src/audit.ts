/** Audit lifecycle shared between the API and the UI. */

export const AUDIT_STATUSES = ["queued", "running", "completed", "failed"] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

/**
 * The real pipeline stages, in order. Progress is derived from how many stages
 * have actually finished — never from a timer.
 */
export const AUDIT_STAGES = [
  { id: "validate", label: "Validating website" },
  { id: "launch", label: "Launching browser" },
  { id: "homepage", label: "Analysing homepage" },
  { id: "discover", label: "Discovering product pages" },
  { id: "plp", label: "Analysing product listing pages" },
  { id: "pdp", label: "Analysing product detail pages" },
  { id: "cart", label: "Testing cart" },
  { id: "checkout", label: "Inspecting checkout" },
  { id: "performance", label: "Running performance checks" },
  { id: "ai", label: "AI analysis" },
  { id: "report", label: "Generating report" },
] as const;

export type AuditStageId = (typeof AUDIT_STAGES)[number]["id"];
export type StageState = "pending" | "running" | "completed" | "skipped" | "failed";

export interface StageProgress {
  id: AuditStageId;
  label: string;
  state: StageState;
  /** ISO timestamps */
  startedAt?: string | null;
  finishedAt?: string | null;
  note?: string | null;
}

export interface AuditError {
  code: string;
  message: string;
}

/** Shape returned by GET /api/audits/:id. Never includes internal-only fields. */
export interface AuditPublicView {
  id: string;
  websiteUrl: string;
  hostname: string;
  websiteTitle: string | null;
  status: AuditStatus;
  progress: number;
  currentStage: AuditStageId | null;
  stages: StageProgress[];
  device: "mobile";
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  error: AuditError | null;
}

export interface CreateAuditResponse {
  id: string;
  status: AuditStatus;
  sessionToken: string;
}

export interface ApiErrorBody {
  error: AuditError;
}

export function computeProgress(stages: Pick<StageProgress, "state">[]): number {
  if (stages.length === 0) return 0;
  const done = stages.filter((s) => s.state === "completed" || s.state === "skipped").length;
  return Math.round((done / stages.length) * 100);
}

/** Audit IDs are 24-char base64url strings (144 random bits). */
export const AUDIT_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;
