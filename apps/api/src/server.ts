import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { bucket, firestore } from "./lib/firebase.js";
import { logger } from "./lib/logger.js";
import { createAuditLimiter, readLimiter } from "./middleware/rateLimits.js";
import { FirestoreAuditRepository } from "./services/auditRepository.js";
import { noWorkerDispatcher } from "./services/jobDispatcher.js";
import { AuditQueue } from "./worker/queue.js";
import { cachedResolver, dohResolver, systemResolver, validatePublicUrl, type Resolver } from "./services/urlSafety.js";

const db = firestore();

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

const repo = new FirestoreAuditRepository(db);
const dispatcher = env.worker.enabled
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
if (dispatcher instanceof AuditQueue) dispatcher.recover(repo).catch((err) => logger.error("recovery failed", { err }));

const app = createApp({
  repo,
  dispatcher,
  validateUrl: validatePublicUrl,
  validateOptions: { blockedHostnames: env.blockedHostnames, resolver },
  ipHashSalt: env.ipHashSalt,
  retentionDays: env.auditRetentionDays,
  createLimiter: createAuditLimiter(env.rateLimit.createPerHour),
  readLimiter: readLimiter(env.rateLimit.readPerMinute),
  corsOrigins: env.corsOrigins,
  trustProxy: env.trustProxy,
  healthCheck: async () => {
    // Never hang the health endpoint if Firebase is unreachable (e.g. emulators not running).
    const within = (p: Promise<unknown>) =>
      Promise.race([p.then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 5000))]);
    const [firestoreOk, storageOk] = await Promise.all([
      within(db.collection("_health").doc("ping").get()),
      within(bucket().getFiles({ maxResults: 1, autoPaginate: false })),
    ]);
    return { firestore: firestoreOk, storage: storageOk };
  },
});

const server = app.listen(env.port, () => logger.info("api listening", { port: env.port, env: env.nodeEnv }));

function shutdown(signal: string) {
  logger.info("shutting down", { signal });
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
