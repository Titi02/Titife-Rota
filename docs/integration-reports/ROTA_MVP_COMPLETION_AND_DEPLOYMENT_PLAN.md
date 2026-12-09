# ROTA — Final MVP Completion & Cloud Deployment Readiness Audit

| Document Metadata | Value |
| :--- | :--- |
| **Document** | `docs/integration-reports/ROTA_MVP_COMPLETION_AND_DEPLOYMENT_PLAN.md` |
| **Audit Date** | Wednesday, December 9, 2026 |
| **Target MVP / External Beta Date** | Sunday, December 13, 2026 (4.5 calendar days remaining) |
| **Audit Mode** | Strictly read-only inspection (zero code, DB, service, Git, or build mutations) |
| **Authoritative Specification** | `docs/Rota_PRD_Revised_Build_Ready (1).md` |
| **Active Branch / HEAD** | `feature/mobile-redesign-v2` @ `510db60` (**150+ uncommitted local files — not yet pushed**) |
| **Concurrent Workstreams Observed** | (1) Static `process.env.EXPO_PUBLIC_*` API/Google config fix (`apiConfig.ts`, `googleAuth.ts` updated); (2) Visual/Splash screen regression remediation (`SplashScreen.tsx` still `minDurationMs = 0`) |

---

## Executive Summary

**Rota's core software engineering is substantially complete (~91.3% code and automated test coverage across 94 test files), but true MVP launch readiness is 73.1%** because physical multi-device Android testing (`INT-7`) was blocked at Test 5 (`BUG-040`/`CONFIG_ERROR`) and zero cloud infrastructure has been provisioned (`INT-8`).

The audit uncovered **six concrete deployment-blocking gaps in the current codebase** that would cause a cloud deployment to fail immediately if not addressed first:

1. **Embedded background worker mode is not wired in code:** `.env.example` documents `WORKER_EMBEDDED_MODE=true`, but `packages/server/src/server.ts` never imports or starts `worker.ts`, and `worker.ts` auto-executes on import when `NODE_ENV !== 'test'`. Deploying `node dist/server.js` to Render Free today runs **zero** BullMQ workers, webhook processors, payment sweepers, or billing lifecycle sweepers.
2. **Quarantined Paystack migrations still live in `migrations/`:** `20261125220000_add_provider_to_transaction_claim` (Directory) and `20261125220000_add_provider_to_payment_attempt_and_subscription` (Shard) remain in `packages/server/prisma/*/migrations/`. Running `npm run db:migrate:deploy:all` on fresh cloud PostgreSQL databases will apply quarantined migrations and create schema drift.
3. **Mobile 8-second HTTP timeout conflicts with Render Free cold starts:** `packages/mobile/src/services/apiClient.ts` hardcodes `API_REQUEST_TIMEOUT_MS = 8000`, whereas Render Free Web Services take **30–60 seconds** to wake after 15 minutes of inactivity. External testers will hit `Request timed out after 8000ms` on cold wake-up unless timeout/retry handling is adapted.
4. **Reverse-proxy & invite URL env var mismatch:** `app.ts` rejects non-HTTPS requests with `403 HTTPS_REQUIRED` when `NODE_ENV=production` unless `TRUST_PROXY=1` is set, and `teams.service.ts` resolves public invite links from `PUBLIC_APP_URL` / `API_PUBLIC_URL` (ignoring `API_BASE_URL` documented in `.env.example`).
5. **150+ uncommitted files on `feature/mobile-redesign-v2`:** All INT-1 through INT-7 fixes, email delivery, Google Profile Confirmation, shift scheduling fixes, and performance optimisations exist only in the local working tree. Git-based cloud hosts (Render) cannot deploy uncommitted local changes.
6. **No HTTPS standalone APK profile in `eas.json`:** `preview` is hardcoded to local LAN `http://192.168.100.19:3000`, while `production` lacks `"android": { "buildType": "apk" }` (EAS defaults `production` to `.aab`) and lacks `EXPO_PUBLIC_API_URL` / Google client ID env vars.

**Feasibility Verdict for Sunday, December 13, 2026:** **ACHIEVABLE for a Functional MVP / External Beta Launch** if scope remains strictly frozen, P0 backend/cloud wiring is completed by Thursday, Dec 10, cloud deployment is live by Friday, Dec 11, and consolidated standalone HTTPS APK physical testing runs Friday–Saturday (Dec 11–12). **Full Commercial Production Readiness** (paid always-on hosting, custom-domain transactional email, live Flutterwave merchant keys, Sentry APM, automated renewal payment-attempt creation, and Play Store `.aab` release) is cleanly separated as post-MVP work.

---

## 1. Evidence-Based MVP Completion Percentage & Methodology

### 1.1 Scoring Methodology

To avoid inflating readiness based solely on mocked unit tests, each of the 11 MVP domains is scored across two weighted axes:

$$\text{Domain Score} = 0.60 \times (\text{Code \& Automated Verification \%}) + 0.40 \times (\text{Physical Device \& Cloud Runtime Verification \%})$$

$$\text{Overall MVP Readiness} = \sum_{i=1}^{11} \left(\text{Domain Weight}_i \times \text{Domain Score}_i\right)$$

### 1.2 Domain-by-Domain Readiness Scorecard

| # | MVP Domain | Weight | Code & Auto (%) | Physical & Cloud (%) | Domain Score (%) | Weighted Contribution | Primary Evidence & Gaps |
|---:|---|---:|---:|---:|---:|---:|---|
| 1 | Authentication, Google Sign-In, Email OTP & Password Reset | 12% | 100.0% | 75.0% | 90.0% | 10.80% | Email reg/OTP + password reset (`BUG-026`) physically PASS; Gmail API verified (`BUG-039`); static Google env fix in `googleAuth.ts`; Google Sign-In + `CompleteProfileScreen` + account switching (`BUG-020`) pending physical test on standalone APK. |
| 2 | Team Creation & Onboarding | 7% | 100.0% | 60.0% | 84.0% | 5.88% | Team creation physically PASS; `BUG-049` (post-creation return to Onboarding) fixed & unit-tested, pending physical retest. |
| 3 | Invitations & Deep Linking | 10% | 100.0% | 55.0% | 82.0% | 8.20% | Invite creation, Gmail delivery, cold/warm deep-link open, auto-population, and spinner cleanup physically PASS on `fb8eac66`; preview/accept blocked by `CONFIG_ERROR` (root cause fixed in `apiConfig.ts`, awaiting APK rebuild). |
| 4 | RBAC & Tenant Isolation (Owner / Manager / Staff) | 8% | 100.0% | 40.0% | 76.0% | 6.08% | 35 endpoints & cross-shard boundaries verified in server/mobile tests; physical Manager & Staff role verification blocked until Phone 2 accepts invite. |
| 5 | Shift Creation, Assignment & Scheduling | 12% | 96.7% | 50.0% | 78.0% | 9.36% | `BUG-043` (overnight), `BUG-044` (24h explicit), half-open interval retrieval (`lt`/`gt`), and overlap exclusion verified in 125 tests; live concurrency suite gated/not run; physical retest of overnight/24h & multi-member assignment pending. |
| 6 | Shift Swaps | 8% | 100.0% | 20.0% | 68.0% | 5.44% | Full one-way swap state machine (`OQ-08` provisional baseline) passing 40 server/mobile tests; only Owner self-swap screen physically opened (other-member E2E blocked by `BUG-040`). |
| 7 | Subscriptions, Proration, Ledger & Flutterwave Payments | 12% | 90.0% | 65.0% | 80.0% | 9.60% | Starter $20 checkout & `1 of 5 seats` (`BUG-041`) physically PASS; `T-PRO-01..20`, immutable ledger, zero-trust verify, `INT-2B` grace/restriction green; `BUG-036` flicker fix, upgrade/downgrade, and live cloud webhook delivery pending physical test; auto boundary renewal `PaymentAttempt` creation remains documented INT-2B gap. |
| 8 | Notifications & Background Workers | 9% | 85.0% | 10.0% | 55.0% | 4.95% | `INT-3` BullMQ notifications, receipts, quiet hours, outbox recovery, and exact-session `DeviceNotRegistered` green in mocked tests; **missing `WORKER_EMBEDDED_MODE` wiring in `server.ts`**; **zero physical Android FCM push delivery verified yet** (`Device=0`, `PushTicket=0`). |
| 9 | Settings, UI/UX, Accessibility & Offline | 7% | 95.0% | 60.0% | 81.0% | 5.67% | All 30 screens implemented; `BUG-019` physically PASS at 100%/150%/200% font scale; **branded splash screen regression** (`minDurationMs = 0`) under active remediation; Settings sync, quiet hours, offline shifts, and Android startup timing pending physical verification. |
| 10 | Security, Performance & Observability | 7% | 85.0% | 50.0% | 71.0% | 4.97% | Argon2id + 4-slot cap, JWT/refresh rotation + 10s retry (`BUG-047`), session fencing (`BUG-048`), gzip, DB indexes, and 200-VU k6 report complete; **Sentry SDK (`AR-16`) not installed/wired**; 8s client timeout incompatible with cloud cold starts; physical Android perf timing pending. |
| 11 | Cloud Deployment & External APK Release (`INT-8`) | 8% | 45.0% | 0.0% | 27.0% | 2.16% | APK optimized from `220.23 MB` to **`21.17 MB`** (`-90.4%`, zero dev-launcher, R8 keep rules intact); zero cloud infra provisioned, repo uncommitted, Paystack migrations still in tree, no HTTPS APK profile in `eas.json`. |
| **TOTAL** | **All 11 MVP Domains** | **100%** | **91.3%** | **45.9%** | **73.1%** | **73.11%** | **Core engineering is ~91% complete; final ~27% is cloud wiring, provisioning, and physical E2E sign-off.** |

