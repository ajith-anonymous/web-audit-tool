# Website Audit

An internal agency tool that audits e-commerce websites (D2C, jewellery, fashion and other online stores) using a real mobile browser, then produces an evidence-based improvement report.

**Status: Phase 1 complete.** You can submit a URL. The API validates it, including SSRF protection, and creates an audit record in Firestore. The progress page polls the record's real state. No browser worker exists yet (Phase 2), so audits stay `queued`.

## Layout

```
apps/web         React + Vite + TypeScript UI (no secrets, talks only to /api)
apps/api         Express 5 + TypeScript API (Firebase Admin SDK, rate limits, SSRF guard)
packages/shared  URL normalisation, audit types and stage list shared by both
firebase/        Firestore and Storage security rules (deny-all for browsers)
```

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
npm run dev:web
```

Open http://localhost:5173.

## Run against your real Firebase project

1. Create a Firebase project and enable **Cloud Firestore** (Native mode) and **Cloud Storage**.
2. In Project settings, go to Service accounts and generate a new private key. Store the JSON **outside the repo**.
3. In `apps/api/.env`, set `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET` and `GOOGLE_APPLICATION_CREDENTIALS` (absolute path to the JSON). Also set a long random `IP_HASH_SALT`.
4. Deploy the locked-down rules:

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

5. Optional: in the Google Cloud console, add a Firestore **TTL policy** on collection `audits`, field `expiresAt`, so old audits are deleted automatically.
6. Check the connection:

```bash
curl localhost:8787/api/health
```

The response should be `{"ok":true,"checks":{"firestore":true,"storage":true}}`.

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
| GET | `/api/audits/:id/report` | `409` until completed. Report assembly arrives in Phase 6. |
| GET | `/api/health` | Firestore and Storage connectivity. |

There is no list endpoint. Audit IDs are 144-bit random values, so knowing one ID never exposes another audit.

## Security model (no-auth MVP)

- Browsers never touch Firebase. Both rule files deny all client access, and only the API (Admin SDK) reads and writes.
- Screenshots and PDFs will be served through 15-minute V4 signed URLs. The bucket is never public.
- SSRF guard (`apps/api/src/services/urlSafety.ts`): it allows only http/https on ports 80 and 443, and rejects IP literals, credentials in URLs and internal hostnames (`localhost`, `*.internal`, metadata hosts and similar). It resolves DNS and rejects the URL if **any** answer is private, reserved, link-local, CGNAT, multicast or metadata. That includes IPv4-mapped, NAT64 and 6to4 IPv6 forms.
- Phase 2 adds re-validation of every navigation and redirect in the browser worker, plus a network-level egress restriction on the worker host.
- Per-IP rate limits. IPs are stored only as salted hashes.
