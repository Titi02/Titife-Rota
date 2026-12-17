# Rota State Architecture & Data Lifecycle

## 1. Overview of Rota's State Architecture

Rota separates **authoritative persistent state** (PostgreSQL Directory + two Tenant Shards), **ephemeral server acceleration & queue state** (Redis + BullMQ), and **client-side mobile state** (TanStack Query, Zustand, React Context, and `expo-secure-store`).

```text
Mobile Client (Expo React Native)
├── expo-secure-store (hardware Keystore/Keychain)
│   ├── Auth tokens & session summary (sessionStorage.ts)
│   └── User/team-scoped offline upcoming shifts (offlineShiftStorage.ts)
├── TanStack Query v5 (in-memory server cache, 60s staleTime, 15m gcTime)
├── Zustand (appStore.ts — transient UI flags, toasts, invite intent, active tab)
└── React Context (AuthContext — live session/team nav; ScheduleContext — calendar position + offline hydration guard)
        │
        ▼ HTTPS REST API (JWT Bearer + Zod validation)
Backend API & Embedded Worker (Node.js / Express)
├── Redis (activity first-page cache, sliding-window rate limits, BullMQ queues)
├── Global Directory DB (PostgreSQL — Users, RefreshTokens, VerificationTokens, UserTeam, Devices, WebhookEvents)
└── Tenant Shard 0 / Shard 1 (PostgreSQL — Teams, Memberships, Invites, Shifts, Swaps, Activity, Billing, NotificationLog)
```

**Core principle:** PostgreSQL is always the source of truth. Mobile caches and Redis caches are strictly derived, short-lived, and safely discardable.

---

## 2. Mobile Client State

### 2.1 Hardware-Backed Secure Session Storage (`expo-secure-store`)
- **File:** [`packages/mobile/src/services/sessionStorage.ts`](packages/mobile/src/services/sessionStorage.ts)
- **Persistence:** Persistent across app restarts in Android Keystore / iOS Keychain. Falls back strictly to volatile in-memory `Map` only when native `expo-secure-store` is unavailable (e.g., Node unit tests) — never `AsyncStorage` or `localStorage`.
- **Stored Keys (`SECURE_STORE_KEYS`):**
  - `rota.auth.accessToken` (15-min HS256 JWT)
  - `rota.auth.refreshToken` (30-day opaque rotating token)
  - `rota.auth.userProfile` (`id`, `email`, `displayName`, `emailVerified`, `profileComplete`)
  - `rota.auth.teamsSummary` (`teamId`, `teamName`, `role`, `accessState`, `status`)
  - `rota.auth.activeTeamId`
  - `rota.auth.deviceId` (RFC 4122 v4 UUID)
  - `rota.auth.pendingInviteToken` (preserved across auth/deep-link flows until accepted or explicitly abandoned)

### 2.2 Server-State Cache (TanStack Query v5)
- **Files:** [`packages/mobile/src/state/queryClient.ts`](packages/mobile/src/state/queryClient.ts), [`packages/mobile/src/services/billingApi.ts`](packages/mobile/src/services/billingApi.ts)
- **Persistence:** Temporary in-memory cache (cleared on app kill, logout, or team revocation).
- **Defaults (`createAppQueryClient`):**
  - `staleTime`: `60_000 ms` (60 seconds)
  - `gcTime`: `15 * 60 * 1000 ms` (15 minutes)
  - `retry`: At most 1 retry for network/5xx errors; zero retries for HTTP `4xx` errors. Mutations have `retry: false`.
- **Canonical Query Keys (`queryKeys` & `billingQueryKeys`):**
  - Auth/Profile: `['auth', 'me']`, `['teams']`, `['settings', userId]`, `['devices', userId]`
  - Workspace/Team: `['teamDetails', teamId]`, `['teamMembers', teamId]`, `['teamInvites', teamId, status?]`, `['invites', 'preview', token]`
  - Shifts: `['shifts', teamId, weekKey]`, `['shifts', teamId, 'detail', shiftId]`, `['upcomingShifts', teamId, ...]`
  - Swaps: `['swaps', teamId]`, `['swaps', teamId, 'mine' | 'review', status?]`, `['swapDetail', teamId, swapId]`
  - Activity: `['activity', teamId]`
  - Billing: `['billing', teamId, 'subscription']`, `['billing', teamId, 'pendingCheckout']`, `['billing', teamId, 'ledger']`, `['billing', 'quote', teamId, tier, extraSeats]`

