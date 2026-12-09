# INT-3 Plan — Notifications & Device Security (Planning Only)

**Status:** DRAFT — awaiting approval before implementation  
**Date:** 2026-11-30  
**Scope:** Mandatory graduation requirements for notifications and device security only.  
**Execution mode:** Planning only. No implementation, no Git mutations, no migrations, no `prisma db push`, no live DB writes, no Flutterwave/payment transactions, no service start/stop, no installs/builds/EAS/APK, no secret exposure, no paid infrastructure, no port 3001 use.

## 1. Guardrails & Constraints

- Preserve all existing accepted work. **Do not reopen INT-2/INT-2B accepted payment work** unless a critical defect is discovered during INT-3 implementation; if discovered, stop and report before changing payment behavior.
- Do **not** modify `packages/server/src/__tests__/activity.test.ts` (INT-4 deferred).
- Flutterwave remains USD test mode only and permanently in test mode; Paystack inactive. No live Flutterwave/provider E2E. Automated tests use mocked provider responses only where applicable.
- No live PostgreSQL/Redis integration tests. No real device/EAS/push-delivery evidence. No external provisioning.
- Backend port 3000 only if any local runtime verification is later approved; default is static/test-only verification.
- $0 budget.
- Report exact passed/failed/skipped/excluded test counts for any verification run.
- Preserve pricing, Owner-only billing/invitations/revocation, active subscription/payment invariants, zero-trust verification, dedupe, idempotency, underpayment rejection, overpayment hold, checkout URL persistence, concurrent verification safety, atomic ledger/subscription updates.
- Preserve INT-2B documented limitations and post-graduation backlog: automatic renewal `PaymentAttempt` creation, advanced renewal scheduling, Owner seat-counting changes, automated financial reconciliation. Owner seat-count default remains `true` (`FR-085` contradiction preserved).

## 2. Baseline Evidence (Inspected)

