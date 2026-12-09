# INT-7 - Physical Device Testing Progress

**Status:** IN PROGRESS (resumed 2026-12-06 after BUG-039). INT-8/deploy blocked.  
**Constraints:** Flutterwave TEST mode, backend `:3000`, $0 infra. No code/config/DB changes during testing unless explicitly approved.

## Environment preflight (read-only)
- PostgreSQL: listening `:5432` (PID 5836) — OK. DBs reachable: `directory`, `shard0`, `shard1` (`SELECT 1`) — OK.
- Redis: listening `:6379`, `PING` = `PONG` — OK.
- Backend: listening `:3000` (PID 8064, `tsx watch src/server.ts`, started 2026-12-06 14:33:57) — OK. `.env` last updated 2026-12-06 01:06:46 (before backend start). `EMAIL_PROVIDER` not explicitly set in `.env` (factory defaults to `gmail_api`; Gmail vars present).
- Worker: running (`worker:dev`) — BullMQ attached to `push-receipts`/`notifications`; webhook/payment/billing sweepers initialized.
- Expo dev server: running.
- DB integrity quick check: migrations applied (dir 8, shard0 5, shard1 5), no failed/rolled-back migrations; plans=3 per shard; no orphan memberships/shifts; no missing user settings/user-team rows.
- Data snapshot (post manual Prisma Studio cleanup by Owner): directory 40 users / 40 settings / 40 user-team / 1 refresh token / 2 email-verification tokens / 0 password-reset tokens / 0 devices / 0 push tickets / 0 webhook events / 2 provider tx claims. shard0: plans only. shard1: 2 teams / 41 memberships / 4 shifts / 5 invites / 2 subscriptions / 1 ledger / 1 payment attempt / 0 notification logs.

## Test 1 — Email registration + verification (physical Android)
- **Result:** FAIL (blocked)
- **Device:** Physical Android (Owner-reported)
- **Symptom:** App displayed `Request timed out after 8000ms` on account registration.

### Investigation findings (read-only)
- **Request reached backend?** No evidence it reached backend/DB. No new user or email-verification token created within last 60 min. Counts unchanged after test: `User=40`, `EmailVerificationToken=2`, `PasswordResetToken=0`, `RefreshToken=1`. Latest users remain 2026-11-19 seed/test rows; latest email-verification tokens remain 2026-11-24 rows (unused).
- **New user account created in Directory DB?** **No.**
- **Email verification OTP generated?** **No** (no new `EmailVerificationToken` row).
- **Gmail API attempted/completed delivery?** **No** (registration did not reach/persist; no dispatch triggered).
- **Backend/worker logs:** Worker running normally now; worker log contains earlier `P1001 Can't reach database server at localhost:5432` during webhook stranded-event recovery (past transient; current DB connectivity verified OK). No registration/Gmail dispatch evidence observed.
- **Client timeout source:** `packages/mobile/src/services/apiClient.ts` sets `API_REQUEST_TIMEOUT_MS = 8000` and throws `Request timed out after ${timeoutMs}ms`.
- **Likely cause:** Network path mismatch / device cannot reach backend. Mobile env (`packages/mobile/.env`) points to `EXPO_PUBLIC_API_URL=http://10.187.241.199:3000`; PC Wi-Fi IP observed during prep was `192.168.100.19`. Backend is listening on port 3000, but phone request to wrong/unreachable IP would hang until 8s client timeout. This matches “no DB/backend side effects”.

### Evidence (sanitized)
- API timeout: `packages/mobile/src/services/apiClient.ts:8` (`8000ms`), `:17` (timeout error).
- Mobile API base: `packages/mobile/.env` `EXPO_PUBLIC_API_URL=http://10.187.241.199:3000` (value recorded for debug; no secrets).
- PC IP observed: `192.168.100.19` (Wi-Fi).
- DB counts after test: users 40, ev_tokens 2, new_users_60m 0, new_evt_60m 0.

## Network fix applied (2026-12-06, approved; config only)
- Laptop Wi-Fi IPv4 confirmed: `192.168.100.19`.
- Updated `packages/mobile/.env`: `EXPO_PUBLIC_API_URL=http://192.168.100.19:3000` (port 3000 retained). No app code/timeout/DB/Gmail changes.
- Backend reachability: listening on `:3000` (all interfaces) and HTTP-responsive on `http://192.168.100.19:3000` (reachable over LAN).
- Expo restarted with `--dev-client --clear` (Metro on `http://localhost:8081`, `.env` loaded). Fresh QR available in the running Expo terminal/session.

## Ready to retry
- **Ready to retry Test 1 on both physical devices.** Reload/open dev client from the fresh QR so the updated `EXPO_PUBLIC_API_URL` bundle is used. Then repeat Test 1 (email registration + verification). Report Pass/Fail per device.

## Test 1 retry (2026-12-06) — Registration succeeded, OTP email not received
- **Result:** PARTIAL FAIL (registration + OTP screen OK; email delivery not confirmed/received)

### Confirmed (read-only DB evidence)
- **New user created:** Yes. `User` count 40 -> 41. Latest user: `bce56e2e` (`mu***ho@gmail.com`) created `2026-12-06 14:39:29Z`, `emailVerified=no`.
- **OTP generated:** Yes. `EmailVerificationToken` count 2 -> 4.
  - `f9141064` (`mu***ho@gmail.com`) created `2026-12-06 14:39:29Z`, exp `14:49:29Z`, used at `14:41:02Z`, attempts 0 (initial registration OTP; later invalidated by resend).
  - `8fef58ce` (`mu***ho@gmail.com`) created `2026-12-06 14:41:02Z`, exp `14:51:02Z`, unused, attempts 0 (latest/resend OTP).

### Delivery flow findings
- **Queued/processed as job?** No. Auth verification emails are sent **inline** in `auth.service.ts` via `await this.emailDispatcher.sendVerificationEmail(...)` (not BullMQ). Worker logs show only webhook/payment/notification queues; no email queue/worker.
- **Gmail API request/response/error:** **Not observable from running backend process**. Backend stdout is not persisted to a file in this session; email service logs only on caught failure (`[AUTH_EMAIL_DISPATCH_FAILED]`) and does not log success/message IDs. No DB delivery log exists.
- **Running backend/provider:** Backend PID 8064 running since `2026-12-06 14:33:57` (after email code changes and after `.env` Gmail vars). `.env` contains Gmail vars (names confirmed, values not shown); `EMAIL_PROVIDER` not explicitly set (factory default = `gmail_api`). Current runtime check with same env resolves dispatcher as `GmailApiEmailDispatcher` (`isConfigured=true`). This indicates backend *should* be using Gmail API provider, but in-process confirmation of the running server instance is unavailable.

### Interpretation (evidence-based)
- Registration reached backend and completed DB writes.
- OTP creation completed for both initial send and a resend.
- Email send was attempted inline (by code path) but outcome is **unknown**: either Gmail accepted but message not received/visible yet, or send failed and was caught (would not block registration/OTP screen). No caught-error log is available.
- Previous controlled Gmail API send from this workspace passed (HTTP 200, message ID recorded), so credentials/provider worked in isolation.

### Fix applied (approved, 2026-12-06)
- **Root cause (confirmed):** `defaultEmailDispatcher` was built at module import time, but `server.ts` loads `.env` after importing app/routes/services. The running backend therefore used `UnconfiguredEmailDispatcher` (`EMAIL_NOT_CONFIGURED`) even though Gmail env resolved correctly when loaded.
- **Change:** Added lazy dispatcher initialization (`LazyEmailDispatcher`) in `packages/server/src/modules/auth/email.service.ts`; default dispatcher now resolves on first use (after env load). No provider/fallback/retry/OTP/DB/credential changes.
- **Providers preserved:** Gmail API remains default/active; Resend remains explicit optional (`EMAIL_PROVIDER=resend`).
- **Consumers checked (affected, now covered):** auth registration verification, resend verification, password reset, Google-account notice (`auth.service.ts`), team invitation dispatch (`teams.service.ts`). No other runtime consumers.
- **Tests:** typecheck PASS; `email.service.test.ts` PASS (21/21, incl. env-load-order regression); `env.test.ts` PASS (17/17); `auth.test.ts` + `team-management.test.ts` PASS (61/61).
- **Backend:** restarted on port 3000 with fixed code; listening with observable logs.

