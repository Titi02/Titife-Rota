# Rota Security Architecture & Threat Model

## 1. Security Overview & Scope

**Rota** is a multi-tenant mobile shift-scheduling, shift-swap, and seat-based subscription billing platform consisting of:

- **Mobile Client:** Expo React Native Android application (`packages/mobile`) communicating exclusively over HTTPS in cloud builds (`https://rota-api-xqu4.onrender.com`).
- **Backend API & Embedded Worker:** Node.js / Express / TypeScript REST API (`packages/server`) with Zod request validation, Redis rate limiting, and BullMQ background workers.
- **Database Tier:** Three PostgreSQL databases managed with Prisma — one Global Directory database (`User`, `RefreshToken`, `VerificationToken`, `UserTeam`, `Device`, `WebhookEvent`) and two horizontally partitioned Tenant Shards (`rota-shard-0`, `rota-shard-1`) routed by `MD5(teamId)[0..3] % 2`.
- **External Integrations:** Flutterwave API v3 (**Test Mode Only**), Google OAuth ID token verification, Expo Push / Firebase FCM v1, and Gmail API over HTTPS (`:443`).

Every mitigation documented below has been verified directly against the current repository source code and automated test suites. Areas that are partially mitigated or deferred for commercial hardening are explicitly noted.

---

## 2. Threat Model & Implemented Mitigations

### Threat 1 — Credential Stuffing & Brute-Force Password Attacks

- **Attack Vector:** Automated attackers submit high-volume login, registration, or password-change attempts using leaked password lists or weak user-chosen passwords.
- **Potential Impact:** Account takeover, unauthorized shift modifications, or memory exhaustion (OOM) on 512 MB cloud containers during concurrent password hashing.
- **Implemented Mitigation:**
  - **Argon2id Hashing (`m=65536` [64 MiB], `t=3`, `p=1`):** All passwords are hashed with Argon2id via `hashPassword()` and verified via `verifyPassword()`. A bounded concurrency semaphore (`ARGON2_MAX_CONCURRENCY`, default `4` locally / `2` on Render Free) caps concurrent hashing memory to prevent OOM DoS.
  - **Unified Password Policy:** Registration, Change Password, and Password Reset Confirmation all share `strongPasswordSchema` requiring 10–128 characters with at least one lowercase letter, uppercase letter, digit, and special character.
  - **Sliding-Window Rate Limiting:** Redis-backed sliding-window rate limiters (`RedisRateLimiter`) enforce per-IP/route limits with `429 TOO_MANY_REQUESTS` and `Retry-After` headers, plus a `failClosed` (`503 SERVICE_UNAVAILABLE`) mode for security-sensitive routes during Redis outages.
- **Evidence:**
  - [`packages/server/src/modules/auth/password.service.ts`](packages/server/src/modules/auth/password.service.ts)
  - [`packages/server/src/modules/auth/password.policy.ts`](packages/server/src/modules/auth/password.policy.ts)
  - [`packages/server/src/modules/auth/auth.schemas.ts`](packages/server/src/modules/auth/auth.schemas.ts)
  - [`packages/server/src/modules/settings/settings.schemas.ts`](packages/server/src/modules/settings/settings.schemas.ts)
  - [`packages/server/src/middleware/rateLimit.middleware.ts`](packages/server/src/middleware/rateLimit.middleware.ts)
  - Tests: [`password-policy.test.ts`](packages/server/src/__tests__/password-policy.test.ts), [`auth-ratelimit.test.ts`](packages/server/src/__tests__/auth-ratelimit.test.ts), [`auth.test.ts`](packages/server/src/__tests__/auth.test.ts)
- **Remaining Limitation:** `loginSchema` intentionally permits legacy shorter passwords (`min(1)`) so pre-policy accounts are not locked out until they rotate passwords; no CAPTCHA or account-lockout escalation beyond sliding-window rate limits is implemented.

---

### Threat 2 — Account Enumeration & Timing Side-Channels

