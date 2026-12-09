# Rota V2 — INT-2 Payments and Subscriptions Integration Progress

**Date:** November 30, 2026  
**Branch:** `feature/mobile-redesign-v2`  
**HEAD:** `510db60fc359965a44f126df93d1bd5fd1bbc7b4`  
**Status:** AUTHORIZED — INT-2 only. INT-1 is conditionally accepted. INT-3 must not start.

## 0. Non-negotiable operating restrictions

- Preserve all existing work; do not delete or revert files.
- No migrations, `prisma db push`, live database record writes, Flutterwave transactions, service starts/stops, dependency installs, APK/EAS builds, resource provisioning, Git mutations, secret exposure, or port 3001 use.
- Backend port remains 3000.
- Flutterwave API v3 USD test mode is the sole active provider; Paystack stays inactive and its migrations unapplied.
- Approved pricing: Starter $20/5 seats/no extras; Team $50/15 seats/$3 extra; Business $120/40 seats/$2 extra.
- Billing and invitations/revocation remain Owner-only.
- Preserve the active Team subscription (15 included, 0 additional), all payment attempts, provider claims, subscriptions, and immutable ledger entries.
- Do not change Owner seat-counting behaviour without approval.
- No opt-in live PostgreSQL/Redis tests without approval.

## 1. Initial baseline (before any INT-2 change)

Recorded from the immediately preceding INT-1 recovery run on the unchanged working tree:

- Typecheck: `@rota/mobile`, `@rota/server`, `@rota/shared` all passed `tsc --noEmit`.
- Targeted INT-1 regressions: 7 files / 167 tests passed, 0 failed, 0 skipped, 0 collection failures.
- Full isolated suite:
  - Test files: **2 failed | 83 passed | 2 skipped (87)**
  - Tests: **5 failed | 1,539 passed | 8 skipped (1,552)**
  - Collection failures: **0**
  - Known failures: `packages/server/src/__tests__/batch3BillingResilience.test.ts` (4 tests, `Route.post() requires a callback function` at `routes/billing.ts:91`) and `packages/server/src/__tests__/activity.test.ts` (1 test, INT-4).
- Git baseline: 112 modified, 42 untracked, 0 staged; `git diff HEAD --shortstat` = 112 files changed, 8,969 insertions(+), 1,936 deletions(-).
- INT-1 note to resolve: the report called the full suite “isolated” while also recording one earlier execution of `live-concurrent-claims.integration.test.ts` that touched localhost PostgreSQL. Test configuration and guards must be inspected before further full-suite runs.

## 2. Authorized task inventory

1. Resolve the isolated-vs-live full-suite contradiction; confirm no test can mutate live application databases.
2. BUG-036 — fail-closed subscription access across restricted write operations and mobile screens.
3. BUG-037 — checkout polling and session isolation using the INT-1 `SessionIdentitySnapshot`.
4. Renewal and seat-capacity integrity across every initiation/settlement path.
5. Scheduled-downgrade financial reconciliation.
6. Payment verification and idempotency evidence.
7. Five billing notification lifecycle callsites.
8. Resolve the four `batch3BillingResilience.test.ts` route-wiring failures.
9. Investigate the intermittent `webhook-worker.test.ts` renewal assertion.
10. Full regression and evidence compilation.
11. Final report at `docs/integration-reports/INT-2-Final-Verification.md`.

## 3. Progress log

