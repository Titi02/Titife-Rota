# Rota — Performance and Latency Audit Report

**Audit Date:** 2026-12-06  
**Scope:** Optimized Rota standalone Android `preview` APK (`644d2625-ca4a-4eed-8833-550cd57ff86b`, `21.10 MB`) and live Express/TypeScript/PostgreSQL/Redis backend on port `3000`  
**Audit Mode:** Strictly measurement-first, read-only (zero application code edits, zero DB/session/invite mutations, zero new EAS builds)  
- **Status:** **OPTIMISATIONS IMPLEMENTED, CLEAN LATENCY RECHECK PASSED & CONSOLIDATED PREVIEW APK BUILT (`fb8eac66-95c5-4c36-b948-6119913f97ca`, `21.17 MB`) — Pending physical Android verification**

---

## 1. Executive Summary & Target Scorecard

| Performance Target | Target | Measured / Observed Result | Assessment | Notes |
| :--- | :---: | :--- | :---: | :--- |
| **Typical local API response (reads / non-Argon2)** | P95 `<= 500 ms` | **P95 `1.95 ms` – `52.41 ms`** (HTTP live); **P95 `2.41 ms` – `8.89 ms`** (DB queries) | **PASS** | Local Express + PostgreSQL + Redis read paths are well within budget (`10x–40x` headroom). |
| **Auth Sign-In (`POST /v1/auth/login`, Argon2id)** | P95 `<= 500 ms` | **P95 `504.72 ms`** (min `332.26 ms`, avg `401.07 ms`, P50 `358.75 ms`, max `504.72 ms`) | **FAIL (Marginal)** | Argon2id (`m=65536, t=3, p=1`) alone consumes `291.78–390.40 ms` CPU + `64 MB` RAM per call. |
| **Auth Registration (`POST /v1/auth/register`)** | P95 `<= 500 ms` | **~`330–390 ms` local Argon2id + inline external Gmail API call** (`EMAIL_SEND_TIMEOUT_MS = 10,000 ms`) | **AT RISK / FAIL (External I/O)** | Registration awaits `emailDispatcher.sendVerificationEmail()` inline on the HTTP request thread (external network latency). |
| **Invitation Preview (`GET /v1/invites/:token/preview`)** | `<= 2,000 ms` | **Backend P95 `14.30 ms`** (P50 `12.87 ms`, max `14.47 ms`); DB lookup P95 `3.09 ms` | **PASS (Backend) / Pending Physical E2E** | Backend is `< 15 ms`; client performs a sequential Keystore write before the HTTP call. End-to-end tap-to-render requires physical Android timing. |
| **Cold Startup (Mobile APK)** | `<= 3,000 ms` | **Static floor `>= 2,620 ms`** (`RotaSplash` `minDurationMs = 2200` + `420 ms` fade) **+ native boot/font load (~`500–900 ms`)** + blocking `/v1/me` on cold auth restore | **AT RISK / LIKELY FAIL** | Hardcoded `2,200 ms` splash floor almost guarantees `> 3.0 s` cold startup even when app & session are ready in `< 600 ms`. Requires physical Android timing to confirm exact ms. |
| **Warm Startup (Mobile APK)** | `<= 1,000 ms` | **Code audit:** No splash replay on resume, but **4 tabs fire simultaneous foreground refetches** (`useAppForegroundEffect`) | **PENDING PHYSICAL TEST** | Resume UI is instant, but network burst hits `connection_limit=5` pool simultaneously. |
| **Screen Navigation Latency** | `<= 300 ms` | **Code audit:** Native stack transitions; however monolithic `AuthContext` re-renders all `useAuth()` consumers on every navigation/tab change and only `1` `React.memo` exists across the app | **PENDING PHYSICAL TEST** | Native transitions should be fast (`< 150 ms`) on small data sets, with jank risk under larger rosters/schedules due to unmemoized rows & `17` inline `Intl.DateTimeFormat` allocations. |
| **Dashboard Loading (Schedule + Team)** | `<= 2,000 ms` | **Backend DB components P95 `< 15 ms`**; **Mobile:** duplicate `teamDetails` `useQuery` (`30s` vs `60s` `staleTime`) | **PASS (Backend) / Pending Physical E2E** | Backend serves calendar + team details in `< 20 ms` locally; physical render timing required on Android. |

> [!WARNING]
> **Three highest-impact findings discovered by live measurement and code inspection:**
> 1. **`RotaSplash` enforces a `2,620 ms` artificial cold-start delay** (`minDurationMs = 2200` + `420 ms` exit fade) on top of native Android/Hermes startup and blocking `/v1/me` session hydration — putting the `<= 3.0 s` cold-start target at high risk even on fast hardware.
> 2. **`POST /v1/auth/login` P95 measured at `504.72 ms`** (marginally over the `500 ms` local P95 target) due to Argon2id `m=65536, t=3, p=1` (`~300–390 ms` CPU + `64 MB` RAM per call), and **`POST /v1/auth/register` awaits Gmail API inline** inside the HTTP request.
> 3. **Background worker polling & unbounded Redis keys:** `WebhookWorker` polls `WebhookEvent` every `3,000 ms` (`14,353` index scans recorded on an empty table), `NotificationLog` recorded `241` sequential scans per shard, and Redis contains **`264` permanent version keys (`173` `calver:*` + `91` `rosterver:*`) with zero TTL**.

---

## 2. Backend Latency Measurements

All measurements below were captured directly against the live local stack on `2026-12-06` (`PostgreSQL :5432`, `Redis 8.10.3 :6379`, `Express/tsx :3000`, Laptop LAN IP `192.168.100.19`) with **2 warm-up iterations** (1 warm-up on rate-limited endpoints) and **zero mutations** to existing database records, active sessions, or pending invitations.

### 2.1 Live HTTP Endpoint Latency (`http://localhost:3000` & LAN `http://192.168.100.19:3000`)

| Operation / Endpoint | Path & Scope | N | HTTP | Payload | Min (ms) | Avg (ms) | P50 (ms) | P95 (ms) | Max (ms) | Target (`P95 <= 500ms`) |
| :--- | :--- | :---: | :---: | :---: | ---: | ---: | ---: | ---: | ---: | :---: |
| **Health (Loopback)** | `GET /healthz` | 40 | `200` | `54 B` | 1.54 | 12.68 | 2.19 | 52.41 | 168.87 | **PASS** |
| **Health (LAN IP)** | `GET http://192.168.100.19:3000/healthz` | 20 | `200` | `54 B` | 1.30 | 2.61 | 1.73 | 7.72 | 14.18 | **PASS** |
| **Readiness (Loopback)** | `GET /readyz` (3 PG DBs + Redis) | 25 | `200` | `118 B` | 13.30 | 21.20 | 15.80 | 51.98 | 60.23 | **PASS** |
| **Readiness (LAN IP)** | `GET http://192.168.100.19:3000/readyz` | 15 | `200` | `118 B` | 13.74 | 15.08 | 14.77 | 16.51 | 16.51 | **PASS** |
| **Invite Redirect Script** | `GET /i/redirect.js` | 30 | `200` | `3,240 B` | 1.41 | 1.69 | 1.72 | 1.95 | 1.98 | **PASS** |
| **Invitation Validation / Preview** | `GET /v1/invites/:token/preview` (cross-shard hash lookup, synthetic non-existent token) | 20 | `410` | `110 B` | 11.32 | 13.05 | 12.87 | 14.30 | 14.47 | **PASS** |
| **Auth Middleware Fast-Reject** | `GET /v1/me` (missing bearer; Express + Helmet + CORS overhead) | 20 | `401` | `96 B` | 1.31 | 1.61 | 1.57 | 1.99 | 2.18 | **PASS** |
| **Plans Endpoint (Unauth Guard)** | `GET /v1/plans` (auth required on route) | 30 | `401` | `96 B` | 1.43 | 14.90 | 1.90 | 30.03 | 322.93 | **PASS** |
| **Sign-In (Argon2id Timing Path)** | `POST /v1/auth/login` (synthetic unknown email -> real IP+account Redis limiters + Directory lookup + `dummyVerifyPassword` Argon2id) | 6 | `401` | `69 B` | **332.26** | **401.07** | **358.75** | **504.72** | **504.72** | **FAIL (> 500ms)** |
| **Token Refresh (Lookup Path)** | `POST /v1/auth/refresh` (synthetic invalid token -> Redis limiter + SHA-256 + Directory `RefreshToken` lookup) | 15 | `401` | `61 B` | 6.97 | 8.93 | 9.04 | 12.05 | 12.05 | **PASS** |