- **Attack Vector:** An attacker probes login, registration, or password-reset endpoints and compares error messages or response latency to discover which email addresses have active accounts.
- **Potential Impact:** Targeted phishing, credential stuffing focused on confirmed accounts, and disclosure of employee membership.
- **Implemented Mitigation:**
  - **Constant-Work Dummy Verification:** When an email is not found during login (or on duplicate registration), `dummyVerifyPassword()` executes a full Argon2id verification against a pre-computed `m=65536, t=3, p=1` dummy hash to normalize response latency.
  - **Uniform Error Envelopes:** Login failures return identical generic `401 INVALID_CREDENTIALS` responses regardless of whether the email exists or the password is wrong. Password reset requests return anti-enumeration responses without revealing account existence.
- **Evidence:**
  - [`packages/server/src/modules/auth/password.service.ts`](packages/server/src/modules/auth/password.service.ts) (`DUMMY_HASH`, `dummyVerifyPassword`)
  - [`packages/server/src/modules/auth/auth.service.ts`](packages/server/src/modules/auth/auth.service.ts)
  - Tests: [`auth.test.ts`](packages/server/src/__tests__/auth.test.ts), [`password-reset.test.ts`](packages/server/src/__tests__/password-reset.test.ts)
- **Remaining Limitation:** Minor network jitter or database query timing differences remain possible outside Argon2id execution; registration still returns `409 EMAIL_UNAVAILABLE` for duplicate accounts per API contract.

---

### Threat 3 — Access Token Forgery & Stale Session Replay

- **Attack Vector:** An attacker attempts JWT algorithm confusion (`alg: "none"` or asymmetric key confusion), submits malformed/duplicate `Authorization` headers, or replays a previously stolen access token after the victim changes their password or signs out of all devices.
- **Potential Impact:** Unauthorized API access as the victim user until token expiry.
- **Implemented Mitigation:**
  - **Strict HS256 Verification:** `verifyAccessToken()` explicitly requires `header.alg === 'HS256'`, enforces a minimum 32-character `JWT_SECRET`, and compares HMAC-SHA256 signatures with `crypto.timingSafeEqual`. Access tokens expire after 15 minutes.
  - **Single-Bearer Header Validation:** `readSingleBearerCredential()` rejects missing, malformed, or ambiguous multi-header `Authorization` values with `401 UNAUTHORIZED`.
  - **Immediate Revocation via `authEpoch`:** On every authenticated request, `createAuthMiddleware()` fetches the user's current `authEpoch` from the Directory database and rejects tokens whose `epoch` claim does not match (`401 TOKEN_EXPIRED`). Password changes, password resets, and logout-all increment `authEpoch`.
- **Evidence:**
  - [`packages/server/src/modules/auth/token.service.ts`](packages/server/src/modules/auth/token.service.ts)
  - [`packages/server/src/middleware/auth.middleware.ts`](packages/server/src/middleware/auth.middleware.ts)
  - [`packages/server/src/middleware/authorizationHeader.ts`](packages/server/src/middleware/authorizationHeader.ts)
  - Tests: [`auth.test.ts`](packages/server/src/__tests__/auth.test.ts), [`settings.test.ts`](packages/server/src/__tests__/settings.test.ts)
- **Remaining Limitation:** Because `authEpoch` is checked per request against Directory DB, access revocation is immediate, at the trade-off of one primary-key lookup per authenticated request.

---

### Threat 4 — Refresh Token Theft & Replay

- **Attack Vector:** A malicious actor exfiltrates a long-lived refresh token (30-day TTL) and uses it to mint new access tokens silently alongside or after the legitimate client.
- **Potential Impact:** Persistent account compromise lasting up to 30 days.
- **Implemented Mitigation:**
  - **Opaque Hashed Tokens:** Refresh tokens are generated with 32 bytes of CSPRNG entropy (`crypto.randomBytes(32)`) and stored exclusively as SHA-256 hashes in the Directory `RefreshToken` table — never plaintext.
  - **Atomic Token Rotation:** Each `POST /v1/auth/refresh` revokes the presented token and issues a replacement token bound to the same `familyId`.
  - **Reuse Detection & Family Revocation:** Presenting an already-revoked refresh token triggers revocation of the entire token `familyId`, terminating both the attacker's and compromised session's refresh chain immediately.
