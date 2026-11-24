import {
  resolveTeamShard,
  ShardIndex,
} from '@rota/shared/router';
import { PrismaClient as DirectoryPrismaClient } from './generated/directory/index.js';
import { PrismaClient as ShardPrismaClient } from './generated/shard/index.js';
import { hashPassword } from '../modules/auth/password.service.js';
import {
  countUsedSeats,
  getSeatLimitForSubscription,
} from '../modules/teams/subscription.policy.js';

export type DevSeedPlanTier = 'STARTER' | 'TEAM' | 'BUSINESS';

const PRD_PLAN_CATALOG: Record<
  DevSeedPlanTier,
  { name: string; monthlyCents: number; includedSeats: number; extraSeatCents: number | null }
> = {
  STARTER: { name: 'Starter', monthlyCents: 2000, includedSeats: 5, extraSeatCents: null },
  TEAM: { name: 'Team', monthlyCents: 5000, includedSeats: 15, extraSeatCents: 300 },
  BUSINESS: { name: 'Business', monthlyCents: 12000, includedSeats: 40, extraSeatCents: 200 },
};

export const DEV_QA_TEAM_ID = 'd0000000-0000-4000-8000-000000000001';
export const DEV_QA_SUBSCRIPTION_ID = 'd0000000-0000-4000-8000-000000000002';
export const DEV_QA_TEAM_NAME = '[DEV QA] Active Team';

export interface DevQaUserSpec {
  id: string;
  membershipId: string;
  email: string;
  displayName: string;
  role: 'OWNER' | 'MANAGER' | 'STAFF';
}

export const DEV_QA_USERS: readonly DevQaUserSpec[] = [
  {
    id: 'd0000000-0000-4000-8000-000000000101',
    membershipId: 'd0000000-0000-4000-8000-000000000201',
    email: 'dev-qa-owner@rota.local',
    displayName: '[DEV QA] Owner',
    role: 'OWNER',
  },
  {
    id: 'd0000000-0000-4000-8000-000000000102',
    membershipId: 'd0000000-0000-4000-8000-000000000202',
    email: 'dev-qa-manager@rota.local',
    displayName: '[DEV QA] Manager',
    role: 'MANAGER',
  },
  {
    id: 'd0000000-0000-4000-8000-000000000103',
    membershipId: 'd0000000-0000-4000-8000-000000000203',
    email: 'dev-qa-staff@rota.local',
    displayName: '[DEV QA] Staff',
    role: 'STAFF',
  },
] as const;

/**
 * Deterministically generates specs for 37 synthetic load-test staff members
 * (indexes 04 through 40, IDs ...0104 to ...0140).
 */
export function generateSyntheticQaUsers(): readonly DevQaUserSpec[] {
  const users: DevQaUserSpec[] = [];
  for (let i = 4; i <= 40; i++) {
    const numStr = String(i).padStart(2, '0');
    users.push({
      id: `d0000000-0000-4000-8000-0000000001${numStr}`,
      membershipId: `d0000000-0000-4000-8000-0000000002${numStr}`,
      email: `dev-qa-staff${numStr}@rota.local`,
      displayName: `[DEV QA] Staff ${numStr}`,
      role: 'STAFF',
    });
  }
  return Object.freeze(users);
}

export const DEV_QA_SYNTHETIC_USERS: readonly DevQaUserSpec[] = generateSyntheticQaUsers();

export const DEV_ALL_QA_USERS: readonly DevQaUserSpec[] = Object.freeze([
  ...DEV_QA_USERS,
  ...DEV_QA_SYNTHETIC_USERS,
]);

export const DEV_QA_OWNER_USER_ID = DEV_QA_USERS[0].id;

const LOCAL_DEV_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const PLACEHOLDER_URL_FRAGMENTS = [
  'placeholder',
  'user:password',
  'your_',
  'ep-directory-pooler',
  'ep-shard-0-pooler',
  'ep-shard-1-pooler',
];

export class DevSeedSafetyError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'DevSeedSafetyError';
  }
}

