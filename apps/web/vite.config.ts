import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the UI proxies /api to the Express server so the browser only
// ever talks to one origin. No secrets are bundled into the frontend.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": { target: process.env.API_PROXY_TARGET ?? "http://localhost:8787", changeOrigin: false } },
  },
});