- [x] Baseline recorded.
- [x] Required top-level reports and PRD payment/subscription sections read (`AGENTS.md`, both INT-1 reports, `docs/verification.md`, `docs/PHASE_3_PLAN.md`, `docs/P0_2_SANDBOX_AND_SPIKE_PLAN.md`, `docs/INT-1_HANDOVER_VERIFICATION_REPORT.md`, PRD Sections 5.7, 6.3, 9.10, and API/acceptance sections). Detailed implementation inspection is in progress via read-only agents.
- [x] Test isolation contradiction resolved. Root `vitest.config.ts` had no exclusions, so `live-concurrent-claims.integration.test.ts` always ran and wrote to hardcoded `rota_test_*` PostgreSQL databases. Added default exclusions for `packages/server/src/__tests__/integration/**` and `shift-concurrency.test.ts`; live suites remain available only for explicitly approved scratch runs. No live test was enabled or run.
- [x] Route-wiring failures resolved. Added the missing `cancelDowngrade` mock handler in `batch3BillingResilience.test.ts`; the full file now passes.
- [x] BUG-036 corrections and behavioural tests complete.
- [x] BUG-037 corrections and behavioural tests complete.
- [x] Renewal/seat-capacity integrity corrections complete (authorized scope).
- [x] Scheduled-downgrade reconciliation safeguard complete (authorized scope; no new business policy invented).
- [x] Payment verification/idempotency lock-ownership correction complete.
- [ ] Billing notification callsites inspected. Finding: only `BILLING_PAYMENT_SUCCESS` is genuinely connected to a committed transition (`payment.processor.ts`); `BILLING_RENEWAL_FAILED`, `BILLING_GRACE_REMINDER`, `BILLING_FINAL_WARNING`, and `BILLING_RESTRICTED` have helper definitions/direct unit tests but no production callsite because the renewal/grace state machine is absent. No callsites connected without approval.
- [x] Webhook-worker renewal investigation complete. Finding: timing-sensitive assertion under full-suite parallelism; no source/test change made. Will run separately with `--no-file-parallelism` for the final suite record.
- [x] Targeted regression suite complete (billing/payment cluster): 8 files / 136 tests passed, 0 failed.
- [x] Typechecks complete after current source edits: mobile/server/shared all passed.
- [x] Full isolated suite complete: **1 failed | 84 passed (85 files), 1 failed | 1556 passed (1557 tests)**. The sole failure is `packages/server/src/__tests__/activity.test.ts` (`invalidates first-page cache when a shift is created, updated, or deleted`), explicitly deferred to INT-4 and not modified.
- [x] Webhook-worker separate run complete: **1 file / 77 tests passed, 0 failed** (`--no-file-parallelism`).
- [x] Final report written.

## 4. Discovery findings recorded so far

### 4.1 Billing notification lifecycle

- Genuinely integrated: `BILLING_PAYMENT_SUCCESS` at `packages/server/src/modules/billing/payment.processor.ts:1166-1188`, inside the same transaction as the financial application and idempotency recheck. Owner is resolved server-side; all three authoritative verification channels reach it.
- Missing production callsites: `BILLING_RENEWAL_FAILED`, `BILLING_GRACE_REMINDER`, `BILLING_FINAL_WARNING`, `BILLING_RESTRICTED`. They exist only in `recordBillingNotification` (`notification.service.ts:665-702`) and direct helper tests (`billing-notifications.test.ts`).
- Root cause: `BillingJobPayload`/`RENEWAL_SWEEPER` types exist (`bullmq.types.ts:160-169`) but no producer/consumer is attached in `worker.ts`; `LedgerService.recordPaymentFailed()` has no production caller; subscription status is only written to `ACTIVE` in production. There is no persisted `PAST_DUE`/`RESTRICTED` transition to hook the four notices to.
- Deterministic dedupe keys are implemented via `ON CONFLICT DO NOTHING RETURNING *` in `notification.service.ts:94-154`; existing preferences, non-urgent billing classification, quiet-hours deferral, device checks, outbox recovery, and receipt workers are already present.
- Cross-phase dependency: delivery/device/receipt/worker isolation remain INT-3. The missing upstream renewal/grace state machine is an INT-2 architectural gap, not an INT-3 delivery gap.
- Observation to preserve: success notification body formats cents with floating-point `toFixed(2)` at `notification.service.ts:669-671`; this is display-only, but conflicts with the strict integer-cents presentation rule and must not be expanded into financial arithmetic.

### 4.2 Test isolation

- The INT-1 label “full isolated suite” was inaccurate. Root `vitest.config.ts` included all `packages/**/src/__tests__/**/*.test.ts` and excluded nothing.
- `packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts:30-111` is unguarded, connects to hardcoded `localhost:5432` `rota_test_*` databases, creates rows, and leaves them behind. It was being collected by every default full run.
- `shift-concurrency.test.ts` and `notification-live.integration.test.ts` are opt-in via env flags and skipped by default. No env flags were set and no live suite was run.
- Correction applied: default `exclude` entries in `vitest.config.ts` now remove both integration files and `shift-concurrency.test.ts` from default runs. This makes the default full suite isolated without deleting or weakening tests.