---

## 2. Current Project Status

### 2.1 Status of All Integration Phases (`INT-1` through `INT-8`)

| Phase | Scope | Current Status | Key Verification Evidence | Remaining Gaps / Blockers |
|---|---|---|---|---|
| **INT-1** | Auth header ambiguity, refresh 10s retry (`BUG-047`), `apiClient` session fencing (`BUG-048`), dirty-form guards, invite-intent preservation | **COMPLETE (Code/Tests)** | `INT-1-Final-Verification.md` — 3x typecheck PASS; 167/167 targeted tests PASS | Physical Android Google account switching (`BUG-020`) deferred to INT-7 |
| **INT-2** | Billing fail-closed write access (`BUG-036`), checkout session fencing (`BUG-037`), seat-capacity settlement recheck, FR-094a downgrade guard, lock token ownership | **COMPLETE (Code/Tests)** | `INT-2-Final-Verification.md` — 136/136 targeted billing tests PASS; 77/77 webhook-worker PASS | Live DB concurrency tests not run; renewal producer deferred to INT-2B |
| **INT-2B** | Minimum reliable renewal/grace lifecycle service & sweeper (3-day grace, `PAST_DUE` -> `RESTRICTED`, `cancelAtPeriodEnd`, 4 billing notification callsites) | **PARTIALLY COMPLETE (Accepted Minimum Baseline)** | `INT-2B-Final-Verification.md` — 152/152 billing regression tests PASS | Automatic boundary `PaymentAttempt` creation not implemented (uses Owner retry-payment checkout flow); `OWNER_COUNTS_AS_SEAT` (`OQ-06`) remains `true` |
| **INT-3** | Notifications & device security: receipt sweep scheduling (`INT-3A`), exact-session `DeviceNotRegistered` invalidation (`INT-3B`), session-fenced device lifecycle (`INT-3C`), safe tap routing (`INT-3D`) | **COMPLETE (Mocked/Unit)** | `INT-3-Final-Verification.md` — 214/214 server + 117/117 mobile tests PASS | Zero physical Android FCM push delivery verified yet |
| **INT-4** | Activity cache regression fix, scheduling, swaps, RBAC server & mobile contracts | **COMPLETE (Code/Tests)** | `INT-4-Final-Verification.md` — 941/941 isolated server tests PASS, 0 failures | Live concurrency suite excluded by config |
| **INT-5** | Scratch DB validation of `auth_otp_hardening` & `notifications_push_ticket` Directory migrations + scratch concurrency tests | **COMPLETE** | `INT-5-Final-Verification.md` — 15/15 real-PG scratch tests PASS; Paystack excluded | Artifacts preserved outside repo |
| **INT-6** | Controlled live Directory DB migration (`auth_otp_hardening`, `notifications_push_ticket`; followed by `user_profile_completion` on Dec 2 and shard `perf_query_indexes` on Dec 6) | **COMPLETE** | `INT-6-Final-Verification.md`, `Google-Profile-Confirmation-Verification.md`, `ROTA_PERFORMANCE_LATENCY_AUDIT.md` — dir 8, shard0 6, shard1 6 applied | Quarantined Paystack migrations still sit on disk in `migrations/` folders |
| **INT-7** | Physical Android E2E testing (2 physical phones), `BUG-039`, `BUG-019`, `BUG-041`, `BUG-036`, `BUG-040`, `BUG-049`, `BUG-050`, `BUG-043/044`, Performance Audit | **IN PROGRESS — BLOCKED** | `INT-7-Progress.md` — Tests 1 (email/OTP), 2 (password reset), 4 (Starter $20 payment + `BUG-041`), `BUG-019` PASS; APK reduced to `21.17 MB`; cold/warm deep-link nav PASS on `fb8eac66` | Blocked on standalone APK rebuild with static `apiConfig.ts`/`googleAuth.ts` fix + splash restoration; Tests 3 (`BUG-049` retest), 5 (invite accept), 6+ (Staff/Manager RBAC, shifts, swaps, FCM push, Google Sign-In, perf timings) pending |
| **INT-8** | Cloud backend deployment ($0 tier), public Flutterwave webhooks, production HTTPS standalone APK, external tester validation | **NOT STARTED — BLOCKED BY INT-7 & CLOUD WIRING** | `FREE_TIER_DEPLOYMENT_PLAN.md` (Oct 25 blueprint — now outdated on 3rd DB & worker wiring) | Requires P0 cloud wiring (`WORKER_EMBEDDED_MODE`, migration cleanup, cold-start timeout, Git push), cloud provisioning, and HTTPS APK build |

### 2.2 Implementation vs. Physical Verification Breakdown

#### A. Fully Implemented AND Physically Verified on Android
- **Email Registration + 6-digit OTP Verification via Gmail API (`BUG-039`, Test 1):** User creation, OTP generation, resend invalidation, lazy Gmail API dispatcher initialization, HTTP 200 delivery, and Owner-confirmed inbox arrival.
- **Password Reset OTP Flow (`BUG-026`, Test 2):** OTP receipt, password update, old password rejection, new password login.
- **Flutterwave Starter ($20) Test-Mode Checkout & Seat Presentation (`BUG-041`, Test 4):** Hosted checkout, zero-trust server verification (`GET /v3/transactions/:id/verify`), `ACTIVE` Starter transition, authoritative `1 of 5 seats in use` display.
- **Onboarding Hero Banner & Android Accessibility Scaling (`BUG-019`):** Verified at 100%, 150%, and 200% Android system font scaling.
- **Standalone APK Packaging & Cold/Warm Deep-Link Launch (`fb8eac66`, `21.17 MB`):** Verified zero crashes, zero Expo Dev Launcher interception, automatic Gmail-to-app invitation handoff, link auto-population, empty manual entry, back navigation, and clean loading-state termination.
- **Backend Local Performance & 200-VU k6 Load Benchmark (`AR-17`, `AR-71`):** All local endpoints `P95 <= 269 ms` (including Argon2id login at `268.68 ms`); 6-run 200-VU k6 report published in `load-tests/REPORT.md` (`0.00%` error rate across `81,906` requests).

#### B. Implemented & Unit-Tested — Awaiting Physical Android Verification
- **Static `process.env.EXPO_PUBLIC_*` fix (`apiConfig.ts` & `googleAuth.ts`):** Already patched in working tree by concurrent agent to eliminate `CONFIG_ERROR` in release Hermes bundles and fix Google OAuth client ID inlining; requires APK rebuild + physical verification.
- **Invitation Preview & Acceptance (`BUG-040` / `BUG-050`, Test 5):** Navigation layer passed on `fb8eac66`; end-to-end API preview + invitee signup + OTP + seat count increment (`2 of 5`) awaits rebuilt APK.
- **Post-Team-Creation Navigation (`BUG-049`, Test 3):** Keyed `<NavigationContainer key={authTier}>` implemented & tested; awaits physical retest.
- **Google Sign-In + Mandatory Profile Confirmation + Account Switching (`BUG-020`):** Live Directory migration applied (`20261201000000_user_profile_completion`); awaits physical test on standalone APK with verified EAS release keystore SHA-1.
- **Subscription Write-Access Gate Flicker Fix (`BUG-036`):** 5-minute freshness window implemented (118/118 mobile tests pass); awaits physical confirmation on Team/Schedule screens.
- **Shift Scheduling Fixes (`BUG-043` overnight, `BUG-044` explicit 24h, half-open `lt`/`gt` backend query, overlap error messaging):** 125 server+mobile tests pass; awaits physical verification across Day/Week/Month views.
- **Multi-Role RBAC (Manager & Staff), Shift Swaps E2E, Activity Feed, Settings Sync, Offline Shifts, Plan Upgrade/Downgrade, and Physical FCM Push Delivery:** Code and unit tests complete; blocked physically until Phone 2 joins `Rota QA Team`.
- **Physical Android Latency Benchmarks:** Cold startup, warm startup, navigation FPS, dashboard load, and RAM PSS on standalone APK.