### 2.3 Transient UI State (Zustand)
- **File:** [`packages/mobile/src/state/appStore.ts`](packages/mobile/src/state/appStore.ts)
- **Persistence:** Temporary in-memory UI state only (zero auth tokens or financial secrets).
- **State Managed:** `activeTab`, `pendingInviteToken`, `pendingInviteFlowActive`, `lastSubmittedResetEmail`, `sessionNotice`, `notFoundReason` / `notFoundContext`, deduplicated `toast` notices (`1,500 ms` dedupe window), and `dismissedSubscriptionBannerTeamId`. `resetTransientState()` clears transient UI state on logout or workspace transitions.

### 2.4 Scoped React Contexts
- **`AuthContext` ([`packages/mobile/src/context/AuthContext.tsx`](packages/mobile/src/context/AuthContext.tsx)):** Coordinates session hydration from `sessionStorage.ts`, active team selection, single-flight token refresh (`apiClient.ts`), navigation state, role/entitlement synchronization (`syncActiveTeamAccessState`), and authoritative membership-revocation handling (cancelling in-flight queries and purging removed-workspace caches).
- **`ScheduleContext` ([`packages/mobile/src/context/ScheduleContext.tsx`](packages/mobile/src/context/ScheduleContext.tsx)):** Preserves calendar `viewMode` (`day` / `week` / `month`), `selectedDate`, `anchorDate`, `filter` (`all` / `mine` / `upcoming`), and `cachedShifts` across tab switches, guarded by `evaluateHydrationFreshness()` so stale disk reads can never overwrite newer server responses (including empty `[]` schedules).

### 2.5 Persistent Offline Upcoming-Shift Cache
- **File:** [`packages/mobile/src/services/offlineShiftStorage.ts`](packages/mobile/src/services/offlineShiftStorage.ts)
- **Persistence:** Persistent in `expo-secure-store` under key `rota.offline.shifts.${userId}.${teamId}` (versioned payload `OFFLINE_SHIFT_CACHE_VERSION = 1`).
- **Stored Fields:** Strictly shift agenda metadata (`PersistedShiftRecord[]`), `serverTime` (backend clock, not device clock), and `syncedAtMs`. Zero tokens, passwords, or payment records.
- **Test Evidence:** [`packages/mobile/src/__tests__/offlineShiftStorage.test.ts`](packages/mobile/src/__tests__/offlineShiftStorage.test.ts), [`packages/mobile/src/__tests__/offlineHydrationRace.test.ts`](packages/mobile/src/__tests__/offlineHydrationRace.test.ts).

---

## 3. Server & Database State

Rota persists authoritative data across **three PostgreSQL databases** managed by dual Prisma schemas ([`packages/server/src/db/client.ts`](packages/server/src/db/client.ts)):

### 3.1 Global Directory Database (`DIRECTORY_DATABASE_URL`)
- **Schema:** [`packages/server/prisma/directory/schema.prisma`](packages/server/prisma/directory/schema.prisma)
- **Authoritative Tables:**
  - `User` (identity, Argon2id password hash, `authEpoch`, `emailVerified`, `profileCompletedAt`, user settings/timezone/quiet hours)
  - `RefreshToken` (SHA-256 token hashes, `familyId`, `deviceId`, `revokedAt`, `replacedByTokenId`, `expiresAt`)
  - `VerificationToken` (HMAC-SHA256 OTP hashes, attempt counters, single-use `pra_` reset grant hashes)
  - `UserTeam` (user-to-team routing pointers and role summary)
  - `Device` (Expo push tokens, platform, active state)
  - `WebhookEvent` (composite `${event}:${data.id}` webhook deduplication log)

