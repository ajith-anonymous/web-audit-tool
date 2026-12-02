import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { AppError } from "../src/lib/errors.js";
import { createAuditLimiter, readLimiter } from "../src/middleware/rateLimits.js";
import { originMatcher } from "../src/middleware/security.js";
import type { AuditRepository } from "../src/services/auditRepository.js";
import { validatePublicUrl } from "../src/services/urlSafety.js";

describe("originMatcher", () => {
  const m = originMatcher(["https://web-audit.netlify.app", "https://*--web-audit.netlify.app"]);
  it.each([
    ["https://web-audit.netlify.app", true],
    ["https://web-audit.netlify.app/", true],
    ["https://WEB-AUDIT.netlify.app", true],
    ["https://deploy-preview-12--web-audit.netlify.app", true],
    ["https://evil.netlify.app", false],
    ["https://web-audit.netlify.app.evil.com", false],
    ["http://web-audit.netlify.app", false],
  ])("%s → %s", (o, ok) => expect(m(o)).toBe(ok));
});

describe("unconfigured deployment", () => {
  let base = "";
  let close: () => void;
  const problem = "No Firebase service account configured";
  const notConfigured = () => new AppError(503, "not_configured", `The audit service isn't configured yet: ${problem}.`);
  const repo: AuditRepository = { create: async () => { throw notConfigured(); }, getPublic: async () => { throw notConfigured(); } };

  beforeAll(async () => {
    const app = createApp({
      repo,
      dispatcher: { dispatch: async () => {} },
      validateUrl: validatePublicUrl,
      validateOptions: { resolver: async () => ["93.184.216.34"] },
      ipHashSalt: "t",
      retentionDays: 30,
      createLimiter: createAuditLimiter(50),
      readLimiter: readLimiter(1000),
      corsOrigins: ["https://*--web-audit.netlify.app", "https://web-audit.netlify.app"],
      trustProxy: 1,
      configProblems: [problem],
      healthCheck: async () => ({ firestore: false, storage: false }),
    });
    const server = app.listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    close = () => server.close();
  });
  afterAll(() => close());

  it("liveness stays 200 so the host doesn't restart-loop", async () => {
    expect((await fetch(`${base}/api/healthz`)).status).toBe(200);
    expect((await fetch(`${base}/`)).status).toBe(200);
  });

  it("health explains what is missing", async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(503);
    expect((await res.json()).problems).toContain(problem);
  });

  it("audit creation returns a clear 503 with CORS headers for the Netlify origin", async () => {
    const res = await fetch(`${base}/api/audits`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://deploy-preview-3--web-audit.netlify.app" },
      body: JSON.stringify({ url: "shop.example.org" }),
    });
    expect(res.status).toBe(503);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://deploy-preview-3--web-audit.netlify.app");
    expect((await res.json()).error.code).toBe("not_configured");
  });
});
