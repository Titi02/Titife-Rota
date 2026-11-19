/**
 * Load-Test Synthetic Member Seeding & Isolated Cleanup (Phase 4.C)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5, 7.7, 9.3, 14
 * - AGENTS.md Invariant 4: Dual-database PostgreSQL sharding (hash(team_id) % 2).
 * - NFR-011: Strict integer cents and seat boundaries.
 *
 * Safety Invariants:
 * 1. Strictly restricted to non-production environments (NODE_ENV !== 'production').
 * 2. Database URLs must point exclusively to loopback hosts (localhost, 127.0.0.1, ::1).
 * 3. Scope is strictly locked to DEV_QA_TEAM_ID (d0000000-0000-4000-8000-000000000001).
 * 4. Never touches or mutates any non-QA team or user data.
 * 5. Strictly preserves the 10,000 existing activity-feed records in rota_shard_1.
 * 6. Strictly preserves the 3 existing core QA members (Owner, Manager, Staff).
 * 7. Dual opt-in required for writes: ALLOW_DEV_SEED=true and --confirm-dev.
 */

import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import { PrismaClient as DirectoryPrismaClient } from './generated/directory/index.js';
import { PrismaClient as ShardPrismaClient } from './generated/shard/index.js';
import { hashPassword } from '../modules/auth/password.service.js';
import {
  countUsedSeats,
  getSeatLimitForSubscription,
} from '../modules/teams/subscription.policy.js';
import {
  assertDevSeedEnvironmentSafe,
  assertDevWriteAuthorized,
  DEV_QA_TEAM_ID,
  DEV_QA_TEAM_NAME,
  DEV_QA_USERS,
  DEV_QA_SYNTHETIC_USERS,
  DEV_ALL_QA_USERS,
  DevQaUserSpec,
  DevSeedCollisionError,
  DevSeedEnvInput,
  DevSeedSafetyError,
} from './devSeed.js';

export { DEV_QA_SYNTHETIC_USERS, DEV_ALL_QA_USERS };

export interface LoadtestMembersDependencies {
  directoryPrisma: DirectoryPrismaClient;
  getShardClient: (shardIndex: ShardIndex) => ShardPrismaClient;
  hashPasswordFn?: (password: string) => Promise<string>;
  now?: () => Date;
}

export interface LoadtestMembersPreview {
  teamId: string;
  teamName: string;
  shardIndex: ShardIndex;
  teamFound: boolean;
  coreUsersPresent: number;
  syntheticUsersInDirectory: number;
  syntheticUsersMissingInDirectory: number;
  syntheticMembershipsInShard: number;
  syntheticMembershipsMissingInShard: number;
  currentSubscriptionPlan: string | null;
  seatLimit: number;
  seatsUsed: number;
  seatsNeeded: number;
  needsSubscriptionUpgrade: boolean;
  activityRecordCount: number;
}

export interface LoadtestMembersResult {
  teamId: string;
  teamName: string;
  shardIndex: ShardIndex;
  subscriptionPlan: string;
  seatLimit: number;
  seatsUsed: number;
  availableSeats: number;
  syntheticUsersCreated: number;
  syntheticUsersReused: number;
  membershipsCreated: number;
  membershipsReused: number;
  activityRecordsPreserved: number;
}

export interface SyntheticCleanupResult {
  teamId: string;
  shardIndex: ShardIndex;
  deletedMemberships: number;
  deletedDirectoryUserTeams: number;
  deletedDirectoryUsers: number;
  coreUsersRemaining: number;
  activityRecordsPreserved: number;
}

/**
 * Read-only inspection of synthetic load-test members without mutating any table.
 */