#### C. Partially Implemented
- **Branded Animated Splash Screen (`SplashScreen.tsx`):** Performance optimisation set `minDurationMs = 0`, making the branded splash invisible during fast launches. Currently under active remediation by the concurrent visual regression agent (restore balanced `minDurationMs` e.g. `600–800 ms` while staying well under the `<= 3,000 ms` cold-start budget, and bypass on deep-link launch).
- **Automatic Subscription Renewal Billing (`INT-2B`):** Sweeper transitions overdue unpaid `ACTIVE` subscriptions to `PAST_DUE` -> 3-day grace -> `RESTRICTED`, handles `cancelAtPeriodEnd`, and emits all 4 billing notifications; however, it does **not** automatically create a new `RENEWAL` `PaymentAttempt`/checkout URL at period boundary (Owners renew via `retry-payment` hosted checkout). Accepted as graduation/MVP minimum baseline; full recurring tokenization (`OQ-02`) remains post-MVP.
- **PostgreSQL Read Replicas / Read-Your-Own-Writes (`AR-10`):** Application pinning logic exists, but free-tier cloud PostgreSQL (Neon Free) has no managed read replicas — all reads/writes hit shard primary endpoints directly (safe and consistent, documented trade-off).
- **SPF/DKIM/DMARC Header Evidence (`BUG-039`):** Gmail API `gmail.send` scope cannot read delivered headers; requires 2-minute manual "Show Original" capture from recipient Gmail inbox.

#### D. Missing (Required for Cloud MVP or Post-MVP)
- **Embedded Worker Mode (`WORKER_EMBEDDED_MODE`) in `packages/server/src/server.ts` & `worker.ts`:** Documented in `.env.example`, **missing in runtime code** (P0 for $0 single-instance cloud hosting).
- **Cloud Cold-Start Resilience in Mobile (`apiClient.ts`):** `API_REQUEST_TIMEOUT_MS = 8000` will fail against 30–60s Render Free cold starts (P0 for Render Free cloud launch).
- **Clean Cloud Migration Tree:** Removing/archiving the 2 quarantined Paystack migration folders from `packages/server/prisma/*/migrations/` (P0 before running `prisma migrate deploy` on fresh cloud DBs).
- **Standalone HTTPS APK Build Profile in `eas.json`:** Needed to produce an external-tester `.apk` pointing at Render HTTPS without LAN cleartext rules (P0).
- **Git Commit & Push to Remote:** Needed so Render can pull and build the latest backend code (P0).
- **Sentry SDK Integration (`AR-16`):** `@sentry/node` and `@sentry/react-native` are **not installed** and have zero code references (P1 for public beta / PRD `AR-16`; Render logs + `/healthz`/`/readyz` cover basic MVP smoke testing).
- **Submission / Operational Docs (`SECURITY.md`, `STATE.md`, `LEARNING-LOG.md`):** Absent from repo root (P1/P2 depending on whether external beta or final bootcamp submission is the milestone).
- **Live PostgreSQL Shift-Concurrency Suite (`shift-concurrency.test.ts`):** Explicitly gated (`NOT RUN`); exclusion constraint (`btree_gist` + `shift_no_overlap`) verified in schema and INT-5 scratch restore, but live concurrent HTTP test remains unexecuted (P1).

---

## 3. Comprehensive MVP Requirements Audit (P0 / P1 / P2 Classification)

### Classification Criteria
- **P0 (Launch Blocker):** Must be completed before external testers can install the standalone APK and use Rota against the cloud backend.
- **P1 (Required Before Public Beta):** Must be completed before opening Rota beyond a small supervised tester cohort (or before formal project grading/sign-off).
- **P2 (Post-MVP / Commercial Production):** Safe to defer past December 13, 2026 without impacting MVP usability or core invariants.

| ID | Area | Requirement / Outstanding Item | Priority | Current State |
|---|---|---|---|---|
| **M-01** | Mobile Config | Merge concurrent agent's static `process.env.EXPO_PUBLIC_*` fix (`apiConfig.ts`, `googleAuth.ts`) + Babel regression test | **P0** | In progress (code visible in working tree) |
| **M-02** | Visual / Splash | Merge concurrent agent's branded splash screen restoration (`SplashScreen.tsx` balanced `minDurationMs`, preserving `<= 3s` cold start & deep-link bypass) | **P0** | In progress (`minDurationMs` still `0`) |
| **B-01** | Background Jobs | Implement `WORKER_EMBEDDED_MODE=true` in `server.ts` + guard top-level auto-start in `worker.ts` + integrate worker `stop()` into `LifecycleManager` + lower default `ARGON2_MAX_CONCURRENCY` to `2` in 512 MB cloud environments + tighten BullMQ retention (`removeOnComplete: 50`, `removeOnFail: 100`) for 30 MB Redis Cloud | **P0** | **Missing in code** |
| **B-02** | DB Migrations | Remove/archive the 2 quarantined Paystack migration folders from `prisma/directory/migrations/` and `prisma/shard/migrations/` so fresh cloud `prisma migrate deploy` matches `schema.prisma` cleanly; verify `Plan` seed rows on both shards | **P0** | **Quarantined files still in tree** |
| **M-03** | Cloud Resilience | Handle Render Free 30–60s cold starts in mobile (`apiClient.ts`): increase timeout or add `/healthz` warm-up / cold-start retry with honest `"Waking up server..."` banner so testers do not hit `8000ms` timeouts | **P0** | **Missing (`8000ms` hardcoded)** |
| **D-01** | Source Control | Audit `.gitignore` (already excludes `.env`, `*.dump`, `google-services.json`, `dump.rdb`), commit verified working tree cleanly to `feature/mobile-redesign-v2` (or merge to `main`), and push to GitHub | **P0** | **150+ uncommitted local files** |
| **C-01** | Cloud Provisioning | Provision 3 Neon Free PostgreSQL projects (`rota-directory`, `rota-shard-0`, `rota-shard-1`), 1 Redis Cloud Free 30 MB DB, and 1 Render Free Web Service; deploy migrations using Neon direct URLs; verify `/readyz` returns HTTP 200 (`directory`, `shard0`, `shard1`, `redis` all `connected`) | **P0** | Not started |
| **C-02** | Payments & Links | Configure Render env vars (`TRUST_PROXY=1`, `PUBLIC_APP_URL=https://<service>.onrender.com`, `JWT_SECRET`, `AUTH_OTP_PEPPER`, `FLW_*_TEST`, `GMAIL_*`, `GOOGLE_WEB_CLIENT_ID`); register `https://<service>.onrender.com/v1/webhooks/flutterwave` + `FLW_SECRET_HASH` in Flutterwave Test Dashboard | **P0** | Not started |
| **C-03** | Google OAuth & FCM | Verify EAS release keystore SHA-1 is registered on GCP Android OAuth Client + Firebase Console (`com.rota.app`); verify Firebase FCM v1 service account key is uploaded to EAS Credentials (`eas credentials -p android`) | **P0** | Unverified for `production`/external APK |
| **M-04** | Final APK Build | Add `beta` (or update `production`) APK profile in `eas.json` (`buildType: "apk"`, `EXPO_PUBLIC_API_URL=https://<service>.onrender.com`, zero cleartext/LAN vars), verify `npx expo config` security introspection, and build consolidated standalone HTTPS APK (`<= 55 MB`) | **P0** | Not started |
| **Q-01** | Physical E2E (`INT-7` + `INT-8`) | Execute full 2-phone physical Android E2E pass on standalone HTTPS APK against Render cloud: Auth/OTP, Google Sign-In + Profile Confirmation, Team Creation (`BUG-049`), Invite Deep-Link & Manual Accept (`BUG-040`/`050`), Owner/Manager/Staff RBAC, Overnight/24h/Overlap Shifts (`BUG-043`/`044`), Shift Swaps E2E, Flutterwave Checkout + Public Webhook, Real FCM Push Notification, Settings/Offline | **P0** | Blocked until M-04 |
| **O-01** | Observability | Integrate `@sentry/node` (server) + `@sentry/react-native` (mobile) on Sentry Free Developer Plan (`AR-16`) + set up free external `/healthz` alerting (Better Stack / UptimeRobot — note: alert only or carefully manage Neon wake-up) | **P1** | Not installed |
| **Q-02** | Concurrency & Email Proof | Run gated `shift-concurrency.test.ts` on isolated scratch DBs; capture Gmail inbox "Show Original" SPF/DKIM/DMARC headers (`BUG-039`); record physical Android cold/warm startup, dashboard load, and RAM PSS metrics (`ROTA_PERFORMANCE_LATENCY_AUDIT.md` §6) | **P1** | Pending |
| **G-01** | Google OAuth Consent | Publish Google OAuth Consent Screen from "Testing" (100-user cap) to "In Production" (non-sensitive scopes `openid email profile` require no Google verification audit) so arbitrary beta testers can use Google Sign-In | **P1** | Needs GCP Console check |
| **D-02** | PRD Submission Docs | Author `SECURITY.md` (`AR-47`), `STATE.md` (P9), `LEARNING-LOG.md` (P12), and 3-minute demo storyboard/video (`Section 17`) | **P1** | Absent from repo |
| **P-01** | Email Scale | Migrate from personal Gmail API (500/day consumer cap) to Brevo HTTP API (300/day free, custom domain) or Resend with verified custom domain (`no-reply@getrota.app`) | **P2** | Post-MVP |
| **P-02** | Always-On Hosting & Process Isolation | Upgrade Render Web Service ($7/mo) + separate Render Background Worker ($7/mo) to satisfy `AR-14` process isolation and eliminate 30–60s cold starts (`NFR-001`) | **P2** | Post-MVP ($0 constraint) |
| **P-03** | Commercial Billing & Renewal Automation | Implement automatic period-boundary `RENEWAL` `PaymentAttempt` creation (`INT-2B` gap), resolve `OQ-02` tokenized recurring debits, resolve `OQ-06` (`OWNER_COUNTS_AS_SEAT`) & `OQ-08` (two-way swap option), switch to Flutterwave live merchant keys | **P2** | Post-MVP |
| **P-04** | Android App Links & Play Store Release | Host `/.well-known/assetlinks.json` on a custom domain for zero-browser deep links; generate signed `.aab` for Google Play Closed/Open Testing; add iOS build (`$99/yr` Apple Developer Program) | **P2** | Post-MVP |

