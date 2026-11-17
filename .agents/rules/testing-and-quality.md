# Testing and Quality Rules

**Authority:** PRD Sections 7.4, 14, 16, 22  
**Scope:** Applies to all automated tests, unit suites, integration suites, load tests, and verification reports.

---

## 1. Testing Philosophy & Frameworks

- **Unit & Integration:** Vitest or Jest (`Section 14.1`).
- **Load & Concurrency Testing:** k6 (`AR-17`, `Section 16`).
- **Zero Skips on Safety Invariants:** Tests covering financial calculations, payment verification, authorization barriers, concurrency locks, and ledger immutability must never be commented out, skipped (`it.skip`), or bypassed with lenient assertions.
- **Verification Rule:** Never claim a test has passed without executing the test runner command and inspecting the actual terminal output and exit code.

---

## 2. Test ID Traceability (`T-xxx`)

Every test suite must explicitly map to the test IDs defined in PRD Section 14:

- **Authentication (`T-AUTH-01` to `T-AUTH-05`):** Argon2id hashing, token expiry, token family rotation, refresh reuse revocation.
- **Authorization & Isolation (`T-ISO-01` to `T-ISO-10`):** Role enforcement across Owner/Manager/Staff, cross-tenant boundary blocking, shard routing hashing.
- **Shift Swaps (`T-SWAP-01` to `T-SWAP-06`):** Request submission, colleague accept/decline, Manager approval/rejection (`AR-21`), status transitions.
- **Push & Notifications (`T-NOTIF-01` to `T-NOTIF-13`):** Category switches, recipient quiet-hours delay calculation (`T-NOTIF-01`), 2-hour urgent shift bypass (`T-NOTIF-04`), invalid token cleanup.
- **Flutterwave Payments (`T-PAY-01` to `T-PAY-09`):**
  - `T-PAY-01`: Valid transaction verification activates plan.
  - `T-PAY-02`: Underpayment is rejected (`AMOUNT_MISMATCH_UNDERPAYMENT`).
  - `T-PAY-07`: Overpayment is rejected and flagged for review (`AMOUNT_MISMATCH_OVERPAYMENT`).
  - `T-PAY-08`: Currency or `tx_ref` mismatch is rejected.
  - `T-PAY-09`: Distinct webhook events on the same transaction are preserved via composite deduplication.
- **Webhooks (`T-WH-01` to `T-WH-07`):** Timing-safe `verif-hash` validation, invalid signature rejection, composite event deduplication.
- **Ledger Immutability (`T-LEDGER-01` to `T-LEDGER-06`):** Database triggers blocking `UPDATE`, `DELETE`, and `TRUNCATE`, ledger balance replay.
- **Proration & Quotes (`T-PRO-01` to `T-PRO-19`):** Pure integer proration calculations across upgrade, downgrade, seat addition/subtraction, and month-end dates (28, 29, 30, 31).
- **Grace Period (`T-GRACE-01` to `T-GRACE-05`):** 3-day grace period progression, daily warnings, restriction enforcement.

---

## 3. Pure Function Isolation & Mocking Strategy

- **Pure Business Logic:** Proration math, quiet-hours time-window calculations, shard hashing, and ledger replay must be isolated as pure, deterministic TypeScript functions tested with unit tests without external database or network dependencies.
- **External Mocking:** Flutterwave API calls, Resend email dispatch, and Expo push notifications must use strict mock adapters during automated tests, returning deterministic responses for success and failure scenarios.