### 3.2 Tenant Shards (`SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`)
- **Schema:** [`packages/server/prisma/shard/schema.prisma`](packages/server/prisma/shard/schema.prisma)
- **Routing:** `resolveTeamShard(teamId)` computes `MD5(teamId.trim().toLowerCase())[0..3] % 2` ([`packages/shared/src/router.ts`](packages/shared/src/router.ts)).
- **Authoritative Tables (per shard, zero cross-shard foreign keys):**
  - `Team`, `Membership`, `Invite`
  - `Shift` (soft-deleted via `deletedAt`, optimistic concurrency `version`, PostgreSQL `btree_gist` overlap exclusion constraint)
  - `SwapRequest` (state machine + timestamps + decision metadata)
  - `ActivityRecord` (keyset-paginated audit feed indexed on `(teamId, createdAt DESC, id DESC)`)
  - `Plan`, `Subscription`, `BillingQuote`, `PaymentAttempt`, `LedgerEntry` (append-only via PostgreSQL triggers + restricted `rota_app` role), `IdempotencyRecord`
  - `NotificationLog` (transactional outbox with `status`, `claimedBy`, `leaseExpiresAt`, `attempts`)

---

## 4. Redis & Background Job State

Redis stores **non-authoritative, ephemeral operational state** ([`packages/server/src/infra/redis/redis.client.ts`](packages/server/src/infra/redis/redis.client.ts)):

1. **Activity Feed First-Page Cache ([`packages/server/src/modules/activity/activity.cache.ts`](packages/server/src/modules/activity/activity.cache.ts)):**
   - Cache-aside key: `cache:activity:${teamId}:v1:limit:${limit}:p1` (with `InMemoryActivityCache` fallback in unit tests; `15s` default in-memory / `60s` Redis TTL in load-test config).
   - Explicitly invalidated via `invalidate(teamId)` whenever a new `ActivityRecord` is written. Cache failures fail open to PostgreSQL reads.
2. **Sliding-Window Rate Limiters ([`packages/server/src/middleware/rateLimit.middleware.ts`](packages/server/src/middleware/rateLimit.middleware.ts)):**
   - Redis sorted-set windows per `keyPrefix:ip`. Sensitive routes configure `failClosed: true` (`503 SERVICE_UNAVAILABLE` if Redis is down); non-critical routes fail open.
3. **BullMQ Queues ([`packages/server/src/infra/bullmq/queue.registry.ts`](packages/server/src/infra/bullmq/queue.registry.ts)):**
   - Six registered queues under prefix `rota`: `notifications`, `webhooks`, `push-receipts`, `emails`, `billing`, `maintenance`.
   - On Render Free (`WORKER_EMBEDDED_MODE=true`, `BULLMQ_COMPACT_RETENTION=true`), workers run in-process with compact job retention (`50` completed / `100` failed) to stay within the 30 MB Redis Cloud free tier (`noeviction`).
   - **Durable Outbox Backing:** Notifications are persisted first in PostgreSQL `NotificationLog` (`PENDING` → `PROCESSING` via `FOR UPDATE SKIP LOCKED` with 30-second leases → `SENT` / `FAILED`), so Redis job loss never drops a notification; `OutboxRecoverySweeper` re-enqueues expired leases automatically.

---

## 5. Authentication & Session Lifecycle

1. **Sign-In / Registration / Google Auth:** Backend creates or verifies `User` in Directory DB, issues a 15-minute HS256 access JWT (`sub`, `sid`, `epoch`) and 30-day opaque refresh token (stored as SHA-256 hash in `RefreshToken`), and returns user + teams summary (`auth.service.ts`).
2. **Client Hydration:** On app launch, `AuthContext` reads `sessionStorage.ts` (`expo-secure-store`), restores tokens/profile/active team, and refreshes `GET /v1/auth/me` + `GET /v1/teams` in the background.
3. **Single-Flight Token Refresh:** On HTTP `401 TOKEN_EXPIRED`, [`packages/mobile/src/services/apiClient.ts`](packages/mobile/src/services/apiClient.ts) coalesces concurrent 401s into a single `POST /v1/auth/refresh` call, rotating the refresh token atomically. Reuse of an already-revoked refresh token revokes the entire `familyId`.
4. **Security Event / Password Change / Logout:**
   - Password change, password reset, or logout-all increments `User.authEpoch` in Directory DB, immediately invalidating all existing access JWTs (`auth.middleware.ts`).
   - Client logout wipes `expo-secure-store` session keys, clears `offlineShiftStorage.ts` cached shifts, clears TanStack Query caches, resets foreground throttle state, and calls `useAppStore.getState().resetTransientState()`.