## Ready for retry
- **Ready now.** Tap **Resend OTP** on the physical device. Expected evidence: `[EMAIL_DISPATCH_OK]` log with provider/status/messageId/masked recipient (no OTP/secrets), and email arrives in inbox/spam.

## BUG-019 Remediation (approved, 2026-12-06)
- **Status:** **CLOSED — Fixed and physically verified.**
- **Symptom (physical Android):** Onboarding green welcome banner (`HeroBanner`) still failed to contain the full description text despite Batch 1 removing `maxWidth: 270`.
- **Root cause (confirmed):**
  1. `HeroBanner.tsx` rendered `<Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>` inside `styles.card`, which had `paddingVertical: 22`, `paddingHorizontal: 20`, and no `backgroundColor`. In `react-native-svg` (`Svg.tsx`), passing `width="100%" height="100%"` appends `{ width: '100%', height: '100%', flex: 0 }` over `StyleSheet.absoluteFill`; on Android Yoga, percentage dimensions on an absolute child resolve against the inner content box (shrunk by 44dp vertically and 40dp horizontally), leaving the lower part of the banner unpainted so the description text overflowed outside the green background.
  2. `title` and `body` inherited fixed `lineHeight` (`32` / `21`) and `textAlignVertical: 'center'` from `typography.ts`, risking vertical clipping under 150%/200% Android font scaling.
- **Changes:**
  - `packages/mobile/src/components/ui/HeroBanner.tsx`: separated zero-padding rounded outer `card` (with `backgroundColor: theme.gradient.hero[0]` fallback and `onLayout` numeric `Math.ceil` measurement driving `<Svg>`/`<Rect>` + `preserveAspectRatio="none"` and unique `useId` gradient ID) from in-flow padded `content` (`paddingVertical: 22`, `paddingHorizontal: 20`, `gap: 8`); cleared fixed `lineHeight` and `textAlignVertical` and added `flexShrink: 1` on `title` and `body`.
  - `packages/mobile/src/__tests__/layoutAccessibility.test.ts`: expanded BUG-019 regression checks for dynamic sizing, zero-padding card surface, solid fallback, font scaling safety, and palette preservation.
- **Other screens checked:** `OnboardingGateScreen.tsx` is the only screen importing `HeroBanner` (also re-exported by `components/ui/index.ts`). `OnboardingGateScreen` places `HeroBanner` inside a `flexGrow: 1` `ScrollView` with no restrictive height or clipping wrapper.
- **Verification:** `@rota/mobile` `tsc --noEmit` PASS (0 errors); mobile tests PASS (4 files, 91/91 tests: `layoutAccessibility`, `designSystemComponents`, `visualPolish`, `theme`).
- **Physical Android retest (2026-12-06):** **PASS** at **100%**, **150%**, and **200%** system font scaling — all heading and description text fits cleanly within the rounded green gradient background. BUG-019 closed.

## Test 2 — Password reset OTP flow (physical Android, 2026-12-06)
- **Result:** **PASS**
- **Device:** Physical Android (Owner-verified)
- **Verified behaviour:**
  - Password reset OTP email received and verified.
  - Password successfully updated.
  - Old password rejected on login.
  - Login with new password succeeded.
- **Tracker closure:** **BUG-026** marked **CLOSED — Fixed and physically verified**. No code changes required.

## Test 3 — Team creation & post-onboarding navigation (physical Android, 2026-12-06)
- **Result:** **PARTIAL FAIL** (team creation succeeded; post-creation navigation defect logged)
- **Device:** Physical Android (Owner-verified)
- **Observed behaviour:**
  - Team creation succeeded.
  - Instead of automatically transitioning to the Schedule screen, the app returned to the onboarding screen.
  - Pressing **Back** subsequently opened the Schedule screen.
- **Defect logged:** **`BUG-049`** (new sequential ID; no duplicate IDs).
- **Relation to existing bugs:** Related to **`BUG-025`** (`AppNavigator.tsx` / `AuthContext.tsx` React Navigation v7 <-> `AuthContext` state synchronization across navigator tier transitions), specifically the Onboarding -> Workspace stack swap triggered by `completeOnboardingTeam` (`CreateTeamScreen.tsx` -> `AuthContext.tsx` -> `AppNavigator.tsx`). Distinct from `BUG-012` (invite deep-link safe exit) and `BUG-026` (closed password reset / back-loop prevention).
- **Action:** Recorded as **OPEN** in the master bug tracker. No fix implemented yet; continuing INT-7 physical testing.

## Test 4 — Flutterwave Starter test payment & billing presentation (physical Android, 2026-12-06)
- **Result:** **PASS** (after approved `BUG-041` remediation and physical retest)
- **Device:** Physical Android (Owner-verified)
- **Observed behaviour:**
  - Flutterwave $20 Starter test payment succeeded and subscription status transitioned to `ACTIVE`.
  - Initially reproduced `BUG-041` (`"1 active member (no plan)"`); after approved remediation, physical Android retest confirmed Billing displays **`"1 of 5 seats in use"`** for the active Starter subscription.
- **Tracker update:** **`BUG-041`** marked **CLOSED — Fixed and physically verified** (no duplicate bug ID created).

### BUG-041 Remediation (approved, 2026-12-06)
- **Status:** **CLOSED — Fixed and physically verified.**
- **Root cause (confirmed):**
  1. `packages/mobile/src/screens/BillingScreen.tsx` omitted `planTier`, `activeSeats`, and `pendingInvites` when rendering `<SeatUsageIndicator>` and had a hardcoded `seatLimit={sub?.seatLimit ?? 5}` fallback. Because `SeatUsageIndicator.tsx` computed `isUnsubscribed = seatLimit === 0 || !planTier || planTier === 'NO_SUBSCRIPTION'`, omitting `planTier` forced every active subscription on Billing into the unsubscribed `(no plan)` branch.
  2. `packages/server/src/modules/billing/billing.service.ts` (`getSubscription`) already computed `activeMembersCount` and `pendingInvitesCount`, but omitted `activeSeats`, `pendingInvites`, and `availableSeats` from `SubscriptionDto`, preventing Billing from distinguishing active members from pending invitations.
  3. `packages/mobile/src/components/ui/SeatUsageIndicator.tsx` duplicated `{seatsUsed}` before `strings.ui.seatsNoPlan(seatsUsed)` when unsubscribed, and `packages/mobile/src/strings/en.ts` rendered `seatsInUse` as `" of ${total} in use"` (missing `"seats"`).
  4. The previous Batch 4/5 closure only checked plan catalogue pricing and static references to `sub?.seatLimit` / `sub?.seatsUsed`, missing the missing `planTier` prop and seat breakdown wiring.
- **Changes:**
  - Server: exposed authoritative `activeSeats`, `pendingInvites`, and `availableSeats` in `SubscriptionDto` (`packages/server/src/modules/billing/billing.schemas.ts`, `packages/server/src/modules/billing/billing.service.ts`) computed via `countUsedSeats`, `countPendingInviteSeats`, and `getSeatLimitForSubscription` (zero hardcoded limits; existing payment/subscription records untouched).
  - Mobile: extended `SubscriptionDto` (`packages/mobile/src/services/billingApi.ts`), added shared pure helper `resolveSeatUsagePresentation` (`packages/mobile/src/utils/seatUsage.ts`), wired authoritative `planTier`, `seatLimit`, `seatsUsed`, `activeSeats`, `pendingInvites`, and `availableSeats` in `packages/mobile/src/screens/BillingScreen.tsx` (removed `?? 5`), fixed `SeatUsageIndicator.tsx` unsubscribed logic/rendering and `available` legend, and updated `strings.ui.seatsInUse` (`packages/mobile/src/strings/en.ts`) to `" of ${total} seats in use"`.
  - Tests: expanded `packages/server/src/__tests__/billing-api.test.ts` (Starter/Team/Business/NO_SUBSCRIPTION authoritative seat breakdown) and `packages/mobile/src/__tests__/batch3SubscriptionPresentation.test.ts` (BUG-041 assertions).
- **Verification:**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS, `@rota/server` PASS, `@rota/mobile` PASS (0 errors).
  - Server tests: 3/3 files, 70/70 tests PASS (`billing-api.test.ts` 37/37, `billing-payment-verification.test.ts` 20/20, `teams-onboarding.test.ts` 13/13).
  - Mobile tests: 4/4 files, 87/87 tests PASS (`batch3SubscriptionPresentation.test.ts` 24/24, `batch4PendingCheckoutRecovery.test.ts` 14/14, `visualPolish.test.ts` 39/39, `designSystemComponents.test.ts` 10/10).