| Area | Current evidence | Notes |
|---|---|---|
| Notification intent persistence | `packages/server/src/modules/notifications/notification.service.ts` creates deduped `NotificationLog` intents via transactional `$queryRaw ... ON CONFLICT(dedupeKey) DO NOTHING RETURNING *`; preserves existing records. Shift/swap/billing recorders present. | Aligns with PRD 6.3/6.8 dedupe and transactional outbox intent. |
| Claim/fence worker | `packages/server/src/modules/notifications/notification.claim.ts`, `notification.worker.ts` implement atomic claim, lease, heartbeat renewal, fenced finalize/retry, obsolete checks, preference/device/quiet-hours checks, Expo send, DeviceNotRegistered invalidation, PushTicket persistence. | Strong foundation for FR-113/116/120/121/123/124/126. |
| Quiet hours / urgency | `packages/server/src/modules/notifications/quiet-hours.ts` used by worker; notification service has urgency helpers for shift timing/earliest-normal-delivery rule. | Needs requirement-by-requirement verification against FR-117/118/119/OQ-03. |
| Outbox recovery | `packages/server/src/modules/notifications/outbox.recovery.ts` recovers stuck PENDING, due SCHEDULED, expired PROCESSING across both shards; re-enqueues via deterministic colon-free job IDs; isolates shard errors. Wired in `worker.ts` with periodic sweep. | Supports Redis outage recovery / PRD 6.7. |
| Receipt worker | `packages/server/src/modules/notifications/receipt.worker.ts` claims PushTickets, fetches Expo receipts, marks OK/ERROR/EXPIRED_UNCHECKED, exact-session DeviceNotRegistered invalidation, 7-day terminal cleanup. BullMQ PUSH_RECEIPTS worker attached in `worker.ts`. | **Gap:** `runReceiptSweep()` exists and options `receiptSweepIntervalMs`/`enableReceiptSweep` are declared, but no periodic sweep timer is scheduled in `worker.ts`. Receipt processing currently depends on external queue job enqueue or manual invocation; no producer/scheduler found. |
| Worker runtime | `packages/server/src/worker.ts` wires notification worker, outbox recovery sweep, receipt BullMQ worker, webhook/payment/lifecycle sweepers, graceful shutdown. | Missing receipt sweep scheduling is a mandatory graduation reliability gap. |
| Device/session security | `packages/server/src/modules/auth/auth.service.ts` issues access tokens with `sid`/`epoch`, refresh rotation/reuse detection, logout revokes family, logout-all increments `authEpoch`, revokes all refresh tokens, deletes all devices. `auth.middleware.ts` rejects stale `authEpoch`. `settings.service.ts` register/unregister device requires authoritative session, fences stale session ordering, exact-session delete. | Aligns with FR-010/011, AR-38/40, NFR-032. |
| Settings/devices API | `routes/me.ts` exposes GET/PATCH settings, PUT/DELETE device, POST password. `settings.controller.ts` validates via Zod and maps errors. | Covers FR-128-139/FR-136 device registration API surface; needs contract/audit completeness check. |
| Mobile notifications | `packages/mobile/src/services/notificationService.ts` handles permission request, Expo token acquisition, two-phase device sync/register, dedupe, logout unregister, Android channels, payload validation, tap routing target resolution, cold-start/foreground listeners. | Strong client foundation; needs end-to-end contract verification against server payload/routing expectations. |
| Mobile settings/device UI | `packages/mobile/src/screens/NotificationSettingsScreen.tsx`, `DeviceManagerScreen.tsx`, `SettingsScreen.tsx`, settings hooks/API exist. Navigation includes `notification_settings` and `device_manager`. | UI present; needs graduation audit for required behaviors/copy/accessibility/error states and no-secret/no-PII rules. |
| Existing notification tests | Server: `notification-service`, `notification-worker`, `receipt-worker`, `notification-claim`, `recipient-resolver`, `quiet-hours`, `device-session-fencing`, `billing-notifications`, `worker.test.ts`. Mobile: `notificationService.test.ts`, `settingsScreens.test.ts`, session/security/navigation tests. | Coverage exists but has gaps around receipt sweep scheduling/runtime integration, push ticket enqueue/sweep trigger, and PRD AC-PUSH traceability matrix. |

## 3. Mandatory Graduation Requirements (INT-3 Target)

### 3.1 Notifications — Mandatory

| ID | Requirement | Plan disposition | Evidence target |
|---|---|---|---|
| N1 | Notification intents are transactionally persisted with deterministic dedupe; duplicate retries do not create duplicate intents/sends. | Verify/close gaps | `notification.service.ts`, claim tests, worker tests, outbox recovery tests. |
| N2 | Delivery pipeline is background-driven: mutation/request path enqueues/persists intent only; send occurs in worker/runtime. | Verify/close gaps | service/worker/outbox/producer tests; no Expo call in request path proof by code inspection/tests. |
| N3 | Recipient resolution enforces actor exclusion, category preferences, quiet hours/timezone, urgency bypass, obsolete-drop rules. | Verify/close gaps | notification service + worker + quiet-hours tests mapped to FR-114/116/117/118/120. |
| N4 | Expo push dispatch handles token absence, transient failures, permanent failures, retries/backoff, bounded attempts, and final status accounting. | Verify/close gaps | worker/claim tests, BullMQ job options, status transitions. |
| N5 | Push receipt processing is operationally complete: accepted tickets persisted, receipts polled, DeviceNotRegistered invalidates exact device/token/session safely, terminal cleanup bounded. | **Implement/fix required** | receipt worker + runtime scheduling + tests. |
| N6 | Notification tap/deep-link payload contract is validated and routes safely to allowed screens; invalid/stale/mismatched payloads are rejected. | Verify/close gaps | mobile notificationService/AppNavigator tests. |
| N7 | Billing notification behavior remains consistent with INT-2B acceptance and PRD: Owner recipient, non-urgent, deduped, no sensitive leakage. | Verify only; no reopen | billing notification/lifecycle tests; code inspection. |

