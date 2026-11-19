import { describe, it, expect, beforeEach, vi } from 'vitest';
import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import {
  DEV_QA_OWNER_USER_ID,
  DEV_QA_SUBSCRIPTION_ID,
  DEV_QA_TEAM_ID,
  DEV_QA_TEAM_NAME,
  DEV_QA_USERS,
  DEV_QA_SYNTHETIC_USERS,
  DEV_ALL_QA_USERS,
  DevSeedSafetyError,
} from '../db/devSeed.js';
import {
  previewLoadtestMembers,
  seedLoadtestMembers,
  cleanupSyntheticMembersOnly,
} from '../db/loadtestMembers.js';
import { parseCliArgs } from '../../scripts/seed-loadtest-members.js';

function createMockEnvironment() {
  const dirUsers = new Map<string, any>();
  const dirSettings = new Map<string, any>();
  const dirUserTeams = new Map<string, any>();

  const directoryPrisma: any = {
    async $transaction(fn: any) {
      return fn(directoryPrisma);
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
        const rec = { ...data, createdAt: new Date(), updatedAt: new Date() };
        dirUsers.set(rec.id, rec);
        return rec;
      },
      async count({ where }: any) {
        if (!where?.id?.in) return dirUsers.size;
        const set = new Set(where.id.in);
        let count = 0;
        for (const id of dirUsers.keys()) {
          if (set.has(id)) count++;
        }
        return count;
      },
      async deleteMany({ where }: any) {
        let count = 0;
        if (where?.id?.in) {
          const set = new Set(where.id.in);
          for (const id of set) {
            if (dirUsers.delete(id)) count++;
          }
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
    },
    userTeam: {
      async findFirst({ where }: any) {
        for (const ut of dirUserTeams.values()) {
          if (where.userId && ut.userId !== where.userId) continue;
          if (where.teamId && ut.teamId !== where.teamId) continue;
          return ut;
        }
        return null;
      },
      async findMany({ where }: any) {
        const out: any[] = [];
        for (const ut of dirUserTeams.values()) {
          if (where?.userId && ut.userId !== where.userId) continue;
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          out.push(ut);
        }
        return out;
      },
      async create({ data }: any) {
        const key = `${data.userId}:${data.teamId}`;
        dirUserTeams.set(key, data);
        return data;
      },
      async count({ where }: any) {
        let count = 0;
        for (const ut of dirUserTeams.values()) {
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          if (where?.userId?.in && !where.userId.in.includes(ut.userId)) continue;
          count++;
        }
        return count;
      },
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [k, ut] of dirUserTeams.entries()) {
          if (where?.teamId && ut.teamId !== where.teamId) continue;
          if (where?.userId?.in && !where.userId.in.includes(ut.userId)) continue;
          dirUserTeams.delete(k);
          count++;
        }
        return { count };
      },
    },
  };

  const shardTeams = new Map<string, any>();
  const shardMemberships = new Map<string, any>();
  const shardSubscriptions = new Map<string, any>();
  const shardActivity = new Map<string, any>();

  const shardPrisma: any = {
    async $transaction(fn: any) {
      return fn(shardPrisma);
    },
    team: {
      async findUnique({ where }: any) {
        return shardTeams.get(where.id) ?? null;
      },
    },
    subscription: {
      async findUnique({ where }: any) {
        return shardSubscriptions.get(where.teamId) ?? null;
      },
      async update({ where, data }: any) {
        const existing = shardSubscriptions.get(where.teamId);
        const updated = { ...existing, ...data };
        shardSubscriptions.set(where.teamId, updated);
        return updated;
      },
    },
    membership: {
      async findMany({ where }: any) {
        const out: any[] = [];
        for (const m of shardMemberships.values()) {
          if (where?.teamId && m.teamId !== where.teamId) continue;
          out.push(m);
        }
        return out;
      },
      async create({ data }: any) {
        const key = `${data.teamId}:${data.userId}`;
        shardMemberships.set(key, data);
        return data;
      },
      async count({ where }: any) {
        let count = 0;
        for (const m of shardMemberships.values()) {
          if (where?.teamId && m.teamId !== where.teamId) continue;
          if (where?.userId?.in && !where.userId.in.includes(m.userId)) continue;
          count++;
        }
        return count;
      },
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [k, m] of shardMemberships.entries()) {
          if (where?.teamId && m.teamId !== where.teamId) continue;
          if (where?.userId?.in && !where.userId.in.includes(m.userId)) continue;
          shardMemberships.delete(k);
          count++;
        }
        return { count };
      },
    },
    activityRecord: {
      async count({ where }: any) {
        let count = 0;
        for (const act of shardActivity.values()) {
          if (where?.teamId && act.teamId !== where.teamId) continue;
          count++;
        }
        return count;
      },
    },
  };

  const getShardClient = (_idx: ShardIndex) => shardPrisma;

  return {
    directoryPrisma,
    getShardClient,
    dirStores: { users: dirUsers, settings: dirSettings, userTeams: dirUserTeams },
    shardStores: {
      teams: shardTeams,
      memberships: shardMemberships,
      subscriptions: shardSubscriptions,
      activity: shardActivity,
    },
  };
}

