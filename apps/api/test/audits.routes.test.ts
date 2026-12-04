import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AUDIT_ID_PATTERN, type AuditPublicView, type AuditReport } from "@website-audit/shared";
import { createApp } from "../src/app.js";
import { createAuditLimiter, readLimiter } from "../src/middleware/rateLimits.js";
import { newAuditId, type AuditRepository, type NewAuditInput } from "../src/services/auditRepository.js";
import { validatePublicUrl, type Resolver } from "../src/services/urlSafety.js";
import type { ReportPdfInput } from "../src/worker/pdf.js";

class MemoryRepo implements AuditRepository {
  rows = new Map<string, NewAuditInput>();
  tokens = new Map<string, string>();
  report: AuditReport | null = null;
  async create(input: NewAuditInput) {
    const id = newAuditId();
    const sessionToken = `session-${id}`;
    this.rows.set(id, input);
    this.tokens.set(id, sessionToken);
    return { id, status: "queued" as const, sessionToken };
  }
  isSessionValid(id: string, token: string) {
    return this.tokens.get(id) === token;
  }
  endSession(id: string, token: string) {
    if (!this.isSessionValid(id, token)) return false;
    this.rows.delete(id);
    this.tokens.delete(id);
    return true;
  }
  async getReport(id: string) {
    const view = await this.getPublic(id);
    return view ? { view: this.report ? { ...view, status: "completed" as const } : view, report: this.report } : null;
  }
  async getPublic(id: string): Promise<AuditPublicView | null> {
    const r = this.rows.get(id);
    if (!r) return null;
    const now = new Date().toISOString();
    return {
      id, websiteUrl: r.websiteUrl, hostname: r.hostname, websiteTitle: null, status: "queued", progress: 9,
      currentStage: null, stages: [], device: "mobile", createdAt: now, updatedAt: now, completedAt: null, error: null,
    };
  }
}

const resolver: Resolver = async (h) => {
  if (h === "shop.example.org") return ["93.184.216.34"];
  if (h === "evil.example.org") return ["10.0.0.5"];
  throw Object.assign(new Error("nx"), { code: "ENOTFOUND" });
};
const sessionHeaders = (id: string) => ({ "x-audit-session": repo.tokens.get(id) ?? "" });

const repo = new MemoryRepo();
const dispatched: string[] = [];
const renderedPdfs: ReportPdfInput[] = [];
let base = "";
let close: () => void;

beforeAll(async () => {
  const app = createApp({
    repo,
    dispatcher: { dispatch: async (id) => void dispatched.push(id) },
    validateUrl: validatePublicUrl,
    validateOptions: { resolver },
    createLimiter: createAuditLimiter(5),
    readLimiter: readLimiter(1000),
    renderPdf: async (input) => {
      renderedPdfs.push(input);
      return Buffer.from("%PDF-test");
    },
    corsOrigins: ["http://localhost:5173"],
    trustProxy: 0,
  });
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => server.close();
});
afterAll(() => close());

const post = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/audits`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

describe("POST /api/audits", () => {
  it("creates an audit and returns an unguessable id", async () => {
    const res = await post({ url: "shop.example.org" });
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body.status).toBe("queued");
    expect(body.id).toMatch(AUDIT_ID_PATTERN);
    expect(body.sessionToken).toBeTruthy();
    expect(res.headers.get("location")).toBe(`/api/audits/${body.id}`);
    expect(repo.rows.get(body.id)?.websiteUrl).toBe("https://shop.example.org/");
    expect(dispatched).toContain(body.id);
  });

  it("rejects private-network targets", async () => {
    const res = await post({ url: "https://evil.example.org" });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("blocked_host");
  });

  it("rejects missing url and malformed JSON", async () => {
    expect((await post({})).status).toBe(400);
    const bad = await fetch(`${base}/api/audits`, { method: "POST", headers: { "content-type": "application/json" }, body: "{" });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("bad_json");
  });

  it("reports unknown domains clearly", async () => {
    const res = await post({ url: "https://does-not-exist.example.org" });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("dns_not_found");
  });

  it("enforces the creation rate limit", async () => {
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await post({ url: "shop.example.org" })).status;
    expect(last).toBe(429);
  });
});

describe("GET /api/audits/:id", () => {
  it("returns the public view without internal fields", async () => {
    const [id] = [...repo.rows.keys()];
    const res = await fetch(`${base}/api/audits/${id}`, { headers: sessionHeaders(id) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.id).toBe(id);
    expect(body).not.toHaveProperty("internal");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("404s on unknown and malformed ids", async () => {
    expect((await fetch(`${base}/api/audits/${newAuditId()}`)).status).toBe(404);
    expect((await fetch(`${base}/api/audits/..%2F..%2Fetc`)).status).toBe(404);
  });

  it("does not allow reading an audit without its in-memory session token", async () => {
    const [id] = [...repo.rows.keys()];
    expect((await fetch(`${base}/api/audits/${id}`)).status).toBe(404);
  });

  it("ends the session and removes its audit data", async () => {
    const [id] = [...repo.rows.keys()];
    const res = await fetch(`${base}/api/audits/${id}/session/end`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ sessionToken: repo.tokens.get(id)! }),
    });
    expect(res.status).toBe(204);
    expect((await fetch(`${base}/api/audits/${id}`, { headers: sessionHeaders(id) })).status).toBe(404);
  });

  it("does not expose a list endpoint", async () => {
    expect((await fetch(`${base}/api/audits`)).status).toBe(404);
  });

  it("report endpoint refuses unfinished audits", async () => {
    const [id] = [...repo.rows.keys()];
    expect((await fetch(`${base}/api/audits/${id}/report`, { headers: sessionHeaders(id) })).status).toBe(409);
  });

  it("generates a PDF from the in-memory report when requested", async () => {
    const [id] = [...repo.rows.keys()];
    repo.report = {
      generatedAt: new Date().toISOString(),
      platform: null,
      summary: { total: 0, bySeverity: { Critical: 0, High: 0, Medium: 0, Low: 0 }, checksRun: 0, passed: 0, notVerified: 0 },
      pages: [],
      performance: { lab: [], pageSpeed: null, pageSpeedError: null, notes: [] },
      pixel: { pixelScriptLoaded: false, pixelIds: [], events: [] },
      findings: [],
      checks: [],
      actionPlan: [],
      ai: { used: false, note: "AI analysis was not configured." },
      limitations: [],
    };

    const res = await fetch(`${base}/api/audits/${id}/report.pdf`, { headers: sessionHeaders(id) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain(`website-audit-${repo.rows.get(id)?.hostname}.pdf`);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("%PDF-test");
    expect(renderedPdfs.at(-1)?.auditId).toBe(id);
    repo.report = null;
  });
});

describe("CORS", () => {
  it("allows the configured origin and rejects others on preflight", async () => {
    const ok = await fetch(`${base}/api/audits`, { method: "OPTIONS", headers: { origin: "http://localhost:5173" } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get("access-control-allow-origin")).toBe("http://localhost:5173");
    const bad = await fetch(`${base}/api/audits`, { method: "OPTIONS", headers: { origin: "https://evil.test" } });
    expect(bad.status).toBe(403);
  });
});