- **Evidence:**
  - [`packages/server/src/modules/auth/token.service.ts`](packages/server/src/modules/auth/token.service.ts)
  - [`packages/server/src/modules/auth/auth.service.ts`](packages/server/src/modules/auth/auth.service.ts)
  - Tests: [`auth.test.ts`](packages/server/src/__tests__/auth.test.ts)
- **Remaining Limitation:** A narrow single-retry grace window is supported only for transient mobile network disconnects during rotation; sustained theft requires the legitimate client to trigger a refresh or logout-all to detect reuse.

---

### Threat 5 — OTP Brute-Force, Cross-Context Replay & Plaintext Queue Exposure

- **Attack Vector:** An attacker brute-forces 6-digit email verification or password-reset OTPs, replays an email-verification OTP on the password-reset endpoint, or intercepts OTP emails transiting an unencrypted Redis queue.
- **Potential Impact:** Unauthorized email verification or account takeover via password reset.
- **Implemented Mitigation:**
  - **Context-Bound Keyed HMAC-SHA256:** `computeOtpHash()` hashes `${userId}:${purpose}:${challengeId}:${otp}` using a 64-hex-character server-side pepper (`AUTH_OTP_PEPPER`), preventing rainbow tables and cross-purpose replay. Comparisons use `crypto.timingSafeEqual`.
  - **Strict Challenge Limits:** `OTP_CONFIG` enforces 6-digit CSPRNG codes (`crypto.randomInt`), 10-minute expiration, 60-second resend cooldown, and a maximum of 5 verification attempts.
  - **Single-Use Reset Grants:** Verified password-reset OTPs issue a 32-byte `pra_` reset authorization grant stored only as a SHA-256 hash with a 5-minute TTL and constant-time verification (`verifyResetGrantToken()`).
  - **Non-TLS Redis Email Guard:** When `REDIS_URL` uses non-TLS `redis://`, OTP emails bypass the BullMQ Redis queue and are dispatched directly over HTTPS via the Gmail API (`:443`), preventing plaintext OTPs from traversing unencrypted Redis.
- **Evidence:**
  - [`packages/server/src/modules/auth/otp.service.ts`](packages/server/src/modules/auth/otp.service.ts)
  - [`packages/server/src/modules/auth/auth.service.ts`](packages/server/src/modules/auth/auth.service.ts)
  - [`packages/server/src/modules/auth/email.service.ts`](packages/server/src/modules/auth/email.service.ts)
  - Tests: [`auth-otp-lifecycle.test.ts`](packages/server/src/__tests__/auth-otp-lifecycle.test.ts), [`password-reset.test.ts`](packages/server/src/__tests__/password-reset.test.ts), [`email.service.test.ts`](packages/server/src/__tests__/email.service.test.ts)
- **Remaining Limitation:** `env.ts` currently provides a development fallback default for `AUTH_OTP_PEPPER`; production deployments must explicitly set a unique 64-hex secret in Render environment variables.

---

### Threat 6 — Cross-Tenant Data Access & IDOR Across Teams and Shards

- **Attack Vector:** An authenticated user belonging to Team A guesses or intercepts a `teamId`, `shiftId`, `swapId`, or `paymentAttemptId` belonging to Team B (on the same shard or the other shard) to read or mutate another business's records.
- **Potential Impact:** Cross-tenant data breach, schedule sabotage, or billing manipulation.
- **Implemented Mitigation:**
  - **Mandatory Shard-Scoped Membership Middleware:** Every `/v1/teams/:teamId/*` route runs `requireTeamMember()`, which deterministically resolves the shard (`resolveTeamShard(teamId)`), queries `membership.findUnique({ where: { teamId_userId } })` on that shard, and returns `404 TEAM_NOT_FOUND` for non-members (preventing existence disclosure).
  - **Physical Two-Shard Separation:** Team-scoped tables live in separate PostgreSQL databases (`rota-shard-0` and `rota-shard-1`) with zero cross-shard foreign keys. All entity queries scope strictly by `req.teamId` on `req.shardClient`.
