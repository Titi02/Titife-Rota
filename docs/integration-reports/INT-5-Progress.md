# INT-5 Progress — Scratch Database Validation

**Status:** **COMPLETE** — all authorized scratch operations executed; awaiting approval. INT-6 not started.  
**Date:** 2026-12-01 (migration inventory DB-verified 2026-11-30)  
**Scope:** Read-only migration reconciliation, disapplication of inactive Paystack/Magic Link code, isolated regression verification, and scratch-database validation of the two approved Directory migrations. Live databases were never created/restored/migrated/mutated; no services started/stopped; no payment transactions; no cleanup of scratch artifacts.

## Completion Summary

| Item | Result |
|---|---|
| Live databases changed | None (migrations and row counts identical to preflight) |
| Scratch databases | 3 created, restored, and preserved |
| Approved Directory migrations applied | 2 (`auth_otp_hardening`, `notifications_push_ticket`) |
| Shard migrations applied | 0 (restore-only) |
| Scratch-only DB tests | 15 / 15 passed (0 failed, 0 skipped) |
| Cleanup commands | None |
| Next phase (INT-6) | Blocked pending approval |

Full corrected runbook and evidence: [`INT-5-Final-Verification.md`](./INT-5-Final-Verification.md).

## Guardrails Observed

- No Git mutations, dependency installs, APK/EAS builds, actual payment transactions, paid infrastructure.
- During preparation: no migration files modified or deleted; no `prisma migrate deploy/status/dev`, no `prisma db push`, no DB writes. (Authorized scratch-only execution is recorded in §10 and touched only the three scratch databases.)
- Read-only DB inspection authorized and performed against configured local PostgreSQL (`localhost:5432`) because PostgreSQL was already running; query limited to `_prisma_migrations` metadata and database names. No data rows modified.
- No secrets exposed; `.env` values were never printed. Paystack values removed from the local gitignored `.env` without echoing them.
- Flutterwave remains permanently in test mode; Paystack discontinued/inactive. Paystack migrations remain unapplied.
- Backend port 3000 only if ever needed; no port 3001. Docker/Redis were not started; Redis-absence warnings in tests are expected fail-open paths.
- Isolated regression tests used in-memory Prisma harnesses and no Redis. The INT-5 scratch suites used real isolated PostgreSQL scratch databases only; no live PostgreSQL, Redis, BullMQ, app server, or Flutterwave network calls.

## 1. Database / Target Inventory (credentials redacted)

| Env var | Configured DB name | Host (non-secret) | Read-only inspection |
|---|---|---|---|
| `DIRECTORY_DATABASE_URL` | `rota_directory` | `localhost:5432` | Reachable; `_prisma_migrations` read |
| `SHARD_0_DATABASE_URL` | `rota_shard_0` | `localhost:5432` | Reachable; `_prisma_migrations` read |
| `SHARD_1_DATABASE_URL` | `rota_shard_1` | `localhost:5432` | Reachable; `_prisma_migrations` read |

## 2. Verified Applied Migration History (read-only `_prisma_migrations`)

### Directory (`rota_directory`)

| migration_name | finished_at | rolled_back_at | applied_steps_count | Checksum (sha256) |
|---|---|---|---|---:|---|
| `20261025000000_init_directory` | 2026-10-28 15:52:34.588956+01 | null | 1 | `c3c915c7...` |
| `20261113220000_webhook_event_leasing` | 2026-11-13 21:56:21.652728+01 | null | 1 | `429222d5...` |
| `20261124120000_add_google_sub_to_user` | 2026-11-24 12:53:09.374041+01 | null | 1 | `c5de33b8...` |
| `20261124153000_rename_magic_link_to_email_verification` | 2026-11-24 15:15:46.810351+01 | null | 1 | `04ab51a1...` |
| `20261125140000_provider_transaction_claim` | 2026-11-25 15:22:09.999759+01 | null | 1 | `4e1240a8...` |

### Shard 0 (`rota_shard_0`)

