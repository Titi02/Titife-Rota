# Rota — Phase P0.2: Sandbox Provisioning & Technical Spike Plan

| Document Metadata | Value |
| :--- | :--- |
| **Document** | `docs/P0_2_SANDBOX_AND_SPIKE_PLAN.md` |
| **Product** | Rota (Mobile Shift-Scheduling & Seat-Based Billing) |
| **Phase** | Phase P0.2 (Sandbox Setup, Technical Spikes & Pre-Implementation Gating) |
| **Selected Architecture** | **Render (API) + Neon (Dual PostgreSQL Shards) + Redis Cloud (Cache/Queue)** |
| **Budget Constraint** | **Strict $0.00 / month ongoing infrastructure budget** |
| **Authoritative Requirements** | [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) |
| **Reference Artifacts** | [`docs/verification.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/verification.md), [`docs/FREE_TIER_DEPLOYMENT_PLAN.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/FREE_TIER_DEPLOYMENT_PLAN.md), [`docs/HOSTING_OPTIONS_COMPARISON.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/HOSTING_OPTIONS_COMPARISON.md), and [`.env.example`](file:///c:/Users/USER/Desktop/Titife%20Rota/.env.example) |
| **Date Prepared** | 25 October 2026 |
| **Status** | **Approved Planning Blueprint** (Pre-Execution / Zero Deployment) |

---

## 1. Executive Summary & Gating Conditions

This document defines the operational blueprint for **Phase P0.2** of the Rota roadmap. Following the user's formal decision, the project adopts the **$0/month Multi-Provider Free Stack** (Render Free Web Service + Neon Free Serverless PostgreSQL + Redis Cloud Free Tier) for portfolio showcase and evaluator demonstration.

### Scope and Operating Boundaries
- **Strictly Planning and Specification:** This document specifies setup checklists, spike test procedures, pass/fail thresholds, and rollback/cleanup steps. In accordance with workspace instructions, **no external accounts have been created, no cloud resources provisioned, no credit cards entered, no dependencies installed, and no application code scaffolded**.
- **Empirical Validation Required:** While platform documentation confirms free allowances and quotas, technical compatibility remains an **untested hypothesis** until the six technical spikes detailed below are executed live.
- **Production PRD Preservation:** The production invariants defined in [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) remain the authoritative benchmark. Any demonstration compromises (such as worker co-location on Render and cold-start latencies) are explicitly documented and isolated.

---

## 2. Provider Account Setup & Configuration Checklist

The checklist below outlines the prerequisite account registrations and resource setups required prior to running live spikes. All selected services require **$0 payment and zero credit card input**.

| Provider | Service / Resource | Free Tier Limits & Quotas | Required Configuration & Settings | Billing Safeguard |
| :--- | :--- | :--- | :--- | :--- |
| **Render** | Public Web Service (`rota-api`) | 512 MB RAM, 0.1 vCPU, 750 free instance hours / month, 5 GB monthly egress. | • Environment: Node.js 20+ LTS<br>• Health Check Path: `/readyz`<br>• Auto-Deploy: Disabled during spikes<br>• Inactivity Spin-Down: 15 min (enabled by platform) | **No Credit Card Required.** Payment methods remain unconfigured. |
| **Neon** | PostgreSQL Project 0 (`rota-shard-0`) | 1 GB storage, 100 CU-hours / month, serverless pooled endpoints. | • Project Name: `rota-shard-0`<br>• Region: Match Render region (e.g., `us-east-1` / `ohio`)<br>• Branch: `main`<br>• Database: `neondb`<br>• Connection Pooling: Enabled (`-pooler`) | **No Credit Card Required.** Compute suspends if 100 CU-hours are exhausted; no overages billed. |
| **Neon** | PostgreSQL Project 1 (`rota-shard-1`) | 1 GB storage, 100 CU-hours / month, serverless pooled endpoints. | • Project Name: `rota-shard-1`<br>• Region: Same as Shard 0<br>• Branch: `main`<br>• Database: `neondb`<br>• Connection Pooling: Enabled (`-pooler`) | **No Credit Card Required.** Independent project quota. |
| **Redis Cloud** *(Redis Ltd.)* | Managed Redis Database | 30 MB memory limit, 30 concurrent connections, 100 ops/sec, 5 GB bandwidth. | • Plan: Fixed 30 MB Free Tier<br>• Security: Password protected, TLS enabled<br>• Eviction Policy: `noeviction`<br>• Protocol: `rediss://` persistent TCP | **No Credit Card Required.** Writes rejected on memory exhaustion; never auto-upgrades. |
| **Expo / EAS** | Mobile Build & Push Service | 15 free Android builds / calendar month (plus 15 iOS builds = 30 total across platforms; free local fallback via `eas build --platform android --local`), unlimited push notifications. | • Profile: `preview` / `development` in `eas.json`<br>• Android Package: `com.titife.rota`<br>• Build Type: Standalone `.apk`<br>• Queue Priority: Low-priority queue on free plan (45 min timeout) | **No Credit Card Required.** Local builds remain an unlimited zero-cost fallback. |
| **Google Firebase** | Cloud Messaging (FCM v1) | Free unlimited push notification delivery to Android handsets. | • Project Name: `rota-mobile-fcm`<br>• Config: `google-services.json` generated<br>• Key: FCM v1 Service Account private key JSON uploaded to EAS credentials | **100% Free Service.** No billing account attached. |
| **Flutterwave** | Payment Sandbox (API v3) | Unlimited test-mode transactions, simulated webhooks, mock card debits. | • Environment: Test Mode / Sandbox<br>• Keys: `FLWPUBK_TEST-...`, `FLWSECK_TEST-...`<br>• Webhook Secret: Configured secret hash verified via `verif-hash` | **100% Free Sandbox.** Fake test cards (`4242...`); no real funds transferred. |
| **Sentry** | Observability & Error Tracking | 5,000 errors / month, 10,000 performance transactions / month. | • Projects: `rota-backend` (Node.js/Express) and `rota-mobile` (React Native)<br>• Alerting: Rate limiting alerts enabled | **No Credit Card Required.** Ingestion drops if quota exceeded. |
| **Resend** | Transactional Email | 3,000 emails / month, 100 emails / day. | • Domain: Default sandbox testing (`onboarding@resend.dev`)<br>• Delivery: Restricted to developer account email address | **No Credit Card Required.** Evaluators use on-screen invite codes (`AR-18`). |

---

## 3. Technical Spike Execution Plan

Six targeted technical spikes must be executed sequentially to validate platform compatibility before application scaffolding begins.

---

### Spike 1: Neon Connectivity, Migrations, `btree_gist`, and Concurrent Shift Overlap

#### Objective
Verify that Neon serverless PostgreSQL:
1. Connects reliably using Prisma over pooled connection strings (`-pooler`).
2. Successfully applies custom SQL migrations to activate the `btree_gist` extension.
3. Enforces database-level exclusion constraints (`EXCLUDE USING gist`) to block concurrent overlapping shift creation for the same staff member (`FR-034`, `T-SHIFT-04`).

#### Prerequisites
- Neon Project `rota-shard-0` provisioned.
- Pooled (`DATABASE_URL_SHARD_0`) and direct (`DIRECT_URL_SHARD_0`) connection strings populated in `.env`.

#### Step-by-Step Procedure
1. Initialize an isolated Prisma test schema in a temporary scratch script:
   ```sql
   CREATE EXTENSION IF NOT EXISTS btree_gist;

   CREATE TABLE test_shifts (
     id TEXT PRIMARY KEY,
     team_id TEXT NOT NULL,
     staff_id TEXT NOT NULL,
     start_time TIMESTAMPTZ NOT NULL,
     end_time TIMESTAMPTZ NOT NULL,
     CONSTRAINT no_shift_overlap EXCLUDE USING gist (
       team_id WITH =,
       staff_id WITH =,
       tstzrange(start_time, end_time, '[)') WITH &&
     )
   );
   ```
2. Insert Baseline Shift: Staff member `staff_123` scheduled on Monday `09:00` to `17:00`.
3. Dispatch Concurrent Overlapping Shift: Attempt to insert `staff_123` on Monday `12:00` to `20:00`.
4. Dispatch Non-Overlapping Shift: Attempt to insert `staff_123` on Monday `17:00` to `22:00`.
5. Dispatch Different Staff Overlapping Shift: Insert `staff_456` on Monday `12:00` to `20:00`.

#### Expected Evidence & Output
- Baseline shift inserts successfully.
- Concurrent overlapping shift is **rejected by PostgreSQL with SQLSTATE `23P01` (`exclusion_violation`)**.
- Non-overlapping shift inserts successfully.
- Different staff shift on the same time slot inserts successfully.

#### Pass/Fail Criteria
- **PASS:**
  1. Custom migration `CREATE EXTENSION IF NOT EXISTS btree_gist;` executes successfully on Neon `neondb`.
  2. Baseline shift (`staff_123`, Monday `09:00`–`17:00`) inserts successfully.
  3. Concurrent overlapping shift (`staff_123`, Monday `12:00`–`20:00`) is rejected by PostgreSQL with SQLSTATE `23P01` (`exclusion_violation`).
  4. Non-overlapping shift (`staff_123`, Monday `17:00`–`22:00`) and different-staff shift (`staff_456`, Monday `12:00`–`20:00`) insert successfully.
- **FAIL:** Extension `btree_gist` fails to install, or overlapping shift for `staff_123` inserts without throwing SQL error `23P01`.

#### Free-Tier Constraints & Cleanup
- *Constraint:* Serverless connection drops if idle for 5 minutes. Spike script must set connection retry logic (`maxRetries: 3`).
- *Cleanup:* Execute `DROP TABLE IF EXISTS test_shifts;` and verify zero persistent artifacts.

---

### Spike 2: Two-Shard Routing, Dual Prisma Schemas, and Cross-Shard Isolation

#### Objective
Verify that Rota's shard routing function (`hash(team_id) % 2`) correctly routes database operations between two independent Neon projects (`rota-shard-0` and `rota-shard-1`), ensuring complete tenant isolation (`AR-69`, `NFR-017`).

#### Prerequisites
- Both Neon projects (`rota-shard-0` and `rota-shard-1`) provisioned and accessible.
- Connection strings configured in `.env`.

#### Step-by-Step Procedure
1. Create identical `teams` and `members` tables on both Neon shard databases.
2. Generate two team IDs:
   - Team A: `team_alpha` where `hash("team_alpha") % 2 === 0` (Routes to Shard 0).
   - Team B: `team_bravo` where `hash("team_bravo") % 2 === 1` (Routes to Shard 1).
3. Insert Team A into Shard 0; insert Team B into Shard 1.
4. Attempt Cross-Shard Query: Query Shard 1 for `team_alpha`.
5. Verify Append-Only Immutability Trigger:
   - Create `test_ledger` table on Shard 0 with trigger rejecting `UPDATE` and `DELETE` (`AR-54`).
   - Insert credit ledger row; attempt SQL `UPDATE` and `DELETE` statements.

#### Expected Evidence & Output
- Querying Shard 1 for Team A returns `null` / empty record (tenant isolation proven).
- Querying Shard 0 for Team A returns full record.
- `UPDATE` or `DELETE` on `test_ledger` throws SQL exception: `"BillingLedger is append-only. Updates and deletes are prohibited."`

#### Pass/Fail Criteria
- **PASS:**
  1. Hashing `team_alpha` (`hash % 2 === 0`) writes to Shard 0 (`ep-shard-0`); querying Shard 1 returns `null` / 0 rows (cross-shard isolation proven).
  2. Hashing `team_bravo` (`hash % 2 === 1`) writes to Shard 1 (`ep-shard-1`); querying Shard 0 returns `null` / 0 rows.
  3. PostgreSQL immutability trigger on `test_ledger` intercepts `UPDATE` and `DELETE` queries, raising SQL exception: `"BillingLedger is append-only. Updates and deletes are prohibited."`
- **FAIL:** Data written to Shard 0 appears in Shard 1, shard routing throws unhandled hash exceptions, or trigger fails to reject ledger mutations.

#### Free-Tier Constraints & Cleanup
- *Constraint:* Avoid holding open simultaneous connection pools across both shards to conserve Neon connection quotas.
- *Cleanup:* `DROP TABLE` on both shards.

---

### Spike 3: Redis Cloud Connectivity, BullMQ Queueing, Retries, and 30-Connection Ceiling

#### Objective
Verify that Redis Cloud Free Tier:
1. Accepts persistent TLS connections (`rediss://`) from BullMQ without timeouts.
2. Executes atomic Lua queue scripts, handles delayed jobs, and retries failed jobs with exponential backoff (`attempts: 3`).
3. Enforces aggressive memory pruning (`removeOnComplete: 20`, `removeOnFail: 50`) to remain strictly within the 30 MB memory limit.
4. Remains within the **30 concurrent connections** limit under multi-queue workloads.

#### Prerequisites
- Redis Cloud 30 MB database provisioned.
- `REDIS_URL` configured in `.env`.

#### Step-by-Step Procedure
1. Instantiate a BullMQ test queue (`test-queue`) with a singleton Redis connection.
2. Enqueue 50 test jobs with `{ removeOnComplete: 20, removeOnFail: 50 }`.
3. Process 30 successful jobs; force 20 jobs to fail and verify exponential backoff retries.
4. Inspect Redis memory and key counts via `INFO memory` and `DBSIZE`.
5. Measure concurrent active connections via `CLIENT LIST`.

#### Expected Evidence & Output
- Completed job count in Redis drops to exactly 20 (aggressive pruning verified).
- Failed jobs retry with backoff and move to Dead-Letter Queue (DLQ) state after 3 failures.
- Total concurrent connections does not exceed 5.
- Used memory remains $< 5\text{ MB}$.

#### Pass/Fail Criteria
- **PASS:**
  1. BullMQ successfully connects over persistent TLS (`rediss://`) and enqueues 50 jobs with 0 connection timeouts.
  2. 20 forced-failure jobs execute exponential backoff retries and transition to DLQ after exactly 3 attempts.
  3. Total active Redis connections reported by `CLIENT LIST` remains $\le 10$ (well under the 30-connection cap).
  4. Redis memory usage reported by `INFO memory` remains $< 5\text{ MB}$ (well under the 30 MB ceiling) with completed jobs pruned to exactly 20 (`removeOnComplete: 20`).
- **FAIL:** Redis throws OOM error, drops TLS connection, active connections exceed 30, or unpruned job artifacts consume $> 15\text{ MB}$.

#### Free-Tier Constraints & Cleanup
- *Constraint:* 100 ops/sec rate limit on Redis Cloud free tier. Concurrency must be capped at 5 workers.
- *Cleanup:* `FLUSHDB` on the test database.

---

### Spike 4: Render Cold Starts, Inactivity Lifecycle, and Embedded Worker Compromise

#### Objective
Measure Render free web service lifecycle behavior:
1. Quantify cold-start latency from idle state (15 minutes of inactivity).
2. Validate health check endpoint (`/readyz`) response during container spin-up.
3. Validate the **Embedded In-Process Worker Compromise**: verify that a BullMQ worker running within the Express process event loop processes queue jobs concurrently while handling incoming HTTP requests.

#### Prerequisites
- Render free web service deployed with test repository.
- `WORKER_EMBEDDED_MODE=true` configured in Render environment.

#### Step-by-Step Procedure
1. Deploy minimal Express API with `/readyz` health check and embedded BullMQ worker.
2. Allow service to idle for 20 minutes until Render puts the container to sleep.
3. Measure Wake-Up Latency: Issue HTTP `GET /readyz` from external monitoring client and record elapsed milliseconds until HTTP 200.
4. Concurrency Test: Issue 10 concurrent HTTP requests while worker processes 5 simulated background notification jobs in-process.

#### Expected Evidence & Output
- Cold start wake-up duration is measured and logged (projected: 35–50 seconds).
- Once awake, `/readyz` returns HTTP 200 in $< 100\text{ms}$.
- Embedded worker drains all 5 background jobs without crashing the Express server or dropping HTTP connections.

#### Pass/Fail Criteria
- **PASS:**
  1. Service cold-starts from idle sleep and returns HTTP 200 on `GET /readyz` in $\le 60\text{ seconds}$.
  2. Subsequent warm requests to `GET /readyz` return HTTP 200 in $< 200\text{ ms}$.
  3. Embedded in-process BullMQ worker successfully processes 5 simulated notification jobs concurrently with 10 incoming HTTP requests.
  4. Total Node.js process RSS memory reported by `process.memoryUsage()` remains $< 350\text{ MB}$ (safe headroom under Render's 512 MB ceiling).
- **FAIL:** Cold start exceeds 90 seconds, container crashes with Out-Of-Memory (OOM code 137), or HTTP requests drop during worker processing.

#### Free-Tier Constraints & Cleanup
- *Constraint:* 750 instance hours pool. Service must be permitted to sleep when not testing.
- *Cleanup:* Delete or pause the test service.

---

### Spike 5: Flutterwave Sandbox Checkout, Verification, and Integer-Cents Integrity

#### Objective
Verify Flutterwave API v3 zero-trust payment verification:
1. Initialize test checkout via `POST /v3/payments`.
2. Process mock card debit using test card numbers.
3. Perform server-side transaction verification via `GET /v3/transactions/{id}/verify`.
4. Validate integer-cents parsing via decimal-string decomposition (`"12.00"` $\to 1200$ cents).
5. Verify underpayment rejection (`AMOUNT_MISMATCH_UNDERPAYMENT`) and overpayment hold (`AMOUNT_MISMATCH_OVERPAYMENT`).
6. Validate webhook signature authentication (`verif-hash`) using constant-time comparison (`crypto.timingSafeEqual`).
7. **Evaluate `OQ-02`:** Attempt recurring card debit in sandbox via `POST /v3/tokenized-charges` using saved card token.

#### Prerequisites
- Flutterwave sandbox account active.
- `FLW_SECRET_KEY`, `FLW_PUBLIC_KEY`, and `FLW_SECRET_HASH` configured in `.env`.

#### Step-by-Step Procedure
1. Create payment attempt for 5 seats ($12.00 = 1200 cents).
2. Generate Flutterwave hosted checkout link.
3. Simulate customer payment in Flutterwave sandbox interface.
4. Dispatch verification query: `GET /v3/transactions/{transaction_id}/verify`.
5. Execute decimal-string parsing and verify `actualCents === 1200`.
6. Test Signature: Post mock webhook payload with valid `verif-hash` header; verify acceptance. Post with invalid hash; verify HTTP 401 rejection.
7. Tokenized Charge Test (`OQ-02`): Extract card token from verification response and dispatch `POST /v3/tokenized-charges` for renewal amount ($12.00).

#### Expected Evidence & Output
- Server verification returns `status: "successful"` with matching `tx_ref`.
- Amount decomposes to exactly `1200` integer cents without floating-point errors.
- Invalid webhook hash is rejected with HTTP 401.
- Tokenized charge outcome is documented (passes or fails with specific sandbox error code, resolving `OQ-02`).

#### Pass/Fail Criteria
- **PASS:**
  1. `POST /v3/payments` generates a valid sandbox checkout URL.
  2. Server verification via `GET /v3/transactions/{transaction_id}/verify` returns `status: "successful"` with matching `tx_ref`.
  3. Decimal-string decomposition accurately parses `"12.00"` to integer `1200` cents (`amountCents === 1200`).
  4. Underpayment simulation triggers `AMOUNT_MISMATCH_UNDERPAYMENT` and rejects activation.
  5. Constant-time hash check (`crypto.timingSafeEqual`) accepts valid `verif-hash` header and rejects invalid hash with HTTP 401.
  6. Tokenized charge via `POST /v3/tokenized-charges` yields a definitive test outcome (either HTTP 200 success or documented sandbox error code, resolving `OQ-02`).
- **FAIL:** Verification trusts unverified client redirects, floating-point arithmetic is introduced, or forged webhook signatures are accepted.

#### Free-Tier Constraints & Cleanup
- *Constraint:* Sandbox transactions only. No live merchant fees.
- *Cleanup:* Test records recorded in test database only.

---

### Spike 6: Android EAS Development Build and Remote Push Receipt Verification

#### Objective
Verify remote push notifications on physical Android hardware:
1. Generate a standalone Android `.apk` via EAS Build free tier (`expo-dev-client`).
2. Sideload `.apk` onto physical Android device and obtain genuine `ExpoPushToken`.
3. Dispatch notification ticket from backend worker to `https://exp.host/--/api/v2/push/send`.
4. Poll delivery receipts via `/--/api/v2/push/getReceipts` (15-minute delayed job).
5. Simulate `DeviceNotRegistered` response and verify database token deletion (`AR-61`).

#### Prerequisites
- Google Firebase project created with `google-services.json`.
- FCM v1 service account JSON key uploaded to Expo via `eas credentials`.
- Physical Android smartphone connected.

#### Step-by-Step Procedure
1. Run EAS Build: `eas build --profile preview --platform android`.
2. Download and install generated `.apk` on physical Android device.
3. Launch app, grant notification permission, and send token via `POST /devices`.
4. Backend worker dispatches push notification payload with routing keys (`shift_id`, `team_id`).
5. Confirm device receives OS status bar notification.
6. Worker polls Expo receipt endpoint and verifies `receipt.status === "ok"`.
7. Uninstall app from device; dispatch subsequent notification; poll receipts and verify `DeviceNotRegistered` triggers automatic token deletion from the database repository.

#### Expected Evidence & Output
- Physical handset displays native notification banner and chime.
- Expo push ticket returns `status: "ok"`.
- Token cleanup repository deletes invalid device token upon `DeviceNotRegistered` error.

#### Pass/Fail Criteria
- **PASS:**
  1. Standalone `.apk` successfully builds via EAS Free Tier ($\le 1$ of 15 monthly Android cloud builds) or local build fallback (`eas build --platform android --local`).
  2. Physical Android handset receives native status bar notification banner within 10 seconds of backend dispatch.
  3. Expo push ticket returns `status: "ok"`.
  4. Delayed receipt polling (15-minute receipt job) confirms delivery with `receipt.status === "ok"`.
  5. Simulated or genuine `DeviceNotRegistered` error triggers automatic deletion of device token from database repository (`AR-61`).
- **FAIL:** EAS build fails due to configuration errors, notification is never received on hardware, or invalid tokens remain in database after receipt error.

#### Free-Tier Constraints & Cleanup
- *Constraint:* Free tier allocates 15 Android cloud builds per calendar month. Only 1 preview build is generated for the spike; if cloud build capacity is ever exhausted, unlimited local builds via `eas build --platform android --local` provide a zero-cost fallback.
- *Cleanup:* Remove test device registration from database.

---

## 4. Architecture Status Matrix: Facts vs. Assumptions vs. Compromises

| Architectural Area | Selected Free Strategy | Documented Platform Fact | Untested Assumption (Pending Spike) | Demonstration Compromise Against PRD |
| :--- | :--- | :--- | :--- | :--- |
| **Database Sharding** | Neon Dual Projects (`rota-shard-0`, `rota-shard-1`) | Neon permits 100 free projects with 1 GB storage each. | Serverless connection pooling handles dual Prisma clients without connection pool starvation. | **None:** Sharding is 100% physically isolated across two Neon projects (`AR-69`). |
| **Shift Overlap Constraints** | PostgreSQL `btree_gist` extension | Neon natively bundles and supports `btree_gist` on free tier. | Exclusion constraint triggers error `23P01` on concurrent API requests. | **None:** Database constraint enforcement is completely real (`FR-034`). |
| **Background Processing** | Embedded In-Process BullMQ Worker on Render | Render charges $7/mo for background workers; free workers prohibited. | Express event loop can process BullMQ queue jobs without lagging HTTP requests. | **Compromised:** Worker is co-located in API process (`AR-14` violation on cloud). Full process isolation demonstrated locally. |
| **API Latency & Uptime** | Render Free Web Service (512 MB) | Service spins down after 15 min idle; wakes in 35–50s; 750 free hours/mo. | Memory footprint stays below 512 MB with API + worker running concurrently. | **Compromised:** Cold start latency violates sub-500ms P95 latency (`NFR-001`). Warm latency $< 150\text{ms}$. |
| **Redis Cache / Queue** | Redis Cloud Free Tier (30 MB fixed) | Persistent TLS connection with 30 connections and zero per-command charges. | BullMQ aggressive job pruning prevents 30 MB memory exhaustion. | **Conditional:** Memory ceiling requires strict job deletion (`removeOnComplete: 20`). |
| **Mobile Build & Push** | EAS Build Free Tier + Firebase FCM v1 | EAS provides 15 free Android cloud builds/mo (with unlimited local build fallback); Expo Push Service is free. | Physical Android handset receives background notifications in standalone `.apk`. | **Compromised:** iOS push testing excluded due to $99/yr Apple fee (Android designated target per PRD Sec 22). |

---

## 5. Register of Unresolved PRD Questions & Preserved Product Decisions

In accordance with workspace rules, all open questions from PRD Section 21 are preserved without unilateral alteration:

1. **`OQ-02` (Payment Currency & Recurring Debits):**
   - *Status:* **UNRESOLVED (TEST ACCOUNT PENDING)**.
   - *Preserved Rule:* Catalogue prices remain strictly integer USD cents (`NFR-011`). Spike 5 will empirically test whether the sandbox merchant account can execute recurring token charges in USD via `POST /v3/tokenized-charges`. If unsupported, the fallback is hosted checkout renewal links (`R-02`), subject to user approval.
2. **`OQ-03` (Day 2 Billing Warning Quiet Hours Bypass):**
   - *Status:* **OPEN (PRESERVED)**.
   - *Preserved Rule:* The default baseline respects user quiet hours (`QUIET_HOURS_DAY2_WARNING_BYPASS=false`). The bypass policy remains an open product decision.
3. **`OQ-05` (Grace Period Duration):**
   - *Status:* **DOCUMENTED SOURCE DISCREPANCY**.
   - *Preserved Rule:* The task brief mandates a 3-day grace period (`BR-01`), while PRD Section 21 line 3137 lists it as proposed. The planned implementation enforces 3 days; the PRD source text discrepancy is preserved without silent modification.
4. **`OQ-06` (Owner / Manager Seat Occupancy Counting):**
   - *Status:* **OPEN (PRESERVED)**.
   - *Preserved Rule:* Configurable environment toggle `OWNER_COUNTS_AS_SEAT` is maintained in `.env.example` alongside explicit toggles for `OQ-03`, `OQ-07`, and `OQ-08`.
5. **`OQ-07` (Brand-New Team Pre-Payment State):**
   - *Status:* **OPEN (PRESERVED)**.
   - *Preserved Rule:* Baseline retains restriction to billing screens until first payment, pending user review.
6. **`OQ-08` (Shift-Swap Exchange Model):**
   - *Status:* **PROVISIONAL BASELINE**.
   - *Preserved Rule:* Manager approval is confirmed (`AR-21`). One-way colleague takeover is a provisional baseline; transfer mechanics remain architecturally decoupled so two-way trades can be supported if confirmed.

---

## 6. Execution Order & Next Step Gating

The technical spikes must be executed in the following strict dependency sequence during Phase P0.2:

```
┌────────────────────────────────────────────────────────────────────────┐
│                   PHASE P0.2 SPIKE EXECUTION ORDER                     │
├────────────────────────────────────────────────────────────────────────┤
│ 1. SPIKE 1: Neon Single-Shard, btree_gist & Shift Overlap Constraint   │
│       │                                                                │
│       ▼                                                                │
│ 2. SPIKE 2: Neon Two-Shard Routing (hash % 2) & Tenant Isolation       │
│       │                                                                │
│       ▼                                                                │
│ 3. SPIKE 3: Redis Cloud TLS, BullMQ Queueing & Memory Pruning          │
│       │                                                                │
│       ▼                                                                │
│ 4. SPIKE 4: Render Cold Start, Inactivity & Embedded Worker Test       │
│       │                                                                │
│       ▼                                                                │
│ 5. SPIKE 5: Flutterwave Sandbox Checkout, Verification & OQ-02 Debit   │
│       │                                                                │
│       ▼                                                                │
│ 6. SPIKE 6: EAS Android Build (.apk) & Remote Push Notification Receipt│
└────────────────────────────────────────────────────────────────────────┘
```

**Exit Gate Criteria for Phase P0.2:**
- All 6 spikes must yield documented pass evidence recorded in `docs/verification.md`.
- `OQ-02` sandbox charging capability must be empirically verified.
- User review and approval must be granted before advancing to Phase P1 (Backend Foundation).

*Phase P0.2 planning is complete. Awaiting user review before any accounts are created or spikes executed.*
