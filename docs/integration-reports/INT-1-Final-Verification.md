# Rota V2 — INT-1 Final Verification Report

**Date:** November 30, 2026  
**Status:** INT-1 corrections applied, preserved through an unexpected shutdown, and re-verified. Full-gate approval is **required**; deferred failures remain outside INT-1 scope.

## 1. Scope, repository and constraints

- Repository: `C:\Users\USER\Desktop\Titife Rota`
- Branch: `feature/mobile-redesign-v2...origin/feature/mobile-redesign-v2`
- HEAD: `510db60fc359965a44f126df93d1bd5fd1bbc7b4`
- Work was limited to the narrow corrections authorized after acceptance of `docs/INT-1_HANDOVER_VERIFICATION_REPORT.md`.
- No migrations were applied; no manual database writes, service starts/stops, payments, dependency installs, APK/EAS builds, or Git mutations were performed.
- No `.env` file was read and no secret values were exposed.
- No tests were skipped, suppressed, weakened, or excluded by INT-1 changes. The two opt-in live suites described in Section 9 were already skipped before INT-1.

## 2. Working-tree preservation

Baseline before corrections:

- `git status --porcelain`: **148 entries** — 110 modified, 38 untracked, 0 staged.
- `git diff HEAD --stat`: **110 files changed, 8,077 insertions(+), 1,791 deletions(-)**.

Immediately before this report was written (tracked diff excludes untracked files):

- `git status --porcelain`: **153 entries** — 112 modified, 41 untracked, 0 staged.
- `git diff HEAD --stat`: **112 files changed, 8,969 insertions(+), 1,936 deletions(-)**.

This report adds one further untracked file under `docs/integration-reports/`. All pre-existing modified and untracked work was preserved.

## 3. Authorization-header ambiguity correction

- Added `packages/server/src/middleware/authorizationHeader.ts` with `readSingleBearerCredential`.
- It inspects `req.rawHeaders` for duplicated `Authorization` names, rejects arrays, and rejects ambiguous values with a controlled `401 UNAUTHORIZED` before token verification.
- Case-insensitive `Bearer` is preserved. Missing and malformed headers still return controlled `401` responses.
- `auth.middleware.ts` and `auth.controller.ts` now share this parser; the refresh route also rejects ambiguous headers before parsing its body.
- Added a real HTTP-level regression test using Supertest with two actual `Authorization` header lines. The test also confirms the rejected request does not mutate session state.

## 4. BUG-047 — PRD refresh retry policy restored

Authoritative PRD requirements `FR-008`, `FR-008a`, and `T-AUTH-15` remain unchanged. The implementation now provides only the narrowly constrained retry exception:

- Retry window: **10 seconds** from `usedAt`.
- Required proof: server-issued access token containing `sub + sid + epoch`. Expired proof is accepted only inside this refresh-identity check through `VerifyAccessTokenOptions.allowExpired`; signature, algorithm, claims, and epoch remain strict.
- The persisted `deviceId` must match. A client-supplied `deviceId` alone is insufficient.
- The successor token must still be unused and unrevoked.
- Successor replacement uses a conditional `updateMany` inside the transaction, so concurrent retries leave exactly one usable successor.
- Every other reuse, missing proof, device/session mismatch, outside-window retry, or lost concurrency race revokes the whole family.
- No general grace period was introduced.

Added/updated auth tests cover accepted retry, no-proof replay, device/session mismatch, outside-10-second retry, and concurrent retries leaving one usable successor.

## 5. BUG-048 — apiClient session-generation and identity fencing