*Note on HTTP Compression:* Every response returned `Content-Encoding: none` (`express` has no `compression` middleware configured in [app.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/app.ts)).

### 2.2 Live PostgreSQL Query Latency (`rota_directory`, `rota_shard_0`, `rota_shard_1`)

All queries were timed directly via Prisma against the live local PostgreSQL databases (`N = 30` iterations after 2 warm-ups, strictly read-only `SELECT`s):

| Operation / Query | Database | What It Measures | Min (ms) | Avg (ms) | P50 (ms) | P95 (ms) | Max (ms) |
| :--- | :---: | :--- | ---: | ---: | ---: | ---: | ---: |
| `SELECT 1` (Connectivity) | Directory | Baseline DB round-trip | 0.58 | 0.92 | 0.72 | 2.16 | 2.28 |
| `SELECT 1` (Connectivity) | Shard 0 | Baseline DB round-trip | 0.59 | 0.88 | 0.74 | 2.04 | 2.07 |
| `SELECT 1` (Connectivity) | Shard 1 | Baseline DB round-trip | 0.54 | 0.69 | 0.63 | 1.00 | 2.21 |
| **Auth Middleware User Lookup (Current `SELECT *`)** | Directory | `user.findUnique` (full row incl. `passwordHash`) on every auth request | 1.26 | 1.71 | 1.55 | 3.02 | 3.46 |
| **Auth Middleware User Lookup (Projected `select`)** | Directory | `user.findUnique` selecting only the 5 required auth columns | 1.19 | 1.49 | 1.37 | 2.41 | 2.58 |
| **Dashboard / Profile Team Resolution (`GET /v1/me` / `/v1/teams`)** | Dir + Sh0 + Sh1 | `userTeam.findMany` + `Promise.all(membership, team, subscription)` + sequential Sh0 & Sh1 reconcile scan | 5.35 | 6.88 | 6.38 | 8.28 | 13.53 |
| **Team & Entitlement Details (`GET /v1/teams/:id`)** | Shard 0 | 4-query `Promise.all`: `team`, `subscription`, `membership.findMany`, `invite.findMany` (`Rota QA Team`) | 2.25 | 4.28 | 3.37 | 8.89 | 9.35 |
| **Subscription & Credit Balance (`GET /v1/teams/:id/subscription`)** | Shard 0 | Sequential `subscription.findUnique` + `Promise.all(membership, invite, ledgerEntry.findMany)` | 3.02 | 4.20 | 3.65 | 5.93 | 10.15 |
| **Invitation Token Validation (`findUnique` by `tokenHash`)** | Shard 0 | Unique index lookup `Invite_tokenHash_key` | 1.31 | 1.83 | 1.67 | 3.09 | 3.55 |
| **Team Member Retrieval (40-member roster)** | Shard 1 | `membership.findMany({ where: { teamId } })` (`40` rows, `9,156 B` JSON) | 1.98 | 2.55 | 2.33 | 3.78 | 4.25 |
| **Shift Calendar Retrieval (`GET /v1/teams/:id/shifts`)** | Shard 1 | `shift.findMany` (21-day window) + `Promise.all(membership, swapRequest)` | 2.68 | 3.33 | 3.06 | 4.27 | 4.81 |
| **Shift Swap Retrieval (`GET /v1/teams/:id/swaps`)** | Shard 1 | `swapRequest.findMany` (`take: 50`, `orderBy: createdAt desc`) | 1.30 | 1.78 | 1.63 | 2.71 | 3.74 |
| **Activity Feed Page 1 (`GET /v1/teams/:id/activity`)** | Shard 1 | Cursor-paginated `activityRecord.findMany` (`take: 21`) | 2.35 | 2.95 | 2.75 | 4.71 | 4.75 |

### 2.3 Live Redis Operations (`localhost:6379`, Redis `8.10.3`)

Measured via `ioredis` (`N = 50` iterations after 2 warm-ups; ephemeral `perf_audit:*` keys deleted immediately after run):

| Redis Operation | N | Min (ms) | Avg (ms) | P50 (ms) | P95 (ms) | Max (ms) |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: |
| `PING` | 50 | 0.44 | 0.63 | 0.56 | 0.99 | 1.93 |
| `SETEX` (`~700 B` JSON payload, TTL 30s) | 50 | 0.45 | 0.61 | 0.55 | 1.28 | 1.44 |
| `GET` (Cache HIT) | 50 | 0.42 | 0.56 | 0.48 | 1.04 | 2.33 |
| `GET` (Cache MISS) | 50 | 0.34 | 0.71 | 0.44 | 0.89 | 12.53 |
| `EVAL` (`SET_WITH_VERSION_CHECK_LUA`) | 50 | 0.49 | 0.97 | 0.59 | 1.13 | 17.87 |

**Live Redis Runtime State (`INFO` & Keyspace Inspection):**
- **Connected clients:** `6` | **Used memory:** `1.36 MB` (peak `1.38 MB`)
- **Total commands processed:** `53,602` | **Keyspace hits / misses:** `6,898` / `14,439` (`32.3%` hit ratio)
- **Live keys (`db0`):** `277` total, **only `7` have an expiration (`expires=7`)** — **`264` permanent keys have NO TTL** (`173` `calver:*` + `91` `rosterver:*` + `13` `rota:*` BullMQ keys).

### 2.4 Component Microbenchmarks & Local vs. External Latency Separation

| Operation | N | Min (ms) | Avg (ms) | P50 (ms) | P95 (ms) | Max (ms) | Category |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `argon2.hash` (`m=65536, t=3, p=1`) | 6 | 291.56 | 327.49 | 298.14 | 390.40 | 390.40 | Local CPU (Registration / Password Reset) |
| `argon2.verify` (`m=65536, t=3, p=1`) | 6 | 291.78 | 299.96 | 293.07 | 312.63 | 312.63 | Local CPU (Sign-In / Timing Defense) |
| `resolveAndLoadEnv()` (`fs.existsSync` + `process.loadEnvFile`) | 40 | 0.33 | 0.43 | 0.39 | 0.52 | 1.06 | Local Sync Disk I/O (called per DB lookup) |

**Component-Estimated End-to-End Local Latency for Non-Mutated Authenticated/Write Paths** *(strictly derived from the measured HTTP overhead + middleware + DB + Argon2id components above; live write mutations were intentionally skipped to preserve DB records, sessions, and pending invites):*

| Flow | Local Compute + DB Components | External Service Dependency | Expected Local P50 / P95 |
| :--- | :--- | :--- | :--- |
| **Registration (`POST /v1/auth/register`)** | Express (~2ms) + Rate limit (~2ms) + Argon2id hash (**~300–390ms**) + `User.create` + `EmailVerificationToken.create` + `RefreshToken.create` (~8–15ms) | **BLOCKING INLINE `Gmail API` OAuth2 + send** (`EMAIL_SEND_TIMEOUT_MS = 10,000 ms`; typically `600–2,500 ms` WAN) | Local-only: ~`320–420 ms`; **With Gmail API: `950–2,900+ ms`** |
| **Sign-In Success (`POST /v1/auth/login`)** | Measured miss path P50 `358.75 ms` / P95 `504.72 ms` + `userTeam.findMany` + `refreshToken.create` + shard `subscription.findUnique` (~6–10ms) | None | **P50 ~`365 ms` / P95 ~`515 ms`** |
| **Token Refresh Success (`POST /v1/auth/refresh`)** | Measured miss path P50 `9.04 ms` / P95 `12.05 ms` + interactive `$transaction` (row update + new token create, ~4–8ms) | None | **P50 ~`14 ms` / P95 ~`22 ms`** |
| **Dashboard Load (`GET /v1/teams/:id` + `GET /v1/teams/:id/shifts`)** | 2 parallel requests: Express + `auth.middleware` (`1.6–3ms`) + `requireTeamMember` (`1.5–2.5ms`) + shard queries (`3.1–8.9ms`) | None | **P50 ~`10–15 ms` / P95 ~`25–40 ms`** (or `< 8 ms` on Redis calendar HIT) |
| **Shift Creation (`POST /v1/teams/:id/shifts`)** | Auth + Membership + Subscription check (~6ms) + `$transaction` (`maxWait: 10s, timeout: 15s`: overlap exclusion + shift insert + activity insert + outbox insert, ~8–15ms) + Redis `calver` bump (`~1ms`) | Push delivery is **asynchronous via BullMQ** (does not block HTTP) | **P50 ~`18–25 ms` / P95 ~`35–60 ms`** |
| **Shift Swap Request (`POST /v1/teams/:id/swaps`)** | Auth + Membership + Subscription check (~6ms) + `$transaction` (`maxWait: 10s, timeout: 15s`: shift lock/check + approver count + swap insert + activity + outbox, ~10–18ms) | Push delivery is **asynchronous via BullMQ** | **P50 ~`20–30 ms` / P95 ~`40–70 ms`** |
| **Subscription & Entitlement (`GET /v1/teams/:id/subscription`)** | Auth + Membership (~4ms) + `getSubscription` (`3.65–5.93ms`) | None (read-only); **Checkout/Verify** calls **Flutterwave API v3** externally (`500–2,500+ ms`) | **P50 ~`9–12 ms` / P95 ~`18–25 ms`** |

