/** Report data model shared by the worker, the API and the report UI. */

export const SEVERITIES = ["Critical", "High", "Medium", "Low"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const FINDING_CATEGORIES = [
  "Homepage",
  "Product Listing Page",
  "Product Detail Page",
  "Cart",
  "Checkout",
  "Tracking",
  "Performance",
] as const;
export type FindingCategory = (typeof FINDING_CATEGORIES)[number];

export type Confidence = "high" | "medium" | "low";
export type Effort = "Low" | "Medium" | "High";

/** One SOP item evaluated on one page. */
export type CheckStatus = "pass" | "issue" | "not_verified";

export interface CheckResult {
  id: string;
  category: FindingCategory;
  title: string;
  status: CheckStatus;
  /** What was actually observed (or why it couldn't be verified). Always evidence-based. */
  detail: string;
  pageUrl: string | null;
}

export interface Finding {
  id: string;
  checkId: string;
  category: FindingCategory;
  issue: string;
  severity: Severity;
  observation: string;
  userImpact: string;
  recommendation: string;
  pageUrl: string | null;
  screenshotPath: string | null;
  confidence: Confidence;
  effort: Effort;
  source: "automated-check" | "ai";
}

export type PageType = "homepage" | "collection" | "product" | "cart" | "checkout";

export interface PageSummary {
  type: PageType;
  url: string;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  httpStatus: number | null;
  screenshot: string | null; // screenshot name, e.g. "homepage-mobile"
  consoleErrors: number;
  pageErrors: number;
  failedRequests: number;
  notes: string[];
}

export interface WebVitalsLab {
  url: string;
  lcpMs: number | null;
  cls: number | null;
  ttfbMs: number | null;
  domContentLoadedMs: number | null;
  loadMs: number | null;
  requestCount: number;
  transferKb: number | null;
  largeImages: { url: string; kb: number }[];
  oversizedImages: { url: string; naturalWidth: number; displayWidth: number }[];
}

export interface PageSpeedResult {
  url: string;
  strategy: "mobile";
  performanceScore: number | null; // 0-100
  accessibilityScore: number | null;
  bestPracticesScore: number | null;
  seoScore: number | null;
  lab: { lcpMs: number | null; cls: number | null; tbtMs: number | null; fcpMs: number | null; speedIndexMs: number | null };
  field: { lcpMs: number | null; cls: number | null; inpMs: number | null; category: string | null } | null;
}

export interface PerformanceReport {
  lab: WebVitalsLab[];
  pageSpeed: PageSpeedResult | null;
  pageSpeedError: string | null;
  notes: string[];
}

export type PixelEventState = "detected" | "not_detected" | "not_verifiable";

export interface PixelReport {
  pixelScriptLoaded: boolean;
  /** Shopify web pixels detected: events from their sandboxes may not be observable. */
  sandboxedPixels?: boolean;
  pixelIds: string[];
  events: { name: string; state: PixelEventState; detail: string }[];
}

export interface ActionPlanItem {
  findingId: string;
  priority: "Fix first" | "Next" | "Later";
  issue: string;
  category: FindingCategory;
  severity: Severity;
  effort: Effort;
}

export interface AiInsight {
  title: string;
  observation: string;
  recommendation: string;
  relatedFindingIds: string[];
}

export interface AuditReport {
  generatedAt: string;
  platform: string | null;
  summary: { total: number; bySeverity: Record<Severity, number>; checksRun: number; passed: number; notVerified: number };
  pages: PageSummary[];
  performance: PerformanceReport;
  pixel: PixelReport;
  findings: Finding[];
  checks: CheckResult[];
  actionPlan: ActionPlanItem[];
  ai: { used: boolean; note: string; executiveSummary?: string; insights?: AiInsight[] };
  limitations: string[];
}

export const SEVERITY_RANK: Record<Severity, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };
const EFFORT_RANK: Record<Effort, number> = { Low: 0, Medium: 1, High: 2 };

/** Order fixes by severity, then cheapest first. */
export function buildActionPlan(findings: Finding[]): ActionPlanItem[] {
  return [...findings]
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || EFFORT_RANK[a.effort] - EFFORT_RANK[b.effort])
    .map((f) => ({
      findingId: f.id,
      issue: f.issue,
      category: f.category,
      severity: f.severity,
      effort: f.effort,
      priority:
        f.severity === "Critical" || (f.severity === "High" && f.effort !== "High")
          ? "Fix first"
          : f.severity === "High" || (f.severity === "Medium" && f.effort === "Low")
            ? "Next"
            : "Later",
    }));
}
