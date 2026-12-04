import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  AUDIT_STAGES,
  computeProgress,
  type AuditReport,
  type AuditError,
  type AuditPublicView,
  type AuditStageId,
  type AuditStatus,
  type StageProgress,
} from "@website-audit/shared";

const SESSION_TTL_MS = 60 * 60 * 1000;

interface AuditRecord {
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
  expiresAt: number;
  pages: unknown[];
  findings: unknown[];
  performance: unknown | null;
  report: Omit<AuditReport, "pages" | "findings" | "performance"> | null;
  error: AuditError | null;
  sessionToken: string;
}

export interface NewAuditInput {
  websiteUrl: string;
  hostname: string;
}

export interface AuditRepository {
  create(input: NewAuditInput): Promise<{ id: string; status: AuditStatus; sessionToken: string }>;
  getPublic(id: string): Promise<AuditPublicView | null>;
  getReport(id: string): Promise<{ view: AuditPublicView; report: AuditReport | null } | null>;
  isSessionValid(id: string, token: string): boolean;
  endSession(id: string, token: string): boolean;
}

export interface WorkerRepository {
  getForRun(id: string): Promise<{ websiteUrl: string; hostname: string; status: AuditStatus } | null>;
  saveProgress(id: string, update: { status?: AuditStatus; stages: StageProgress[]; currentStage: AuditStageId | null; websiteTitle?: string | null }): Promise<void>;
  saveReport(id: string, report: AuditReport, stages: StageProgress[], websiteTitle: string | null): Promise<void>;
  fail(id: string, error: AuditError, stages: StageProgress[], partial?: Partial<AuditReport>): Promise<void>;
  findByStatus(status: AuditStatus, limit: number): Promise<{ id: string; createdAt: Date | null }[]>;
}

/** 18 random bytes → 24 base64url characters (144 bits of entropy). */
export function newAuditId(): string {
  return randomBytes(18).toString("base64url");
}

function toPublicView(id: string, record: AuditRecord): AuditPublicView {
  return {
    id,
    websiteUrl: record.websiteUrl,
    hostname: record.hostname,
    websiteTitle: record.websiteTitle,
    status: record.status,
    progress: record.progress,
    currentStage: record.currentStage,
    stages: record.stages,
    device: record.device,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt,
    error: record.error,
  };
}

/** Keeps audit state in process memory only. A reload loses the browser-held session token. */
export class MemoryAuditRepository implements AuditRepository, WorkerRepository {
  private readonly records = new Map<string, AuditRecord>();

  async create(input: NewAuditInput) {
    const now = new Date();
    const stages: StageProgress[] = AUDIT_STAGES.map((s) => ({ id: s.id, label: s.label, state: "pending" }));
    stages[0] = { ...stages[0]!, state: "completed", startedAt: now.toISOString(), finishedAt: now.toISOString() };

    let id = newAuditId();
    while (this.records.has(id)) id = newAuditId();
    const sessionToken = randomBytes(32).toString("base64url");
    const record: AuditRecord = {
      websiteUrl: input.websiteUrl,
      hostname: input.hostname,
      websiteTitle: null,
      status: "queued",
      progress: computeProgress(stages),
      currentStage: null,
      stages,
      device: "mobile",
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
      completedAt: null,
      expiresAt: now.getTime() + SESSION_TTL_MS,
      pages: [],
      findings: [],
      performance: null,
      report: null,
      error: null,
      sessionToken,
    };
    this.records.set(id, record);
    return { id, status: record.status, sessionToken };
  }

  isSessionValid(id: string, token: string) {
    const record = this.findActive(id);
    if (!record || !token) return false;
    const provided = Buffer.from(token);
    const expected = Buffer.from(record.sessionToken);
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;
    record.expiresAt = Date.now() + SESSION_TTL_MS;
    return true;
  }

  endSession(id: string, token: string) {
    if (!this.isSessionValid(id, token)) return false;
    return this.records.delete(id);
  }

  async getPublic(id: string) {
    const record = this.findActive(id);
    if (!record) return null;
    record.expiresAt = Date.now() + SESSION_TTL_MS;
    return toPublicView(id, record);
  }

  async getReport(id: string) {
    const record = this.findActive(id);
    if (!record) return null;
    record.expiresAt = Date.now() + SESSION_TTL_MS;
    const report: AuditReport | null = record.report
      ? { ...record.report, pages: record.pages as AuditReport["pages"], findings: record.findings as AuditReport["findings"], performance: record.performance as AuditReport["performance"] }
      : null;
    return { view: toPublicView(id, record), report };
  }

  async getForRun(id: string) {
    const record = this.findActive(id);
    if (!record) return null;
    return { websiteUrl: record.websiteUrl, hostname: record.hostname, status: record.status };
  }

  async saveProgress(id: string, update: { status?: AuditStatus; stages: StageProgress[]; currentStage: AuditStageId | null; websiteTitle?: string | null }) {
    const record = this.findActive(id);
    if (!record) return;
    record.status = update.status ?? record.status;
    if (update.websiteTitle !== undefined) record.websiteTitle = update.websiteTitle;
    record.stages = update.stages;
    record.currentStage = update.currentStage;
    record.progress = computeProgress(update.stages);
    record.updatedAt = new Date().toISOString();
    record.expiresAt = Date.now() + SESSION_TTL_MS;
  }

  async saveReport(id: string, report: AuditReport, stages: StageProgress[], websiteTitle: string | null) {
    const record = this.findActive(id);
    if (!record) return;
    const { pages, findings, performance, ...rest } = report;
    record.status = "completed";
    record.stages = stages;
    record.currentStage = null;
    record.progress = computeProgress(stages);
    record.websiteTitle = websiteTitle;
    record.pages = pages;
    record.findings = findings;
    record.performance = performance;
    record.report = rest;
    record.completedAt = new Date().toISOString();
    record.updatedAt = record.completedAt;
    record.expiresAt = Date.now() + SESSION_TTL_MS;
  }

  async fail(id: string, error: AuditError, stages: StageProgress[], partial: Partial<AuditReport> = {}) {
    const record = this.findActive(id);
    if (!record) return;
    record.status = "failed";
    record.error = error;
    record.stages = stages;
    record.currentStage = null;
    record.progress = computeProgress(stages);
    if (partial.pages) record.pages = partial.pages;
    if (partial.performance) record.performance = partial.performance;
    record.completedAt = new Date().toISOString();
    record.updatedAt = record.completedAt;
    record.expiresAt = Date.now() + SESSION_TTL_MS;
  }

  async findByStatus(status: AuditStatus, limit: number) {
    const matches: { id: string; createdAt: Date | null }[] = [];
    for (const [id, record] of this.records) {
      if (record.expiresAt <= Date.now()) {
        this.records.delete(id);
      } else if (record.status === status && matches.length < limit) {
        matches.push({ id, createdAt: new Date(record.createdAt) });
      }
    }
    return matches;
  }

  deleteExpired() {
    let deleted = 0;
    for (const [id, record] of this.records) {
      if (record.expiresAt <= Date.now()) {
        this.records.delete(id);
        deleted++;
      }
    }
    return deleted;
  }

  private findActive(id: string) {
    const record = this.records.get(id);
    if (record && record.expiresAt <= Date.now()) {
      this.records.delete(id);
      return null;
    }
    return record ?? null;
  }
}