export async function previewLoadtestMembers(
  deps: LoadtestMembersDependencies,
  options: { env: DevSeedEnvInput; allowTestEnv?: boolean }
): Promise<LoadtestMembersPreview> {
  assertDevSeedEnvironmentSafe(options.env, { allowTestEnv: options.allowTestEnv });

  const shardIndex = resolveTeamShard(DEV_QA_TEAM_ID);
  const shard = deps.getShardClient(shardIndex);
  const directory = deps.directoryPrisma;

  const [team, sub, existingMemberships, activityCount] = await Promise.all([
    shard.team.findUnique({ where: { id: DEV_QA_TEAM_ID } }),
    shard.subscription.findUnique({ where: { teamId: DEV_QA_TEAM_ID } }),
    shard.membership.findMany({ where: { teamId: DEV_QA_TEAM_ID } }),
    shard.activityRecord.count({ where: { teamId: DEV_QA_TEAM_ID } }),
  ]);

  const membershipUserIds = new Set(existingMemberships.map((m) => m.userId));

  // Check core QA members
  const coreUsersPresent = DEV_QA_USERS.filter((u) => membershipUserIds.has(u.id)).length;

  // Check synthetic members in Directory
  let syntheticUsersInDirectory = 0;
  for (const spec of DEV_QA_SYNTHETIC_USERS) {
    const dirUser = await directory.user.findUnique({ where: { id: spec.id } });
    if (dirUser) {
      syntheticUsersInDirectory++;
    }
  }

  // Check synthetic memberships in Shard
  const syntheticMembershipsInShard = DEV_QA_SYNTHETIC_USERS.filter((u) =>
    membershipUserIds.has(u.id)
  ).length;

  const nowMs = (deps.now ? deps.now() : new Date()).getTime();
  const seatLimit = getSeatLimitForSubscription(sub, nowMs);
  const seatsUsed = countUsedSeats(existingMemberships, true);
  const totalTargetMembers = DEV_ALL_QA_USERS.length; // 40
  const needsSubscriptionUpgrade = seatLimit < totalTargetMembers;

  return {
    teamId: DEV_QA_TEAM_ID,
    teamName: team?.name ?? DEV_QA_TEAM_NAME,
    shardIndex,
    teamFound: Boolean(team),
    coreUsersPresent,
    syntheticUsersInDirectory,
    syntheticUsersMissingInDirectory: DEV_QA_SYNTHETIC_USERS.length - syntheticUsersInDirectory,
    syntheticMembershipsInShard,
    syntheticMembershipsMissingInShard: DEV_QA_SYNTHETIC_USERS.length - syntheticMembershipsInShard,
    currentSubscriptionPlan: sub?.planTier ?? null,
    seatLimit,
    seatsUsed,
    seatsNeeded: totalTargetMembers,
    needsSubscriptionUpgrade,
    activityRecordCount: activityCount,
  };
}

/**
 * Idempotently provisions the 37 synthetic members for the 200-VU load test.
 * Preserves existing core members, team configuration, and all 10,000 activity records.
 */
