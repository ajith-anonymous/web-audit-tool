# Run Website Audit locally

Two ways to run it:

- **Mode A — Offline (emulators):** no Firebase keys. Data is stored on your computer and wiped when the emulators stop. Use this first to see it working.
- **Mode B — Real Firebase (`webrex-tool`):** audits, screenshots and PDFs are saved in your Firebase project. Needs a service-account key (one-time setup below).

In both modes the backend (API + browser worker) is **one process**, and the website is a second process.

---

## 1. Install once

| Tool | Version | Check |
|---|---|---|
| Node.js | 22 LTS (20.11+ works) | `node -v` |
| Java | 21 (only for Mode A emulators) | `java -version` |

Then, inside the unzipped `website-audit` folder:

```bash
npm install
```

```bash
npx playwright install chromium
```

On Linux, also install the browser's system libraries:

```bash
npx playwright install-deps chromium
```

---

## 2. Mode A — Offline with emulators (no keys)

Terminal 1, the local database and storage:

```bash
npm run emulators
```

Wait for "All emulators ready". Terminal 2, the backend (API + audit worker):

```bash
npm run dev:api:emulators
```

Terminal 3, the website:

```bash
npm run dev:web
```

Open http://localhost:5173, paste a store URL and click **Analyse Website**.

Check the backend is awake:

```bash
curl http://localhost:8787/api/health
```

The answer should be `{"ok":true,"checks":{"firestore":true,"storage":true}}`.

---

## 3. Mode B — Your real Firebase project (`webrex-tool`)

### 3.1 One-time Firebase console setup

1. In https://console.firebase.google.com, open the **webrex-tool** project.
2. Go to **Build → Firestore Database → Create database** (Production mode, region close to you, e.g. `asia-south1`).
3. Go to **Build → Storage → Get started**. New projects need the **Blaze** (pay-as-you-go) plan for Storage; usage for this tool is tiny.
4. Go to **Project settings (gear) → Service accounts → Generate new private key**. A JSON file downloads.
   - Move it **outside** the project folder, e.g. `C:\keys\webrex-tool-sa.json` or `~/keys/webrex-tool-sa.json`.
   - Never commit it, email it or paste it into chat. It gives full admin access to the project.

### 3.2 Point the backend at the key

If `apps/api/.env` doesn't exist yet (fresh clone from GitHub), create it from the template first:

```bash
cp apps/api/.env.example apps/api/.env
```

(On Windows Command Prompt: `copy apps\api\.env.example apps\api\.env`.) Then open `apps/api/.env` and set the path (forward slashes work on Windows too):

```
GOOGLE_APPLICATION_CREDENTIALS=C:/keys/webrex-tool-sa.json
```

The project ID and bucket are read from the key automatically (set `FIREBASE_STORAGE_BUCKET` only if your bucket is `*.appspot.com`). Make sure the two `*_EMULATOR_HOST` lines stay commented out.

### 3.3 Deploy the security rules (locks the database and bucket to the backend only)

```bash
npx firebase login
```

```bash
npx firebase deploy --only firestore:rules,storage --project webrex-tool
```

### 3.4 Start

Terminal 1, the backend:

```bash
npm run dev:api
```

Terminal 2, the website:

```bash
npm run dev:web
```

Open http://localhost:5173. Check the connection:

```bash
curl http://localhost:8787/api/health
```

The answer should show `"firestore":true,"storage":true`. If either is `false`, see Troubleshooting.

Optional: in Google Cloud Console → Firestore → **Time-to-live**, add a policy on collection `audits`, field `expiresAt`, so audits are deleted after 30 days.

---

## 4. Keys and settings

| What | Where | Needed? |
|---|---|---|
| Firebase **web** config (apiKey, appId…) | Not used | The frontend has no Firebase SDK and needs no Firebase keys. |
| Firebase **service-account JSON** | path in `apps/api/.env` → `GOOGLE_APPLICATION_CREDENTIALS` | **Yes for local Mode B.** In production, prefer the backend host's attached service account. |
| PageSpeed Insights API key | `apps/api/.env` → `PAGESPEED_API_KEY` | Recommended. Without it Google allows only a small shared quota, and Lighthouse scores may show "—". Create in Google Cloud Console → APIs & Services → enable "PageSpeed Insights API" → Credentials → API key. |
| Gemini API key | `apps/api/.env` → `GEMINI_API_KEY` | Optional. Adds an AI-generated executive summary and evidence-linked insights to reports. Uses `gemini-3.6-flash` by default (override with `GEMINI_MODEL`); if that model isn't available to your key, a current Flash model is chosen automatically. https://aistudio.google.com/apikey |

Do not put Firebase, Gemini, or PageSpeed keys in `apps/web/.env` or any `VITE_*` variable. Vite embeds `VITE_*` values in the public frontend build.

After editing `apps/api/.env`, stop the backend (Ctrl+C) and start it again.

---

## 5. Useful commands

| Command | What it does |
|---|---|
| `npm run dev:api` | Backend + worker against real Firebase (`apps/api/.env`) |
| `npm run dev:api:emulators` | Backend + worker against local emulators |
| `npm run dev:web` | Website at http://localhost:5173 |
| `npm run emulators` | Local Firestore + Storage |
| `npm test` | Unit tests |
| `npm run test:integration` | Firestore/Storage tests in throw-away emulators (stop `npm run emulators` first) |
| `npm run typecheck` | TypeScript checks |
| `npm run build` | Production build (`apps/api/dist`, `apps/web/dist`) |

API endpoints (backend on port 8787): `POST /api/audits`, `GET /api/audits/:id`, `GET /api/audits/:id/report`, `GET /api/audits/:id/report.pdf`, `GET /api/audits/:id/screenshots/:name`, `GET /api/health`.

---

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| Health shows `"firestore":false` in Mode A | Start `npm run emulators` first and wait for "All emulators ready". |
| Health shows `false` in Mode B | Check the JSON path in `GOOGLE_APPLICATION_CREDENTIALS`, that Firestore and Storage are created, and that the bucket name matches the Storage page. |
| `Executable doesn't exist ... chromium` | Run `npx playwright install chromium`. |
| `Port 8080 is not open` / Java error | Install Java 21 (Mode A only). |
| "We couldn't reach the audit service" on the website | The backend isn't running; start `npm run dev:api` or `npm run dev:api:emulators`. |
| Audit fails with "blocked our automated browser" | The store uses bot protection. The tool deliberately doesn't bypass it. |
| "You've started a lot of audits recently" | Rate limit (10/hour per IP). Raise `RATE_LIMIT_CREATE_PER_HOUR` in `apps/api/.env` for internal use. |
| `MetadataLookupWarning` in the backend log | Harmless; Google's library checking whether it runs on Google Cloud. |
| `npm install` crashes with `edgesOut` | Keep the included `.npmrc` (it sets `legacy-peer-deps=true`). |