- `SessionIdentitySnapshot` is documented in `packages/mobile/src/services/apiClient.ts` as the INT-2/INT-3 interface: `generation`, optional `sessionId`, optional `userId`, and token fields. Token values rotate and are not treated as identity.
- `apiRequest` captures identity at request start and returns `SESSION_CHANGED` for delayed responses after a session replacement, delayed 401s, and delayed refresh results.
- `refreshSessionSingleFlight` is scoped by session identity: different sessions get different refresh flights, and stale flights cannot apply tokens or invalidate a newer session.
- Refresh requests send the origin access token as Bearer same-session proof for the PRD 10-second retry path.
- `AuthContext` advances generation on login, logout, expiry, and account switch; refresh token application and invalidation callbacks are gated by the captured generation.
- Behavioural tests cover a delayed refresh result after generation change and a delayed 401 after session replacement.

## 6. Navigation, dirty forms, teardown and invite intent

- `CreateEditShiftScreen.tsx` and `RequestSwapScreen.tsx` now use synchronous refs for the discard prompt and discard-handled state. Rapid back events, repeated remove events, and duplicate button presses cannot queue duplicate dialogs or dispatch the discarded action more than once.
- Keep Editing clears the pending action without dispatching and preserves the unsaved form values. Failed submissions keep the existing form state and user-entered data.
- Mandatory teardown bypass is limited to sign-out/session expiry, active-team change from the mounted team, role loss, confirmed 401/403 authorization failure, and stale `selectedShift.teamId`.
- Subscription restriction still fails closed for access-state display, but generic query errors no longer silently bypass the dirty-form guard.
- `AuthContext` clears `selectedShift` when the active team changes.
- Session wipes now preserve recoverable invite intent via `resetTransientState({ preserveInviteIntent: true })` and `savePendingInviteToken(preservedInviteToken)`. Explicit cancellation still clears the intent.
- `InviteLandingScreen` marks a successfully previewed valid invite as an active recoverable flow.
- Google authentication remains native Android Credential Manager via `signOutFromGoogle()`; no browser OAuth flow and no unsupported `prompt` parameter were added. Physical device account switching remains deferred to INT-7.
- Mounted React Native component tests are not possible with the current dependencies/config: there is no `@testing-library/react-native`, `react-test-renderer`, `jsdom`, or `happy-dom`, and Vitest uses `environment: 'node'` with `*.test.ts` only. Coverage is therefore behavioural/source-logic based.

## 7. Files changed by INT-1 corrections

Server:

- `packages/server/src/middleware/authorizationHeader.ts` (new)
- `packages/server/src/middleware/auth.middleware.ts`
- `packages/server/src/modules/auth/auth.controller.ts`
- `packages/server/src/modules/auth/auth.service.ts`
- `packages/server/src/modules/auth/token.service.ts`
- `packages/server/src/__tests__/auth.test.ts`
- `packages/server/src/__tests__/testUtils.ts`

Mobile:

- `packages/mobile/src/services/apiClient.ts`
- `packages/mobile/src/__tests__/sessionSecurity.test.ts`
- `packages/mobile/src/context/AuthContext.tsx`
- `packages/mobile/src/screens/CreateEditShiftScreen.tsx`
- `packages/mobile/src/screens/RequestSwapScreen.tsx`
- `packages/mobile/src/__tests__/navigationInteraction.test.ts`
- `packages/mobile/src/__tests__/batch2NavigationSession.test.ts`
- `packages/mobile/src/state/appStore.ts`
- `packages/mobile/src/screens/InviteLandingScreen.tsx`
- `packages/mobile/src/utils/authorizationErrors.ts` (new)

Harness/docs:

- `vitest.config.ts`
- `docs/INT-1_HANDOVER_VERIFICATION_REPORT.md`
- `docs/integration-reports/INT-1-Final-Verification.md` (this report)

No payment, renewal, or activity business logic was modified.

## 8. Verification commands and exact results

Typecheck passed for all workspaces:

```cmd
cmd /c 'npm run typecheck'
```

Result: `@rota/mobile`, `@rota/server`, and `@rota/shared` all passed `tsc --noEmit`.

Final targeted regression run:

```cmd
cmd /c 'node_modules\.bin\vitest.cmd run packages/server/src/__tests__/auth.test.ts packages/mobile/src/__tests__/sessionSecurity.test.ts packages/mobile/src/__tests__/navigationInteraction.test.ts packages/mobile/src/__tests__/batch2NavigationSession.test.ts packages/mobile/src/__tests__/batch3SubscriptionPresentation.test.ts packages/mobile/src/__tests__/offlineHydrationRace.test.ts packages/mobile/src/__tests__/settingsScreens.test.ts --reporter=dot'
```

Result:

- **Test Files 7 passed (7)**
- **Tests 167 passed (167)**
- 0 failed, 0 skipped, 0 collection failures.

Final full isolated suite:

```cmd
cmd /c 'node_modules\.bin\vitest.cmd run --reporter=dot'
```

Result:

- **Test Files 2 failed | 83 passed | 2 skipped (87)**
- **Tests 5 failed | 1,539 passed | 8 skipped (1,552)**
- **Collection failures: 0**
- Duration: 88.18s.

Root collection failures observed in the handover (`offlineHydrationRace.test.ts` and `settingsScreens.test.ts`, `SyntaxError: Unexpected token 'typeof'`) were resolved by aligning `vitest.config.ts` aliases with `packages/mobile/vitest.config.ts` Nitro/raw-RN stubs. Both files passed in the final full run.

## 9. Deferred failures, skipped tests and evidence gaps

Deferred full-suite failures, unchanged by INT-1:

- `packages/server/src/__tests__/activity.test.ts` — 1 test, `expected 201 to be 422`. Deferred to **INT-4**; no activity logic was changed.
- `packages/server/src/__tests__/batch3BillingResilience.test.ts` — 4 tests, `Route.post() requires a callback function` at `packages/server/src/routes/billing.ts:91`. Deferred to **INT-2**; no payment or billing logic was changed.
- `packages/server/src/__tests__/webhook-worker.test.ts` — the handover failure (`renewalCalls.length >= 2`) did not reproduce. Single-file run passed **1 file / 77 tests**, and it is not among the final full-suite failures. It remains tracked for **INT-2** verification rather than being claimed as newly fixed.
- `packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts` — one earlier post-change run failed at `beforeAll` with `Can't reach database server at localhost:5432`; the final full run passed. No service was started by INT-1. This is recorded as an environment-sensitive live-infrastructure observation.

Skipped-test reconciliation:

- Final full suite: **8 skipped tests**.
- `packages/server/src/__tests__/shift-concurrency.test.ts`: 2 tests behind `describe.skipIf(!isLiveDbEnabled)`, requiring `RUN_LIVE_DB_TESTS`, `ENABLE_LIVE_DB_TESTS`, or `RUN_INTEGRATION_TESTS`.
- `packages/server/src/__tests__/integration/notification-live.integration.test.ts`: 6 tests behind `describe.skipIf(!isLiveTestEnabled)`, requiring `RUN_LIVE_NOTIFICATION_TESTS` or `ENABLE_LIVE_NOTIFICATION_TESTS`.
- An earlier intermediate full run reported **15 skipped** because seven tests in a live suite that failed during `beforeAll` were counted as skipped by the dot reporter. The final run's **8 skipped** count reflects only the explicit opt-in live tests.
- These tests were not unskipped under INT-1 because live PostgreSQL/Redis provisioning is outside the authorized scope.

Remaining evidence gaps:

- Physical Android/Google account switching is deferred to **INT-7**.
- Mounted React Navigation v7 screen tests are unavailable with current dependencies/config, as noted in Section 6.

INT-2/INT-3 interface notes:

- Use `SessionIdentitySnapshot.generation` as the authoritative session fence.
- Populate optional `sessionId`/`userId` when the provider exposes stable identifiers; do not use access or refresh token values as identity.
- Capture identity at request start, before any `await`, and recheck before applying tokens, invalidating sessions, or mutating query/cache state.
- Return controlled `SESSION_CHANGED` (HTTP 401 equivalent) for stale async work.
- Scope single-flight refresh by identity, not by token value.