### 3.2 Device Security — Mandatory

| ID | Requirement | Plan disposition | Evidence target |
|---|---|---|---|
| D1 | Device registration requires authenticated authoritative session; token reassignment/removal is safe across shared devices and stale in-flight requests. | Verify/close gaps | settings service/controller tests, device-session-fencing tests. |
| D2 | Logout unregisters current device token; logout-all revokes all refresh families, bumps `authEpoch`, clears device registrations/tokens, and invalidates old access tokens. | Verify/close gaps | auth service/controller/middleware tests, mobile AuthContext/logout tests. |
| D3 | DeviceNotRegistered receipt handling invalidates only exact matching user/device/token/session; legacy/no-session tickets cannot clobber newer registrations. | Verify/close gaps | receipt worker tests. |
| D4 | Push tokens and device records are never exposed in client secrets/logs; mobile stores only allowed data in SecureStore; no AsyncStorage for auth tokens. | Verify/close gaps | code inspection, existing session storage tests. |
| D5 | Notification settings/device management endpoints enforce authz, validation, canonical errors, and least privilege. | Verify/close gaps | settings routes/controller/service tests. |
| D6 | Operational observability/safety: no sensitive token/payload logging; worker failures/retries visible; receipt/outbox sweeps bounded. | Verify/close gaps | code inspection + targeted tests. |

## 4. Identified Gaps / Work Clusters

### Cluster INT-3A — Receipt Pipeline Scheduling & Runtime Completeness (Mandatory)

**Problem:** `PushReceiptWorker` exists and BullMQ PUSH_RECEIPTS processor is attached, but `worker.ts` does not schedule periodic receipt sweeps despite declaring `receiptSweepIntervalMs` / `enableReceiptSweep`. There is also no visible producer/enqueue path creating PUSH_RECEIPTS jobs after PushTicket persistence. This can leave accepted Expo tickets un-polled, delaying/omitting DeviceNotRegistered invalidation and receipt finalization.

**Plan:**
- Add a bounded periodic receipt sweep timer in `worker.ts`, mirroring outbox recovery pattern: initial delay, interval, unref, single-flight guard, graceful shutdown clear.
- Default interval should be conservative and PRD-aligned (e.g., 60s sweep; receipts themselves remain due by `nextCheckAt` / 15m+ backoff). Make configurable via options; wire `enableReceiptSweep` and `receiptSweepIntervalMs`.
- Ensure receipt sweep runs against Directory DB through existing `PushReceiptWorker.processReceiptsJob()`; no cross-shard contamination.
- Add/adjust worker runtime tests to prove timer scheduling option behavior and stop/cleanup. Avoid live Redis/DB.
- Confirm PushTicket persistence from notification worker remains the source of pending receipt work; do not add duplicate push-send behavior.

**Primary files:** `packages/server/src/worker.ts`, `packages/server/src/__tests__/notifications/worker.test.ts`, optionally `packages/server/src/modules/notifications/receipt.worker.ts` only if needed for testability (avoid behavior changes unless required).

**Acceptance:** Receipt sweep is scheduled when enabled, not scheduled when disabled, single-flight/no overlap, cleared on stop; existing worker tests pass.

### Cluster INT-3B — Notification Delivery Contract & Status Semantics Audit

**Problem:** Code appears substantial, but graduation requires explicit confirmation of PRD notification semantics and traceability, especially around dedupe/final statuses/obsolete handling/quiet-hours/urgent rules and "no send in request path".

