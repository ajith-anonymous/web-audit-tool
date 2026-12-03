import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// In development the UI proxies /api to the Express server so the browser only
// ever talks to one origin. No secrets are bundled into the frontend.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiBase = (env.VITE_API_BASE_URL ?? "").trim();

  // On Netlify (or any CI) the frontend and API live on different domains, so the API address must be baked in.
  // Fail the build with a clear message instead of publishing a site that can't reach the API.
  // Production deploys fail loudly; Netlify deploy previews / branch deploys (CONTEXT != "production")
  // only warn, because env vars are often scoped to Production only. The site then shows a banner.
  // VITE_SAME_ORIGIN=1: the API serves this site itself (single Render service), so no API URL is needed.
  if (command === "build" && (process.env.NETLIFY || process.env.CI) && env.VITE_PREVIEW_MODE !== "1" && env.VITE_SAME_ORIGIN !== "1") {
    const strict = !process.env.CONTEXT || process.env.CONTEXT === "production";
    const problem = !apiBase
      ? "VITE_API_BASE_URL is not set. In Netlify: Site configuration → Environment variables → add VITE_API_BASE_URL = https://<your-render-service>.onrender.com (scope: all deploy contexts), then redeploy."
      : !/^https:\/\//i.test(apiBase)
        ? `VITE_API_BASE_URL must start with https:// (got "${apiBase}").`
        : null;
    if (problem && strict) throw new Error(problem);
    if (problem) console.warn(`\n⚠ ${problem}\n  This ${process.env.CONTEXT} build will show a "not connected" banner.\n`);
  }

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: { "/api": { target: process.env.API_PROXY_TARGET ?? "http://localhost:8787", changeOrigin: false } },
    },
  };
});
