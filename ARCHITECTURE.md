# Rota System Architecture

- **Authoritative Specification:** [`docs/Rota_PRD_Revised_Build_Ready (1).md`](docs/Rota_PRD_Revised_Build_Ready%20%281%29.md)
- **Version:** 2.0 (Cloud Beta Verified)
- **Status:** Verified via Automated Unit, Integration, and Live Dual-Shard Concurrency Suites

---

## 1. System Overview

**Rota** is a mobile-first shift-scheduling, shift-swap, and seat-based subscription billing platform designed for small frontline teams (restaurants, medical clinics, and retail stores).

The architecture uses a **three-database PostgreSQL topology** (one Global Directory database + two horizontally partitioned Tenant Shards), an Express REST API with an **embedded BullMQ background worker** on Render Free (`WORKER_EMBEDDED_MODE=true`), Redis for caching/rate-limiting/queues, and an append-only financial ledger enforced by PostgreSQL triggers and the least-privilege `rota_app` role.

```mermaid
flowchart TD
    subgraph ClientLayer["Mobile Client (React Native 0.88 / Expo SDK 58)"]
        UI["Mobile Screens (Emerald/Green Rota V2 UI)"]
        State["State Management (TanStack Query v5 + Zustand + Contexts)"]
        Storage["Secure Storage (expo-secure-store: Tokens + Offline Shifts)"]
        UI --> State
        State --> Storage
    end

    subgraph APILayer["Render Cloud Backend (Node.js 22 / Express 4)"]
        MW["Middleware (Helmet, HTTPS Guard, RateLimit, Auth, Team/RBAC, Zod)"]
        Router["Stateless Tenant Shard Router (MD5 teamId % 2)"]
        Controllers["Controllers & Services (Auth, Shifts, Swaps, Activity, Billing, Notifs)"]
        Worker["Embedded BullMQ Workers + Outbox & Billing Sweepers"]
        MW --> Router --> Controllers
    end

    subgraph DataLayer["Neon PostgreSQL Tier (Prisma Dual-Schema)"]
        DirectoryDB[("Directory DB (Users, RefreshTokens, OTPs, UserTeam, Devices, Webhooks)")]
        Shard0DB[("Shard 0 via rota_app (Teams, Shifts, Swaps, Billing, Ledger, Notifs)")]
        Shard1DB[("Shard 1 via rota_app (Teams, Shifts, Swaps, Billing, Ledger, Notifs)")]
    end

    subgraph AsyncLayer["Redis Cloud & BullMQ (Prefix: rota)"]
        RedisCache[("Redis (Activity Cache, Sliding-Window Rate Limits)")]
        BullMQQueue["6 BullMQ Queues (notifications, webhooks, push-receipts, emails, billing, maintenance)"]
        RedisCache --- BullMQQueue
    end

    subgraph ExternalServices["External Providers"]
        ExpoPush["Expo Push / Firebase FCM v1"]
        Flutterwave["Flutterwave API v3 (Test Mode Only)"]
        Gmail["Gmail API (HTTPS :443 Direct OTP Email)"]
    end

    ClientLayer <-->|"HTTPS / REST API"| APILayer
    Controllers <--> DirectoryDB
    Controllers <--> Shard0DB
    Controllers <--> Shard1DB
    Controllers <--> RedisCache
    Controllers --> BullMQQueue
    Controllers <-->|"Server-Side Verify"| Flutterwave
    Controllers -->|"Direct HTTPS OTP Email"| Gmail
    BullMQQueue --> Worker
    Worker <--> DirectoryDB
    Worker <--> Shard0DB
    Worker <--> Shard1DB
    Worker --> ExpoPush
```

---

## 2. Technology Stack & Component Architecture