### 4.3 Checkout session isolation (BUG-037)

- The INT-1 `SessionIdentitySnapshot` protects token application, session invalidation, and HTTP response handling in `apiClient.ts`, but does not automatically fence TanStack cache writes or module-level billing state.
- `CheckoutReturnScreen.tsx:147-164` compares effect-captured values to themselves, so it has no real session/team fence.
- `billingApi.ts:172-202, 504-519` stores and keys checkout verification without generation/session identity; same-account logout/login can share a coordination key, and `performLocalSessionWipe` never clears the active checkout session.
- `AMOUNT_MISMATCH` and `HELD_FOR_RECONCILIATION` are non-terminal in the screen, so ambiguous provider outcomes render as PENDING. `billingQueryKeys.ledger(teamId)` is not invalidated on verified success.
- Planned correction: expose `getSessionIdentity()` from `AuthContext`, bind active checkout sessions and verification coordination to generation/user/session, fence all post-await work with a fresh context ref, clear checkout sessions on session wipe, add pure terminal-status helpers, invalidate ledger on success, and add behavioural/source-contract tests.

### 4.4 Webhook-worker intermittency

- The `renewalCalls.length >= 2` assertion is wall-clock dependent (`webhook-worker.test.ts:781-807`: 70 ms processing vs 25 ms heartbeat). Under full-suite parallelism, heartbeats can be delayed enough that fewer than two renewals occur.
- Source scheduling also has a structural lag: `webhook.worker.ts:582-643` schedules the first renewal only after one full interval and schedules the next only after the previous promise completes, so effective cadence is interval + renewal latency.
- State leakage is unlikely under default `--isolate`; the per-test processor is recreated. One fast-shutdown test can leave an unref’d timer (`webhook-worker.test.ts:1727-1752`), so the targeted run should use `--no-file-parallelism`.
- No business-logic change has been made for this finding yet; it will be reported as a timing/limitation issue unless a minimal deterministic test seam is justified.

### 4.5 BUG-036 correction cluster

- Added `resolveTeamWriteAccess()` in `packages/mobile/src/utils/roles.ts`. It authorizes a write only for a team-matched, fresh (`!isLoading && !isPending && !isFetching && !isStale`), error-free server response of `ACTIVE` or `GRACE`.
- Added `useTeamWriteAccess()` in `packages/mobile/src/hooks/useTeamWriteAccess.ts` and wired every restricted-write screen to it: Schedule, CreateEditShift, ShiftDetail, RequestSwap, Swaps, SwapDetail, TeamRoster, InviteStaff, and MemberDetail.
- Invite revocation is now gated on the mobile roster screen and on the server. Added `enforceActiveSubscription` to the invite revoke route and a defense-in-depth subscription check inside `TeamsService.revokeInvite()`.
- `enforceActiveSubscription()` now returns `503 DATABASE_UNAVAILABLE` instead of calling `next()` when team/shard context is missing.
- AuthContext invalidates `teamDetails` after authoritative `/me` refresh and team switch; BillingScreen and CheckoutReturnScreen invalidate `teamDetails` after successful verification.
- Added behavioural tests in `subscriptionAccessGate.test.ts` for loading, missing data, stale cache, fetching, errors, restricted/unknown states, team mismatch, recovery, and account/team switching; updated the source-contract tests.
- Updated the existing revoke test to expect `402 TEAM_RESTRICTED` while restricted and `204` after recovery.

### 4.6 BUG-037 correction cluster