export class DevSeedCollisionError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'DevSeedCollisionError';
  }
}

export interface DevSeedEnvInput {
  NODE_ENV?: string;
  ALLOW_DEV_SEED?: string;
  DEV_QA_USER_PASSWORD?: string;
  OWNER_COUNTS_AS_SEAT?: string;
  DIRECTORY_DATABASE_URL?: string;
  SHARD_0_DATABASE_URL?: string;
  SHARD_1_DATABASE_URL?: string;
  SHARD_DATABASE_URL?: string;
}

export interface DevSeedDependencies {
  directoryPrisma: DirectoryPrismaClient;
  getShardClient: (shardIndex: ShardIndex) => ShardPrismaClient;
  hashPasswordFn?: (password: string) => Promise<string>;
  now?: () => Date;
}

export interface DevSeedResult {
  teamId: string;
  teamName: string;
  shardIndex: ShardIndex;
  subscriptionStatus: 'ACTIVE';
  planTier: DevSeedPlanTier;
  seatLimit: number;
  seatsUsed: number;
  availableSeats: number;
  teamCreated: boolean;
  subscriptionCreated: boolean;
  users: Array<{
    id: string;
    email: string;
    role: 'OWNER' | 'MANAGER' | 'STAFF';
    action: 'created' | 'reused';
    userTeamAction: 'created' | 'reused';
    membershipAction: 'created' | 'reused';
  }>;
}

export interface DevSeedCleanupPreview {
  teamId: string;
  teamName: string;
  shardIndex: ShardIndex;
  teamFound: boolean;
  teamOwnershipVerified: boolean;
  hasImmutableLedgerEntries: boolean;
  shardCounts: {
    activityRecords: number;
    swapRequests: number;
    shifts: number;
    invites: number;
    notificationLogs: number;
    billingQuotes: number;
    paymentAttempts: number;
    idempotencyRecords: number;
    ledgerEntries: number;
    subscriptions: number;
    memberships: number;
    teams: number;
  };
  directoryCounts: {
    userTeamsForQaTeam: number;
    qaUsersEligibleForDeletion: number;
    qaUsersSkippedDueToOtherTeams: number;
    refreshTokens: number;
    passwordResetTokens: number;
    devices: number;
    userSettings: number;
  };
  eligibleUserIds: string[];
  skippedUserIds: string[];
}

export interface DevSeedCleanupResult {
  executed: boolean;
  preview: DevSeedCleanupPreview;
  deletedShardRecords: number;
  deletedDirectoryUserTeams: number;
  deletedDirectoryUsers: number;
}

const EXPECTED_DEV_DATABASES = {
  DIRECTORY_DATABASE_URL: 'rota_directory',
  SHARD_0_DATABASE_URL: 'rota_shard_0',
  SHARD_1_DATABASE_URL: 'rota_shard_1',
  SHARD_DATABASE_URL: 'rota_shard_0',
} as const;

/**
 * Validates that runtime environment is strictly non-production and all configured DB URLs
 * point exclusively to loopback hosts (`localhost`, `127.0.0.1`, `::1`) and exact Rota dev database names.
 * Never includes credentials or raw URLs in thrown error messages.
 */
