import { createHash } from "node:crypto";
import { Router, type Request } from "express";
import { AUDIT_ID_PATTERN, type CreateAuditResponse } from "@website-audit/shared";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import type { AuditRepository } from "../services/auditRepository.js";
import type { JobDispatcher } from "../services/jobDispatcher.js";
import type { ValidateOptions, validatePublicUrl } from "../services/urlSafety.js";
import type { RequestHandler } from "express";

export interface AuditRouteDeps {
  repo: AuditRepository;
  dispatcher: JobDispatcher;
  validateUrl: typeof validatePublicUrl;
  validateOptions?: ValidateOptions;
  ipHashSalt: string;
  retentionDays: number;
  createLimiter: RequestHandler;
  readLimiter: RequestHandler;
}

function hashIp(req: Request, salt: string) {
  return createHash("sha256").update(`${salt}:${req.ip ?? "unknown"}`).digest("hex").slice(0, 32);
}

function requireAuditId(id: unknown): string {
  // Reject malformed IDs before touching Firestore (also stops path tricks).
  if (typeof id !== "string" || !AUDIT_ID_PATTERN.test(id)) throw new AppError(404, "not_found", "Audit not found.");
  return id;
}

export function auditsRouter(deps: AuditRouteDeps) {
  const r = Router();

  r.post("/", deps.createLimiter, async (req, res) => {
    const target = await deps.validateUrl(req.body?.url, deps.validateOptions);
    const created = await deps.repo.create({
      websiteUrl: target.url,
      hostname: target.hostname,
      resolvedAddresses: target.addresses,
      requesterIpHash: hashIp(req, deps.ipHashSalt),
      userAgent: req.get("user-agent")?.slice(0, 300) ?? null,
      retentionDays: deps.retentionDays,
    });
    logger.info("audit created", { auditId: created.id, hostname: target.hostname });

    try {
      await deps.dispatcher.dispatch(created.id);
    } catch (err) {
      // The record exists; the worker can pick it up later. Don't fail the request.
      logger.error("audit dispatch failed", { auditId: created.id, err });
    }

    const body: CreateAuditResponse = { id: created.id, status: created.status };
    res.status(201).location(`/api/audits/${created.id}`).json(body);
  });

  r.get("/:id", deps.readLimiter, async (req, res) => {
    const id = requireAuditId(req.params.id);
    const audit = await deps.repo.getPublic(id);
    if (!audit) throw new AppError(404, "not_found", "Audit not found.");
    res.json(audit);
  });

  r.get("/:id/report", deps.readLimiter, async (req, res) => {
    const id = requireAuditId(req.params.id);
    const audit = await deps.repo.getPublic(id);
    if (!audit) throw new AppError(404, "not_found", "Audit not found.");
    if (audit.status !== "completed") {
      throw new AppError(409, "report_not_ready", "The report isn't ready yet.");
    }
    // Report assembly arrives in Phase 6.
    throw new AppError(501, "not_implemented", "Report generation isn't available yet.");
  });

  return r;
}
