# Rota — P0 Cloud Deployment Preparation Verification & Runbook

| Document Metadata | Value |
| :--- | :--- |
| **Date** | Wednesday, December 9, 2026 |
| **Scope** | P0 Cloud Deployment Preparation Batch (Code, Config, Migration Hygiene, Secret Audit, Commit Plan, Exact Deployment Instructions) |
| **Target Architecture** | Render Free Web Service (`frankfurt`) + 3x Neon Free PostgreSQL (`aws-eu-central-1`) + Redis Cloud Essentials 30 MB Free (`AWS eu-central-1`) + Gmail API (`HTTPS :443`) + Flutterwave API v3 Test Mode + EAS Standalone HTTPS `beta` APK |
| **Ongoing Monthly Cost** | **$0.00 / month** (No credit card required) |
| **Guardrails Honored** | Zero cloud resources provisioned; zero Git commits/pushes; zero EAS builds; zero live DB resets or mutations; Chat 1 (`apiConfig.ts`/`googleAuth.ts`) and Chat 2 (`SplashScreen.tsx`/`BUG-051`) fixes 100% preserved |

---

## 1. Completed Changes Inventory

### 1.1 Backend Embedded Worker, Memory Guardrails & Build Fix
- **[packages/server/src/config/env.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/config/env.ts):** Added Zod validation for `PUBLIC_APP_URL`, `API_BASE_URL`, `WORKER_EMBEDDED_MODE`, `ARGON2_MAX_CONCURRENCY` (`1..16`, default `4`), `DATABASE_POOL_SIZE` (`1..20`, default `5`), and `BULLMQ_COMPACT_RETENTION` (default `false`).
- **[packages/server/src/db/client.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/db/client.ts):** Updated `getDirectoryClient()`, `getShard0Client()`, and `getShard1Client()` to enforce `env.DATABASE_POOL_SIZE` while respecting explicit URL query params.
- **[packages/server/src/modules/auth/password.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/auth/password.service.ts):** Exported `configureArgon2MaxConcurrency()` so `ARGON2_MAX_CONCURRENCY=2` (capping Argon2 working RAM at `<= 128 MiB` inside a `512 MB` Render Free container while preserving full OWASP `m=65536, t=3, p=1` strength) applies cleanly after `.env` loading.
- **[packages/server/src/infra/bullmq/bullmq.types.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/infra/bullmq/bullmq.types.ts)** & **[queue.registry.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/infra/bullmq/queue.registry.ts):** Added `COMPACT_JOB_RETENTION` (`removeOnComplete: { age: 1800, count: 50 }`, `removeOnFail: { age: 86400, count: 100 }`) and `resolveQueueJobOptions()` gated on `BULLMQ_COMPACT_RETENTION=true` for 30 MB Redis Cloud Free Tier safety (PRD defaults preserved when unset).
- **[packages/server/src/infra/redis/redis.client.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/infra/redis/redis.client.ts):** Added fail-open `checkRedisEvictionPolicy()` (advisory warning if Redis `maxmemory-policy !== 'noeviction'`) and `closeWorkerRedisClients()` (closes only worker-dedicated connections during embedded shutdown so the API's shared producer client drains cleanly).
- **[packages/server/src/worker.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/worker.ts):** Added `isDirectWorkerEntrypoint()` guard (prevents auto-start when imported by `server.ts`), `singleton` duplicate-worker guard (`activeWorkerRuntime` + `activeWorkerStartPromise`), `manageSharedConnections: false` support for embedded mode, and non-blocking `noeviction` startup check.
- **[packages/server/src/infra/lifecycle.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/infra/lifecycle.ts)** & **[packages/server/src/server.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/server.ts):** Added `LifecycleManager.registerShutdownHook()`, wired `initializeEmbeddedWorker()` when `WORKER_EMBEDDED_MODE=true`, enforced ordered SIGTERM shutdown (`HTTP server -> embedded worker -> BullMQ queues -> Redis -> Prisma DBs`), and applied `configureArgon2MaxConcurrency()`.
- **[packages/server/src/modules/teams/teams.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/teams/teams.service.ts):** Added `process.env.API_BASE_URL` into `buildInviteUrls()` fallback chain (`PUBLIC_APP_URL -> API_PUBLIC_URL -> API_BASE_URL -> req baseUrl -> localhost:3000`).
- **[package.json](file:///c:/Users/USER/Desktop/Titife%20Rota/package.json)** & **[packages/server/package.json](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/package.json):** Fixed a critical production build blocker discovered during `tsc --build` verification — added `prisma:copy-generated` (`fs.cpSync('src/db/generated', 'dist/db/generated', { recursive: true })`) to root and server `build` scripts so compiled `dist/server.js` and `dist/worker.js` resolve generated Prisma clients cleanly on Render Linux.

### 1.2 Quarantined Paystack Migration Archival
- Verified read-only against live PostgreSQL `_prisma_migrations` that neither Paystack migration was ever applied (`rota_directory`: 8 applied, `rota_shard_0`: 6 applied, `rota_shard_1`: 6 applied).
- Archived both folders outside Prisma's migration scan directories into [packages/server/prisma/_archived_paystack_migrations/](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/prisma/_archived_paystack_migrations/README.md):
  - `directory/20261125220000_add_provider_to_transaction_claim`
  - `shard/20261125220000_add_provider_to_payment_attempt_and_subscription`
- Verified `npm run --workspace=@rota/server db:migrate:status` reports **"Database schema is up to date!"** across all 3 live local DBs and `prisma:validate` passes for both schemas.

### 1.3 Render Blueprint & Environment Template
- **[render.yaml](file:///c:/Users/USER/Desktop/Titife%20Rota/render.yaml):** Created Render Blueprint targeting `region: frankfurt`, `plan: free`, `healthCheckPath: /healthz`, `NODE_ENV=production`, `TRUST_PROXY=1`, `WORKER_EMBEDDED_MODE=true`, `ARGON2_MAX_CONCURRENCY=2`, `DATABASE_POOL_SIZE=4`, `BULLMQ_COMPACT_RETENTION=true`, `EMAIL_PROVIDER=gmail_api`, and `sync: false` for all secrets/URLs.
- **[.env.example](file:///c:/Users/USER/Desktop/Titife%20Rota/.env.example):** Aligned documentation with `TRUST_PROXY`, `PUBLIC_APP_URL`, `ARGON2_MAX_CONCURRENCY`, `DATABASE_POOL_SIZE`, `BULLMQ_COMPACT_RETENTION`, and `WORKER_EMBEDDED_MODE=false` for local dev.

### 1.4 Mobile Cold-Start Resilience & Dedicated HTTPS `beta` APK Profile
- **[packages/mobile/src/services/apiClient.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/services/apiClient.ts):**
  - Updated timeouts: `API_REQUEST_TIMEOUT_MS = 15000` (reads), `API_MUTATION_TIMEOUT_MS = 35000` (single-attempt mutations).
  - Added bounded cold-start retries (**strictly `GET`/`HEAD` only**, max `2` retries with `[1500, 3000]` ms backoff on timeout, transient network error, or HTTP `502`/`503`/`504`). **Non-idempotent operations (`POST`, `PATCH`, `PUT`, `DELETE`) are NEVER automatically retried.**
  - Added `subscribeServerWakeupState()` observable state (`"Waking up server... This can take up to a minute on the first request."`) and non-blocking single-flight `warmUpBackendServer()` (`GET /healthz` for `https://` backends).
  - Preserved exact timeout error details inside user-facing timeout messages (`The server is waking up or temporarily slow (...). Please try again in a moment.`).
- **[packages/mobile/src/services/scheduleApi.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/services/scheduleApi.ts)** & **[authApi.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/services/authApi.ts):** Aligned `GET` schedule reads with bounded cold-start retry and mutations (`POST`/`PATCH`/`DELETE`, `requestPasswordReset`) with `API_MUTATION_TIMEOUT_MS` and zero automatic retry.
- **[packages/mobile/App.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/App.tsx):** Triggered non-blocking `warmUpBackendServer()` on startup and mounted a non-intrusive floating `ToastBanner` overlay only while cold-start wake-up is active (Chat 2's `RotaSplash` / `BUG-051` untouched).
- **[packages/mobile/eas.json](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/eas.json):** Added dedicated **`beta`** standalone APK profile (`distribution: "internal"`, `android.buildType: "apk"`, `EXPO_PUBLIC_API_URL: "https://rota-api.onrender.com"`, Google Android + Web Client IDs, and **zero** LAN/cleartext env vars).

### 1.5 Regression Tests Added / Updated
- **[packages/server/src/__tests__/cloud-deployment-prep.test.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/__tests__/cloud-deployment-prep.test.ts)** *(new)*: 10 tests covering env validation, Argon2 concurrency cap (`2`), compact BullMQ retention (`50`/`100`), Redis `noeviction` detection, duplicate-worker entrypoint guards, LifecycleManager shutdown ordering, Render `TRUST_PROXY=1` HTTPS enforcement, and Paystack migration archival.
- **[packages/mobile/src/__tests__/cloudColdStartAndBetaConfig.test.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/__tests__/cloudColdStartAndBetaConfig.test.ts)** *(new)*: 7 tests covering idempotent `GET` retries + wakeup banner state, strict zero-retry on `POST`/`PATCH`/`PUT`/`DELETE`, `warmUpBackendServer`, `beta` profile HTTPS/APK invariants, and R8/size optimisation retention.
- **[packages/server/src/__tests__/infra/redis-cache.test.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/__tests__/infra/redis-cache.test.ts):** Updated stale Lua assertion on line 562 to assert the 7-day rolling `SETEX`/`EXPIRE` TTL added for 30 MB Redis Cloud hygiene.

---

## 2. Official Free-Tier Compatibility Verification (Frankfurt EU, Verified Dec 9, 2026)

| Component | Provider & Region | Verified Free-Tier Quotas | Compatibility & Guardrails |
|---|---|---|---|
| **API + Embedded Worker** | **Render Free Web Service** — `frankfurt` (Germany) | 512 MB RAM, 0.1 vCPU, 750 instance hrs/mo, auto-HTTPS, no credit card, **15 min idle spin-down** (30–60s wake), **no free standalone workers**, outbound SMTP ports 25/465/587 blocked | Co-located worker (`WORKER_EMBEDDED_MODE=true`), `ARGON2_MAX_CONCURRENCY=2` (`<=128 MiB`), `DATABASE_POOL_SIZE=4`, mobile cold-start warm-up + `GET` retries. |
| **PostgreSQL (3 DBs)** | **Neon Free** — `aws-eu-central-1` (Frankfurt) × **3 Projects** (`rota-directory`, `rota-shard-0`, `rota-shard-1`) | 1 GB storage + **100 CU-hours/mo per project** (3 GB & 300 CU-hrs combined), autoscales up to 2 CU, scales to zero after 5 min idle, native `btree_gist` & PL/pgSQL triggers, built-in PgBouncer `-pooler`, no card | Use **direct URLs** for `prisma migrate deploy`; use **`-pooler` URLs** on Render. **Do NOT use external 5-min `/readyz` pingers** (would burn 100 CU-hrs/mo); let Neon suspend when Render sleeps. |
| **Redis + BullMQ** | **Redis Cloud Essentials Free** — `AWS eu-central-1` (Frankfurt) | **30 MB RAM**, **30 concurrent connections**, 100 ops/sec, 5 GB/mo bandwidth, **unlimited commands**, no card | Uses ~6–8 connections (well under 30). `BULLMQ_COMPACT_RETENTION=true` (`50`/`100`) + 7-day cache version TTL prevents 30 MB OOM. **MUST change eviction policy from default `volatile-lru` to `noeviction` in Redis Cloud Console.** |
| **Transactional Email** | **Gmail API** (`BUG-039`, Personal Mode) | **500 emails/day** over **HTTPS :443** (bypasses Render SMTP block), delivers to arbitrary external tester emails | Live OAuth refresh verified today (**HTTP 200**, `gmail.send` scope, `expires_in=3599`). Zero SMTP ports used. |
| **Payments** | **Flutterwave API v3 Test Mode** | Unlimited sandbox checkouts, webhooks, and `/v3/transactions/:id/verify` | Strictly enforced `FLWSECK_TEST-` / `FLWPUBK_TEST-` in `env.ts`; public webhook URL `https://<render-url>/v1/webhooks/flutterwave`. |

---

## 3. Automated Verification Results (Post-Final-Edit)

| Check | Scope | Result | Exact Counts |
|---|---|---|---|
| **TypeScript (`tsc --noEmit`)** | `@rota/shared`, `@rota/server`, `@rota/mobile` | **PASS** | 0 errors across all 3 workspaces |
| **Full Isolated Vitest Suite** | `npx vitest run --reporter=dot` | **PASS** | **92/92 test files passed, 1,646/1,646 tests passed, 0 failed, 0 skipped** |
| **Live DB Integration / Concurrency** | `shift-concurrency.test.ts`, `integration/**` | **NOT RUN** (excluded by config) | Separately gated per project policy |
| **Production Build & Dist Boot** | `tsc --build` + `prisma:copy-generated` + `require(dist/server.js, dist/worker.js)` | **PASS** | `DIST_SERVER_OK: function function`, `DIST_WORKER_OK: function function` |
| **Live DB Migration Status** | `npm run --workspace=@rota/server db:migrate:status` + `prisma:validate` | **PASS** | Directory (8), Shard 0 (6), Shard 1 (6) all up to date; schemas valid |
| **Live Gmail OAuth Refresh** | `POST https://oauth2.googleapis.com/token` (read-only) | **PASS** | HTTP 200, `access_token` issued, `gmail.send` scope active |
| **Secret & Hygiene Audit** | Tracked + 93 untracked files | **PASS** | **0 real secrets** (`.env`, `google-services.json`, `backups/`, `*.dump`, `dump.rdb` all properly gitignored) |

---

## 4. Clean Git Commit Plan (Ready for Your Approval — Not Executed)

All **213** uncommitted working-tree entries (120 modified + 93 untracked) were audited: **zero real secrets, zero DB dumps, zero `.env` or `google-services.json` files** are tracked or staged. Recommended clean commit sequence on `feature/mobile-redesign-v2` before pushing to GitHub:

1. **Commit 1 — Server Integration Hardening (`INT-1` through `INT-6`, Email, Google Profile, Performance, Scheduling):**
   ```powershell
   git add packages/server/prisma packages/server/src packages/server/package.json
   git commit -m "feat(server): complete INT-1..6 hardening, Gmail API, profile confirmation, perf indexes, and cloud embedded worker"
   ```
2. **Commit 2 — Mobile Redesign Hardening, Release Optimisations & Cloud Cold-Start (`BUG-019`..`BUG-051`):**
   ```powershell
   git add packages/mobile vitest.config.ts package.json package-lock.json
   git commit -m "feat(mobile): standalone APK optimisations, BUG-040/043/044/049/050/051 fixes, cold-start resilience, and beta profile"
   ```
3. **Commit 3 — Cloud Deployment Blueprint, Templates & Verification Reports:**
   ```powershell
   git add render.yaml .env.example .gitignore .agents docs
   git commit -m "chore(deploy): add Frankfurt Render blueprint, updated env template, and INT-1..7/cloud audit reports"
   ```
4. **Push to GitHub (only after reviewing `git status` and `git log -n 3 --stat`):**
   ```powershell
   git push origin feature/mobile-redesign-v2
   ```

---

## 5. Exact Step-by-Step Deployment Instructions (Execute After Approval)

### Step A — Provision 3 Neon PostgreSQL Projects (`aws-eu-central-1` Frankfurt)
1. Sign up at `https://neon.tech` (no credit card).
2. Create **3 separate Free projects**, each strictly in **`AWS Europe (Frankfurt) — aws-eu-central-1`**:
   - `rota-directory`
   - `rota-shard-0`
   - `rota-shard-1`
3. For each project, copy **both** connection strings from the Neon Dashboard:
   - **Direct URL** (no `-pooler`) -> used ONLY in Step B for running migrations.
   - **Pooled URL** (`-pooler` hostname) -> append `&pgbouncer=true&connection_limit=4&pool_timeout=15` and save for Step D (Render env vars).

### Step B — Deploy Schema Migrations to All 3 Neon Databases (From Local Terminal)
Run in a temporary PowerShell session (never overwrite your local `.env`):
```powershell
$env:DIRECTORY_DATABASE_URL = "<NEON_DIRECTORY_DIRECT_URL>"
$env:SHARD_0_DATABASE_URL   = "<NEON_SHARD_0_DIRECT_URL>"
$env:SHARD_1_DATABASE_URL   = "<NEON_SHARD_1_DIRECT_URL>"
npm run --workspace=@rota/server db:migrate:deploy:all
npm run --workspace=@rota/server db:migrate:status
```
Expected result: Directory (8), Shard 0 (6), Shard 1 (6) — **"Database schema is up to date!"**

*(Optional clarity step: insert the 3 static catalog rows into `"Plan"` on Shard 0 & Shard 1 via Neon SQL Editor — runtime uses `BILLING_PLANS` in code, so this is only for Prisma Studio completeness.)*

### Step C — Provision Redis Cloud Essentials Free (`AWS eu-central-1` Frankfurt)
1. Sign up at `https://redis.io/try-free` (no credit card).
2. Create a **Fixed 30 MB Free** database on **AWS -> `eu-central-1` (Frankfurt)**.
3. **CRITICAL:** Open database **Configuration -> Data eviction policy**, change from `volatile-lru` to **`noeviction`**, and save.
4. Copy the Redis connection string (`redis://default:<password>@<public-endpoint>:<port>` or `rediss://...` if TLS is enabled).

### Step D — Deploy Backend on Render Free (`frankfurt`)
1. Push the 3 commits from Section 4 to GitHub.
2. Sign up at `https://render.com` (no credit card) and connect GitHub.
3. Click **New -> Blueprint**, select your repo and branch `feature/mobile-redesign-v2` (uses [render.yaml](file:///c:/Users/USER/Desktop/Titife%20Rota/render.yaml)), or create a Web Service manually matching `render.yaml`.
4. Generate fresh production secrets locally (never reuse dev defaults):
   ```powershell
   node -e "const c=require('crypto'); console.log('JWT_SECRET=' + c.randomBytes(48).toString('hex')); console.log('AUTH_OTP_PEPPER=' + c.randomBytes(32).toString('hex')); console.log('FLW_SECRET_HASH=' + c.randomBytes(24).toString('hex'));"
   ```
5. Fill in the `sync: false` environment variables in Render Dashboard:
   - `PUBLIC_APP_URL` & `API_BASE_URL` = exact `https://<your-service>.onrender.com` URL assigned by Render
   - `DIRECTORY_DATABASE_URL`, `SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL` = Neon **pooled** URLs from Step A
   - `REDIS_URL` = Redis Cloud URL from Step C
   - `JWT_SECRET`, `AUTH_OTP_PEPPER`, `FLW_SECRET_HASH` = fresh values from step 4
   - `GOOGLE_WEB_CLIENT_ID` = `1008481444306-6bgbncghh91bvcacmbu61g4onnp2co54.apps.googleusercontent.com`
   - `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER_ADDRESS` = existing verified values from your local `.env`
   - `FLW_PUBLIC_KEY` (`FLWPUBK_TEST-...`), `FLW_SECRET_KEY` (`FLWSECK_TEST-...`) = existing Flutterwave test keys
6. Smoke-test after deploy succeeds:
   - `https://<your-service>.onrender.com/healthz` -> `200 OK`
   - `https://<your-service>.onrender.com/readyz` -> `200 OK` (`directory`, `shard0`, `shard1`, `redis` all `connected`)
   - `https://<your-service>.onrender.com/i/redirect.js` -> `200 OK`, gzipped, canonical `rota://invite/`
   - Check Render logs confirm `[INFO] Embedded background worker started in-process` and zero `[REDIS_POLICY_WARN]`.

### Step E — Configure Flutterwave Webhook & Verify Android SHA-1 / FCM v1
1. **Flutterwave Test Dashboard -> Settings -> Webhooks:**
   - URL: `https://<your-service>.onrender.com/v1/webhooks/flutterwave`
   - Secret Hash: exact `FLW_SECRET_HASH` configured on Render.
2. **Verify EAS Android Release Keystore SHA-1 & FCM v1:**
   - Run `cd packages/mobile && npx eas credentials -p android` (for `beta` / production keystore).
   - Confirm the keystore **SHA-1** is registered on Google Cloud Console -> Android OAuth 2.0 Client (`1008481444306-jkuscg61...`) AND Firebase Console -> `com.rota.app`.
   - Confirm Firebase FCM v1 Service Account JSON is uploaded under EAS Push Credentials.

### Step F — Build Standalone Cloud Beta APK #1
1. If Render assigned a URL different from `https://rota-api.onrender.com`, update `packages/mobile/eas.json` -> `build.beta.env.EXPO_PUBLIC_API_URL` to match your exact Render HTTPS URL.
2. Trigger the single consolidated Cloud Beta APK build:
   ```powershell
   cd packages/mobile
   npx eas build --platform android --profile beta
   ```
3. Verify download size (`<= 55 MB`, expected `~21.5 MB`), install on Phone 1 and Phone 2 over external Wi-Fi/mobile data, and run the complete physical E2E matrix (`INT-7` + `INT-8`).