export function assertDevSeedEnvironmentSafe(
  env: DevSeedEnvInput,
  options?: { allowTestEnv?: boolean }
): void {
  const nodeEnv = (env.NODE_ENV || 'development').trim().toLowerCase();
  if (nodeEnv === 'production') {
    throw new DevSeedSafetyError(
      'PRODUCTION_FORBIDDEN',
      'Dev QA seed/cleanup is strictly prohibited when NODE_ENV=production.'
    );
  }
  const allowedEnvs = options?.allowTestEnv ? ['development', 'test'] : ['development'];
  if (!allowedEnvs.includes(nodeEnv)) {
    throw new DevSeedSafetyError(
      'UNSUPPORTED_NODE_ENV',
      `Dev QA seed/cleanup requires NODE_ENV=development (received '${nodeEnv}').`
    );
  }

  const requiredUrlKeys: Array<keyof Pick<
    DevSeedEnvInput,
    'DIRECTORY_DATABASE_URL' | 'SHARD_0_DATABASE_URL' | 'SHARD_1_DATABASE_URL'
  >> = ['DIRECTORY_DATABASE_URL', 'SHARD_0_DATABASE_URL', 'SHARD_1_DATABASE_URL'];

  for (const key of requiredUrlKeys) {
    assertLocalDatabaseUrl(key, env[key], true, EXPECTED_DEV_DATABASES[key]);
  }

  if (env.SHARD_DATABASE_URL && env.SHARD_DATABASE_URL.trim() !== '') {
    assertLocalDatabaseUrl(
      'SHARD_DATABASE_URL',
      env.SHARD_DATABASE_URL,
      false,
      EXPECTED_DEV_DATABASES.SHARD_DATABASE_URL
    );
  }
}

