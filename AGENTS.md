# Rota: Agent Instructions and Project Principles

This file governs all AI agent interactions and engineering workflows for **Rota**, a mobile shift-scheduling and seat-based billing application built for small teams (restaurants, clinics, retail stores).

**Authoritative Specification:** [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md)  
All work must align with the PRD. Do not invent requirements, add unapproved dependencies, or alter architecture without explicit user approval.

---

## 1. Locked Technology Stack

Every component must adhere to the locked stack defined in Section 1.2 of the PRD:

- **Mobile:** React Native with Expo, Android development build via EAS Build (`AR-01`, `AR-07`).
- **Backend:** Node.js with Express and TypeScript (`AR-02`).
- **Database:** PostgreSQL with Prisma (`AR-02`).
- **Cache, Rate Limits, Locks:** Redis (`AR-03`).
- **Background Processing:** BullMQ on Redis (`AR-04`).
- **Payments:** Flutterwave (API v3) in test mode (`AR-05`, `[OPEN-Q] OQ-02`).
- **Validation:** Zod on every server request (`AR-06`).
- **Client & Server State:** TanStack Query (`AR-32`), Zustand (`AR-33`), FlashList (`AR-28`).
- **Secure Storage:** `expo-secure-store` (`AR-38`). `AsyncStorage` must never hold auth tokens (`FR-006`).
- **Observability & Testing:** Sentry (`AR-16`), k6 (`AR-17`), Vitest/Jest (`Section 14`).

---

## 2. Non-Negotiable Core Invariants

1. **Integer Money Only (`NFR-011`, `AR-57`):**
   - Store and calculate all money as integer USD cents (`amountCents`).
   - Floating-point arithmetic is strictly prohibited in financial calculation.
   - Outgoing checkout amounts use integer division and modulo strings (`Math.trunc(cents / 100) + "." + String(cents % 100).padStart(2, '0')`).
   - Incoming webhook amounts are parsed via decimal-string decomposition.

2. **Zero-Trust Payments (`FR-089`, `FR-090`, `Section 9.10`):**
   - Neither client redirect URLs nor raw webhook payloads authorize plan activation or renewal.
   - Server-side verification via `GET /v3/transactions/{id}/verify` is mandatory before updating subscription status.
   - Invariants checked: status is `successful`, `tx_ref` matches, currency matches, and amount matches exactly.
   - Underpayment is rejected (`AMOUNT_MISMATCH_UNDERPAYMENT`).
   - Overpayment is rejected and held for review (`AMOUNT_MISMATCH_OVERPAYMENT`); excess money is never silently accepted.

3. **Event Deduplication vs. Transaction Idempotency:**
   - Webhook event deduplication keys on composite `providerEventId` (`${event}:${data.id}`) in `WebhookEvent`.
   - Transaction idempotency keys on `PaymentAttempt.providerReference` (`tx_ref`) with database row locks.

4. **Database Sharding & Connection Bounds (`AR-69`, `AR-09`, `NFR-017`, `NFR-019`):**
   - Team-scoped data routes across two PostgreSQL databases partitioned by `hash(team_id) % 2`.
   - Global directory holds users, auth credentials, and team routing pointers.
   - Read-your-own-writes pins reads to the primary database for 5 seconds after mutations (`AR-10`, `NFR-018`).

5. **Immutable Billing Ledger (`AR-54`, `NFR-013`):**
   - Append-only ledger enforced by PostgreSQL triggers rejecting `UPDATE`, `DELETE`, and `TRUNCATE`.
   - Subscription balance and state must be rebuildable by replaying ledger history.

6. **Zero Mobile Secrets (`NFR-010`):**
   - No payment secret keys (`FLW_SECRET_KEY`) or webhook secret hashes (`FLW_SECRET_HASH`) in client code.

7. **Confirmed 3-Day Grace Period (`BR-01`, `FR-100`):**
   - The subscription grace period is exactly 3 days upon payment failure before team restriction.

---

## 3. Status of Open Questions & Proposals

Agents must maintain strict boundaries between confirmed requirements, provisional baselines, and open questions:

- **Shift-Swap Model (`[OPEN-Q] OQ-08`):** Confirmed requirement is that staff submit swap requests and Managers approve or reject them (`AR-21`). The exchange model (one-way takeover vs. two-way trade) is **unresolved**. The one-way colleague-acceptance sequence is a **provisional working baseline** only; do not lock it in as an immutable constraint.
- **Payment Currency & Recurring Debits (`[OPEN-Q] OQ-02`):** Catalogue prices remain integer USD cents. Test currency support and recurring charges via saved tokens (`/v3/tokenized-charges`) remain **unresolved** until verified in Phase P0. Fallback is hosted checkout.
- **Hosting Provider (`[OPEN-Q] OQ-01`):** Render, Railway, and Fly.io are unverified candidates; selection is deferred to Phase P0.
- **Owner/Manager Seat Occupancy (`[OPEN-Q] OQ-06`):** Open question; maintain configurable counting logic (`OWNER_COUNTS_AS_SEAT`).
- **Brand-New Team Onboarding (`[OPEN-Q] OQ-07`):** Open question; default is restriction to billing screens until first payment.

---

## 4. Phased Roadmap Governance

Development proceeds strictly in dependency order from Phase P0 to P12:
- **P0:** Provider Verification and Sandbox Provisioning
- **P1:** Backend Foundation (PostgreSQL, Sharding, Pooling, RYW, Prisma)
- **P2:** Cache, Rate Limiting, BullMQ Workers, Idempotency Framework
- **P3:** Auth, Team, Roles, and Seats
- **P4:** Shift Management and Paginated Feed
- **P5:** Mobile Foundation (Expo, Navigation, SecureStore, TanStack Query)
- **P6:** Shift Swaps (Approval workflow, state machine)
- **P7:** Push Notifications and User Settings
- **P8:** Flutterwave v3 Billing, Subscriptions, Proration, and Immutable Ledger
- **P9:** Mobile Screens for Billing, Swaps, Shifts, and Settings
- **P10:** Load Testing (k6) and Performance Optimization
- **P11:** Security Audit, Access Control Verification, and Error Tracking (Sentry)
- **P12:** Final Review, Documentation, and Submission Packaging

Never skip phases or advance without satisfying the phase exit criteria and capturing verification evidence mapped to Section 22.

---

## 5. Rules and Skills Navigation

Detailed guidelines and runbooks reside in `.agents/`:

### Rules (`.agents/rules/`)
- [`backend-architecture.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/backend-architecture.md): Express REST APIs, TypeScript, Zod, dual-database routing, BullMQ.
- [`mobile-architecture.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/mobile-architecture.md): React Native, Expo, TanStack Query, Zustand, SecureStore, offline cache.
- [`financial-integrity.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/financial-integrity.md): Integer cents, Flutterwave v3 invariants, ledger triggers, 3-day grace.
- [`security-and-access.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/security-and-access.md): Argon2id, token rotation, timing-safe hash, RBAC, zero client secrets.
- [`database-and-migrations.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/database-and-migrations.md): Dual Prisma schemas, pooling bounds, ledger triggers, soft deletes.
- [`testing-and-quality.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/testing-and-quality.md): Test standards, Vitest/Jest, PRD test IDs (`T-xxx`), zero test skips.
- [`workflow-and-documentation.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/rules/workflow-and-documentation.md): Phased roadmap gating, evidence collection, open question discipline.

### Skills (`.agents/skills/`)
- [`flutterwave-v3-checkout`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/skills/flutterwave-v3-checkout/SKILL.md): Hosted checkout, webhook verification, server verification & sweeper.
- [`database-sharding-prisma`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/skills/database-sharding-prisma/SKILL.md): Dual-shard migrations, shard routing hash & trigger tests.
- [`proration-and-ledger-engine`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/skills/proration-and-ledger-engine/SKILL.md): Pure integer proration calculation & ledger replay tests.
- [`authorization-audit`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/skills/authorization-audit/SKILL.md): Verifying 35 endpoints across Owner, Manager, Staff, and cross-team boundaries.
- [`test-and-verify-phase`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/skills/test-and-verify-phase/SKILL.md): Phase gate checklists, test runner & evidence compilation.
- [`background-jobs-and-notifications`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/skills/background-jobs-and-notifications/SKILL.md): BullMQ retries, DLQ, quiet-hours delays, and push receipts.
- [`load-testing-and-caching`](file:///c:/Users/USER/Desktop/Titife%20Rota/.agents/skills/load-testing-and-caching/SKILL.md): k6 load testing, connection pool metrics, Redis cache & rate limits.
