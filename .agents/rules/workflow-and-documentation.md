# Workflow and Documentation Rules

**Authority:** PRD Sections 1.3, 17, 18, 19, 21, 22  
**Scope:** Applies to development progression, phase governance, open question boundaries, and evidence collection.

---

## 1. Phased Roadmap Discipline (P0 to P12)

- **Dependency Order:** Implementation must follow the phased sequence defined in PRD Section 19:
  - `P0`: Provider Verification and Sandbox Provisioning
  - `P1`: Backend Foundation (PostgreSQL, Sharding, Pooling, RYW, Prisma)
  - `P2`: Cache, Rate Limiting, BullMQ Workers, Idempotency Framework
  - `P3`: Auth, Team, Roles, and Seats
  - `P4`: Shift Management and Paginated Feed
  - `P5`: Mobile Foundation (Expo, Navigation, SecureStore, TanStack Query)
  - `P6`: Shift Swaps (Approval workflow, state machine)
  - `P7`: Push Notifications and User Settings
  - `P8`: Flutterwave v3 Billing, Subscriptions, Proration, and Immutable Ledger
  - `P9`: Mobile Screens for Billing, Swaps, Shifts, and Settings
  - `P10`: Load Testing (k6) and Performance Optimization
  - `P11`: Security Audit, Access Control Verification, and Error Tracking (Sentry)
  - `P12`: Final Review, Documentation, and Submission Packaging
- **Phase Exit Gates:** Never advance to a subsequent phase until all deliverables and verification tests (`T-xxx`) for the current phase have run and passed cleanly.

---

## 2. Requirement Status & Open Decision Boundaries

Agents must maintain absolute clarity regarding the status of all PRD items:

- **Confirmed Requirements:**
  - Staff submit swap requests, and Managers approve or reject them (`AR-21`).
  - Subscription grace period is exactly 3 days upon payment failure (`BR-01`, `FR-100`).
  - All financial logic uses integer USD cents (`amountCents`); zero floating-point math (`NFR-011`).
  - Zero-trust server-side transaction verification (`GET /v3/transactions/{id}/verify`) with under/overpayment safeguards.
  - Database sharding across two PostgreSQL instances partitioned by `hash(team_id) % 2` (`AR-69`).
  - Connection pooling with documented and measured pool sizing (`AR-09`, `NFR-017`).
  - Read-your-own-writes 5-second primary pinning (`AR-10`, `NFR-018`).
  - Immutable billing ledger enforced by database trigger (`AR-54`, `NFR-013`).
  - Load testing using k6 with documented performance targets (`AR-17`).

- **Unresolved Open Questions (Do Not Silently Decide):**
  - **`OQ-08` (Shift-Swap Model):** Whether swaps are structured as one-way takeovers or two-way trades is undecided. The one-way colleague-acceptance sequence is a provisional baseline only; architecture must remain adaptable to two-way trades if confirmed.
  - **`OQ-02` (Currency & Recurring Debits):** Test account currency and recurring charges on saved tokens (`/v3/tokenized-charges`) remain unverified until Phase P0. Fallback is hosted checkout.
  - **`OQ-01` (Hosting):** Managed hosting provider selection (Render, Railway, Fly.io) remains unselected until Phase P0 verification.
  - **`OQ-06` (Seat Occupancy):** Owner/Manager seat counting logic remains an open question.
  - **`OQ-07` (Pre-payment State):** Brand-new team restriction before first payment remains an open question.

---

## 3. Evidence Collection & Traceability

- **Evidence Integrity (`Section 17`, `Section 22`):**
  - All test runs, load test results, and security audits must generate timestamped evidence artifacts.
  - Every requirement in Section 22 must map to passing test runs or concrete file artifacts.
  - Never fabricate or assume evidence exists.