function assertLocalDatabaseUrl(
  key: string,
  rawUrl: string | undefined,
  required: boolean,
  expectedDatabase: string
): void {
  if (!rawUrl || rawUrl.trim() === '') {
    if (required) {
      throw new DevSeedSafetyError(
        'MISSING_DATABASE_URL',
        `${key} is required to run the Dev QA seed.`
      );
    }
    return;
  }

  const trimmed = rawUrl.trim();
  for (const fragment of PLACEHOLDER_URL_FRAGMENTS) {
    if (trimmed.toLowerCase().includes(fragment)) {
      throw new DevSeedSafetyError(
        'PLACEHOLDER_DATABASE_URL',
        `${key} contains an unedited placeholder value.`
      );
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new DevSeedSafetyError(
      'INVALID_DATABASE_URL',
      `${key} is not a valid PostgreSQL connection URL.`
    );
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
    throw new DevSeedSafetyError(
      'INVALID_DATABASE_PROTOCOL',
      `${key} must use the postgres:// or postgresql:// protocol.`
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_DEV_HOSTNAMES.has(host)) {
    throw new DevSeedSafetyError(
      'NON_LOCAL_DATABASE_HOST',
      `${key} targets non-local host '${host}'. Dev QA seed/cleanup only permits local loopback databases.`
    );
  }

  const dbName = parsed.pathname.replace(/^\//, '').trim();
  if (!dbName) {
    throw new DevSeedSafetyError(
      'MISSING_DATABASE_NAME',
      `${key} is missing a target database name.`
    );
  }

  if (dbName !== expectedDatabase) {
    throw new DevSeedSafetyError(
      'UNEXPECTED_DATABASE_NAME',
      `${key} targets database '${dbName}', expected '${expectedDatabase}'.`
    );
  }
}

/**
 * Enforces explicit dual opt-in (`ALLOW_DEV_SEED=true` and `--confirm-dev`) before any DB mutation.
 */
export function assertDevWriteAuthorized(
  env: DevSeedEnvInput,
  confirmDev: boolean,
  actionLabel: 'seed' | 'cleanup'
): void {
  if (env.ALLOW_DEV_SEED !== 'true') {
    throw new DevSeedSafetyError(
      'ALLOW_DEV_SEED_REQUIRED',
      `Refusing to execute dev ${actionLabel}: set ALLOW_DEV_SEED=true in environment.`
    );
  }
  if (!confirmDev) {
    throw new DevSeedSafetyError(
      'CONFIRM_DEV_FLAG_REQUIRED',
      `Refusing to execute dev ${actionLabel}: pass the explicit --confirm-dev CLI flag.`
    );
  }
}

/**
 * Validates initial dev password strength without echoing the password value.
 */
export function resolveValidatedDevPassword(rawPassword: string | undefined): string {
  const password = rawPassword ?? '';
  if (password.length < 10 || password.length > 128) {
    throw new DevSeedSafetyError(
      'INVALID_DEV_PASSWORD',
      'DEV_QA_USER_PASSWORD must be configured with 10 to 128 characters.'
    );
  }
  return password;
}

/**
 * Seeds the isolated `[DEV QA] Active Team` workspace across Directory and its deterministic shard.
 * Never alters existing real user passwords, profiles, or unrelated teams, and never writes payment/ledger rows.
 */
export async function seedDevActiveTeam(
  deps: DevSeedDependencies,
  options: {
    env: DevSeedEnvInput;
    confirmDev: boolean;
    devPassword?: string;
    allowTestEnv?: boolean;
  }
): Promise<DevSeedResult> {
  assertDevSeedEnvironmentSafe(options.env, { allowTestEnv: options.allowTestEnv });
  assertDevWriteAuthorized(options.env, options.confirmDev, 'seed');

  const shardIndex = resolveTeamShard(DEV_QA_TEAM_ID);
  const shard = deps.getShardClient(shardIndex);
  const directory = deps.directoryPrisma;
  const now = (options.env && deps.now ? deps.now() : new Date());
  const hashFn = deps.hashPasswordFn ?? hashPassword;
  const ownerCountsAsSeat = options.env.OWNER_COUNTS_AS_SEAT?.toLowerCase() !== 'false';

  // 1. Pre-flight collision checks across Directory & Target Shard before any mutation
  const existingUsersById = new Map<string, any>();
  let needsPasswordHash = false;

  for (const spec of DEV_QA_USERS) {
    const [byId, byEmail] = await Promise.all([
      directory.user.findUnique({ where: { id: spec.id } }),
      directory.user.findUnique({ where: { email: spec.email } }),
    ]);

    if (byId && byId.email.toLowerCase() !== spec.email.toLowerCase()) {
      throw new DevSeedCollisionError(
        'RESERVED_USER_ID_COLLISION',
        `Reserved dev user ID ${spec.id} already belongs to another email.`
      );
    }

    if (byEmail && byEmail.id !== spec.id) {
      throw new DevSeedCollisionError(
        'RESERVED_EMAIL_COLLISION',
        `Reserved dev email ${spec.email} already belongs to another user ID.`
      );
    }

    const existing = byId ?? byEmail ?? null;
    if (existing) {
      existingUsersById.set(spec.id, existing);
    } else {
      needsPasswordHash = true;
    }

    const existingDirTeam = await findDirectoryUserTeam(directory, spec.id, DEV_QA_TEAM_ID);
    if (
      existingDirTeam &&
      (existingDirTeam.role !== spec.role || existingDirTeam.teamName !== DEV_QA_TEAM_NAME)
    ) {
      throw new DevSeedCollisionError(
        'DIRECTORY_USER_TEAM_COLLISION',
        `Existing UserTeam record for (${spec.id}, ${DEV_QA_TEAM_ID}) has unexpected role or name.`
      );
    }
  }

  const [existingTeam, existingMemberships, existingSub, subByReservedId] = await Promise.all([
    shard.team.findUnique({ where: { id: DEV_QA_TEAM_ID } }),
    shard.membership.findMany({ where: { teamId: DEV_QA_TEAM_ID } }),
    shard.subscription.findUnique({ where: { teamId: DEV_QA_TEAM_ID } }),
    findShardSubscriptionById(shard, DEV_QA_SUBSCRIPTION_ID),
  ]);

  if (
    existingTeam &&
    (existingTeam.name !== DEV_QA_TEAM_NAME || existingTeam.ownerUserId !== DEV_QA_OWNER_USER_ID)
  ) {
    throw new DevSeedCollisionError(
      'RESERVED_TEAM_COLLISION',
      `Reserved team ID ${DEV_QA_TEAM_ID} already exists with a different name or owner.`
    );
  }

  const existingOwnerMember = existingMemberships.find((m) => m.role === 'OWNER');
  if (existingOwnerMember && existingOwnerMember.userId !== DEV_QA_OWNER_USER_ID) {
    throw new DevSeedCollisionError(
      'TEAM_OWNER_COLLISION',
      `Team ${DEV_QA_TEAM_ID} already has an OWNER membership belonging to another user.`
    );
  }

  for (const spec of DEV_QA_USERS) {
    const byTeamUser = existingMemberships.find((m) => m.userId === spec.id);
    if (byTeamUser && (byTeamUser.role !== spec.role || byTeamUser.id !== spec.membershipId)) {
      throw new DevSeedCollisionError(
        'MEMBERSHIP_COLLISION',
        `Membership for ${spec.id} on team ${DEV_QA_TEAM_ID} conflicts with reserved role or ID.`
      );
    }

    const byReservedMemId = await shard.membership.findUnique({ where: { id: spec.membershipId } });
    if (
      byReservedMemId &&
      (byReservedMemId.teamId !== DEV_QA_TEAM_ID || byReservedMemId.userId !== spec.id)
    ) {
      throw new DevSeedCollisionError(
        'RESERVED_MEMBERSHIP_ID_COLLISION',
        `Reserved membership ID ${spec.membershipId} already belongs to another team or user.`
      );
    }
  }

  if (existingSub) {
    if (
      existingSub.id !== DEV_QA_SUBSCRIPTION_ID ||
      existingSub.status !== 'ACTIVE' ||
      existingSub.planTier !== 'TEAM'
    ) {
      throw new DevSeedCollisionError(
        'SUBSCRIPTION_COLLISION',
        `Team ${DEV_QA_TEAM_ID} already has a subscription record conflicting with dev QA defaults.`
      );
    }
  }

  if (subByReservedId && subByReservedId.teamId !== DEV_QA_TEAM_ID) {
    throw new DevSeedCollisionError(
      'RESERVED_SUBSCRIPTION_ID_COLLISION',
      `Reserved subscription ID ${DEV_QA_SUBSCRIPTION_ID} already belongs to another team.`
    );
  }

  // Only require & hash DEV_QA_USER_PASSWORD when at least one reserved dev user must be created.
  // Existing users never have their password hashes or profiles overwritten on reruns.
  let passwordHash: string | null = null;
  if (needsPasswordHash) {
    const validatedPassword = resolveValidatedDevPassword(
      options.devPassword ?? options.env.DEV_QA_USER_PASSWORD
    );
    passwordHash = await hashFn(validatedPassword);
  }

  // 2. Seed Plan catalog & Team + Memberships + ACTIVE TEAM Subscription on deterministic Shard first
  let teamCreated = false;
  let subscriptionCreated = false;
  const membershipActionByUser = new Map<string, 'created' | 'reused'>();

  await shard.$transaction(async (tx: any) => {
    if (typeof tx.plan?.upsert === 'function') {
      const tiers: DevSeedPlanTier[] = ['STARTER', 'TEAM', 'BUSINESS'];
      for (const tier of tiers) {
        const entry = PRD_PLAN_CATALOG[tier];
        await tx.plan.upsert({
          where: { tier },
          create: {
            tier,
            name: entry.name,
            monthlyCents: entry.monthlyCents,
            includedSeats: entry.includedSeats,
            extraSeatCents: entry.extraSeatCents,
          },
          update: {
            name: entry.name,
            monthlyCents: entry.monthlyCents,
            includedSeats: entry.includedSeats,
            extraSeatCents: entry.extraSeatCents,
          },
        });
      }
    }

    if (!existingTeam) {
      await tx.team.create({
        data: {
          id: DEV_QA_TEAM_ID,
          name: DEV_QA_TEAM_NAME,
          ownerUserId: DEV_QA_OWNER_USER_ID,
        },
      });
      teamCreated = true;
    }

    for (const spec of DEV_QA_USERS) {
      const present = existingMemberships.some((m) => m.userId === spec.id);
      if (present) {
        membershipActionByUser.set(spec.id, 'reused');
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
        membershipActionByUser.set(spec.id, 'created');
      }
    }

    if (!existingSub) {
      const periodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
      await tx.subscription.create({
        data: {
          id: DEV_QA_SUBSCRIPTION_ID,
          teamId: DEV_QA_TEAM_ID,
          status: 'ACTIVE',
          planTier: 'TEAM',
          extraSeats: 0,
          billingAnchorDay: 1,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          version: 1,
        },
      });
      subscriptionCreated = true;
    }
  });

  // 3. Seed Directory Users (non-destructive if present), UserSettings, and UserTeam pointers
  // Wrapped in directory.$transaction when available so Directory writes stay atomic without claiming cross-DB 2PC.
  const runDirectoryWrites = async (dirTx: any): Promise<DevSeedResult['users']> => {
    const summaries: DevSeedResult['users'] = [];

    for (const spec of DEV_QA_USERS) {
      let userAction: 'created' | 'reused' = 'reused';
      let dirUser = existingUsersById.get(spec.id);

      if (!dirUser) {
        dirUser = await dirTx.user.create({
          data: {
            id: spec.id,
            email: spec.email,
            displayName: spec.displayName,
            passwordHash: passwordHash!,
            emailVerifiedAt: now,
            authEpoch: 0,
          },
        });
        userAction = 'created';
      }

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

      let userTeamAction: 'created' | 'reused' = 'reused';
      const existingPointer = await findDirectoryUserTeam(dirTx, spec.id, DEV_QA_TEAM_ID);
      if (!existingPointer) {
        await dirTx.userTeam.create({
          data: {
            userId: spec.id,
            teamId: DEV_QA_TEAM_ID,
            role: spec.role,
            teamName: DEV_QA_TEAM_NAME,
          },
        });
        userTeamAction = 'created';
      }

      summaries.push({
        id: dirUser.id,
        email: dirUser.email,
        role: spec.role,
        action: userAction,
        userTeamAction,
        membershipAction: membershipActionByUser.get(spec.id) ?? 'reused',
      });
    }

    return summaries;
  };

  const userSummaries =
    typeof (directory as any).$transaction === 'function'
      ? await (directory as any).$transaction(runDirectoryWrites)
      : await runDirectoryWrites(directory);

  // 4. Verify live seat capacity against subscription policy without bypassing PRD math
  const [finalSub, finalMemberships] = await Promise.all([
    shard.subscription.findUnique({ where: { teamId: DEV_QA_TEAM_ID } }),
    shard.membership.findMany({ where: { teamId: DEV_QA_TEAM_ID } }),
  ]);

  const seatLimit = getSeatLimitForSubscription(finalSub, now.getTime());
  const seatsUsed = countUsedSeats(finalMemberships, ownerCountsAsSeat);

  return {
    teamId: DEV_QA_TEAM_ID,
    teamName: DEV_QA_TEAM_NAME,
    shardIndex,
    subscriptionStatus: 'ACTIVE',
    planTier: 'TEAM',
    seatLimit,
    seatsUsed,
    availableSeats: Math.max(0, seatLimit - seatsUsed),
    teamCreated,
    subscriptionCreated,
    users: userSummaries,
  };
}

/**
 * Inspects and summarizes exact QA-owned records eligible for cleanup without mutating any table.
 */
export async function previewDevActiveTeamCleanup(
  deps: DevSeedDependencies,
  options: { env: DevSeedEnvInput; allowTestEnv?: boolean }
): Promise<DevSeedCleanupPreview> {
  assertDevSeedEnvironmentSafe(options.env, { allowTestEnv: options.allowTestEnv });

  const shardIndex = resolveTeamShard(DEV_QA_TEAM_ID);
  const shard = deps.getShardClient(shardIndex);
  const directory = deps.directoryPrisma;

  const team = await shard.team.findUnique({ where: { id: DEV_QA_TEAM_ID } });
  const teamFound = Boolean(team);
  const teamOwnershipVerified =
    !team ||
    (team.name === DEV_QA_TEAM_NAME && team.ownerUserId === DEV_QA_OWNER_USER_ID);

  const [
    activityRecords,
    swapRequests,
    shifts,
    invites,
    notificationLogs,
    billingQuotes,
    paymentAttempts,
    idempotencyRecords,
    ledgerEntries,
    subscriptions,
    memberships,
    userTeamsForQaTeam,
  ] = await Promise.all([
    safeCount(shard, 'activityRecord', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'swapRequest', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'shift', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'invite', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'notificationLog', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'billingQuote', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'paymentAttempt', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'idempotencyRecord', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'ledgerEntry', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'subscription', { teamId: DEV_QA_TEAM_ID }),
    safeCount(shard, 'membership', { teamId: DEV_QA_TEAM_ID }),
    safeCount(directory, 'userTeam', { teamId: DEV_QA_TEAM_ID }),
  ]);

  let refreshTokens = 0;
  let passwordResetTokens = 0;
  let devices = 0;
  let userSettings = 0;
  const eligibleUserIds: string[] = [];
  const skippedUserIds: string[] = [];

  const shard0 = deps.getShardClient(0);
  const shard1 = deps.getShardClient(1);

  for (const spec of DEV_ALL_QA_USERS) {
    const dirUser = await directory.user.findUnique({ where: { id: spec.id } });
    const [allUserTeams, shard0Memberships, shard1Memberships] = await Promise.all([
      directory.userTeam.findMany({ where: { userId: spec.id } }),
      shard0.membership.findMany({ where: { userId: spec.id } }),
      shard1.membership.findMany({ where: { userId: spec.id } }),
    ]);

    const otherTeamPointers = allUserTeams.filter((ut) => ut.teamId !== DEV_QA_TEAM_ID);
    const hasOtherShardMembership =
      shard0Memberships.some((m) => m.teamId !== DEV_QA_TEAM_ID) ||
      shard1Memberships.some((m) => m.teamId !== DEV_QA_TEAM_ID);

    if (!dirUser) continue;

    if (
      dirUser.email.toLowerCase() !== spec.email.toLowerCase() ||
      otherTeamPointers.length > 0 ||
      hasOtherShardMembership
    ) {
      skippedUserIds.push(spec.id);
      continue;
    }

    eligibleUserIds.push(spec.id);
    refreshTokens += await safeCount(directory, 'refreshToken', { userId: spec.id });
    passwordResetTokens += await safeCount(directory, 'passwordResetToken', { userId: spec.id });
    devices += await safeCount(directory, 'device', { userId: spec.id });
    userSettings += await safeCount(directory, 'userSettings', { userId: spec.id });
  }

  return {
    teamId: DEV_QA_TEAM_ID,
    teamName: DEV_QA_TEAM_NAME,
    shardIndex,
    teamFound,
    teamOwnershipVerified,
    hasImmutableLedgerEntries: ledgerEntries > 0,
    shardCounts: {
      activityRecords,
      swapRequests,
      shifts,
      invites,
      notificationLogs,
      billingQuotes,
      paymentAttempts,
      idempotencyRecords,
      ledgerEntries,
      subscriptions,
      memberships,
      teams: teamFound ? 1 : 0,
    },
    directoryCounts: {
      userTeamsForQaTeam,
      qaUsersEligibleForDeletion: eligibleUserIds.length,
      qaUsersSkippedDueToOtherTeams: skippedUserIds.length,
      refreshTokens,
      passwordResetTokens,
      devices,
      userSettings,
    },
    eligibleUserIds,
    skippedUserIds,
  };
}

/**
 * Computes a cleanup preview first, verifies strict QA record ownership, and deletes ONLY
 * verified QA-owned records when both `ALLOW_DEV_SEED=true` and `--confirm-dev` are provided.
 */
export async function cleanupDevActiveTeam(
  deps: DevSeedDependencies,
  options: {
    env: DevSeedEnvInput;
    confirmDev: boolean;
    previewOnly?: boolean;
    allowTestEnv?: boolean;
  }
): Promise<DevSeedCleanupResult> {
  const preview = await previewDevActiveTeamCleanup(deps, {
    env: options.env,
    allowTestEnv: options.allowTestEnv,
  });

  if (options.previewOnly) {
    return {
      executed: false,
      preview,
      deletedShardRecords: 0,
      deletedDirectoryUserTeams: 0,
      deletedDirectoryUsers: 0,
    };
  }

  assertDevWriteAuthorized(options.env, options.confirmDev, 'cleanup');

  if (!preview.teamOwnershipVerified) {
    throw new DevSeedCollisionError(
      'TEAM_OWNERSHIP_MISMATCH',
      `Refusing cleanup: team ${DEV_QA_TEAM_ID} does not match expected QA team name and owner.`
    );
  }

  if (preview.hasImmutableLedgerEntries) {
    throw new DevSeedSafetyError(
      'IMMUTABLE_LEDGER_PRESENT',
      `Refusing cleanup: LedgerEntry rows exist for ${DEV_QA_TEAM_ID} and cannot be deleted due to append-only triggers.`
    );
  }

  const shard = deps.getShardClient(preview.shardIndex);
  const directory = deps.directoryPrisma;

  let deletedShardRecords = 0;

  await shard.$transaction(async (tx: any) => {
    const scopedDelete = async (model: string, where: Record<string, unknown>) => {
      if (typeof tx[model]?.deleteMany === 'function') {
        const res = await tx[model].deleteMany({ where });
        deletedShardRecords += res?.count ?? 0;
      }
    };

    // Child-before-parent order respecting ON DELETE RESTRICT foreign keys
    await scopedDelete('activityRecord', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('swapRequest', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('shift', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('invite', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('notificationLog', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('idempotencyRecord', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('billingQuote', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('paymentAttempt', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('subscription', {
      teamId: DEV_QA_TEAM_ID,
      id: DEV_QA_SUBSCRIPTION_ID,
    });
    await scopedDelete('membership', { teamId: DEV_QA_TEAM_ID });
    await scopedDelete('team', {
      id: DEV_QA_TEAM_ID,
      name: DEV_QA_TEAM_NAME,
      ownerUserId: DEV_QA_OWNER_USER_ID,
    });
  });

  let deletedDirectoryUserTeams = 0;
  let deletedDirectoryUsers = 0;

  const runDirectoryCleanup = async (dirTx: any) => {
    // Delete ALL UserTeam pointers referencing the reserved QA team (including future invited users)
    // while keeping unrelated UserTeam rows and real User accounts completely intact.
    const utRes = await dirTx.userTeam.deleteMany({
      where: {
        teamId: DEV_QA_TEAM_ID,
      },
    });
    deletedDirectoryUserTeams = utRes?.count ?? 0;

    for (const userId of preview.eligibleUserIds) {
      const spec = DEV_ALL_QA_USERS.find((u) => u.id === userId)!;
      const delRes = await dirTx.user.deleteMany({
        where: {
          id: spec.id,
          email: spec.email,
        },
      });
      deletedDirectoryUsers += delRes?.count ?? 0;
    }
  };

  if (typeof (directory as any).$transaction === 'function') {
    await (directory as any).$transaction(runDirectoryCleanup);
  } else {
    await runDirectoryCleanup(directory);
  }

  return {
    executed: true,
    preview,
    deletedShardRecords,
    deletedDirectoryUserTeams,
    deletedDirectoryUsers,
  };
}

async function findDirectoryUserTeam(
  directory: DirectoryPrismaClient,
  userId: string,
  teamId: string
): Promise<any | null> {
  const list = await directory.userTeam.findMany({ where: { userId } });
  return list.find((ut) => ut.teamId === teamId) ?? null;
}

async function findShardSubscriptionById(
  shard: ShardPrismaClient,
  subscriptionId: string
): Promise<any | null> {
  if (typeof shard.subscription?.findUnique !== 'function') return null;
  try {
    return await shard.subscription.findUnique({ where: { id: subscriptionId } });
  } catch {
    return null;
  }
}

async function safeCount(
  client: any,
  model: string,
  where: Record<string, unknown>
): Promise<number> {
  if (typeof client?.[model]?.count === 'function') {
    return await client[model].count({ where });
  }
  if (typeof client?.[model]?.findMany === 'function') {
    const rows = await client[model].findMany({ where });
    return Array.isArray(rows) ? rows.length : 0;
  }
  return 0;
}
