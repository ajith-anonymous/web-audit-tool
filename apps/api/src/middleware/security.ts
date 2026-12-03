import type { NextFunction, Request, Response } from "express";

/** Small set of security headers for a JSON API (avoids pulling in helmet). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Cache-Control", "no-store");
  next();
}

/**
 * Headers for the website (HTML/JS/CSS) when the API also serves the frontend.
 * Scripts and API calls are same-origin only; fonts come from Google Fonts; screenshots are same-origin images.
 */
export function webSecurityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      "img-src 'self' data: blob:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  );
  next();
}

/** Turn "https://*--site.netlify.app" style patterns into matchers; plain entries match exactly. */
export function originMatcher(allowed: readonly string[]) {
  const exact = new Set(allowed.filter((a) => !a.includes("*")));
  const patterns = allowed
    .filter((a) => a.includes("*"))
    .map((a) => new RegExp("^" + a.split("*").map((p) => p.replace(/[.+?^${}()|[\]\\/]/g, "\\$&")).join("[a-z0-9-]+") + "$", "i"));
  return (origin: string) => {
    const o = origin.toLowerCase().replace(/\/+$/, "");
    return exact.has(o) || patterns.some((p) => p.test(o));
  };
}

/** Allow-list CORS. Same-origin requests (no Origin header) pass through untouched. */
export function cors(allowed: readonly string[]) {
  const isAllowed = originMatcher(allowed);
  const warned = new Set<string>();
  return (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    const ok = Boolean(origin && isAllowed(origin));
    if (origin && ok) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Max-Age", "600");
    } else if (origin && !warned.has(origin) && warned.size < 50) {
      warned.add(origin);
      console.warn(JSON.stringify({ severity: "WARNING", msg: `CORS: refused browser origin ${origin}. Add it to CORS_ORIGINS if this is your frontend.` }));
    }
    if (req.method === "OPTIONS") {
      res.status(ok ? 204 : 403).end();
      return;
    }
    next();
  };
}
