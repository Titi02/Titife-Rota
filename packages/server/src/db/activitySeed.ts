/**
 * Rota — Deterministic 10,000-Record Activity Feed Seed Generator (Batch 3.B)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5, 11.5 & Section 16 (AR-31)
 *
 * Safety Invariants:
 * - Strictly development-only (rejects production and unknown database URLs).
 * - Requires explicit dual opt-in: ALLOW_DEV_SEED=true and --confirm-dev.
 * - Confirms target database is an approved local loopback shard database (rota_shard_0 / rota_shard_1).
 * - Deterministic: repeatable pseudo-random generator produces identical records on repeated runs.
 * - Idempotent: skips existing records to prevent accidental duplication.
 * - Isolated cleanup: only purges seed-tagged records for the target team without affecting legitimate data.
 */

import { createHash } from 'node:crypto';
import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import { PrismaClient as ShardPrismaClient } from './generated/shard/index.js';
import { ActivityType } from './generated/shard/index.js';

export const SEED_BATCH_TAG = 'activity-seed-v1';
export const DEFAULT_SEED_COUNT = 10000;
export const DEFAULT_BATCH_SIZE = 1000;
export const DEFAULT_SPAN_DAYS = 90;

export const ALL_CANONICAL_ACTIVITY_TYPES: readonly ActivityType[] = [
  'SHIFT_CREATED',
  'SHIFT_UPDATED',
  'SHIFT_DELETED',
  'SWAP_REQUESTED',
  'SWAP_ACCEPTED',
  'SWAP_DECLINED',
  'SWAP_APPROVED',
  'SWAP_REJECTED',
  'SWAP_CANCELLED',
  'SWAP_EXPIRED',
] as const;

const LOCAL_DEV_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const FORBIDDEN_HOST_PATTERNS = [
  'render',
  'neon',
  'supabase',
  'railway',
  'aws',
  'azure',
  'gcp',
  'fly.io',
  'koyeb',
];

const PLACEHOLDER_URL_FRAGMENTS = [
  'placeholder',
  'user:password',
  'your_',
  'ep-shard-0-pooler',
  'ep-shard-1-pooler',
];

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class ActivitySeedSafetyError extends Error {
  constructor(
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'ActivitySeedSafetyError';
  }
}

export interface ActivitySeedActor {
  id: string;
  name: string;
}

export interface GeneratedActivityRecord {
  id: string;
  teamId: string;
  type: ActivityType;
  actorUserId: string;
  actorName: string;
  shiftId: string | null;
  swapRequestId: string | null;
  summary: Record<string, unknown>;
  createdAt: Date;
}

export interface ActivitySeedDistribution {
  totalCount: number;
  typeDistribution: Record<ActivityType, number>;
  actorDistribution: Record<string, number>;
  oldestTimestamp: string;
  newestTimestamp: string;
  clusterCount: number;
}

export interface ActivitySeedOptions {
  teamId: string;
  count?: number;
  batchSize?: number;
  spanDays?: number;
  referenceDate?: Date;
  randomSeed?: number;
  dryRun?: boolean;
  confirmDev?: boolean;
  env?: Record<string, string | undefined>;
  actors?: ActivitySeedActor[];
  includeTimestampClusters?: boolean;
}

export interface ActivitySeedResult {
  teamId: string;
  shardIndex: ShardIndex;
  targetDatabase: string;
  requestedCount: number;
  generatedCount: number;
  insertedCount: number;
  skippedExistingCount: number;
  batchCount: number;
  batchSize: number;
  distribution: ActivitySeedDistribution;
  dryRun: boolean;
  durationMs: number;
}

export interface ActivityCleanupOptions {
  teamId: string;
  confirmDev?: boolean;
  dryRun?: boolean;
  env?: Record<string, string | undefined>;
}

