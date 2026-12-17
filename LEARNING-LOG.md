# Rota Learning Log & Engineering Explain-Back Guide

## 1. Introduction & Learning Goals

This document captures the core engineering trade-offs, interview question answers, and concept explain-backs for **Rota**, a multi-tenant mobile shift-scheduling and seat-based billing application built for the Dev and Design HQ Product Design and Engineering Bootcamp.

**Key engineering goals demonstrated in Rota:**
- Designing predictable, scalable REST APIs with cursor pagination, rate limiting, and Redis caching.
- Enforcing strict multi-tenant authorization (RBAC) and physical horizontal sharding across PostgreSQL databases.
- Handling money safely with integer-cent proration, zero-trust payment verification, idempotency, and an append-only billing ledger.
- Decoupling slow external side effects (push notifications, webhooks) using a PostgreSQL transactional outbox and BullMQ background workers.
- Keeping a mobile React Native client responsive and consistent through TanStack Query, optimistic updates, and read-only offline shift caching.

---

## 2. Eight Rota Interview Questions & Answers

### Q1. Why cursor pagination instead of offset? Show what breaks with offset.

**What breaks with offset pagination:**
1. **Duplicate or skipped rows on live feeds:** Suppose a team's activity feed shows 20 items per page (items `#1` to `#20`). While a manager reads Page 1, 2 new shifts are created (`#0A`, `#0B`). When the manager requests Page 2 with `OFFSET 20 LIMIT 20`, every existing row has shifted down by 2 positions — so items `#19` and `#20` appear **again** on Page 2. Conversely, if rows are deleted, items are silently skipped.
2. **Linear performance degradation (`O(N)`):** For `OFFSET 9000 LIMIT 20` on a 10,000-record feed, PostgreSQL must scan and discard 9,000 rows before returning 20.

**How Rota implements cursor pagination:**
- [`ActivityService.getActivityFeed()`](packages/server/src/modules/activity/activity.service.ts) sorts deterministically by `(createdAt DESC, id DESC)` backed by the composite index `activity_team_created_id_idx`.
- Each page returns an opaque `nextCursor` encoding `(t: createdAt, id)` via `encodeCursor()` / `decodeCursor()`.
- The next page queries `createdAt < cursor.t OR (createdAt = cursor.t AND id < cursor.id)`, using `id` as a strict tie-breaker when multiple events share the exact same millisecond timestamp.
- Rota fetches `limit + 1` rows to set `hasMore` without running a separate `COUNT(*)` query.
- **Evidence:** [`packages/server/src/modules/activity/activity.service.ts`](packages/server/src/modules/activity/activity.service.ts), [`packages/server/src/__tests__/activity.test.ts`](packages/server/src/__tests__/activity.test.ts), [`load-tests/REPORT.md`](load-tests/REPORT.md).

---

### Q2. A Staff user calls delete shift in Postman. What stops them?

Hiding the Delete button in the mobile app is only UX — it does not stop direct HTTP calls from Postman. On the backend, [`DELETE /v1/teams/:teamId/shifts/:shiftId`](packages/server/src/routes/shifts.ts) runs a mandatory four-layer middleware chain before reaching `controller.deleteShift`:

1. **`authenticate` ([`auth.middleware.ts`](packages/server/src/middleware/auth.middleware.ts)):** Validates the single `Bearer` HS256 JWT signature, expiry, and `User.authEpoch` against Directory DB (invalid/expired tokens get `401`).
2. **`teamMiddleware.requireTeamMember` ([`team.middleware.ts`](packages/server/src/middleware/team.middleware.ts)):** Routes `teamId` to its PostgreSQL shard via `resolveTeamShard(teamId)`, loads the caller's authoritative `Membership` row from that shard, and sets `req.userRole = toApiRole(membership.role)`. Non-members are rejected with `404 TEAM_NOT_FOUND`.
3. **`teamMiddleware.enforceActiveSubscription` ([`team.middleware.ts`](packages/server/src/middleware/team.middleware.ts)):** Blocks writes on unpaid/restricted teams with `402 TEAM_RESTRICTED`.
4. **`requireRole(['Owner', 'Manager'])` ([`rbac.middleware.ts`](packages/server/src/middleware/rbac.middleware.ts)):** Checks whether `req.userRole` is in `['Owner', 'Manager']`. Because the caller's role is `'Staff'`, the middleware immediately halts the request and returns **`403 FORBIDDEN`** (`Role 'Staff' is not permitted to perform this action. Required: Owner, Manager`). The shift is never touched.
- **Evidence:** [`packages/server/src/routes/shifts.ts`](packages/server/src/routes/shifts.ts), [`packages/server/src/middleware/rbac.middleware.ts`](packages/server/src/middleware/rbac.middleware.ts), [`packages/server/src/__tests__/rbac.test.ts`](packages/server/src/__tests__/rbac.test.ts), [`packages/server/src/__tests__/shifts.test.ts`](packages/server/src/__tests__/shifts.test.ts).

