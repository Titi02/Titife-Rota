# Rota — Mobile Shift Scheduling & Seat-Based Billing

Rota is a mobile shift-scheduling, shift-swap, and seat-based subscription billing application built for small teams (restaurants, clinics, and retail stores). It is structured as a TypeScript monorepo (`packages/shared`, `packages/server`, `packages/mobile`) with a sharded PostgreSQL backend, Redis/BullMQ background processing, and an Expo React Native mobile client.

---

## 1. Implemented Features

- **Authentication & Account Security:** Email/password registration with Argon2id hashing, email verification OTPs, password reset, rotating opaque refresh tokens stored as SHA-256 hashes, optional Google Sign-In (`POST /v1/auth/google`), and `expo-secure-store` token persistence on mobile.
- **Workspaces, Roles & Invitations:** Multi-team membership with strict Owner, Manager, and Staff RBAC; email and shareable-link invitations with deep-link routing (`/i#<token>`), seat-capacity enforcement, and invitation revocation.
- **Shift Scheduling:** Timezone-aware shift creation, editing, soft deletion, overlap prevention via PostgreSQL exclusion constraints (`btree_gist`), overnight shift visibility across calendar days, Day/Week/Month/Upcoming views, and optimistic concurrency control.
- **Shift Swaps:** One-way colleague takeover workflow with Manager/Owner approval, state-machine validation, overlap checks at approval time, and audit activity logs.
- **Seat-Based Billing & Immutable Ledger:** Three subscription tiers (Starter `$20/mo`, Team `$50/mo`, Business `$120/mo`), extra seats, integer-cent proration quotes, scheduled downgrades with immediate seat-capacity caps (`FR-094a`), zero-amount credit-covered renewals (`T-PAY-04`), 3-day grace period before team restriction (`BR-01`), Flutterwave API v3 hosted checkout in **test mode**, zero-trust server-side transaction verification, and an append-only PostgreSQL billing ledger with immutability triggers and deterministic state replay.
- **Push Notifications & Quiet Hours:** BullMQ-backed notification dispatch via Expo Push / Firebase FCM v1, recipient-timezone Quiet Hours deferral with urgent bypass (`FR-117`), and transactional email delivery via Gmail API over HTTPS.

---

## 2. Locked Technology Stack

| Layer | Technology |
| :--- | :--- |
| **Mobile Client** | React Native, Expo (EAS Android build), TanStack Query, Zustand, FlashList, `expo-secure-store` |
| **Backend API** | Node.js (v22), Express, TypeScript, Zod request validation |
| **Database** | PostgreSQL with Prisma (1 Global Directory DB + 2 Team Shards partitioned by `hash(teamId) % 2`) |
| **Cache, Locks & Queues** | Redis + BullMQ |
| **Payments** | Flutterwave API v3 (**Test Mode Only**) |
| **Testing & Load** | Vitest, k6 |

---

## 3. Repository Structure & Tracked Documentation

```text
.
├── packages/
│   ├── shared/     # Shared integer-money helpers, validation schemas, and types
│   ├── server/     # Express API, Prisma directory & shard schemas, BullMQ workers
│   └── mobile/     # Expo React Native client (screens, navigation, design system)
├── docs/
│   └── Rota_PRD_Revised_Build_Ready (1).md   # Authoritative Product Requirements Document
├── ARCHITECTURE.md                           # System architecture overview
├── SHARDING.md                               # Dual-shard PostgreSQL routing & RYW design
├── AGENTS.md                                 # Engineering principles & non-negotiable invariants
├── render.yaml                               # Render Free Blueprint configuration
└── .env.example                              # Environment variable template (placeholders only)
```

---

## 4. Local Setup

### Prerequisites
- Node.js 22+ and npm 10+
- PostgreSQL 15+ (with `btree_gist` extension available)
- Redis 7+ (configured with `maxmemory-policy noeviction` for BullMQ)

### Install & Configure
1. Install workspace dependencies:
   ```bash
   npm ci
   ```