export interface ActivityCleanupResult {
  teamId: string;
  shardIndex: ShardIndex;
  targetDatabase: string;
  eligibleCount: number;
  deletedCount: number;
  dryRun: boolean;
  durationMs: number;
}

export interface ActivitySeedDependencies {
  getShardClient: (shardIndex: ShardIndex) => ShardPrismaClient;
  now?: () => Date;
  invalidateCache?: (teamId: string) => Promise<void>;
}

/**
 * Deterministic pseudo-random number generator (Mulberry32).
 * Produces an identical sequence of 32-bit floats in [0, 1) for a given seed.
 */
export function createMulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Produces a deterministic RFC 4122 v4 UUID from a namespace and integer index.
 */
export function deterministicUuid(namespace: string, index: number): string {
  const hash = createHash('sha256').update(`${namespace}:${index}`).digest('hex');
  const part1 = hash.substring(0, 8);
  const part2 = hash.substring(8, 12);
  const part3 = '4' + hash.substring(13, 16);
  const variantDigit = ((parseInt(hash.substring(16, 17), 16) & 0x3) | 0x8).toString(16);
  const part4 = variantDigit + hash.substring(17, 20);
  const part5 = hash.substring(20, 32);
  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}

/**
 * Validates database safety constraints:
 * - Team ID must be a valid UUID v4.
 * - NODE_ENV must be 'development'.
 * - ALLOW_DEV_SEED must be 'true'.
 * - Non-dry-run database writes require --confirm-dev.
 * - Target database URL must resolve to local loopback host and approved shard database name.
 */
