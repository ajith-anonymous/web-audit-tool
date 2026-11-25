import express, { type ErrorRequestHandler } from "express";
import type { ApiErrorBody } from "@website-audit/shared";
import { AppError } from "./lib/errors.js";
import { logger } from "./lib/logger.js";
import { cors, securityHeaders } from "./middleware/security.js";
import { auditsRouter, type AuditRouteDeps } from "./routes/audits.js";

export interface AppDeps extends AuditRouteDeps {
  corsOrigins: readonly string[];
  trustProxy: number;
  healthCheck?: () => Promise<Record<string, boolean>>;
}

export function createApp(deps: AppDeps) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", deps.trustProxy);
  app.use(securityHeaders);
  app.use("/api", cors(deps.corsOrigins));
  app.use(express.json({ limit: "4kb" }));

  app.get("/api/health", async (_req, res) => {
    if (!deps.healthCheck) return void res.json({ ok: true });
    const checks = await deps.healthCheck().catch(() => ({ firestore: false, storage: false }));
    const ok = Object.values(checks).every(Boolean);
    res.status(ok ? 200 : 503).json({ ok, checks });
  });

  app.use("/api/audits", auditsRouter(deps));

  app.use("/api", (_req, _res, next) => next(new AppError(404, "not_found", "Not found.")));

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
    logger.error("unhandled error", { err, path: req.path, method: req.method });
    res.status(500).json({ error: { code: "internal", message: "Something went wrong on our side. Please try again." } });
  };
  app.use(onError);
  return app;
}
