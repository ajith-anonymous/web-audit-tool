import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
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

/** Problems that stop audits from working. The server still starts and reports them on /api/health. */
export const configProblems: string[] = [];

const nodeEnvEarly = process.env.NODE_ENV ?? "development";

interface ServiceAccount {
  project_id?: string;
  client_email?: string;
  private_key?: string;
  [k: string]: unknown;
}

/**
 * Find the Firebase service account. Accepted, in order:
 *  - FIREBASE_SERVICE_ACCOUNT_JSON: the JSON file's contents pasted as one env var (easiest on Render)
 *  - FIREBASE_SERVICE_ACCOUNT_BASE64: the same, base64-encoded
 *  - GOOGLE_APPLICATION_CREDENTIALS: path to the JSON file
 *  - a Render "Secret File" named firebase-service-account.json or service-account.json (/etc/secrets/…)
 */
function loadServiceAccount(): { account: ServiceAccount | null; source: string | null } {
  const parse = (raw: string, source: string) => {
    try {
      const j = JSON.parse(raw) as ServiceAccount;
      if (typeof j.private_key === "string") j.private_key = j.private_key.replace(/\\n/g, "\n"); // pasted keys often have literal \n
      if (!j.client_email || !j.private_key) throw new Error("missing client_email/private_key");
      return { account: j, source };
    } catch (err) {
      configProblems.push(`${source} is not a valid Firebase service-account JSON (${(err as Error).message}).`);
      return { account: null, source };
    }
  };
  const json = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (json) return parse(json, "FIREBASE_SERVICE_ACCOUNT_JSON");
  const b64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim();
  if (b64) return parse(Buffer.from(b64, "base64").toString("utf8"), "FIREBASE_SERVICE_ACCOUNT_BASE64");
  const file =
    process.env.GOOGLE_APPLICATION_CREDENTIALS ??
    ["/etc/secrets/firebase-service-account.json", "/etc/secrets/service-account.json"].find((f) => existsSync(f));
  if (file) {
    if (!existsSync(file)) {
      configProblems.push(`GOOGLE_APPLICATION_CREDENTIALS points to ${file}, which does not exist.`);
      return { account: null, source: file };
    }
    return parse(readFileSync(file, "utf8"), file);
  }
  return { account: null, source: null };
}

const nodeEnv = nodeEnvEarly;
let ipHashSalt = process.env.IP_HASH_SALT?.trim() ?? "";
if (ipHashSalt.length < 16 || ipHashSalt.startsWith("change-me")) {
  if (nodeEnv === "production") {
    // Not fatal: a random salt only means IP hashes differ after each restart.
    console.warn("[config] IP_HASH_SALT is not set (or too short); using a random salt for this run.");
  }
  ipHashSalt = randomBytes(24).toString("hex");
}

const usingEmulators = Boolean(process.env.FIRESTORE_EMULATOR_HOST || process.env.FIREBASE_STORAGE_EMULATOR_HOST);
const sa = usingEmulators ? { account: null, source: null } : loadServiceAccount();
const projectId = (process.env.FIREBASE_PROJECT_ID ?? process.env.GCLOUD_PROJECT ?? sa.account?.project_id ?? "").trim();
const storageBucket = (process.env.FIREBASE_STORAGE_BUCKET ?? (projectId ? `${projectId}.firebasestorage.app` : "")).trim().replace(/^gs:\/\//, "");
if (!usingEmulators) {
  if (!sa.account && !sa.source && !process.env.K_SERVICE) {
    configProblems.push("No Firebase service account configured: set FIREBASE_SERVICE_ACCOUNT_JSON (paste the key file's contents) or GOOGLE_APPLICATION_CREDENTIALS.");
  }
  if (!projectId) configProblems.push("FIREBASE_PROJECT_ID is not set and could not be read from the service account.");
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
  // Origins are compared without trailing slashes; "*" patterns like https://*--site.netlify.app are allowed.
  corsOrigins: list("CORS_ORIGINS").map((o) => o.replace(/\/+$/, "")),
  // Render/Heroku-style hosts sit behind exactly one proxy; trust it so rate limits see the real client IP.
  trustProxy: int("TRUST_PROXY", process.env.RENDER || process.env.K_SERVICE ? 1 : 0),
  ipHashSalt,
  firebase: {
    projectId,
    storageBucket,
    serviceAccount: sa.account,
    credentialSource: sa.source,
    usingEmulators,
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
  /** Built frontend to serve from the same origin (Docker image puts it at apps/web/dist). Empty string disables. */
  webDistDir: process.env.WEB_DIST_DIR !== undefined ? process.env.WEB_DIST_DIR.trim() || null : resolve(process.cwd(), "../web/dist"),
  geminiApiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
  geminiModel: process.env.GEMINI_MODEL?.trim() || "gemini-3.6-flash",
} as const;