- **Test Evidence:** [`packages/server/src/__tests__/auth.test.ts`](packages/server/src/__tests__/auth.test.ts), [`packages/mobile/src/__tests__/batch2NavigationSession.test.ts`](packages/mobile/src/__tests__/batch2NavigationSession.test.ts).

---

## 6. Shift Lifecycle

1. **Creation (`POST /v1/teams/:teamId/shifts`):** Owner/Manager submits shift payload (Zod-validated; identical start/end rejected). PostgreSQL enforces non-overlapping active shifts per assignee via `btree_gist` exclusion constraint (`no_overlapping_active_shifts`), returning `409 SHIFT_OVERLAP_CONFLICT` on collision. Writes `Shift`, `ActivityRecord`, and `NotificationLog` outbox rows, then invalidates Redis activity cache.
2. **Reading & Caching:** Mobile queries window-scoped shifts (`['shifts', teamId, weekKey]`) and `['upcomingShifts', teamId]`. Successful fetches write-through to `ScheduleContext` and persist upcoming shifts to `offlineShiftStorage.ts` with backend `serverTime`.
3. **Updating (`PATCH /v1/teams/:teamId/shifts/:shiftId`):** Enforces optimistic concurrency using `version` (`409` on version conflict) plus overlap exclusion.
4. **Soft Deletion (`DELETE /v1/teams/:teamId/shifts/:shiftId`):** Sets `deletedAt` (releasing the `btree_gist` exclusion slot while preserving audit history), cancels conflicting open swaps, records activity, and invalidates mobile shift/activity caches.
- **Test Evidence:** [`packages/server/src/__tests__/shifts.test.ts`](packages/server/src/__tests__/shifts.test.ts), [`packages/server/src/__tests__/shift-concurrency.test.ts`](packages/server/src/__tests__/shift-concurrency.test.ts), [`packages/mobile/src/__tests__/scheduleApi.test.ts`](packages/mobile/src/__tests__/scheduleApi.test.ts).

---

## 7. Shift Swap Lifecycle

```text
PENDING_COLLEAGUE ──(colleague accepts)──▶ PENDING_MANAGER ──(manager approves)──▶ APPROVED (shift reassigned)
        │                                          │
   (declines /                                 (rejects /
    requester cancels)                          requester cancels)
        ▼                                          ▼
  DECLINED / CANCELED                       REJECTED / CANCELED
```

- **Server State ([`packages/server/src/modules/swaps/swaps.service.ts`](packages/server/src/modules/swaps/swaps.service.ts)):** Enforces one active swap per shift (`409` conflict), prevents self-approval, re-validates target colleague overlap at manager approval time, atomically reassigns `Shift.assigneeUserId`, writes `ActivityRecord`, and enqueues `NotificationLog` notifications.
- **Mobile Optimistic Updates & Rollback ([`packages/mobile/src/services/swapApi.ts`](packages/mobile/src/services/swapApi.ts)):**
  - `createSwapRequest` uses an `Idempotency-Key` header and optimistically updates `shiftDetail` (`activeSwapStatus = 'PENDING_COLLEAGUE'`), rolling back via `rollbackSwapCacheSnapshot()` on error.
  - On settlement, `invalidateSwapRelatedQueries()` invalidates `swapsAll`, `shifts`, `upcomingShifts`, `activity`, `swapDetail`, and `shiftDetail` with `refetchType: 'all'` so inactive mounted tabs stay synchronized.
  - `SwapDetailScreen` runs bounded `20s` polling while `!isSwapTerminalStatus(status)` and stops automatically once terminal; `SwapsScreen` refreshes on focus, foreground, and `30s` intervals while active.
- **Test Evidence:** [`packages/server/src/__tests__/swaps.test.ts`](packages/server/src/__tests__/swaps.test.ts), [`packages/mobile/src/__tests__/shiftSwaps.test.ts`](packages/mobile/src/__tests__/shiftSwaps.test.ts), [`packages/mobile/src/__tests__/finalReleaseFixes.test.ts`](packages/mobile/src/__tests__/finalReleaseFixes.test.ts).

---

## 8. Subscription & Billing Lifecycle