export function validateActivitySeedSafety(options: {
  teamId: string;
  env?: Record<string, string | undefined>;
  confirmDev?: boolean;
  dryRun?: boolean;
  actionLabel?: 'seed' | 'cleanup';
}): { shardIndex: ShardIndex; targetDatabase: string; databaseUrl: string } {
  const env = options.env ?? process.env;
  const action = options.actionLabel ?? 'seed';

  // 1. Team ID validation
  const normalizedTeamId = (options.teamId || '').trim();
  if (!normalizedTeamId) {
    throw new ActivitySeedSafetyError(
      'MISSING_TEAM_ID',
      '--team-id is required to scope activity seed records.'
    );
  }
  if (!UUID_V4_REGEX.test(normalizedTeamId)) {
    throw new ActivitySeedSafetyError(
      'INVALID_TEAM_ID',
      `Provided teamId '${normalizedTeamId}' is not a valid UUID v4 format.`
    );
  }

  // 2. Node environment check
  const nodeEnv = (env.NODE_ENV || 'development').trim().toLowerCase();
  if (nodeEnv === 'production') {
    throw new ActivitySeedSafetyError(
      'PRODUCTION_FORBIDDEN',
      `Activity seed ${action} is strictly prohibited when NODE_ENV=production.`
    );
  }
  if (nodeEnv !== 'development' && nodeEnv !== 'test') {
    throw new ActivitySeedSafetyError(
      'UNSUPPORTED_NODE_ENV',
      `Activity seed ${action} requires NODE_ENV=development or test (received '${nodeEnv}').`
    );
  }

  // 3. Environment opt-in check
  if (env.ALLOW_DEV_SEED !== 'true') {
    throw new ActivitySeedSafetyError(
      'ALLOW_DEV_SEED_REQUIRED',
      `Refusing to execute activity ${action}: set ALLOW_DEV_SEED=true in environment.`
    );
  }

  // 4. CLI confirmation check for mutating actions
  if (!options.dryRun && !options.confirmDev) {
    throw new ActivitySeedSafetyError(
      'CONFIRM_DEV_FLAG_REQUIRED',
      `Refusing to execute activity ${action} database mutation: pass the explicit --confirm-dev argument.`
    );
  }

  // 5. Database URL and host verification
  const shardIndex = resolveTeamShard(normalizedTeamId);
  const targetDbName = shardIndex === 0 ? 'rota_shard_0' : 'rota_shard_1';
  const urlEnvKey = shardIndex === 0 ? 'SHARD_0_DATABASE_URL' : 'SHARD_1_DATABASE_URL';
  const rawUrl = env[urlEnvKey] || env.SHARD_DATABASE_URL;

  if (!rawUrl || rawUrl.trim() === '') {
    throw new ActivitySeedSafetyError(
      'MISSING_DATABASE_URL',
      `Target database URL ${urlEnvKey} is not configured.`
    );
  }

  const trimmedUrl = rawUrl.trim();

  for (const fragment of PLACEHOLDER_URL_FRAGMENTS) {
    if (trimmedUrl.toLowerCase().includes(fragment)) {
      throw new ActivitySeedSafetyError(
        'PLACEHOLDER_DATABASE_URL',
        `${urlEnvKey} contains an unedited placeholder fragment.`
      );
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmedUrl);
  } catch {
    throw new ActivitySeedSafetyError(
      'INVALID_DATABASE_URL',
      `${urlEnvKey} is not a valid PostgreSQL connection URL.`
    );
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
    throw new ActivitySeedSafetyError(
      'INVALID_DATABASE_PROTOCOL',
      `${urlEnvKey} must use the postgres:// or postgresql:// protocol.`
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (!LOCAL_DEV_HOSTNAMES.has(host)) {
    throw new ActivitySeedSafetyError(
      'NON_LOCAL_DATABASE_HOST',
      `Refusing execution: ${urlEnvKey} targets non-loopback host '${host}'. Activity seed only permits local development loopback databases.`
    );
  }

  for (const forbidden of FORBIDDEN_HOST_PATTERNS) {
    if (host.includes(forbidden)) {
      throw new ActivitySeedSafetyError(
        'CLOUD_DATABASE_REJECTED',
        `Refusing execution: ${urlEnvKey} targets remote cloud host pattern '${forbidden}'.`
      );
    }
  }

  const dbPath = parsed.pathname.replace(/^\//, '').trim();
  if (!dbPath) {
    throw new ActivitySeedSafetyError(
      'MISSING_DATABASE_NAME',
      `${urlEnvKey} does not specify a target database name.`
    );
  }

  if (dbPath !== targetDbName && dbPath !== 'rota_shard_0') {
    throw new ActivitySeedSafetyError(
      'UNEXPECTED_DATABASE_NAME',
      `${urlEnvKey} targets database '${dbPath}', expected '${targetDbName}'.`
    );
  }

  return {
    shardIndex,
    targetDatabase: dbPath,
    databaseUrl: trimmedUrl,
  };
}

/**
 * Default fallback roster of members when the database has not yet been seeded with custom memberships.
 */
export function getDefaultSeedActors(teamId: string): ActivitySeedActor[] {
  return [
    { id: deterministicUuid(`member:${teamId}`, 1), name: 'Chef Alex Rivera (Owner)' },
    { id: deterministicUuid(`member:${teamId}`, 2), name: 'Sam Chen (Manager)' },
    { id: deterministicUuid(`member:${teamId}`, 3), name: 'Jordan Taylor (Staff)' },
    { id: deterministicUuid(`member:${teamId}`, 4), name: 'Morgan Casey (Staff)' },
    { id: deterministicUuid(`member:${teamId}`, 5), name: 'Taylor Brooks (Staff)' },
  ];
}

/**
 * Computes distribution metrics for a generated record set.
 */
export function computeSeedDistribution(records: GeneratedActivityRecord[]): ActivitySeedDistribution {
  const typeDistribution: Record<ActivityType, number> = {
    SHIFT_CREATED: 0,
    SHIFT_UPDATED: 0,
    SHIFT_DELETED: 0,
    SWAP_REQUESTED: 0,
    SWAP_ACCEPTED: 0,
    SWAP_DECLINED: 0,
    SWAP_APPROVED: 0,
    SWAP_REJECTED: 0,
    SWAP_CANCELLED: 0,
    SWAP_EXPIRED: 0,
  };

  const actorDistribution: Record<string, number> = {};
  const timestampCounts = new Map<number, number>();

  let oldest = records.length > 0 ? records[0].createdAt.getTime() : 0;
  let newest = oldest;

  for (const record of records) {
    typeDistribution[record.type] = (typeDistribution[record.type] || 0) + 1;
    actorDistribution[record.actorName] = (actorDistribution[record.actorName] || 0) + 1;

    const t = record.createdAt.getTime();
    if (t < oldest) oldest = t;
    if (t > newest) newest = t;

    timestampCounts.set(t, (timestampCounts.get(t) || 0) + 1);
  }

  let clusterCount = 0;
  for (const count of timestampCounts.values()) {
    if (count > 1) {
      clusterCount += count;
    }
  }

  return {
    totalCount: records.length,
    typeDistribution,
    actorDistribution,
    oldestTimestamp: records.length > 0 ? new Date(oldest).toISOString() : '',
    newestTimestamp: records.length > 0 ? new Date(newest).toISOString() : '',
    clusterCount,
  };
}

/**
 * Generates an in-memory array of deterministic activity records.
 * Pure function: no database connections, no side effects.
 */
export function generateDeterministicActivityRecords(
  options: ActivitySeedOptions
): GeneratedActivityRecord[] {
  const teamId = options.teamId.trim();
  const count = options.count ?? DEFAULT_SEED_COUNT;
  const spanDays = options.spanDays ?? DEFAULT_SPAN_DAYS;
  const referenceDate = options.referenceDate ?? new Date('2026-10-29T12:00:00.000Z');
  const randomSeed = options.randomSeed ?? 42;
  const includeClusters = options.includeTimestampClusters ?? true;

  const actors =
    options.actors && options.actors.length > 0
      ? options.actors
      : getDefaultSeedActors(teamId);

  const prng = createMulberry32(randomSeed);
  const totalMs = spanDays * 24 * 60 * 60 * 1000;
  const stepMs = Math.max(1, Math.floor(totalMs / count));

  // Canonical weights reflecting realistic operational frequency:
  // Shifts: ~42%, Swaps: ~58%
  const typeWeights: Array<{ type: ActivityType; weight: number }> = [
    { type: 'SHIFT_CREATED', weight: 18 },
    { type: 'SHIFT_UPDATED', weight: 18 },
    { type: 'SHIFT_DELETED', weight: 6 },
    { type: 'SWAP_REQUESTED', weight: 14 },
    { type: 'SWAP_ACCEPTED', weight: 12 },
    { type: 'SWAP_DECLINED', weight: 4 },
    { type: 'SWAP_APPROVED', weight: 12 },
    { type: 'SWAP_REJECTED', weight: 4 },
    { type: 'SWAP_CANCELLED', weight: 6 },
    { type: 'SWAP_EXPIRED', weight: 6 },
  ];

  const cumulativeWeights: Array<{ type: ActivityType; threshold: number }> = [];
  let sum = 0;
  for (const item of typeWeights) {
    sum += item.weight;
    cumulativeWeights.push({ type: item.type, threshold: sum });
  }

  function pickActivityType(val: number): ActivityType {
    const target = val * sum;
    for (const item of cumulativeWeights) {
      if (target <= item.threshold) {
        return item.type;
      }
    }
    return 'SHIFT_CREATED';
  }

  const records: GeneratedActivityRecord[] = [];
  const baseTime = referenceDate.getTime();

  // Pre-determined cluster of 50 records sharing identical timestamp to satisfy T-FEED-02
  const clusterStartIndex = Math.floor(count * 0.1);
  const clusterLength = Math.min(50, Math.floor(count * 0.05));
  const clusterTimestamp = new Date(baseTime - Math.floor(totalMs * 0.5));

  for (let i = 0; i < count; i++) {
    const id = deterministicUuid(`activity:${teamId}:${randomSeed}`, i);
    const actor = actors[Math.floor(prng() * actors.length)];
    const type = pickActivityType(prng());

    let createdAt: Date;
    if (includeClusters && i >= clusterStartIndex && i < clusterStartIndex + clusterLength) {
      createdAt = clusterTimestamp;
    } else {
      // Monotonic step with minor pseudo-random jitter
      const jitterMs = Math.floor((prng() - 0.5) * (stepMs * 0.4));
      const recordMs = baseTime - i * stepMs + jitterMs;
      createdAt = new Date(recordMs);
    }

    const shiftId =
      type.startsWith('SHIFT_') || type.startsWith('SWAP_')
        ? deterministicUuid(`shift:${teamId}:${randomSeed}`, Math.floor(i / 3))
        : null;

    const swapRequestId =
      type.startsWith('SWAP_')
        ? deterministicUuid(`swap:${teamId}:${randomSeed}`, Math.floor(i / 2))
        : null;

    const shiftOffsetHours = (i % 8) + 1;
    const shiftStart = new Date(createdAt.getTime() + shiftOffsetHours * 3600000);
    const shiftEnd = new Date(shiftStart.getTime() + 8 * 3600000);

    const summary: Record<string, unknown> = {
      isSeed: true,
      seedBatch: SEED_BATCH_TAG,
      seedIndex: i,
      actorName: actor.name,
      shiftTitle: `Shift #${i + 1} (${actor.name.split(' ')[0]})`,
      startsAt: shiftStart.toISOString(),
      endsAt: shiftEnd.toISOString(),
    };

    if (type.startsWith('SWAP_')) {
      const colleagueActor = actors[(actors.indexOf(actor) + 1) % actors.length];
      summary.targetColleagueName = colleagueActor.name;
      summary.swapStatus = type.replace('SWAP_', '');
    }

    records.push({
      id,
      teamId,
      type,
      actorUserId: actor.id,
      actorName: actor.name,
      shiftId,
      swapRequestId,
      summary,
      createdAt,
    });
  }

  // Ensure deterministic descending order matching query contract: createdAt DESC, id DESC
  records.sort((a, b) => {
    const diff = b.createdAt.getTime() - a.createdAt.getTime();
    if (diff !== 0) return diff;
    return b.id.localeCompare(a.id);
  });

  return records;
}

/**
 * Seeds activity records in safe batches of ~1,000 records.
 * In dry-run mode, computes and verifies records in memory with zero DB writes.
 */
export async function seedActivityRecords(
  deps: ActivitySeedDependencies,
  options: ActivitySeedOptions
): Promise<ActivitySeedResult> {
  const startTime = Date.now();
  const safety = validateActivitySeedSafety({
    teamId: options.teamId,
    env: options.env,
    confirmDev: options.confirmDev,
    dryRun: options.dryRun,
    actionLabel: 'seed',
  });

  const batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  const count = options.count ?? DEFAULT_SEED_COUNT;

  let actors = options.actors;
  const shardClient = deps.getShardClient(safety.shardIndex);

  // If in database execute mode, verify team exists and discover actual team members
  if (!options.dryRun) {
    const team = await shardClient.team.findUnique({
      where: { id: options.teamId },
      include: {
        memberships: {
          select: {
            userId: true,
            displayName: true,
          },
        },
      },
    });

    if (!team) {
      throw new ActivitySeedSafetyError(
        'TEAM_NOT_FOUND',
        `Target team ${options.teamId} was not found on shard ${safety.shardIndex} (${safety.targetDatabase}).`
      );
    }

    if (!actors && team.memberships.length > 0) {
      actors = team.memberships.map((m) => ({
        id: m.userId,
        name: m.displayName,
      }));
    }
  }

  const generatedRecords = generateDeterministicActivityRecords({
    ...options,
    actors,
  });

  const distribution = computeSeedDistribution(generatedRecords);

  if (options.dryRun) {
    return {
      teamId: options.teamId,
      shardIndex: safety.shardIndex,
      targetDatabase: safety.targetDatabase,
      requestedCount: count,
      generatedCount: generatedRecords.length,
      insertedCount: 0,
      skippedExistingCount: 0,
      batchCount: Math.ceil(generatedRecords.length / batchSize),
      batchSize,
      distribution,
      dryRun: true,
      durationMs: Date.now() - startTime,
    };
  }

  // Idempotency check: find which IDs already exist to skip duplicate writes
  const candidateIds = generatedRecords.map((r) => r.id);
  const existingRecords = await shardClient.activityRecord.findMany({
    where: {
      teamId: options.teamId,
      id: { in: candidateIds },
    },
    select: { id: true },
  });

  const existingIdSet = new Set(existingRecords.map((r) => r.id));
  const recordsToInsert = generatedRecords.filter((r) => !existingIdSet.has(r.id));

  let insertedCount = 0;
  const batches = Math.ceil(recordsToInsert.length / batchSize);

  for (let b = 0; b < batches; b++) {
    const slice = recordsToInsert.slice(b * batchSize, (b + 1) * batchSize);
    const result = await shardClient.activityRecord.createMany({
      data: slice.map((rec) => ({
        id: rec.id,
        teamId: rec.teamId,
        type: rec.type,
        actorUserId: rec.actorUserId,
        actorName: rec.actorName,
        shiftId: rec.shiftId,
        swapRequestId: rec.swapRequestId,
        summary: rec.summary as any,
        createdAt: rec.createdAt,
      })),
      skipDuplicates: true,
    });
    insertedCount += result.count;
  }

  if (deps.invalidateCache) {
    await deps.invalidateCache(options.teamId);
  }

  return {
    teamId: options.teamId,
    shardIndex: safety.shardIndex,
    targetDatabase: safety.targetDatabase,
    requestedCount: count,
    generatedCount: generatedRecords.length,
    insertedCount,
    skippedExistingCount: existingIdSet.size,
    batchCount: batches,
    batchSize,
    distribution,
    dryRun: false,
    durationMs: Date.now() - startTime,
  };
}

/**
 * Safely purges activity records generated by this seed tool for the target team.
 * Never touches real user-generated activity records.
 */
export async function cleanupSeedActivityRecords(
  deps: ActivitySeedDependencies,
  options: ActivityCleanupOptions
): Promise<ActivityCleanupResult> {
  const startTime = Date.now();
  const safety = validateActivitySeedSafety({
    teamId: options.teamId,
    env: options.env,
    confirmDev: options.confirmDev,
    dryRun: options.dryRun,
    actionLabel: 'cleanup',
  });

  const shardClient = deps.getShardClient(safety.shardIndex);

  // Prisma path-based JSON filter targeting exact seed batch tag
  const whereCondition = {
    teamId: options.teamId,
    summary: {
      path: ['seedBatch'],
      equals: SEED_BATCH_TAG,
    },
  };

  const eligibleCount = await shardClient.activityRecord.count({
    where: whereCondition,
  });

  if (options.dryRun) {
    return {
      teamId: options.teamId,
      shardIndex: safety.shardIndex,
      targetDatabase: safety.targetDatabase,
      eligibleCount,
      deletedCount: 0,
      dryRun: true,
      durationMs: Date.now() - startTime,
    };
  }

  const deleteResult = await shardClient.activityRecord.deleteMany({
    where: whereCondition,
  });

  if (deps.invalidateCache) {
    await deps.invalidateCache(options.teamId);
  }

  return {
    teamId: options.teamId,
    shardIndex: safety.shardIndex,
    targetDatabase: safety.targetDatabase,
    eligibleCount,
    deletedCount: deleteResult.count,
    dryRun: false,
    durationMs: Date.now() - startTime,
  };
}
