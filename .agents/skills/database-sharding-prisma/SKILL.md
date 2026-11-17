---
name: database-sharding-prisma
description: >-
  Operational runbook for dual-database PostgreSQL sharding and Prisma schema management.
  Use when applying database migrations, validating shard routing hashing logic,
  verifying database immutability triggers, and testing cross-shard isolation.
---

# Database Sharding and Prisma Management Skill

This skill provides step-by-step procedures for managing Rota's dual-shard PostgreSQL architecture using Prisma.

---

## 1. Dual Prisma Schema Architecture

Rota separates global directory data from team-scoped tenant data:
- **Directory Schema (`prisma/directory.prisma`):**
  - Manages `User`, `AuthTokenFamily`, `PushDevice`, `TeamShardDirectory`.
  - Database URL: `DIRECTORY_DATABASE_URL`.
- **Shard Schema (`prisma/shard.prisma`):**
  - Manages `Team`, `TeamMembership`, `Shift`, `ShiftSwap`, `Subscription`, `BillingQuote`, `PaymentAttempt`, `BillingLedger`, `WebhookEvent`.
  - Database URLs: `SHARD_0_DATABASE_URL` and `SHARD_1_DATABASE_URL`.

---

## 2. Migration Execution Procedure

### Running Migrations on the Global Directory
```bash
npx prisma migrate dev --schema=prisma/directory.prisma --name <migration_name>
```

### Running Migrations Across Both Shards
When a schema change affects team-scoped tables, migrations must be applied to both Shard 0 and Shard 1:
```bash
# Apply to Shard 0
DATABASE_URL=$SHARD_0_DATABASE_URL npx prisma migrate deploy --schema=prisma/shard.prisma

# Apply to Shard 1
DATABASE_URL=$SHARD_1_DATABASE_URL npx prisma migrate deploy --schema=prisma/shard.prisma
```

---

## 3. Shard Hashing & Routing Verification (`AR-69`, `NFR-019`)

### Routing Function Verification
1. Ensure the hashing algorithm is deterministic and returns integer `0` or `1`:
   ```typescript
   export function getShardForTeam(teamId: string): 0 | 1 {
     let hash = 0;
     for (let i = 0; i < teamId.length; i++) {
       hash = (hash << 5) - hash + teamId.charCodeAt(i);
       hash |= 0;
     }
     return (Math.abs(hash) % 2) as 0 | 1;
   }
   ```
2. Test distribution uniformity with a test suite hashing 1,000 synthetic team UUIDs.
3. Verify that requests for `teamA` on Shard 0 never touch the connection pool of Shard 1 (`T-ISO-10`).

---

## 4. Immutable Ledger Trigger Installation & Testing (`NFR-013`)

### Trigger Verification (`T-LEDGER-01` to `T-LEDGER-03`)
1. Apply the SQL trigger definition in a custom Prisma migration:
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
2. Verify via integration tests:
   - Attempting `UPDATE "BillingLedger"` raises a database error (`T-LEDGER-01`).
   - Attempting `DELETE FROM "BillingLedger"` raises a database error (`T-LEDGER-02`).
   - Attempting `TRUNCATE "BillingLedger"` raises a database error (`T-LEDGER-03`).