---

### Q3. Access token stolen: what can the attacker do and for how long?

- **What the attacker can do:** The attacker can impersonate the victim on any authenticated API endpoint allowed by the victim's team role(s) (`Owner`, `Manager`, or `Staff`) — for example reading schedules/activity, creating or deleting shifts (if Manager/Owner), requesting or approving swaps, or initiating billing actions (if Owner). They **cannot** change a password-based account's password without knowing `currentPassword`, and they **cannot** refresh the session after expiry without also stealing the separate opaque refresh token.
- **For how long:**
  - **Maximum window:** **15 minutes** (`900` seconds default TTL in [`token.service.ts`](packages/server/src/modules/auth/token.service.ts)).
  - **Immediate revocation window:** Much shorter if the victim acts — changing their password, completing a password reset, or triggering logout-all increments `User.authEpoch` in Directory DB. Because [`auth.middleware.ts`](packages/server/src/middleware/auth.middleware.ts) checks `user.authEpoch === payload.epoch` on every authenticated request, the stolen access token is rejected with `401 TOKEN_EXPIRED` immediately, even before its 15-minute expiry.
- **Evidence:** [`packages/server/src/modules/auth/token.service.ts`](packages/server/src/modules/auth/token.service.ts), [`packages/server/src/middleware/auth.middleware.ts`](packages/server/src/middleware/auth.middleware.ts), [`packages/server/src/__tests__/auth.test.ts`](packages/server/src/__tests__/auth.test.ts), [`packages/server/src/__tests__/settings.test.ts`](packages/server/src/__tests__/settings.test.ts).

---

### Q4. A Team customer adds 3 seats with 12 days left in a 30-day period: calculate the charge.

**Answer: `360` cents (`$3.60`).**

**Assumption:** Per [`BILLING_PLANS.TEAM`](packages/server/src/modules/billing/billing.constants.ts), the Team plan costs `5000` cents (`$50.00/month`), includes `15` seats, and charges `300` cents (`$3.00/month`) per extra seat. This calculation assumes the team has already filled its 15 included seats and is adding **3 extra billable seats** (`extraSeats: 0 → 3`). *(If the team still had unused capacity inside its 15 included seats, adding 3 members would cost `$0.00`.)*

**Step-by-step integer-cent calculation (`proration.engine.ts`):**
1. **Old monthly total:** `5000` cents (`$50.00`).
2. **New monthly total:** `5000 + (3 × 300) = 5900` cents (`$59.00`).
3. **Billing period length ($D$):** `30` days. **Days remaining ($R$):** `12` days.
4. **Prorated charge for new total:** `Math.floor((5900 × 12) / 30) = Math.floor(70800 / 30) = 2360` cents.
5. **Prorated credit for unused old total:** `Math.floor((5000 × 12) / 30) = Math.floor(60000 / 30) = 2000` cents.
6. **Net immediate charge:** `2360 − 2000 = 360` cents (**`$3.60`**).

Because Rota performs all billing math strictly in integer USD cents with `Math.floor`, there is zero floating-point rounding drift.
- **Evidence:** [`packages/server/src/modules/billing/billing.constants.ts`](packages/server/src/modules/billing/billing.constants.ts), [`packages/server/src/modules/billing/proration.engine.ts`](packages/server/src/modules/billing/proration.engine.ts), [`packages/server/src/__tests__/proration-ledger.test.ts`](packages/server/src/__tests__/proration-ledger.test.ts).