- Exposed `getSessionIdentity()` from AuthContext and clear the module-level active checkout session during every local session wipe.
- `ActiveCheckoutSession` now carries generation/session/user identity; plans/retry/resume checkout set it via `captureCheckoutSessionIdentity()`.
- Added `isCheckoutSessionCurrent()` and generation-scoped `buildVerificationCoordinationKey()`/`coordinateAutoVerification()`; all automatic and manual verification flows now use the coordinator.
- `CheckoutReturnScreen` uses a live context ref for all post-await checks, bounds polling to authoritative sessions, preserves `AMOUNT_MISMATCH`/`HELD_FOR_RECONCILIATION` as dedicated held states, keeps them manually checkable, and invalidates subscription, pending checkout, ledger, and team details on success.
- Added behavioural/source-contract tests for terminal status helpers, held states, session/team/attempt fencing, no direct verification bypass, and ledger refresh.

### 4.7 Verification evidence (first cluster)

- Command: root `vitest.cmd run` with DB/Redis env vars removed and live integration paths excluded by config.
- Targeted files: `subscriptionAccessGate.test.ts`, `batch4PendingCheckoutRecovery.test.ts`, `batch3SubscriptionPresentation.test.ts`, `rbac.test.ts`, `team-management.test.ts`, `batch3BillingResilience.test.ts`.
- Result: **6 test files passed, 76 tests passed, 0 failed**.
- Typecheck: `npm run typecheck` passed for `@rota/mobile`, `@rota/server`, and `@rota/shared`.
- No live PostgreSQL/Redis test was enabled; stderr Redis warnings came from mocked unit tests exercising fallback paths.

### 4.8 Renewal/seat-capacity corrections

- Added shared `packages/server/src/modules/billing/seat-capacity.ts` using `countCommittedSeats()` / `calculateSeatLimit()` so initiation and settlement use the same committed-seat definition and configurable Owner counting.
- `reserveCheckout()` now rechecks committed capacity under the Team row lock before creating a chargeable attempt; `createQuote()` initial path uses the same helper. No provider call is made when capacity is exceeded.
- `reserveSubscriptionChange()` quote-flow path now rechecks capacity via shared helper (same Team row lock).
- `reserveRetryPayment()` now rejects retry initiation when committed seats exceed the paid plan limit.
- `payment.processor.ts` now receives `ownerCountsAsSeat` from `BillingService` (default preserved). Settlement rechecks capacity for `INITIAL_CHECKOUT`, `PRORATION_CHARGE`, and `RENEWAL_RETRY`; paid-but-unusable settlements are held as `HELD_FOR_RECONCILIATION` with `SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT`, preserving attempt/provider/currency/tx_ref/amount evidence and making no ledger/subscription mutation.
- `RENEWAL` FR-094a scheduled-downgrade path now uses shared capacity evaluation. If downgrade capacity is exceeded and the verified amount exactly matches the retained plan catalog total, it cancels the pending downgrade, notifies Owner, and renews the retained plan. If the verified amount does not match the retained plan, it holds as `HELD_FOR_RECONCILIATION` with `SCHEDULED_DOWNGRADE_RECONCILIATION_REQUIRED`; it does **not** activate the wrong plan, invent a refund, or rewrite ledger/provider evidence. This is a conservative reconciliation safeguard; a business decision is still required for automatic disposition of that held case.
- Automatic renewal producer remains absent (`worker.ts` starts only WebhookWorker and PaymentSweeper; no `RENEWAL` attempt producer). No scheduler was invented.
- Owner counting remains unchanged; PRD `FR-085` (`OWNER_COUNTS_AS_SEAT = false`) still contradicts current default `true`. Approval required before changing behavior.

### 4.9 Payment verification/idempotency lock ownership

- `PaymentVerificationLimiter.releaseLock()` already supported ownership tokens, but `BillingService.verifyPayment()` and `PaymentSweeper` acquired with `manual`/`sweeper` and released without the token.
- Fixed both release sites to pass the acquired token; added limiter regression test proving a foreign token cannot release another worker's lock.

## 5. Current task

Run full isolated regression suite and separate webhook-worker run; compile evidence and write final INT-2 report. Stop before INT-3 and await approval.

## 6. Exact next action

Run `vitest run --exclude "packages/server/src/__tests__/integration/**" --exclude "packages/server/src/__tests__/shift-concurrency.test.ts" --reporter=dot`, then run `webhook-worker.test.ts --no-file-parallelism --reporter=dot`, update this progress file, and write `docs/integration-reports/INT-2-Final-Verification.md`.
