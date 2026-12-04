# Website Audit

An internal agency tool that audits public e-commerce websites with a real mobile browser and produces an evidence-based improvement report. It checks the homepage, listing and product pages, cart and checkout entry; it never submits an order or bypasses bot protection.

## How results are handled

- Audit state and reports exist **in server memory only**. There is no database or cloud file storage.
- The browser holds a short-lived session token in JavaScript memory. Refreshing or closing the page ends the session and makes the audit/report unavailable.
- The API removes idle sessions after one hour as a fallback. A server restart also clears all sessions and interrupts running audits.
- Screenshots are not retained. The downloadable PDF is rendered from report data only when requested.
- Automated checks create the findings. Gemini is optional and adds an executive summary and cross-finding insights when `GEMINI_API_KEY` is configured.

## Layout

```
apps/web         React + Vite + TypeScript frontend
apps/api         Express 5 API and Playwright audit worker
packages/shared  Shared URL normalisation, audit types and stage list
```

## Run locally

Prerequisites: Node.js 20.12+ (22 recommended).

```bash
npm install
npx playwright install chromium
```

In separate terminals:

```bash
npm run dev:api
```

```bash
npm run dev:web
```

Open http://localhost:5173. To enable Gemini synthesis, set `GEMINI_API_KEY` in `apps/api/.env`. No Firebase project, database, service account, or Storage bucket is required.

## Deploy

Deploy the API as a persistent Docker web service (Render is supported) and the static frontend on Netlify. The API needs one instance because both its audit queue and session data are in memory.

For the API, configure:

- `CORS_ORIGINS`: exact Netlify site origin
- `TRUST_PROXY=1`
- `WORKER_ENABLED=true`
- `WORKER_CONCURRENCY=1`
- Optional `GEMINI_API_KEY` and `PAGESPEED_API_KEY`

Set Netlify's `VITE_API_BASE_URL` to the Render API's HTTPS origin. The included [Dockerfile](./Dockerfile) and [netlify.toml](./netlify.toml) contain the build configuration. Use a Render instance with enough memory for Chromium (2 GB or more recommended), and set its health check path to `/api/health`.

## Tests

```bash
npm test
npm run typecheck
npm run build
```

## API

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/audits` | Validate a URL and start a temporary audit session |
| GET | `/api/audits/:id` | Get audit progress (requires the in-memory session token) |
| GET | `/api/audits/:id/report` | Get the completed report (requires the in-memory session token) |
| GET | `/api/audits/:id/report.pdf` | Render and download a PDF on demand |
| POST | `/api/audits/:id/session/end` | End the session and remove its in-memory data |
| GET | `/api/health` | Check that the API process is responsive |

Audit IDs are random, and all audit reads require an additional session token. No audit listing endpoint exists.

## Safety

- The API validates submitted URLs and blocks private/reserved destinations. The browser worker revalidates navigation requests.
- The worker does not bypass bot protection and does not enter checkout details or place orders.
- Gemini receives selected findings and performance summaries, not screenshots, raw page content, or form values.
- Keep Gemini and PageSpeed API keys on the API host only; never put them in a `VITE_*` variable.
