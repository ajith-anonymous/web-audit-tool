import { randomBytes } from "node:crypto";
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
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

export const AUDITS_COLLECTION = "audits";

/** Firestore document stored at audits/{auditId}. */
export interface AuditDoc {
  websiteUrl: string;
  hostname: string;
  websiteTitle: string | null;
  status: AuditStatus;
  progress: number;
  currentStage: AuditStageId | null;
  stages: StageProgress[];
  device: "mobile";
  createdAt: Timestamp | FieldValue;
  updatedAt: Timestamp | FieldValue;
  completedAt: Timestamp | null;
  /** Deletion date for a Firestore TTL policy on this field. */
  expiresAt: Timestamp;
  pages: unknown[];
  findings: unknown[];
  performance: unknown | null;
  reportPath: string | null;
  error: AuditError | null;
  /** Internal only — never returned by the API. */
  internal: {
    resolvedAddresses: string[];
    requesterIpHash: string;
    userAgent: string | null;
  };
}

export interface NewAuditInput {
  websiteUrl: string;
  hostname: string;
  resolvedAddresses: string[];
  requesterIpHash: string;
  userAgent: string | null;
  retentionDays: number;
}

export interface AuditRepository {
  create(input: NewAuditInput): Promise<{ id: string; status: AuditStatus }>;
  getPublic(id: string): Promise<AuditPublicView | null>;
  getReport?(id: string): Promise<{ view: AuditPublicView; report: AuditReport | null; reportPath: string | null } | null>;
}

/** Report fields kept in the document besides the top-level pages/findings/performance. */
type StoredReport = Omit<AuditReport, "pages" | "findings" | "performance">;

export interface WorkerRepository {
  getForRun(id: string): Promise<{ websiteUrl: string; hostname: string; status: AuditStatus } | null>;
  saveProgress(id: string, update: { status?: AuditStatus; stages: StageProgress[]; currentStage: AuditStageId | null; websiteTitle?: string | null }): Promise<void>;
  saveReport(id: string, report: AuditReport, reportPath: string | null, stages: StageProgress[], websiteTitle: string | null): Promise<void>;
  fail(id: string, error: AuditError, stages: StageProgress[], partial?: Partial<AuditReport>): Promise<void>;
  findByStatus(status: AuditStatus, limit: number): Promise<{ id: string; createdAt: Date | null }[]>;
}

/** 18 random bytes → 24 base64url characters (144 bits of entropy). */
export function newAuditId(): string {
  return randomBytes(18).toString("base64url");
}

const toIso = (v: unknown): string | null => (v instanceof Timestamp ? v.toDate().toISOString() : null);

export function toPublicView(id: string, d: AuditDoc): AuditPublicView {
  return {
    id,
    websiteUrl: d.websiteUrl,
    hostname: d.hostname,
    websiteTitle: d.websiteTitle,
    status: d.status,
    progress: d.progress,
    currentStage: d.currentStage,
    stages: d.stages,
    device: d.device,
    createdAt: toIso(d.createdAt) ?? new Date(0).toISOString(),
    updatedAt: toIso(d.updatedAt) ?? new Date(0).toISOString(),
    completedAt: toIso(d.completedAt),
    error: d.error,
  };
}

export class FirestoreAuditRepository implements AuditRepository, WorkerRepository {
  constructor(private readonly db: Firestore) {}

  async create(input: NewAuditInput) {
    const now = new Date();
    const stages: StageProgress[] = AUDIT_STAGES.map((s) => ({ id: s.id, label: s.label, state: "pending" as const }));
    // URL validation (including DNS + private-range checks) has genuinely finished by the time we get here.
    stages[0] = { ...stages[0]!, state: "completed", startedAt: now.toISOString(), finishedAt: now.toISOString() };

    const doc: AuditDoc = {
      websiteUrl: input.websiteUrl,
      hostname: input.hostname,
      websiteTitle: null,
      status: "queued",
      progress: computeProgress(stages),
      currentStage: null,
      stages,
      device: "mobile",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      completedAt: null,
      expiresAt: Timestamp.fromMillis(now.getTime() + input.retentionDays * 86_400_000),
      pages: [],
      findings: [],
      performance: null,
      reportPath: null,
      error: null,
      internal: {
        resolvedAddresses: input.resolvedAddresses,
        requesterIpHash: input.requesterIpHash,
        userAgent: input.userAgent,
      },
    };

    // Retry on the (astronomically unlikely) ID collision; .create() fails if the doc exists.
    for (let attempt = 0; attempt < 3; attempt++) {
      const id = newAuditId();
      try {
        await this.db.collection(AUDITS_COLLECTION).doc(id).create(doc);
        return { id, status: doc.status };
      } catch (err) {
        if ((err as { code?: number }).code === 6 /* ALREADY_EXISTS */) continue;
        throw err;
      }
    }
    throw new Error("Could not allocate a unique audit id");
  }

  async getPublic(id: string) {
    const snap = await this.db.collection(AUDITS_COLLECTION).doc(id).get();
    if (!snap.exists) return null;
    return toPublicView(snap.id, snap.data() as AuditDoc);
  }

  private ref(id: string) {
    return this.db.collection(AUDITS_COLLECTION).doc(id);
  }

  async getReport(id: string) {
    const snap = await this.ref(id).get();
    if (!snap.exists) return null;
    const d = snap.data() as AuditDoc & { report?: StoredReport | null };
    const view = toPublicView(snap.id, d);
    const report: AuditReport | null = d.report
      ? { ...d.report, pages: d.pages as AuditReport["pages"], findings: d.findings as AuditReport["findings"], performance: d.performance as AuditReport["performance"] }
      : null;
    return { view, report, reportPath: d.reportPath };
  }

  async getForRun(id: string) {
    const snap = await this.ref(id).get();
    if (!snap.exists) return null;
    const d = snap.data() as AuditDoc;
    return { websiteUrl: d.websiteUrl, hostname: d.hostname, status: d.status };
  }

  async saveProgress(id: string, u: { status?: AuditStatus; stages: StageProgress[]; currentStage: AuditStageId | null; websiteTitle?: string | null }) {
    await this.ref(id).update({
      ...(u.status ? { status: u.status } : {}),
      ...(u.websiteTitle !== undefined ? { websiteTitle: u.websiteTitle } : {}),
      stages: u.stages,
      currentStage: u.currentStage,
      progress: computeProgress(u.stages),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async saveReport(id: string, report: AuditReport, reportPath: string | null, stages: StageProgress[], websiteTitle: string | null) {
    const { pages, findings, performance, ...rest } = report;
    await this.ref(id).update({
      status: "completed",
      stages,
      currentStage: null,
      progress: computeProgress(stages),
      websiteTitle,
      pages,
      findings,
      performance,
      report: rest,
      reportPath,
      completedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async fail(id: string, error: AuditError, stages: StageProgress[], partial: Partial<AuditReport> = {}) {
    await this.ref(id).update({
      status: "failed",
      error,
      stages,
      currentStage: null,
      progress: computeProgress(stages),
      ...(partial.pages ? { pages: partial.pages } : {}),
      ...(partial.performance ? { performance: partial.performance } : {}),
      completedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async findByStatus(status: AuditStatus, limit: number) {
    const snap = await this.db.collection(AUDITS_COLLECTION).where("status", "==", status).limit(limit).get();
    return snap.docs.map((d) => ({ id: d.id, createdAt: (d.get("createdAt") as Timestamp | undefined)?.toDate() ?? null }));
  }
}