---

### Q5. Provider sends the same webhook three times. What happens?

Only the **first** valid delivery settles the payment; deliveries 2 and 3 are safely ignored as idempotent duplicates with **zero double-activation and zero duplicate ledger entries**:

1. **Signature Check (all 3 deliveries):** [`verifyFlutterwaveSignature()`](packages/server/src/modules/billing/webhook.security.ts) hashes both `verif-hash` and `FLW_SECRET_HASH` with SHA-256 and compares them with `crypto.timingSafeEqual`.
2. **Event-Level Deduplication (`WebhookEvent`):** Delivery #1 records the composite `providerEventId` (`${event}:${data.id}`) in Directory DB. Deliveries #2 and #3 hit the unique constraint on `providerEventId`, skip reprocessing, and return `200 OK` so Flutterwave stops retrying.
3. **Transaction-Level Idempotency & Locking (`PaymentProcessor`):** Even if two webhooks arrive concurrently or under different event IDs for the same payment, [`ProviderTransactionClaimService`](packages/server/src/modules/billing/provider-transaction-claim.service.ts) and row locking on `PaymentAttempt.providerReference` (`tx_ref`) serialize settlement. Delivery #1 verifies the transaction via `GET /v3/transactions/{id}/verify`, activates the subscription, and appends exactly one `LedgerEntry`; any subsequent attempt observes `ALREADY_SUCCEEDED` and exits cleanly without mutating state.
- **Evidence:** [`packages/server/src/modules/billing/webhook.security.ts`](packages/server/src/modules/billing/webhook.security.ts), [`packages/server/src/modules/billing/payment.processor.ts`](packages/server/src/modules/billing/payment.processor.ts), [`packages/server/src/__tests__/billing-webhook.test.ts`](packages/server/src/__tests__/billing-webhook.test.ts), [`packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts`](packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts).

---

### Q6. User changes quiet hours on phone offline, then on tablet. Which wins?

**In Rota's actual v1 implementation, the tablet wins:**
- **Why:** Rota v1 supports read-only offline viewing of cached shifts, **not** an offline write queue/outbox for settings mutations ([`STATE.md`](STATE.md) §10). When the phone is offline, attempting `PATCH /v1/me/settings` fails immediately and any optimistic UI change rolls back with an offline/error notice — the phone's offline edit is never queued for later replay.
- Meanwhile, the online tablet's `PATCH /v1/me/settings` succeeds and persists its quiet hours and `quietHoursUpdatedAt` timestamp in Directory DB (`UserSettings` in [`settings.service.ts`](packages/server/src/modules/settings/settings.service.ts)).
- When the phone comes back online, focus/foreground refresh fetches the server's authoritative settings and displays the tablet's quiet hours.
- **Limitation / Online Conflict Rule:** If *both* devices were online and submitted changes sequentially, Rota applies **last-write-wins** on the server — whichever `PATCH /v1/me/settings` commits last overwrites `quietHours*` and updates `quietHoursUpdatedAt`.
- **Evidence:** [`packages/server/src/modules/settings/settings.service.ts`](packages/server/src/modules/settings/settings.service.ts), [`packages/mobile/src/__tests__/settingsScreens.test.ts`](packages/mobile/src/__tests__/settingsScreens.test.ts).

---

### Q7. Why `team_id` as shard key? When does it fail?

**Why `team_id`:**
- Almost every operational query in Rota (shifts, swaps, members, invites, activity feed, subscriptions, billing ledger, notifications) belongs strictly to one team.
- Hashing `MD5(teamId.trim().toLowerCase())[0..3] % 2` ([`packages/shared/src/router.ts`](packages/shared/src/router.ts)) places 100% of a team's data on a single PostgreSQL shard. This avoids cross-shard JOINs, eliminates distributed two-phase commits, divides write I/O and connection pools across shards, and provides physical tenant isolation.

