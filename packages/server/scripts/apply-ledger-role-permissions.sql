-- ============================================================================
-- Rota Shard Database: Restricted Application Role & Ledger Immutability Grants
-- Authority: PRD AR-54, NFR-013, Section 14 (T-LEDGER-01, T-LEDGER-02, T-LEDGER-03)
--
-- Purpose:
--   Enforce database-level least-privilege access for the runtime application
--   role (`rota_app`) on Shard 0 and Shard 1 so that even if application code
--   or an attacker attempts to mutate, truncate, alter, or disable triggers on
--   `"LedgerEntry"`, PostgreSQL rejects the operation at the permission layer
--   in addition to the existing immutability triggers.
--
-- Prerequisites:
--   1. Execute as the database / table owner (migration role), NEVER as `rota_app`.
--   2. Create `rota_app` beforehand in Neon Console (or local PostgreSQL):
--        CREATE ROLE rota_app LOGIN PASSWORD '<strong-secret-not-in-git>'
--          NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;
--   3. All Prisma migrations must already be applied so `"LedgerEntry"` and
--      `"LedgerEntry_seq_seq"` exist in schema `public`.
-- ============================================================================

BEGIN;

-- 1. Verify runtime role exists and cannot inherit elevated privileges
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rota_app') THEN
    RAISE EXCEPTION 'Role rota_app does not exist. Create rota_app first with LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT.';
  END IF;
END
$$;

ALTER ROLE rota_app NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT;

-- 2. Verify `"LedgerEntry"` is NOT owned by `rota_app` (table owners can bypass triggers/ALTER TABLE)
DO $$
DECLARE
  v_owner text;
BEGIN
  SELECT tableowner INTO v_owner
  FROM pg_tables
  WHERE schemaname = 'public' AND tablename = 'LedgerEntry';

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'Table public."LedgerEntry" does not exist. Apply shard migrations first.';
  END IF;

  IF v_owner = 'rota_app' THEN
    RAISE EXCEPTION 'Table public."LedgerEntry" must NOT be owned by rota_app. Reassign ownership to the migration owner role.';
  END IF;
END
$$;

-- 3. Grant baseline database and schema access (USAGE only, no CREATE on public)
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM rota_app;
GRANT USAGE ON SCHEMA public TO rota_app;

-- 4. Grant normal CRUD on mutable application tables and sequence usage
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO rota_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO rota_app;

-- 5. Lock down `"LedgerEntry"` to append-only (SELECT + INSERT only)
REVOKE ALL PRIVILEGES ON TABLE public."LedgerEntry" FROM PUBLIC;
REVOKE ALL PRIVILEGES ON TABLE public."LedgerEntry" FROM rota_app;

GRANT SELECT, INSERT ON TABLE public."LedgerEntry" TO rota_app;

-- Explicitly revoke destructive and DDL-adjacent privileges (defense in depth)
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public."LedgerEntry" FROM PUBLIC;
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public."LedgerEntry" FROM rota_app;

-- Ensure `"LedgerEntry"` sequence remains usable for INSERT auto-increment
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'LedgerEntry_seq_seq' AND c.relkind = 'S'
  ) THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public."LedgerEntry_seq_seq" TO rota_app';
  END IF;
END
$$;

-- 6. Default privileges for future migrations executed by the current migration owner role
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO rota_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO rota_app;

COMMIT;

-- ============================================================================
-- Verification Queries (run after COMMIT to confirm T-LEDGER-03 invariants)
-- ============================================================================
SELECT
  tablename,
  tableowner,
  (tableowner <> 'rota_app') AS owner_separated,
  has_table_privilege('rota_app', 'public."LedgerEntry"', 'SELECT') AS can_select,
  has_table_privilege('rota_app', 'public."LedgerEntry"', 'INSERT') AS can_insert,
  has_table_privilege('rota_app', 'public."LedgerEntry"', 'UPDATE') AS can_update,
  has_table_privilege('rota_app', 'public."LedgerEntry"', 'DELETE') AS can_delete,
  has_table_privilege('rota_app', 'public."LedgerEntry"', 'TRUNCATE') AS can_truncate,
  has_table_privilege('rota_app', 'public."LedgerEntry"', 'TRIGGER') AS can_trigger
FROM pg_tables
WHERE schemaname = 'public' AND tablename = 'LedgerEntry';
