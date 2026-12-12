/**
 * Isolated PostgreSQL Ledger Immutability & Role-Permission Live Tests
 * Authority: PRD AR-54, NFR-013, Section 14 (T-LEDGER-01, T-LEDGER-02, T-LEDGER-03)
 *
 * GATED: Runs ONLY when `RUN_LIVE_LEDGER_TESTS=true` and fail-closed local
 * disposable database URLs are provided:
 *   - TEST_SHARD_0_ADMIN_URL (table-owner / migration role on local disposable DB)
 *   - TEST_SHARD_0_APP_URL   (restricted `rota_app` role on the same local disposable DB)
 *
 * Tests trigger enforcement (as owner) SEPARATELY from role-based privilege
 * enforcement (as `rota_app`). Never connects to Neon, Render, or dev DBs.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const SHOULD_RUN = process.env.RUN_LIVE_LEDGER_TESTS === 'true';

const FORBIDDEN_DB_NAMES = new Set([
  'rota_directory',
  'rota_shard_0',
  'rota_shard_1',
  'neondb',
  'postgres',
]);

/**
 * Split a multi-statement SQL script into individual statements.
 * PostgreSQL's extended query protocol (used by Prisma `$executeRawUnsafe`)
 * rejects multiple commands in one statement, so the permission script must be
 * applied one statement at a time. Dollar-quoted `DO $$ ... $$` blocks and
 * comments are handled so their internal semicolons are not treated as
 * statement terminators.
 */