**When `team_id` sharding fails or hits limits:**
1. **Hot-shard skew ("whale" tenant):** If one large enterprise team generates 80% of all shifts and activity traffic, its single shard becomes CPU/connection-bound while the other shard sits mostly idle.
2. **Cross-team queries:** Global analytics across all teams or fetching a user's memberships across multiple shards requires scatter-gather queries (Rota mitigates user team lookup via `UserTeam` pointers in Directory DB).
3. **Resharding friction with `hash % N`:** Changing `SHARD_COUNT` from `2` to `4` changes the target shard for ~50% of existing teams, requiring offline/dual-write data migration or switching to consistent hashing / an explicit `team_shard_map` lookup table.
- **Evidence:** [`packages/shared/src/router.ts`](packages/shared/src/router.ts), [`packages/shared/src/__tests__/router.test.ts`](packages/shared/src/__tests__/router.test.ts), [`SHARDING.md`](SHARDING.md).

---

### Q8. Why are push notifications sent from a job instead of the request?

Sending push notifications directly inside an HTTP handler couples core user actions (like creating a shift or approving a swap) to an external third-party service (Expo Push / Firebase FCM):
1. **Latency & timeouts:** Expo Push network calls add unpredictable latency; if Expo is slow or down, the manager's "Save Shift" request hangs or fails even though the shift is already saved.
2. **Reliability & retries:** HTTP requests cannot safely retry failed deliveries with exponential backoff or survive a server crash mid-dispatch.
3. **Quiet Hours deferral:** A shift created at 11:30 PM must be delayed until the recipient's local morning quiet-hours end time — impossible inside a synchronous HTTP request.

**How Rota handles it:** The API persists `NotificationLog` rows in PostgreSQL (transactional outbox) and enqueues a BullMQ job on the `notifications` queue. Background workers claim rows atomically with `FOR UPDATE SKIP LOCKED` and 30-second leases, retry transient failures up to 5 times with backoff, respect recipient Quiet Hours, and rely on `OutboxRecoverySweeper` to recover stranded leases after worker crashes.
- **Evidence:** [`packages/server/src/modules/notifications/notification.service.ts`](packages/server/src/modules/notifications/notification.service.ts), [`packages/server/src/modules/notifications/outbox.recovery.ts`](packages/server/src/modules/notifications/outbox.recovery.ts), [`packages/server/src/__tests__/notifications/quiet-hours.test.ts`](packages/server/src/__tests__/notifications/quiet-hours.test.ts), [`packages/server/src/__tests__/infra/outbox-recovery.test.ts`](packages/server/src/__tests__/infra/outbox-recovery.test.ts).

---

## 3. Five Engineering Explain-Back Sections

### 3.1 Cursor Pagination
- **Concept in simple language:** Instead of saying *"skip the first 40 rows and give me the next 20"* (offset), cursor pagination says *"give me the next 20 rows that come strictly after this specific bookmark (timestamp + ID)"*. Even if new items arrive at the top of the list, your bookmark stays anchored to the exact row you last saw.
- **Why Rota uses it:** Team activity feeds grow to 10,000+ rows and receive live writes from shifts, swaps, and billing events. Cursor pagination keeps database queries fast (`0.669 ms`–`4.207 ms` in Phase 3 `EXPLAIN (ANALYZE, BUFFERS)` benchmarks) and prevents duplicate items when scrolling.
- **Implementation & test evidence:** [`packages/server/src/modules/activity/activity.service.ts`](packages/server/src/modules/activity/activity.service.ts), [`packages/server/src/__tests__/activity.test.ts`](packages/server/src/__tests__/activity.test.ts), [`load-tests/REPORT.md`](load-tests/REPORT.md).
- #### My explanation in my own words
  > *[To be completed by the author in their own words before final submission — explain why a bookmark `(createdAt, id)` beats `OFFSET` when new shifts are being added while someone scrolls.]*

---