const VALID_DEV_ENV = {
  NODE_ENV: 'development',
  ALLOW_DEV_SEED: 'true',
  DEV_QA_USER_PASSWORD: 'DevQaSecurePassword123!',
  DIRECTORY_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/rota_directory?sslmode=disable',
  SHARD_0_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/rota_shard_0?sslmode=disable',
  SHARD_1_DATABASE_URL: 'postgresql://postgres:secret@localhost:5432/rota_shard_1?sslmode=disable',
};

describe('Load-Test Synthetic Member Seeding & Isolation (Phase 4.C)', () => {
  let env: ReturnType<typeof createMockEnvironment>;

  beforeEach(() => {
    env = createMockEnvironment();

    // Setup base QA team
    env.shardStores.teams.set(DEV_QA_TEAM_ID, {
      id: DEV_QA_TEAM_ID,
      name: DEV_QA_TEAM_NAME,
      ownerUserId: DEV_QA_OWNER_USER_ID,
    });

    // Setup existing active subscription (e.g. TEAM tier with 15 seats)
    env.shardStores.subscriptions.set(DEV_QA_TEAM_ID, {
      id: DEV_QA_SUBSCRIPTION_ID,
      teamId: DEV_QA_TEAM_ID,
      status: 'ACTIVE',
      planTier: 'TEAM',
      extraSeats: 0,
    });

    // Setup 3 core QA members in Directory and Shard
    for (const spec of DEV_QA_USERS) {
      env.dirStores.users.set(spec.id, {
        id: spec.id,
        email: spec.email,
        displayName: spec.displayName,
      });
      env.dirStores.userTeams.set(`${spec.id}:${DEV_QA_TEAM_ID}`, {
        userId: spec.id,
        teamId: DEV_QA_TEAM_ID,
        role: spec.role,
        teamName: DEV_QA_TEAM_NAME,
      });
      env.shardStores.memberships.set(`${DEV_QA_TEAM_ID}:${spec.id}`, {
        id: spec.membershipId,
        teamId: DEV_QA_TEAM_ID,
        userId: spec.id,
        role: spec.role,
        displayName: spec.displayName,
      });
    }

    // Populate 10,000 synthetic activity records in Shard
    for (let i = 0; i < 10000; i++) {
      env.shardStores.activity.set(`act_${i}`, {
        id: `act_${i}`,
        teamId: DEV_QA_TEAM_ID,
      });
    }
  });

  it('generates exactly 37 synthetic user specs with deterministic IDs matching PRD invariants', () => {
    expect(DEV_QA_SYNTHETIC_USERS).toHaveLength(37);
    expect(DEV_ALL_QA_USERS).toHaveLength(40);

    const first = DEV_QA_SYNTHETIC_USERS[0];
    expect(first.id).toBe('d0000000-0000-4000-8000-000000000104');
    expect(first.membershipId).toBe('d0000000-0000-4000-8000-000000000204');
    expect(first.email).toBe('dev-qa-staff04@rota.local');
    expect(first.displayName).toBe('[DEV QA] Staff 04');
    expect(first.role).toBe('STAFF');

    const last = DEV_QA_SYNTHETIC_USERS[36];
    expect(last.id).toBe('d0000000-0000-4000-8000-000000000140');
    expect(last.membershipId).toBe('d0000000-0000-4000-8000-000000000240');
    expect(last.email).toBe('dev-qa-staff40@rota.local');
    expect(last.displayName).toBe('[DEV QA] Staff 40');
    expect(last.role).toBe('STAFF');
  });

  it('previews synthetic member requirements without mutating database', async () => {
    const preview = await previewLoadtestMembers(
      { directoryPrisma: env.directoryPrisma, getShardClient: env.getShardClient },
      { env: VALID_DEV_ENV, allowTestEnv: true }
    );

    expect(preview.teamFound).toBe(true);
    expect(preview.coreUsersPresent).toBe(3);
    expect(preview.syntheticUsersInDirectory).toBe(0);
    expect(preview.syntheticUsersMissingInDirectory).toBe(37);
    expect(preview.syntheticMembershipsInShard).toBe(0);
    expect(preview.syntheticMembershipsMissingInShard).toBe(37);
    expect(preview.currentSubscriptionPlan).toBe('TEAM');
    expect(preview.seatLimit).toBe(15);
    expect(preview.seatsUsed).toBe(3);
    expect(preview.seatsNeeded).toBe(40);
    expect(preview.needsSubscriptionUpgrade).toBe(true);
    expect(preview.activityRecordCount).toBe(10000);

    // Assert zero mutations
    expect(env.dirStores.users.size).toBe(3);
    expect(env.shardStores.memberships.size).toBe(3);
    expect(env.shardStores.activity.size).toBe(10000);
  });

  it('seeds 37 synthetic members, upgrades subscription to BUSINESS (40 seats), and preserves 10,000 activity records', async () => {
    const result = await seedLoadtestMembers(
      {
        directoryPrisma: env.directoryPrisma,
        getShardClient: env.getShardClient,
        hashPasswordFn: async (pw) => `hash_${pw}`,
      },
      {
        env: VALID_DEV_ENV,
        confirmDev: true,
        allowTestEnv: true,
      }
    );

    expect(result.teamId).toBe(DEV_QA_TEAM_ID);
    expect(result.subscriptionPlan).toBe('BUSINESS');
    expect(result.seatLimit).toBe(40);
    expect(result.seatsUsed).toBe(40);
    expect(result.availableSeats).toBe(0);
    expect(result.syntheticUsersCreated).toBe(37);
    expect(result.syntheticUsersReused).toBe(0);
    expect(result.membershipsCreated).toBe(37);
    expect(result.membershipsReused).toBe(0);
    expect(result.activityRecordsPreserved).toBe(10000);

    // Verify Directory state
    expect(env.dirStores.users.size).toBe(40);
    expect(env.dirStores.userTeams.size).toBe(40);
    expect(env.dirStores.settings.size).toBe(37);

    // Verify Shard state
    expect(env.shardStores.memberships.size).toBe(40);
    expect(env.shardStores.activity.size).toBe(10000); // Activity strictly preserved!
  });

  it('runs idempotently when executed multiple times without duplicates or errors', async () => {
    const deps = {
      directoryPrisma: env.directoryPrisma,
      getShardClient: env.getShardClient,
      hashPasswordFn: async (pw: string) => `hash_${pw}`,
    };

    // First execution: creates 37
    const first = await seedLoadtestMembers(deps, {
      env: VALID_DEV_ENV,
      confirmDev: true,
      allowTestEnv: true,
    });
    expect(first.syntheticUsersCreated).toBe(37);
    expect(first.membershipsCreated).toBe(37);

    // Second execution: reuses all 37
    const second = await seedLoadtestMembers(deps, {
      env: VALID_DEV_ENV,
      confirmDev: true,
      allowTestEnv: true,
    });
    expect(second.syntheticUsersCreated).toBe(0);
    expect(second.syntheticUsersReused).toBe(37);
    expect(second.membershipsCreated).toBe(0);
    expect(second.membershipsReused).toBe(37);
    expect(second.seatsUsed).toBe(40);
    expect(second.activityRecordsPreserved).toBe(10000);
  });

  it('cleans up synthetic members only while leaving core QA members and 10,000 activity records intact', async () => {
    const deps = {
      directoryPrisma: env.directoryPrisma,
      getShardClient: env.getShardClient,
      hashPasswordFn: async (pw: string) => `hash_${pw}`,
    };

    // Seed 37 members first
    await seedLoadtestMembers(deps, {
      env: VALID_DEV_ENV,
      confirmDev: true,
      allowTestEnv: true,
    });
    expect(env.dirStores.users.size).toBe(40);
    expect(env.shardStores.memberships.size).toBe(40);

    // Preview cleanup
    const previewCleanup = await cleanupSyntheticMembersOnly(deps, {
      env: VALID_DEV_ENV,
      confirmDev: false,
      previewOnly: true,
      allowTestEnv: true,
    });
    expect(previewCleanup.deletedMemberships).toBe(37);
    expect(previewCleanup.deletedDirectoryUsers).toBe(37);
    expect(previewCleanup.coreUsersRemaining).toBe(3);
    expect(previewCleanup.activityRecordsPreserved).toBe(10000);

    // Execute cleanup
    const cleanupResult = await cleanupSyntheticMembersOnly(deps, {
      env: VALID_DEV_ENV,
      confirmDev: true,
      allowTestEnv: true,
    });
    expect(cleanupResult.deletedMemberships).toBe(37);
    expect(cleanupResult.deletedDirectoryUsers).toBe(37);
    expect(cleanupResult.coreUsersRemaining).toBe(3);
    expect(cleanupResult.activityRecordsPreserved).toBe(10000);

    // Verify core records remain
    expect(env.dirStores.users.size).toBe(3);
    expect(env.shardStores.memberships.size).toBe(3);
    expect(env.shardStores.activity.size).toBe(10000);
    expect(env.dirStores.users.has(DEV_QA_USERS[0].id)).toBe(true);
    expect(env.dirStores.users.has(DEV_QA_USERS[1].id)).toBe(true);
    expect(env.dirStores.users.has(DEV_QA_USERS[2].id)).toBe(true);
  });

  it('refuses execution when ALLOW_DEV_SEED is missing or confirmDev is false', async () => {
    const deps = {
      directoryPrisma: env.directoryPrisma,
      getShardClient: env.getShardClient,
    };

    // Missing ALLOW_DEV_SEED
    await expect(
      seedLoadtestMembers(deps, {
        env: { ...VALID_DEV_ENV, ALLOW_DEV_SEED: 'false' },
        confirmDev: true,
        allowTestEnv: true,
      })
    ).rejects.toThrowError(/ALLOW_DEV_SEED=true/);

    // Missing confirmDev
    await expect(
      seedLoadtestMembers(deps, {
        env: VALID_DEV_ENV,
        confirmDev: false,
        allowTestEnv: true,
      })
    ).rejects.toThrowError(/--confirm-dev/);
  });

  it('correctly parses CLI arguments for seed, cleanup, and preview', () => {
    expect(parseCliArgs([])).toEqual({ cleanup: false, confirmDev: false, preview: false });
    expect(parseCliArgs(['--preview'])).toEqual({ cleanup: false, confirmDev: false, preview: true });
    expect(parseCliArgs(['--confirm-dev'])).toEqual({ cleanup: false, confirmDev: true, preview: false });
    expect(parseCliArgs(['--cleanup', '--preview'])).toEqual({ cleanup: true, confirmDev: false, preview: true });
    expect(parseCliArgs(['--cleanup', '--confirm-dev'])).toEqual({ cleanup: true, confirmDev: true, preview: false });
  });
});
