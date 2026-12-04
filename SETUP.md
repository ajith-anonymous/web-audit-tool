# Website Audit setup

The app is temporary and memory-only: it does not use Firebase, Firestore, a Google Cloud service account, or object storage. Refreshing or closing the browser page ends the user's report session. The API also removes idle sessions after one hour, and a backend restart clears all in-memory data.

## Run locally

### 1. Install

Requirements: Node.js 20.12+ (22 recommended).

```powershell
npm install
npx playwright install chromium
```

### 2. Start the API

Copy `apps/api/.env.example` to `apps/api/.env` if you need to change defaults. In a terminal at the repository root:

```powershell
npm run dev:api
```

### 3. Start the frontend

In another terminal:

```powershell
npm run dev:web
```

Open http://localhost:5173. To enable Gemini synthesis, add `GEMINI_API_KEY` to `apps/api/.env` and restart the API. Gemini adds an executive summary and cross-finding insights; the crawler's automated checks produce the findings and report data.

Check that the API is responding:

```powershell
curl.exe http://localhost:8787/api/health
```

Expected response: `{"ok":true}`.

## Deploy to Render and Netlify

### Render API

1. Create a **Web Service** from the GitHub repository and select the **Docker** runtime.
2. Set the health check path to `/api/health`.
3. Use a single instance with enough memory to run Chromium (2 GB or more recommended). Multiple instances are not supported because sessions and the worker queue are stored in process memory.
4. Configure:

```text
NODE_ENV=production
CORS_ORIGINS=https://your-site.netlify.app
TRUST_PROXY=1
WORKER_ENABLED=true
WORKER_CONCURRENCY=1
WORKER_MAX_QUEUE=20
MAX_AUDIT_SECONDS=300
```

Add `GEMINI_API_KEY` and `PAGESPEED_API_KEY` only if you use those optional services. No Firebase credentials or bucket settings are needed. Render hosting may still have a cost; check its current plan and pricing.

### Netlify frontend

1. Import the same GitHub repository.
2. Keep the repository root as the base directory; `netlify.toml` provides the build and publish settings.
3. Add `VITE_API_BASE_URL` with the Render API's HTTPS origin, without a trailing slash.
4. Deploy the site, then update Render's `CORS_ORIGINS` to the exact deployed Netlify origin and redeploy/restart the API.

Test a URL from the deployed site. Keep the tab open while an audit runs; refresh, closing the tab, or an API restart ends access to the report. PDFs are generated on demand and are not saved.

## Useful commands

```powershell
npm test
npm run typecheck
npm run build
```