- **Physical Android retest (2026-12-06):** **PASS** — Billing displays `"1 of 5 seats in use"` for the active Starter subscription. `BUG-041` closed and Test 4 updated to **PASS**.

## BUG-036 Reopened & Remediated — Staff invitation blocker on ACTIVE Starter team (approved, 2026-12-06)
- **Status:** **Fixed, pending physical verification.**
- **Symptom (physical Android):** After Starter subscription became `ACTIVE` and Billing showed `"1 of 5 seats in use"`, Team screen displayed `"Subscription attention is required before inviting new members."`.
- **Read-only investigation findings:**
  - Live DB verified `ACTIVE` Starter subscription (`9635fbcb-e094-4452-b804-ad1e7fd7be99` on Shard 0, 1 OWNER member, 0 pending invites, period `2026-12-06` -> `2027-01-06`, payment `SUCCEEDED` 2000 cents).
  - Server `GET /v1/teams/:teamId/subscription` and `GET /v1/teams/:teamId` agreed completely (`ACTIVE`, `STARTER`, 1/5 seats, 4 available); server enforcement intact.
  - Client-side `useTeamWriteAccess()` (`BUG-036`) failed closed when `teamDetailsQuery.isStale` flipped `true` after 60s `staleTime` on mounted tabs without auto-refresh, and `TeamRosterScreen` (plus `ScheduleScreen`, `CreateEditShiftScreen`, and swap/member screens) displayed restriction messages when `isWorkspaceRestricted` was `true` or `effectiveAccessState` was `UNKNOWN`/stale.
- **Changes implemented:**
  - `packages/mobile/src/utils/roles.ts`: added `resolveTeamWriteAccessState` (`ALLOWED` | `VERIFYING` | `VERIFICATION_ERROR` | `NO_SUBSCRIPTION` | `RESTRICTED`), `shouldShowSubscriptionBanner`, loop-free `decideTeamAccessAutoRefresh` (focused + online only, 5s per-team cooldown, max once per `dataUpdatedAt` stale cycle, zero auto-retry loops on error), and shared per-team refresh tracker (no circular imports with `AuthContext`). Preserved `resolveTeamWriteAccess()` fail-closed contract.
  - `packages/mobile/src/hooks/useTeamWriteAccess.ts`: wired `useIsFocused()` + `useNetworkStatus()` + `decideTeamAccessAutoRefresh`, exposing `status`, `canWrite`, `isRestricted`, `isVerifying`, `isVerificationError`, `isConfirmedRestricted`, `effectiveAccessState`, and `retryVerification`.
  - Audited and updated all 9 gated screens: `TeamRosterScreen.tsx`, `ScheduleScreen.tsx`, `CreateEditShiftScreen.tsx`, `InviteStaffScreen.tsx`, `MemberDetailScreen.tsx`, `SwapsScreen.tsx`, `RequestSwapScreen.tsx`, `SwapDetailScreen.tsx`, and verified `ShiftDetailScreen.tsx`. All mutation controls remain strictly fail-closed (`isRestricted`), while restriction banners appear only on confirmed restrictions and network failures show a retryable verification-error notice (`strings.banners.verificationError*` in `packages/mobile/src/strings/en.ts`).
  - Billing/Auth entitlement sync: updated `BillingScreen.tsx` (`handleRefresh`, `cancelMutation`, `cancelDowngradeMutation`, `verifyMutation`), `PlanPickerScreen.tsx` (`SCHEDULED` and `APPLIED` plan changes), and `AuthContext.tsx` (reset tracker on wipe/onboarding). Zero server/DB/payment mutations.
- **Verification:**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS, `@rota/server` PASS, `@rota/mobile` PASS (0 errors).
  - Mobile regression tests: 7/7 files, 117/117 tests PASS (`subscriptionAccessGate.test.ts` 18/18, `batch3SubscriptionPresentation.test.ts` 24/24, `batch4PendingCheckoutRecovery.test.ts` 14/14, `phase3GoogleAndScheduling.test.ts` 16/16, `designSystemComponents.test.ts` 10/10, `teamManagement.test.ts` 17/17, `shiftSwaps.test.ts` 18/18).
- **Ready for physical retest:** Reload Android app and navigate to **Team** (and test waiting >60s / switching tabs / opening Invite Staff). Expected: no false `"Subscription attention is required..."` banner on the `ACTIVE` Starter team, Invite Member enabled, and seat bar showing `1 of 5`. `BUG-036` remains pending physical verification until confirmed on Android.

### BUG-036 Refinement — Eliminate button flicker during routine background refresh (approved, 2026-12-06)
- **Status:** **Fixed, pending physical verification.**
- **Physical test feedback:** False subscription warning disappeared, but the **Invite member** button periodically disabled and re-enabled during automatic background entitlement refresh.
- **Root cause:** `resolveTeamWriteAccessState()` flipped `canWrite` to `false` during routine `isStale`/`isFetching` background refreshes even when the last confirmed server response was `ACTIVE` (or `GRACE`) only ~60 seconds earlier.
- **Refinement implemented:**
  - `packages/mobile/src/utils/roles.ts`: added `TEAM_ACCESS_MAX_FRESHNESS_MS` (5 minutes) and `isBackgroundRefreshing` flag in `resolveTeamWriteAccessState()`. During routine background refresh (`isStale`/`isFetching`) of a team-matched confirmed `ACTIVE`/`GRACE` entitlement **within** the 5-minute freshness window and without error, `canWrite` remains `true` (`isRestricted: false`, `isBackgroundRefreshing: true`) so buttons and forms never flicker. Still fails closed immediately when entitlement is unknown/loading, on `isError`, on team mismatch, when the 5-minute freshness window expires (with or without `isStale`), or whenever server state is `RESTRICTED`/`NO_SUBSCRIPTION`.
  - `packages/mobile/src/hooks/useTeamWriteAccess.ts`: passed `dataUpdatedAt` and `nowMs` into `resolveTeamWriteAccessState()` and added a deterministic expiry timer that re-evaluates once at `dataUpdatedAt + TEAM_ACCESS_MAX_FRESHNESS_MS` if no refresh renews `dataUpdatedAt` in time. Preserved automatic refresh on focus and 60s staleness, 5s per-team cooldown, and error-loop prevention.
  - All 9 gated screens verified to rely exclusively on `useTeamWriteAccess()` with zero direct `teamDetailsQuery.isFetching`/`isStale` button disables. Server-side authorization (`enforceActiveSubscription`) unchanged.
- **Verification:**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS, `@rota/server` PASS, `@rota/mobile` PASS (0 errors).
  - Mobile regression tests: 7/7 files, 118/118 tests PASS (`subscriptionAccessGate.test.ts` 19/19 covering routine background refresh, freshness expiry, expired subscriptions, network failures, entitlement transitions, and all 9 screens).
- **Ready for physical retest:** Reload Android app, open **Team** (and test waiting >60s / switching tabs / editing a shift form / opening Invite Staff). Expected: no false warning AND Invite Member / action buttons stay continuously enabled without flickering during background refreshes. `BUG-036` remains pending physical verification until confirmed on Android.

## Test 5 — Staff invitation delivery, deep-link launch & manual invitation entry (physical Android, 2026-12-06)
- **Initial Physical Result:**
  - Staff invitation creation: **PASS**
  - Invitation email delivery: **PASS**
  - Phone 2 app stability: **PASS**
  - Tapping Accept Invitation: **FAIL / INTERMITTENT** (Invitation Preview opened once while warm; subsequent attempts returned to the Expo launcher; selecting the Metro server afterward opened `Welcome` instead of Invitation Preview; Welcome `"Have a team invite?"` did not support pasting the full invitation link from email).
- **Retained Invitation Status (verified read-only on Shard 0 — untouched for retest):**
  - Invite ID prefix `d824891c...`, `EMAIL` (`a***@gmail.com`), role `STAFF`, status **`PENDING`**, `acceptedAt: null`, expires **`2026-12-13T19:00:45.881Z`** (`isExpired: false`). Team `Rota QA Team` remains `ACTIVE` Starter (`5` seats: `1` active, `1` pending, `3` available).