**Plan:**
- Audit and map implementation to FR-111-FR-127 / AC-PUSH where testable without live device/push. Produce traceability table in final report.
- Add/strengthen targeted tests only where mandatory gaps exist:
  - outbox recovery enqueues due SCHEDULED/expired PROCESSING and respects max attempts;
  - notification worker final-state matrix for SKIPPED_PREFERENCE / SKIPPED_NO_DEVICE / SKIPPED_OBSOLETE / FAILED / SENT;
  - DeviceNotRegistered token invalidation path through worker+receipt worker contracts;
  - dedupe key/idempotency on repeated intent creation and job IDs.
- Verify no Expo HTTP client call occurs in notification intent creation/mutation services by code inspection; add narrow unit test seams only if useful.
- Confirm billing notifications remain non-urgent and Owner-only; no PII/secret leakage in payloads.

**Primary files/tests:** `notification.service.ts`, `notification.worker.ts`, `notification.claim.ts`, `outbox.recovery.ts`, `quiet-hours.ts`, existing `__tests__/notifications/*`, `__tests__/infra/outbox-recovery.test.ts`, `__tests__/infra/bullmq-foundation.test.ts`.

**Acceptance:** Mandatory notification semantics have explicit automated evidence or documented static evidence; no regressions.

### Cluster INT-3C — Device Security & Session Fencing Audit

**Problem:** Device registration/unregister/logout flows exist, but graduation needs explicit closure for device security requirements and stale-session/shared-device edge cases.

**Plan:**
- Audit auth/session/device flows against FR-010/011, AR-38/40, NFR-032:
  - logout revokes current family; mobile unregisters current device best-effort before/around logout as currently implemented.
  - logout-all increments authEpoch, revokes refresh tokens, deletes devices; middleware rejects stale epoch.
  - device register/unregister require authoritative session and reject/restrain stale in-flight session mutations.
  - receipt worker DeviceNotRegistered invalidation exact-session match only.
- Add/strengthen tests for any missing mandatory edge cases:
  - logout-all clears device records and stale access token rejected;
  - register device ignores stale older-session registration;
  - unregister ignores stale older-session deletion;
  - receipt worker does not invalidate when sessionId missing/mismatched.
- Confirm mobile SecureStore-only auth/session storage and no token logging in notification/device services.

**Primary files/tests:** `auth.service.ts`, `auth.controller.ts`, `auth.middleware.ts`, `settings.service.ts`, `settings.controller.ts`, `receipt.worker.ts`, mobile `sessionStorage.ts`, `notificationService.ts`, `AuthContext.tsx`, server/mobile tests listed above.

**Acceptance:** Device lifecycle and session invalidation behaviors are covered by automated tests/static audit; no token leakage paths introduced.

### Cluster INT-3D — Mobile Notification/Device UX & Contract Hardening (Mandatory Only)

**Problem:** Mobile screens/services exist; graduation requires they be operationally safe and consistent with server contracts, without expanding scope into polish.

**Plan:**
- Verify notification settings screen uses server-backed settings, handles validation errors, quiet-hours rules, timezone display, and permission/device-settings link without requesting permissions aggressively.
- Verify device manager reflects current device and unregister flow uses server contract and user confirmation; no claims of multi-device listing if API not present.
- Verify AuthContext registers device on auth restore/login and unregisters on logout/logout-all with generation fencing; no stale async registration after user switch.
- Verify notification tap parsing rejects malformed/stale/recipient-mismatch/team-mismatch payloads; routes only to allowed screens.
- Add/adjust mobile tests only for mandatory gaps discovered; avoid snapshot/UI churn unrelated to graduation requirements.

**Primary files/tests:** `packages/mobile/src/services/notificationService.ts`, `settingsApi.ts`, `sessionStorage.ts`, `context/AuthContext.tsx`, `navigation/AppNavigator.tsx`, `screens/NotificationSettingsScreen.tsx`, `screens/DeviceManagerScreen.tsx`, `screens/SettingsScreen.tsx`, relevant mobile tests.

**Acceptance:** Mandatory mobile notification/device security flows pass targeted tests; no unsupported claims.

### Cluster INT-3E — Evidence, Traceability, and Graduation Report