| migration_name | finished_at | rolled_back_at | applied_steps_count | Checksum (sha256) |
|---|---|---|---|---:|---|
| `20261025000000_init_shard` | 2026-10-28 15:52:46.256439+01 | null | 1 | `a9a85068...` |
| `20261029160000_shift_overlap_exclusion_constraint` | 2026-10-29 16:10:30.586418+01 | null | 1 | `5137a8a7...` |
| `20261113220000_payment_credit_reconciliation` | 2026-11-13 21:56:27.499251+01 | null | 1 | `939e32ac...` |
| `20261115110000_notification_processing_lease` | 2026-11-15 11:01:50.344+01 | null | 1 | `b5b88060...` |
| `20261125140000_payment_attempt_checkout_url_last_swept_at` | 2026-11-25 15:22:14.063112+01 | null | 1 | `371e1fc7...` |

### Shard 1 (`rota_shard_1`)

| migration_name | finished_at | rolled_back_at | applied_steps_count | Checksum (sha256) |
|---|---|---|---|---:|---|
| `20261025000000_init_shard` | 2026-10-28 15:52:56.170142+01 | null | 1 | `a9a85068...` |
| `20261029160000_shift_overlap_exclusion_constraint` | 2026-10-29 16:12:26.846008+01 | null | 1 | `5137a8a7...` |
| `20261113220000_payment_credit_reconciliation` | 2026-11-13 21:56:35.575007+01 | null | 1 | `939e32ac...` |
| `20261115110000_notification_processing_lease` | 2026-11-15 11:09:42.419559+01 | null | 1 | `b5b88060...` |
| `20261125140000_payment_attempt_checkout_url_last_swept_at` | 2026-11-25 15:22:18.419115+01 | null | 1 | `371e1fc7...` |

**Checksum reconciliation:** filesystem migration SQL SHA-256 checksums match applied `_prisma_migrations.checksum` for every applied row inspected. No `rolled_back_at` rows in any database.

## 3. Migration Inventory / Classification (filesystem + DB reconciled)

### Directory migrations

| Migration | HEAD tracked | FS present | DB applied | Class | INT-5 action |
|---|---:|---:|---:|---|---|
| `20261025000000_init_directory` | Yes | Yes | **Yes** | Baseline | Retain/applied |
| `20261113220000_webhook_event_leasing` | Yes | Yes | **Yes** | Baseline/webhook ops | Retain/applied |
| `20261124120000_add_google_sub_to_user` | No (untracked) | Yes | **Yes** | Auth-adjacent (Google identity) | **Applied — retain; do not reapply** |
| `20261124153000_rename_magic_link_to_email_verification` | No | Yes | **Yes** | Auth/historical rename | **Applied — retain; do not reapply** |
| `20261125140000_provider_transaction_claim` | No | Yes | **Yes** | Flutterwave-era claim table | **Applied — retain; do not reapply** |
| `20261125220000_add_provider_to_transaction_claim` | No | Yes | **No** | **Paystack/provider-sensitive** | **MUST REMAIN UNAPPLIED**; permanently excluded from scratch apply |
| `20261126220000_auth_otp_hardening` | No | Yes | **No** | **Authentication/OTP** | **Approved outstanding — apply in scratch only** |
| `20261127130000_notifications_push_ticket` | No | Yes | **No** | **Notification/device** | **Approved outstanding — apply in scratch only** |

### Shard migrations

| Migration | HEAD tracked | FS present | DB applied (0/1) | Class | INT-5 action |
|---|---:|---:|---:|---|---|
| `20261025000000_init_shard` | Yes | Yes | **Yes/Yes** | Baseline | Retain/applied |
| `20261029160000_shift_overlap_exclusion_constraint` | Yes | Yes | **Yes/Yes** | Scheduling integrity | Retain/applied |
| `20261113220000_payment_credit_reconciliation` | Yes | Yes | **Yes/Yes** | Billing | Retain/applied |
| `20261115110000_notification_processing_lease` | Yes | Yes | **Yes/Yes** | Notification | Retain/applied |
| `20261125140000_payment_attempt_checkout_url_last_swept_at` | No | Yes | **Yes/Yes** | Billing/payment ops | **Applied — retain; do not reapply** |
| `20261125220000_add_provider_to_payment_attempt_and_subscription` | No | Yes | **No/No** | **Paystack/provider-sensitive** | **MUST REMAIN UNAPPLIED**; permanently excluded from scratch apply |