export async function seedLoadtestMembers(
  deps: LoadtestMembersDependencies,
  options: {
    env: DevSeedEnvInput;
    confirmDev: boolean;
    previewOnly?: boolean;
    allowTestEnv?: boolean;
  }
): Promise<LoadtestMembersResult> {
  const preview = await previewLoadtestMembers(deps, {
    env: options.env,
    allowTestEnv: options.allowTestEnv,
  });

  if (options.previewOnly) {
    return {
      teamId: preview.teamId,
      teamName: preview.teamName,
      shardIndex: preview.shardIndex,
      subscriptionPlan: preview.currentSubscriptionPlan ?? 'UNKNOWN',
      seatLimit: preview.seatLimit,
      seatsUsed: preview.seatsUsed,
      availableSeats: Math.max(0, preview.seatLimit - preview.seatsUsed),
      syntheticUsersCreated: 0,
      syntheticUsersReused: preview.syntheticUsersInDirectory,
      membershipsCreated: 0,
      membershipsReused: preview.syntheticMembershipsInShard,
      activityRecordsPreserved: preview.activityRecordCount,
    };
  }

  assertDevWriteAuthorized(options.env, options.confirmDev, 'seed');

  if (!preview.teamFound) {
    throw new DevSeedSafetyError(
      'TEAM_NOT_FOUND',
      `Cannot seed loadtest members: team ${DEV_QA_TEAM_ID} does not exist in shard ${preview.shardIndex}.`
    );
  }

  const shardIndex = preview.shardIndex;
  const shard = deps.getShardClient(shardIndex);
  const directory = deps.directoryPrisma;
  const now = deps.now ? deps.now() : new Date();

  // 1. Ensure subscription has capacity for 40 seats (PRD Business tier = 40 seats)
  let activePlan = preview.currentSubscriptionPlan ?? 'BUSINESS';
  if (preview.needsSubscriptionUpgrade) {
    await shard.subscription.update({
      where: { teamId: DEV_QA_TEAM_ID },
      data: {
        planTier: 'BUSINESS',
        extraSeats: 0,
        updatedAt: now,
      },
    });
    activePlan = 'BUSINESS';
  }

  // 2. Provision Directory users idempotently
  const rawPassword =
    options.env.DEV_QA_USER_PASSWORD || 'DevQaPassword123!Secure';
  const hashFn = deps.hashPasswordFn || hashPassword;
  let cachedPasswordHash: string | null = null;

  let syntheticUsersCreated = 0;
  let syntheticUsersReused = 0;

  const runDirectoryWrites = async (dirTx: any) => {
    for (const spec of DEV_QA_SYNTHETIC_USERS) {
      const existingUser = await dirTx.user.findUnique({ where: { id: spec.id } });
      if (existingUser) {
        syntheticUsersReused++;
      } else {
        if (!cachedPasswordHash) {
          cachedPasswordHash = await hashFn(rawPassword);
        }
        await dirTx.user.create({
          data: {
            id: spec.id,
            email: spec.email,
            displayName: spec.displayName,
            passwordHash: cachedPasswordHash,
            emailVerifiedAt: now,
            authEpoch: 0,
          },
        });
        syntheticUsersCreated++;
      }

      // Upsert UserSettings
      if (typeof dirTx.userSettings?.findUnique === 'function') {
        const existingSettings = await dirTx.userSettings.findUnique({
          where: { userId: spec.id },
        });
        if (!existingSettings) {
          await dirTx.userSettings.upsert({
            where: { userId: spec.id },
            create: { userId: spec.id, timeZone: 'UTC' },
            update: {},
          });
        }
      }

      // Ensure UserTeam pointer exists
      const existingPointer = await dirTx.userTeam.findFirst({
        where: { userId: spec.id, teamId: DEV_QA_TEAM_ID },
      });
      if (!existingPointer) {
        await dirTx.userTeam.create({
          data: {
            userId: spec.id,
            teamId: DEV_QA_TEAM_ID,
            role: spec.role,
            teamName: DEV_QA_TEAM_NAME,
          },
        });
      }
    }
  };

  if (typeof (directory as any).$transaction === 'function') {
    await (directory as any).$transaction(runDirectoryWrites);
  } else {
    await runDirectoryWrites(directory);
  }

  // 3. Provision Shard Memberships idempotently
  let membershipsCreated = 0;
  let membershipsReused = 0;

  const existingShardMemberships = await shard.membership.findMany({
    where: { teamId: DEV_QA_TEAM_ID },
  });
  const existingMemberUserIds = new Set(existingShardMemberships.map((m) => m.userId));

  await shard.$transaction(async (tx: any) => {
    for (const spec of DEV_QA_SYNTHETIC_USERS) {
      if (existingMemberUserIds.has(spec.id)) {
        membershipsReused++;
      } else {
        await tx.membership.create({
          data: {
            id: spec.membershipId,
            teamId: DEV_QA_TEAM_ID,
            userId: spec.id,
            role: spec.role,
            displayName: spec.displayName,
          },
        });
        membershipsCreated++;
      }
    }
  });

  // 4. Verify final seat and capacity state
  const [finalSub, finalMemberships, finalActivityCount] = await Promise.all([
    shard.subscription.findUnique({ where: { teamId: DEV_QA_TEAM_ID } }),
    shard.membership.findMany({ where: { teamId: DEV_QA_TEAM_ID } }),
    shard.activityRecord.count({ where: { teamId: DEV_QA_TEAM_ID } }),
  ]);

  const ownerCountsAsSeat = options.env.OWNER_COUNTS_AS_SEAT !== 'false';
  const seatLimit = getSeatLimitForSubscription(finalSub, now.getTime());
  const seatsUsed = countUsedSeats(finalMemberships, ownerCountsAsSeat);

  return {
    teamId: DEV_QA_TEAM_ID,
    teamName: DEV_QA_TEAM_NAME,
    shardIndex,
    subscriptionPlan: finalSub?.planTier ?? activePlan,
    seatLimit,
    seatsUsed,
    availableSeats: Math.max(0, seatLimit - seatsUsed),
    syntheticUsersCreated,
    syntheticUsersReused,
    membershipsCreated,
    membershipsReused,
    activityRecordsPreserved: finalActivityCount,
  };
}