- **Evidence:**
  - [`packages/server/src/middleware/team.middleware.ts`](packages/server/src/middleware/team.middleware.ts)
  - [`packages/shared/src/router.ts`](packages/shared/src/router.ts)
  - Tests: [`rbac.test.ts`](packages/server/src/__tests__/rbac.test.ts), [`team-management.test.ts`](packages/server/src/__tests__/team-management.test.ts), [`notification-live.integration.test.ts`](packages/server/src/__tests__/integration/notification-live.integration.test.ts)
- **Remaining Limitation:** Live cross-shard integration tests are gated behind `RUN_LIVE_INTEGRATION_TESTS` and run manually against local disposable databases rather than in automated CI.

---

### Threat 7 — Privilege Escalation (RBAC & Subscription Restriction Bypass)

- **Attack Vector:** A Staff member attempts Manager/Owner actions (creating/deleting shifts, inviting/removing members, approving swaps, accessing billing), or a Manager attempts Owner-only billing/role-transfer actions, or a team with an expired/unpaid subscription attempts write operations.
- **Potential Impact:** Unauthorized schedule/roster changes, billing tampering, or unpaid service abuse.
- **Implemented Mitigation:**
  - **Server-Side RBAC Middleware:** `requireRole(allowedRoles)` verifies `req.user` (`401`), validates `req.userRole` against the strict `Owner | Manager | Staff` enum (`toApiRole`), and rejects unauthorized roles with `403 FORBIDDEN`. Unknown/unmapped roles are rejected without defaulting.
  - **Fail-Closed Subscription Gate:** `enforceActiveSubscription()` checks the team's shard `Subscription` record via `isSubscriptionWriteAllowed()` (allowing active plans and the 3-day `PAST_DUE` grace period, rejecting unpaid/restricted teams with `402 TEAM_RESTRICTED`). Missing shard or team context fails closed with `503 DATABASE_UNAVAILABLE`.
  - **Self-Approval Prevention:** Swap approval workflows enforce server-side guards preventing requesters from self-approving their own swap requests.
- **Evidence:**
  - [`packages/server/src/middleware/rbac.middleware.ts`](packages/server/src/middleware/rbac.middleware.ts)
  - [`packages/server/src/middleware/team.middleware.ts`](packages/server/src/middleware/team.middleware.ts)
  - [`packages/server/src/modules/teams/subscription.policy.ts`](packages/server/src/modules/teams/subscription.policy.ts)
  - Tests: [`rbac.test.ts`](packages/server/src/__tests__/rbac.test.ts), [`shifts.test.ts`](packages/server/src/__tests__/shifts.test.ts), [`swaps.test.ts`](packages/server/src/__tests__/swaps.test.ts), [`billing-api.test.ts`](packages/server/src/__tests__/billing-api.test.ts)
- **Remaining Limitation:** Mobile UI hides restricted controls for UX, but authoritative enforcement always occurs on the backend.

---

### Threat 8 — Payment Forgery, Webhook Spoofing, Amount Tampering & Replay

- **Attack Vector:** An attacker sends forged webhook requests to `/v1/webhooks/flutterwave`, replays valid webhooks, spoofs client checkout redirect URLs, or tampers with checkout amounts (underpayment or overpayment) to activate a higher plan or more seats without paying the exact authorized amount.
- **Potential Impact:** Fraudulent subscription activation, duplicate charges, or corrupted accounting balances.
- **Implemented Mitigation:**
  - **Constant-Time Webhook Signature Verification:** `verifyFlutterwaveSignature()` hashes both the incoming `verif-hash` header and `FLW_SECRET_HASH` with SHA-256 (guaranteeing equal 32-byte buffers) and compares them with `crypto.timingSafeEqual`. `rawBodyMiddleware()` enforces a `1mb` payload limit (`413 PAYLOAD_TOO_LARGE`).
  - **Zero-Trust Server-Side Verification:** Neither client redirect URLs nor raw webhook payloads ever activate a subscription. `PaymentProcessor` independently queries Flutterwave `GET /v3/transactions/{id}/verify` and validates via `evaluateVerificationInvariants()` that status is `successful`, `tx_ref` matches, currency matches, and integer-cent amount matches the authorized quote **exactly**.
  - **Underpayment & Overpayment Rejection:** Underpayments are rejected (`AMOUNT_MISMATCH_UNDERPAYMENT`); overpayments are rejected and held (`AMOUNT_MISMATCH_OVERPAYMENT` / `HELD_FOR_RECONCILIATION`) rather than silently activating or absorbing excess funds.
  - **Two-Layer Deduplication & Locking:** Webhook events deduplicate on composite `providerEventId` (`${event}:${data.id}`) in `WebhookEvent`; transaction settlement uses `ProviderTransactionClaimService` durable claim locks and `409 BILLING_BUSY` to prevent duplicate payable attempts or concurrent double activation.
  - **Integer-Cent Money Only:** All pricing and proration calculations use integer USD cents (`amountCents`), eliminating floating-point rounding exploits.