## 4. Outstanding Approved Migrations (confirmed by DB)

- Directory: `20261126220000_auth_otp_hardening`, `20261127130000_notifications_push_ticket`.
- Shard 0/1: **none**. The notification processing lease and checkout URL/lastSweptAt migrations are already applied; the only pending shard migration is Paystack/provider-sensitive and permanently excluded.

## 5. Paystack Migration Exclusion / Legacy Strategy

- **Never apply:** `20261125220000_add_provider_to_transaction_claim` (directory) and `20261125220000_add_provider_to_payment_attempt_and_subscription` (shard). Both add `paystack` provider check constraints inconsistent with the Paystack-inactive decision.
- **Never delete or modify applied migrations or `_prisma_migrations` rows.** Applied history remains immutable.
- **Unapplied Paystack-only files remain in place but quarantined.** They are excluded from the scratch migration package and from the runbook's deploy commands. Physical deletion/move requires separate explicit approval because it changes migration-history inputs and tooling; INT-5 does not delete them.
- **Schema alignment:** the worktree `Subscription.provider` field and `@@index([provider])` (introduced only by the excluded shard migration and unused by active code) were removed from `packages/server/prisma/shard/schema.prisma`. Keeping them would make Prisma select a column that does not exist in the live/scratch-certified baseline. `WebhookEvent.provider` is retained because it exists in the applied `init_directory` baseline and is used for webhook deduplication. `PaymentAttempt.provider` was never present in the worktree schema.
- Active code no longer contains any Paystack provider abstraction; the provider type is narrowed to `'flutterwave'`.

## 6. Legacy Cleanup Completed (INT-5)

### 6.1 Paystack active-feature code removed

- Deleted inactive provider implementation/tests: `packages/server/src/modules/billing/paystack.client.ts`, `paystack.provider.ts`, `packages/server/src/__tests__/paystack-provider.test.ts`, `packages/server/src/__tests__/paystack-batch2.test.ts`. These files were untracked in Git, so their removal appears as absence rather than tracked deletions.
- Removed `/v1/webhooks/paystack` route and its controller handler; `/v1/webhooks/flutterwave` retained unchanged.
- Removed the Paystack branch from the webhook worker and the Paystack verification branch from `payment.processor.ts`; the processor now uses `provider: 'flutterwave'` for provider-transaction claims.
- Removed Paystack hosted-checkout origin validation from `billing.service.ts`; Flutterwave validation retained.
- Removed Paystack entries from billing barrel exports and collapsed `PaymentProviderRegistry` / `PaymentProviderName` to Flutterwave-only.
- Fixed the resulting server compile error in `webhook.worker.ts` (`TS18004`): removed the stale `providerTransactionId` shorthand from the `processPayment({ providerReference, flwTransactionId })` call.

### 6.2 Environment/config cleanup

- Removed `PAYMENT_PROVIDER`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, and `PAYSTACK_BASE_URL` handling from `packages/server/src/config/env.ts`.
- Removed the Paystack section from `.env.example`; Flutterwave test-mode configuration remains.
- Removed the four Paystack/dual-provider lines from the local gitignored `.env` without printing any value. No secret was exposed.
- No dependency was removed or installed.

### 6.3 Magic Link decommission cleanup

