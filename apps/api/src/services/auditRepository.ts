import { randomBytes } from "node:crypto";
import { FieldValue, Timestamp, type Firestore } from "firebase-admin/firestore";
import {
  AUDIT_STAGES,
  computeProgress,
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

export class FirestoreAuditRepository implements AuditRepository {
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
}