- **Evidence:**
  - [`packages/server/src/modules/billing/webhook.security.ts`](packages/server/src/modules/billing/webhook.security.ts)
  - [`packages/server/src/modules/billing/payment.processor.ts`](packages/server/src/modules/billing/payment.processor.ts)
  - [`packages/server/src/modules/billing/flutterwave.client.ts`](packages/server/src/modules/billing/flutterwave.client.ts)
  - [`packages/server/src/modules/billing/provider-transaction-claim.service.ts`](packages/server/src/modules/billing/provider-transaction-claim.service.ts)
  - [`packages/server/src/modules/billing/billing.service.ts`](packages/server/src/modules/billing/billing.service.ts)
  - Tests: [`billing-webhook.test.ts`](packages/server/src/__tests__/billing-webhook.test.ts), [`billing-payment-verification.test.ts`](packages/server/src/__tests__/billing-payment-verification.test.ts), [`billing-phase2c-durable-claims.test.ts`](packages/server/src/__tests__/billing-phase2c-durable-claims.test.ts), [`live-concurrent-claims.integration.test.ts`](packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts)
- **Remaining Limitation:** Flutterwave runs in test mode only (`FLWSECK_TEST-` / `FLWPUBK_TEST-`); live production payment processing is intentionally disabled at startup.

---

### Threat 9 — Billing Ledger Tampering & Database Privilege Abuse

- **Attack Vector:** A compromised application path or SQL bug attempts to `UPDATE`, `DELETE`, or `TRUNCATE` historical `LedgerEntry` rows, or disable immutability triggers using an over-privileged database role.
- **Potential Impact:** Silent alteration of financial audit history, fraudulent credit balances, or loss of reconstructible subscription state.
- **Implemented Mitigation:**
  - **PostgreSQL Immutability Triggers:** Shard migrations install `ledger_no_update_delete` (`BEFORE UPDATE OR DELETE`) and `ledger_no_truncate` (`BEFORE TRUNCATE`) triggers on `"LedgerEntry"` raising `'LedgerEntry is append-only'`.
  - **Least-Privilege Runtime Role (`rota_app`):** `apply-ledger-role-permissions.sql` enforces `NOCREATEDB NOCREATEROLE NOINHERIT` on `rota_app`, verifies `"LedgerEntry"` is not owned by `rota_app`, revokes `UPDATE`, `DELETE`, `TRUNCATE`, `REFERENCES`, and `TRIGGER` on `"LedgerEntry"`, and grants only `SELECT, INSERT` on `"LedgerEntry"`. Schema migrations remain isolated to `neondb_owner` (`MIGRATION_*_DATABASE_URL`).
  - **Deterministic Ledger Replay:** `rebuildSubscription()` reconstructs subscription balance and state from append-only ledger history.
- **Evidence:**
  - [`packages/server/scripts/apply-ledger-role-permissions.sql`](packages/server/scripts/apply-ledger-role-permissions.sql)
  - [`packages/server/src/modules/billing/ledger.service.ts`](packages/server/src/modules/billing/ledger.service.ts)
  - [`packages/server/src/modules/billing/ledger.replay.ts`](packages/server/src/modules/billing/ledger.replay.ts)
  - Tests: [`proration-ledger.test.ts`](packages/server/src/__tests__/proration-ledger.test.ts), [`ledger-immutability-live.integration.test.ts`](packages/server/src/__tests__/integration/ledger-immutability-live.integration.test.ts)