- No active Magic Link route, controller, service, provider adapter, or mobile UI was found. Magic Link login was already decommissioned; email verification and password reset use OTP.
- Removed a stale "magic link disabled" comment from `packages/mobile/src/screens/NoAccessNotFoundScreen.tsx`.
- Updated `design.md`: removed the Magic Link toggle/"Use Magic Link" action from the Log In screen and removed the obsolete Magic Link Request screen row. The screen inventory now matches the decommissioned auth model.
- **Retained intentionally:**
  - Historical applied migration `20261124153000_rename_magic_link_to_email_verification` (immutable history).
  - Mobile deep-link rejection for `rota://magic/<token>` and `/m/<token>` in `packages/mobile/src/navigation/deepLinks.ts`, including its regression test, so old links fail safely to `not_found`/`invalid_link` without authenticating.
  - Invitation links, OTP email verification/reset, Google Sign-In, session/auth middleware, email dispatch, and all Flutterwave checkout/webhook/verification/claim/ledger flows.

### 6.4 Confirmed retained behavior

- Team invitation links and invite landing flows unchanged.
- OTP email verification and OTP password reset unchanged.
- Flutterwave API v3 test-mode payment initiation, webhook signature validation, server-side verification, amount/currency/tx_ref invariants, provider transaction claims, ledger, receipts, and grace-period logic unchanged.
- Historical applied migrations retained exactly as recorded in `_prisma_migrations`.

## 7. Verification Evidence

### 7.1 TypeScript checks (all three)

| Check | Command | Result |
|---|---|---|
| Server | `npm run -s typecheck` in `packages/server` | Pass (no output) |
| Mobile | `npm run -s typecheck` in `packages/mobile` | Pass (no output) |
| Shared | `npm run -s typecheck` in `packages/shared` | Pass (no output) |

### 7.2 Targeted isolated regression suites

Run from repo root:

```cmd
npx vitest run packages/server/src/__tests__/auth.test.ts packages/server/src/__tests__/auth-otp-lifecycle.test.ts packages/server/src/__tests__/auth-ratelimit.test.ts packages/server/src/__tests__/password-reset.test.ts packages/server/src/__tests__/google-auth.test.ts packages/server/src/__tests__/email.service.test.ts packages/server/src/__tests__/invite-links-dom.test.ts packages/server/src/__tests__/team-management.test.ts packages/server/src/__tests__/teams-onboarding.test.ts
npx vitest run packages/server/src/__tests__/flutterwave.client.test.ts packages/server/src/__tests__/billing-webhook.test.ts packages/server/src/__tests__/webhook-worker.test.ts packages/server/src/__tests__/billing-payment-verification.test.ts packages/server/src/__tests__/billing-payment-processor.test.ts packages/server/src/__tests__/billing-lifecycle-int2b.test.ts packages/server/src/__tests__/billing-f-corrections.test.ts packages/server/src/__tests__/billing-checkout-recovery.test.ts packages/server/src/__tests__/billing-api.test.ts packages/server/src/__tests__/billing-phase2c-durable-claims.test.ts packages/server/src/__tests__/batch3BillingResilience.test.ts packages/server/src/__tests__/proration-ledger.test.ts
npx vitest run packages/mobile/src/__tests__/navigationDeepLinksRoles.test.ts packages/mobile/src/__tests__/authScreens.test.ts packages/mobile/src/__tests__/teamManagement.test.ts packages/mobile/src/__tests__/batch4PendingCheckoutRecovery.test.ts packages/mobile/src/__tests__/sessionSecurity.test.ts
```

| Group | Files | Tests | Result |
|---|---:|---:|---|
| Auth + invites (server) | 9 | 150 | Pass, 0 failed, 0 skipped |
| Flutterwave billing/payment/ledger (server) | 12 | 323 | Pass, 0 failed, 0 skipped |
| Mobile auth/deep link/invite/billing/session | 5 | 78 | Pass, 0 failed, 0 skipped |

### 7.3 Full isolated regression suite

```cmd
npx vitest run
```

| Files | Tests | Result |
|---:|---:|---|
| 84 | 1530 | Pass, 0 failed, 0 skipped |

Uses the repo-root `vitest.config.ts`, which excludes live integration tests (`packages/server/src/__tests__/integration/**`) and `shift-concurrency.test.ts`. Redis-absence warnings are expected fail-open paths; no external network/database was required.

## 8. Risks / Blockers

