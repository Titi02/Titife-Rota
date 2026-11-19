/**
 * Rota — CLI Runner for 10,000-Record Activity Feed Seed Generator (Batch 3.B)
 *
 * Usage:
 *   Dry-run generation (safe preview, no DB writes):
 *     ALLOW_DEV_SEED=true npx tsx scripts/seed-activity.ts --team-id=<uuid> --dry-run
 *
 *   Execute 10,000-record seed against local shard:
 *     ALLOW_DEV_SEED=true npx tsx scripts/seed-activity.ts --team-id=<uuid> --confirm-dev
 *
 *   Dry-run cleanup (preview records to delete):
 *     ALLOW_DEV_SEED=true npx tsx scripts/seed-activity.ts --team-id=<uuid> --cleanup --dry-run
 *
 *   Execute cleanup (removes seed records only):
 *     ALLOW_DEV_SEED=true npx tsx scripts/seed-activity.ts --team-id=<uuid> --cleanup --confirm-dev
 */

import { ShardIndex } from '@rota/shared/router';
import { resolveAndLoadEnv } from '../src/config/env.js';
import { getShard0Client, getShard1Client } from '../src/db/client.js';
import { defaultActivityCache } from '../src/modules/activity/activity.cache.js';
import {
  seedActivityRecords,
  cleanupSeedActivityRecords,
  DEFAULT_SEED_COUNT,
  DEFAULT_BATCH_SIZE,
  DEFAULT_SPAN_DAYS,
  ActivitySeedSafetyError,
} from '../src/db/activitySeed.js';

export interface ParsedActivityCliArgs {
  teamId?: string;
  count: number;
  batchSize: number;
  spanDays: number;
  dryRun: boolean;
  cleanup: boolean;
  confirmDev: boolean;
  help: boolean;
}

export function parseActivityCliArgs(argv: string[]): ParsedActivityCliArgs {
  const result: ParsedActivityCliArgs = {
    count: DEFAULT_SEED_COUNT,
    batchSize: DEFAULT_BATCH_SIZE,
    spanDays: DEFAULT_SPAN_DAYS,
    dryRun: false,
    cleanup: false,
    confirmDev: false,
    help: false,
  };

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      result.help = true;
    } else if (arg === '--dry-run') {
      result.dryRun = true;
    } else if (arg === '--cleanup') {
      result.cleanup = true;
    } else if (arg === '--confirm-dev') {
      result.confirmDev = true;
    } else if (arg.startsWith('--team-id=')) {
      result.teamId = arg.slice('--team-id='.length).trim();
    } else if (arg.startsWith('--count=')) {
      const val = parseInt(arg.slice('--count='.length), 10);
      if (!isNaN(val) && val > 0) result.count = val;
    } else if (arg.startsWith('--batch-size=')) {
      const val = parseInt(arg.slice('--batch-size='.length), 10);
      if (!isNaN(val) && val > 0) result.batchSize = val;
    } else if (arg.startsWith('--span-days=')) {
      const val = parseInt(arg.slice('--span-days='.length), 10);
      if (!isNaN(val) && val > 0) result.spanDays = val;
    }
  }

  return result;
}