| Component Layer | Technology Selection | Architectural Rationale & Reference |
| :--- | :--- | :--- |
| **Mobile Runtime** | React Native 0.88 with Expo (SDK 58), EAS Build | Standalone Android APK builds, native push handling (`AR-01`, `AR-07`). |
| **Mobile State** | TanStack Query v5, Zustand, React Context | TanStack Query for server cache (`60s` `staleTime`), Zustand for transient UI state, Contexts for auth/schedule (`AR-32`, `AR-33`). |
| **Mobile Lists** | Shopify FlashList | Virtualized rendering for shift feeds, rosters, and activity feeds (`AR-28`). |
| **Secure Storage** | `expo-secure-store` | Hardware-backed Keystore/Keychain for tokens and offline upcoming shifts; `AsyncStorage` never holds tokens (`FR-006`, `AR-38`). |
| **Backend Framework** | Node.js 22, Express 4, TypeScript | Strict type safety, single-process API + embedded worker on Render Free (`AR-02`). |
| **Request Validation** | Zod v3 | Strict schema validation on HTTP inputs and startup environment variables (`AR-06`). |
| **Database & ORM** | Neon PostgreSQL (Directory + 2 Shards), Prisma v6 | Relational consistency, `btree_gist` shift overlap exclusion, dual Prisma schemas, `rota_app` runtime role (`AR-02`, `AR-69`). |
| **Cache & Queues** | Redis (`ioredis`) + BullMQ | Sliding-window rate limiting, activity first-page caching, and 6 persistent job queues (`AR-03`, `AR-04`). |
| **Payments** | Flutterwave API v3 (Test Mode) | Hosted checkout with `verif-hash` signature validation and mandatory server-side transaction verification (`AR-05`). |
| **Email & Push** | Gmail API (HTTPS `:443`), Expo Push / FCM v1 | HTTPS email delivery (bypasses blocked Render SMTP ports and non-TLS Redis for OTPs) and native Android push delivery. |
| **Password Security** | Argon2id (`m=65536, t=3, p=1`) | Memory-hard hashing with concurrency semaphore (`ARGON2_MAX_CONCURRENCY`) and dummy verify anti-enumeration (`T-AUTH-11`). |

---

## 3. Authentication, Authorization & Multi-Tenant Isolation

### 3.1 Authentication, Token Rotation & `authEpoch` Revocation
1. **Registration, Login & Google Sign-In:** Passwords are verified via Argon2id (`password.service.ts`) with `dummyVerifyPassword()` on missing emails to neutralize timing enumeration. Google Sign-In verifies ID tokens server-side (`POST /v1/auth/google`).
2. **Token Issuance (`token.service.ts`):** Issues a 15-minute (`900s`) HS256 JWT access token (`sub`, `sid`, `epoch`, `iat`, `exp`) and a 30-day opaque 32-byte CSPRNG refresh token stored exclusively as a SHA-256 hash in Directory DB (`RefreshToken`).
3. **Token Rotation & Reuse Detection (`auth.service.ts`):** `POST /v1/auth/refresh` atomically revokes the presented refresh token and issues a replacement in the same `familyId`. Presenting an already-revoked token revokes the entire `familyId`.
4. **Immediate Access Revocation (`auth.middleware.ts`):** Every authenticated request validates a single `Bearer` header (`authorizationHeader.ts`), verifies the HS256 signature with `crypto.timingSafeEqual`, and compares `payload.epoch` against `User.authEpoch` in Directory DB. Password changes, password resets, and logout-all increment `authEpoch`, causing stale access tokens to fail immediately with `401 TOKEN_EXPIRED`.

### 3.2 Request Authorization Chain & HTTP Responses
Team-scoped endpoints under `/v1/teams/:teamId/*` enforce a strict server-side middleware chain:

| Middleware | File | What It Enforces | Rejection HTTP Response |
| :--- | :--- | :--- | :--- |
| `authenticate` | `packages/server/src/middleware/auth.middleware.ts` | Single Bearer HS256 JWT + `User.authEpoch` check | `401 UNAUTHORIZED`, `401 TOKEN_INVALID`, `401 TOKEN_EXPIRED`, or `503 DATABASE_UNAVAILABLE` |
| `requireTeamMember` | `packages/server/src/middleware/team.middleware.ts` | Routes `teamId` via `resolveTeamShard(teamId)` and verifies `Membership` (`teamId_userId`) on that shard; populates `req.shardClient` and `req.userRole` | `400 INVALID_TEAM_ID`, `404 TEAM_NOT_FOUND` (hides team existence from non-members), or `503 DATABASE_UNAVAILABLE` |
| `enforceActiveSubscription` | `packages/server/src/middleware/team.middleware.ts` | Checks shard `Subscription` via `isSubscriptionWriteAllowed()` (allows active plans and 3-day `PAST_DUE` grace; blocks unpaid/restricted teams) | `402 TEAM_RESTRICTED` or `503 DATABASE_UNAVAILABLE` (fail-closed) |
| `requireRole(allowedRoles)` | `packages/server/src/middleware/rbac.middleware.ts` | Validates `req.userRole` against strict `Owner`, `Manager`, or `Staff` allowlist (e.g., `['Owner', 'Manager']` for shift writes/deletes; `['Owner']` for billing) | `401 UNAUTHORIZED` or `403 FORBIDDEN` |

### 3.3 Dual-Shard Multi-Tenant Routing Flow
1. Team-scoped requests contain `teamId` in the path (e.g., `/v1/teams/:teamId/shifts`).
2. `resolveTeamShard(teamId)` (`packages/shared/src/router.ts`) computes:
   $$\text{ShardIndex} = \text{MD5}(\text{teamId}.\text{trim}().\text{toLowerCase}())[0..3] \pmod 2$$