```text
NO_SUBSCRIPTION ──(verified checkout)──▶ ACTIVE ──(period end unpaid)──▶ PAST_DUE (3-day grace) ──(grace expired)──▶ RESTRICTED
                                           ▲  │                                                                          │
                                           │  └──(credit >= renewal total: zero-amount atomic renewal, T-PAY-04)────────┘
                                           └──────────(Owner retry checkout + server verify)────────────────────────────┘
```

- **Quote & Checkout:** `PlanPickerScreen` fetches a server-computed integer-cent `BillingQuote` (`proration.engine.ts`), enforces `includedSeats + extraSeats >= seatsInUse`, and initiates hosted Flutterwave checkout (`PaymentAttempt` in `PENDING`).
- **Verification & Activation:** Webhooks (`POST /v1/webhooks/flutterwave`), `CheckoutReturnScreen`, or `BillingScreen`'s one-shot silent auto-verify (`autoVerifiedAttemptIdRef`) call server-side `verifyPayment()` (`PaymentProcessor`), which independently verifies with Flutterwave `GET /v3/transactions/{id}/verify` under a durable claim lock (`ProviderTransactionClaimService`).
- **Immutable Ledger & Replay:** Every settlement appends an immutable `LedgerEntry` row (`CHARGE`, `PAYMENT`, `CREDIT`, `REFUND`, `DISPUTE`). `rebuildSubscription()` (`ledger.replay.ts`) deterministically reconstructs subscription state and credit balance from ledger history.
- **Mobile Entitlement Sync:** Upon verified activation (or when `BillingScreen` observes a status change), `syncActiveTeamAccessState()` updates `AuthContext`, clears dismissed banners, and invalidates `subscription`, `pendingCheckout`, `ledger`, and `teamDetails` (`refetchType: 'all'`).
- **Test Evidence:** [`packages/server/src/__tests__/proration-ledger.test.ts`](packages/server/src/__tests__/proration-ledger.test.ts), [`packages/server/src/__tests__/payment-remediation.test.ts`](packages/server/src/__tests__/payment-remediation.test.ts), [`packages/mobile/src/__tests__/batch4PendingCheckoutRecovery.test.ts`](packages/mobile/src/__tests__/batch4PendingCheckoutRecovery.test.ts).

---

## 9. Data Synchronisation & Consistency

1. **Screen Focus, Reconnect & Bounded Polling ([`packages/mobile/src/hooks/useFocusRefetch.ts`](packages/mobile/src/hooks/useFocusRefetch.ts)):**
   - Refetches when a screen regains focus (`false → true`), when connectivity transitions `offline → online`, or on an optional bounded interval while focused, online, and foregrounded (`15s` default cooldown to protect Render free-tier compute).
2. **Coordinated App Foreground Refresh ([`packages/mobile/src/hooks/useNetworkStatus.ts`](packages/mobile/src/hooks/useNetworkStatus.ts)):**
   - `useAppForegroundEffect()` shares a scoped `15s` throttle registry across hooks (`DEFAULT_FOREGROUND_THROTTLE_MS = 15000`), reset immediately on team/account change (`resetForegroundThrottle()`).
3. **Push-Triggered Invalidation ([`packages/mobile/src/services/notificationQuerySync.ts`](packages/mobile/src/services/notificationQuerySync.ts)):**
   - Foreground or tapped push notifications validate `recipientUserId` and authorized `memberTeamIds` before invalidating scoped TanStack Query keys (`teamDetails`, `activity`, `shifts`, `swaps`, `billing`, or `teamMembers`).
4. **Membership Revocation Cleanup:**
   - Confirmed `403`/`404` (`FORBIDDEN` / `TEAM_NOT_FOUND`) membership revocation cancels in-flight queries for the removed team, clears its TanStack Query and offline shift caches, refreshes authoritative team memberships, and navigates to an authorized workspace or onboarding. Temporary network failures never trigger revocation cleanup.
5. **Read-Your-Own-Writes (RYW) Reality:**
   - Although the PRD and `ARCHITECTURE.md` describe a 5-second `x-rota-ryw-until` primary-pinning header for read-replica topologies, **the current deployment connects directly to primary Neon PostgreSQL databases with no read replicas**, and no `x-rota-ryw-until` middleware is implemented in `packages/server/src/`. Read-your-own-writes consistency is therefore guaranteed natively by direct primary-database reads; Redis activity cache is explicitly invalidated synchronously on writes.