export async function runCli(): Promise<void> {
  const args = parseActivityCliArgs(process.argv.slice(2));

  if (args.help) {
    console.log(`
Rota — Activity Feed Seed Generator CLI
Options:
  --team-id=<uuid>     (Required) Team ID scoping the activity records
  --count=<n>          Number of records to generate (default: 10000)
  --batch-size=<n>     Insert batch chunk size (default: 1000)
  --span-days=<n>      Historical span in days (default: 90)
  --dry-run            In-memory simulation with zero DB mutations
  --cleanup            Purge seed-generated records for the target team
  --confirm-dev        Explicit confirmation flag required for DB writes
  --help, -h           Show this help message
`);
    return;
  }

  resolveAndLoadEnv();

  if (!args.teamId) {
    console.error('[ERROR] Missing required --team-id=<uuid> argument.');
    process.exit(1);
  }

  const shard0Prisma = getShard0Client();
  const shard1Prisma = getShard1Client();

  if (!shard0Prisma || !shard1Prisma) {
    console.error('[FATAL] Both Shard 0 and Shard 1 clients must be configured.');
    process.exit(1);
  }

  const getShardClient = (idx: ShardIndex) => (idx === 0 ? shard0Prisma : shard1Prisma);
  const invalidateCache = async (teamId: string) => {
    await defaultActivityCache.invalidate(teamId);
  };

  try {
    if (args.cleanup) {
      console.log(`[ACTIVITY_SEED_CLEANUP] Starting cleanup for team ${args.teamId}...`);
      const cleanupResult = await cleanupSeedActivityRecords(
        { getShardClient, invalidateCache },
        {
          teamId: args.teamId,
          confirmDev: args.confirmDev,
          dryRun: args.dryRun,
        }
      );

      console.log(
        JSON.stringify(
          {
            status: cleanupResult.dryRun ? 'DRY_RUN_CLEANUP_PREVIEW' : 'CLEANUP_SUCCESS',
            teamId: cleanupResult.teamId,
            shardIndex: cleanupResult.shardIndex,
            targetDatabase: cleanupResult.targetDatabase,
            eligibleRecordsFound: cleanupResult.eligibleCount,
            recordsDeleted: cleanupResult.deletedCount,
            dryRun: cleanupResult.dryRun,
            durationMs: cleanupResult.durationMs,
          },
          null,
          2
        )
      );

      if (cleanupResult.dryRun) {
        console.log('[INFO] Dry-run preview complete. Pass --confirm-dev to execute deletion.');
      }
      return;
    }

    console.log(
      `[ACTIVITY_SEED_START] Preparing ${args.count} records for team ${args.teamId} (dryRun=${args.dryRun})...`
    );

    const seedResult = await seedActivityRecords(
      { getShardClient, invalidateCache },
      {
        teamId: args.teamId,
        count: args.count,
        batchSize: args.batchSize,
        spanDays: args.spanDays,
        dryRun: args.dryRun,
        confirmDev: args.confirmDev,
      }
    );

    console.log(
      JSON.stringify(
        {
          status: seedResult.dryRun ? 'DRY_RUN_SUCCESS' : 'SEED_SUCCESS',
          teamId: seedResult.teamId,
          shardIndex: seedResult.shardIndex,
          targetDatabase: seedResult.targetDatabase,
          requestedCount: seedResult.requestedCount,
          generatedCount: seedResult.generatedCount,
          insertedCount: seedResult.insertedCount,
          skippedExistingCount: seedResult.skippedExistingCount,
          batchCount: seedResult.batchCount,
          batchSize: seedResult.batchSize,
          dryRun: seedResult.dryRun,
          durationMs: seedResult.durationMs,
          distribution: {
            total: seedResult.distribution.totalCount,
            types: seedResult.distribution.typeDistribution,
            timestampRange: {
              oldest: seedResult.distribution.oldestTimestamp,
              newest: seedResult.distribution.newestTimestamp,
            },
            clusterCount: seedResult.distribution.clusterCount,
          },
        },
        null,
        2
      )
    );

    if (seedResult.dryRun) {
      console.log(
        '[INFO] Dry-run preview completed successfully with ZERO database mutations. Pass --confirm-dev to execute.'
      );
    }
  } catch (err) {
    if (err instanceof ActivitySeedSafetyError) {
      console.error(`[SAFETY_ERROR] [${err.code}]: ${err.message}`);
    } else {
      console.error('[UNEXPECTED_ERROR]:', err);
    }
    process.exit(1);
  }
}

// Only invoke CLI runner when executed directly
if (process.argv[1]?.includes('seed-activity')) {
  void runCli();
}
