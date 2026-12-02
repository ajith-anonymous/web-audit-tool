import { createHash } from "node:crypto";
import { Router, type Request } from "express";
import { AUDIT_ID_PATTERN, type CreateAuditResponse } from "@website-audit/shared";
import { AppError } from "../lib/errors.js";
import { isScreenshotName, readObject, storagePaths } from "../lib/storage.js";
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
    if (deps.dispatcher.hasCapacity && !deps.dispatcher.hasCapacity()) {
      throw new AppError(503, "busy", "We're running a lot of audits right now. Please try again in a few minutes.");
    }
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
    if (!deps.repo.getReport) throw new AppError(501, "not_implemented", "Reports aren't available.");
    const found = await deps.repo.getReport(id);
    if (!found) throw new AppError(404, "not_found", "Audit not found.");
    if (found.view.status !== "completed" || !found.report) {
      throw new AppError(409, "report_not_ready", found.view.status === "failed" ? "This audit did not complete, so there is no report." : "The report isn't ready yet.");
    }
    res.json({ audit: found.view, report: found.report, pdfAvailable: Boolean(found.reportPath) });
  });

  // Screenshots and the PDF are streamed through the API so the Storage bucket never needs to be public.
  r.get("/:id/screenshots/:name", deps.readLimiter, async (req, res) => {
    const id = requireAuditId(req.params.id);
    const name = String(req.params.name).replace(/\.png$/, "");
    if (!isScreenshotName(name)) throw new AppError(404, "not_found", "Screenshot not found.");
    const audit = await deps.repo.getPublic(id);
    if (!audit) throw new AppError(404, "not_found", "Screenshot not found.");
    const buf = await readObject(storagePaths.screenshot(id, name));
    if (!buf) throw new AppError(404, "not_found", "Screenshot not found.");
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin"); // the report UI may be on another domain (e.g. Netlify)
    res.send(buf);
  });

  r.get("/:id/report.pdf", deps.readLimiter, async (req, res) => {
    const id = requireAuditId(req.params.id);
    const found = deps.repo.getReport ? await deps.repo.getReport(id) : null;
    if (!found?.reportPath) throw new AppError(404, "not_found", "PDF report not found.");
    const buf = await readObject(found.reportPath);
    if (!buf) throw new AppError(404, "not_found", "PDF report not found.");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Content-Disposition", `attachment; filename="website-audit-${found.view.hostname}.pdf"`);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.send(buf);
  });

  return r;
}
