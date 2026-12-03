# Website Audit

An internal agency tool that audits e-commerce websites (D2C, jewellery, fashion and other online stores) using a real mobile browser, then produces an evidence-based improvement report.

**Status: Phases 1–6 working; Gemini analysis runs when `GEMINI_API_KEY` is configured.** Submit a URL and a Playwright worker audits the store on a 390×844 mobile browser: homepage, 2 listing pages, 3 product pages, a real Add to Cart, the cart and the checkout entry screen (nothing is ever submitted or ordered). Every SOP item becomes a check that ends as **passed**, **issue** or **not verified**. Issues become findings with evidence and screenshots. Results go to Firestore and Storage, then to the report page and a downloadable PDF.

## Layout

```
apps/web         React + Vite + TypeScript UI (no secrets, talks only to /api)
apps/api         Express 5 + TypeScript API (Firebase Admin SDK, rate limits, SSRF guard)
packages/shared  URL normalisation, audit types and stage list shared by both
firebase/        Firestore and Storage security rules (deny-all for browsers)
```

> **Running it locally?** Follow [SETUP.md](SETUP.md). **Deploying?** Follow [DEPLOY.md](DEPLOY.md).

## Prerequisites

- Node 20.11+ (22 recommended)
- Java 11+ (only for the local Firebase emulators)

```bash
npm install
```

## Run locally against the emulators (no Firebase credentials needed)

```bash
npm run emulators
```

In a second terminal, start the API:

```bash
cd apps/api && cp .env.example .env
```

Edit `.env`: comment out `GOOGLE_APPLICATION_CREDENTIALS`, set `FIREBASE_PROJECT_ID=demo-website-audit` and `FIREBASE_STORAGE_BUCKET=demo-website-audit.appspot.com`, and uncomment the two `*_EMULATOR_HOST` lines. Then:

```bash
npm run dev:api
```

In a third terminal:

```bash
cp apps/web/.env.example apps/web/.env
npm run dev:web
```

Open http://localhost:5173.

## Run against your real Firebase project

1. Create a Firebase project and enable **Cloud Firestore** (Native mode) and **Cloud Storage**.
2. In Project settings, go to Service accounts and generate a new private key. Store the JSON **outside the repo**.
3. Copy `apps/api/.env.example` to `apps/api/.env` and set `GOOGLE_APPLICATION_CREDENTIALS` (absolute path to the JSON). Project ID and bucket are read from the key unless you set them.
4. No Firebase keys are needed in the web app. Firebase Admin access is server-side only; use the backend's runtime service account.
5. Deploy the locked-down rules:

```bash
cp .firebaserc.example .firebaserc
```

Set your project ID in `.firebaserc`, then:

```bash
npx firebase login
```

```bash
npx firebase deploy --only firestore:rules,storage
```

6. Optional: in the Google Cloud console, add a Firestore **TTL policy** on collection `audits`, field `expiresAt`, so old audits are deleted automatically.
7. Check the connection:

```bash
curl localhost:8787/api/health
```

The response should be `{"ok":true,"checks":{"firestore":true,"storage":true}}`.

## Deploy (Render + Netlify + Firebase)

Step-by-step guide: **[DEPLOY.md](DEPLOY.md)**. In short:

