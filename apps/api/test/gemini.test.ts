import { afterEach, describe, expect, it, vi } from "vitest";
import type { CheckResult, Finding, PerformanceReport } from "@website-audit/shared";
import { analyzeWithGemini, GeminiAnalysisError } from "../src/worker/gemini.js";

const finding: Finding = {
  id: "home.category_nav",
  checkId: "home.category_nav",
  category: "Homepage",
  issue: "Key categories are hard to reach from the homepage",
  severity: "High",
  observation: "No category links were found near the top of the homepage.",
  userImpact: "Shoppers may need extra steps to reach products.",
  recommendation: "Expose key categories near the top of the homepage.",
  pageUrl: "https://shop.example/products",
  screenshotPath: null,
  confidence: "high",
  effort: "Medium",
  source: "automated-check",
};

const checks: CheckResult[] = [{
  id: "home.category_nav",
  category: "Homepage",
  title: "Key categories are hard to reach from the homepage",
  status: "issue",
  detail: finding.observation,
  pageUrl: "https://shop.example/",
}];

const performance: PerformanceReport = {
  lab: [],
  pageSpeed: null,
  pageSpeedError: null,
  notes: [],
};

const input = { hostname: "shop.example", platform: "Shopify", checks, findings: [finding], performance };

afterEach(() => vi.unstubAllGlobals());

describe("analyzeWithGemini", () => {
  it("requests structured, evidence-linked insights and validates their finding references", async () => {
    const analysis = {
      executiveSummary: "Improve discovery by making the primary shopping categories easier to reach.",
      insights: [{
        title: "Reduce the path to product discovery",
        observation: "The audit found that key category links are hard to reach.",
        recommendation: "Place the main categories in a visible mobile navigation area.",
        relatedFindingIds: [finding.id],
      }],
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(analysis) }] } }],
    })));
    vi.stubGlobal("fetch", fetchMock);

    await expect(analyzeWithGemini("test-key", "gemini-3.6-flash", input)).resolves.toEqual(analysis);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/models/gemini-3.6-flash:generateContent");
    expect(url).not.toContain("test-key");
    expect(new Headers(init.headers).get("x-goog-api-key")).toBe("test-key");
    const request = JSON.parse(String(init.body)) as {
      generationConfig: { responseMimeType: string; responseJsonSchema: { type: string } };
      contents: { parts: { text: string }[] }[];
    };
    expect(request.generationConfig).toMatchObject({ responseMimeType: "application/json", responseJsonSchema: { type: "object" } });
    expect(request.contents[0]?.parts[0]?.text).toContain(finding.id);
  });

  it("rejects analysis that references a finding outside the supplied evidence", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [{
            text: JSON.stringify({
              executiveSummary: "A summary grounded in the audit evidence.",
              insights: [{
                title: "Unsupported insight",
                observation: "This observation has no matching finding.",
                recommendation: "Review this unsupported recommendation.",
                relatedFindingIds: ["unknown-finding"],
              }],
            }),
          }],
        },
      }],
    })));
    vi.stubGlobal("fetch", fetchMock);

    await expect(analyzeWithGemini("test-key", "gemini-3.6-flash", input)).rejects.toThrow(
      new GeminiAnalysisError("Gemini returned an insight referencing an unknown finding."),
    );
  });

  it("returns a safe error for provider failures without exposing response bodies", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("secret provider response", { status: 403 })));

    const err = await analyzeWithGemini("test-key", "gemini-3.6-flash", input).catch((e: Error) => e);
    expect((err as Error).message).toMatch(/Gemini API returned HTTP 403/);
    expect((err as Error).message).not.toContain("secret provider response");
  });
});

describe("model fallback", () => {
  it("retries with an available flash model when the configured model returns 404", async () => {
    const analysis = { executiveSummary: "A grounded summary of the audit.", insights: [] };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/models/does-not-exist:generateContent")) return new Response("{}", { status: 404 });
      if (url.includes("/models?pageSize")) {
        return new Response(JSON.stringify({ models: [
          { name: "models/gemini-9.0-flash-lite", supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-9.0-flash-preview", supportedGenerationMethods: ["generateContent"] },
          { name: "models/gemini-8.5-flash", supportedGenerationMethods: ["generateContent"] },
          { name: "models/embedding-001", supportedGenerationMethods: ["embedContent"] },
        ] }));
      }
      return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(analysis) }] } }] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    await expect(analyzeWithGemini("k", "does-not-exist", input)).resolves.toEqual(analysis);
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("/models/gemini-8.5-flash:generateContent");
  });

  it("explains a missing model when no alternative exists", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
    await expect(analyzeWithGemini("k", "nope", input)).rejects.toThrow(/was not found/);
  });
});