- **Selective migration apply limitation:** `prisma migrate deploy` cannot skip a pending migration inside a normal migrations directory. The runbook therefore builds a temporary scratch-only package that excludes the Paystack-sensitive migrations and copies only approved migrations. Original migration directories are never modified.
- **Excluded-migration drift is intentional:** scratch shards must not contain `PaymentAttempt.provider` / `Subscription.provider`. Tests requiring those columns must be skipped and documented rather than fixed by applying an excluded migration.
- **Live execution status:** authorized on 2026-12-01 under the conditional approval and safety corrections (external artifact storage, libpq-only parameters, `current_database()` guards, fail-fast SQL, pre-deploy history verification, shard restore-only, no cleanup). See §10.
- **Worktree is dirty with pre-existing uncommitted changes.** All were preserved; no Git mutation was performed.

## 9. Approval Gate / Next Steps

- `docs/integration-reports/INT-5-Scratch-Validation-Runbook.md` is finalized with the DB-verified applied inventory, the exact approved apply set, the Paystack exclusion strategy, and exact Windows CMD commands.
- Scratch execution is **complete**; evidence is recorded in §10 and `INT-5-Final-Verification.md`.
- **Do not begin INT-6** until INT-5 is approved.

## 10. Scratch Execution Log (2026-12-01)