2. Copy `.env.example` to `.env` and populate local values (never commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. Generate Prisma clients, apply migrations to all three databases, and seed subscription plans:
   ```bash
   npm run --workspace=@rota/server prisma:generate
   npm run --workspace=@rota/server migrate:deploy:all
   npm run --workspace=@rota/server seed:plans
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

## 5. Environment Variables (Names Only)

Never commit real secrets. All values below are configured via local `.env` or Render Dashboard environment variables:

- **Server & Runtime:** `NODE_ENV`, `PORT`, `TRUST_PROXY`, `PUBLIC_APP_URL`, `API_BASE_URL`, `CLIENT_URL`, `WORKER_EMBEDDED_MODE`, `DATABASE_POOL_SIZE`, `ARGON2_MAX_CONCURRENCY`, `BULLMQ_COMPACT_RETENTION`, `REDIS_CONNECT_TIMEOUT_MS`, `REDIS_COMMAND_TIMEOUT_MS`
- **Authentication & Security:** `JWT_SECRET`, `ACCESS_TOKEN_EXPIRES_IN`, `REFRESH_TOKEN_EXPIRES_IN`, `AUTH_OTP_PEPPER`, `GOOGLE_WEB_CLIENT_ID`, `GOOGLE_CLIENT_ID`
- **PostgreSQL (Runtime):** `DIRECTORY_DATABASE_URL`, `SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`, `SHARD_DATABASE_URL`
- **PostgreSQL (Separated Migration Owner Role, optional):** `MIGRATION_DIRECTORY_DATABASE_URL`, `MIGRATION_SHARD_0_DATABASE_URL`, `MIGRATION_SHARD_1_DATABASE_URL`
- **Redis & BullMQ:** `REDIS_URL`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`
- **Payments (Flutterwave API v3 Test Mode):** `FLW_PUBLIC_KEY`, `FLW_SECRET_KEY`, `FLW_ENCRYPTION_KEY`, `FLW_SECRET_HASH`
- **Transactional Email (Gmail API over HTTPS):** `EMAIL_PROVIDER`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER_ADDRESS`, `EMAIL_SEND_TIMEOUT_MS`
- **Push Notifications & Mobile Build:** `EXPO_PROJECT_ID`, `EXPO_ACCESS_TOKEN` (optional), `EXPO_PUBLIC_API_BASE_URL`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`
- **Product Policy Flags:** `OWNER_COUNTS_AS_SEAT`, `QUIET_HOURS_DAY2_WARNING_BYPASS`, `INITIAL_TEAM_ACCESS_STATE`, `SWAP_EXCHANGE_MODEL`

---

## 6. Build, Migration & Testing Commands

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
npm run --workspace=@rota/server migrate:deploy:all
npm run --workspace=@rota/server migrate:status
```

> **Live PostgreSQL & Redis Integration Suites:** Destructive live integration suites under `packages/server/src/__tests__/integration/` and `packages/server/src/__tests__/shift-concurrency.test.ts` are excluded from `npm test` and gated behind explicit environment flags (`RUN_LIVE_INTEGRATION_TESTS`, `RUN_LIVE_LEDGER_TESTS`, etc.) with fail-closed local disposable database guards.

---

## 7. Known Limitations & Test-Mode Restrictions

- **Flutterwave Test Mode Only:** Rota is configured exclusively for Flutterwave API v3 test mode. Production startup rejects non-`TEST` Flutterwave keys and requires a non-empty `FLW_SECRET_HASH` when Flutterwave is enabled. No real money is charged.
- **Owner-Initiated Paid Renewals (`OQ-02`):** Automated recurring card debits via saved tokens are not enabled in this test-mode build. Paid renewals enter a 3-day grace period (`PAST_DUE`) at period end and are settled via Owner-initiated hosted checkout (`retryPayment`). Renewals fully covered by existing billing credit settle automatically with zero provider calls (`T-PAY-04`).
- **Free-Tier Cloud Hosting Constraints:** The cloud beta runs on Render Free (512 MB RAM, cold starts after idle sleep, embedded BullMQ worker), Neon Free PostgreSQL, and Redis Cloud Essentials 30 MB (`noeviction`, non-TLS on the current free tier; OTP registration emails bypass non-TLS Redis and send directly over HTTPS Gmail API).
- **Ledger Role Permissions (`T-LEDGER-03`):** PostgreSQL immutability triggers are active on both shards. The restricted `rota_app` role script (`packages/server/scripts/apply-ledger-role-permissions.sql`) and migration credential split (`MIGRATION_*_DATABASE_URL`) are prepared locally and must be applied to cloud shard databases separately.

---

## 8. App Store Billing & In-App Purchase Considerations (PRD Section 9.11 / AR-08)

> **Policy Verification Notice (`[UNVERIFIED]`):** Apple App Store Review Guidelines (Section 3.1) and Google Play Payments Policy evolve frequently and include jurisdiction-specific rulings (e.g., EU, US, South Korea, Japan). The summary below reflects general engineering considerations only and **must be verified against current official Apple and Google policy text and legal counsel before any commercial store submission**. Rota does **not** claim current Apple App Store or Google Play billing compliance.

### 8.1 Classification of Rota's Subscription
- **Digital Software Subscription:** Unlike physical goods or in-person real-world services, Rota sells a SaaS shift-scheduling subscription unlocked inside a mobile app. Under general Apple and Google rules `[UNVERIFIED]`, digital features and subscriptions purchased inside a mobile app are typically classified as digital goods subject to platform in-app purchase (IAP) rules, even for B2B small-team software, unless an explicit exemption applies (such as a multi-platform / "reader" / enterprise web-only billing model where no purchase flow or pricing is initiated inside the mobile app).

### 8.2 Distribution & Billing Options
1. **Native Store Billing (StoreKit 2 / Google Play Billing):**
   - *Pros:* Standard path for consumer mobile subscriptions on the Apple App Store and Google Play Store.
   - *Cons:* Store billing models are poorly suited to dynamic per-seat SaaS pricing (e.g., `base plan + N extra seats`), mid-cycle integer-cent proration, immediate seat-reduction credits, and multi-owner team transfer. Managing arbitrary seat counts requires pre-defining many SKU tiers or consumables and reconciling store receipts against Rota's double-entry ledger.
2. **Web-Only Billing with Read-Only Mobile Entitlements:**
   - *Pros:* Preserves Flutterwave/Stripe per-seat checkout, exact integer-cent proration, and Rota's existing double-entry ledger without store SKU fragmentation; avoids store commission fees on web-originated B2B subscriptions (subject to store anti-steering rules `[UNVERIFIED]`).
   - *Cons:* Owners cannot complete new checkouts inside the mobile app; onboarding friction increases unless web sign-up is the primary Owner flow.
3. **Region-Specific External Link-Out / Alternative Billing Programs:**
   - *Pros:* Certain jurisdictions allow external payment links or user-choice billing programs `[UNVERIFIED]`.
   - *Cons:* Requires per-region entitlement approvals, specific disclosure sheets, server-side transaction reporting APIs, and still incurs reduced platform commission fees in many programs `[UNVERIFIED]`.

### 8.3 Fees & App Review Risk
- **Platform Fees:** Native IAP commissions are typically 15%–30% depending on program eligibility (e.g., Small Business Program `[UNVERIFIED]`), compared to standard payment processor fees (~2%–4%).
- **Review Rejection Risk:** Submitting a mobile binary to the Apple App Store or Google Play Store that opens an external hosted checkout (such as Flutterwave) directly from an in-app "Upgrade" button without qualifying under an approved external-link entitlement or enterprise distribution exemption carries a high risk of store review rejection `[UNVERIFIED]`.

### 8.4 Required Codebase Changes for Store Distribution
Depending on the chosen commercial strategy, Rota's codebase would require:
- **If choosing Web-Only Billing:** Hide checkout/plan-purchase buttons (`PlanPickerScreen`, `CheckoutReturnScreen`, `retryPayment`) on iOS/Android store builds; keep `BillingScreen` read-only (displaying current plan, seats, and ledger state); move Flutterwave checkout to a dedicated web billing portal (`PUBLIC_APP_URL/billing`).
- **If choosing Native Store IAP:** Add StoreKit 2 / Play Billing SDK integration on mobile, implement server-side Apple App Store Server API v2 and Google Play Developer API receipt/notification verification endpoints, map store subscription SKUs to Rota's `PlanTier`/`extraSeats`, and feed verified store settlement events into `LedgerService` with the same zero-trust and idempotency invariants.