3. Index `0` routes to Shard 0 (`SHARD_0_DATABASE_URL`); index `1` routes to Shard 1 (`SHARD_1_DATABASE_URL`). Cross-shard queries are structurally impossible.

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Staff User
    participant Mobile as Mobile App
    participant Gateway as Express API
    participant Router as Shard Router
    participant Shard0 as Shard 0 (rota_app)
    participant Shard1 as Shard 1 (rota_app)

    Staff->>Mobile: Open Team Schedule
    Mobile->>Gateway: GET /v1/teams/{teamId}/shifts
    Note over Gateway: Verify JWT + authEpoch (DirectoryDB) and Zod params
    Gateway->>Router: resolveTeamShard(teamId)
    alt Hash % 2 == 0
        Router->>Shard0: Verify Membership + Query Shifts
        Shard0-->>Gateway: Shift Records
    else Hash % 2 == 1
        Router->>Shard1: Verify Membership + Query Shifts
        Shard1-->>Gateway: Shift Records
    end
    Gateway-->>Mobile: 200 OK (JSON Shift Array)
    Mobile-->>Staff: Render Shifts in FlashList
```

---

## 4. Shift Scheduling & Concurrency Fencing

### 4.1 Shift Overlap Exclusion (`btree_gist`)
To prevent concurrent double-booking for the same staff member, shard databases enforce a PostgreSQL exclusion constraint:

```sql
ALTER TABLE "Shift"
ADD CONSTRAINT "no_overlapping_active_shifts"
EXCLUDE USING gist (
  "teamId" WITH =,
  "assigneeUserId" WITH =,
  tstzrange("startsAt", "endsAt", '[)') WITH &&
)
WHERE ("deletedAt" IS NULL);
```
- Conflicting inserts/updates are serialized at the PostgreSQL storage engine level and mapped to HTTP `409 SHIFT_OVERLAP_CONFLICT`.
- Shift edits also enforce optimistic concurrency via `Shift.version`.

### 4.2 Shift-Swap State Machine
Shift swaps follow a two-tier approval workflow (`swaps.service.ts`):
1. **Requester:** Initiates swap (`PENDING_COLLEAGUE`).
2. **Target Colleague:** Accepts (`PENDING_MANAGER`) or declines (`DECLINED`); requester may cancel (`CANCELED`).
3. **Manager / Owner:** Approves (`APPROVED`) or rejects (`REJECTED`), with self-approval blocked and target overlap re-validated at approval time.
4. **Atomic Reassignment:** Approval atomically updates `Shift.assigneeUserId`, appends an `ActivityRecord`, and writes `NotificationLog` outbox rows.

---

## 5. Background Notification Engine & Lease Fencing

Notifications use a PostgreSQL transactional outbox paired with BullMQ workers (`notification.service.ts`, `outbox.recovery.ts`):

```mermaid
stateDiagram-v2
    [*] --> PENDING: Shift/Swap/Billing Event (PostgreSQL)
    PENDING --> PROCESSING: FOR UPDATE SKIP LOCKED Claim
    PROCESSING --> PROCESSING: Heartbeat Lease Renewal
    PROCESSING --> SENT: Expo Push Success
    PROCESSING --> PENDING: Transient Error or Quiet Hours Deferral
    PROCESSING --> FAILED: Max Attempts Reached (>= 5)
    SENT --> [*]
    FAILED --> [*]