All artifacts (backups, migration packages, raw logs, evidence JSON) are stored **outside the Git repository** at `C:\Users\USER\AppData\Local\Temp\opencode\int5-20261201\`. Live connection URLs are parsed into libpq environment variables; only libpq-supported parameters are forwarded and no credential is printed or placed in a command-line argument.

### 10.1 Preflight (read-only)

| Check | Result |
|---|---|
| Live connections (`current_database()`) | `rota_directory`, `rota_shard_0`, `rota_shard_1` |
| Live directory migrations | 5 applied, 0 rolled back |
| Live shard migrations | 5 applied each, 0 rolled back |
| Live `provider` columns on shard tables | none (excluded migration not applied) |
| `WebhookEvent_provider_check` | absent (Paystack-only constraint not applied) |
| Existing scratch databases | 0 |

### 10.2 Read-only backups + integrity verification

| Target | Backup bytes | SHA-256 (prefix) | Archive entries | `_prisma_migrations` present |
|---|---:|---|---:|---:|
| Directory | 30,330 | `9597668eed37e236` | 56 | Yes |
| Shard 0 | 46,514 | `5b329313c0191904` | 110 | Yes |
| Shard 1 | 810,796 | `9a3f5746c37d0427` | 110 | Yes |

`pg_restore --list` succeeded for all three archives; all backups are non-empty.

### 10.3 Scratch creation + restore

| Scratch database | `current_database()` verified | Restored migrations | Checksums | Row counts vs live |
|---|---|---:|---|---|
| `rota_scratch_20261201_int5_directory` | Yes | 5 | All filesystem SHA-256 match | Equal (7 tables) |
| `rota_scratch_20261201_int5_shard0` | Yes | 5 | All filesystem SHA-256 match | Equal (10 tables) |
| `rota_scratch_20261201_int5_shard1` | Yes | 5 | All filesystem SHA-256 match | Equal (10 tables) |

`current_database()` was asserted against the exact expected scratch name immediately before each restore; any live name or mismatch aborts. Restores used `--exit-on-error`; all exited 0.

### 10.4 Directory scratch migration deploy (approved set only)

A temporary migration package was built **outside the repository** containing only the two approved migrations (`20261126220000_auth_otp_hardening`, `20261127130000_notifications_push_ticket`). The excluded Paystack migrations are absent from the package.

**Pre-deploy gate (all passed):** applied = 5, pending set exactly the two approved names, 0 rolled-back rows, database checksums matched filesystem checksums, and the deploy target re-asserted `current_database() = rota_scratch_20261201_int5_directory`.

| Item | Result |
|---|---|
| Command | `prisma migrate deploy` (scratch package, scratch URL only) |
| Started / finished (UTC) | `2026-12-01T19:44:36.869Z` / `2026-12-01T19:44:41.482Z` |
| Exit code | 0 |
| History after deploy | 7 rows, all `finished_at` set, 0 rolled back |
| `auth_otp_hardening` checksum | `632553d33e34b0ac205a2e6602c38cb69584ea55dcbc1ab5960f36904f07fa29` |
| `notifications_push_ticket` checksum | `f17832e3e04135ef9e64d546088bf2ed86b60e35b63ef982fc7564755d6a6e31` |
| Paystack migration in history | Absent |
| `PushTicket` table | Present, 18 columns |
| New token columns | `Device.sessionId` (nullable), `EmailVerificationToken.attempts` default `0`, `PasswordResetToken.attempts` default `0`, `PasswordResetToken.purpose` default `'OTP_CHALLENGE'` |
| Constraints / indexes | 8 constraints, 7 indexes present (`Device_userId_sessionId_idx`, `PushTicket_*`, `idx_*_active`) |
| `PushTicket_userId_fkey` | `ON UPDATE CASCADE ON DELETE CASCADE` |
| Excluded `ProviderTransactionClaim.provider` | Absent |
| Baseline `WebhookEvent.provider` | Retained |
| Row counts vs live | Equal (7 tables) |
| Token hardening data | Email 2 rows / 0 expired, reset 2 rows / 0 expired; `purpose` default verified |

`auth_otp_hardening` intentionally sets `expiresAt = NOW()` only where an unused, unexpired token exists; this dataset required zero such rewrites, so row counts stayed identical. First-run raw log preserved at `...\logs\deploy-directory-first-run.log`; verification snapshot at `...\evidence\06-directory-deploy-verified.json`.

### 10.5 Shard restore-only verification (no shard migrations)

Shards were restored from backups and **no migration was run against them**.

| Check | Shard 0 | Shard 1 |
|---|---|---|
| History | 5 applied, 0 rolled back | 5 applied, 0 rolled back |
| Checksums vs filesystem | All match | All match |
| Excluded Paystack migration | Absent | Absent |
| `no_overlapping_active_shifts` exclusion constraint | Present | Present |
| `btree_gist` extension | Present | Present |
| Checkout URL / `lastSweptAt` columns + sweeper index | Present | Present |
| Notification lease columns + index | Present | Present |
| `PROCESSING` enum value | Present | Present |
| Excluded provider columns | 0 | 0 |
| Foreign keys / orphan rows | 12 / 0 | 12 / 0 |
| Row counts vs live | Equal (10 tables) | Equal (10 tables) |
| Schema drift vs datamodel | 6 known `updatedAt DROP DEFAULT` statements | 6 known `updatedAt DROP DEFAULT` statements |

Raw evidence: `...\evidence\07-shard-verification.json`.

### 10.6 Directory schema drift after deploy

`prisma migrate diff` from the deployed scratch directory database to the datamodel now reports **only** the three known baseline artifacts:

- `ALTER TABLE "Device" ALTER COLUMN "updatedAt" DROP DEFAULT;`
- `ALTER TABLE "PushTicket" ALTER COLUMN "updatedAt" DROP DEFAULT;`
- `ALTER TABLE "User" ALTER COLUMN "updatedAt" DROP DEFAULT;`

The live pre-migration diff had 36 statements (all outstanding migration objects). To make the datamodel match the applied `notifications_push_ticket` migration, `@@index([userId, sessionId])` was added to `Device` in `packages/server/prisma/directory/schema.prisma`. This is a schema-documentation-only change; no live database was touched.

Raw evidence: `...\evidence\08-directory-schema-diff.json`, logs `...\logs\schema-diff-directory.sql` and `schema-diff-directory-live.sql`.

### 10.7 Scratch-only database tests

Two integration suites were executed exclusively against the scratch databases:

1. `packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts` — refactored away from hardcoded `rota_test_*` URLs. Targets now come from `INT5_SCRATCH_DIRECTORY_URL`, `INT5_SCRATCH_SHARD0_URL`, `INT5_SCRATCH_SHARD1_URL`; the suite skips unless `INT5_SCRATCH_TESTS=true`, rejects any name that is not an exact INT-5 scratch name, rejects URLs matching the configured live URLs, and asserts `current_database()` immediately after connecting.
2. `packages/server/src/__tests__/integration/scratch-validation.integration.test.ts` — new suite gated the same way, using real Prisma clients and real transactions on the scratch databases. Expo push receipts are mocked; no Flutterwave network call is made; no Redis, BullMQ queue, HTTP server, or application worker is started.

| Scenario | Assertion | Result |
|---|---|---|
| OTP atomicity (correct) | Two concurrent correct submissions: exactly one succeeds, one `TOKEN_INVALID`, exactly one `RESET_GRANT` | Pass |
| OTP attempt cap (wrong) | Concurrent wrong submissions serialize; `attempts` ends at `MAX_ATTEMPTS`; token burned; zero grants | Pass |
| Email OTP replay | Second verification of a consumed challenge rejected; `usedAt` set; `emailVerifiedAt` set once | Pass |
| Push receipt claiming | Two workers claim each ticket once (`claimGeneration = 1`); expired token cleared only for the exact `deviceId` + `sessionId`; stale-session and legacy tickets untouched | Pass |
| Seat capacity concurrency | Two concurrent additions on the Team row lock: exactly one consumes the last seat, other gets `SEAT_LIMIT_EXCEEDED`; 5 committed; next evaluation `allowed=false` | Pass |
| Shift overlap | Two concurrent overlapping creates yield one shift; direct DB insert under the service is rejected by `no_overlapping_active_shifts` | Pass |
| Swap approval | Two concurrent approvals: one succeeds to `APPROVED` (`version = 2`), one `INVALID_STATE`; shift reassigned once; one `SWAP_APPROVED` activity row | Pass |
| Payment deduplication | Claim registry: `NEWLY_CLAIMED` → `SAME_ATTEMPT_RETRY` for the same attempt, `CONFLICTING_OWNERSHIP` for a different attempt; persisted claim verified | Pass |
| Claim harness (7 existing scenarios) | Cross-shard concurrent claims, same-attempt retries, directory-committed/shard-failed recovery, conflicting claim hold, unresolved webhook retry, atomic checkout URL persistence, ambiguous commit recovery | Pass |

**Run result:** 2 test files, 15 tests passed, 0 failed, 0 skipped (5.09 s on the first full pass; 5.32 s on the confirmation rerun, also 15/15). Raw ANSI log: `...\logs\scratch-tests.log`.

One fixture defect was found and corrected during the run: the first attempt used a non-hex OTP pepper and the auth module correctly refused to boot (`AUTH_OTP_PEPPER must be a 64-character hex string`). The fixture was changed to a 64-character hex constant; no product code was altered. The rerun above is the recorded result.

### 10.8 Post-test isolation evidence

A read-only comparison against the preflight baseline (`...\evidence\10-post-test-isolation.json`) confirms:

| Database | Migrations unchanged | Row counts unchanged | Rolled-back rows |
|---|---|---|---|
| `rota_directory` | Yes (5, checksums match) | Yes (7 tables) | 0 |
| `rota_shard_0` | Yes (5, checksums match) | Yes (10 tables) | 0 |
| `rota_shard_1` | Yes (5, checksums match) | Yes (10 tables) | 0 |

Test-generated rows exist only in the scratch databases (12 scratch users, 9 devices, 9 push tickets, 3 provider claims in Directory; 9 teams, 30 memberships, 6 shifts, 3 swaps, 6 activity rows in Shard 0; Shard 1 unaffected). No live data was inserted, updated, or deleted.

### 10.9 Status

INT-5 scratch validation is **complete** and awaiting approval. The three scratch databases, all backups, the temporary migration package, raw logs, and evidence JSON are preserved; no `dropdb`, `rmdir`, or cleanup command was executed. INT-6 remains blocked until INT-5 is approved.