---

## 10. Offline Behaviour & Recovery

- **Supported (Read-Only Offline Viewing):**
  - Upcoming shifts previously fetched for the active `(userId, teamId)` hydrate automatically from `offlineShiftStorage.ts` when offline.
  - Shifts whose `endsAt` has passed are pruned on hydration (`expiredCount`); data older than 24 hours (`STALE_OFFLINE_THRESHOLD_MS`) displays a staleness warning banner using backend `serverTime` (immune to device clock skew).
  - Corrupted JSON or mismatched `cacheVersion` payloads are purged cleanly without crashing.
- **Explicit Limitations (Not Implemented in v1):**
  - **No Offline Write Queue / Outbox:** Creating/editing/deleting shifts, submitting/approving swaps, inviting members, changing settings, and billing actions are disabled while offline (`OfflineBanner` shown; mutations require live connectivity).
  - **No Background Sync While App Is Terminated:** Re-synchronisation occurs when connectivity returns while the app is open (`useFocusRefetch` / `useAppForegroundEffect`) or on next app launch.

---

## 11. State Ownership Matrix (Source of Truth)

| Data Domain | Authoritative Source of Truth | Derived Caches / Copies | Staleness & Invalidation Policy |
| :--- | :--- | :--- | :--- |
| **User Identity, Password Hash, `authEpoch`, Settings** | Directory DB (`User`) | `expo-secure-store` (`userProfile`), TanStack Query (`me`, `settings`) | `authEpoch` verified per request; `me`/`settings` refetched on focus & mutation; cleared on logout |
| **Access & Refresh Sessions** | Directory DB (`RefreshToken`, `User.authEpoch`) | `expo-secure-store` (`accessToken`, `refreshToken`) | 15m JWT / 30d rotating refresh; family revoked on reuse; wiped on logout |
| **Team Membership & Role** | Team Shard DB (`Membership`) + Directory pointer (`UserTeam`) | `AuthContext` (`teams`), `expo-secure-store` (`teamsSummary`), TanStack Query (`teamDetails`, `teamMembers`) | Verified server-side on every `/v1/teams/:teamId/*` request; refreshed on focus, push, and `403`/`404` revocation |
| **Shifts & Schedule** | Team Shard DB (`Shift`) | TanStack Query (`shifts`, `upcomingShifts`, `shiftDetail`), `ScheduleContext`, `offlineShiftStorage.ts` | `60s` query `staleTime`; write-through to offline store; pruned past `endsAt`; 24h stale warning; invalidated on shift/swap mutations & push |
| **Shift Swaps** | Team Shard DB (`SwapRequest`) | TanStack Query (`swapsAll`, `swaps`, `swapDetail`) | Optimistic update with rollback; `refetchType: 'all'` on mutation; `20s`/`30s` active polling; push invalidation |
| **Activity Feed** | Team Shard DB (`ActivityRecord`) | Redis (`cache:activity:<teamId>:...`), TanStack Query (`activity`) | Redis invalidated on every write + short TTL; TanStack Query invalidated on mutations & push |
| **Subscriptions, Quotes, Payments & Ledger** | Team Shard DB (`Subscription`, `BillingQuote`, `PaymentAttempt`, `LedgerEntry`) | TanStack Query (`billingQueryKeys.*`), `AuthContext` (`accessState`) | Authoritatively updated only after Flutterwave server-side verify or atomic zero-amount renewal; `BillingScreen` one-shot auto-verify on `PENDING`; ledger replayable |
| **Notifications Outbox & Delivery** | Team Shard DB (`NotificationLog`) + Directory DB (`Device`) | BullMQ `notifications` / `push-receipts` queues in Redis | PostgreSQL `FOR UPDATE SKIP LOCKED` 30s leases; `OutboxRecoverySweeper` recovers expired leases; max 5 attempts |
| **Transient Mobile UI State** | Zustand (`appStore.ts`) & `ScheduleContext` | None (in-memory only) | Reset on logout or workspace switch; never persisted as authoritative |