## 10. Conclusion and approval required

All authorized INT-1 corrections are implemented. Typecheck, targeted regressions, and collection health are green. The full suite still has two deferred red files: `activity.test.ts` (INT-4) and `batch3BillingResilience.test.ts` (INT-2), with live infrastructure tests explicitly skipped.

**Approval required before advancing to INT-2.** INT-1 is stopped here; no INT-2 work was started.

## 11. Post-shutdown recovery verification

The laptop shut down after this report was first written and before an incremental progress file was created. Recovery was performed from the saved working tree and the two saved Markdown reports; no previous chat transcript was available in the workspace or local OpenCode session storage.

### 11.1 Preservation and classification

- No pre-existing modified or untracked file was reverted, overwritten, staged, committed, or otherwise mutated.
- No source correction was restarted. The five correction clusters in Sections 3–7 were confirmed present by direct source inspection.
- `docs/integration-reports/INT-1-Progress.md` was created as the missing incremental record. Git reports the reports directory as a single collapsed untracked entry, so the status counts remain **154 entries: 112 modified, 42 untracked, 0 staged**; `git diff HEAD --shortstat` remains **112 files changed, 8,969 insertions(+), 1,936 deletions(-)**.
- Completed before shutdown: all five correction clusters, the collection-health alignment, and this final report.
- Partially completed before shutdown: incremental progress reporting and an independent post-shutdown rerun.
- Outstanding at recovery start: completeness check, typecheck, targeted rerun, full-suite rerun, progress artifact, recovery addendum.
- Source completeness: no conflict markers and no `TODO`/`FIXME`/`XXX`/`HACK`/`not implemented` markers were found in `packages/**/*.{ts,tsx}`.

### 11.2 Re-run evidence

Typecheck:

```cmd
cmd /c 'npm run typecheck'
```

Result: `@rota/mobile`, `@rota/server`, and `@rota/shared` all passed `tsc --noEmit`.

Targeted regressions:

```cmd
cmd /c 'node_modules\.bin\vitest.cmd run packages/server/src/__tests__/auth.test.ts packages/mobile/src/__tests__/sessionSecurity.test.ts packages/mobile/src/__tests__/navigationInteraction.test.ts packages/mobile/src/__tests__/batch2NavigationSession.test.ts packages/mobile/src/__tests__/batch3SubscriptionPresentation.test.ts packages/mobile/src/__tests__/offlineHydrationRace.test.ts packages/mobile/src/__tests__/settingsScreens.test.ts --reporter=dot'
```

Result: **Test Files 7 passed (7)**, **Tests 167 passed (167)**, 0 failed, 0 skipped, 0 collection failures. Duration 26.51s. Security-warning stderr output from the auth tests is expected fixture noise, not failure.

Full isolated suite:

```cmd
cmd /c 'node_modules\.bin\vitest.cmd run --reporter=dot'
```

Result: **Test Files 2 failed | 83 passed | 2 skipped (87)**, **Tests 5 failed | 1,539 passed | 8 skipped (1,552)**, **0 collection failures**. Duration 106.08s. This reproduces the pre-shutdown baseline exactly and confirms that the two prior collection failures remain resolved.

Deferred failures are unchanged and remain outside INT-1 scope:

- `packages/server/src/__tests__/activity.test.ts` — 1 failure (`expected 422 to be 201`), assigned to INT-4.
- `packages/server/src/__tests__/batch3BillingResilience.test.ts` — 4 failures at `packages/server/src/routes/billing.ts:91`, assigned to INT-2.
- The 8 skips are the same pre-existing opt-in live PostgreSQL/Redis suites; no test was unskipped or suppressed by recovery work.

No migration, database write, service start/stop, payment, install, build, EAS/APK action, Git mutation, or `.env` read occurred during recovery. No INT-2 work was started. INT-1 remains complete and stopped pending approval.