- **Remaining Limitation:** The live role-permission test (`ledger-immutability-live.integration.test.ts`) is excluded from default `npm test` and requires explicit local PostgreSQL execution; Directory DB continues using its owner role because `"LedgerEntry"` resides solely on Shards 0 and 1.

---

### Threat 10 — Mobile Secret Exposure, Insecure Token Storage & Plaintext Transport

- **Attack Vector:** An attacker reverse-engineers the Android APK bundle to extract API/payment secrets, reads unencrypted `AsyncStorage` on a rooted device, or intercepts plaintext HTTP traffic on public Wi-Fi.
- **Potential Impact:** Exposure of payment gateway keys, theft of user session tokens, or man-in-the-middle credential interception.
- **Implemented Mitigation:**
  - **Zero Mobile Secrets:** The mobile bundle contains zero payment secret keys (`FLW_SECRET_KEY`), zero webhook secret hashes (`FLW_SECRET_HASH`), zero database URLs, and zero Gmail credentials. Only public client identifiers (`EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`, `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`) are injected at build time.
  - **Hardware-Backed Token Storage:** `sessionStorage.ts` persists access and refresh tokens exclusively in `expo-secure-store` (Android Keystore / iOS Keychain), falling back only to volatile in-memory RAM when running in Node unit tests — never `AsyncStorage` or `localStorage`.
  - **HTTPS-Only Production Transport & Security Headers:** `app.ts` enables `helmet()`, configures `trust proxy` behind Render TLS termination (`TRUST_PROXY=1`), and rejects non-HTTPS requests in production with `403 HTTPS_REQUIRED` (exempting only internal `/healthz` and `/readyz` probes). The EAS `beta` profile targets `https://rota-api-xqu4.onrender.com` with zero LAN/cleartext exceptions.
- **Evidence:**
  - [`packages/mobile/src/services/sessionStorage.ts`](packages/mobile/src/services/sessionStorage.ts)
  - [`packages/server/src/app.ts`](packages/server/src/app.ts)
  - [`packages/mobile/eas.json`](packages/mobile/eas.json)
  - Tests: [`https.test.ts`](packages/server/src/__tests__/https.test.ts), [`cloudColdStartAndBetaConfig.test.ts`](packages/mobile/src/__tests__/cloudColdStartAndBetaConfig.test.ts)
- **Remaining Limitation:** `packages/mobile/eas.json` retains a local development `preview` profile with LAN HTTP cleartext flags for local debugging; only the `beta` and `production` profiles enforce HTTPS-only cloud networking.

---

## 3. Secrets & Configuration Management

- **Repository Hygiene:** `.gitignore` excludes `.env`, `.env.*`, `.env*.local`, Android keystores (`*.keystore`, `*.jks`), private keys (`*.pem`, `*.key`, `*.p12`), `google-services.json`, and OAuth credential downloads (`client_secret*.json`). Only `.env.example` (containing safe placeholders) is tracked.
- **Fail-Fast Production Startup Validation (`packages/server/src/config/env.ts`):**
  - Rejects `NODE_ENV=production` startup if `JWT_SECRET` is missing, shorter than 32 characters, or contains `development`/`example`.
  - Rejects any Flutterwave key that does not start with `FLWSECK_TEST-` or `FLWPUBK_TEST-`.
  - Rejects `NODE_ENV=production` startup if Flutterwave is enabled while `FLW_SECRET_HASH` is missing or empty.
  - Validates `AUTH_OTP_PEPPER` as exactly 64 hexadecimal characters (32 random bytes).
- **Credential Masking:** Migration runner (`packages/server/scripts/migrate.js`) and k6 load-test configs mask credentials and never log connection strings or raw JWT tokens.

---

## 4. Database & Tenant Isolation

