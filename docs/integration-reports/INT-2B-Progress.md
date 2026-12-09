# INT-2B Progress — Graduation-Focused Billing Completion

**Date:** 2026-11-30  
**Branch:** `feature/mobile-redesign-v2`  
**Scope:** INT-2B only. INT-1/INT-2 provisionally accepted. No INT-3. No migrations/db push/live DB writes/Flutterwave transactions/service restarts/installs/Git mutations/APK builds/external provisioning. Backend port 3000 only. Budget $0.

## Recovery Baseline

- Preserved existing uncommitted INT-2 worktree; no Git mutations.
- Read: `AGENTS.md`, PRD billing/grace/notifications/renewal sections, `INT-1-Final-Verification.md`, `INT-2-Final-Verification.md`, `INT-2-Progress.md`, server billing/worker/notification/payment code.
- Constraints: Flutterwave USD test mode only; Paystack inactive; mocked providers in tests; no live PostgreSQL/Redis integration tests. No new pricing. No refunds/credit policy invented.
- Known deferred: `packages/server/src/__tests__/activity.test.ts` (INT-4). Owner seat-count default remains `true` (PRD FR-085 contradiction). Scheduled-downgrade amount-mismatch hold disposition remains as in INT-2.

## Correction Clusters

| Cluster | Status | Files | Tests | Blockers / Notes | Next Action |
|---|---|---|---|---|---|
| Baseline/readiness | Complete | Reports/PRD/code inspected | N/A | Renewal/grace producer and 4 billing notification callsites missing before INT-2B | Implemented lifecycle |
| Lifecycle service + sweeper + worker wiring | Complete | `billing.lifecycle.service.ts`, `billing.lifecycle.sweeper.ts`, `billing/index.ts`, `worker.ts`, `shardTestUtils.ts` (status/purpose `.in` filter fix) | `billing-lifecycle-int2b.test.ts` 5/5 pass | Minimal timer sweeper in existing worker runtime; no tokenized charges. Unresolved PENDING/HELD/MISMATCH attempts prevent false PAST_DUE. | Broader regressions |
| Definitive renewal failure + notification wiring | Complete | `payment.processor.ts` (definitive RENEWAL/RENEWAL_RETRY verification failure -> PAST_DUE+grace+RENEWAL_FAILED, excludes AMOUNT_MISMATCH_OVERPAYMENT/UNDERPAYMENT), `billing.lifecycle.service.ts` | Targeted billing regressions pass | Ambiguous provider/timeout states remain unresolved; no false-failure transition. Scheduled-downgrade mismatch still held per INT-2. | Full suite |
| Grace notifications/restriction | Complete | `billing.lifecycle.service.ts`, existing `notification.service.ts` helpers | `billing-lifecycle-int2b.test.ts` covers reminder/warning/restricted | Reminder at 36h elapsed, final warning at 48h elapsed, restriction at 72h grace expiry; dedupe by NotificationService keys. | Final report |
| Cancellation at period end | Complete | `billing.lifecycle.service.ts` | `billing-lifecycle-int2b.test.ts` | Sets CANCELED at period end, clears grace/pending, no charge/refund policy invented. | Final report |
| Verification | Complete | N/A | See final report | `activity.test.ts` deferred INT-4 | Final report |

## Verification Evidence

- `npm run typecheck`: **PASS** (mobile/server/shared).
- `billing-lifecycle-int2b.test.ts`: **5 passed, 0 failed**.
- Targeted INT-2B/billing regressions: **9 files, 152 tests passed, 0 failed** (`billing-lifecycle-int2b.test.ts`, `billing-payment-processor.test.ts`, `billing-api.test.ts`, `billing-payment-verification.test.ts`, `batch3BillingResilience.test.ts`, `billing-webhook.test.ts`, `proration-ledger.test.ts`, `webhook-worker.test.ts`, `notifications/billing-notifications.test.ts`).
- Full isolated suite (default vitest config, excludes `packages/server/src/__tests__/integration/**` and `packages/server/src/__tests__/shift-concurrency.test.ts`; no live DB/Redis integration tests run): **86 files, 1562 tests: 1561 passed, 1 failed, 0 skipped**. Sole failure: `packages/server/src/__tests__/activity.test.ts` > "invalidates first-page cache when a shift is created, updated, or deleted" (expected 201, received 422) — **INT-4 deferred, not modified**.
- Live PostgreSQL/Redis integration tests: **not run** (not authorized). Excluded by default config: `packages/server/src/__tests__/integration/**` (2 files) and `packages/server/src/__tests__/shift-concurrency.test.ts` (1 file).

## Running Notes

- 2026-11-30: Created INT-2B progress report and baseline.
- 2026-11-30: Implemented minimal lifecycle service/sweeper/worker wiring. Added definitive renewal-failure hook in PaymentProcessor for verification-failure cases only (non-ambiguous). Added lifecycle tests.
- 2026-11-30: Fixed shard test util paymentAttempt `status.in`/`purpose.in` filter to support lifecycle queries.
- 2026-11-30: Ran typecheck, targeted regressions, and full isolated suite. Wrote final verification report. Stopped before INT-3.
