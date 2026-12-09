# INT-2 Final Verification — Payments and Subscriptions

**Date:** 2026-11-30  
**Branch:** `feature/mobile-redesign-v2`  
**HEAD:** `510db60fc359965a44f126df93d1bd5fd1bbc7b4`  
**Scope:** INT-2 only. INT-1 conditionally accepted. INT-3 not started. No Git mutations, no migrations/db push/live DB writes, no Flutterwave transactions, no service start/stop, no installs/builds/EAS/APK, no secret exposure, no port 3001.

## Summary

INT-2 authorized corrections were applied and verified in the existing uncommitted tree. Targeted INT-2 regressions, typecheck, the isolated full suite (minus the INT-4-deferred `activity.test.ts` failure), and a separate webhook-worker run all passed. Remaining items requiring approval are documented below; no new business policy was invented.

## Evidence

| Check | Command / Scope | Result |
|---|---|---|
| Typecheck | `cmd /c "npm run typecheck"` | PASS — `@rota/mobile`, `@rota/server`, `@rota/shared` |
| Targeted INT-2 cluster | `vitest run billing-api, billing-payment-processor, billing-payment-verification, payment-sweeper, batch3BillingResilience, batch4PendingCheckoutRecovery, subscriptionAccessGate, phase3GoogleAndScheduling --reporter=dot` (DB/Redis env removed) | PASS — 7 files / 136 tests |
| Full isolated suite | `vitest run --exclude "packages/server/src/__tests__/integration/**" --exclude "packages/server/src/__tests__/shift-concurrency.test.ts" --reporter=dot` (DB/Redis env removed) | 85 files: 1 failed, 84 passed; 1557 tests: 1 failed, 1556 passed. Sole failure: `packages/server/src/__tests__/activity.test.ts` "invalidates first-page cache..." (INT-4, unmodified) |
| Webhook worker (timing-sensitive) | `vitest run packages/server/src/__tests__/webhook-worker.test.ts --no-file-parallelism --reporter=dot` | PASS — 1 file / 77 tests |

No live PostgreSQL/Redis integration tests were enabled or run. `live-concurrent-claims.integration.test.ts` remains unguarded/hardcoded-local and excluded by default config.

## Corrections Implemented

### Test isolation
- `vitest.config.ts`: default exclude `packages/server/src/__tests__/integration/**` and `packages/server/src/__tests__/shift-concurrency.test.ts`. Prevents default full-suite mutation of hardcoded `rota_test_*` DBs.

### BUG-036 — fail-closed subscription/team write access
- `packages/mobile/src/utils/roles.ts`: `resolveTeamWriteAccess()` authorizes writes only for team-matched, fresh (`!isLoading && !isPending && !isFetching && !isStale`), error-free server `ACTIVE`/`GRACE`.
- `packages/mobile/src/hooks/useTeamWriteAccess.ts`: centralized hook.
- Gated screens: Schedule, CreateEditShift, ShiftDetail, RequestSwap, Swaps, SwapDetail, TeamRoster, InviteStaff, MemberDetail. Invite revoke gated on mobile and server; `enforceActiveSubscription` returns `503 DATABASE_UNAVAILABLE` on missing team/shard context; `TeamsService.revokeInvite()` has defense-in-depth recheck.
- Auth/Billing/CheckoutReturn invalidate `teamDetails` after authoritative refresh/switch/verified payment.
- Tests: `subscriptionAccessGate.test.ts` behavioural coverage; `phase3GoogleAndScheduling.test.ts` contract updated for hook-based gating.

### BUG-037 — checkout session isolation/fencing
- `AuthContext`: exposed `getSessionIdentity()`; local session wipe clears active checkout session.
- `billingApi.ts`: checkout session carries generation/session/user identity; generation-scoped verification coordination key; `isCheckoutSessionCurrent()` guard; coordinator used for auto/manual verification.
- `CheckoutReturnScreen.tsx`: live context ref fences all post-await work; bounded polling for authoritative sessions only; `AMOUNT_MISMATCH`/`HELD_FOR_RECONCILIATION` rendered as held/manual-check states (no direct bypass); invalidates subscription, pending checkout, ledger, teamDetails on success.
- Tests: `batch4PendingCheckoutRecovery.test.ts` extended for fencing/held states/ledger invalidation.

### Renewal/seat-capacity integrity
- Added `packages/server/src/modules/billing/seat-capacity.ts` (`evaluateSeatCapacity`, `assertSeatCapacity`) using shared `countCommittedSeats()` and `calculateSeatLimit()`.
- `BillingService`: `reserveCheckout()`/initial quote path now capacity-check before creating chargeable attempt; `reserveSubscriptionChange()` uses shared capacity helper; `reserveRetryPayment()` rejects initiation when committed seats exceed paid plan limit. `PaymentProcessor` receives configurable `ownerCountsAsSeat` (default unchanged).
- `PaymentProcessor`: settlement rechecks capacity under Team row lock for `INITIAL_CHECKOUT`, `PRORATION_CHARGE`, `RENEWAL_RETRY`. Paid-but-unusable settlements become `HELD_FOR_RECONCILIATION` with `SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT`; attempt/provider tx/currency/amount/tx_ref preserved; no ledger/subscription mutation.
- Tests: `billing-api.test.ts`, `billing-payment-processor.test.ts`.

### Scheduled-downgrade reconciliation safeguard
- `RENEWAL` FR-094a path uses shared capacity evaluation. If downgrade capacity exceeded and verified amount exactly matches retained-plan catalog total, cancels pending downgrade, notifies Owner (`BILLING_DOWNGRADE_REJECTED`), renews retained plan. If verified amount does not match retained plan, holds as `HELD_FOR_RECONCILIATION` with `SCHEDULED_DOWNGRADE_RECONCILIATION_REQUIRED`; preserves provider settlement/amount/currency/tx_ref/intent evidence; does not activate wrong plan, invent refund, or rewrite ledger.
- `RENEWAL_RETRY` has settlement capacity recheck; it does not apply pending-downgrade mutation (conservative, preserves evidence). No automatic renewal producer exists; no scheduler invented.

