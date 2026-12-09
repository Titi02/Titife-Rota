# INT-3 Progress — Notifications & Device Security

**Status:** Complete (pending INT-4 approval gate)  
**Date:** 2026-11-30  
**Scope:** Mandatory graduation requirements and critical security defects only (INT-3A–INT-3E). No INT-2/INT-2B payment behavior reopened. No live DB/Redis/Flutterwave/push-device/EAS actions.

## INT-3A — Receipt Pipeline Scheduling & Runtime Completeness
- **Gap identified:** `PushReceiptWorker` and BullMQ `PUSH_RECEIPTS` processor existed, but `worker.ts` did not schedule periodic receipt sweeps despite declaring `receiptSweepIntervalMs`/`enableReceiptSweep`. Accepted Expo tickets could remain unpolled until an external/manual trigger.
- **Fix (mandatory runtime reliability):** `packages/server/src/worker.ts`
  - Added periodic receipt sweep scheduling with `enableReceiptSweep` defaulting to `enableReceiptWorker`, `receiptSweepIntervalMs` default `60000ms`, initial delay reuse (`initialSweepDelayMs`, default `3000ms`), single-flight guard, `unref` timers, and graceful shutdown cleanup.
  - Exposed `runReceiptSweep()` on worker runtime for deterministic testability.
- **Tests:** `packages/server/src/__tests__/notifications/worker.test.ts`
  - Added receipt sweep schedule/single-flight coverage and disabled-mode coverage.
  - Disabled receipt sweep in unrelated worker startup tests to avoid timer noise.
- **Verification:** targeted `worker.test.ts` + `receipt-worker.test.ts` previously passed (14/14). Final targeted suite passed (see INT-3E).

## INT-3B — Notification Delivery Contract & Status Semantics Audit
- **Audited:** notification intent dedupe (`NotificationService.createIntentInTx` atomic `INSERT ... ON CONFLICT(dedupeKey) DO NOTHING RETURNING *`), claim/fence (`notification.claim.ts`), worker send/finalize flow (`notification.worker.ts`), obsolete checks, quiet-hours evaluation, outbox recovery, receipt processing, billing notification intents.
- **Existing automated coverage confirmed:** `notification-service.test.ts`, `notification-worker.test.ts`, `notification-claim.test.ts`, `receipt-worker.test.ts`, `billing-notifications.test.ts`, `quiet-hours.test.ts`, `recipient-resolver.test.ts`, `outbox-recovery.test.ts`, `bullmq-foundation.test.ts`, `worker.test.ts`.
- **Mandatory security hardening applied:** `packages/server/src/modules/notifications/notification.worker.ts`
  - Tightened DeviceNotRegistered send-response token invalidation to exact recipient device matches (`userId`, `deviceId`, `expoPushToken`, `sessionId`). Prevents broad token invalidation across unrelated device rows sharing a token value; legacy rows without session identity are not invalidated by send-response path (receipt worker retains session-aware exact invalidation).
  - Updated `packages/server/src/__tests__/notifications/notification-worker.test.ts` mock/device fixtures and expectation to reflect exact-session invalidation contract.
- **No INT-2B payment behavior changes made.** Billing notification behavior remains Owner-targeted, non-urgent, deduped, no sensitive payload leakage by inspected contract.

## INT-3C — Device Security & Session Fencing Audit
- **Audited:** auth middleware `authEpoch` enforcement (`auth.middleware.ts`), logout/logout-all semantics (`auth.service.ts`), settings device register/unregister session fencing (`settings.service.ts`), receipt DeviceNotRegistered exact-session invalidation (`receipt.worker.ts`), mobile SecureStore/session lifecycle and notification registration/unregister (`notificationService.ts`, `sessionStorage.ts`, `AuthContext.tsx`).
- **Existing automated coverage confirmed:** `auth.test.ts` (logout/logout-all, stale epoch rejection, duplicate Authorization rejection), `settings.test.ts`, `device-session-fencing.test.ts`, `receipt-worker.test.ts`, mobile `notificationService.test.ts`, `sessionSecurity.test.ts`, `settingsApi.test.ts`, `settingsScreens.test.ts`, `authContextBillingIntegration.test.ts`.
- **Static audit findings:** no server notification module logs push tokens/auth secrets; mobile notification service logs only generic warnings/errors (no token value). Device registration/unregister endpoints require authenticated session; unregister/register require authoritative session identity in service layer.

## INT-3D — Mobile Notification/Device UX & Contract Hardening
- **Audited:** permission/token acquisition, two-phase device sync/register, dedupe, logout unregister, Android channels, payload validation, 10-minute TTL/future-date guard, recipient/team/invite-flow tap guards, cold-start listener handling, settings/device screen contracts.
- **No UI expansion performed.** Mandatory graduation behavior already covered by targeted mobile tests; no additional mobile code changes required.

## INT-3E — Evidence & Verification
- **Server typecheck:** `npm run typecheck` (`packages/server`) — PASS.
- **Targeted server INT-3 suite:** PASS. 13 files, 214 tests passed, 0 failed, 0 skipped.
- **Targeted mobile INT-3 suite:** PASS. 4 files, 117 tests passed, 0 failed, 0 skipped.
- **Full isolated default server regression (repo root config):** 56 files, 941 tests, 940 passed, 1 failed, 0 skipped. Single failure is known deferred INT-4 `packages/server/src/__tests__/activity.test.ts` (not modified). Excludes `packages/server/src/__tests__/integration/**` and `packages/server/src/__tests__/shift-concurrency.test.ts` by config.
- **No live PostgreSQL/Redis/Flutterwave/provider E2E/push-device/EAS actions performed.**
- **Final report:** `docs/integration-reports/INT-3-Final-Verification.md`.
