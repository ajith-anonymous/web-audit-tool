import { existsSync } from "node:fs";
import { join } from "node:path";
import express, { type ErrorRequestHandler } from "express";
import type { ApiErrorBody } from "@website-audit/shared";
import { AppError } from "./lib/errors.js";
import { logger } from "./lib/logger.js";
import { cors, securityHeaders, webSecurityHeaders } from "./middleware/security.js";
import { auditsRouter, type AuditRouteDeps } from "./routes/audits.js";

export interface AppDeps extends AuditRouteDeps {
  corsOrigins: readonly string[];
  trustProxy: number;
  healthCheck?: () => Promise<Record<string, boolean>>;
  /** Configuration errors to report on /api/health (e.g. missing Firebase credentials). */
  configProblems?: readonly string[];
  /** Built frontend (apps/web/dist). When present, the API also serves the website from the same origin. */
  webDistDir?: string | null;
}

export function createApp(deps: AppDeps) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", deps.trustProxy);
  const webDir = deps.webDistDir && existsSync(join(deps.webDistDir, "index.html")) ? deps.webDistDir : null;
  app.use(["/api", "/healthz"], securityHeaders);
  app.use("/api", cors(deps.corsOrigins));
  app.use(express.json({ limit: "4kb" }));

  // Liveness for the hosting platform: always 200 while the process is up.
  app.get(["/api/healthz", "/healthz"], (_req, res) => void res.json({ ok: true }));
  if (!webDir) {
    app.get("/", (_req, res) => void res.type("text/plain").send("Website Audit API is running. Check /api/health for configuration status."));
  }

  // Readiness: can we actually reach Firestore and Storage, and is the configuration complete?
  app.get("/api/health", async (_req, res) => {
    const problems = [...(deps.configProblems ?? [])];
    if (!deps.healthCheck) return void res.status(problems.length ? 503 : 200).json({ ok: problems.length === 0, problems });
    const checks = await deps.healthCheck().catch(() => ({ firestore: false, storage: false }));
    if (!checks.firestore && problems.length === 0) problems.push("Firestore is unreachable: check the service account, that the Firestore database exists, and FIREBASE_PROJECT_ID.");
    if (!checks.storage && problems.length === 0) problems.push("Cloud Storage is unreachable: check that Storage is enabled and FIREBASE_STORAGE_BUCKET matches the bucket name in the Firebase console.");
    const ok = Object.values(checks).every(Boolean) && problems.length === 0;
    res.status(ok ? 200 : 503).json({ ok, checks, problems });
  });

  app.use("/api/audits", auditsRouter(deps));

  app.use("/api", (_req, _res, next) => next(new AppError(404, "not_found", "Not found.")));

  if (webDir) {
    // Same-origin website: hashed assets are cached forever, index.html never (so new deploys show up).
    app.use(webSecurityHeaders);
    app.use("/assets", express.static(join(webDir, "assets"), { immutable: true, maxAge: "365d", fallthrough: false }));
    app.use(express.static(webDir, { index: false, maxAge: "1h" }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(join(webDir, "index.html"));
    });
  }

  const onError: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof AppError) {
      const body: ApiErrorBody = { error: { code: err.code, message: err.message } };
      return void res.status(err.status).json(body);
    }
    if ((err as { type?: string }).type === "entity.parse.failed") {
      return void res.status(400).json({ error: { code: "bad_json", message: "Request body must be valid JSON." } });
    }
    if ((err as { type?: string }).type === "entity.too.large") {
      return void res.status(413).json({ error: { code: "too_large", message: "Request body is too large." } });
    }
    const status = (err as { status?: number }).status;
    if (status === 404) return void res.status(404).type("text/plain").send("Not found");
    logger.error("unhandled error", { err, path: req.path, method: req.method });
    res.status(500).json({ error: { code: "internal", message: "Something went wrong on our side. Please try again." } });
  };
  app.use(onError);
  return app;
}