---

## 4. Zero-Cost ($0/Month) Cloud Backend Architecture & Deployment Plan

### 4.1 Critical Architecture Correction (3 PostgreSQL Databases, Not 1 or 2)

Rota's codebase (`packages/server/src/db/client.ts`, `SHARDING.md`, `ready.ts`) **strictly requires THREE independent PostgreSQL databases**:
1. **`rota_directory`** (`DIRECTORY_DATABASE_URL`): Global `User`, `RefreshToken`, `EmailVerificationToken`, `PasswordResetToken`, `Device`, `PushTicket`, `UserSettings`, `UserTeam`, `WebhookEvent`, `ProviderTransactionClaim`.
2. **`rota_shard_0`** (`SHARD_0_DATABASE_URL`): Teams where `MD5(teamId)[0..3] % 2 === 0` (`Team`, `Membership`, `Invite`, `Shift` with `btree_gist` exclusion constraint, `SwapRequest`, `ActivityRecord`, `Subscription`, `BillingQuote`, `PaymentAttempt`, append-only `LedgerEntry` triggers, `NotificationLog`, `IdempotencyRecord`).
3. **`rota_shard_1`** (`SHARD_1_DATABASE_URL`): Identical shard schema for teams where `MD5(teamId)[0..3] % 2 === 1`.

*(Note: The older October 25 `docs/FREE_TIER_DEPLOYMENT_PLAN.md` mistakenly showed only 2 Neon projects and omitted `rota_directory`. The plan below corrects this to all 3 databases.)*

### 4.2 Verified Free-Tier Cloud Provider Evaluation (December 2026)

