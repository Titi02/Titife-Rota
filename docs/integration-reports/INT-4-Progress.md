# INT-4 Progress — Activity Regression, Scheduling, Swaps, Role Permissions

**Status:** In progress (final verification pending full suite completion)  
**Date:** 2026-11-30  
**Scope:** Resolve remaining Activity regression; verify scheduling, swaps, and role permissions. No INT-5 work. No INT-2/INT-2B payment behavior reopened.

## Guardrails
- Preserved existing accepted work; no payment/billing lifecycle/webhook logic changes.
- No Git mutations, migrations, db push, live DB writes, Flutterwave/payment txns, service start/stop, installs/builds/EAS/APK, secret exposure, paid infra, port 3001.
- No live PostgreSQL/Redis integration tests. Excluded `packages/server/src/__tests__/integration/**`, `packages/server/src/__tests__/shift-concurrency.test.ts`.
- INT-4 authorized modification of previously deferred `packages/server/src/__tests__/activity.test.ts` to resolve the known regression.

## INT-4A — Activity Regression
- **Root cause:** `packages/server/src/__tests__/activity.test.ts` "invalidates first-page cache when a shift is created..." used hardcoded past dates (`2026-11-26...`) causing `createShiftSchema` `SHIFT_IN_PAST` 422 (current date is 2026-11-30). This is a test-fixture date issue, not a production cache invalidation defect.
- **Fix:** Updated fixture shift dates to future (`2027-11-26T09:00:00.000Z` / `2027-11-26T17:00:00.000Z`) in that case. Also hardened swap-invalidation case in same file to use relative future dates (`Date.now() + ...`) for stability.
- **Targeted verification:** `npx vitest run packages/server/src/__tests__/activity.test.ts --reporter=verbose` → **1 file passed, 16 tests passed, 0 failed, 0 skipped**.

## INT-4B — Scheduling Verification
- **Targeted:** `npx vitest run packages/server/src/__tests__/shifts.test.ts packages/server/src/__tests__/swaps.test.ts packages/server/src/__tests__/rbac.test.ts --reporter=verbose` → **3 files passed, 71 tests passed, 0 failed, 0 skipped**.
- Covers shift CRUD, overlap constraints, calendar/upcoming, RBAC on shift mutations, swap lifecycle/expiry/billing restriction/role decisions, RBAC cross-team/member-role checks.

## INT-4C — Mobile Scheduling/Swaps/Role Contracts
- **Targeted:** schedule, scheduleApi, offlineShiftStorage, schedulePerformance, shiftSwaps, navigationDeepLinksRoles (mobile) → **6 files passed, 120 tests passed, 0 failed, 0 skipped** (from two runs: schedule+nav 48 passed; shiftSwaps+scheduleApi+offline+perf 72 passed).

## INT-4D — Final Regression
- Full isolated server regression (repo root config, excludes integration/shift-concurrency): pending command completion; counts to be recorded in `INT-4-Final-Verification.md`.
- Typecheck: pending final confirmation (last INT-3 run passed; no server source logic changed beyond tests in INT-4A except test fixture dates).

## Files Changed
- `packages/server/src/__tests__/activity.test.ts` — INT-4A fixture date correction (authorized INT-4 regression fix).
- `docs/integration-reports/INT-4-Progress.md` — this file.
- `docs/integration-reports/INT-4-Final-Verification.md` — pending.