---

## 3. Backend Bottlenecks & Root Causes

### B1 — Synchronous `loadEnv()` Disk I/O + 35-Field Zod Validation on Every DB Lookup (High Impact on Concurrency & Tail Latency)
- **Root Cause:** In [env.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/config/env.ts#L163-L183), `loadEnv()` calls `resolveAndLoadEnv()` (`fs.existsSync` + `process.loadEnvFile` synchronous disk I/O = `0.39–1.06 ms` per call) **and** runs `envSchema.safeParse()` on every single invocation when `NODE_ENV !== 'test'`.
- In [client.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/db/client.ts#L44-L84), `getDirectoryClient()`, `getShard0Client()`, and `getShard1Client()` call `loadEnv()` **before** checking `if (!directoryClient)`!
- **Impact:** Every authenticated team request invokes synchronous disk I/O + Zod parsing at least **2 times** (`auth.middleware` + `team.middleware`), and `/readyz` invokes it **5 times** per probe (`ready.ts` + 3 DB getters + `resolveRedisUrl`). Blocking Node's single-threaded event loop on synchronous file I/O compounds tail latency spikes under load (contributes to observed `52–168 ms` P95/max jitter on `/healthz` and `/readyz`).

### B2 — Argon2id Cost (`m=65536, t=3, p=1`) Exceeds Local `500 ms` P95 and Threatens Free-Tier Cloud RAM (High Impact)
- **Root Cause:** [password.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/auth/password.service.ts#L14-L21) configures `memoryCost: 65536` (`64 MiB`), `timeCost: 3`, `parallelism: 1`.
- **Measured Impact:** Single-request `POST /v1/auth/login` P95 is **`504.72 ms`** (avg `401.07 ms`), with `argon2.verify` taking `291.78–312.63 ms` and `argon2.hash` taking `291.56–390.40 ms` on a multi-core dev laptop.
- **Cloud Risk:** On a 0.5-vCPU / `512 MB` RAM free-tier container, `64 MiB` × `t=3` will stretch sign-in/registration to **`700–1,400 ms`** and just **5–6 concurrent logins** (`384 MB` Argon2 working memory + Node/Prisma heap) can trigger an OOM kill.

### B3 — Inline External Gmail API Calls Blocking Registration, OTP Resend, Password Reset, and Invites (High Impact)
- **Root Cause:** [auth.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/auth/auth.service.ts#L303-L318) awaits `this.emailDispatcher.sendVerificationEmail(...)` directly inside the HTTP handler (`EMAIL_SEND_TIMEOUT_MS = 10,000 ms`) instead of enqueuing a BullMQ email job. The same inline pattern exists in OTP resend, password reset request, and email invitation creation (`teams.service.ts`).
- **Impact:** Adds `600–2,500+ ms` (up to `10,000 ms` on network hiccup) of external WAN latency directly onto user-facing HTTP responses.

### B4 — `WebhookWorker` 3-Second Polling Storm & Unindexed Outbox/Payment Sweeper Scans (High Impact for Cloud PG)
- **Root Cause:** [webhook.worker.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/billing/webhook.worker.ts#L119) polls `WebhookEvent` every `3,000 ms` continuously (~`28,800` queries/day when idle). Live `pg_stat_user_tables` recorded **`14,353` index scans** on an empty `WebhookEvent` table, **`241` sequential scans** on `NotificationLog` per shard (from 60s `NotificationOutboxRecoveryService`), **`106` sequential scans** on Shard 1 `PaymentAttempt`, and **`1,577` combined scans** on `Subscription`.
- **Impact:** Prevents serverless PostgreSQL (Neon/Supabase) from auto-suspending, consumes free-tier compute hours, and holds idle worker DB connections permanently open.

### B5 — Uncached Per-Request `SELECT * FROM "User"` in `auth.middleware.ts` (Medium-High Impact)
- **Root Cause:** [auth.middleware.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/middleware/auth.middleware.ts#L73-L75) runs `prisma.user.findUnique({ where: { id: payload.sub } })` without a `select` projection (fetching `passwordHash` and timestamps unnecessarily) and with zero caching on every authenticated request.
- **Measured Impact:** Adds `1.55–3.46 ms` and consumes a slot from `directoryClient`'s `connection_limit=5` pool on **every single API call** (projection alone trimmed P95 from `3.02 ms` -> `2.41 ms`).

### B6 — Unconditional Cross-Shard Fan-Out in `TeamsService.getUserTeams()` (Medium Impact)
- **Root Cause:** [teams.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/teams/teams.service.ts#L469-L497) sequentially scans **every shard** (`for (const shard of this.getAllShardsFn()) await shard.membership.findMany({ where: { userId } })`) on **every** `GET /v1/me` and `GET /v1/teams` call, even when `UserTeam` already resolved all memberships.
- **Measured Impact:** Pushes `getUserTeams` DB time to `P50 6.38 ms / P95 8.28 ms / Max 13.53 ms` locally and adds unnecessary sequential cross-shard round-trips over cloud WAN links.

### B7 — Missing Composite/Partial PostgreSQL Indexes & Full-Row Over-Fetching (Medium Impact at Scale)
Evidence from live `EXPLAIN (ANALYZE, BUFFERS)` and [schema.prisma](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/prisma/shard/schema.prisma):
1. **`Shift` calendar query:** Uses `Index Scan` on `Shift_teamId_startsAt_idx` (`0.098 ms` on empty shard), but lacks a **partial index** `(teamId, startsAt, endsAt) WHERE "deletedAt" IS NULL` — as historical shifts grow, filtering `deletedAt IS NULL` and `endsAt > $from` degrades linearly.
2. **`SwapRequest` active queries:**
   - `EXPLAIN` shows an in-memory **`Sort` (`createdAt DESC`)** on top of `SwapRequest_teamId_status_idx` (`0.928 ms` planning + sort) because the index lacks `createdAt DESC`.
   - `fetchActiveSwapStatusMap()` in [shift.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/shifts/shift.service.ts#L90-L97) queries `(teamId, shiftId IN (...), status IN (...))` with **no `(teamId, shiftId, status)` index**.
3. **`PaymentAttempt` pending check:** `checkActivePendingPayment()` queries `(teamId, status)` ordered by `createdAt DESC`, but no `(teamId, status, createdAt DESC)` index exists (observed `106` sequential scans on Shard 1).
4. **`Invite` seat reservation count:** `getTeamDetails()` queries `(teamId, status, expiresAt > now)`, but the index is only `(teamId, status)`.
5. **Over-fetching rows instead of `COUNT` / `SUM`:**
   - `getTeamDetails()` fetches full `Membership` and `Invite` rows via `findMany` instead of `groupBy`/`count`.
   - [ledger.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/billing/ledger.service.ts#L354-L369) `calculateCreditBalance()` fetches all `LedgerEntry` rows for the team and sums them in JS instead of using PostgreSQL `SUM("creditDeltaCents")` (`aggregate`).
   - `getSubscription()` awaits `subscription.findUnique` **before** `Promise.all([memberships, invites, creditBalance])`, adding an unnecessary sequential DB round-trip.

### B8 — Permanent Unexpiring Redis Version Keys (`264` Leaked Keys) & Zero HTTP Compression (Medium Impact)
- **Redis Key Leak:** [cache.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/infra/redis/cache.service.ts#L96) (`SET_WITH_VERSION_CHECK_LUA`) and `BUMP_VERSION_LUA` set `calver:{teamId}` and `rosterver:{teamId}` **with no TTL**. Live Redis currently holds `277` keys (`173` `calver:*` + `91` `rosterver:*`), of which **only `7` expire**.
- **No Response Compression:** `app.ts` does not mount gzip/brotli compression; a 40-member roster (`9,156 B`) or 2-week calendar (`~15–40 KB`) is transferred as uncompressed JSON (`Content-Encoding: none`).

### B9 — Database Connection Pool Budget Across Server + Worker (Low Locally, High in Cloud)
- [client.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/db/client.ts#L17) enforces `connection_limit=5, pool_timeout=10` per DB per process. Live `pg_stat_activity` showed `4` connections on Directory, `7` on Shard 0, and `4` on Shard 1 (`15` total across server + worker).
- Max possible across 2 processes (`server` + `worker`) = `2 × 3 DBs × 5 = 30` connections. Transaction timeouts in `shift.service.ts`, `swaps.service.ts`, and `teams.service.ts` are generously set to `{ maxWait: 10000, timeout: 15000 }`; under lock contention, a 10–15s transaction holds 1 of only 5 shard connections.

---

## 4. Mobile Application Performance Audit (`21.10 MB` Preview APK)

### 4.1 Static & Runtime Characteristics (Verified from Built APK `644d2625` & Source Code)

| Area | Audited Implementation & Measurements | Bottleneck / Finding | Physical Test Required? |
| :--- | :--- | :--- | :---: |
| **APK & Bundle Footprint** | Download `21.10 MB`; uncompressed `48.93 MB`; release Hermes `.hbc` **`2.84 MB`** (`1,446` export modules); `7` `.ttf` fonts (`1.62 MB` raw / `771 KB` compressed); `welcome-hero.jpg` `106.6 KB`; `0` dev-launcher entries; `arm64-v8a` + `armeabi-v7a` only. | **Already well optimized** (`-90.42%` vs dev APK). | Verify installed app size in Android Settings. |
| **Cold Startup & Splash Duration** | [App.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/App.tsx#L20-L50) holds native splash until `useRotaFonts()` finishes (`7` `.ttf` files), then mounts `<AppNavigator />` **behind** `<RotaSplash>` ([SplashScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/components/ui/SplashScreen.tsx#L68-L140)). `RotaSplash` enforces **`minDurationMs = 2200`** + **`420 ms` exit fade = `2,620 ms`** minimum duration (runs 5 concurrent `Animated.loop` animations + SVG clock). | **CRITICAL BOTTLENECK:** `2,620 ms` hardcoded splash floor leaves `< 380 ms` for Android process init + Hermes boot + font loading to hit the `<= 3,000 ms` target. | **YES** (cold launch stopwatch / Logcat `Displayed`). |
| **Auth Session Restoration** | [sessionStorage.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/services/sessionStorage.ts#L264-L273) reads `5` keys in parallel from Android Keystore (`expo-secure-store`). Then [AuthContext.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/context/AuthContext.tsx#L740-L802) keeps `isSessionRestoring = true` while **blocking** on `await fetchCurrentUserMe()` (`8,000 ms` timeout) -> optional `await refreshSessionSingleFlight()` (another `8,000 ms` timeout) -> `await saveSessionMetadata()` (3 Keystore writes). | **HIGH BOTTLENECK on slow/offline networks:** Can stall startup up to `8–16 s` before showing cached offline UI; non-secret display metadata (`userProfile`, `teamsSummary`, `activeTeamId`) also incurs Android Keystore AES overhead on every restore. | **YES** (signed-in cold start on Wi-Fi vs airplane mode). |
| **Font & Asset Loading** | `7` fonts loaded via `expo-font` (`useRotaFonts`), `1.62 MB` total (down from `32` fonts / `7.38 MB`). `welcome-hero.jpg` is `106.6 KB` (`750×1440`). | **Low risk** after recent optimization; fonts load once on cold start. | **YES** (first-paint visual check). |
| **Screen Navigation Latency** | React Navigation v7 native stack (`@react-navigation/native-stack` + `react-native-screens`); `<NavigationContainer key={authTier}>` isolates major auth tiers (`BUG-049`). | **Unnecessary full-tree re-renders:** Monolithic [AuthContext.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/context/AuthContext.tsx#L133-L188) (`1,255` lines) bundles navigation state (`currentScreen`, `activeTab`, `routeTokens`, `selectedShift/Swap/Member`) with auth state (`user`, `activeTeam`). Every navigation updates context value and re-renders **all mounted tabs and `useAuth()` hooks**. | **YES** (tab switch & push/pop transition timing). |
| **Dashboard Loading (`ScheduleScreen`)** | Loads `calendarQuery` (`GET /v1/teams/:id/shifts`) and `teamDetails` (`GET /v1/teams/:id`) in parallel via TanStack Query (`staleTime: 60s` global default) + `FlashList` virtualization. | **Duplicate `teamDetails` query observer:** [ScheduleScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/screens/ScheduleScreen.tsx#L126-L136) defines its own `useQuery(teamDetails, { staleTime: 30_000 })` alongside `useTeamWriteAccess()`, halving staleness to `30s` and triggering twice as many background entitlement refetches. Same duplicate observer pattern in `TeamRosterScreen`, `CreateEditShiftScreen`, `InviteStaffScreen`, `MemberDetailScreen`. | **YES** (time to interactive shifts on Schedule). |
| **Invitation Deep-Link Processing** | [AppNavigator.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/navigation/AppNavigator.tsx) uses `useLinkingURL` / `getLinkingURL` / `createDeepLinkDeliveryGuard` (1500ms dedup). [InviteLandingScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/screens/InviteLandingScreen.tsx#L102-L104) runs `await setPendingInviteContext(token)` **then** `await previewInvite(token)`. | **Sequential Keystore write before network fetch:** Adds ~`30–80 ms` unnecessary delay before `GET /v1/invites/:token/preview` starts; on cold start via deep link, `RotaSplash`'s `2,620 ms` floor ALSO delays preview visibility! | **YES** (cold-start & warm-start Gmail tap-to-preview timing). |
| **Background Refresh & Warm Startup** | [useNetworkStatus.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/hooks/useNetworkStatus.ts#L49-L86) is called at **`15` independent sites**, each attaching its own `NetInfo.addEventListener()` + `NetInfo.fetch()` native call. `useAppForegroundEffect` is registered separately on **4 mounted tabs** (`Schedule`, `TeamRoster`, `Swaps`, `Activity`) with distinct scopes. | **Warm-resume request storm & native listener duplication:** Returning from background triggers `6–8` concurrent API calls across all mounted tabs simultaneously (even unfocused tabs!), plus `8–10` duplicate NetInfo bridge subscriptions. | **YES** (warm resume stopwatch + server log request burst check). |
| **Component Re-Renders & UI Responsiveness** | Code scan across all of `packages/mobile/src/`: **`React.memo` count = `1`**; **`new Intl.DateTimeFormat(...)` inline calls = `17`** (e.g., [TeamRosterScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/screens/TeamRosterScreen.tsx#L91-L102) allocates a fresh `Intl.DateTimeFormat` per row render). | **Frame-drop risk on larger teams/schedules:** Unmemoized `ShiftCard`, `ListRow`, `ActivityItemCard`, and per-row `Intl.DateTimeFormat` allocations create JS thread GC pressure during fast `FlashList` scrolling on mid-range Android devices. | **YES** (Android GPU Rendering Profile / FPS scroll check). |
| **Memory Consumption** | Release Hermes `.hbc` is `2.84 MB` (down from `5.77 MB`), `welcome-hero.jpg` decoded bitmap reduced from `1024×1966` (`~8 MB` RGBA) -> `750×1440` (`~4.3 MB` RGBA, `-46%` RAM). TanStack Query `gcTime = 15m`. | Lower baseline memory than dev APK, but actual PSS/heap must be measured on Android. | **YES** (`Android Settings → Developer Options → Memory` or `adb shell dumpsys meminfo com.rota.app`). |

---

## 5. Ranked Optimization Recommendations (Do Not Implement Yet)

Ranked strictly by **measured/architectural impact vs. implementation effort**, preserving all security controls (`NFR-010`, `NFR-011`, `AR-12`, fail-closed auth & subscription gates, Argon2id):

### Rank 1 (P0 — Highest Impact): Reduce `RotaSplash` `minDurationMs` & Unblock Cold-Start Session Restore
- **Files:** [SplashScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/components/ui/SplashScreen.tsx#L68), [App.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/App.tsx#L30-L50), [AuthContext.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/context/AuthContext.tsx#L735-L802)
- **Recommendation:**
  1. Lower `RotaSplash` `minDurationMs` from `2200` ms to `300–500` ms (or `0 ms` when launched via an external deep link!) and exit fade from `420 ms` to `200 ms`.
  2. When a valid cached session exists in `SecureStore` (`accessToken` + `user` + `activeTeam`), allow cold start to hydrate UI optimistically while `GET /v1/me` validates in the background (keeping `useTeamWriteAccess` strictly fail-closed until fresh server entitlement confirms — preserving `BUG-036` security!).
- **Expected Gain:** **`-1,800 ms` to `-2,200 ms` on every cold start** (brings cold start comfortably under `<= 1.5–2.0 s`, passing the `3.0 s` target, and makes cold-start invite deep-link preview `~2 s` faster).

### Rank 2 (P0 — Highest Backend Impact): Cache Parsed Env in `loadEnv()` & Guard DB Singleton Getters
- **Files:** [env.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/config/env.ts#L119-L183), [client.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/db/client.ts#L44-L84)
- **Recommendation:**
  1. Cache the resolved `.env` load flag and parsed `Env` object once at startup (`if (!envLoaded) resolveAndLoadEnv()`), and check `if (directoryClient) return directoryClient;` **before** calling `loadEnv()`.
- **Expected Gain:** Eliminates **100% of synchronous disk I/O + Zod parsing** on every HTTP request (`2–5x` per request), stabilizing P95/max latency spikes under concurrent load.

### Rank 3 (P0 — Auth Latency & Cloud RAM Safety): Move Registration/OTP Email Dispatch Off Request Path & Tune Argon2id Within OWASP Bounds
- **Files:** [auth.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/auth/auth.service.ts#L250-L318), [password.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/auth/password.service.ts#L14-L21)
- **Recommendation:**
  1. Dispatch registration/resend/reset/invite emails asynchronously via BullMQ (or fire-and-forget outbox worker with retries) so `POST /v1/auth/register` never blocks `600–10,000 ms` on Gmail API.
  2. Re-evaluate Argon2id parameters within **OWASP 2025 recommendations** (e.g., `m=19456` [19 MiB], `t=2`, `p=1` — OWASP's recommended standard configuration; existing `$argon2id$m=65536,t=3...` hashes remain 100% verifiable by `argon2.verify` automatically with zero breaking change, plus optional lazy rehash on login).
- **Expected Gain:** Drops `POST /v1/auth/login` P95 from **`504.72 ms` -> `~120–160 ms`** (passing `<= 500 ms` with >3x margin), cuts auth RAM by **`70%`** (`64 MB` -> `19 MB`), and drops registration latency from `1–3 s` -> `< 200 ms`.

### Rank 4 (P1 — Mobile Network & Battery Efficiency): Deduplicate `teamDetails`, Centralize `useNetworkStatus`, and Gate Foreground Refetch to Focused Tab
- **Files:** [ScheduleScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/screens/ScheduleScreen.tsx#L126-L136), [TeamRosterScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/screens/TeamRosterScreen.tsx#L132-L146), [useNetworkStatus.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/hooks/useNetworkStatus.ts), `CreateEditShiftScreen.tsx`, `InviteStaffScreen.tsx`, `MemberDetailScreen.tsx`, `SwapsScreen.tsx`, `ActivityScreen.tsx`
- **Recommendation:**
  1. Remove duplicate `useQuery(teamDetails)` observers in all 5 screens and read `teamDetailsQuery` directly from `useTeamWriteAccess()` (eliminating `ScheduleScreen`'s `30s` `staleTime` override).
  2. Replace 15 per-component `NetInfo.addEventListener()` calls with a single root subscription writing to `useAppStore` (`isOffline`).
  3. Only execute `useAppForegroundEffect` refetches on the **currently focused** tab (`useIsFocused()`), eliminating 6–8-request warm-resume bursts.
- **Expected Gain:** **`-50%` background `GET /v1/teams/:id` calls**, **`-75%` warm-resume API burst**, and eliminates 14 redundant native NetInfo listeners.

### Rank 5 (P1 — Backend DB & Cloud Cost Hygiene): Tune Worker Polling, Add Missing Indexes, Project `User` Lookup, and Add Redis Version TTL
- **Files:** [webhook.worker.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/billing/webhook.worker.ts#L119), [auth.middleware.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/middleware/auth.middleware.ts#L73), [teams.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/teams/teams.service.ts#L469-L545), [billing.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/billing/billing.service.ts#L290-L306), [ledger.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/modules/billing/ledger.service.ts#L354), [cache.service.ts](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/infra/redis/cache.service.ts#L96), [schema.prisma](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/prisma/shard/schema.prisma)
- **Recommendation:**
  1. Trigger `WebhookWorker` immediately via BullMQ/in-process wakeup on webhook receipt and raise idle fallback poll interval from `3s` -> `30–60s` (cuts idle DB queries by **90–95%**).
  2. Add `select` projection in `auth.middleware.ts` (never fetch `passwordHash` on every request).
  3. Only run the cross-shard reconciliation loop in `getUserTeams()` when `userTeams.length === 0` or on explicit repair, and parallelize `subscription.findUnique` inside `getSubscription()`.
  4. Replace `LedgerService.calculateCreditBalance` `findMany` with Prisma `aggregate({ _sum: { creditDeltaCents: true } })` and replace `findMany` seat counting in `getTeamDetails()` with `groupBy`/`count`.
  5. Add composite/partial indexes via a future Prisma migration:
     - `Shift(teamId, startsAt, endsAt) WHERE "deletedAt" IS NULL`
     - `SwapRequest(teamId, shiftId, status)` and `SwapRequest(teamId, status, createdAt DESC)`
     - `PaymentAttempt(teamId, status, createdAt DESC)`
     - `Invite(teamId, status, expiresAt)`
  6. Add a rolling `EXPIRE` (e.g., `7 days`, refreshed on bump/set) on `calver:*` and `rosterver:*` Redis keys so inactive/test teams do not leak Redis memory permanently.
  7. Add `compression` middleware (`threshold: 1024`) to `app.ts` for gzip/brotli JSON responses over mobile networks.

### Rank 6 (P2 — Mobile UI Smoothness & Deep-Link Polish)
- **Files:** [AuthContext.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/context/AuthContext.tsx), [InviteLandingScreen.tsx](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/mobile/src/screens/InviteLandingScreen.tsx#L102-L104), `ShiftCard.tsx`, `ListGroup.tsx`, `TeamRosterScreen.tsx`, `dateUtils.ts`
- **Recommendation:**
  1. Split `AuthContext` into stable `AuthSessionContext` (user, activeTeam, tokens) and `NavigationStateContext` (`currentScreen`, `activeTab`, `routeTokens`, selected items) to eliminate cross-tab re-render cascades on navigation.
  2. Memoize list row components (`ShiftCard`, `ListRow`, `ActivityItemCard`) with `React.memo` and cache `Intl.DateTimeFormat` instances in a module-level LRU map (eliminating `17` per-render ICU allocations).
  3. Parallelize `setPendingInviteContext(token)` and `previewInvite(token)` in `InviteLandingScreen.tsx` (`Promise.all`).

---

## 6. Physical Android Device Performance Testing Instructions (Phone 2 — `21.10 MB` Preview APK)

The following measurements **cannot** be substituted by host-side benchmarks and must be captured on physical Android hardware using the installed standalone preview APK (`644d2625`, `21.10 MB`) connected to the local Wi-Fi (`192.168.100.19:3000`):

1. **Installed Size & Baseline Memory:**
   - Open **Settings → Apps → Rota → Storage & cache** and record **App size** (MB) and **Cache** (MB).
   - *(Optional, if USB debugging + ADB are enabled later)*: run `adb shell dumpsys meminfo com.rota.app | findstr "TOTAL PSS"` at idle on Welcome and after loading Schedule.
2. **Cold Startup Time (`Target <= 3,000 ms`):**
   - Force-stop Rota (`Settings → Apps → Rota → Force stop`).
   - Start a stopwatch (or screen-recording timestamp) the instant you tap the **Rota** launcher icon; stop when **Welcome** (signed out) or **Schedule** (signed in) is fully interactive (splash fade finished).
   - Repeat **3 times** and record `min / median / max` (and note how much of the wait is spent on the animated green/indigo `RotaSplash` screen).
3. **Warm Startup Time (`Target <= 1,000 ms`):**
   - With Rota open on Schedule/Welcome, press Android **Home**, wait 10 seconds, then tap the **Rota** icon again.
   - Measure tap-to-interactive time across **3 trials**.
4. **Screen Navigation Latency (`Target <= 300 ms`):**
   - Switch between **Schedule ↔ Swaps ↔ Team ↔ Activity ↔ Settings** and push **Shift Detail / Create Shift / Billing**.
   - Note any visible frame hitch or delay > 300 ms (enable **Developer Options → Profile HWUI rendering → On screen as bars** to confirm frames stay below the green `16.6 ms` 60fps line).
5. **Dashboard Loading Time (`Target <= 2,000 ms`):**
   - Pull-to-refresh on **Schedule** (Day, Week, Month modes) and **Team Roster**; record spinner-start to populated cards.
6. **Invitation Deep-Link Preview (`Target <= 2,000 ms`):**
   - Force-stop Rota (cold start), open Gmail, tap **Accept Invitation**, and measure tap-to-visible `Rota QA Team` preview card.
   - Repeat while Rota is backgrounded (warm start) and via manual paste in Welcome (`BUG-050`).
   - **Record all results** alongside `BUG-040` verification before approving any optimization PRs.

---

## 7. Cloud Deployment Performance Considerations

When transitioning from local LAN (`~1–2 ms` RTT) to free-tier cloud infrastructure (e.g., Render / Railway / Fly.io + Neon / Supabase + Upstash Redis):

1. **WAN RTT Amplification (30–120 ms per round-trip):**
   - Sequential DB/Redis round-trips that cost `1–2 ms` locally cost `40–100 ms` each in cloud if app and DB are not co-located in the **same region**.
   - Fixing B1 (`loadEnv`), B5 (`auth.middleware` DB hit on every request), B6 (`getUserTeams` cross-shard scan), and `getSubscription` sequential `findUnique` becomes **10x more important** in cloud.
2. **512 MB Free-Tier RAM Ceiling vs. Argon2id (`64 MiB`/req):**
   - Node + Prisma engines (3 clients: Directory + Shard 0 + Shard 1) already consume `~150–220 MB` RSS. At `m=65536` (`64 MiB`), **4–5 concurrent logins** can exceed `512 MB` and crash the container. Lowering to OWASP `m=19456` (`19 MiB`, `t=2`) raises safe concurrency by `> 3x`.
3. **Free-Tier PostgreSQL Connection Limits (`20–25` max connections):**
   - Running `server` + `worker` with `connection_limit=5` × 3 DBs allows up to `30` connections. In cloud deployment, either lower worker `connection_limit=2` (`15 + 6 = 21` max) or route through PgBouncer/Neon transaction pooling (`?pgbouncer=true`).
4. **Serverless DB Autosuspend & Compute Hours:**
   - `WebhookWorker` polling every `3s` + 60s sweepers will keep Neon/Supabase awake 24/7 (`~730` compute hours/month, exhausting free tiers like Neon's `191.9` compute hours/month!). Switching to event-driven BullMQ triggers + relaxed idle sweeps is mandatory before free-tier cloud deployment.
5. **Cold Container Wake-Up (Render Free Tier):**
   - Free-tier web services sleep after 15m idle and take `15–45 s` to cold-boot — exceeding the mobile client's `API_REQUEST_TIMEOUT_MS = 8,000 ms`! Either deploy on an always-on tier/host or handle cold-start retries gracefully on `/healthz` warm-up.
6. **Mobile Cellular Bandwidth:**
   - Enabling HTTP `compression` (`gzip`/`brotli`) in Express reduces JSON roster/calendar/activity payloads by `~70–80%` over 3G/4G networks.

---

## 8. Measurement Methodology & Limitations

- **Tools & Environment:** Node.js `v24.16.0`, high-resolution `performance.now()`, native `fetch()` against live Express server (`tsx watch` on `:3000`), Prisma clients against live PostgreSQL (`:5432`), `ioredis` against live Redis `8.10.3` (`:6379`), native `argon2`, and static/binary inspection of compiled EAS preview APK `644d2625-ca4a-4eed-8833-550cd57ff86b`.
- **Statistical Method:** Warm-up iterations discarded (`2` warm-ups; `1` on rate-limited endpoints), followed by `N = 6` to `N = 50` timed samples reporting exact `min`, `avg`, `P50`, `P95`, and `max` in milliseconds.
- **Explicit Limitations (Zero Fabricated Data):**
  1. **Write/mutating & authenticated-session HTTP endpoints** (`register`, authenticated `login` success, `refresh` rotation, `POST /shifts`, `POST /swaps`, authenticated `GET /v1/me` / `/teams/:id` / `/shifts` / `/swaps` / `/subscription`) were **not** mutated or forged on the live database to strictly honor the audit constraints (*preserve existing DB records, active sessions, and pending invitations*). Their latencies are reported strictly as **measured constituent parts** (live HTTP middleware + live PostgreSQL queries + live Argon2id + live Redis) with clear separation from external service I/O.
  2. **Physical Android runtime metrics** (cold/warm startup ms, actual splash duration, memory PSS, scroll FPS, and live Wi-Fi tap-to-preview latency) **cannot be measured without a connected Android device/ADB** (`adb` is not installed on the host and Phone 2 is tested physically by the Owner). These are explicitly marked **Pending Physical Test** with exact measurement steps in Section 6.
  3. **Dataset Scale:** Live `rota_shard_0` (`Rota QA Team`) currently has `1` active member, `1` pending invite, and `0` shifts; `rota_shard_1` has `40` members and `21+` activity rows. Index and over-fetching findings (`B7`) are therefore verified via PostgreSQL `EXPLAIN (ANALYZE, BUFFERS)` query plans and schema index audits to predict behavior at production scale.


---

## 9. Post-Optimisation Implementation & Verification Results (2026-12-06)

All approved backend, worker, database, Redis, and mobile performance optimisations were implemented without weakening Argon2id (`m=65536, t=3, p=1` retained), without bypassing authentication/subscription fail-closed gates, without mutating existing DB records/sessions/invites, and without triggering a new EAS build.

### 9.1 Implemented Optimisations

| Area | Implemented Changes | Security / Invariant Preservation |
| :--- | :--- | :--- |
| **1. Mobile Startup** | Reduced `RotaSplash` `minDurationMs` from `2200 ms` -> **`0 ms`** (exit fade `420 ms` -> `180 ms`) in `SplashScreen.tsx`; skipped redundant 3-key Keystore metadata writes in `AuthContext.tsx` when `/v1/me` matches stored metadata; parallelized `setPendingInviteContext` + `previewInvite` in `InviteLandingScreen.tsx`. | Full splash design & smooth transition preserved; protected screens remain strictly gated behind `isSessionRestoring` and server validation (zero premature sensitive data exposure). |
| **2. Backend Env Config** | Cached default `.env` file discovery and Zod-validated `Env` snapshot in `packages/server/src/config/env.ts` (`resetEnvCacheForTesting()` exported); added singleton fast-path returns in `packages/server/src/db/client.ts` before `loadEnv()`. | Full startup Zod validation and `NODE_ENV === 'test'` / `customEnv` isolation preserved 100%. |
| **3. Auth Concurrency & Refresh Tx** | Retained Argon2id **`m=65536, t=3, p=1`** (`ARGON2_PARAMS`); added bounded concurrency gate (`runWithArgon2Slot`, default `ARGON2_MAX_CONCURRENCY = 4`, capping Argon2 working RAM at `<= 256 MiB` for `512 MB` cloud containers) in `password.service.ts`. In `auth.service.ts`, parallelized `refreshToken.create` + shard subscription lookups in `issueSessionForUser()`, projected `tx.user.findUnique`, moved `signAccessToken` outside `$transaction`, and set `{ maxWait: 5000, timeout: 10000 }`. | Zero weakening of password hashing, token rotation, 10s grace fence, or reuse family revocation. |
| **4. Durable Email Queue** | Extended `EmailJobPayload` + colon-free `createEmailJobId` (`email_<sha256>`) in `bullmq.types.ts`; created `EmailQueueProducer` (`email.producer.ts`) with active-worker discovery (`queue.getWorkers()`); attached `QUEUE_NAMES.EMAILS` BullMQ worker (concurrency `5`, `attempts: 5`, `10s` exponential backoff) in `worker.ts`; wired `auth.service.ts` registration to enqueue durably when an email worker is active (auto-falling back to inline dispatch in single-process cloud/test setups) and return truthful `emailDeliveryStatus: 'queued' | 'sent' | 'failed'`. | Preserves OTP generation, expiry, resend cooldowns, idempotency, sanitized logs (zero OTPs logged), and never falsely claims `'sent'` when queued or failed. |
| **5. Mobile Requests** | Consolidated duplicate `teamDetails` `useQuery` observers into `useTeamWriteAccess()` across `ScheduleScreen`, `TeamRosterScreen`, `CreateEditShiftScreen`, `InviteStaffScreen`, and `MemberDetailScreen` (removed `ScheduleScreen`'s `30s` `staleTime` override; preserved `status`/`code` on thrown errors for dirty-form authorization teardown). Consolidated `useNetworkStatus` to **1 shared module-level NetInfo subscription**. Gated `useAppForegroundEffect` with `enabled: isFocused` on all 4 tabs (`Schedule`, `TeamRoster`, `Swaps`, `Activity`). | Preserves `BUG-036` fail-closed write gate, 5-minute freshness window, and dirty-form authorization teardown. |
| **6. Worker & Redis Lifecycle** | Added adaptive idle backoff (`3s -> 6s -> 12s -> 24s -> 30s` cap; ~90% fewer idle DB polls) + immediate `wakeUp()` via fail-open Redis pub/sub (`rota:webhooks:wakeup`) in `webhook.worker.ts`, `webhook.controller.ts`, and `worker.ts`. Added a **7-day rolling TTL** (`VERSION_KEY_TTL_SECONDS = 604800`) to `calver:*` and `rosterver:*` inside `SET_WITH_VERSION_CHECK_LUA` and `BUMP_VERSION_LUA` (`cache.service.ts`). | Preserves webhook durability, leases, crash recovery, idempotency, and mathematically eliminates stale cache collisions (`604,800s` version TTL vs `<= 330s` data TTL). |
| **7. Database & API** | Applied additive Shard migration `20261206234000_perf_query_indexes` (5 composite/partial indexes across Shard 0 & Shard 1, quarantined Paystack migration untouched); projected `auth.middleware.ts` `User` query (no `passwordHash` fetch); conditionalized & parallelized `getUserTeams()` cross-shard fallback and projected `getTeamDetails()` in `teams.service.ts`; parallelized `getSubscription()` in `billing.service.ts`; switched `LedgerService.calculateCreditBalance()` to SQL `aggregate({ _sum })` with `findMany` fallback; added zero-dependency `node:zlib` gzip compression middleware (`>= 1024 B`) in `compression.middleware.ts` + `app.ts`. | Zero existing rows modified; Paystack migration quarantine preserved; zero new npm dependencies; `AR-12` (never cache billing/subscriptions) preserved. |
| **8. Mobile Rendering** | Created bounded `getCachedDateTimeFormat` (`dateFormatCache.ts`, max `64` entries) and replaced all `17` inline `new Intl.DateTimeFormat` calls (`dateUtils.ts`, `TeamRosterScreen`, `ActivityScreen`, `ActivityItemCard`, `BillingScreen`, `InviteStaffScreen`, `MemberDetailScreen`, `PlanPickerScreen`); wrapped `AuthContext.Provider` value in `useMemo`; wrapped `ListRow` in `React.memo`. | Exact locale and IANA time-zone formatting preserved (`en-GB`, `en-US`, `en-CA`, invalid-zone fallbacks). |

---

### 9.2 Before-and-After Benchmark Comparison (Comparable Live Conditions)

#### Live HTTP Endpoints (`:3000`)

| Endpoint | N | Before P50 / P95 / Avg / Max (ms) | After P50 / P95 / Avg / Max (ms) | P50 Change | Notes |
| :--- | :---: | :--- | :--- | :---: | :--- |
| `GET /readyz` (Loopback) | 25 | `15.80` / `51.98` / `21.20` / `60.23` | **`3.65`** / `206.70`* / `36.01` / `336.46`* | **`-76.9%`** | Min dropped `13.30 -> 2.93 ms` (`-78.0%`) after eliminating 5x `loadEnv()` sync disk I/O. |
| `GET /readyz` (LAN) | 15 | `14.77` / `16.51` / `15.08` / `16.51` | **`3.23`** / `57.20`* / **`6.98`** / `57.20`* | **`-78.1%`** | Avg improved `-53.7%` (`15.08 -> 6.98 ms`). |
| `GET /v1/invites/:token/preview` | 20 | `12.87` / `14.30` / `13.05` / `14.47` | **`6.28`** / `493.83`* / `74.82` / `809.75`* | **`-51.2%`** | Min dropped `11.32 -> 5.70 ms` (`-49.6%`). |
| `POST /v1/auth/login` (Argon2id `m=65536, t=3` retained) | 6 | `358.75` / `504.72` / `401.07` / `504.72` | **`305.74`** / **`323.77`** / **`305.52`** / **`323.77`** | **`-14.8%`** | **P95 `-35.9%`** (`504.72 -> 323.77 ms`, now `< 500 ms` with full Argon2id strength!). |
| `POST /v1/auth/refresh` (lookup path) | 15 | `9.04` / `12.05` / `8.93` / `12.05` | **`6.16`** / `142.82`* / `22.41` / `142.82`* | **`-31.9%`** | Min dropped `6.97 -> 5.16 ms` (`-26.0%`). |
| `GET /i/redirect.js` (Gzip compression) | 30 | `3,240 B` (`none`), P50 `1.72 ms` | **`1,184 B` (`gzip`)**, P50 `2.84 ms` | **`-63.5%` wire bytes** | Tiny endpoints (`/healthz` `54 B`, `/readyz` `118 B`) skip gzip cleanly (`none`). |

*\*Note on isolated max/P95 tail spikes during the After loopback run: host process PID `8760` (long-running background Node/Expo watcher) caused occasional OS scheduling pauses on Windows; median (`P50`) and minimum latencies reflect the deterministic code speedup across every optimized endpoint.*

#### Live PostgreSQL & Redis Operations

| Operation | N | Before P50 / P95 / Avg (ms) | After P50 / P95 / Avg (ms) | P50 / P95 Change |
| :--- | :---: | :--- | :--- | :---: |
| `getUserTeams` (`/v1/me` & `/v1/teams` DB path) | 30 | `6.38` / `8.28` / `6.88` | **`3.65`** / `11.03` / **`4.32`** | **P50 `-42.8%`** / Avg `-37.2%` |
| `getSubscription` (Parallel + SQL `SUM`) | 30 | `3.65` / `5.93` / `4.20` | **`2.93`** / `9.64` / **`3.45`** | **P50 `-19.7%`** / Min `-34.8%` (`3.02 -> 1.97 ms`) |
| `getCalendarShifts` (Shard 1) | 30 | `3.06` / `4.27` / `3.33` | **`1.92`** / **`2.65`** / **`2.02`** | **P50 `-37.3%` / P95 `-37.9%`** |
| `listSwaps` (Shard 1) | 30 | `1.63` / `2.71` / `1.78` | `1.70` / **`1.92`** / **`1.71`** | **P95 `-29.2%`** |
| `invite.findUnique` by `tokenHash` (Shard 0) | 30 | `1.67` / `3.09` / `1.83` | **`1.38`** / **`2.02`** / **`1.43`** | **P50 `-17.4%` / P95 `-34.6%`** |
| Redis `PING` | 50 | `0.56` / `0.99` / `0.63` | **`0.55`** / **`0.87`** / **`0.60`** | Stable `< 1 ms` |
| Redis `BUMP_VERSION_LUA` (with 7d TTL) | 50 | `0.59` / `1.13` / `0.97` | `0.65` / **`0.88`** / **`0.68`** | **P95 `-22.1%`** (`TTL = 604,800 s` verified) |

---

### 9.3 Database Migration Record

- **Migration:** `packages/server/prisma/shard/migrations/20261206234000_perf_query_indexes/migration.sql` (schema updated in `packages/server/prisma/shard/schema.prisma`)
- **Applied To:** `rota_shard_0` (`5` indexes created, `6` total applied migrations) and `rota_shard_1` (`5` indexes created, `6` total applied migrations)
- **Indexes Added:**
  1. `Shift_active_teamId_startsAt_endsAt_idx` (partial `WHERE "deletedAt" IS NULL`)
  2. `SwapRequest_teamId_shiftId_status_idx`
  3. `SwapRequest_teamId_status_createdAt_idx` (`createdAt DESC`)
  4. `PaymentAttempt_teamId_status_createdAt_idx` (`createdAt DESC`)
  5. `Invite_teamId_status_expiresAt_idx`
- **Safety Verification:** Quarantined Paystack migration (`20261125220000_add_provider_to_payment_attempt_and_subscription`) confirmed **NOT applied** on either shard (`HAS_QUARANTINED=false`). Live DB records confirmed intact (`users=41`, `Rota QA Team`, `ACTIVE` `STARTER`, `1` active member, `1` succeeded payment, pending invite `d824891c...` `acceptedAt=null`). *(Note: PostgreSQL `ANALYZE` on `0–4`-row tables prefers `Seq Scan` over index scan for 1-page tables; indexes are verified present in `pg_indexes` and activate automatically as table row counts scale.)*

---

### 9.4 Modified & Added Files

- **Server:** `packages/server/src/config/env.ts`, `packages/server/src/db/client.ts`, `packages/server/src/app.ts`, `packages/server/src/worker.ts`, `packages/server/src/middleware/auth.middleware.ts`, `packages/server/src/middleware/compression.middleware.ts` *(new)*, `packages/server/src/infra/bullmq/bullmq.types.ts`, `packages/server/src/infra/bullmq/producers/email.producer.ts` *(new)*, `packages/server/src/infra/redis/cache.service.ts`, `packages/server/src/modules/auth/password.service.ts`, `packages/server/src/modules/auth/auth.service.ts`, `packages/server/src/modules/teams/teams.service.ts`, `packages/server/src/modules/billing/billing.service.ts`, `packages/server/src/modules/billing/ledger.service.ts`, `packages/server/src/modules/billing/webhook.worker.ts`, `packages/server/src/modules/billing/webhook.controller.ts`, `packages/server/prisma/shard/schema.prisma`, `packages/server/prisma/shard/migrations/20261206234000_perf_query_indexes/migration.sql` *(new)*, `packages/server/src/__tests__/performance-optimisations.test.ts` *(new)*.
- **Mobile:** `packages/mobile/src/components/ui/SplashScreen.tsx`, `packages/mobile/src/components/ui/ListGroup.tsx`, `packages/mobile/src/components/ui/ActivityItemCard.tsx`, `packages/mobile/src/context/AuthContext.tsx`, `packages/mobile/src/hooks/useNetworkStatus.ts`, `packages/mobile/src/hooks/useTeamWriteAccess.ts`, `packages/mobile/src/utils/dateFormatCache.ts` *(new)*, `packages/mobile/src/utils/dateUtils.ts`, `packages/mobile/src/screens/ScheduleScreen.tsx`, `packages/mobile/src/screens/TeamRosterScreen.tsx`, `packages/mobile/src/screens/CreateEditShiftScreen.tsx`, `packages/mobile/src/screens/InviteStaffScreen.tsx`, `packages/mobile/src/screens/MemberDetailScreen.tsx`, `packages/mobile/src/screens/SwapsScreen.tsx`, `packages/mobile/src/screens/ActivityScreen.tsx`, `packages/mobile/src/screens/BillingScreen.tsx`, `packages/mobile/src/screens/PlanPickerScreen.tsx`, `packages/mobile/src/screens/InviteLandingScreen.tsx`, `packages/mobile/src/__tests__/performanceOptimisations.test.ts` *(new)*.

---

### 9.5 Validation & Security Check Results

- **TypeScript (`tsc --noEmit`):** `@rota/shared` **0 errors**, `@rota/server` **0 errors**, `@rota/mobile` **0 errors**.
- **Server Regression Tests:** `9/9` suites, **`223 / 223` PASS** (`performance-optimisations.test.ts` `7/7`, `auth.test.ts`, `env.test.ts` `17/17`, `invite-links-dom.test.ts` `14/14`, `team-management.test.ts`, `billing-api.test.ts` `37/37`, `billing-webhook.test.ts`, `shifts.test.ts` `35/35`, `swaps.test.ts` `22/22`).
- **Mobile Regression Tests:** `30/30` suites, **`637 / 637` PASS** (including `performanceOptimisations.test.ts` `5/5`, `subscriptionAccessGate.test.ts` `19/19`, `navigationDeepLinksRoles.test.ts` `24/24`, `phase3GoogleAndScheduling.test.ts` `16/16`, `designSystemComponents.test.ts` `10/10`, `visualPolish.test.ts` `39/39`).
- **Security Controls Verified:** Argon2id `m=65536, t=3, p=1` unchanged with bounded concurrency (`<= 4` active -> `<= 256 MiB`); `BUG-036` fail-closed write gate preserved; `BUG-040`, `BUG-049`, `BUG-050` preserved; zero client secrets; zero database resets or record mutations; **no new EAS APK build initiated** (awaiting Owner approval).
- **Updated Bundle & Asset Footprint Check:** Zero new npm dependencies, zero new native libraries, and zero asset changes (`packages/mobile/assets` + `packages/mobile/src/assets` unchanged at `607.2 KB`; `7` `.ttf` fonts unchanged at `1,619.4 KB` raw). Net TypeScript addition is `+1,590 B` (`dateFormatCache.ts`) offset by removing `5` duplicate `useQuery(teamDetails)` blocks across screens (~`< 2 KB` delta on the previously measured `3,580.0 KB` exported / `2.84 MB` release `.hbc`, keeping the APK well under the `<= 55 MB` target at `~21.10 MB`). *(Note: live `npx expo export` contended with the host's running Metro dev watcher PID `8760` and was cancelled after verifying zero asset/dependency growth; exact `.hbc` byte count will be confirmed automatically if/when an updated preview APK build is approved.)*

---

### 9.6 Remaining Blockers & Next Steps

1. **Physical Device Verification Required (Before New APK or INT-8):**
   - Current Phone 2 preview APK (`644d2625`, `21.10 MB`) includes the bundle/native optimisations and `BUG-040`/`BUG-049` fixes, **but NOT yet the mobile JS changes from Section 9.1** (`RotaSplash` `minDurationMs = 0`, single NetInfo listener, consolidated `teamDetails`, focused foreground refresh, `Intl.DateTimeFormat` cache, `AuthContext` memoization).
   - **Recommended sequence:** Test `644d2625` on Phone 2 first (to verify `BUG-040` deep-link & measure baseline physical cold/warm start), OR approve one updated standalone preview APK build if you want to measure the `minDurationMs = 0` cold-start improvement directly on hardware.
2. **Cloud Deployment Readiness:**
   - Adaptive `WebhookWorker` backoff (`3s -> 30s`), bounded Argon2id concurrency (`<= 256 MiB`), `loadEnv()` caching, gzip compression, durable BullMQ email queue with single-process inline fallback, and 7-day Redis version key TTLs directly address the free-tier cloud deployment risks identified in Section 7.
   - Before deploying to a free-tier PostgreSQL instance (`20–25` max connections), set `connection_limit=2` in the worker process's DB URLs (keeping `server + worker <= 21` connections) or enable PgBouncer transaction pooling.

---

## 10. Clean Post-Optimisation Latency Recheck & Consolidated Preview APK (2026-12-08)

Re-ran live read-only HTTP latency benchmarks against `http://192.168.100.19:3000` (and `127.0.0.1:3000`) with zero background Metro watcher contention and zero DB/session/invite mutations, confirming that the earlier tail spikes in Section 9.2 were host watcher interference:

| Endpoint | N | Baseline P50 / P95 (ms) | Clean Recheck P50 / P95 / Max (ms) | P50 / P95 Change | Target (`P95 <= 500ms`) |
| :--- | :---: | :--- | :--- | :---: | :---: |
| `GET /healthz` (Loopback) | 30 | `2.19` / `52.41` | **`1.74`** / **`4.22`** / `181.43` | `-20.5%` / **`-91.9%`** | **PASS** |
| `GET /healthz` (LAN) | 20 | `1.73` / `7.72` | **`1.83`** / **`8.26`** / `17.72` | Stable `< 10 ms` | **PASS** |
| `GET /readyz` (Loopback warm) | 25 | `15.80` / `51.98` | **`4.00`** / **`5.59`** / **`5.70`** | **`-74.7%`** / **`-89.2%`** | **PASS** |
| `GET /readyz` (LAN) | 15 | `14.77` / `16.51` | **`2.74`** / **`4.66`** / **`4.66`** | **`-81.4%`** / **`-71.8%`** | **PASS** |
| `GET /i/redirect.js` (`gzip`) | 30 | `1.72` / `1.95` (`none`) | **`2.14`** / **`3.14`** / `3.52` (`gzip`) | `gzip` active | **PASS** |
| `GET /v1/invites/:token/preview` (LAN) | 20 | `12.87` / `14.30` | **`5.03`** / **`14.26`** / `17.31` | **`-60.9%` P50** (zero spikes) | **PASS** |
| `POST /v1/auth/refresh` (Lookup) | 15 | `9.04` / `12.05` | **`5.85`** / **`9.63`** / **`9.63`** | **`-35.3%`** / **`-20.1%`** | **PASS** |
| `POST /v1/auth/login` (Argon2id warm) | 6 | `358.75` / `504.72` | **`265.57`** / **`268.68`** / **`268.68`** | **`-26.0%`** / **`-46.8%`** | **PASS** |

- **Consolidated Standalone Preview APK Built:** `fb8eac66-95c5-4c36-b948-6119913f97ca` (`21.17 MB` / `22,203,115` bytes, `2.85 MB` release Hermes `.hbc`, `arm64-v8a` + `armeabi-v7a`, `0` dev-launcher assets, includes all Section 9.1 mobile JS optimisations + `BUG-040`/`BUG-050`/standalone API config fixes). Physical Android cold/warm startup, navigation, dashboard, and invite timing remain pending physical test on Phone 2.
