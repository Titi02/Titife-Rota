# INT-4 Final Verification — Activity Regression, Scheduling, Swaps, Role Permissions

**Date:** 2026-11-30  
**Status:** Complete for INT-4 scope. **Stopped before INT-5.**  
**Scope:** Resolve remaining Activity regression; verify scheduling, swaps, and role permissions. No INT-5 work.

## Guardrails Confirmed

- Preserved existing accepted work; **no INT-2/INT-2B accepted payment behavior reopened**. No payment/billing lifecycle/webhook/ledger logic changed.
- INT-4 authorized change limited to `packages/server/src/__tests__/activity.test.ts` (previously INT-4-deferred regression).
- No Git mutations, no migrations, no `prisma db push`, no live DB writes, no Flutterwave/payment transactions (including test mode), no service start/stop, no installs/builds/EAS/APK, no secret exposure, no paid infrastructure, no port 3001 use.
- No live PostgreSQL/Redis integration tests. No real device push delivery. Automated tests only.
- Excluded by default config: `packages/server/src/__tests__/integration/**`, `packages/server/src/__tests__/shift-concurrency.test.ts`.

## Root Cause & Fix (Activity Regression)

- **Failing case:** `packages/server/src/__tests__/activity.test.ts` > "Activity Feed Backend APIs (Stage ACT-1) > First-Page Redis Caching & Invalidation (FR-068, NFR-020) > invalidates first-page cache when a shift is created, updated, or deleted".
- **Observed failure:** `POST /v1/teams/:teamId/shifts` returned `422` instead of expected `201`.
- **Root cause:** Test fixture used hardcoded past shift dates (`2026-11-26T09:00:00.000Z` / `17:00:00.000Z`), now rejected by `createShiftSchema` `SHIFT_IN_PAST` guard (`startTime < now - 60s grace`). Regression was in test fixture age, not in activity cache invalidation logic.
- **Fix:** Updated the case to future fixture dates (`2027-11-26T09:00:00.000Z` / `2027-11-26T17:00:00.000Z`). Also hardened the swap-invalidation case in the same file to use relative future timestamps (`Date.now() + ...`) for date-stability.

## Commands Run & Exact Counts

| Command | Scope | Result | Passed | Failed | Skipped | Notes |
|---|---|---|---:|---:|---:|---|
| `npx vitest run packages/server/src/__tests__/activity.test.ts --reporter=verbose` (repo root) | INT-4A activity regression | PASS | 16 | 0 | 0 | Includes previously failing cache invalidation case. |
| `npx vitest run packages/server/src/__tests__/shifts.test.ts packages/server/src/__tests__/swaps.test.ts packages/server/src/__tests__/rbac.test.ts --reporter=verbose` (repo root) | INT-4B scheduling/swaps/role permissions server contracts | PASS | 71 | 0 | 0 | Covers shift CRUD/overlap/calendar/upcoming, swap lifecycle/expiry/cancel/billing restriction/role decisions, RBAC/cross-team boundaries. |
| `npx vitest run src/__tests__/schedule.test.ts src/__tests__/navigationDeepLinksRoles.test.ts --reporter=verbose` (`packages/mobile`) | Mobile schedule + role/deep-link contracts | PASS | 48 | 0 | 0 | Mocked. |
| `npx vitest run src/__tests__/shiftSwaps.test.ts src/__tests__/scheduleApi.test.ts src/__tests__/offlineShiftStorage.test.ts src/__tests__/schedulePerformance.test.ts --reporter=verbose` (`packages/mobile`) | Mobile swaps/schedule API/offline/perf contracts | PASS | 72 | 0 | 0 | Mocked. |
| `npx vitest run --config vitest.config.ts packages/server/src/__tests__ --reporter=verbose` (repo root) | Full isolated default server regression | PASS | 941 | 0 | 0 | **56 files, 941 tests, 0 failed, 0 skipped.** Excludes `packages/server/src/__tests__/integration/**` and `packages/server/src/__tests__/shift-concurrency.test.ts`. No live PG/Redis/Flutterwave. |

## Verification Summary

- **Activity regression:** resolved; activity cache invalidation on shift create/update/delete now passes.
- **Scheduling:** shift server tests pass (create/read/update/delete, validation, overlap/conflict behavior, calendar/upcoming, RBAC/subscription enforcement as covered by existing tests).
- **Swaps:** swap server tests pass (create/accept/reject/cancel/decision constraints, expiry/shift edit-delete cancellation behavior, billing restriction mutation blocking with read access, role restrictions).
- **Role permissions:** RBAC server tests pass; mobile deep-link/role normalization tests pass.
- **Mobile contracts:** schedule, schedule API, offline shift storage, schedule performance, shift swaps, navigation deep-link role tests pass.

## Files Changed (INT-4)

- `packages/server/src/__tests__/activity.test.ts` — future-date fixture correction for stale activity regression case; relative-date hardening for swap invalidation case.
- `docs/integration-reports/INT-4-Progress.md` — incremental progress.
- `docs/integration-reports/INT-4-Final-Verification.md` — this report.

*Other pre-existing dirty worktree files remain untouched/preserved.*

## Residual Risks / Deferred (Not INT-4)

- No live PostgreSQL/Redis integration or live shift-concurrency evidence (excluded by config and out of scope).
- No real device/EAS/FCM push-delivery evidence.
- INT-2B documented limitations remain: automatic renewal `PaymentAttempt` creation, advanced renewal scheduling, Owner seat-counting changes, automated financial reconciliation.
- Post-graduation/open questions unchanged (OQ-02/OQ-06/OQ-07/OQ-08).

## Conclusion

INT-4 objective is complete: the deferred Activity regression is fixed, and scheduling/swaps/role-permission targeted and full isolated server regressions are green. **Stopping before INT-5.**