**Plan:**
- Produce `docs/integration-reports/INT-3-Progress.md` during implementation (if approved).
- Produce `docs/integration-reports/INT-3-Final-Verification.md` with:
  - exact commands run;
  - exact passed/failed/skipped/excluded counts;
  - requirement traceability for mandatory notification/device-security items;
  - files changed;
  - residual risks / deferred post-graduation items;
  - explicit statement of no live DB/Redis/Flutterwave/push-device/EAS actions.
- Keep INT-2B limitations unchanged unless critical defect found.

## 5. Verification Plan (No live integrations)

| Layer | Command / method | Expected evidence |
|---|---|---|
| Typecheck | `npm run typecheck` in `packages/server` or repo-approved equivalent | PASS |
| Targeted notification/device server tests | `npx vitest run` for notification/settings/auth/worker receipt/outbox/bullmq tests (exact file list finalized during implementation) | All targeted pass, 0 skipped unless pre-existing and documented |
| Targeted mobile tests | Vitest/Jest command used by `packages/mobile` for notification/settings/session/navigation tests (exact command confirmed from package scripts before run) | Pass/fail counts reported exactly |
| Regression guard | Full isolated default server suite, excluding `packages/server/src/__tests__/integration/**` and `packages/server/src/__tests__/shift-concurrency.test.ts`; no live PG/Redis/Flutterwave | Report exact counts; known INT-4 `activity.test.ts` failure documented if still present and untouched |
| Static audit | Code inspection for secrets/logging/SecureStore/authEpoch/device fencing/receipt invalidation | Included in final report |

**Excluded/not run by default:** live PostgreSQL/Redis integration tests, shift concurrency live DB test, real device push delivery, EAS builds, Flutterwave live calls, external provisioning.

## 6. Risks & Controls

| Risk | Control |
|---|---|
| Receipt sweep change affects worker runtime behavior | Add bounded single-flight timer, unref, stop cleanup; test disabled/enabled options; no change to payment/webhook/lifecycle sweep semantics. |
| Notification behavior changes could affect accepted billing flows | No edits to INT-2B billing lifecycle logic except critical defect with stop-and-report; billing notification tests included in regression. |
| False confidence from mocked push tests | Clearly label mocked coverage; do not claim real device/FCM/Expo delivery evidence. |
| Test flakiness from timers | Use fake timers/mocks in unit tests; avoid real sleeps. |
| Scope creep into backlog items | Keep automatic renewal creation/scheduling, reconciliation, OQ-02/OQ-06/OQ-07/OQ-08 decisions out of scope. |

## 7. Deferred / Out of Scope (Post-Graduation Backlog)

- Automatic renewal `PaymentAttempt` creation.
- Advanced renewal scheduling / dunning orchestration beyond accepted INT-2B simplified lifecycle.
- Owner seat-counting behavior changes (`FR-085` contradiction remains; default `true`).
- Automated financial reconciliation.
- Real device push delivery/EAS/FCM credentials validation evidence.
- Live PostgreSQL/Redis integration and concurrency evidence.
- Flutterwave live/provider E2E.
- Shift-swap model resolution (`OQ-08`) and other unresolved open questions.
- INT-4 deferred `activity.test.ts` fix.

## 8. Implementation Order (after approval)

1. **INT-3A** receipt sweep scheduling/runtime test gap — smallest mandatory reliability fix.
2. **INT-3C** device security/session fencing audit + missing targeted tests.
3. **INT-3B** notification contract/status/dedupe/receipt traceability audit + missing targeted tests.
4. **INT-3D** mobile notification/device UX contract audit + missing targeted tests.
5. **INT-3E** verification runs and final report.

## 9. Approval Gate

**No INT-3 implementation will begin until this plan is approved.**  
If approved, implementation will follow the clusters above, preserve all guardrails, and stop for review on any discovered critical payment defect or scope expansion.