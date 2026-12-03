# Deploy

## Recommended: one Render service (website + API + worker on one URL)

```
Browser ──► Render: web-audit (website + API + Playwright worker) ──► Firebase (Firestore + Storage)
```

The Docker image builds the website and the API serves it from the same address, so there is **no Netlify, no CORS and no API URL to configure**. You need only:

1. Firebase set up (section 1 below).
2. Render: **New → Blueprint** → this repo → set **one** variable, `FIREBASE_SERVICE_ACCOUNT_JSON` (paste the key file's contents).
3. Open `https://<your-service>.onrender.com`. That's the app. `https://<your-service>.onrender.com/api/health` shows the configuration status.

Netlify is optional (section 3) if you prefer the website on a separate host.

---

## Alternative: Netlify (website) + Render (API)

```
Browser ──► Netlify (React site) ──fetch──► Render (API + Playwright worker) ──► Firebase (Firestore + Storage)
```

The frontend and backend are on different domains, so you set **two values** that point them at each other:

| Where | Variable | Value |
|---|---|---|
| Netlify | `VITE_API_BASE_URL` | your Render URL, e.g. `https://web-audit.onrender.com` |
| Render | `CORS_ORIGINS` | your Netlify URL, e.g. `https://web-audit.netlify.app` |

Plus one secret on Render: the Firebase service account (`FIREBASE_SERVICE_ACCOUNT_JSON`).

---

## 1. Firebase (once)

1. Open https://console.firebase.google.com → project **webrex-tool**.
2. **Build → Firestore Database → Create database** (production mode).
3. **Build → Storage → Get started** (needs the Blaze plan). Note the bucket name shown at the top, e.g. `webrex-tool.firebasestorage.app` or `webrex-tool.appspot.com`.
4. **Project settings → Service accounts → Generate new private key**. Keep the downloaded JSON private.
5. Lock the database and bucket to the backend only (from your computer, in this repo):

   ```bash
   npx firebase login
   ```

   ```bash
   npx firebase deploy --only firestore:rules,storage --project webrex-tool
   ```

---

## 2. Render (backend)

### New service (easiest: Blueprint)

1. Render Dashboard → **New → Blueprint** → choose this GitHub repo. Render reads `render.yaml` and creates **web-audit** (Docker).
2. When asked for the environment values (or later under the service's **Environment** tab), set:

| Key | Value |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_JSON` | open the downloaded JSON file, copy **everything**, paste |
| `CORS_ORIGINS` | only with a separate Netlify site: `https://<your-site>.netlify.app,https://*--<your-site>.netlify.app` |
| `FIREBASE_STORAGE_BUCKET` | only if your bucket is `*.appspot.com` (default assumed: `webrex-tool.firebasestorage.app`) |
| `PAGESPEED_API_KEY` | optional, for Lighthouse scores |
| `GEMINI_API_KEY` | optional, for the AI summary |

`IP_HASH_SALT` is generated automatically; `FIREBASE_PROJECT_ID` is read from the service account.

### Existing service (created by hand)

Settings → make sure:

- **Runtime: Docker**, **Dockerfile path: `./Dockerfile`**, **Root directory: empty** (repo root)
- **Health check path: `/api/healthz`**
- Environment variables as in the table above (you can delete any old `GOOGLE_APPLICATION_CREDENTIALS`, `PORT` or `FIREBASE_SERVICE_ACCOUNT_BASE64` values; Render sets `PORT` itself)

Then **Manual Deploy → Deploy latest commit**.

### Check it

Open `https://<your-service>.onrender.com/api/health`. You want:

```json
{"ok":true,"checks":{"firestore":true,"storage":true},"problems":[]}
```

If `ok` is false, `problems` says exactly what is wrong (missing key, wrong bucket, Firestore not created…). The same messages appear in Render's **Logs** as `CONFIG PROBLEM: …`.

### Plan size

Chromium needs memory. **Starter (512 MB)** runs one audit at a time (`WORKER_CONCURRENCY=1`). If you see `out of memory` / the instance restarting during audits, move to **Standard (2 GB)**. The **free** plan also works but sleeps after 15 minutes idle. The site wakes it automatically and shows "Waking up the audit server…", which can take about a minute.

---

## 3. Netlify (optional: only if the website should live on Netlify)

1. Netlify → **Add new site → Import from Git** → this repo. Base directory: leave empty (or `apps/web`; both work). Leave build command / publish directory empty in the UI so the repo's `netlify.toml` is used.
2. **Site configuration → Environment variables → Add**: `VITE_API_BASE_URL` = `https://<your-service>.onrender.com`, with **"Same value for all deploy contexts"** so pull-request Deploy Previews get it too.
3. **Deploys → Trigger deploy → Clear cache and deploy site**. (`VITE_` values are baked in at build time, so redeploy after changing it.)

If the variable is missing, the **production** build fails on purpose with a message telling you to set it, so you never publish a site that can't reach the API. Deploy Previews still build but show a "not connected to the audit API" banner.

---

## 4. Verify end to end

1. Open your Netlify URL, paste a store (e.g. `www.giva.co`), click **Analyse Website**.
2. The progress page should advance through the stages; the report opens automatically (about 2–3 minutes).
3. Screenshots show in the report and **Download PDF** works.

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Site says "not connected to the audit API (it received a web page…)" | `VITE_API_BASE_URL` missing/wrong on Netlify → set it, then **Clear cache and deploy**. |
| Site says "couldn't reach the audit service… CORS" | `CORS_ORIGINS` on Render doesn't include the exact Netlify URL (Render logs show `CORS: refused browser origin …`). |
| "The audit service isn't configured yet: …" | Read the rest of the message / `/api/health` → usually `FIREBASE_SERVICE_ACCOUNT_JSON` missing or not the full JSON. |
| `/api/health` shows `storage:false` | Storage not enabled, or bucket name differs → set `FIREBASE_STORAGE_BUCKET` to the name shown in Firebase → Storage. |
| `/api/health` shows `firestore:false` | Firestore database not created yet, or the key belongs to another project. |
| Audit fails at "Launching browser" | Using a non-Docker Render runtime → switch the service to Docker (the image contains Chromium). |
| Instance restarts during an audit | Out of memory → Standard plan, keep `WORKER_CONCURRENCY=1`. |
| Audit stays "Queued" after a Render restart | Audits running during a restart are marked failed; queued ones resume. Start a new audit. |
| "blocked our automated browser" | The store uses bot protection; the tool does not bypass it by design. |
