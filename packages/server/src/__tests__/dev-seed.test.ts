import { describe, it, expect, beforeEach } from 'vitest';
import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import {
  assertDevSeedEnvironmentSafe,
  assertDevWriteAuthorized,
  cleanupDevActiveTeam,
  DEV_QA_OWNER_USER_ID,
  DEV_QA_SUBSCRIPTION_ID,
  DEV_QA_TEAM_ID,
  DEV_QA_TEAM_NAME,
  DEV_QA_USERS,
  DevSeedCollisionError,
  DevSeedEnvInput,
  DevSeedSafetyError,
  previewDevActiveTeamCleanup,
  seedDevActiveTeam,
} from '../db/devSeed.js';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { parseDevSeedCliArgs, isCliMainModule } from '../../scripts/dev-seed.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { TeamsService } from '../modules/teams/teams.service.js';
import { verifyPassword } from '../modules/auth/password.service.js';

function createScopedInMemoryEnv() {
  const dirUsers = new Map<string, any>();
  const dirSettings = new Map<string, any>();
  const dirUserTeams = new Map<string, any>();
  const dirRefreshTokens = new Map<string, any>();
  const dirPasswordResetTokens = new Map<string, any>();
  const dirDevices = new Map<string, any>();

  const directoryPrisma: any = {
    async $transaction(fn: any) {
      const snapUsers = new Map(Array.from(dirUsers.entries(), ([k, v]) => [k, { ...v }]));
      const snapSettings = new Map(Array.from(dirSettings.entries(), ([k, v]) => [k, { ...v }]));
      const snapUserTeams = new Map(Array.from(dirUserTeams.entries(), ([k, v]) => [k, { ...v }]));
      try {
        return await fn(directoryPrisma);
      } catch (err) {
        dirUsers.clear();
        for (const [k, v] of snapUsers.entries()) dirUsers.set(k, v);
        dirSettings.clear();
        for (const [k, v] of snapSettings.entries()) dirSettings.set(k, v);
        dirUserTeams.clear();
        for (const [k, v] of snapUserTeams.entries()) dirUserTeams.set(k, v);
        throw err;
      }
    },
    user: {
      async findUnique({ where }: any) {
        if (where.id) return dirUsers.get(where.id) ?? null;
        if (where.email) {
          for (const u of dirUsers.values()) {
            if (u.email === where.email) return u;
          }
        }
        return null;
      },
      async create({ data }: any) {
        const record = { createdAt: new Date(), updatedAt: new Date(), authEpoch: 0, ...data };
        dirUsers.set(record.id, record);
        return record;
      },
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [id, u] of dirUsers.entries()) {
          if (where.id && u.id !== where.id) continue;
          if (where.email && u.email !== where.email) continue;
          dirUsers.delete(id);
          count++;
        }
        return { count };
      },
    },
    userSettings: {
      async findUnique({ where }: any) {
        return dirSettings.get(where.userId) ?? null;
      },
      async upsert({ where, create, update }: any) {
        const existing = dirSettings.get(where.userId);
        const rec = existing ? { ...existing, ...update } : { ...create };
        dirSettings.set(where.userId, rec);
        return rec;
      },
      async count({ where }: any) {
        let c = 0;
        for (const s of dirSettings.values()) {
          if (!where?.userId || s.userId === where.userId) c++;
        }
        return c;
      },
    },
    userTeam: {
      async findMany({ where }: any) {
        const res: any[] = [];
        for (const ut of dirUserTeams.values()) {
          if (where?.userId && ut.userId !== where.userId) continue;
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          res.push(ut);
        }
        return res;
      },
      async count({ where }: any) {
        let c = 0;
        for (const ut of dirUserTeams.values()) {
          if (where?.userId && ut.userId !== where.userId) continue;
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          c++;
        }
        return c;
      },
      async create({ data }: any) {
        const key = `${data.userId}:${data.teamId}`;
        const rec = { createdAt: new Date(), ...data };
        dirUserTeams.set(key, rec);
        return rec;
      },
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [key, ut] of dirUserTeams.entries()) {
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          if (where?.userId?.in && !where.userId.in.includes(ut.userId)) continue;
          dirUserTeams.delete(key);
          count++;
        }
        return { count };
      },
    },
    refreshToken: {
      async create({ data }: any) {
        const id = data.id || `rt-${dirRefreshTokens.size + 1}`;
        const rec = { id, createdAt: new Date(), usedAt: null, revokedAt: null, ...data };
        dirRefreshTokens.set(id, rec);
        return rec;
      },
      async count({ where }: any) {
        let c = 0;
        for (const t of dirRefreshTokens.values()) {
          if (!where?.userId || t.userId === where.userId) c++;
        }
        return c;
      },
    },
    passwordResetToken: {
      async count({ where }: any) {
        let c = 0;
        for (const t of dirPasswordResetTokens.values()) {
          if (!where?.userId || t.userId === where.userId) c++;
        }
        return c;
      },
    },
    device: {
      async count({ where }: any) {
        let c = 0;
        for (const d of dirDevices.values()) {
          if (!where?.userId || d.userId === where.userId) c++;
        }
        return c;
      },
    },
  };

  function createShardStore() {
    const plans = new Map<string, any>();
    const teams = new Map<string, any>();
    const memberships = new Map<string, any>();
    const subscriptions = new Map<string, any>();
    const shifts = new Map<string, any>();
    const activityRecords = new Map<string, any>();
    const swapRequests = new Map<string, any>();
    const invites = new Map<string, any>();
    const notificationLogs = new Map<string, any>();
    const billingQuotes = new Map<string, any>();
    const paymentAttempts = new Map<string, any>();
    const idempotencyRecords = new Map<string, any>();
    const ledgerEntries = new Map<string, any>();

    const wrapCollection = (map: Map<string, any>) => ({
      async findMany({ where }: any) {
        const list: any[] = [];
        for (const item of map.values()) {
          if (where?.teamId && item.teamId !== where.teamId) continue;
          list.push(item);
        }
        return list;
      },
      async count({ where }: any) {
        let c = 0;
        for (const item of map.values()) {
          if (where?.teamId && item.teamId !== where.teamId) continue;
          c++;
        }
        return c;
      },
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [k, item] of map.entries()) {
          if (where?.teamId && item.teamId !== where.teamId) continue;
          if (where?.id && item.id !== where.id) continue;
          map.delete(k);
          count++;
        }
        return { count };
      },
    });

    const shardPrisma: any = {
      async $transaction(fn: any) {
        return fn(shardPrisma);
      },
      plan: {
        async upsert({ where, create, update }: any) {
          const existing = plans.get(where.tier);
          const rec = existing ? { ...existing, ...update } : { ...create };
          plans.set(where.tier, rec);
          return rec;
        },
      },
      team: {
        async findUnique({ where }: any) {
          return teams.get(where.id) ?? null;
        },
        async create({ data }: any) {
          const rec = { createdAt: new Date(), updatedAt: new Date(), ...data };
          teams.set(rec.id, rec);
          return rec;
        },
        async deleteMany({ where }: any) {
          let count = 0;
          for (const [id, t] of teams.entries()) {
            if (where?.id && t.id !== where.id) continue;
            if (where?.name && t.name !== where.name) continue;
            if (where?.ownerUserId && t.ownerUserId !== where.ownerUserId) continue;
            teams.delete(id);
            count++;
          }
          return { count };
        },
      },
      membership: {
        async findUnique({ where }: any) {
          if (where.id) {
            for (const m of memberships.values()) {
              if (m.id === where.id) return m;
            }
            return null;
          }
          if (where.teamId_userId) {
            return memberships.get(`${where.teamId_userId.teamId}:${where.teamId_userId.userId}`) ?? null;
          }
          return null;
        },
        async findMany({ where }: any) {
          const out: any[] = [];
          for (const m of memberships.values()) {
            if (where?.teamId && m.teamId !== where.teamId) continue;
            if (where?.userId && m.userId !== where.userId) continue;
            out.push(m);
          }
          return out;
        },
        async create({ data }: any) {
          const rec = { joinedAt: new Date(), ...data };
          memberships.set(`${rec.teamId}:${rec.userId}`, rec);
          return rec;
        },
        async count({ where }: any) {
          let c = 0;
          for (const m of memberships.values()) {
            if (where?.teamId && m.teamId !== where.teamId) continue;
            c++;
          }
          return c;
        },
        async deleteMany({ where }: any) {
          let count = 0;
          for (const [k, m] of memberships.entries()) {
            if (where?.teamId && m.teamId !== where.teamId) continue;
            memberships.delete(k);
            count++;
          }
          return { count };
        },
      },
      subscription: {
        async findUnique({ where }: any) {
          if (where.teamId) {
            for (const s of subscriptions.values()) {
              if (s.teamId === where.teamId) return s;
            }
            return null;
          }
          if (where.id) {
            return subscriptions.get(where.id) ?? null;
          }
          return null;
        },
        async create({ data }: any) {
          const rec = { createdAt: new Date(), updatedAt: new Date(), ...data };
          subscriptions.set(rec.id, rec);
          return rec;
        },
        async count({ where }: any) {
          let c = 0;
          for (const s of subscriptions.values()) {
            if (where?.teamId && s.teamId !== where.teamId) continue;
            c++;
          }
          return c;
        },
        async deleteMany({ where }: any) {
          let count = 0;
          for (const [k, s] of subscriptions.entries()) {
            if (where?.teamId && s.teamId !== where.teamId) continue;
            if (where?.id && s.id !== where.id) continue;
            subscriptions.delete(k);
            count++;
          }
          return { count };
        },
      },
      shift: wrapCollection(shifts),
      activityRecord: wrapCollection(activityRecords),
      swapRequest: wrapCollection(swapRequests),
      invite: wrapCollection(invites),
      notificationLog: wrapCollection(notificationLogs),
      billingQuote: wrapCollection(billingQuotes),
      paymentAttempt: wrapCollection(paymentAttempts),
      idempotencyRecord: wrapCollection(idempotencyRecords),
      ledgerEntry: wrapCollection(ledgerEntries),
    };

    return {
      prisma: shardPrisma,
      stores: {
        plans,
        teams,
        memberships,
        subscriptions,
        shifts,
        activityRecords,
        swapRequests,
        invites,
        notificationLogs,
        billingQuotes,
        paymentAttempts,
        idempotencyRecords,
        ledgerEntries,
      },
    };
  }

  const shard0 = createShardStore();
  const shard1 = createShardStore();

  return {
    directoryPrisma,
    dirStores: {
      users: dirUsers,
      settings: dirSettings,
      userTeams: dirUserTeams,
      refreshTokens: dirRefreshTokens,
      devices: dirDevices,
    },
    shard0,
    shard1,
    getShardClient: (idx: ShardIndex) => (idx === 0 ? shard0.prisma : shard1.prisma),
  };
}