- **Easiest: one Render service.** The Docker image includes the website, so the Render URL *is* the app. Set only `FIREBASE_SERVICE_ACCOUNT_JSON`.
- **Backend on Render:** Docker service from this repo (`render.yaml` blueprint included). Set `FIREBASE_SERVICE_ACCOUNT_JSON` (the service-account file's contents) and `CORS_ORIGINS` (your Netlify URL). Health check: `/api/healthz`; configuration status: `/api/health`.
- **Frontend on Netlify:** `netlify.toml` is included. Set `VITE_API_BASE_URL` to the Render URL and redeploy.
- The API can't run as a Netlify Function: audits drive a real Chromium for minutes at a time.

## How an audit works

| Stage | What really happens |
|---|---|
| Validating website | URL normalised; DNS resolved; private/reserved addresses refused (at submission) |
| Launching browser | Chromium, 390×844, touch, service workers blocked, SSRF guard on every request |
| Analysing homepage | Mobile + desktop screenshots, pop-up detection, sticky header, overflow, Core Web Vitals |
| Discovering product pages | Links classified into category / product / cart / checkout |
| Product listing pages | Up to 2 listings: prices, filters, sorting, badges, quick add, wishlist |
| Product detail pages | Up to 3 products: price/MRP, images, video, COD, returns, pincode, reviews, sticky CTA… |
| Testing cart | Clicks Add to Cart (or Buy Now), checks variant validation, confirmation, quantity, shipping |
| Inspecting checkout | Opens checkout and reads it. **Never types details, never pays** |
| Performance | Lighthouse via PageSpeed Insights + crawler lab metrics |
| AI analysis | Gemini synthesizes the evidence-based findings into an executive summary and up to 3 cross-finding insights; automated finding counts and priorities are unchanged |
| Generating report | Findings, action plan, PDF (uploaded and verified) |

Code: `apps/api/src/worker/` (`pipeline.ts` orchestration, `checks.ts` SOP rules, `browser.ts` guard, `pdf.ts` PDF).

Bot-protected sites are reported as "blocked automated browsing", never bypassed. Failed stages are recorded; an audit keeps its evidence when later stages fail.

### Running the worker

The worker runs inside the API process (`WORKER_ENABLED=true`). It needs Chromium:

```bash
npx playwright install --with-deps chromium
```

Optional settings live in `apps/api/.env.example`: `DNS_RESOLVER=doh` (hosts without DNS), `CRAWLER_PROXY` (egress proxy), `PAGESPEED_API_KEY`, `MAX_AUDIT_SECONDS`, `WORKER_CONCURRENCY`.

### Production security note

Playwright can't intercept redirect hops of images/scripts, so the guard detects (but can't prevent) a sub-resource redirect to an internal address. In production, run the worker where egress to private ranges and metadata IPs is blocked: a firewall rule, or `CRAWLER_PROXY` pointing to an SSRF-filtering proxy such as stripe/smokescreen.

## Tests

```bash
npm test
```

This runs unit tests for URL normalisation, SSRF blocking and the API routes.

```bash
npm run test:integration
```

This runs real writes against the Firestore and Storage emulators, including proof that browsers are denied by the rules.

```bash
npm run typecheck
```

## API

| Method | Path | Notes |
|---|---|---|
| POST | `/api/audits` | Body `{ "url": "yourstore.com" }`. Returns `201 { id, status }`. 10/hour per IP by default. |
| GET | `/api/audits/:id` | Public view of one audit: status, progress, stages, error. Internal fields are never returned. |
| GET | `/api/audits/:id/report` | Full report JSON once completed (`409` before). |
| GET | `/api/audits/:id/screenshots/:name` | Screenshot PNG, streamed from private Storage. |
| GET | `/api/audits/:id/report.pdf` | PDF report, streamed from private Storage. |
| GET | `/api/health` | Firestore and Storage connectivity. |

There is no list endpoint. Audit IDs are 144-bit random values, so knowing one ID never exposes another audit.

## Security model (no-auth MVP)

- Firestore and Storage rules deny all client access, and only the API (Admin SDK) reads and writes.
- Gemini receives the audit hostname, check totals, selected finding summaries and mobile performance metrics—not screenshots, raw page content or form values.
- Screenshots and PDFs will be served through 15-minute V4 signed URLs. The bucket is never public.
- SSRF guard (`apps/api/src/services/urlSafety.ts`): it allows only http/https on ports 80 and 443, and rejects IP literals, credentials in URLs and internal hostnames (`localhost`, `*.internal`, metadata hosts and similar). It resolves DNS and rejects the URL if **any** answer is private, reserved, link-local, CGNAT, multicast or metadata. That includes IPv4-mapped, NAT64 and 6to4 IPv6 forms.
- Phase 2 adds re-validation of every navigation and redirect in the browser worker, plus a network-level egress restriction on the worker host.
- Per-IP rate limits. IPs are stored only as salted hashes.
