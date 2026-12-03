import { configProblems, env } from "./config/env.js";
import { AppError } from "./lib/errors.js";
import { createApp } from "./app.js";
import { bucket, firestore } from "./lib/firebase.js";
import { logger } from "./lib/logger.js";
import { createAuditLimiter, readLimiter } from "./middleware/rateLimits.js";
import { FirestoreAuditRepository, type AuditRepository } from "./services/auditRepository.js";
import { noWorkerDispatcher } from "./services/jobDispatcher.js";
import { AuditQueue } from "./worker/queue.js";
import { cachedResolver, dohResolver, systemResolver, validatePublicUrl, type Resolver } from "./services/urlSafety.js";

for (const p of configProblems) logger.error(`CONFIG PROBLEM: ${p}`);
if (env.isProduction && env.corsOrigins.length === 0) {
  logger.warn("CORS_ORIGINS is empty: browsers on another domain (e.g. your Netlify site) will be refused. Set CORS_ORIGINS=https://your-site.netlify.app");
}

// If Firebase isn't configured the API still starts (so /api/health can explain why), but audits are refused clearly.
let db: ReturnType<typeof firestore> | null = null;
try {
  if (configProblems.length === 0) db = firestore();
} catch (err) {
  configProblems.push(`Firebase could not be initialised: ${(err as Error).message}`);
  logger.error(`CONFIG PROBLEM: ${(err as Error).message}`);
}
const notConfigured = () =>
  new AppError(503, "not_configured", `The audit service isn't configured yet: ${(configProblems[0] ?? "unknown problem").replace(/\.$/, "")}. See the server's /api/health.`);
const unconfiguredRepo: AuditRepository = {
  create: async () => { throw notConfigured(); },
  getPublic: async () => { throw notConfigured(); },
  getReport: async () => { throw notConfigured(); },
};

const overrides = env.devDnsOverrides;
const baseResolver: Resolver = env.dnsResolver === "doh" ? dohResolver : systemResolver;
const resolver: Resolver = cachedResolver(
  Object.keys(overrides).length
    ? async (host) => {
        const ip = overrides[host];
        if (ip) return [ip];
        return baseResolver(host);
      }
    : baseResolver,
);
if (Object.keys(overrides).length) logger.warn("DEV_DNS_OVERRIDES active (development only)", { hosts: Object.keys(overrides) });

const repo = db ? new FirestoreAuditRepository(db) : null;
const dispatcher = env.worker.enabled && repo
  ? new AuditQueue(
      {
        repo,
        resolver,
        config: {
          maxAuditMs: env.worker.maxAuditMs,
          navTimeoutMs: env.worker.navTimeoutMs,
          browserProxy: env.worker.browserProxy,
          pageSpeedApiKey: env.pageSpeedApiKey,
          geminiApiKey: env.geminiApiKey,
          geminiModel: env.geminiModel,
        },
      },
      env.worker.concurrency,
      env.worker.maxQueue,
    )
  : noWorkerDispatcher;
if (dispatcher instanceof AuditQueue && repo) dispatcher.recover(repo).catch((err) => logger.error("recovery failed", { err }));

const app = createApp({
  repo: repo ?? unconfiguredRepo,
  dispatcher,
  validateUrl: validatePublicUrl,
  validateOptions: { blockedHostnames: env.blockedHostnames, resolver },
  ipHashSalt: env.ipHashSalt,
  retentionDays: env.auditRetentionDays,
  createLimiter: createAuditLimiter(env.rateLimit.createPerHour),
  readLimiter: readLimiter(env.rateLimit.readPerMinute),
  corsOrigins: env.corsOrigins,
  trustProxy: env.trustProxy,
  configProblems,
  webDistDir: env.webDistDir,
  healthCheck: async () => {
    if (!db) return { firestore: false, storage: false };
    const firestoreDb = db;
    // Never hang the health endpoint if Firebase is unreachable (e.g. emulators not running).
    const within = (p: Promise<unknown>) =>
      Promise.race([p.then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 5000))]);
    const [firestoreOk, storageOk] = await Promise.all([
      within(firestoreDb.collection("_health").doc("ping").get()),
      within(bucket().getFiles({ maxResults: 1, autoPaginate: false })),
    ]);
    return { firestore: firestoreOk, storage: storageOk };
  },
});

const server = app.listen(env.port, "0.0.0.0", () =>
  logger.info("api listening", { port: env.port, env: env.nodeEnv, corsOrigins: env.corsOrigins, worker: dispatcher instanceof AuditQueue }),
);

function shutdown(signal: string) {
  logger.info("shutting down", { signal });
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