### Payment verification/idempotency lock ownership
- `BillingService.verifyPayment()` and `PaymentSweeper` now pass acquired lock token to `releaseLock()`.
- `billing-payment-verification.test.ts`: regression proving foreign token cannot release another worker's lock.

### Other INT-2 fixes
- `batch3BillingResilience.test.ts`: added missing `cancelDowngrade` mock; file passes.

## Invariants Preserved

- No pricing/plan changes; approved prices unchanged.
- Owner-only billing and invitations/revocation preserved.
- Active Team subscription/payment attempts/provider claims/subscriptions/ledger not mutated by tests.
- Zero-trust verification, dedupe, idempotency, underpayment rejection, overpayment hold, checkout URL persistence, concurrent verification safety, atomic ledger/subscription updates preserved.
- Integer-cents financial arithmetic preserved; no floating-point money math added.
- No Owner seat-counting behavior change (default remains `true`).

## Risks / Limitations / Approval Required

1. **Automatic renewal/grace producer missing (architecture gap).** `RENEWAL` settlement/FR-094a logic exists but no production producer creates `RENEWAL` attempts; `worker.ts` starts only WebhookWorker and PaymentSweeper. `RENEWAL_RETRY`/grace transitions are not fully machine-driven. This blocks full end-to-end evidence for automatic renewal and for connecting four billing notification lifecycle callsites.
2. **Billing notification lifecycle callsites not connected.** Only `BILLING_PAYMENT_SUCCESS` has a production committed-transition callsite. `BILLING_RENEWAL_FAILED`, `BILLING_GRACE_REMINDER`, `BILLING_FINAL_WARNING`, `BILLING_RESTRICTED` remain helper-only; connecting them requires renewal/grace state machine/producer decisions. **Approval required** before adding producer/state-machine behavior.
3. **Scheduled-downgrade amount-mismatch hold.** When FR-094a capacity fails and verified amount does not equal retained-plan catalog total, payment is held for reconciliation (`SCHEDULED_DOWNGRADE_RECONCILIATION_REQUIRED`) rather than applying a price/policy decision. **Business decision required** for disposition (refund/manual reconciliation/other) before automating.
4. **Owner seat counting contradiction unresolved.** PRD `FR-085` states `OWNER_COUNTS_AS_SEAT = false`; current default/config is `true`. No behavior changed. **Approval required** before altering.
5. **Real PostgreSQL concurrency evidence not run.** Live concurrent claim/integration tests were not enabled; they require explicit approval and isolated scratch DBs.
6. **Webhook-worker timing observation.** Renewal heartbeat assertion is timing-sensitive under parallelism; separate `--no-file-parallelism` run passed. No source/test change made.
7. **INT-4 failure unchanged.** `packages/server/src/__tests__/activity.test.ts` fails in isolated suite; deferred by instruction.

## Files Changed (INT-2 relevant)

- `vitest.config.ts`
- `docs/integration-reports/INT-2-Progress.md`
- `docs/integration-reports/INT-2-Final-Verification.md`
- `packages/mobile/src/utils/roles.ts`
- `packages/mobile/src/hooks/useTeamWriteAccess.ts`
- `packages/mobile/src/context/AuthContext.tsx`
- `packages/mobile/src/services/billingApi.ts`
- `packages/mobile/src/screens/CheckoutReturnScreen.tsx`
- `packages/mobile/src/screens/ScheduleScreen.tsx`
- `packages/mobile/src/screens/CreateEditShiftScreen.tsx`
- `packages/mobile/src/screens/ShiftDetailScreen.tsx`
- `packages/mobile/src/screens/RequestSwapScreen.tsx`
- `packages/mobile/src/screens/SwapsScreen.tsx`
- `packages/mobile/src/screens/SwapDetailScreen.tsx`
- `packages/mobile/src/screens/TeamRosterScreen.tsx`
- `packages/mobile/src/screens/InviteStaffScreen.tsx`
- `packages/mobile/src/screens/MemberDetailScreen.tsx`
- `packages/mobile/src/screens/BillingScreen.tsx`
- `packages/mobile/src/__tests__/subscriptionAccessGate.test.ts`
- `packages/mobile/src/__tests__/batch4PendingCheckoutRecovery.test.ts`
- `packages/mobile/src/__tests__/phase3GoogleAndScheduling.test.ts`
- `packages/server/src/middleware/team.middleware.ts`
- `packages/server/src/modules/teams/teams.service.ts`
- `packages/server/src/routes/teams.ts`
- `packages/server/src/modules/billing/seat-capacity.ts`
- `packages/server/src/modules/billing/billing.service.ts`
- `packages/server/src/modules/billing/payment.processor.ts`
- `packages/server/src/modules/billing/payment.sweeper.ts`
- `packages/server/src/__tests__/batch3BillingResilience.test.ts`
- `packages/server/src/__tests__/billing-api.test.ts`
- `packages/server/src/__tests__/billing-payment-processor.test.ts`
- `packages/server/src/__tests__/billing-payment-verification.test.ts`

## Approval Required

INT-2 code/test corrections are complete within authorized scope. **Approval required before INT-3** and before any of: adding renewal/grace producer or state machine, connecting missing billing lifecycle notifications, changing Owner seat-counting behavior, deciding scheduled-downgrade amount-mismatch disposition, or running live PostgreSQL/Redis concurrency tests.