### BUG-040 Regression & BUG-050 Remediation (approved, 2026-12-06)
- **Status:** **Both `BUG-040` (regression) and `BUG-050` Fixed, pending physical verification.**
- **Root causes confirmed:**
  1. **`BUG-040` regression (cold-start navigation readiness race & duplicate deep-link processing):** `<NavigationContainer>` in `AppNavigator.tsx` had no `onReady` prop, so cold-start URLs queued during `isSessionRestoring` drained before `navigationRef.isReady()` flipped `true` and were silently dropped on `Welcome`; `getInitialURL()` also ran twice when `isSessionRestoring` changed without deduplication; and `resolveOnboardingInitialRoute` prioritized `pendingInviteToken` ahead of `email_verification` for newly registered unverified invitees. *(Separately, `expo-dev-launcher` in debug builds intentionally intercepts cold-start non-launcher `rota://` intents and opens the dev launcher; true zero-launcher cold-start behavior requires a standalone `preview`/`release` build.)*
  2. **`BUG-050` (manual invitation link pasting & false expired errors):** `InviteLandingScreen.tsx` and `OnboardingGateScreen.tsx` passed raw text directly to `validateInviteToken()` without extracting tokens from full URLs (`http(s)://.../i#<token>`, `rota://invite/<token>`). Sending an encoded full URL to `GET /v1/invites/:token/preview` returned `400 VALIDATION_ERROR`, which triggered the terminal `"Invite link expired"` screen instead of an inline validation error.
- **Changes implemented (mobile JS/TS only — no APK rebuild, no `node_modules` edits, no DB/payment mutations):**
  - `packages/mobile/src/navigation/deepLinks.ts`: added `createDeepLinkDeliveryGuard()` (single initial-URL read, readiness gating on `!isSessionRestoring && isNavigationReady`, 1500ms rapid-duplicate suppression) and `extractInviteToken()` (parses full `http(s)://.../i#<token>`, `http(s)://.../i/<token>`, `rota://invite/<token>`, `exp://.../--/i#<token>`, schemeless host invite links, and raw `<teamId>.<secret>` tokens; rejects malformed/non-invite links cleanly client-side).
  - `packages/mobile/src/utils/validation.ts`: hardened `validateInviteToken()` to reject unparsed URLs and malformed non-composite strings.
  - `packages/mobile/src/navigation/AppNavigator.tsx`: wired `<NavigationContainer onReady={() => setIsNavigationReady(true)}>`, replaced dual-run `getInitialURL()` with mount-only `createDeepLinkDeliveryGuard` + readiness flush effect, added `isNavigationReady` to route-sync effect, and prioritized `email_verification` in `resolveOnboardingInitialRoute`.
  - `packages/mobile/src/screens/InviteLandingScreen.tsx`: wired `extractInviteToken()` across preview, auth continuation, acceptance, and account switching; deduplicated manual preview loads via `lastAutoTokenRef`; mapped client validation failures and `400 VALIDATION_ERROR` to inline `tokenError` instead of `"Invite link expired"`; enforced preview before explicit acceptance; cleared `routeTokens.inviteToken` cleanly on return/reset.
  - `packages/mobile/src/screens/OnboardingGateScreen.tsx`: wired `extractInviteToken()` on manual entry and preview actions, routing valid pasted links/tokens to `invite_landing` so users always preview team/role/expiry and explicitly accept.
  - `packages/mobile/src/strings/en.ts`: updated Welcome/InviteLanding and Onboarding manual entry labels/hints to guide pasting full invitation links or tokens (zero em dashes, zero emojis).
  - `packages/mobile/src/__tests__/navigationDeepLinksRoles.test.ts`: added regression tests for `BUG-040` cold-start readiness/dedup guard and `BUG-050` link/token extraction, validation hygiene, and preview-before-accept flow.
- **Verification:**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS, `@rota/server` PASS, `@rota/mobile` PASS (0 errors).
  - Mobile regression tests: 9/9 files, **209/209 tests PASS** (`navigationDeepLinksRoles.test.ts` 20/20, `batch2NavigationSession.test.ts` 22/22, `validation.test.ts` 57/57, `welcomeScreen.test.ts` 29/29, `layoutAccessibility.test.ts` 22/22, `designSystemComponents.test.ts` 10/10, `navigationInteraction.test.ts` 16/16, `sessionSecurity.test.ts` 14/14, `subscriptionAccessGate.test.ts` 19/19).
- **Ready for physical retest on Phone 2 (using existing pending invitation `d824891c...`):**
  1. Reload Phone 2 from Metro (no APK rebuild needed).
  2. Test **manual link paste**: copy the full invitation link from the email → tap **Welcome → "Have a team invite? Join a team"** → paste the full link → tap **Check invitation** → verify Invitation Preview loads (`Rota QA Team`, `Staff`, expiry `13 Dec 2026`).
  3. Test **cold-start / Metro handoff**: if tapping **Accept Invitation** opens the Expo launcher, select the Metro server and verify Rota now transitions directly to **Invitation Preview** rather than staying stuck on **Welcome**.
  4. Complete **Create account to accept** → **6-digit email OTP verification** → return to **Invitation Preview** → explicitly tap **Accept invitation** and confirm team membership & seat count (`2 of 5 seats in use` on Phone 1).
  5. Test **invalid pasted URL** (e.g. `https://google.com`) and confirm an accurate inline validation message appears instead of `"Invite link expired"`.
  - Both `BUG-040` (regression) and `BUG-050` remain **Fixed, pending physical verification** until confirmed on Android.

### BUG-040 Physical Retest Follow-Up & Deep Root-Cause Remediation (2026-12-06)
- **Physical retest result (before this fix):**
  - Phone 1 (Owner): signed in successfully.
  - Phone 2 (Welcome screen): loaded successfully.
  - Manual invitation link entry through Welcome (`BUG-050`): **PASS** (invitation acceptance screen displayed correctly using the same invitation link).
  - External invitation link (`BUG-040`): **FAIL** (opening the link still returned Rota to the Expo development build screen).