### 3.2 Subscription Proration
- **Concept in simple language:** When a customer upgrades their plan or adds seats halfway through a billing month, proration charges them only for the remaining days of the new plan minus credit for the unused days they already paid for on the old plan. Doing all math in whole cents (integers) instead of decimals avoids JavaScript floating-point bugs like `0.1 + 0.2 = 0.30000000000000004`.
- **Why Rota uses it:** Small teams frequently add or remove staff mid-month. Integer-cent proration produces deterministic, auditable upgrade quotes, scheduled downgrades with immediate seat caps, and credit-covered renewals (`T-PAY-04`) that match the append-only billing ledger to the exact cent.
- **Implementation & test evidence:** [`packages/server/src/modules/billing/proration.engine.ts`](packages/server/src/modules/billing/proration.engine.ts), [`packages/server/src/__tests__/proration-ledger.test.ts`](packages/server/src/__tests__/proration-ledger.test.ts) (`T-PRO-01`–`T-PRO-20`).
- #### My explanation in my own words
  > *[To be completed by the author in their own words before final submission — walk through how integer-cent proration works and why floating-point math is banned in billing.]*

---

### 3.3 Payment Idempotency
- **Concept in simple language:** Idempotency means that running the exact same payment operation multiple times (because of a flaky mobile network retry or a payment provider resending a webhook) produces the exact same final result as running it once — the customer is never double-charged and their plan is never double-activated.
- **Why Rota uses it:** Mobile connections drop frequently and payment gateways guarantee "at-least-once" webhook delivery. Rota combines `WebhookEvent` event-level deduplication, `ProviderTransactionClaimService` durable transaction locks, `409 BILLING_BUSY` guards, and mandatory server-side Flutterwave verification before writing to the immutable `LedgerEntry` table.
- **Implementation & test evidence:** [`packages/server/src/modules/billing/payment.processor.ts`](packages/server/src/modules/billing/payment.processor.ts), [`packages/server/src/modules/billing/provider-transaction-claim.service.ts`](packages/server/src/modules/billing/provider-transaction-claim.service.ts), [`packages/server/src/__tests__/billing-phase2c-durable-claims.test.ts`](packages/server/src/__tests__/billing-phase2c-durable-claims.test.ts), [`packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts`](packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts).
- #### My explanation in my own words
  > *[To be completed by the author in their own words before final submission — explain the difference between webhook event deduplication and transaction settlement idempotency in Rota.]*

---

### 3.4 Database Sharding
- **Concept in simple language:** Sharding splits one large database into multiple smaller databases (shards) so each shard holds only a slice of the data. A deterministic routing rule (`MD5(teamId)[0..3] % 2`) tells the server which shard owns a given team without having to ask every database.
- **Why Rota uses it:** Shift, swap, activity, and notification tables grow rapidly per team. Splitting teams across `rota-shard-0` and `rota-shard-1` (while keeping global auth/user data in `rota-directory`) distributes I/O and connection-pool load and adds physical database-level isolation between tenants.
- **Implementation & test evidence:** [`packages/shared/src/router.ts`](packages/shared/src/router.ts), [`packages/server/src/db/client.ts`](packages/server/src/db/client.ts), [`packages/shared/src/__tests__/router.test.ts`](packages/shared/src/__tests__/router.test.ts), [`SHARDING.md`](SHARDING.md).
- #### My explanation in my own words
  > *[To be completed by the author in their own words before final submission — explain why `team_id` was chosen, what stays in the Directory DB, and what happens if one team grows huge.]*

---

### 3.5 Optimistic Updates
- **Concept in simple language:** An optimistic update immediately shows the expected result in the UI as soon as the user taps a button — before the server responds — so the app feels instant. If the server rejects the request (for example due to a conflict or offline error), the app cleanly rolls back to the previous cached snapshot and shows an error.
- **Why Rota uses it:** Mobile users on cellular networks expect instant feedback when requesting or responding to shift swaps or toggling preferences. Rota snapshots the previous TanStack Query cache before applying optimistic swap updates (`applyOptimisticSwapMutationToCache`), rolls back on failure (`rollbackSwapCacheSnapshot`), and reconciles with authoritative server data via `invalidateSwapRelatedQueries` (`refetchType: 'all'`).
- **Implementation & test evidence:** [`packages/mobile/src/services/swapApi.ts`](packages/mobile/src/services/swapApi.ts), [`packages/mobile/src/screens/RequestSwapScreen.tsx`](packages/mobile/src/screens/RequestSwapScreen.tsx), [`packages/mobile/src/__tests__/shiftSwaps.test.ts`](packages/mobile/src/__tests__/shiftSwaps.test.ts).
- #### My explanation in my own words
  > *[To be completed by the author in their own words before final submission — explain how optimistic updates make mobile UX feel fast and why rollback + cache invalidation are essential.]*