| Layer | Candidate Providers Evaluated | Verified Free-Tier Limits (2026) | Verdict for Rota ($0 MVP) |
|---|---|---|---|
| **Node.js / Express Backend** | **Render Free Web Service** vs. Koyeb Free vs. Railway Free vs. Fly.io | **Render:** 512 MB RAM, 0.1 vCPU, **750 hrs/mo** (covers 24/7 single service), HTTPS auto-TLS, **no credit card**, spins down after **15 min idle** (30–60s cold start), **no free background workers**, blocks outbound SMTP ports 25/465/587.<br>**Koyeb:** 512 MB RAM, 0.1 vCPU, 1 hr idle sleep, **no free workers**, **requires credit card pre-auth**.<br>**Railway:** $1/mo usage credit only (exhausted in <48h with multi-service stack).<br>**Fly.io:** No permanent free tier (card required). | **RECOMMENDED: Render Free Web Service** (Zero credit card risk, perpetual 750h/mo, auto-deploy from GitHub, free TLS). |
| **PostgreSQL (3 Databases)** | **Neon Free** vs. Supabase Free vs. Render Free PG | **Neon:** **$0, no credit card**, up to **100 free projects**, **1 GB storage per project** (20 GB account cap), **100 CU-hours/mo per project** (autoscales up to 2 CU), scales to zero after **5 min idle** (~0.5–1.2s wake), **native `btree_gist` + PL/pgSQL triggers + built-in PgBouncer (`-pooler`)**, never auto-deletes data.<br>**Supabase:** Only **2 free projects** (cannot host 3 physically separate Rota DBs!), 500 MB each, pauses after 7 days inactivity.<br>**Render PG:** **Deletes database after 30 days!** | **RECOMMENDED: Neon Free Tier (3 Separate Projects: `rota-directory`, `rota-shard-0`, `rota-shard-1`)** — Gives 3 GB total storage, 300 CU-hrs/mo combined, true physical shard isolation (`AR-69`), native `btree_gist`, and built-in PgBouncer. |
| **Redis & BullMQ** | **Redis Cloud Free** vs. Upstash Free vs. Render Key-Value Free | **Redis Cloud Essentials Free:** **30 MB RAM**, **30 concurrent connections**, 100 ops/sec, 5 GB/mo bandwidth, **NO command limit**, persistent native TCP/TLS (`rediss://`), **no credit card**.<br>**Upstash Free:** 250 MB storage, **hard-capped at 500,000 commands/month** — **INCOMPATIBLE with BullMQ** (3 BullMQ workers performing blocking reads + lock renewals + stalled checks exhaust 500k commands in 2–5 days!).<br>**Render Key-Value Free:** 25 MB, **no disk persistence** (loses BullMQ jobs on restart). | **RECOMMENDED: Redis Cloud Essentials Free (30 MB)** — Only perpetual $0 Redis with persistence and zero command-count throttling for BullMQ. |
| **Transactional Email** | **Gmail API (Active)** vs. Brevo Free vs. Resend Free | **Gmail API (already built & verified in BUG-039):** **500 emails/day**, HTTPS port 443 (bypasses Render's SMTP block!), delivers to **arbitrary external tester emails** without owning a custom domain, Personal mode (no 7-day token expiry).<br>**Brevo Free:** 300 emails/day, HTTPS API + SMTP, requires building a new Brevo adapter + sender verification.<br>**Resend Free:** 100/day (3,000/mo), HTTPS API already in codebase, but **restricts sending to owner email only unless a custom domain is purchased & verified**. | **RECOMMENDED FOR MVP: Keep Active Gmail API** (Zero new code, works over HTTPS 443 on Render Free, delivers to any external tester inbox at $0). Migrate to Brevo/Resend + custom domain in P2. |
| **Payments** | **Flutterwave API v3 Sandbox** | Unlimited test-mode checkouts, webhooks, and `/v3/transactions/{id}/verify` calls at $0. | **RECOMMENDED: Flutterwave Test Mode** (already verified; set public webhook URL on Render). |
| **Push Notifications** | **Expo Push Service + Firebase FCM v1** | Free, unlimited Android push notifications via `google-services.json` + EAS FCM v1 credentials. | **RECOMMENDED: Existing Expo Push + FCM v1** (already configured in `app.json`). |
| **Error Monitoring** | **Sentry Free Developer Plan** | 5,000 errors/mo, 10,000 transactions/mo, 30-day retention, no card. | **RECOMMENDED (P1):** Add after P0 cloud launch; use Render live logs + `/readyz` during initial smoke test. |

### 4.3 Can API and Background Worker Safely Share One Render Free Instance?

**Verdict: YES — for MVP and External Beta, co-locating the worker inside the Express process (`WORKER_EMBEDDED_MODE=true`) is both safe and mandatory under the $0 constraint, provided four exact engineering guardrails are applied:**

1. **RAM Budget Analysis (512 MB Hard Ceiling on Render Free):**
   - Base Node.js + Express + 3 Prisma Query Engines (`directory`, `shard0`, `shard1`): **~160–210 MB RSS**.
   - In-process BullMQ workers (`notifications`, `push-receipts`, `emails`) + `WebhookWorker` + `PaymentSweeper` + `BillingLifecycleSweeper` sharing the **same** 3 Prisma singletons: **+25–45 MB RSS** (avoids duplicating a second ~120 MB Node+Prisma process).
   - **Argon2id Concurrency Adjustment (CRITICAL):** Current `ARGON2_MAX_CONCURRENCY = 4` (`password.service.ts`) allows `4 × 64 MiB = 256 MiB` concurrent hashing RAM (`210 + 45 + 256 = 511 MB` -> high OOM risk on Render Free!). Lowering `ARGON2_MAX_CONCURRENCY` to **`2`** (`128 MiB` peak) caps total peak RSS at **~370–390 MB** (`>120 MB` safety headroom) while retaining full OWASP Argon2id strength (`m=65536, t=3, p=1`).
2. **Redis Connection & Memory Budget (Redis Cloud 30-Connection / 30 MB Cap):**
   - Shared API + embedded worker opens: `1` shared producer + `1` BullMQ base worker client + `3` BullMQ internal blocking duplicates (`notifications`, `push-receipts`, `emails`) + `1` `webhookWakeupSub` = **~6–8 persistent connections** (leaving >20 connections free).
   - **BullMQ Pruning Adjustment (CRITICAL):** Current `DEFAULT_JOB_OPTIONS` (`bullmq.types.ts`) retains `1,000` completed jobs and `5,000` failed jobs (`7 days`). Under 30 MB Redis Cloud, lower cloud defaults via env/config to **`removeOnComplete: { age: 3600, count: 50 }`** and **`removeOnFail: { age: 86400, count: 100 }`** so job payloads never trigger Redis OOM write errors.
3. **PostgreSQL Connection & Neon Compute-Hours Budget (100 CU-hrs/mo per project):**
   - Co-location shares the **same** 3 Prisma singleton pools (`connection_limit=3` or `5` per DB = max **9–15** connections total, routed through Neon's `-pooler` PgBouncer).
   - **Neon Auto-Suspend Synergy:** While Render is awake (active testing), timers (`WebhookWorker` 30s idle cap, `OutboxRecovery` 60s, `ReceiptSweep` 60s, `BillingLifecycleSweeper` 60s) query Neon. **When Render spins down after 15 min of HTTP inactivity, all in-process timers halt automatically, allowing all 3 Neon projects to scale to zero 5 minutes later!**
   - **CRITICAL WARNING — DO NOT USE AN EXTERNAL 5-MINUTE KEEP-ALIVE PINGER AGAINST `/readyz`!** Pinging `/readyz` every 5–14 minutes to keep Render awake 24/7 will also keep all 3 Neon DBs awake 24/7 (`~720 hrs × 0.25 CU = 180 CU-hrs/project/month`), exhausting Neon's `100 CU-hrs/project` limit in ~16 days! Instead, let Render + Neon sleep cleanly when idle, and handle the 30–60s wake-up gracefully in the mobile app (P0 task `M-03`).
   - *(Optional nuance: If you ever want Render warm during a live scheduled demo window, hit `/healthz` — NOT `/readyz` — or manually open `/readyz` 60 seconds before testing.)*
4. **Clean Process Shutdown & Import Safety:**
   - Guard `packages/server/src/worker.ts` lines 504–526 so standalone execution only triggers when `worker.ts` is the direct entrypoint (not when imported by `server.ts`).
   - In `packages/server/src/server.ts`, when `process.env.WORKER_EMBEDDED_MODE === 'true'`, invoke `startWorker()` after HTTP listen, and register `workerRuntime.stop()` inside `LifecycleManager.shutdown()` BEFORE closing shared Redis/Prisma clients.
   - **PRD Trade-Off (`AR-14`):** Running embedded mode trades 24/7 idle background execution for $0 hosting (background timers pause while Render sleeps and catch up automatically on wake via `OutboxRecovery`, `PaymentSweeper`, and `BillingLifecycleSweeper`). Separate-process isolation (`npm run dev` + `npm run worker:dev`) remains 100% intact for local demonstration and paid P2 production scaling.

### 4.4 Recommended Cloud Topology Diagram

```mermaid
flowchart TB
    Mobile["Standalone Android APK (21.17 MB, EAS Free)<br/>HTTPS Only · Zero Dev Launcher · Zero Secrets"]
    FCM["Expo Push Service + Firebase FCM v1 ($0)"]
    FLW["Flutterwave API v3 Test Sandbox ($0)"]
    Gmail["Google Gmail API (HTTPS :443, 500/day, $0)"]
    GoogleOIDC["Google OIDC JWKS (HTTPS :443, $0)"]

    subgraph Render["Render Free Web Service ($0 · 512 MB RAM · 750 hrs/mo · Auto-HTTPS)"]
        API["Express REST API + /i Invite Redirect + /v1/webhooks/flutterwave"]
        Worker["Embedded Worker (WORKER_EMBEDDED_MODE=true)<br/>BullMQ (notifications/receipts/emails) + Webhook/Payment/Billing Sweepers"]
    end

    subgraph Neon["Neon Free Serverless PostgreSQL ($0 · 3 Separate Projects · Same Region)"]
        DirDB[("Project 1: rota-directory<br/>1 GB · 100 CU-hr/mo")]
        Sh0DB[("Project 2: rota-shard-0<br/>1 GB · 100 CU-hr/mo · btree_gist")]
        Sh1DB[("Project 3: rota-shard-1<br/>1 GB · 100 CU-hr/mo · btree_gist")]
    end

    Redis[("Redis Cloud Essentials Free ($0)<br/>30 MB · 30 Conns · Unlimited Commands · rediss://")]

    Mobile -->|"HTTPS REST + Auth"| API
    FLW -->|"HTTPS POST /v1/webhooks/flutterwave"| API
    API <-->|"Verify Tx / Checkout"| FLW
    API <-->|"JWKS Verify"| GoogleOIDC
    API & Worker -->|"HTTPS :443"| Gmail
    Worker -->|"HTTPS Push Tickets & Receipts"| FCM
    FCM -->|"OS Push Notification"| Mobile
    API & Worker -->|"PgBouncer -pooler TLS"| DirDB & Sh0DB & Sh1DB
    API & Worker <-->|"rediss:// TLS (6-8 conns)"| Redis
```

### 4.5 Exact Step-by-Step Deployment Procedure (Pre-Provisioning Blueprint)

> **Region Co-Location Rule:** Provision Render, all 3 Neon projects, and Redis Cloud in the **same geographic region** (e.g., **AWS `us-east-1` / Virginia** or **AWS `eu-central-1` / Frankfurt** — pick whichever is closest to your testers and supported across all three providers) to keep DB/Redis WAN RTT at `2–10 ms` instead of `80–150 ms`.

#### Step 1: Pre-Deployment Code Fixes (Local — Before Git Push)
1. Merge concurrent agents' fixes (`apiConfig.ts`, `googleAuth.ts`, `SplashScreen.tsx`).
2. Wire `WORKER_EMBEDDED_MODE` cleanly in `server.ts`, `worker.ts`, and `lifecycle.ts`; make `ARGON2_MAX_CONCURRENCY` configurable via env (default `4` local, set `2` on Render); make BullMQ `removeOnComplete`/`removeOnFail` retention bounds configurable for 30 MB Redis.
3. Cleanly remove/archive the 2 quarantined Paystack migration folders from `packages/server/prisma/directory/migrations/` and `packages/server/prisma/shard/migrations/` (after confirming live local DB histories do not contain them — already verified in INT-6).
4. Add cold-start resilience to `packages/mobile/src/services/apiClient.ts` (e.g., bounded retry / 25–30s cold-start timeout on initial wake-up + clear `"Connecting to server..."` UX) so Render Free's 30–60s spin-up does not fail testers with `Request timed out after 8000ms`.
5. Add a `"beta"` (or configure `"production"`) standalone HTTPS APK profile in `packages/mobile/eas.json` (`"android": { "buildType": "apk" }`).
6. Run full typechecks (`npm run typecheck`) and test suites (`npm test`), verify `git status` excludes all secrets/dumps, commit, and push to GitHub.

#### Step 2: Provision 3 Neon PostgreSQL Projects ($0)
1. Create a Neon account (`neon.tech`, no credit card).
2. Create **3 separate projects** in the **same AWS region** (e.g., `aws-eu-central-1` or `aws-us-east-1`):
   - `rota-directory`
   - `rota-shard-0`
   - `rota-shard-1`
3. For each project, copy **both**:
   - **Pooled URL (`-pooler` hostname)** -> for Render runtime (`DIRECTORY_DATABASE_URL`, `SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`, append `&pgbouncer=true&connection_limit=4&pool_timeout=15`).
   - **Direct URL (non-pooler hostname)** -> for running Prisma migrations (`prisma migrate deploy` requires direct connections for advisory locks).

#### Step 3: Run Migrations & Seed Plan Rows on Neon (From Local CLI — One-Time)
1. Using the **Direct URLs** in a temporary shell session (never saved to repo):
   - Run `npm run --workspace=@rota/server db:migrate:deploy:all` (deploys Directory -> Shard 0 -> Shard 1 sequentially).
   - Verify `npm run --workspace=@rota/server db:migrate:status` shows **0 pending / 0 failed** across all 3 targets.
2. Verify `btree_gist`, `shift_no_overlap`, and `ledger_no_update_delete` triggers exist on Shard 0 & Shard 1, and insert the 3 catalog `Plan` rows (`STARTER`, `TEAM`, `BUSINESS`) into both shards (matching `BILLING_PLANS` in `billing.constants.ts`).

#### Step 4: Provision Redis Cloud Free Database ($0)
1. Create a Redis Cloud account (`redis.io/try-free`, no credit card).
2. Create a **Fixed 30 MB Free** subscription in the **same AWS region** as Render & Neon.
3. Enable TLS if available (or copy the `redis://default:<password>@<host>:<port>` / `rediss://...` endpoint) and verify `PING -> PONG` locally. Set eviction policy to **`noeviction`** (strictly required by BullMQ so active queue keys are never silently evicted!).

#### Step 5: Provision Render Free Web Service ($0)
1. Create a Render account (`render.com`, no credit card) connected to your GitHub repo.
2. Create **1 Web Service** (Free instance, same region):
   - **Branch:** `feature/mobile-redesign-v2` (or `main` once merged)
   - **Root Directory:** `.` (monorepo root)
   - **Build Command:** `npm ci && npm run build`
   - **Start Command:** `npm run --workspace=@rota/server start`
   - **Health Check Path:** `/healthz` *(do NOT use `/readyz` as Render's periodic probe or it may wake Neon unnecessarily!)*
3. Configure exact **Render Environment Variables**:

| Environment Variable | Required Value / Format | Critical Notes |
|---|---|---|
| `NODE_ENV` | `production` | Enables HTTPS guard, production CSP, strict secret checks |
| `PORT` | *(Render auto-injects, e.g. `10000`)* | `server.ts` reads `env.PORT` cleanly (never `3001`) |
| `TRUST_PROXY` | `1` | **MANDATORY** — without this, `req.secure` is `false` behind Render TLS proxy and ALL API calls return `403 HTTPS_REQUIRED`! |
| `PUBLIC_APP_URL` | `https://<your-service>.onrender.com` | **MANDATORY** — `teams.service.ts` uses `PUBLIC_APP_URL` (NOT `API_BASE_URL`) to generate invite links `https://.../i#<token>` |
| `API_BASE_URL` | `https://<your-service>.onrender.com` | Kept aligned with `PUBLIC_APP_URL` |
| `DIRECTORY_DATABASE_URL` | Neon `rota-directory` **pooled** URL (`?sslmode=require&pgbouncer=true&connection_limit=4`) | Runtime Directory DB |
| `SHARD_0_DATABASE_URL` | Neon `rota-shard-0` **pooled** URL (`?sslmode=require&pgbouncer=true&connection_limit=4`) | Runtime Shard 0 |
| `SHARD_1_DATABASE_URL` | Neon `rota-shard-1` **pooled** URL (`?sslmode=require&pgbouncer=true&connection_limit=4`) | Runtime Shard 1 |
| `REDIS_URL` | Redis Cloud connection string | Must use `noeviction` policy |
| `REDIS_CONNECT_TIMEOUT_MS` | `5000` | Cloud WAN headroom (vs local `2000ms`) |
| `REDIS_COMMAND_TIMEOUT_MS` | `5000` | Cloud WAN headroom |
| `WORKER_EMBEDDED_MODE` | `true` | Runs BullMQ + Webhook/Payment/Billing sweepers in-process |
| `ARGON2_MAX_CONCURRENCY` | `2` | Caps Argon2 RAM at `128 MiB` inside 512 MB container |
| `JWT_SECRET` | New 64-char crypto-random string | Must NOT contain `"development"` or `"example"` |
| `AUTH_OTP_PEPPER` | New 64-hex-char random string (`crypto.randomBytes(32).toString('hex')`) | Distinct from local dev pepper |
| `GOOGLE_WEB_CLIENT_ID` | `1008481444306-6bgbncghh91bvcacmbu61g4onnp2co54.apps.googleusercontent.com` | Matches mobile `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` |
| `EMAIL_PROVIDER` | `gmail_api` | Uses HTTPS :443 (immune to Render SMTP block) |
| `GMAIL_CLIENT_ID` | Existing server-side Gmail API OAuth client ID | From local `.env` |
| `GMAIL_CLIENT_SECRET` | Existing server-side Gmail API OAuth client secret | From local `.env` |
| `GMAIL_REFRESH_TOKEN` | Existing Personal-mode refresh token | From local `.env` |
| `GMAIL_SENDER_ADDRESS` | Dedicated Gmail sender address | From local `.env` |
| `FLW_PUBLIC_KEY` | `FLWPUBK_TEST-...` | Test mode strictly enforced by `env.ts` |
| `FLW_SECRET_KEY` | `FLWSECK_TEST-...` | Test mode strictly enforced by `env.ts` |
| `FLW_SECRET_HASH` | Strong random token matching Flutterwave Dashboard | Verified via `crypto.timingSafeEqual` |
| `EXPO_PROJECT_ID` | `7a12c961-ef30-4044-aaa6-d0765e895977` | Matches `packages/mobile/app.json` |
| `EXPO_ACCESS_TOKEN` | *(Optional)* Expo push access token | Leave blank unless push security enabled on Expo |
| `OWNER_COUNTS_AS_SEAT` | `true` | Preserves current `OQ-06` baseline |

4. Deploy and smoke-test via HTTPS:
   - `GET https://<your-service>.onrender.com/healthz` -> `200 OK`
   - `GET https://<your-service>.onrender.com/readyz` -> `200 OK` with `directory: "connected"`, `shard0: "connected"`, `shard1: "connected"`, `redis: "connected"`
   - `GET https://<your-service>.onrender.com/i/redirect.js` -> `200 OK`, `Content-Encoding: gzip`, canonical `rota://invite/` without `__expo_url`
   - `HTTP` (non-TLS) check -> confirms `403 HTTPS_REQUIRED` / TLS redirect.

#### Step 6: Configure Flutterwave Test Webhook & Google/Firebase Credentials
1. **Flutterwave Test Dashboard -> Settings -> Webhooks:**
   - URL: `https://<your-service>.onrender.com/v1/webhooks/flutterwave`
   - Secret Hash: exact match to `FLW_SECRET_HASH` on Render
   - Enable `charge.completed` webhook events.
2. **Google Cloud Console & Firebase Console (`com.rota.app`):**
   - Run `eas credentials -p android` (for the target `beta`/`production` profile) to read the exact Android keystore **SHA-1** fingerprint.
   - Confirm that exact SHA-1 is registered in:
     1. Google Cloud Console -> Credentials -> Android OAuth 2.0 Client (`1008481444306-jkuscg61...`)
     2. Firebase Console -> Project Settings -> Android App (`com.rota.app`) -> SHA certificate fingerprints.
   - Confirm Firebase **FCM v1 Service Account JSON** is uploaded in EAS Credentials (`eas credentials -p android` -> Push Notifications) so Expo Push Service can deliver real notifications to external testers' Android phones.

### 4.6 Expected Monthly Cloud Costs

| Service | Tier | Expected Monthly Cost | Credit Card Required? |
|---|---|---:|---|
| Render Web Service (API + Embedded Worker) | Free (512 MB, 750 hrs/mo) | **$0.00** | No |
| Neon PostgreSQL × 3 Projects (`directory`, `shard0`, `shard1`) | Free (1 GB & 100 CU-hrs/mo each) | **$0.00** | No |
| Redis Cloud (Cache + Rate Limits + BullMQ) | Essentials Fixed 30 MB Free | **$0.00** | No |
| Gmail API (Transactional OTP & Invite Email) | Personal Mode (500 emails/day) | **$0.00** | No |
| Flutterwave API v3 | Test Sandbox | **$0.00** | No |
| Expo EAS Build + Expo Push + Firebase FCM v1 | Free Tier (30 Android builds/mo) | **$0.00** | No |
| Sentry (P1) | Developer Free Plan (5k errors/mo) | **$0.00** | No |
| **TOTAL ONGOING MONTHLY COST** | | **$0.00 / month** | **Zero card exposure** |

---

## 5. Final Standalone Mobile Release Plan

### 5.1 Required Release Configuration (`packages/mobile/eas.json`)

Create a dedicated **`beta`** profile (or update **`production`**) in `packages/mobile/eas.json` for external sideloadable APK distribution:

```json
"beta": {
  "distribution": "internal",
  "android": {
    "buildType": "apk"
  },
  "env": {
    "EXPO_PUBLIC_API_URL": "https://<your-service>.onrender.com",
    "EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID": "1008481444306-jkuscg61ppjnk9eq4drknk5smj4rfs10.apps.googleusercontent.com",
    "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID": "1008481444306-6bgbncghh91bvcacmbu61g4onnp2co54.apps.googleusercontent.com"
  }
}
```

### 5.2 Non-Negotiable Release Guardrails Preserved

| Requirement | How It Is Guaranteed | Verification Check |
|---|---|---|
| **Max APK Size `<= 55 MB`** | `withAndroidReleaseOptimizations.js` (`arm64-v8a,armeabi-v7a`, R8 minify, resource shrink, PNG crunch, `expo.useLegacyPackaging=true`), 7-weight font subpaths, `babel-plugin-lucide-subpaths.js`, resized `welcome-hero.jpg` -> proven **`21.17 MB`** (`33.83 MB` margin) | Measure downloaded `.apk` size (`<= 55 MB`) and inspect ZIP entries (`0` `x86`/`x86_64`) |
| **Original Visual Identity & Splash** | Branded `RotaSplash` restored by concurrent visual agent; `app.json` splash colors (`#F5FBF8` / `#0B1511`), icon, and adaptive icon untouched | Visual check on cold launch (light + dark mode) |
| **Production HTTPS Enforcement** | Because `EAS_BUILD_PROFILE !== 'preview'` and `ROTA_PREVIEW_CLEARTEXT_HOST` is absent, `withPreviewNetworkSecurityConfig.js` is a **complete no-op**; `apiConfig.ts` strictly enforces `https://` | `npx expo config --type introspect` confirms zero cleartext config; `.hbc` contains `https://<render-url>` and `0` LAN IPs |
| **Zero Metro / Dev Launcher** | `developmentClient` omitted; `expo-dev-launcher` stripped in release build (`DEV_LAUNCHER_ENTRY_HITS = 0`) | Cold-start & warm-start invite tap opens Rota directly |
| **Zero Mobile Secrets (`NFR-010`)** | Only public URL and public OAuth client IDs in `EXPO_PUBLIC_*`; auth tokens strictly in `expo-secure-store` | Static scan `MOBILE_SECRET_HITS = 0` |
| **R8 / Native Compatibility** | Keep rules in `withAndroidReleaseOptimizations.js` preserve Nitro Google Sign-In, Credential Manager, and Expo Linking lifecycle listeners | Inspect `classes.dex` + physical Google Sign-In & deep-link test |

### 5.3 Build Consolidation Strategy (Minimizing Remaining EAS Builds)

**Estimated Remaining EAS APK Builds: 1 Primary Build (+ 1 Contingency Build = 1–2 Builds Total)**

Do **not** spend an EAS build on another LAN-only `preview` APK if cloud deployment can go live within 24–36 hours:
1. **Wait** until the two concurrent agents finish (`apiConfig`/`googleAuth` static env + `RotaSplash` restoration) AND the backend P0 cloud wiring + Render deployment are live and `/readyz` returns `200 OK`.
2. **Build #1 (Consolidated Cloud Beta APK — `eas build -p android --profile beta`):** Combines ALL pending mobile fixes (`BUG-040`/`050` static env fix, `BUG-049`, `BUG-036` flicker fix, `BUG-043`/`044` scheduling, splash restoration, performance optimisations, and Render cold-start handling) pointing directly at `https://<your-service>.onrender.com`. Run the complete physical E2E suite on Phone 1 + Phone 2 directly against the live cloud backend.
3. **Build #2 (Contingency Polish APK — only if needed):** Triggered *only* if physical E2E on Build #1 uncovers a mobile defect requiring a JS/native fix before handing the APK download link to external testers on Sunday, Dec 13.

---

## 6. Prioritised Completion Roadmap (Target: Sunday, December 13, 2026)

### 6.1 Master Outstanding Task Checklist

| Task ID | Task Description | Status | Priority | Dependencies | Est. Effort | Parallelizable? | Acceptance Criteria |
|---|---|---|---|---|---|---|---|
| **T-01** | Complete & verify concurrent API/Google static env fix (`apiConfig.ts`, `googleAuth.ts`) + Babel AST test | In Progress (Other Agent) | **P0** | None | 0.5–1h | Yes (active) | Static `process.env.EXPO_PUBLIC_*` reads verified via Babel transform test; 3x typecheck + mobile suite PASS |
| **T-02** | Complete & verify concurrent visual/splash regression fix (`SplashScreen.tsx` restoration) | In Progress (Other Agent) | **P0** | None | 0.5–1h | Yes (active) | Original branded splash visibly renders on launch without violating `<= 3s` cold start; deep-link launch remains fast |
| **T-03** | Implement `WORKER_EMBEDDED_MODE=true` (`server.ts`, `worker.ts`, `lifecycle.ts`), configurable `ARGON2_MAX_CONCURRENCY=2`, and cloud-safe BullMQ job retention (`50`/`100`) | Not Started | **P0** | None | 2–3h | Yes (with T-01/T-02) | Server starts HTTP + embedded worker cleanly with `WORKER_EMBEDDED_MODE=true`, shuts down gracefully on SIGTERM without leaking handles; unit tests PASS |
| **T-04** | Quarantine cleanup: remove/archive the 2 unused Paystack migration folders from `prisma/*/migrations/`; verify `prisma migrate status` & plan-seed script | Not Started | **P0** | None | 1h | Yes (with T-03) | Fresh scratch DB deploys all Directory + Shard migrations cleanly with zero Paystack drift |
| **T-05** | Mobile cloud cold-start resilience (`apiClient.ts` cold-start timeout/retry + `"Waking up server..."` UX) + `eas.json` `beta` HTTPS APK profile | Not Started | **P0** | T-01 | 1.5–2h | After T-01 | Simulated 35s cold-start wakes Render cleanly instead of failing at 8s; `eas.json` `beta` profile enforces HTTPS with zero cleartext config |
| **T-06** | Clean Git commit & push of verified workspace to GitHub (`feature/mobile-redesign-v2` / `main`) | Not Started | **P0** | T-01..T-05 | 0.5h | No | `git status` clean; zero secrets/dumps tracked; 3x `tsc --noEmit` + full isolated Vitest suite PASS |
| **T-07** | Provision 3 Neon DBs, Redis Cloud 30 MB (`noeviction`), and Render Free Web Service; run `db:migrate:deploy:all` via direct URLs + seed `Plan` rows; configure env vars & Flutterwave webhook | Not Started | **P0** | T-06 + Owner accounts/creds | 2–3h | Partially (account creation in parallel with T-03..T-05) | `GET /readyz` = `200 OK` (all 3 PG DBs + Redis connected); `/i/redirect.js` gzipped HTTPS; Flutterwave test webhook accepted (`200`) |
| **T-08** | Verify Android EAS signing SHA-1 in GCP OAuth & Firebase Console + verify FCM v1 credentials in EAS | Not Started | **P0** | Owner GCP/Firebase access | 0.5–1h | Yes (with T-07) | `eas credentials -p android` SHA-1 matches GCP Android OAuth client & Firebase; FCM v1 push key active |
| **T-09** | Trigger **Build #1**: Standalone Cloud Beta APK (`eas build -p android --profile beta`) & run binary verification | Not Started | **P0** | T-06, T-07, T-08 | 0.5h (+10–15m EAS queue) | No | APK `<= 55 MB` (~21–22 MB), `DEV_LAUNCHER_HITS = 0`, `MOBILE_SECRET_HITS = 0`, `https://` baked in |
| **T-10** | Full 2-phone physical Android E2E pass (`INT-7` + `INT-8`) on Build #1 against live Render cloud (Auth, Google Sign-In + Profile, Team Creation, Invite Deep-Link & Accept, RBAC, Overnight/24h Shifts, Swaps, Flutterwave Checkout + Public Webhook, Real FCM Push, Offline/Settings) | Not Started | **P0** | T-09 | 3–4h | No | All P0 physical test scenarios PASS on external cellular/Wi-Fi without laptop/Metro |
| **T-11** | Contingency bugfix + **Build #2** (only if T-10 reveals a mobile blocker) & external tester distribution packet (APK link + test instructions + Flutterwave test card notes) | Conditional | **P0 (if needed)** | T-10 | 1–3h | No | External tester installs APK on non-dev phone over mobile data and completes onboarding + shift + push |
| **T-12** | Wire `@sentry/node` & `@sentry/react-native` (`AR-16`), publish Google OAuth Consent Screen to Production, capture Gmail SPF/DKIM/DMARC headers, run gated `shift-concurrency.test.ts` on scratch DB | Not Started | **P1** | T-10 | 3–4h | Yes (can start Sat PM / Sun AM) | Sentry receives test error from Render & Android; any Google user can sign in; concurrency suite PASS |
| **T-13** | Author `SECURITY.md`, `STATE.md`, `LEARNING-LOG.md` & record 3-min demo video (for graduation submission / public beta docs) | Not Started | **P1** | T-10 | 3–4h | Yes (after T-10) | All PRD Section 22 documentation artifacts present and evidence-backed |
| **T-14** | Commercial production upgrades: Paid always-on Render API + separate Worker (`AR-14`), custom domain + Brevo/Resend email + Android App Links, automated renewal attempt producer, live Flutterwave merchant keys, Play Store `.aab` | Not Started | **P2** | Post-MVP | Multi-day | Post-MVP | Commercial SLA (`NFR-001` <500ms P95 with zero cold starts) and live revenue enabled |

### 6.2 Day-by-Day Execution Schedule (Wed Dec 9 – Sun Dec 13, 2026)

| Day | Focus & Goal | Tasks Executed | Milestone / Exit Gate |
|---|---|---|---|
| **Wed, Dec 9 (Today)** | Finish concurrent mobile fixes + create cloud accounts + start P0 backend cloud wiring | Finish **T-01** & **T-02**; Owner creates Neon, Redis Cloud, and Render accounts (no card); start **T-03** (embedded worker) & **T-04** (Paystack migration cleanup) | All local code blockers underway; cloud accounts ready |
| **Thu, Dec 10** | Complete P0 backend + mobile cloud-readiness code; push clean branch to GitHub | Finish **T-03**, **T-04**, **T-05** (cold-start timeout + `eas.json` `beta` profile); run full typecheck + Vitest regression; execute **T-06** (clean Git commit & push) | Remote GitHub branch is 100% cloud-deployable and green |
| **Fri, Dec 11** | Provision $0 cloud stack, deploy backend, verify OAuth/FCM, and build Cloud Beta APK #1 | Execute **T-07** (3 Neon DBs, migrations, Redis Cloud, Render deploy, Flutterwave webhook) + **T-08** (EAS SHA-1 / GCP / FCM check) + **T-09** (**EAS Build #1**) | Live `https://<service>.onrender.com/readyz` = 200 OK; standalone HTTPS APK (`~21.5 MB`) ready to install |
| **Sat, Dec 12** | Full 2-phone physical E2E verification over cellular/external Wi-Fi + contingency fixes | Execute **T-10** (complete INT-7 + INT-8 physical matrix on Build #1); if any mobile defect appears, fix and cut **T-11** (**Build #2**); capture physical startup/perf timings | All P0 physical E2E flows PASS without laptop or Metro |
| **Sun, Dec 13 (Launch Day)** | External tester smoke test + P1 beta hardening | Share APK download URL + tester guide with 2–5 external testers; execute **T-12** (Google OAuth consent publish, Gmail header capture, Sentry if time permits) & start **T-13** docs | **Functional MVP live in cloud & verified by external testers** |

### 6.3 Public Beta Readiness vs. Full Commercial Production Readiness

| Dimension | Functional MVP / Closed External Beta (Target: Sun Dec 13, 2026) | Full Commercial Production (Post-MVP) |
|---|---|---|
| **Hosting & Cost** | Render Free + 3x Neon Free + Redis Cloud 30 MB Free (**$0/mo**) | Render Paid Web ($7) + Dedicated Worker ($7) + Neon Launch / Managed PG + Redis Paid (**~$35–60/mo**) |
| **Cold Starts & SLA** | 30–60s cold start after 15m idle, handled cleanly by mobile UX | Zero cold starts; always-on `P95 < 500 ms` (`NFR-001`) |
| **Worker Topology** | Embedded in-process (`WORKER_EMBEDDED_MODE=true`), catches up on wake | Separate isolated worker process (`AR-14`), 24/7 autonomous sweepers |
| **Payments** | Flutterwave v3 **Test Mode** + public webhooks + zero-trust verify | Flutterwave **Live** merchant keys + automated period-boundary renewal attempts + legal refund policy |
| **Email Delivery** | Dedicated Gmail API (HTTPS, 500/day, delivers to any tester) | Brevo / Resend on verified custom domain (`no-reply@getrota.app`) with SPF/DKIM/DMARC |
| **Mobile Distribution** | Signed standalone `.apk` (`~21.5 MB`, sideloaded via direct EAS link) | Signed `.aab` on Google Play Store + Android App Links (`assetlinks.json`) + iOS App Store |
| **Monitoring & Docs** | Render live logs + `/readyz` + manual `pg_dump` backups (+ Sentry P1) | Sentry APM + automated daily off-site encrypted DB backups + alerting + `SECURITY.md` |

---

## 7. Decisions & Credentials Required From Product Owner

Before cloud provisioning and Build #1 can proceed, please confirm/provide the following:

1. **Approve the $0 Cloud Stack & Trade-Offs:**
   - Approve **Render Free (Web + Embedded Worker) + 3x Neon Free PostgreSQL Projects (`directory`, `shard0`, `shard1`) + Redis Cloud 30 MB Free + Gmail API (HTTPS)** at **$0.00/month**.
   - Acknowledge the two documented free-tier trade-offs for MVP/Beta: (a) 30–60s cold start after 15m inactivity (mitigated by mobile warm-up UX), and (b) in-process worker co-location on Render (separate worker preserved locally).
2. **Approve Consolidating Directly to Cloud Beta APK (Skipping Another LAN Preview APK):**
   - Confirm whether you want to skip rebuilding a LAN `192.168.100.19` preview APK and jump straight to **Build #1 (Standalone HTTPS Cloud Beta APK)** once Render is live (saves 1 EAS build and 1 full test cycle).
3. **Approve Removing/Archiving the 2 Quarantined Paystack Migration Folders:**
   - Authorize moving `20261125220000_add_provider_to_transaction_claim` and `20261125220000_add_provider_to_payment_attempt_and_subscription` out of `prisma/*/migrations/` so clean cloud deployments succeed without Paystack drift.
4. **Confirm Preferred Cloud Region:**
   - Choose **`eu-central-1` (Frankfurt)** *(lowest latency for Nigeria/West Africa & Europe)* or **`us-east-1` (Virginia)** *(lowest latency for North America)* — all 3 providers (Render, Neon, Redis Cloud) will be provisioned in this single region.
5. **Account & Credential Readiness (Owner Action in Provider Dashboards — Never Paste Secrets in Git):**
   - Create free accounts on **Neon** (`neon.tech`), **Redis Cloud** (`redis.io`), and **Render** (`render.com`) (zero credit card needed).
   - Confirm access to **GitHub** (to push the branch Render deploys from), **Flutterwave Test Dashboard** (to paste the Render webhook URL), **Google Cloud Console** (to verify Android release SHA-1 & OAuth consent screen), and **Firebase / Expo EAS** (to verify FCM v1 credentials).

---

## 8. Recommended Immediate Next Action

**Do NOT trigger any EAS APK build or provision Render yet until the two concurrent agents complete `T-01` (API/Google static env) and `T-02` (Splash restoration).**

Immediately upon your approval of Section 7, execute this exact 3-step sequence:
1. **Authorize one focused backend+mobile cloud-prep batch (`T-03`, `T-04`, `T-05`):** Wire `WORKER_EMBEDDED_MODE=true` + `ARGON2_MAX_CONCURRENCY=2` + Redis 30 MB BullMQ retention, archive the 2 quarantined Paystack migration folders, add Render cold-start resilience to `apiClient.ts`, and add the `beta` HTTPS APK profile to `eas.json`.
2. **In parallel (Owner, ~20 minutes):** Sign up for Neon (create `rota-directory`, `rota-shard-0`, `rota-shard-1` in Frankfurt or Virginia), Redis Cloud (30 MB Fixed Free, same region, `noeviction`), and Render (link GitHub repo).
3. **Commit, push, deploy to Render, verify `/readyz = 200 OK`, and cut Consolidated Cloud Beta APK #1** — putting you cleanly on track to complete full 2-phone physical verification Saturday and hand Rota to external testers by **Sunday, December 13, 2026**.
