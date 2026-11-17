# Backend Architecture Rules

**Authority:** PRD Sections 1.2, 5, 6, 7, 10, 11  
**Scope:** Applies to all Node.js, Express, TypeScript, routing, queuing, and middleware code.

---

## 1. Technology Boundaries & Request Lifecycle

- **Stack:** Node.js, Express, TypeScript (`AR-02`).
- **Validation:** Every request payload and query parameter must be validated with Zod schemas (`AR-06`). Invalid payloads return `400 BAD_REQUEST` with field-level issues.
- **Request Tracing:** Every HTTP request receives a unique `x-request-id` generated at the gateway, included in all structured logs and propagated to downstream background jobs.
- **Error Handling:** Standardized error responses using domain error codes (e.g., `EMAIL_UNAVAILABLE`, `SEAT_LIMIT_EXCEEDED`, `AMOUNT_MISMATCH_UNDERPAYMENT`). Stack traces and internal database errors must never leak in production responses (`AR-16`).

---

## 2. Dual-Shard Database Routing

- **Partitioning Model (`AR-69`, `NFR-019`):**
  - Application routes team-scoped requests across two PostgreSQL instances: Shard 0 and Shard 1.
  - Partition formula: `Math.abs(hash(teamId)) % 2`. The hash function must be deterministic, consistent across restarts, and well-distributed.
  - Team-scoped entities (`Team`, `TeamMembership`, `Shift`, `ShiftSwap`, `Subscription`, `BillingQuote`, `BillingLedger`, `PaymentAttempt`, `AuditLog`) reside on their designated shard.
  - Non-sharded entities (`User`, `AuthTokenFamily`, `PushDevice`, `TeamShardDirectory`) reside in the global directory database.
- **Cross-Shard Isolation:** Transactions must not span across shards. Cross-database synchronization (e.g. updating user directory and team shard) must be sequenced and idempotent.

---

## 3. Read-Your-Own-Writes (RYW)

- **Primary Pinning (`AR-10`, `NFR-018`):**
  - When database replication is active, all writes target the primary instance.
  - After a mutation write on a user session, all reads from that session must be pinned to the primary database for a 5-second window (`RYW_WINDOW_MS = 5000`) before routing to replicas.
  - Pinning state is tracked per user/session in Redis with automatic TTL expiry.

---

## 4. Asynchronous Processing & Queue Topology

- **Queue Framework:** BullMQ on Redis (`AR-04`).
- **Job Decoupling (`FR-113`):** Heavy operations (push notifications, email delivery, billing webhooks, payment reconciliation, quiet-hours delays) must run in background jobs, never blocking HTTP response handlers.
- **Queue Structure:**
  - `notifications`: Push and email dispatch, respecting user timezone quiet hours (`AR-64`, `AR-68`).
  - `billing-sweeper`: Reconciling pending payments via `verify_by_reference`.
  - `subscription-lifecycle`: Processing grace period transitions and renewals.
- **Reliability & Idempotency (`AR-14`, `NFR-014`, `NFR-016`):**
  - All jobs must specify exponential backoff with jitter and max retry limits.
  - Failed jobs after exhausted retries move to a dead-letter failed list with logged diagnostics (`AR-14`).
  - Jobs must be idempotent, keyed on deterministic job IDs (e.g., `${teamId}:${period}:${action}`).