- **Three-Database Topology:**
  - **Global Directory (`DIRECTORY_DATABASE_URL`):** Holds cross-tenant identity (`User`), session families (`RefreshToken`), OTP/reset challenges (`VerificationToken`), user-to-team pointers (`UserTeam`), push device tokens (`Device`), and webhook deduplication logs (`WebhookEvent`).
  - **Shard 0 (`SHARD_0_DATABASE_URL`) & Shard 1 (`SHARD_1_DATABASE_URL`):** Hold all team-scoped operational and financial tables (`Team`, `Membership`, `Invite`, `Shift`, `SwapRequest`, `ActivityRecord`, `Subscription`, `BillingQuote`, `PaymentAttempt`, `LedgerEntry`, `IdempotencyRecord`, `NotificationLog`).
- **Deterministic Routing:** `resolveTeamShard(teamId)` computes `MD5(teamId.trim().toLowerCase())[0..3] % 2` in `O(1)` time.
- **Runtime vs. Migration Role Separation:** Production shards connect as restricted `rota_app` (separate passwords per shard, no `CREATEDB`/`CREATEROLE`/`INHERIT`, no `UPDATE`/`DELETE`/`TRUNCATE`/`TRIGGER` on `"LedgerEntry"`), while Prisma migrations use `neondb_owner` separately.
- **Concurrency Fencing:** Active shift overlaps are prevented at the PostgreSQL storage engine level via a `btree_gist` exclusion constraint (`no_overlapping_active_shifts`).

---

## 5. Payment Security

- **Zero-Trust Flow:** Checkout initiation creates a `BillingQuote` and `PaymentAttempt` (`tx_ref`) using integer USD cents (`amountCents`), then redirects to Flutterwave hosted checkout.
- **Verification Before Activation:** Webhook ingestion (`POST /v1/webhooks/flutterwave`) verifies `verif-hash` via SHA-256 + `crypto.timingSafeEqual`, deduplicates by `WebhookEvent.providerEventId`, and triggers `PaymentProcessor` — which calls `GET /v3/transactions/{id}/verify` before mutating any subscription.
- **Exact-Amount & Idempotency Invariants:** Underpayments fail (`AMOUNT_MISMATCH_UNDERPAYMENT`), overpayments are held for manual reconciliation (`HELD_FOR_RECONCILIATION`), duplicate payable attempts return `409 BILLING_BUSY`, and zero-amount credit-covered renewals settle atomically in PostgreSQL without calling Flutterwave.
- **Auditability:** Every charge, credit, and settlement appends an immutable row to `"LedgerEntry"` protected by both PostgreSQL triggers and `rota_app` table privileges.

---

## 6. Security Limitations & Future Improvements

The following gaps are intentionally documented based on the current codebase and free-tier beta constraints:

1. **Permissive CORS Middleware (`packages/server/src/app.ts:39`):** Currently mounts `app.use(cors())` without an explicit origin allowlist. This does not affect native Android clients, but must be restricted to explicit trusted origins (`CLIENT_URL`) before deploying any browser web client.
2. **Non-TLS Redis Free Tier:** The current Redis Cloud 30 MB free-tier instance uses `redis://` (non-TLS). OTP registration emails already bypass Redis and send directly over HTTPS Gmail API, but migrating to TLS (`rediss://`) is recommended for commercial use so all BullMQ job payloads and cache traffic are encrypted in transit.
3. **Production `AUTH_OTP_PEPPER` Enforcement:** `env.ts` validates the 64-hex format but retains a fallback default; add an explicit `NODE_ENV === 'production'` guard rejecting the default value so misconfigured deployments fail closed.
4. **Global JSON Body Size Cap:** `webhook.security.ts` enforces a `1mb` limit on webhook payloads, while `app.ts` uses `express.json()` with its default (`100kb`) limit; explicitly documenting and setting tight per-route body limits is recommended.
5. **Centralized Error & Security Monitoring:** Sentry (`SENTRY_DSN` / `EXPO_PUBLIC_SENTRY_DSN`) is templated in `.env.example` but is not yet wired into `packages/server` or `packages/mobile`. Integrating Sentry with PII scrubbing and automated security alerting is recommended before commercial launch.
6. **Automated CI Security Checks:** Adding a GitHub Actions workflow running `npm run typecheck`, `npm test`, dependency vulnerability scanning (`npm audit`), and gated integration tests on pull requests would strengthen ongoing regression protection.
