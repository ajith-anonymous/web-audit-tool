import { existsSync } from "node:fs";
import { resolve } from "node:path";

// Load apps/api/.env if present (Node >= 20.12 has a built-in loader, no dotenv needed).
const envFile = resolve(process.cwd(), ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

// An empty GOOGLE_APPLICATION_CREDENTIALS (e.g. the blank line in .env) makes Google's auth library
// fall back to cloud metadata lookups; treat blank as "not set".
for (const k of ["GOOGLE_APPLICATION_CREDENTIALS", "FIRESTORE_EMULATOR_HOST", "FIREBASE_STORAGE_EMULATOR_HOST"]) {
  if (process.env[k] !== undefined && process.env[k]!.trim() === "") delete process.env[k];
}

function int(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Environment variable ${name} must be a non-negative integer`);
  return n;
}

function list(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV ?? "development";
const ipHashSalt = process.env.IP_HASH_SALT ?? "";
if (nodeEnv === "production" && (ipHashSalt.length < 16 || ipHashSalt.startsWith("change-me"))) {
  throw new Error("IP_HASH_SALT must be set to a long random value in production");
}

// Development-only static DNS answers ("host=ip,host2=ip") for sandboxes without DNS.
// Overridden addresses still go through the private-range checks. Refused in production.
const devDnsOverrides = Object.fromEntries(
  list("DEV_DNS_OVERRIDES").map((pair) => {
    const [host, ip] = pair.split("=");
    return [host ?? "", ip ?? ""];
  }),
);
if (nodeEnv === "production" && Object.keys(devDnsOverrides).length > 0) {
  throw new Error("DEV_DNS_OVERRIDES must not be set in production");
}

export const env = {
  devDnsOverrides: devDnsOverrides as Record<string, string>,
  nodeEnv,
  isProduction: nodeEnv === "production",
  port: int("PORT", 8787),
  corsOrigins: list("CORS_ORIGINS"),
  trustProxy: int("TRUST_PROXY", 0),
  ipHashSalt: ipHashSalt || "dev-only-salt",
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID ?? process.env.GCLOUD_PROJECT ?? "",
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET ?? "",
    serviceAccountBase64: process.env.FIREBASE_SERVICE_ACCOUNT_BASE64 ?? "",
    usingEmulators: Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_STORAGE_EMULATOR_HOST),
  },
  rateLimit: {
    createPerHour: int("RATE_LIMIT_CREATE_PER_HOUR", 10),
    readPerMinute: int("RATE_LIMIT_READ_PER_MINUTE", 120),
  },
  auditRetentionDays: int("AUDIT_RETENTION_DAYS", 30),
  blockedHostnames: list("BLOCKED_HOSTNAMES"),
  /** "system" (OS resolver) or "doh" (DNS-over-HTTPS) */
  dnsResolver: (process.env.DNS_RESOLVER ?? "system") === "doh" ? ("doh" as const) : ("system" as const),
  worker: {
    enabled: (process.env.WORKER_ENABLED ?? "true") !== "false",
    concurrency: Math.max(1, int("WORKER_CONCURRENCY", 1)),
    maxQueue: int("WORKER_MAX_QUEUE", 20),
    maxAuditMs: int("MAX_AUDIT_SECONDS", 300) * 1000,
    navTimeoutMs: int("NAV_TIMEOUT_SECONDS", 30) * 1000,
    /** Optional outbound proxy for the browser (e.g. an SSRF-filtering egress proxy). */
    browserProxy: process.env.CRAWLER_PROXY ?? "",
  },
  pageSpeedApiKey: process.env.PAGESPEED_API_KEY ?? "",
  geminiApiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
  geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-3.6-flash",
} as const;
