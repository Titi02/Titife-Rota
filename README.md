# Rota — Mobile Shift Scheduling & Seat-Based Billing

**Rota** is a mobile-first shift-scheduling, shift-swap, and seat-based subscription billing platform engineered for small frontline teams such as restaurants, clinics, and retail stores. Built as a TypeScript monorepo (`packages/shared`, `packages/server`, `packages/mobile`), Rota combines an Expo React Native mobile client with a horizontally sharded PostgreSQL backend, Redis/BullMQ background processing, and an integer-cent, append-only billing ledger.

---

## Live Cloud Beta & Release Artifacts

| Artifact | Link / Details |
| :--- | :--- |
| **Android Beta APK (Build 4, `versionCode: 4`, 21.22 MB)** | [Download Rota Beta APK (EAS)](https://expo.dev/artifacts/eas/A5gOJZGBAhKHHj88uLCtbKeep11_eMy1juedt9P_FMI.apk) *(built from `feature/mobile-redesign-v2`; EAS artifact links expire after 14 days)* |
| **Deployed Cloud API (Render Frankfurt)** | https://rota-api-xqu4.onrender.com |
| **Health Probe (`GET /healthz`)** | https://rota-api-xqu4.onrender.com/healthz |
| **Readiness Probe (`GET /readyz`)** | https://rota-api-xqu4.onrender.com/readyz *(verifies Directory, Shard 0, Shard 1, and Redis)* |
| **3-Minute Demo Video** | [Watch Rota Demo](https://drive.google.com/file/d/1u_80BEjK-SaL1gJRo4Z4_a4_PWo1hZuc/view?usp=sharing) |

### App Screenshots (Android Beta Build 4)

Captured directly from the live Rota Android Beta APK (`versionCode: 4`) connected to the deployed Render + Neon cloud backend.

#### Getting Started

| Sign In |
| :---: |
| <img src="docs/assets/rota-login.png" alt="Rota Sign In screen" width="240" /> |
| Email/password sign-in with Google OAuth option and password recovery. |

#### Schedule Management

| Day View | Week View | Shift Details |
| :---: | :---: | :---: |
| <img src="docs/assets/rota-schedule-day.png" alt="Schedule Day view" width="230" /> | <img src="docs/assets/rota-schedule-week.png" alt="Schedule Week view" width="230" /> | <img src="docs/assets/rota-shift-details.png" alt="Shift details screen" width="230" /> |
| Daily shift breakdown with active status and date strip. | Compact weekly agenda with shift/hour stats and status pills. | Shift times in UTC, duration summary, and assignee details. |

#### Shift Swaps

| Request Shift Swap | Swap Approved Timeline |
| :---: | :---: |
| <img src="docs/assets/rota-swap-request.png" alt="Request shift swap screen" width="240" /> | <img src="docs/assets/rota-swap-approval.png" alt="Approved shift swap details" width="240" /> |
| Select a replacement colleague and submit a one-way takeover request. | Complete audit trail across request, colleague acceptance, and manager approval. |

#### Team Management

| Team Members & Invitations |
| :---: |
| <img src="docs/assets/rota-team.png" alt="Team members and seat capacity screen" width="240" /> |
| Role badges, live seat commitment bar, member search, and Invites tab. |

#### Billing & Settings

| Billing & Immutable Ledger | Notifications & Quiet Hours |
| :---: | :---: |
| <img src="docs/assets/rota-billing.png" alt="Billing and subscription ledger screen" width="240" /> | <img src="docs/assets/rota-quiet-hours.png" alt="Notifications and Quiet Hours settings" width="240" /> |
| Active plan, seat usage, and append-only proration and period charge ledger. | Per-event alert toggles and overnight recipient-timezone Quiet Hours controls. |

---

## 1. Problem Rota Solves

Small frontline teams (restaurants, medical clinics, retail shops) commonly coordinate shift schedules across spreadsheets and group chats. That informal workflow breaks down quickly:

- **Double-booking and schedule conflicts:** Concurrent edits or overlapping shifts cause staffing errors that are only discovered on shift day.
- **Unstructured shift swaps:** Colleagues trade shifts informally in chat threads without manager visibility, approval trails, or overlap verification.
- **Role and multi-team boundary leaks:** Owners, Managers, and Staff need distinct permissions across workspaces without exposing one business's roster to another.
- **Opaque seat-based billing:** Growing teams add and remove staff mid-month and need predictable, auditable per-seat pricing rather than error-prone manual invoicing.

Rota solves these problems with database-enforced overlap prevention, a two-step shift-swap approval workflow, strict tenant-isolated RBAC, and exact integer-cent subscription proration backed by an immutable PostgreSQL ledger.

---

## 2. Implemented Features

- **Authentication & Account Security:** Email/password registration with Argon2id hashing and unified 10–128 character complexity policy, email verification OTPs, password reset, rotating opaque refresh tokens stored as SHA-256 hashes with reuse family revocation, optional Google Sign-In (`POST /v1/auth/google`), and `expo-secure-store` hardware-backed token storage on mobile.
- **Workspaces, Roles & Invitations:** Multi-team membership with strict Owner, Manager, and Staff RBAC; email and shareable-link invitations with deep-link routing (`/i#<token>`), seat-capacity enforcement, and invitation revocation.
- **Shift Scheduling:** Timezone-aware shift creation, editing, soft deletion, overlap prevention via PostgreSQL exclusion constraints (`btree_gist`), overnight shift visibility across calendar days, compact Day/Week/Month/Upcoming views, optimistic concurrency (`version`), and read-only offline upcoming-shift viewing.
- **Shift Swaps:** One-way colleague takeover workflow with Manager/Owner approval, state-machine validation, overlap checks at approval time, optimistic mobile updates with rollback, and audit activity logs.
- **Seat-Based Billing & Immutable Ledger:** Three subscription tiers (Starter `$20/mo`, Team `$50/mo`, Business `$120/mo`), extra seats, integer-cent proration quotes, scheduled downgrades with immediate seat-capacity caps (`FR-094a`), zero-amount credit-covered renewals (`T-PAY-04`), 3-day grace period before team restriction (`BR-01`), Flutterwave API v3 hosted checkout in **test mode**, zero-trust server-side transaction verification, and an append-only PostgreSQL billing ledger protected by immutability triggers and the least-privilege `rota_app` role.
- **Push Notifications & Quiet Hours:** BullMQ-backed notification dispatch via Expo Push / Firebase FCM v1, recipient-timezone Quiet Hours deferral with urgent bypass (`FR-117`), `FOR UPDATE SKIP LOCKED` outbox lease recovery, and transactional email delivery via Gmail API over HTTPS (`:443`).

---

## 3. Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Mobile Client** | React Native, Expo (EAS Android build), TanStack Query, Zustand, FlashList, `expo-secure-store` |
| **Backend API** | Node.js (v22), Express, TypeScript, Zod request validation |
| **Database** | PostgreSQL with Prisma (1 Global Directory DB + 2 Team Shards partitioned by `MD5(teamId)[0..3] % 2`) |
| **Cache, Locks & Queues** | Redis + BullMQ |
| **Payments** | Flutterwave API v3 (**Test Mode Only**) |
| **Email & Push** | Gmail API over HTTPS (`:443`), Expo Push / Firebase FCM v1 |
| **Testing & Load** | Vitest, k6 |

---

## 4. Architecture Summary

Rota separates global user identity from horizontally partitioned team data across **three Neon PostgreSQL databases** (one Global Directory + Shard 0 + Shard 1), pairs the Express API with an embedded BullMQ worker (`WORKER_EMBEDDED_MODE=true` on Render Free) backed by Redis, and keeps the mobile client fast via TanStack Query, Zustand, and `expo-secure-store`.

```mermaid
flowchart TD
    subgraph Mobile["Mobile Client (Expo React Native)"]
        UI["Screens & Compact Schedule UI"]
        State["TanStack Query + Zustand + Contexts"]
        Secure["expo-secure-store (Tokens + Offline Shifts)"]
        UI --> State
        State --> Secure
    end

    subgraph Backend["Render Cloud API & Embedded Worker (Node.js 22 / Express)"]
        MW["Helmet, HTTPS Guard, RateLimit, Auth, Zod"]
        Router["Stateless Shard Router (MD5 teamId % 2)"]
        Services["Domain Services (Auth, Shifts, Swaps, Billing, Activity)"]
        Worker["Embedded BullMQ Workers + Outbox Sweeper"]
        MW --> Router --> Services
    end

    subgraph Data["Neon PostgreSQL & Redis Cloud"]
        DirDB[("Directory DB (Users, Tokens, Devices, Webhooks)")]
        Shard0[("Shard 0 (rota_app: Teams, Shifts, Swaps, Billing, Ledger)")]
        Shard1[("Shard 1 (rota_app: Teams, Shifts, Swaps, Billing, Ledger)")]
        Redis[("Redis (Activity Cache, Rate Limits, BullMQ Queues)")]
    end

    subgraph External["External Services"]
        FLW["Flutterwave API v3 (Test Mode)"]
        Expo["Expo Push / Firebase FCM v1"]
        Gmail["Gmail API (HTTPS :443)"]
    end

    Mobile <-->|"HTTPS REST API"| Backend
    Services <--> DirDB
    Services <--> Shard0
    Services <--> Shard1
    Services <--> Redis
    Services -->|"Zero-Trust Verify"| FLW
    Services -->|"Direct OTP Email (HTTPS)"| Gmail
    Worker <--> Redis
    Worker <--> DirDB
    Worker <--> Shard0
    Worker <--> Shard1
    Worker --> Expo
```

For full architectural details, see [`ARCHITECTURE.md`](ARCHITECTURE.md), [`STATE.md`](STATE.md), [`SECURITY.md`](SECURITY.md), [`SHARDING.md`](SHARDING.md), [`LEARNING-LOG.md`](LEARNING-LOG.md), and [`load-tests/REPORT.md`](load-tests/REPORT.md).

---

## 5. Key Engineering Decisions

1. **Cursor-Based Activity Pagination:** [`ActivityService`](packages/server/src/modules/activity/activity.service.ts) paginates team activity feeds by `(createdAt DESC, id DESC)` using composite index `activity_team_created_id_idx` and `limit + 1` lookahead instead of `OFFSET`. This prevents duplicate/skipped items during live writes and avoids `O(N)` deep-offset scans across 10,000+ records (verified at `0.669 ms`–`4.207 ms` in [`load-tests/REPORT.md`](load-tests/REPORT.md)).
2. **Team-Based Horizontal Sharding:** All team-scoped tables route deterministically across two PostgreSQL shards via `MD5(teamId.trim().toLowerCase())[0..3] % 2` ([`packages/shared/src/router.ts`](packages/shared/src/router.ts)), while global identity and session tables stay in the Directory database. Keeping all of a team's data on one shard avoids cross-shard JOINs and distributed transactions while providing physical tenant isolation ([`SHARDING.md`](SHARDING.md)).
3. **Integer-Minor-Unit Billing & Immutable Ledger:** All subscription prices and mid-cycle proration quotes are calculated strictly in integer USD cents (`amountCents`) using `Math.floor` ([`proration.engine.ts`](packages/server/src/modules/billing/proration.engine.ts)). Payments require server-side Flutterwave verification (`GET /v3/transactions/{id}/verify`) under durable claim locks, and all financial events append to `"LedgerEntry"` protected by PostgreSQL `BEFORE UPDATE/DELETE/TRUNCATE` triggers and the least-privilege `rota_app` database role.
4. **Database-Enforced Shift Overlap Prevention:** Active shift overlaps for the same assignee are prevented at the PostgreSQL storage layer via a `btree_gist` exclusion constraint (`no_overlapping_active_shifts` where `deletedAt IS NULL`), eliminating race conditions that application-only checks can miss under concurrent requests (`shift-concurrency.test.ts`).
5. **Transactional Outbox & Background Notification Processing:** Instead of calling Expo Push inside HTTP request handlers, Rota persists `NotificationLog` rows in PostgreSQL and dispatches them asynchronously via BullMQ workers using atomic `FOR UPDATE SKIP LOCKED` claims, 30-second leases, recipient-timezone Quiet Hours deferral, exponential retries (max 5), and `OutboxRecoverySweeper` crash recovery.

---

## 6. Repository Structure & Documentation

```text
.
├── packages/
│   ├── shared/           # Shared integer-money helpers, shard router, validation schemas, types
│   ├── server/           # Express API, Prisma directory & shard schemas, BullMQ workers, scripts
│   └── mobile/           # Expo React Native client (screens, navigation, design system, tests)
├── load-tests/
│   ├── README.md         # k6 200-VU load-testing runbook
│   ├── REPORT.md         # Measured 200-VU uncached vs. Redis-cached benchmark report
│   └── scenarios/        # k6 activity-feed and mixed-workload scenarios
├── docs/
│   ├── Rota_PRD_Revised_Build_Ready (1).md   # Authoritative Product Requirements Document
│   └── ROTA_DESIGN_SYSTEM.md                 # Mobile UI design system reference
├── ARCHITECTURE.md       # System architecture & component flows
├── STATE.md              # Client/server state architecture, lifecycles & synchronisation
├── SECURITY.md           # Threat model (10 threats) & verified mitigations
├── SHARDING.md           # Dual-shard PostgreSQL routing & migration runbook
├── LEARNING-LOG.md       # 8 graduation interview Q&As & 5 engineering explain-backs
├── AGENTS.md             # Engineering principles & non-negotiable invariants
├── LICENSE               # MIT License
├── render.yaml           # Render Free Blueprint configuration
└── .env.example          # Environment variable template (placeholders only)
```

---

## 7. Local Setup

### Prerequisites
- Node.js 22+ and npm 10+
- PostgreSQL 15+ (with `btree_gist` extension available)
- Redis 7+ (configured with `maxmemory-policy noeviction` for BullMQ)

### Install & Run
1. Install workspace dependencies:
   ```bash
   npm ci
   ```
2. Copy `.env.example` to `.env` and populate local values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. Generate Prisma clients, apply migrations across Directory + Shard 0 + Shard 1, and optionally seed local development data:
   ```bash
   npm run --workspace=@rota/server prisma:generate
   npm run --workspace=@rota/server db:migrate:deploy:all
   npm run --workspace=@rota/server db:seed:dev
   ```
4. Start the backend API (and optional standalone worker when `WORKER_EMBEDDED_MODE=false`):
   ```bash
   npm run --workspace=@rota/server dev
   npm run --workspace=@rota/server worker:dev
   ```
5. Start the mobile client:
   ```bash
   npm run start
   ```

---

## 8. Environment Variables (Names Only)

Never commit real secrets. All values below are configured via local `.env` or Render Dashboard environment variables:

- **Server & Runtime:** `NODE_ENV`, `PORT`, `TRUST_PROXY`, `PUBLIC_APP_URL`, `API_BASE_URL`, `CLIENT_URL`, `WORKER_EMBEDDED_MODE`, `DATABASE_POOL_SIZE`, `ARGON2_MAX_CONCURRENCY`, `BULLMQ_COMPACT_RETENTION`, `REDIS_CONNECT_TIMEOUT_MS`, `REDIS_COMMAND_TIMEOUT_MS`
- **Authentication & Security:** `JWT_SECRET`, `ACCESS_TOKEN_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN`, `AUTH_OTP_PEPPER`, `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_CLIENT_ID`
- **PostgreSQL (Runtime):** `DIRECTORY_DATABASE_URL`, `SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`, `SHARD_DATABASE_URL`
- **PostgreSQL (Separated Migration Owner Role, optional):** `MIGRATION_DIRECTORY_DATABASE_URL`, `MIGRATION_SHARD_0_DATABASE_URL`, `MIGRATION_SHARD_1_DATABASE_URL`
- **Redis & BullMQ:** `REDIS_URL`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`
- **Payments (Flutterwave API v3 Test Mode):** `FLW_PUBLIC_KEY`, `FLW_SECRET_KEY`, `FLW_ENCRYPTION_KEY`, `FLW_SECRET_HASH`
- **Transactional Email (Gmail API over HTTPS):** `EMAIL_PROVIDER`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER_ADDRESS`, `EMAIL_SEND_TIMEOUT_MS`
- **Push Notifications & Mobile Build:** `EXPO_PROJECT_ID`, `EXPO_ACCESS_TOKEN` (optional), `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`
- **Product Policy Flags:** `OWNER_COUNTS_AS_SEAT`, `QUIET_HOURS_DAY2_WARNING_BYPASS`, `INITIAL_TEAM_ACCESS_STATE`, `SWAP_EXCHANGE_MODEL`

---

## 9. Build, Migration & Testing Commands

```bash
# Typecheck all workspaces (shared, server, mobile)
npm run typecheck

# Full production build (Prisma generate + TypeScript build + generated client copy)
npm run build

# Run all default non-live automated tests (shared, server, mobile)
npm test

# Run individual workspace suites
npx vitest run packages/shared
npx vitest run packages/server
npm test --workspace=@rota/mobile

# Database migrations & status across Directory + Shard 0 + Shard 1
npm run --workspace=@rota/server db:migrate:deploy:all
npm run --workspace=@rota/server db:migrate:status

# Seed 10,000 activity records for local load testing (dry-run preview)
ALLOW_DEV_SEED=true npx tsx packages/server/scripts/seed-activity.ts --team-id=<uuid> --dry-run
```

> **Live PostgreSQL & Redis Integration Suites:** Destructive live integration suites under `packages/server/src/__tests__/integration/` and `packages/server/src/__tests__/shift-concurrency.test.ts` are excluded from `npm test` and gated behind explicit environment flags (`RUN_LIVE_INTEGRATION_TESTS`, `RUN_LIVE_LEDGER_TESTS`, etc.) with fail-closed local disposable database guards.

---

## 10. Known Limitations & Test-Mode Restrictions

- **Flutterwave Test Mode Only:** Rota is configured exclusively for Flutterwave API v3 test mode. Production startup rejects non-`TEST` Flutterwave keys and requires a non-empty `FLW_SECRET_HASH` when Flutterwave is enabled. No real money is charged.
- **Owner-Initiated Paid Renewals (`OQ-02`):** Automated recurring card debits via saved tokens are not enabled in this test-mode build. Paid renewals enter a 3-day grace period (`PAST_DUE`) at period end and are settled via Owner-initiated hosted checkout (`retryPayment`). Renewals fully covered by existing billing credit settle automatically with zero provider calls (`T-PAY-04`).
- **Free-Tier Cloud Hosting Constraints:** The cloud beta runs on Render Free (512 MB RAM, cold starts after idle sleep, embedded BullMQ worker), Neon Free PostgreSQL (both shards running under the least-privilege `rota_app` role with PostgreSQL ledger immutability triggers active), and Redis Cloud Essentials 30 MB (`noeviction`, non-TLS on the current free tier; OTP registration emails bypass non-TLS Redis and send directly over HTTPS Gmail API).
- **Offline Read-Only Mode:** Mobile caches upcoming shifts in `expo-secure-store` for offline viewing with a 24-hour staleness warning, but offline mutation queues are not supported in v1.

---

## 11. Next Steps / Future Improvements

The following items are **not yet implemented** and represent planned post-MVP improvements:

- **Permanent APK Distribution & OTA Updates:** Host release APKs as permanent GitHub Release assets and configure `expo-updates` (`runtimeVersion`, `updates.url`, `eas.json` channels) for over-the-air JS fixes.
- **Commercial Infrastructure Hardening:** Upgrade to an always-on Render plan with a dedicated standalone BullMQ worker service, TLS-enabled Redis (`rediss://`), strict `CLIENT_URL` CORS allowlisting for web clients, and explicit production rejection of default `AUTH_OTP_PEPPER`.
- **Observability & CI/CD:** Integrate Sentry SDK with PII scrubbing on server and mobile, and add GitHub Actions CI workflows running `npm run typecheck`, `npm test`, and dependency audits on every pull request.
- **Horizontal Scaling Beyond 2 Shards:** Introduce consistent hashing or a Directory `team_shard_map` table to support adding shards and isolating high-volume ("hot") teams without bulk modulo remapping.
- **Two-Way Shift Trades & Offline Write Outbox:** Expand shift swaps beyond one-way colleague takeovers (`OQ-08`) and evaluate conflict-safe offline mutation queuing if required by frontline teams.
- **Commercial App Store Billing Strategy:** Align checkout flow with Apple App Store / Google Play policies (see Section 12 below) before public store submission.

---

## 12. App Store Billing & In-App Purchase Considerations (PRD Section 9.11 / AR-08)

> **Policy Verification Notice (`[UNVERIFIED]`):** Apple App Store Review Guidelines (Section 3.1) and Google Play Payments Policy evolve frequently and include jurisdiction-specific rulings (e.g., EU, US, South Korea, Japan). The summary below reflects general engineering considerations only and **must be verified against current official Apple and Google policy text and legal counsel before any commercial store submission**. Rota does **not** claim current Apple App Store or Google Play billing compliance.

### 12.1 Classification of Rota's Subscription
- **Digital Software Subscription:** Unlike physical goods or in-person real-world services, Rota sells a SaaS shift-scheduling subscription unlocked inside a mobile app. Under general Apple and Google rules `[UNVERIFIED]`, digital features and subscriptions purchased inside a mobile app are typically classified as digital goods subject to platform in-app purchase (IAP) rules, even for B2B small-team software, unless an explicit exemption applies (such as a multi-platform / "reader" / enterprise web-only billing model where no purchase flow or pricing is initiated inside the mobile app).

### 12.2 Distribution & Billing Options
1. **Native Store Billing (StoreKit 2 / Google Play Billing):**
   - *Pros:* Standard path for consumer mobile subscriptions on the Apple App Store and Google Play Store.
   - *Cons:* Store billing models are poorly suited to dynamic per-seat SaaS pricing (e.g., `base plan + N extra seats`), mid-cycle integer-cent proration, immediate seat-reduction credits, and multi-owner team transfer. Managing arbitrary seat counts requires pre-defining many SKU tiers or consumables and reconciling store receipts against Rota's double-entry ledger.
2. **Web-Only Billing with Read-Only Mobile Entitlements:**
   - *Pros:* Preserves Flutterwave/Stripe per-seat checkout, exact integer-cent proration, and Rota's existing double-entry ledger without store SKU fragmentation; avoids store commission fees on web-originated B2B subscriptions (subject to store anti-steering rules `[UNVERIFIED]`).
   - *Cons:* Owners cannot complete new checkouts inside the mobile app; onboarding friction increases unless web sign-up is the primary Owner flow.
3. **Region-Specific External Link-Out / Alternative Billing Programs:**
   - *Pros:* Certain jurisdictions allow external payment links or user-choice billing programs `[UNVERIFIED]`.
   - *Cons:* Requires per-region entitlement approvals, specific disclosure sheets, server-side transaction reporting APIs, and still incurs reduced platform commission fees in many programs `[UNVERIFIED]`.

### 12.3 Fees & App Review Risk
- **Platform Fees:** Native IAP commissions are typically 15%–30% depending on program eligibility (e.g., Small Business Program `[UNVERIFIED]`), compared to standard payment processor fees (~2%–4%).
- **Review Rejection Risk:** Submitting a mobile binary to the Apple App Store or Google Play Store that opens an external hosted checkout (such as Flutterwave) directly from an in-app "Upgrade" button without qualifying under an approved external-link entitlement or enterprise distribution exemption carries a high risk of store review rejection `[UNVERIFIED]`.

### 12.4 Required Codebase Changes for Store Distribution
Depending on the chosen commercial strategy, Rota's codebase would require:
- **If choosing Web-Only Billing:** Hide checkout/plan-purchase buttons (`PlanPickerScreen`, `CheckoutReturnScreen`, `retryPayment`) on iOS/Android store builds; keep `BillingScreen` read-only (displaying current plan, seats, and ledger state); move Flutterwave checkout to a dedicated web billing portal (`PUBLIC_APP_URL/billing`).
- **If choosing Native Store IAP:** Add StoreKit 2 / Play Billing SDK integration on mobile, implement server-side Apple App Store Server API v2 and Google Play Developer API receipt/notification verification endpoints, map store subscription SKUs to Rota's `PlanTier`/`extraSeats`, and feed verified store settlement events into `LedgerService` with the same zero-trust and idempotency invariants.

---

## License

Licensed under the [MIT License](LICENSE).