```

- **Atomic PostgreSQL Claim (`FOR UPDATE SKIP LOCKED`):** Workers claim eligible `PENDING` rows (or expired `PROCESSING` rows where `leaseExpiresAt <= NOW()`), setting a 30-second lease and incrementing `attempts`.
- **Attempt-Aware Job IDs:** Deduplication keys include the attempt count (`notif_<SHA256(dedupeKey:attempt)>`) so completed/failed BullMQ jobs never block crash-recovery retries.
- **Crash Recovery:** `OutboxRecoverySweeper` scans both shards for stranded `PROCESSING` rows with expired leases, re-enqueueing rows below 5 attempts and dead-lettering rows at `>= 5` attempts.

---

## 6. Financial Integrity & Immutable Billing Ledger

- **Pure Integer Cents (`AR-57`, `NFR-011`):** All plan prices, proration quotes (`proration.engine.ts`), and ledger amounts use integer USD cents (`amountCents`) with `Math.floor` — never floating-point arithmetic.
- **Zero-Trust Flutterwave v3 Verification:** Webhooks verify `verif-hash` against `FLW_SECRET_HASH` via SHA-256 + `crypto.timingSafeEqual` (`webhook.security.ts`), deduplicate by `WebhookEvent.providerEventId`, and run `PaymentProcessor` — which independently queries `GET /v3/transactions/{id}/verify` under a durable claim lock (`ProviderTransactionClaimService`). Underpayments are rejected; overpayments are held (`HELD_FOR_RECONCILIATION`). Zero-amount credit-covered renewals settle atomically without calling Flutterwave.
- **Append-Only Billing Ledger (`AR-54`, `NFR-013`):** Protected by both PostgreSQL `BEFORE UPDATE OR DELETE` / `BEFORE TRUNCATE` triggers on `"LedgerEntry"` and least-privilege `rota_app` role permissions (`packages/server/scripts/apply-ledger-role-permissions.sql`). `rebuildSubscription()` (`ledger.replay.ts`) deterministically replays ledger history.

---

## 7. Connection Pooling, Worker Topology & Read Consistency

### 7.1 Connection Pool Budget & Embedded Worker Topology
- **Render Production (`render.yaml`):** Runs a single Node.js 22 web service (`512 MB RAM`) with `WORKER_EMBEDDED_MODE=true` (BullMQ workers share the Express process), `ARGON2_MAX_CONCURRENCY=2`, `BULLMQ_COMPACT_RETENTION=true`, and **`DATABASE_POOL_SIZE=4`**. Across the 3 Neon databases (Directory, Shard 0, Shard 1), the process holds at most **$4 \times 3 = 12$ pooled connections** (`pgbouncer=true&connection_limit=4` via Neon `-pooler` endpoints).
- **Local Development Defaults (`packages/server/src/config/env.ts`):** Defaults to `DATABASE_POOL_SIZE=5` (`5 × 3 = 15` connections per process), `ARGON2_MAX_CONCURRENCY=4`, and `WORKER_EMBEDDED_MODE=false` (allowing `npm run --workspace=@rota/server worker:dev` as a separate process).

### 7.2 Read-Your-Own-Writes Consistency
- Rota's Neon deployment connects **directly to primary PostgreSQL databases** (one Directory primary, Shard 0 primary, and Shard 1 primary — there are no read replicas in the current topology).
- Because all reads execute directly against the primary database, read-your-own-writes consistency holds natively without replica-pinning middleware (no `x-rota-ryw-until` cookie or header is implemented). Redis activity first-page caches are explicitly invalidated synchronously when new `ActivityRecord` rows are written.

---

## 8. Security Boundaries & Transport Standards

1. **Zero Mobile Secrets:** No payment secrets (`FLW_SECRET_KEY`, `FLW_SECRET_HASH`), database URLs, or Gmail credentials exist in `packages/mobile`. Auth tokens reside strictly in `expo-secure-store`.
2. **HTTPS Enforcement & Security Headers (`packages/server/src/app.ts`):** Mounts `helmet()`, configures `trust proxy` (`TRUST_PROXY=1` behind Render TLS), and rejects non-HTTPS requests in production with `403 HTTPS_REQUIRED` (exempting internal `/healthz` and `/readyz` probes).
3. **CORS Configuration (`packages/server/src/app.ts:39`):** Currently mounts permissive `app.use(cors())` without a `CLIENT_URL` origin allowlist. Native Android mobile clients do not rely on browser CORS, but strict origin whitelisting is tracked as a pre-web-client hardening item (see [`SECURITY.md`](SECURITY.md) §6).
4. **Rate Limiting & Fail-Closed Guards:** Redis sliding-window rate limiters (`rateLimit.middleware.ts`) enforce `429 TOO_MANY_REQUESTS` limits with `failClosed` (`503`) support on sensitive auth routes.

---

## 9. Related Documentation

- [`README.md`](README.md) — Project overview, live cloud links, Beta APK download, local setup, and key decisions
- [`STATE.md`](STATE.md) — Client/server state architecture, entity lifecycles, offline behaviour, and source-of-truth matrix
- [`SECURITY.md`](SECURITY.md) — 10-threat security model, verified mitigations, and documented limitations
- [`SHARDING.md`](SHARDING.md) — Dual-shard routing algorithm, schema split, isolation evidence, and migration runbook
- [`LEARNING-LOG.md`](LEARNING-LOG.md) — 8 graduation interview Q&As and 5 engineering explain-back sections
- [`load-tests/REPORT.md`](load-tests/REPORT.md) — Measured 200-VU k6 load tests and Redis caching benchmark report
- [`docs/Rota_PRD_Revised_Build_Ready (1).md`](docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) — Authoritative Product Requirements Document