---

## 4. Key Lessons & Areas Still Being Learned

---

## 5. Source Files & Tests Consulted

- **Documentation:** [`ARCHITECTURE.md`](ARCHITECTURE.md), [`STATE.md`](STATE.md), [`SECURITY.md`](SECURITY.md), [`SHARDING.md`](SHARDING.md), [`load-tests/REPORT.md`](load-tests/REPORT.md).
- **Server Source:** [`packages/server/src/modules/activity/activity.service.ts`](packages/server/src/modules/activity/activity.service.ts), [`packages/server/src/routes/shifts.ts`](packages/server/src/routes/shifts.ts), [`packages/server/src/middleware/auth.middleware.ts`](packages/server/src/middleware/auth.middleware.ts), [`packages/server/src/middleware/team.middleware.ts`](packages/server/src/middleware/team.middleware.ts), [`packages/server/src/middleware/rbac.middleware.ts`](packages/server/src/middleware/rbac.middleware.ts), [`packages/server/src/modules/auth/token.service.ts`](packages/server/src/modules/auth/token.service.ts), [`packages/server/src/modules/billing/billing.constants.ts`](packages/server/src/modules/billing/billing.constants.ts), [`packages/server/src/modules/billing/proration.engine.ts`](packages/server/src/modules/billing/proration.engine.ts), [`packages/server/src/modules/billing/webhook.security.ts`](packages/server/src/modules/billing/webhook.security.ts), [`packages/server/src/modules/billing/payment.processor.ts`](packages/server/src/modules/billing/payment.processor.ts), [`packages/server/src/modules/billing/provider-transaction-claim.service.ts`](packages/server/src/modules/billing/provider-transaction-claim.service.ts), [`packages/server/src/modules/settings/settings.service.ts`](packages/server/src/modules/settings/settings.service.ts), [`packages/server/src/modules/notifications/notification.service.ts`](packages/server/src/modules/notifications/notification.service.ts), [`packages/server/src/modules/notifications/outbox.recovery.ts`](packages/server/src/modules/notifications/outbox.recovery.ts).
- **Shared & Mobile Source:** [`packages/shared/src/router.ts`](packages/shared/src/router.ts), [`packages/mobile/src/services/swapApi.ts`](packages/mobile/src/services/swapApi.ts), [`packages/mobile/src/screens/RequestSwapScreen.tsx`](packages/mobile/src/screens/RequestSwapScreen.tsx).
- **Automated Tests:** [`activity.test.ts`](packages/server/src/__tests__/activity.test.ts), [`rbac.test.ts`](packages/server/src/__tests__/rbac.test.ts), [`shifts.test.ts`](packages/server/src/__tests__/shifts.test.ts), [`auth.test.ts`](packages/server/src/__tests__/auth.test.ts), [`settings.test.ts`](packages/server/src/__tests__/settings.test.ts), [`proration-ledger.test.ts`](packages/server/src/__tests__/proration-ledger.test.ts), [`billing-webhook.test.ts`](packages/server/src/__tests__/billing-webhook.test.ts), [`billing-phase2c-durable-claims.test.ts`](packages/server/src/__tests__/billing-phase2c-durable-claims.test.ts), [`live-concurrent-claims.integration.test.ts`](packages/server/src/__tests__/integration/live-concurrent-claims.integration.test.ts), [`router.test.ts`](packages/shared/src/__tests__/router.test.ts), [`quiet-hours.test.ts`](packages/server/src/__tests__/notifications/quiet-hours.test.ts), [`outbox-recovery.test.ts`](packages/server/src/__tests__/infra/outbox-recovery.test.ts), [`shiftSwaps.test.ts`](packages/mobile/src/__tests__/shiftSwaps.test.ts), [`settingsScreens.test.ts`](packages/mobile/src/__tests__/settingsScreens.test.ts).
