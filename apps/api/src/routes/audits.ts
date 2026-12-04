import express from "express";
import { Router } from "express";
import { AUDIT_ID_PATTERN, type CreateAuditResponse } from "@website-audit/shared";
import { AppError } from "../lib/errors.js";
import { logger } from "../lib/logger.js";
import type { AuditRepository } from "../services/auditRepository.js";
import type { JobDispatcher } from "../services/jobDispatcher.js";
import type { ValidateOptions, validatePublicUrl } from "../services/urlSafety.js";
import type { RequestHandler } from "express";
import { launchBrowser } from "../worker/browser.js";
import { renderReportPdf, type ReportPdfInput } from "../worker/pdf.js";

export interface AuditRouteDeps {
  repo: AuditRepository;
  dispatcher: JobDispatcher;
  validateUrl: typeof validatePublicUrl;
  validateOptions?: ValidateOptions;
  createLimiter: RequestHandler;
  readLimiter: RequestHandler;
  renderPdf?: (input: ReportPdfInput) => Promise<Buffer>;
}

function requireAuditId(id: unknown): string {
  // Reject malformed IDs before repository access (also stops path tricks).
  if (typeof id !== "string" || !AUDIT_ID_PATTERN.test(id)) throw new AppError(404, "not_found", "Audit not found.");
  return id;
}

function requireSession(repo: AuditRepository, id: string, token: unknown) {
  if (typeof token !== "string" || !repo.isSessionValid(id, token)) {
    throw new AppError(404, "not_found", "This audit session has ended. Start a new audit.");
  }
}

export function auditsRouter(deps: AuditRouteDeps) {
  const r = Router();
  const createPdf = deps.renderPdf ?? (async (input: ReportPdfInput) => {
    const browser = await launchBrowser("");
    try {
      return await renderReportPdf(browser, input);
    } finally {
      await browser.close().catch((err) => logger.warn("PDF browser close failed", { err }));
    }
  });

  r.post("/", deps.createLimiter, async (req, res) => {
    if (deps.dispatcher.hasCapacity && !deps.dispatcher.hasCapacity()) {
      throw new AppError(503, "busy", "We're running a lot of audits right now. Please try again in a few minutes.");
    }
    const target = await deps.validateUrl(req.body?.url, deps.validateOptions);
    const created = await deps.repo.create({
      websiteUrl: target.url,
      hostname: target.hostname,
    });
    logger.info("audit created", { auditId: created.id, hostname: target.hostname });

    try {
      await deps.dispatcher.dispatch(created.id);
    } catch (err) {
      // The record exists; the worker can pick it up later. Don't fail the request.
      logger.error("audit dispatch failed", { auditId: created.id, err });
    }

    const body: CreateAuditResponse = { id: created.id, status: created.status, sessionToken: created.sessionToken };
    res.status(201).location(`/api/audits/${created.id}`).json(body);
  });

  r.post("/:id/session/end", express.urlencoded({ extended: false, limit: "1kb" }), (req, res) => {
    const id = requireAuditId(req.params.id);
    if (typeof req.body?.sessionToken !== "string" || !deps.repo.endSession(id, req.body.sessionToken)) {
      throw new AppError(404, "not_found", "This audit session has ended.");
    }
    res.sendStatus(204);
  });

  r.get("/:id", deps.readLimiter, async (req, res) => {
    const id = requireAuditId(req.params.id);
    requireSession(deps.repo, id, req.get("x-audit-session"));
    const audit = await deps.repo.getPublic(id);
    if (!audit) throw new AppError(404, "not_found", "Audit not found.");
    res.json(audit);
  });

  r.get("/:id/report", deps.readLimiter, async (req, res) => {
    const id = requireAuditId(req.params.id);
    requireSession(deps.repo, id, req.get("x-audit-session"));
    const found = await deps.repo.getReport(id);
    if (!found) throw new AppError(404, "not_found", "Audit not found.");
    if (found.view.status !== "completed" || !found.report) {
      throw new AppError(409, "report_not_ready", found.view.status === "failed" ? "This audit did not complete, so there is no report." : "The report isn't ready yet.");
    }
    res.json({ audit: found.view, report: found.report, pdfAvailable: true });
  });

  r.get("/:id/report.pdf", deps.readLimiter, async (req, res) => {
    const id = requireAuditId(req.params.id);
    requireSession(deps.repo, id, req.get("x-audit-session"));
    const found = await deps.repo.getReport(id);
    if (!found) throw new AppError(404, "not_found", "Audit not found.");
    if (found.view.status !== "completed" || !found.report) {
      throw new AppError(409, "report_not_ready", "The report isn't ready yet.");
    }
    const buf = await createPdf({
      report: found.report,
      websiteUrl: found.view.websiteUrl,
      hostname: found.view.hostname,
      websiteTitle: found.view.websiteTitle,
      auditId: id,
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="website-audit-${found.view.hostname}.pdf"`);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(buf);
  });

  return r;
}