const VALID_LOCAL_ENV: DevSeedEnvInput = {
  NODE_ENV: 'development',
  ALLOW_DEV_SEED: 'true',
  DEV_QA_USER_PASSWORD: 'DevQaPassword123!',
  DIRECTORY_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/rota_directory?sslmode=disable',
  SHARD_0_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/rota_shard_0?sslmode=disable',
  SHARD_1_DATABASE_URL: 'postgresql://postgres:secret@127.0.0.1:5432/rota_shard_1?sslmode=disable',
};

describe('Development-Only ACTIVE Subscription QA Seed & Cleanup', () => {
  let dbEnv: ReturnType<typeof createScopedInMemoryEnv>;

  beforeEach(() => {
    dbEnv = createScopedInMemoryEnv();
  });

  it('parses CLI flags cleanly and rejects production NODE_ENV, remote hosts, placeholder URLs, and missing authorization flags', async () => {
    expect(parseDevSeedCliArgs([])).toEqual({
      cleanup: false,
      confirmDev: false,
      preview: false,
    });
    expect(parseDevSeedCliArgs(['--cleanup', '--confirm-dev'])).toEqual({
      cleanup: true,
      confirmDev: true,
      preview: false,
    });
    expect(parseDevSeedCliArgs(['--cleanup', '--preview'])).toEqual({
      cleanup: true,
      confirmDev: false,
      preview: true,
    });
    expect(() =>
      assertDevSeedEnvironmentSafe({ ...VALID_LOCAL_ENV, NODE_ENV: 'production' })
    ).toThrowError(DevSeedSafetyError);

    expect(() =>
      assertDevSeedEnvironmentSafe({
        ...VALID_LOCAL_ENV,
        SHARD_0_DATABASE_URL: 'postgresql://user:pass@ep-shard-prod.neon.tech/neondb?sslmode=require',
      })
    ).toThrowError(/non-local host/i);

    expect(() =>
      assertDevSeedEnvironmentSafe({
        ...VALID_LOCAL_ENV,
        DIRECTORY_DATABASE_URL: 'postgresql://user:password@localhost:5432/rota_directory',
      })
    ).toThrowError(/placeholder/i);

    expect(() =>
      assertDevWriteAuthorized({ ...VALID_LOCAL_ENV, ALLOW_DEV_SEED: 'false' }, true, 'seed')
    ).toThrowError(/ALLOW_DEV_SEED=true/);

    expect(() =>
      assertDevWriteAuthorized(VALID_LOCAL_ENV, false, 'cleanup')
    ).toThrowError(/--confirm-dev/);

    await expect(
      seedDevActiveTeam(
        { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
        {
          env: { ...VALID_LOCAL_ENV, DEV_QA_USER_PASSWORD: 'short' },
          confirmDev: true,
        }
      )
    ).rejects.toThrowError(/DEV_QA_USER_PASSWORD/);
  });

  it('never leaks credentials or passwords in safety errors or seed/cleanup output', async () => {
    const secretMarker = 'UltraSecretQaPass999!';
    const dbCredMarker = 'super_secret_pg_pw';

    let caughtErrMsg = '';
    try {
      assertDevSeedEnvironmentSafe({
        ...VALID_LOCAL_ENV,
        SHARD_1_DATABASE_URL: `postgresql://admin:${dbCredMarker}@prod-db.internal:5432/prod_db`,
      });
    } catch (e: any) {
      caughtErrMsg = e.message;
    }
    expect(caughtErrMsg).not.toContain(dbCredMarker);

    const seeded = await seedDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      {
        env: { ...VALID_LOCAL_ENV, DEV_QA_USER_PASSWORD: secretMarker },
        confirmDev: true,
      }
    );

    const serialized = JSON.stringify(seeded);
    expect(serialized).not.toContain(secretMarker);
    expect(serialized).not.toContain('$argon2id$');
    expect(serialized).not.toContain('secret');
  });

  it('seeds ACTIVE TEAM subscription on deterministic shard with 15-seat capacity and zero fake billing records', async () => {
    const fixedNow = new Date('2026-11-11T12:00:00.000Z');
    const expectedShard = resolveTeamShard(DEV_QA_TEAM_ID);

    const res = await seedDevActiveTeam(
      {
        directoryPrisma: dbEnv.directoryPrisma,
        getShardClient: dbEnv.getShardClient,
        now: () => fixedNow,
      },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );

    expect(res.teamId).toBe(DEV_QA_TEAM_ID);
    expect(res.teamName).toBe(DEV_QA_TEAM_NAME);
    expect(res.shardIndex).toBe(expectedShard);
    expect(res.subscriptionStatus).toBe('ACTIVE');
    expect(res.planTier).toBe('TEAM');
    expect(res.seatLimit).toBe(15);
    expect(res.seatsUsed).toBe(3);
    expect(res.availableSeats).toBe(12);
    expect(res.teamCreated).toBe(true);
    expect(res.subscriptionCreated).toBe(true);
    expect(res.users.map((u) => [u.email, u.role, u.action])).toEqual([
      ['dev-qa-owner@rota.local', 'OWNER', 'created'],
      ['dev-qa-manager@rota.local', 'MANAGER', 'created'],
      ['dev-qa-staff@rota.local', 'STAFF', 'created'],
    ]);

    const targetStore = expectedShard === 0 ? dbEnv.shard0.stores : dbEnv.shard1.stores;
    const otherStore = expectedShard === 0 ? dbEnv.shard1.stores : dbEnv.shard0.stores;

    // Target shard populated; opposite shard remains empty
    expect(targetStore.teams.size).toBe(1);
    expect(targetStore.memberships.size).toBe(3);
    expect(targetStore.subscriptions.size).toBe(1);
    expect(targetStore.plans.size).toBe(3);
    expect(otherStore.teams.size).toBe(0);

    // Zero fake billing/payment/ledger entries created
    expect(targetStore.paymentAttempts.size).toBe(0);
    expect(targetStore.ledgerEntries.size).toBe(0);
    expect(targetStore.billingQuotes.size).toBe(0);

    // Works cleanly with real AuthService login + TeamsService reads without bypassing policy
    const authService = new AuthService({
      prisma: dbEnv.directoryPrisma,
      getShardClientForTeam: (teamId) => dbEnv.getShardClient(resolveTeamShard(teamId)),
      jwtSecret: '0123456789abcdef0123456789abcdef0123456789abcdef',
    });

    const ownerUser = dbEnv.dirStores.users.get(DEV_QA_OWNER_USER_ID);
    expect(await verifyPassword(ownerUser.passwordHash, 'DevQaPassword123!')).toBe(true);

    const loginSession = await authService.login({
      email: 'dev-qa-owner@rota.local',
      password: 'DevQaPassword123!',
      deviceId: 'qa-device-1',
    });
    expect(loginSession.teams).toEqual([
      {
        teamId: DEV_QA_TEAM_ID,
        teamName: DEV_QA_TEAM_NAME,
        role: 'Owner',
        accessState: 'ACTIVE',
        status: 'ACTIVE',
      },
    ]);

    // Unrelated user creating a normal team STILL receives NO_SUBSCRIPTION (no production bypass)
    const normalUser = await dbEnv.directoryPrisma.user.create({
      data: {
        id: 'real-user-1',
        email: 'owner@realclinic.com',
        displayName: 'Real Owner',
        passwordHash: ownerUser.passwordHash,
        profileCompletedAt: new Date(),
      },
    });
    const teamsService = new TeamsService({
      directoryPrisma: dbEnv.directoryPrisma,
      getShardClientForTeam: (teamId) => dbEnv.getShardClient(resolveTeamShard(teamId)),
      getAllShardClients: () => [dbEnv.shard0.prisma, dbEnv.shard1.prisma],
    });
    const normalTeam = await teamsService.createTeam(normalUser.id, 'Real Clinic');
    expect(normalTeam.team.accessState).toBe('NO_SUBSCRIPTION');
  });

  it('reruns safely without overwriting existing accounts, passwords, or UserSettings', async () => {
    await seedDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );

    const ownerBefore = dbEnv.dirStores.users.get(DEV_QA_OWNER_USER_ID);
    const originalHash = ownerBefore.passwordHash;
    dbEnv.dirStores.settings.set(DEV_QA_OWNER_USER_ID, {
      userId: DEV_QA_OWNER_USER_ID,
      timeZone: 'America/New_York',
    });

    // Rerun with a DIFFERENT DEV_QA_USER_PASSWORD — existing account password must NOT be reset
    const rerunRes = await seedDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      {
        env: { ...VALID_LOCAL_ENV, DEV_QA_USER_PASSWORD: 'AnotherPassword456!' },
        confirmDev: true,
      }
    );

    expect(rerunRes.teamCreated).toBe(false);
    expect(rerunRes.subscriptionCreated).toBe(false);
    expect(rerunRes.users.every((u) => u.action === 'reused')).toBe(true);
    expect(dbEnv.dirStores.users.get(DEV_QA_OWNER_USER_ID).passwordHash).toBe(originalHash);
    expect(dbEnv.dirStores.settings.get(DEV_QA_OWNER_USER_ID).timeZone).toBe('America/New_York');
  });

  it('aborts on email, ID, team, or subscription collisions without altering unrelated data', async () => {
    await dbEnv.directoryPrisma.user.create({
      data: {
        id: 'unrelated-real-user-id',
        email: DEV_QA_USERS[0].email,
        displayName: 'Unrelated Existing User',
        passwordHash: 'untouched-hash',
      },
    });

    await expect(
      seedDevActiveTeam(
        { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
        { env: VALID_LOCAL_ENV, confirmDev: true }
      )
    ).rejects.toThrowError(DevSeedCollisionError);

    expect(dbEnv.dirStores.users.get('unrelated-real-user-id').passwordHash).toBe('untouched-hash');
    expect(dbEnv.dirStores.users.size).toBe(1);
    expect(dbEnv.shard0.stores.teams.size + dbEnv.shard1.stores.teams.size).toBe(0);
  });

  it('previews cleanup cleanly and deletes ONLY QA-owned records while preserving unrelated data and Plans', async () => {
    await seedDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );

    const shardIdx = resolveTeamShard(DEV_QA_TEAM_ID);
    const targetStore = shardIdx === 0 ? dbEnv.shard0.stores : dbEnv.shard1.stores;

    // Seed QA team shift + unrelated real user + unrelated real team on the SAME shard store
    targetStore.shifts.set('qa-shift-1', { id: 'qa-shift-1', teamId: DEV_QA_TEAM_ID });
    targetStore.shifts.set('real-shift-1', { id: 'real-shift-1', teamId: 'real-team-id' });
    targetStore.teams.set('real-team-id', { id: 'real-team-id', name: 'Real Cafe', ownerUserId: 'real-user-2' });
    await dbEnv.directoryPrisma.user.create({
      data: { id: 'real-user-2', email: 'cafe@real.com', displayName: 'Real Cafe Owner', passwordHash: 'h' },
    });
    await dbEnv.directoryPrisma.userTeam.create({
      data: { userId: 'real-user-2', teamId: 'real-team-id', role: 'OWNER', teamName: 'Real Cafe' },
    });

    // 1. Preview only -> deletes zero records
    const previewRes = await cleanupDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: { ...VALID_LOCAL_ENV, ALLOW_DEV_SEED: 'false' }, confirmDev: false, previewOnly: true }
    );
    expect(previewRes.executed).toBe(false);
    expect(previewRes.preview.shardCounts.shifts).toBe(1);
    expect(previewRes.preview.shardCounts.teams).toBe(1);
    expect(previewRes.preview.directoryCounts.qaUsersEligibleForDeletion).toBe(3);
    expect(targetStore.teams.size).toBe(2);

    // 2. Execute authorized cleanup -> deletes ONLY QA records
    const cleanupRes = await cleanupDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );
    expect(cleanupRes.executed).toBe(true);
    expect(cleanupRes.deletedDirectoryUserTeams).toBe(3);
    expect(cleanupRes.deletedDirectoryUsers).toBe(3);

    // Unrelated real records and Plan catalog remain intact
    expect(targetStore.teams.has(DEV_QA_TEAM_ID)).toBe(false);
    expect(targetStore.teams.has('real-team-id')).toBe(true);
    expect(targetStore.shifts.has('qa-shift-1')).toBe(false);
    expect(targetStore.shifts.has('real-shift-1')).toBe(true);
    expect(targetStore.plans.size).toBe(3);
    expect(dbEnv.dirStores.users.has('real-user-2')).toBe(true);
    expect(dbEnv.dirStores.users.size).toBe(1);
    expect(dbEnv.dirStores.userTeams.has('real-user-2:real-team-id')).toBe(true);

    // Re-preview confirms zero remaining QA records
    const postPreview = await previewDevActiveTeamCleanup(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV }
    );
    expect(postPreview.teamFound).toBe(false);
    expect(postPreview.directoryCounts.qaUsersEligibleForDeletion).toBe(0);
  });

  it('refuses cleanup if LedgerEntry rows exist or QA user belongs to another team', async () => {
    await seedDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );

    const shardIdx = resolveTeamShard(DEV_QA_TEAM_ID);
    const targetStore = shardIdx === 0 ? dbEnv.shard0.stores : dbEnv.shard1.stores;
    targetStore.ledgerEntries.set('ledger-1', { id: 'ledger-1', teamId: DEV_QA_TEAM_ID });

    await expect(
      cleanupDevActiveTeam(
        { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
        { env: VALID_LOCAL_ENV, confirmDev: true }
      )
    ).rejects.toThrowError(/LedgerEntry/);

    // Remove synthetic ledger entry and attach Staff user to a second unrelated team
    targetStore.ledgerEntries.clear();
    await dbEnv.directoryPrisma.userTeam.create({
      data: {
        userId: DEV_QA_USERS[2].id,
        teamId: 'other-real-team',
        role: 'STAFF',
        teamName: 'Other Team',
      },
    });

    const partialCleanup = await cleanupDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );

    expect(partialCleanup.preview.skippedUserIds).toEqual([DEV_QA_USERS[2].id]);
    expect(partialCleanup.deletedDirectoryUsers).toBe(2);
    expect(dbEnv.dirStores.users.has(DEV_QA_USERS[2].id)).toBe(true);
    expect(dbEnv.dirStores.userTeams.has(`${DEV_QA_USERS[2].id}:other-real-team`)).toBe(true);
  });

  it('enforces exact Rota dev database names and case-insensitive Windows CLI main detection', () => {
    expect(() =>
      assertDevSeedEnvironmentSafe({
        ...VALID_LOCAL_ENV,
        DIRECTORY_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/postgres?sslmode=disable',
      })
    ).toThrowError(/expected 'rota_directory'/);

    expect(() =>
      assertDevSeedEnvironmentSafe({
        ...VALID_LOCAL_ENV,
        SHARD_0_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/rota_shard_1?sslmode=disable',
      })
    ).toThrowError(/expected 'rota_shard_0'/);

    expect(() =>
      assertDevSeedEnvironmentSafe({
        ...VALID_LOCAL_ENV,
        SHARD_1_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/titife_dev?sslmode=disable',
      })
    ).toThrowError(/expected 'rota_shard_1'/);

    expect(() =>
      assertDevSeedEnvironmentSafe({
        ...VALID_LOCAL_ENV,
        SHARD_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/rota_shard_1?sslmode=disable',
      })
    ).toThrowError(/expected 'rota_shard_0'/);

    const scriptFile = path.resolve(__dirname, '../../scripts/dev-seed.ts');
    const upperModuleUrl = pathToFileURL(scriptFile).toString();
    const lowerDriveArg = scriptFile.replace(/^([A-Z]):/, (_, d) => `${d.toLowerCase()}:`);

    expect(isCliMainModule(lowerDriveArg, upperModuleUrl, 'win32')).toBe(true);
    expect(isCliMainModule(undefined, upperModuleUrl, 'win32')).toBe(false);
    expect(isCliMainModule(path.resolve(__dirname, 'dev-seed.test.ts'), upperModuleUrl, 'win32')).toBe(false);

    // Deterministic case-difference check on unresolved fallback path
    const syntheticUpper = path.resolve(__dirname, '../../scripts/DEV-SEED-CASE.ts');
    const syntheticLower = path.resolve(__dirname, '../../scripts/dev-seed-case.ts');
    expect(isCliMainModule(syntheticLower, pathToFileURL(syntheticUpper).toString(), 'win32')).toBe(true);
    expect(isCliMainModule(syntheticLower, pathToFileURL(syntheticUpper).toString(), 'linux')).toBe(false);
  });

  it('rolls back Directory seed writes atomically on mid-transaction failure and heals cleanly on rerun', async () => {
    const baseUserCreate = dbEnv.directoryPrisma.user.create;
    let createCalls = 0;
    dbEnv.directoryPrisma.user.create = async (args: any) => {
      createCalls++;
      if (createCalls === 2) {
        throw new Error('Simulated mid-transaction directory failure');
      }
      return baseUserCreate(args);
    };

    await expect(
      seedDevActiveTeam(
        { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
        { env: VALID_LOCAL_ENV, confirmDev: true }
      )
    ).rejects.toThrowError(/Simulated mid-transaction directory failure/);

    // Shard committed cleanly, while Directory rolled back all 3 users / settings / UserTeams atomically
    const shardIdx = resolveTeamShard(DEV_QA_TEAM_ID);
    const targetStore = shardIdx === 0 ? dbEnv.shard0.stores : dbEnv.shard1.stores;
    expect(targetStore.teams.size).toBe(1);
    expect(dbEnv.dirStores.users.size).toBe(0);
    expect(dbEnv.dirStores.userTeams.size).toBe(0);

    // Restore Directory create and rerun -> safely reuses Shard records and populates Directory atomically
    dbEnv.directoryPrisma.user.create = baseUserCreate;
    const recovered = await seedDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );
    expect(recovered.teamCreated).toBe(false);
    expect(recovered.subscriptionCreated).toBe(false);
    expect(recovered.users.every((u) => u.action === 'created')).toBe(true);
    expect(dbEnv.dirStores.users.size).toBe(3);
    expect(dbEnv.dirStores.userTeams.size).toBe(3);
  });

  it('includes IdempotencyRecord and invited-user UserTeam links in cleanup preview & deletion while preserving real accounts', async () => {
    await seedDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );

    const shardIdx = resolveTeamShard(DEV_QA_TEAM_ID);
    const targetStore = shardIdx === 0 ? dbEnv.shard0.stores : dbEnv.shard1.stores;

    // Seed QA + non-QA IdempotencyRecord rows
    targetStore.idempotencyRecords.set('idem-qa-1', { id: 'idem-qa-1', teamId: DEV_QA_TEAM_ID });
    targetStore.idempotencyRecords.set('idem-real-1', { id: 'idem-real-1', teamId: 'real-other-team' });

    // Simulate a future invited real user joining DEV_QA_TEAM_ID while also belonging to 'real-other-team'
    await dbEnv.directoryPrisma.user.create({
      data: {
        id: 'invited-real-user',
        email: 'invited@real.com',
        displayName: 'Invited Real Staff',
        passwordHash: 'real-hash',
      },
    });
    await dbEnv.directoryPrisma.userTeam.create({
      data: {
        userId: 'invited-real-user',
        teamId: DEV_QA_TEAM_ID,
        role: 'STAFF',
        teamName: DEV_QA_TEAM_NAME,
      },
    });
    await dbEnv.directoryPrisma.userTeam.create({
      data: {
        userId: 'invited-real-user',
        teamId: 'real-other-team',
        role: 'MANAGER',
        teamName: 'Real Other Team',
      },
    });
    targetStore.memberships.set(`${DEV_QA_TEAM_ID}:invited-real-user`, {
      id: 'mem-invited-real',
      teamId: DEV_QA_TEAM_ID,
      userId: 'invited-real-user',
      role: 'STAFF',
      displayName: 'Invited Real Staff',
    });

    const preview = await previewDevActiveTeamCleanup(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV }
    );
    expect(preview.shardCounts.idempotencyRecords).toBe(1);
    expect(preview.shardCounts.memberships).toBe(4);
    expect(preview.directoryCounts.userTeamsForQaTeam).toBe(4);
    expect(preview.directoryCounts.qaUsersEligibleForDeletion).toBe(3);

    const cleanupRes = await cleanupDevActiveTeam(
      { directoryPrisma: dbEnv.directoryPrisma, getShardClient: dbEnv.getShardClient },
      { env: VALID_LOCAL_ENV, confirmDev: true }
    );
    expect(cleanupRes.executed).toBe(true);
    expect(cleanupRes.deletedDirectoryUserTeams).toBe(4);
    expect(cleanupRes.deletedDirectoryUsers).toBe(3);

    // QA records deleted; non-QA IdempotencyRecord and invited real user + other membership preserved
    expect(targetStore.idempotencyRecords.has('idem-qa-1')).toBe(false);
    expect(targetStore.idempotencyRecords.has('idem-real-1')).toBe(true);
    expect(dbEnv.dirStores.users.has('invited-real-user')).toBe(true);
    expect(dbEnv.dirStores.userTeams.has(`invited-real-user:${DEV_QA_TEAM_ID}`)).toBe(false);
    expect(dbEnv.dirStores.userTeams.has('invited-real-user:real-other-team')).toBe(true);
  });
});
