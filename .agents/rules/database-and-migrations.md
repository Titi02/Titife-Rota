# Database and Migrations Rules

**Authority:** PRD Sections 1.2, 7.3, 7.5, 9.9, 11, 20.2  
**Scope:** Applies to Prisma schema design, PostgreSQL configuration, database triggers, migrations, and connection pooling.

---

## 1. Multi-Prisma Schema Organization

- **Database Topology (`AR-69`, `NFR-019`):**
  - **Directory Database:** Holds global user identity and shard pointers (`User`, `AuthTokenFamily`, `PushDevice`, `TeamShardDirectory`).
  - **Team Shard Databases (Shard 0 & Shard 1):** Hold all team-isolated domain models:
    - `Team`, `TeamMembership`, `TeamInvite`
    - `Shift`, `ShiftAssignment`, `ShiftSwap`
    - `Subscription`, `BillingQuote`, `PaymentAttempt`, `BillingLedger`
    - `WebhookEvent`, `NotificationLog`, `AuditLog`
- **Schema Management:**
  - Directory and Shard models must be cleanly partitioned into separate Prisma schema configurations (`prisma/directory.prisma` and `prisma/shard.prisma`).
  - Migrations must be run and tested independently across both database schemas.

---

## 2. Connection Pooling & Resource Bounds (`AR-09`, `NFR-017`)

- **Pool Size Justification:**
  - Connection pool limits must be explicitly configured in the database connection string or Prisma client options.
  - Pool sizing must account for both HTTP request workers and concurrent BullMQ background workers without exhausting PostgreSQL `max_connections`.
  - Connection wait times must be monitored during load tests (`AR-17`).

---

## 3. Database Triggers & Ledger Immutability (`AR-54`, `NFR-013`)

- **PostgreSQL Append-Only Trigger:**
  - Every team shard database must install a PostgreSQL trigger on `BillingLedger` that rejects any `UPDATE`, `DELETE`, or `TRUNCATE` statement:
    ```sql
    CREATE OR REPLACE FUNCTION enforce_immutable_ledger()
    RETURNS TRIGGER AS $$
    BEGIN
      RAISE EXCEPTION 'BillingLedger rows are immutable and cannot be updated, deleted, or truncated.';
    END;
    $$ LANGUAGE plpgsql;

    CREATE TRIGGER trg_billing_ledger_immutable
    BEFORE UPDATE OR DELETE OR TRUNCATE ON "BillingLedger"
    FOR EACH STATEMENT EXECUTE FUNCTION enforce_immutable_ledger();
    ```
  - The application's database user role must also have `UPDATE` and `DELETE` permissions revoked on `BillingLedger`.
  - Both layers of defense must be proven by tests `T-LEDGER-01` through `T-LEDGER-03`.

---

## 4. Deletion Semantics & Referential Integrity

- **Soft Delete for Auditable Entities (`Section 20.2`):**
  - `Shift` records use soft delete via `deletedAt DateTime? @db.Timestamptz(3)`. Soft delete preserves historical references in shift swaps and activity feeds.
  - Hard deletes are strictly forbidden for shifts, team memberships, payments, and ledger entries.
- **Timestamp Conventions (`NFR-012`):**
  - All timestamps across all tables must be stored in UTC using PostgreSQL `timestamptz(3)` (millisecond precision).
