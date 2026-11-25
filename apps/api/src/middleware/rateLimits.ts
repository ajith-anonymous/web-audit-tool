import { rateLimit } from "express-rate-limit";
import type { ApiErrorBody } from "@website-audit/shared";

const body = (message: string): ApiErrorBody => ({ error: { code: "rate_limited", message } });

/**
 * In-memory limits — fine for a single API instance. When running several
 * instances, switch the store to Redis/Memorystore so limits are shared.
 */
export function createAuditLimiter(perHour: number) {
  return rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: perHour,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: body("You've started a lot of audits recently. Please wait a while before starting another."),
  });
}

export function readLimiter(perMinute: number) {
  return rateLimit({
    windowMs: 60 * 1000,
    limit: perMinute,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: body("Too many requests. Please slow down."),
  });
}