function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let i = 0;
  let inSingleQuote = false;
  let dollarTag: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') inLineComment = false;
      i += 1;
      continue;
    }

    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += next;
        i += 2;
        inBlockComment = false;
        continue;
      }
      i += 1;
      continue;
    }

    if (dollarTag) {
      if (sql.startsWith(dollarTag, i)) {
        current += dollarTag;
        i += dollarTag.length;
        dollarTag = null;
        continue;
      }
      current += ch;
      i += 1;
      continue;
    }

    if (inSingleQuote) {
      current += ch;
      if (ch === "'") {
        if (next === "'") {
          current += next;
          i += 2;
          continue;
        }
        inSingleQuote = false;
      }
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      current += ch + next;
      i += 2;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      current += ch + next;
      i += 2;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      current += ch;
      i += 1;
      continue;
    }

    if (ch === '$') {
      const match = /^\$[A-Za-z0-9_]*\$/.exec(sql.slice(i));
      if (match) {
        dollarTag = match[0];
        current += dollarTag;
        i += dollarTag.length;
        continue;
      }
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

function stripSqlComments(statement: string): string {
  return statement
    .replace(/--[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .trim();
}

function assertSafeLocalDisposableDbUrl(label: string, rawUrl: string | undefined): URL {
  if (!rawUrl) {
    throw new Error(`[SAFETY] ${label} must be set when RUN_LIVE_LEDGER_TESTS=true.`);
  }
  const parsed = new URL(rawUrl);
  const host = parsed.hostname.toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1') {
    throw new Error(
      `[SAFETY] Refusing to run live ledger tests against non-local host "${host}" in ${label}.`
    );
  }
  const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();
  if (!dbName || FORBIDDEN_DB_NAMES.has(dbName) || !dbName.includes('test')) {
    throw new Error(
      `[SAFETY] Refusing to run live ledger tests against database "${dbName}" in ${label}. Must be a disposable *test* database.`
    );
  }
  return parsed;
}

describe.skipIf(!SHOULD_RUN)('Live PostgreSQL Ledger Immutability & Role Permissions (T-LEDGER-01/02/03)', () => {
  let adminClient: ShardPrismaClient;
  let appClient: ShardPrismaClient;
  let testTeamId: string;
  let testSubId: string;
  let insertedEntryId: string;

  beforeAll(async () => {
    const adminUrl = process.env.TEST_SHARD_0_ADMIN_URL;
    const appUrl = process.env.TEST_SHARD_0_APP_URL;

    const parsedAdmin = assertSafeLocalDisposableDbUrl('TEST_SHARD_0_ADMIN_URL', adminUrl);
    const parsedApp = assertSafeLocalDisposableDbUrl('TEST_SHARD_0_APP_URL', appUrl);

    if (parsedAdmin.pathname !== parsedApp.pathname) {
      throw new Error('[SAFETY] TEST_SHARD_0_ADMIN_URL and TEST_SHARD_0_APP_URL must target the same disposable test database.');
    }

    adminClient = new ShardPrismaClient({ datasources: { db: { url: adminUrl } } });
    appClient = new ShardPrismaClient({ datasources: { db: { url: appUrl } } });

    await adminClient.$connect();
    await appClient.$connect();

    // Ensure the permission script is applied by admin before testing role restrictions
    const sqlPath = path.resolve(__dirname, '../../../scripts/apply-ledger-role-permissions.sql');
    const sqlContent = fs.readFileSync(sqlPath, 'utf8');
    // Execute statements up to COMMIT (excluding the trailing verification SELECT)
    const applyBlock = sqlContent.split('COMMIT;')[0] + 'COMMIT;';
    const permissionStatements = splitSqlStatements(applyBlock).filter((statement) => {
      const normalized = stripSqlComments(statement);
      if (!normalized) return false;
      // BEGIN/COMMIT are supplied by the interactive transaction below.
      return !/^(BEGIN|COMMIT)$/i.test(normalized);
    });
    await adminClient.$transaction(
      async (tx) => {
        for (const statement of permissionStatements) {
          await tx.$executeRawUnsafe(statement);
        }
      },
      { timeout: 120000 }
    );

    // Seed an isolated test team and subscription for ledger rows
    testTeamId = crypto.randomUUID();
    testSubId = crypto.randomUUID();

    await adminClient.team.create({
      data: {
        id: testTeamId,
        name: 'Ledger Immutability Test Team',
        ownerUserId: crypto.randomUUID(),
      },
    });

    await adminClient.subscription.create({
      data: {
        id: testSubId,
        teamId: testTeamId,
        status: 'ACTIVE',
        planTier: 'STARTER',
        extraSeats: 0,
        billingAnchorDay: 1,
      },
    });
  });

  afterAll(async () => {
    if (adminClient) {
      await adminClient.$disconnect();
    }
    if (appClient) {
      await appClient.$disconnect();
    }
  });

  it('T-LEDGER-03a: rota_app can INSERT and SELECT legitimate LedgerEntry rows', async () => {
    const entry = await appClient.ledgerEntry.create({
      data: {
        teamId: testTeamId,
        subscriptionId: testSubId,
        kind: 'PRORATION_CREDIT',
        amountCents: 0,
        creditDeltaCents: 1000,
        planTier: 'STARTER',
        extraSeats: 0,
        effectiveAt: new Date(),
        sourceEventId: `live_ledger_test:${crypto.randomUUID()}`,
        note: 'T-LEDGER-03 legitimate insert',
      },
    });

    insertedEntryId = entry.id;
    expect(entry.id).toBeTruthy();

    const fetched = await appClient.ledgerEntry.findUnique({ where: { id: insertedEntryId } });
    expect(fetched).not.toBeNull();
    expect(fetched?.creditDeltaCents).toBe(1000);
  });

  it('T-LEDGER-01: UPDATE on LedgerEntry is rejected by trigger (owner) AND by privilege (rota_app)', async () => {
    expect(insertedEntryId).toBeTruthy();

    // 1. Trigger enforcement as table owner
    await expect(
      adminClient.$executeRawUnsafe(
        `UPDATE "LedgerEntry" SET "note" = 'tampered-by-owner' WHERE "id" = '${insertedEntryId}'`
      )
    ).rejects.toThrow();

    // 2. Role privilege enforcement as restricted rota_app
    await expect(
      appClient.$executeRawUnsafe(
        `UPDATE "LedgerEntry" SET "note" = 'tampered-by-app' WHERE "id" = '${insertedEntryId}'`
      )
    ).rejects.toThrow(/permission denied/i);
  });

  it('T-LEDGER-02: DELETE and TRUNCATE on LedgerEntry are rejected by trigger (owner) AND by privilege (rota_app)', async () => {
    expect(insertedEntryId).toBeTruthy();

    // 1. DELETE rejected by trigger (owner)
    await expect(
      adminClient.$executeRawUnsafe(
        `DELETE FROM "LedgerEntry" WHERE "id" = '${insertedEntryId}'`
      )
    ).rejects.toThrow();

    // 2. DELETE rejected by role privilege (rota_app)
    await expect(
      appClient.$executeRawUnsafe(
        `DELETE FROM "LedgerEntry" WHERE "id" = '${insertedEntryId}'`
      )
    ).rejects.toThrow(/permission denied/i);

    // 3. TRUNCATE rejected by trigger (owner)
    await expect(
      adminClient.$executeRawUnsafe(`TRUNCATE TABLE "LedgerEntry"`)
    ).rejects.toThrow();

    // 4. TRUNCATE rejected by role privilege (rota_app)
    await expect(
      appClient.$executeRawUnsafe(`TRUNCATE TABLE "LedgerEntry"`)
    ).rejects.toThrow(/permission denied/i);
  });

  it('T-LEDGER-03b: rota_app cannot disable triggers, alter LedgerEntry, or inherit owner privileges', async () => {
    // 1. Cannot disable triggers or alter table
    await expect(
      appClient.$executeRawUnsafe(`ALTER TABLE "LedgerEntry" DISABLE TRIGGER ALL`)
    ).rejects.toThrow(/must be owner|permission denied/i);

    // 2. Catalog verification of role flags, table ownership, and privileges
    const [privs] = await adminClient.$queryRawUnsafe<
      Array<{
        tableowner: string;
        can_select: boolean;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
        can_truncate: boolean;
        can_trigger: boolean;
      }>
    >(`
      SELECT
        tableowner,
        has_table_privilege('rota_app', 'public."LedgerEntry"', 'SELECT') AS can_select,
        has_table_privilege('rota_app', 'public."LedgerEntry"', 'INSERT') AS can_insert,
        has_table_privilege('rota_app', 'public."LedgerEntry"', 'UPDATE') AS can_update,
        has_table_privilege('rota_app', 'public."LedgerEntry"', 'DELETE') AS can_delete,
        has_table_privilege('rota_app', 'public."LedgerEntry"', 'TRUNCATE') AS can_truncate,
        has_table_privilege('rota_app', 'public."LedgerEntry"', 'TRIGGER') AS can_trigger
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename = 'LedgerEntry'
    `);

    expect(privs.tableowner).not.toBe('rota_app');
    expect(privs.can_select).toBe(true);
    expect(privs.can_insert).toBe(true);
    expect(privs.can_update).toBe(false);
    expect(privs.can_delete).toBe(false);
    expect(privs.can_truncate).toBe(false);
    expect(privs.can_trigger).toBe(false);

    const [roleFlags] = await adminClient.$queryRawUnsafe<
      Array<{ rolsuper: boolean; rolcreatedb: boolean; rolcreaterole: boolean; rolinherit: boolean }>
    >(`
      SELECT rolsuper, rolcreatedb, rolcreaterole, rolinherit
      FROM pg_roles
      WHERE rolname = 'rota_app'
    `);

    expect(roleFlags.rolsuper).toBe(false);
    expect(roleFlags.rolcreatedb).toBe(false);
    expect(roleFlags.rolcreaterole).toBe(false);
    expect(roleFlags.rolinherit).toBe(false);
  });
});