- **Confirmed root cause (native + JS trace; `adb` unavailable on host, runtime verified via Kotlin source + live port `3000`/`8081` inspection):**
  1. **No crash occurred:** `DevLauncherUncaughtExceptionHandler` opens `DevLauncherErrorActivity`, never `DevLauncherActivity`. The redirect to the Expo development build screen is explicit native launcher routing in `expo-dev-launcher ~58.0.21`.
  2. **Primary native cause (`DevLauncherController.kt`):** The installed APK is an EAS `development` build (`eas.json: development.developmentClient = true`) with `MainActivity` (`launchMode="singleTask"`, schemes `["rota", "com.rota.app", "exp+rota"]`). Whenever `MainActivity` is created in `Mode.LAUNCHER` (cold start or Android reclaiming Rota's background debug process while switching Gmail -> Chrome -> Rota), `DevLauncherController.handleIntent()` inspects `rota://invite/<token>` via `ExpoLauncherUrl(uri)`. Because plain `rota://invite/<token>` has no `__expo_*` query parameters (`isLauncherCommand == false`), `handleIntent()` immediately calls `handleExternalIntent()` and returns `false` (skipping `tryToLaunchLastBundle`, which only runs for `ACTION_MAIN`), causing `redirectFromStartActivity()` to unconditionally call `navigateToLauncher()` (`DevLauncherActivity`).
  3. **Secondary native/JS bridge gap (`AppNavigator.tsx` + `expo-linking ~58.0.17`):** `AppNavigator.tsx` only called legacy `RNLinking`-delegating `ExpoLinking.getInitialURL()` / `addEventListener('url')`, never reading Expo's native `LinkingReactActivityLifecycleListener`-backed `ExpoLinking.getLinkingURL()` / `useLinkingURL()` or clearing initial URLs with `ExpoLinking.clearInitialURL()`.
  4. **Parser gap (`deepLinks.ts`):** `parseDeepLinkInternal` rejected any query string on invite URLs, including Expo's reserved `__expo_*` launcher command parameters.
  5. **Why `BUG-050` manual entry passed with the exact same link:** Manual paste executes inside the running JS bundle (`Mode.APP`) via `extractInviteToken()` -> `GET /v1/invites/:token/preview`, never invoking Android `Intent` resolution or `DevLauncherController.handleIntent()`.
- **Targeted fix implemented (zero APK rebuild, zero `node_modules` edits, backend remains on port `3000`, `BUG-050` preserved):**
  - `packages/server/src/routes/links.ts`: Added `buildRedirectScript()` and enabled dev-only (`NODE_ENV === 'development'`) `__expo_url` handoff on `GET /i/redirect.js` (`rota://invite/<token>?__expo_url=http%3A%2F%2F<hostname>%3A8081`, overridable via `EXPO_DEV_METRO_URL`; **strictly disabled in `production`**). In the existing installed Expo SDK 58 dev build, `DevLauncherController.handleIntent()` recognizes `__expo_url`, loads Metro directly without opening `DevLauncherActivity`, strips `__expo_url` via `ExpoLauncherUrl.strippedUrl`, and launches `MainActivity` with clean `rota://invite/<token>`. Confirmed live backend on `:3000` hot-reloaded `GET /i/redirect.js` (`HTTP 200`, `DEV_METRO_PORT = 8081`).
  - `packages/mobile/src/navigation/AppNavigator.tsx`: Integrated Expo SDK 58's `ExpoLinking.useLinkingURL()`, `ExpoLinking.getLinkingURL()`, and `ExpoLinking.clearInitialURL()` alongside `RNLinking` through `createDeepLinkDeliveryGuard()` (preserving `onReady` readiness gating, single initial-URL handling, and 1500ms duplicate event suppression).
  - `packages/mobile/src/navigation/deepLinks.ts`: Added `hasNonExpoSearchParams()` so reserved `__expo_*` launcher parameters are tolerated on invite URLs while all other unexpected query parameters remain strictly rejected.
  - Tests updated: `packages/server/src/__tests__/invite-links-dom.test.ts` (dev `__expo_url` handoff vs. production omission) and `packages/mobile/src/__tests__/navigationDeepLinksRoles.test.ts` (`useLinkingURL`/`getLinkingURL`/`clearInitialURL` wiring and `__expo_*` param handling).
- **Verification results:**
  - Live port `3000`: `GET http://localhost:3000/i/redirect.js` -> `200 OK`, `DEV_METRO_PORT = 8081` active; Metro listening on `:8081`.
  - Server tests: `invite-links-dom.test.ts` **14/14 PASS**.
  - Mobile tests: 9/9 files, **210/210 PASS** (`navigationDeepLinksRoles.test.ts` 21/21, `batch2NavigationSession.test.ts` 22/22, `validation.test.ts` 57/57, `welcomeScreen.test.ts` 29/29, `layoutAccessibility.test.ts` 22/22, `designSystemComponents.test.ts` 10/10, `navigationInteraction.test.ts` 16/16, `sessionSecurity.test.ts` 14/14, `subscriptionAccessGate.test.ts` 19/19).
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS (`0`), `@rota/server` PASS (`0`), `@rota/mobile` PASS (`0`).
- **New APK / Development Build Required?** **No** for INT-7 physical retesting (existing Expo SDK 58 development build already compiles `ExpoLauncherUrl.__expo_url` and `ExpoLinkingModule` natively). A standalone EAS `preview` / `production` APK (without `expo-dev-launcher`) is only needed later when validating production builds without Metro.
- **Status:** **`BUG-040` remains OPEN** (INT-7 blocked until cold-start, warm-start, repeated deep-link, and manual invitation tests pass physically).

### BUG-040 Native Crash Resolution, Canonical Redirect Restoration & Pre-Build APK Size Audit (2026-12-06)
- **Native crash evidence (Metro):** `java.lang.IllegalArgumentException: App react context shouldn't be created before.` at `DevLauncherAppLoader.kt:49` -> `DevLauncherLifecycle.kt:16` -> `DevLauncherController.kt:566` -> `DevLauncherPackageDelegate.kt:80` -> `ReactActivityDelegateWrapper.kt:122-123` -> `MainActivity.kt:23` (`res:invite | rej:NONE` confirmed JS parsing succeeded).
- **Confirmed crash mechanism:** Sending `?__expo_url=` on warm start / repeated deep-link delivery caused `DevLauncherController.handleIntent()` to invoke `loadApp()`, whose `clearHost()` called asynchronous `ReactHostImpl.destroy()` without awaiting its `TaskInterface<Void>`. When the new `MainActivity` created its delegate ~5-20ms later, `appHost.currentReactContext` was still non-null, tripping `DevLauncherAppLoader.kt:49` (and leaking the listener in `DevLauncherLifecycle`).
- **Completed Step 1 & Preview Configuration (verified before pausing build):**
  - Reverted automatic `__expo_url` injection in `packages/server/src/routes/links.ts` and restored pure canonical `rota://invite/<token>` across all environments (verified live on `:3000`: `STATUS=200`, `HAS_EXPO_URL=False`, `HAS_ROTA_INVITE=True`).
  - Preserved `AppNavigator.tsx` (`useLinkingURL`/`getLinkingURL`/`clearInitialURL`/`onReady` queue), `deepLinks.ts`, and `BUG-050`.
  - Added preview-only Android Network Security Config plugin (`packages/mobile/plugins/withPreviewNetworkSecurityConfig.js`, registered in `packages/mobile/app.json`) + `eas.json` `preview` APK profile: globally denies cleartext (`base-config cleartextTrafficPermitted="false"`) and scopes HTTP strictly to `192.168.100.19` ONLY when `EAS_BUILD_PROFILE === 'preview'` (confirmed complete no-op in `production` via `npx expo config --type introspect`).
  - **Verification:** `invite-links-dom.test.ts` **14/14 PASS**; 9 mobile suites **211/211 PASS**; 3x `tsc --noEmit` (`shared`, `server`, `mobile`) **0 errors**.
  - **EAS build paused:** Build `80eae6ad-32f4-4756-bd22-ba17a0d61773` (queued just seconds before the pause instruction arrived) was immediately **CANCELED** while in `NEW` status to preserve free EAS build allowance.
- **APK Size Audit Baseline:** Previous development APK (`019fbc44`) = **`220.23 MB`**. Detailed optimization findings approved (Optimizations B, C, D, E + `BUG-049` fix).

### Comprehensive Android Optimisation, BUG-049 Fix & Standalone Preview APK Build (approved, 2026-12-06)
- **EAS Build ID:** `644d2625-ca4a-4eed-8833-550cd57ff86b` (`preview` profile, `INTERNAL`, `apk`, `com.rota.app`, free tier — `0` paid builds)
- **Build Status:** **`FINISHED`** (`12m 44s` / `764,133 ms`, zero errors)
- **Build Dashboard URL:** `https://expo.dev/accounts/smiles01/projects/rota/builds/644d2625-ca4a-4eed-8833-550cd57ff86b`
- **Direct APK Download URL:** `https://expo.dev/artifacts/eas/NDpip_wycHoN613f4p4hrFP6II0GrAptURI9jQKFcSg.apk`
- **Measured APK Size vs Baseline:**
  - **Download size:** **`21.10 MB`** (`22,125,726 bytes`) vs previous development APK **`220.23 MB`** -> **`-199.13 MB` (`-90.42%`)**, beating the `≤ 55 MB` target by `33.90 MB`.
  - **Compiled APK Archive Verification:** `ABIs = arm64-v8a,armeabi-v7a` (`lib/arm64-v8a` `6.70 MB` comp / `20.88 MB` raw; `lib/armeabi-v7a` `5.86 MB` comp / `14.60 MB` raw; `0` `x86`/`x86_64`); `dex` `2.93 MB` comp / `6.70 MB` raw (R8 minified); `assets/index.android.bundle` `2.84 MB` (release Hermes `.hbc`); `res` `1.48 MB` comp / `2.56 MB` raw (`7` `.ttf` fonts = `771.3 KB` comp / `1,619.4 KB` raw); `resources.arsc` `0.97 MB`; `DEV_LAUNCHER_HITS = 0`; `AndroidManifest.xml` `networkSecurityConfig = True`; host-scoped `192.168.100.19` config verified in compiled `res/8G.xml`; total uncompressed APK payload `48.93 MB`.
- **Optimisations Implemented:**
  - **Native Android (`packages/mobile/plugins/withAndroidReleaseOptimizations.js`, `app.json`):** `reactNativeArchitectures=arm64-v8a,armeabi-v7a` (excludes `x86`/`x86_64`), `android.enableMinifyInReleaseBuilds=true` (R8), `android.enableShrinkResourcesInReleaseBuilds=true`, `android.enablePngCrunchInReleaseBuilds=true`, `expo.useLegacyPackaging=true`, plus explicit R8/ProGuard keep rules for `react-native-nitro-modules`, `react-native-nitro-google-signin`, `com.facebook.jni.**`, and Android Credential Manager (`androidx.credentials.**`, `com.google.android.libraries.identity.googleid.**`).
  - **Unused Dependencies Removed (`packages/mobile/package.json`, `vitest.config.ts`, `package-lock.json`):** `expo-blur`, `expo-linear-gradient`, `expo-auth-session` (`0` references; `react-dom` & `react-native-web` retained for Vitest only, 0 bytes in Android APK).
  - **Fonts (`packages/mobile/src/theme/fonts.ts`):** Replaced barrel imports (`32` `.ttf` files ≈ `7,384 KB`) with direct per-weight subpath imports (`7` active `.ttf` weights = `1,619 KB`, **`-78.1%`**, `-5,765 KB`).
  - **Images (`packages/mobile/src/assets/images/welcome-hero.jpg`):** Resized from `1024×1966` (`224.5 KB`) to `750×1440` q80 (`106.6 KB`, **`-52.5%`**, `-117.9 KB`).
  - **JS Bundle (`packages/mobile/plugins/babel-plugin-lucide-subpaths.js`, `packages/mobile/babel.config.js`):** Rewrites `lucide-react-native` barrel imports to per-icon subpaths using Lucide's authoritative ESM export map, reducing bundled modules from `3,452` -> `1,446` (**`-58.1%`**) and Hermes `.hbc` size from `5,907.5 KB` -> `3,580.0 KB` (**`-39.4%`**, `-2,327.5 KB`). Total exported JS+Assets payload dropped from `13,524.8 KB` -> `5,313.8 KB` (**`-60.7%`**).
  - **Release Log Hygiene & Dead Code Removal:** Guarded non-error `console.warn` calls behind `__DEV__` in `notificationService.ts` and `offlineShiftStorage.ts` (stripped payload/storage-key details); removed dead `ScheduledFeatureShell` / `PlaceholderTabScreen` components from `AppNavigator.tsx`.
  - **`BUG-049` Resolved (pending physical verification):** Added `AuthNavigatorTier` + `resolveAuthNavigatorTier()` (`navigationState.ts`), keyed `<NavigationContainer key={authTier}>` with `isNavigationReady = readyTier === authTier` (`AppNavigator.tsx`), and fixed `completeOnboardingTeam()` sync (`AuthContext.tsx`).
- **Pre-Build Validation Results:**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS (`0`), `@rota/server` PASS (`0`), `@rota/mobile` PASS (`0`).
  - Server regression tests: `invite-links-dom.test.ts` **14/14 PASS**; live `:3000` verified (`STATUS=200`, `HAS_EXPO_URL=False`, `HAS_ROTA_INVITE=True`).
  - Mobile regression tests: **29/29 files, 632/632 tests PASS** (zero failures, zero skips).
  - Security & config introspection: `preview` sets host-scoped `@xml/network_security_config` (`192.168.100.19`, zero `usesCleartextTraffic`); `production` leaves both `null`; `MOBILE_SECRET_HITS=0`.
  - DB integrity (read-only): `users=41`, `Rota QA Team` (`ACTIVE` Starter, `1` active member, `1` succeeded payment), pending invite `d824891c...` (`STAFF`, `PENDING`, expires `2026-12-13T19:00:45.881Z`) untouched.
- **Status:** **`BUG-040` remains OPEN** and **INT-7 remains BLOCKED** until physical Android verification passes on the standalone preview APK (cold-start, warm-start, repeated deep-link, manual invitation entry, and post-team-creation `BUG-049`).

### Standalone Preview APK `644d2625` Physical Test Findings & Approved Remediation (2026-12-07)
- **Physical test results on APK `644d2625-ca4a-4eed-8833-550cd57ff86b` (`21.10 MB`):**
  - Install & launch: **PASS** (zero native crash, zero Expo launcher).
  - Chrome reachability to `http://192.168.100.19:3000/healthz`: **PASS**.
  - Cold-start external invitation (`BUG-040`): **FAIL** — opened `Welcome` instead of `Invitation Preview`.
  - Warm-start external invitation (`BUG-040`) & manual invitation entry (`BUG-050`): **FAIL** — hung indefinitely on `"Checking your invite"`.
- **Root causes verified & remediated (after confirming concurrent performance optimisation agent completed cleanly; all valid performance optimisations preserved):**
  1. **Explicit preview-only LAN HTTP & strict production HTTPS (`packages/mobile/eas.json`, `packages/mobile/src/services/apiConfig.ts`, `packages/mobile/plugins/withPreviewNetworkSecurityConfig.js`):**
     - Added explicit preview-only env vars in `eas.json` `preview.env` ONLY (`EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP=true`, `EXPO_PUBLIC_PREVIEW_LAN_HOST=192.168.100.19`, `EXPO_PUBLIC_PREVIEW_LAN_PORT=3000`), leaving `production` with zero preview/cleartext variables.
     - Hardened `apiConfig.ts` with `ApiConfigurationError`, RFC-1918/localhost validation (`isPrivateLanOrLocalHost`), strict explicit port validation (`isValidExplicitPort`), URL credential/query/hash rejection, exact host+port matching for preview LAN HTTP, and mandatory HTTPS in production builds.
     - Updated `withPreviewNetworkSecurityConfig.js` to fail closed if `EXPO_PUBLIC_PREVIEW_LAN_HOST` or `EXPO_PUBLIC_API_URL` disagrees with `ROTA_PREVIEW_CLEARTEXT_HOST`.
  2. **Structured `CONFIG_ERROR` & timeout handling across all API services (`apiClient.ts`, `authApi.ts`, `scheduleApi.ts`):**
     - Moved `getApiBaseUrl()` inside `try / catch` in `apiRequest()`, `refreshSessionSingleFlight()`, `requestPasswordReset()`, and all 6 `scheduleApi.ts` endpoints; added `AbortController` timeouts to `requestPasswordReset()` and `scheduleApi.ts`; returns structured `CONFIG_ERROR` (`isUnavailable: true`) with privacy-safe `[API_CONFIG_ERROR]` diagnostics instead of throwing unhandled rejections.
  3. **Guaranteed loading-state cleanup, actionable retry & full screen audit (`InviteLandingScreen.tsx`, `ErrorBanner.tsx`, + 10 audited screens):**
     - Wrapped `loadPreview()` (preserving `Promise.all([setPendingInviteContext(canonicalToken), previewInvite(canonicalToken)])` parallelisation) and `handleAcceptInvite()` in `try / catch / finally` with mount/request-sequence guards and an actionable `Retry` button on `ErrorBanner`.
     - Audited all screens in `packages/mobile/src/screens/` and added `try / catch / finally` loading cleanup across 10 additional screens: `SignInScreen.tsx`, `RegisterScreen.tsx`, `ForgotPasswordScreen.tsx`, `ResetPasswordScreen.tsx`, `EmailVerificationPendingScreen.tsx`, `CompleteProfileScreen.tsx`, `CreateTeamScreen.tsx`, `CreateEditShiftScreen.tsx`, `ShiftDetailScreen.tsx`, and `SettingsScreen.tsx`.
  4. **Deterministic cold-start invitation routing, token preservation & duplicate prevention (`AppNavigator.tsx`, `AuthContext.tsx`, `deepLinks.ts`):**
     - Probed native initial URL (`resolveNativeInitialUrl`: `getLinkingURL` -> `getInitialURL` -> `RNLinking.getInitialURL`, bounded 600ms timeout) in parallel with session restore and applied cold-start routing *before* mounting `<NavigationContainer>` so `initialRouteName` opens directly on `invite_landing` with `routeTokens.inviteToken` intact.
     - Preserved `routeTokens` (`...prev`) in `AuthContext.syncNavigatorState` so `onStateChange` never wipes `inviteToken`.
     - Deferred `ExpoLinking.clearInitialURL?.()` until navigation delivery is confirmed on `onReady`/`onStateChange`; added `markInitialHandled()` and `requeue()` to `createDeepLinkDeliveryGuard` plus privacy-safe `logSafeDeepLinkEvent()` (`[ROTA_LINK]`, zero raw tokens/secrets).
  5. **Targeted R8 keep rules (`packages/mobile/plugins/withAndroidReleaseOptimizations.js`):**
     - Added narrow R8 keep rules for `expo.modules.ExpoModulesPackageList`, `expo.modules.linking.**`, and `ReactActivityLifecycleListener` implementations while preserving all release size optimisations (`arm64-v8a,armeabi-v7a`, R8 minify, resource shrink, PNG crunch, `expo.useLegacyPackaging=true`, `<= 55 MB` target).
- **Automated Verification Results (2026-12-07):**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS (`0`), `@rota/server` PASS (`0`), `@rota/mobile` PASS (`0`).
  - Mobile regression suite: **31/31 files, 652/652 tests PASS** (including new `standaloneApiAndInviteRouting.test.ts` 15/15, `navigationDeepLinksRoles.test.ts` 24/24, `performanceOptimisations.test.ts` 5/5, `batch2NavigationSession.test.ts` 22/22, `authScreens.test.ts` 19/19).
  - Pure server regression suites (non-DB-mutating): **14/14 files, 256/256 tests PASS** (including `invite-links-dom.test.ts` 14/14, `performance-optimisations.test.ts` 7/7, `https.test.ts` 6/6, `rbac.test.ts` 14/14).
  - Security & live checks: `MOBILE_SECRET_HITS=0`; `preview` resolves `192.168.100.19`, `production` resolves `null`; live backend `:3000` healthy (`GET /healthz` 200, `GET /i/redirect.js` 200 canonical `rota://invite/` without `__expo_url`); DB verified untouched (`users=41`, Phone 1 active Owner session intact, `Rota QA Team` `ACTIVE` Starter, pending invite `d824891c...` `PENDING` / `acceptedAt: null`).
- **Status:** **`BUG-040` and `BUG-050` remain OPEN** pending approval to build the next standalone preview APK and verify physically on Android. No EAS build triggered.

### Consolidated Standalone Preview APK Build & Pre-Build Latency Recheck (approved, 2026-12-08)
- **EAS Build ID:** `fb8eac66-95c5-4c36-b948-6119913f97ca` (`preview` profile, `INTERNAL`, `apk`, `com.rota.app`, free tier — single build, zero retries)
- **Build Status:** **`FINISHED`** (`8m 53s` / `533,764 ms` build duration, zero errors)
- **Build Dashboard URL:** `https://expo.dev/accounts/smiles01/projects/rota/builds/fb8eac66-95c5-4c36-b948-6119913f97ca`
- **Direct APK Download URL:** `https://expo.dev/artifacts/eas/USFYJAO1FGtvM1XaHMP0Pt1nfhvGkVMIGz56UKtnLlU.apk`
- **Pre-Build Latency Recheck (2026-12-08, live LAN `192.168.100.19:3000`, read-only, zero Metro watcher interference):**
  - `GET /healthz` (Loopback): P50 `1.74 ms`, P95 `4.22 ms` (vs baseline P95 `52.41 ms`, `-91.9%`)
  - `GET /healthz` (LAN): P50 `1.83 ms`, P95 `8.26 ms`
  - `GET /readyz` (LAN): P50 `2.74 ms`, P95 `4.66 ms` (`-81.4%` P50, `-71.8%` P95 vs baseline); Loopback warm: P50 `4.00 ms`, P95 `5.59 ms`
  - `GET /v1/invites/:token/preview` (LAN): P50 `5.03 ms`, P95 `14.26 ms`, max `17.31 ms` (`-60.9%` P50, zero tail spikes)
  - `POST /v1/auth/refresh` (lookup): P50 `5.85 ms`, P95 `9.63 ms`, max `9.63 ms` (`-35.3%` P50, `-20.1%` P95)
  - `POST /v1/auth/login` (warm Argon2id `m=65536, t=3, p=1`): P50 `265.57 ms`, P95 `268.68 ms`, max `268.68 ms` (`-46.8%` P95 vs baseline `504.72 ms`)
  - `GET /i/redirect.js`: `Content-Encoding: gzip`, P50 `2.14 ms`, P95 `3.14 ms`
- **Measured APK Size & Binary Verification (`fb8eac66`):**
  - **Exact Download Size:** **`21.17 MB`** (`22,203,115 bytes`; `<= 55 MB` target met with `33.83 MB` headroom; `49.05 MB` uncompressed across `1,097` entries)
  - **ABIs & Assets:** `arm64-v8a` (`23` libs, `6.70 MB` comp / `20.88 MB` raw) + `armeabi-v7a` (`23` libs, `5.86 MB` comp / `14.60 MB` raw); **`0` `x86`/`x86_64`**; `7` `.ttf` fonts (`0.75 MB` comp / `1.58 MB` raw); `assets/index.android.bundle` `2.85 MB` release Hermes `.hbc` (`c61fbc03c103191f`); `classes.dex` `2.97 MB` comp / `6.79 MB` raw; `resources.arsc` `0.98 MB`.
  - **Security & Dev-Launcher Isolation:** `DEV_LAUNCHER_ENTRY_HITS = 0`, `AndroidManifest.xml` `networkSecurityConfig = true`, `usesCleartextTraffic = false`, `DevLauncher = false`, `res/8G.xml` (`532 B`) host-scoped to `192.168.100.19` with `base-config` + `domain-config` + `includeSubdomains`; Hermes `.hbc` embeds `http://192.168.100.19:3000`, `preview_lan_http`, `[API_CONFIG_ERROR]`, `[ROTA_LINK]`, `CONFIG_ERROR`, `INVITE_PREVIEW_ERROR`, `dateFormatCache`, with `0` dev fallbacks (`10.0.2.2`/`localhost`) and `0` mobile secrets.
  - **Targeted R8 Keep Rules Verified in `classes.dex`:** `ExpoModulesPackageList = true`, `LinkingReactActivityLifecycleListener = true`, `ExpoLinkingModule = true`, `ExpoLinkingPackage = true`, `ReactActivityLifecycleListener = true`, `getLinkingURL = true`, `clearInitialURL = true`, `onURLReceived = true`, `NitroModules = true`, `DevLauncherController = false`.
- **Status:** **`BUG-040`, `BUG-050`, and `INT-7` remain OPEN** pending physical Android verification on Phone 2 (and Phone 1) with build `fb8eac66-95c5-4c36-b948-6119913f97ca`.

### Physical Testing Results on APK `fb8eac66` & Shared Runtime API Config Root-Cause Investigation (2026-12-09)
- **Physical Test Results (`fb8eac66-95c5-4c36-b948-6119913f97ca`, `21.17 MB`, backend/PG/Redis/worker healthy):**
  - **PASS:**
    - Cold-start and warm-start external invitation routing (`BUG-040` navigation layer verified!).
    - Automatic invitation link population from Gmail.
    - Back navigation to Welcome.
    - Manual invitation entry opens with an empty field.
    - No stale invitation state observed.
    - Loading state clears cleanly without freezing (fixed infinite spinner).
  - **FAIL:**
    - Both external and manual invitation validation displayed: `"App server connection is misconfigured for this build. Please install an updated build or contact support."` (`CONFIG_ERROR`).
    - Original branded splash screen is no longer visible (audited separately under visual/optimisation regression workstream; `SplashScreen.tsx` `minDurationMs = 0`).
- **Confirmed Root Cause (100% Binary + Babel AST Proof — Read-Only Investigation, No Code Edits):**
  1. **Primary defect (`packages/mobile/src/services/apiConfig.ts:90-101`):** `babel-preset-expo`'s `expoInlineEnvVars` plugin (`node_modules/babel-preset-expo/build/plugins/inline-env-vars.js:17-56`) **only** inlines static `MemberExpression` / `OptionalMemberExpression` AST nodes whose literal object is `process.env` (`process.env.EXPO_PUBLIC_*`).
     - In `getApiBaseUrl()`, `process.env.EXPO_PUBLIC_API_URL` WAS static and WAS inlined to `"http://192.168.100.19:3000"`.
     - In `resolvePreviewLanHttpConfig(env = process.env)`, `env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP`, `env.EXPO_PUBLIC_PREVIEW_LAN_HOST`, and `env.EXPO_PUBLIC_PREVIEW_LAN_PORT` accessed the parameter `env` instead of literal `process.env.*`. Babel therefore did **not** inline any of the three preview flags.
     - **Compiled APK `.hbc` proof (`fb8eac66`):** `EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP: count=1`, `EXPO_PUBLIC_PREVIEW_LAN_HOST: count=1`, `EXPO_PUBLIC_PREVIEW_LAN_PORT: count=1` remain as un-inlined property lookups in `assets/index.android.bundle`, while `192.168.100.19` appears only once (inside `"http://192.168.100.19:3000"`). At Hermes runtime, `process.env` has no `EXPO_PUBLIC_*` properties, so `resolvePreviewLanHttpConfig()` always returned `null`, causing `getApiBaseUrl()` to throw `ApiConfigurationError('HTTP_NOT_ALLOWED_IN_PRODUCTION')` and `apiClient.ts` to surface `CONFIG_ERROR`.
     - **Why Node/Vitest passed:** Vitest runs in Node.js without `babel-preset-expo` inlining, where `process.env` is a live mutable object containing `EXPO_PUBLIC_*` at runtime.
  2. **Same latent defect discovered in `packages/mobile/src/services/googleAuth.ts:18-33`:** `readPublicEnv(key)` performs dynamic `process.env[key]` lookup, which `expoInlineEnvVars` also fails to inline in release/preview APKs (causing `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` and `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` to evaluate to `undefined` in standalone builds).
  3. **React Native `0.88.0` `URL` compatibility verified:** `node_modules/react-native/Libraries/Blob/URL.js` implements all 7 getters used by `parseStrictBaseUrl` (`protocol`, `hostname`, `port`, `username`, `password`, `search`, `hash`) with zero `not implemented` throws; `network_security_config.xml` (`res/8G.xml`) and R8 keep rules (`ExpoModulesPackageList`, `LinkingReactActivityLifecycleListener`) were verified intact.
- **Status:** **`BUG-040`, `BUG-050`, and `INT-7` remain OPEN.** Zero code edits, zero DB mutations, and zero new EAS builds performed; awaiting approval before implementing the static `process.env.EXPO_PUBLIC_*` fix + Babel-transform regression test.

### Static `EXPO_PUBLIC_*` Inlining Remediation (approved, 2026-12-09)
- **Changes implemented (mobile JS/TS + tests only; zero new EAS build triggered):**
  - `packages/mobile/src/services/apiConfig.ts`: Added `readStaticPreviewLanEnv()` reading literal `process.env.EXPO_PUBLIC_ALLOW_PREVIEW_LAN_HTTP`, `process.env.EXPO_PUBLIC_PREVIEW_LAN_HOST`, and `process.env.EXPO_PUBLIC_PREVIEW_LAN_PORT` so `babel-preset-expo` (`expoInlineEnvVars`) inlines them into standalone release/preview Hermes bundles; updated `getApiBaseUrl()` and `getSanitizedApiConfigDiagnostic()` to call `resolvePreviewLanHttpConfig()` without passing `process.env` as an indirect parameter. Production HTTPS enforcement, RFC-1918 private LAN validation, exact host/port matching, and malformed-URL rejection remain intact.
  - `packages/mobile/src/services/googleAuth.ts`: Replaced dynamic `readPublicEnv(key)` (`process.env[key]`) with direct static `process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID`, `process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID`, and `process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` reads so public OAuth client IDs are properly inlined into standalone builds with zero secrets exposed and zero auth behavior changes.
  - Full codebase audit of `packages/mobile`: Confirmed zero other bundled files read `process.env` or `EXPO_PUBLIC_*` indirectly (`withPreviewNetworkSecurityConfig.js` runs strictly in Node during prebuild).
  - `packages/mobile/src/__tests__/standaloneApiAndInviteRouting.test.ts`: Added Section 5 (4 new tests, 19/19 total) running `@babel/core` `transformFileSync` with the real `packages/mobile/babel.config.js` Android release caller (`isDev: false`) and executing the transformed output inside an isolated `node:vm` sandbox (`process.env = { NODE_ENV: 'production' }`, zero runtime `EXPO_PUBLIC_*` properties) to verify preview LAN HTTP resolution (`http://192.168.100.19:3000`), strict production HTTPS enforcement (rejecting unflagged HTTP, public HTTP, mismatched host, mismatched port), Google OAuth client ID inlining without secrets, and a full mobile source-tree static guard against dynamic `process.env[...]` or destructuring.
- **Verification Results (2026-12-09):**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS (`0`), `@rota/server` PASS (`0`), `@rota/mobile` PASS (`0`).
  - Mobile Vitest suite: **31/31 files, 656/656 tests PASS** (including `standaloneApiAndInviteRouting.test.ts` 19/19, `navigationDeepLinksRoles.test.ts` 24/24, `phase3GoogleAndScheduling.test.ts` 16/16, `performanceOptimisations.test.ts` 5/5, `batch2NavigationSession.test.ts` 22/22).
  - Pure server Vitest suites (14 non-DB-mutating suites): **14/14 files, 256/256 tests PASS** (including `invite-links-dom.test.ts` 14/14, `performance-optimisations.test.ts` 7/7, `https.test.ts` 6/6, `rbac.test.ts` 14/14).
  - Running services & DB untouched: backend `:3000` `/readyz` `200`, Redis `:6379` connected, `emails` BullMQ worker active (`workers=1`), `users=41`, Phone 1 active Owner session intact, pending invite `d824891c...` `PENDING` (`acceptedAt: null`).
- **Status:** **`BUG-040`, `BUG-050`, and `INT-7` remain OPEN.** No EAS build triggered; holding for consolidation with the separate visual/functional regression audit (including splash screen restoration) into one `<= 55 MB` APK build.

### Post-Optimisation Regression Fixes: BUG-051 Splash Restoration & TeamRosterScreen `lastUpdatedIso` (approved, 2026-12-09)
- **Changes implemented (mobile JS/TS + tests only; zero overlap with Chat 1's `apiConfig.ts`/`googleAuth.ts` changes; zero APK build, service restarts, or DB edits):**
  - `packages/mobile/src/utils/splashTiming.ts` & `packages/mobile/src/components/ui/SplashScreen.tsx`: Restored branded `RotaSplash` visibility (`BUG-051`) with `900 ms` minimum duration, compressed intro stagger finishing at `560 ms` (`logoIn` `380 ms`, `wordIn` `100 + 320 ms`, `tagIn` `180 + 320 ms`, `footIn` `260 + 300 ms`), and `220 ms` exit fade (`1,120 ms` total; retains `-57.3%` startup reduction vs original `2,620 ms`). Preserved reduced-motion accessibility (`500 ms` minimum duration, `120 ms` fade, immediate `opacity: 1`, `intro.stop()` + `stopAnimation()` on async `isReduceMotionEnabled()` resolution) and all original visual branding, colours, rings, halo, floating cards, SVG logo, and typography. `<AppNavigator />` remains concurrently mounted behind `<RotaSplash>` so cold/warm invitations and session restoration proceed uninterrupted.
  - `packages/mobile/src/services/teamApi.ts` & `packages/mobile/src/screens/TeamRosterScreen.tsx`: Added pure `resolveRosterLastUpdatedIso()` derived from TanStack Query `dataUpdatedAt` (removing `queryFn` `setState` mutation and passing `userTimeZone` to `formatLastUpdatedLabel`). Active roster tabs (`members`/`invites`) strictly report their own list's `dataUpdatedAt` so newer `teamDetails` entitlement refreshes or inactive tabs never misrepresent stale roster rows as fresh; failed empty sections return `null`; `teamDetailsQuery.dataUpdatedAt` is used only when the active section has neither cached list data nor an error.
  - Tests updated/added: `packages/mobile/src/__tests__/splashAndRosterRegression.test.ts` (10 new regression tests) and `packages/mobile/src/__tests__/performanceOptimisations.test.ts` (updated splash timing guard).
- **Verification Results (2026-12-09):**
  - TypeScript (`tsc --noEmit`): `@rota/shared` PASS (`0`), `@rota/server` PASS (`0`), `@rota/mobile` PASS (`0`).
  - Targeted mobile regression suites (7 files): **104/104 PASS** (`splashAndRosterRegression.test.ts` 10/10, `performanceOptimisations.test.ts` 5/5, `designSystemComponents.test.ts` 10/10, `teamManagement.test.ts` 17/17, `navigationDeepLinksRoles.test.ts` 24/24, `standaloneApiAndInviteRouting.test.ts` 19/19, `subscriptionAccessGate.test.ts` 19/19).
  - Full mobile Vitest suite: **32/32 files, 666/666 tests PASS** (zero failures, zero skips).
- **Status:** **`BUG-051` remains OPEN** (fix implemented; pending physical Android verification alongside `BUG-040`, `BUG-050`, and Chat 1's static `EXPO_PUBLIC_*` inlining fix in the next consolidated standalone preview APK build).