/**
 * Isolated cleanup removing ONLY the 37 synthetic members.
 * Strictly preserves the 3 core QA members, the team, subscription, and 10,000 activity records.
 */
export async function cleanupSyntheticMembersOnly(
  deps: LoadtestMembersDependencies,
  options: {
    env: DevSeedEnvInput;
    confirmDev: boolean;
    previewOnly?: boolean;
    allowTestEnv?: boolean;
  }
): Promise<SyntheticCleanupResult> {
  assertDevSeedEnvironmentSafe(options.env, { allowTestEnv: options.allowTestEnv });

  const shardIndex = resolveTeamShard(DEV_QA_TEAM_ID);
  const shard = deps.getShardClient(shardIndex);
  const directory = deps.directoryPrisma;

  const syntheticUserIds = DEV_QA_SYNTHETIC_USERS.map((u) => u.id);

  if (options.previewOnly) {
    const [memCount, utCount, dirUserCount, actCount] = await Promise.all([
      shard.membership.count({
        where: { teamId: DEV_QA_TEAM_ID, userId: { in: syntheticUserIds } },
      }),
      directory.userTeam.count({
        where: { teamId: DEV_QA_TEAM_ID, userId: { in: syntheticUserIds } },
      }),
      directory.user.count({
        where: { id: { in: syntheticUserIds } },
      }),
      shard.activityRecord.count({
        where: { teamId: DEV_QA_TEAM_ID },
      }),
    ]);

    return {
      teamId: DEV_QA_TEAM_ID,
      shardIndex,
      deletedMemberships: memCount,
      deletedDirectoryUserTeams: utCount,
      deletedDirectoryUsers: dirUserCount,
      coreUsersRemaining: DEV_QA_USERS.length,
      activityRecordsPreserved: actCount,
    };
  }

  assertDevWriteAuthorized(options.env, options.confirmDev, 'cleanup');

  // 1. Delete synthetic memberships from Shard
  const memRes = await shard.membership.deleteMany({
    where: {
      teamId: DEV_QA_TEAM_ID,
      userId: { in: syntheticUserIds },
    },
  });

  // 2. Delete synthetic Directory UserTeam pointers
  const utRes = await directory.userTeam.deleteMany({
    where: {
      teamId: DEV_QA_TEAM_ID,
      userId: { in: syntheticUserIds },
    },
  });

  // 3. Delete synthetic Directory User accounts
  const userRes = await directory.user.deleteMany({
    where: {
      id: { in: syntheticUserIds },
    },
  });

  // 4. Verify core records and activity records remain completely intact
  const [coreMemCount, actCount] = await Promise.all([
    shard.membership.count({ where: { teamId: DEV_QA_TEAM_ID } }),
    shard.activityRecord.count({ where: { teamId: DEV_QA_TEAM_ID } }),
  ]);

  return {
    teamId: DEV_QA_TEAM_ID,
    shardIndex,
    deletedMemberships: memRes.count,
    deletedDirectoryUserTeams: utRes.count,
    deletedDirectoryUsers: userRes.count,
    coreUsersRemaining: coreMemCount,
    activityRecordsPreserved: actCount,
  };
}
