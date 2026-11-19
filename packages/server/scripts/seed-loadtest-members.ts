/**
 * Rota Load-Test Synthetic Member Seeding & Cleanup CLI (Phase 4.C)
 *
 * Provisions 37 synthetic members (40 total with core QA members) for the 200-VU load test.
 * Strictly non-production, loopback-only, scoped strictly to DEV_QA_TEAM_ID.
 * Preserves the 10,000 activity records and 3 core QA members.
 *
 * Usage:
 *   Preview (Dry Run):
 *     npm run --workspace=@rota/server loadtest:seed:members -- --preview
 *   Execute Seed:
 *     ALLOW_DEV_SEED=true npm run --workspace=@rota/server loadtest:seed:members -- --confirm-dev
 *   Cleanup Preview:
 *     npm run --workspace=@rota/server loadtest:seed:members -- --cleanup --preview
 *   Execute Cleanup:
 *     ALLOW_DEV_SEED=true npm run --workspace=@rota/server loadtest:seed:members -- --cleanup --confirm-dev
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ShardIndex } from '@rota/shared/router';
import { resolveAndLoadEnv } from '../src/config/env.js';
import {
  getDirectoryClient,
  getShard0Client,
  getShard1Client,
} from '../src/db/client.js';
import { assertDevSeedEnvironmentSafe } from '../src/db/devSeed.js';
import {
  cleanupSyntheticMembersOnly,
  previewLoadtestMembers,
  seedLoadtestMembers,
} from '../src/db/loadtestMembers.js';

export interface ParsedCliArgs {
  cleanup: boolean;
  confirmDev: boolean;
  preview: boolean;
}

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  const flags = new Set(argv);
  return {
    cleanup: flags.has('--cleanup'),
    confirmDev: flags.has('--confirm-dev'),
    preview: flags.has('--preview'),
  };
}

async function runCli(): Promise<void> {
  resolveAndLoadEnv();

  const args = parseCliArgs(process.argv.slice(2));
  const envSnapshot = {
    NODE_ENV: process.env.NODE_ENV,
    ALLOW_DEV_SEED: process.env.ALLOW_DEV_SEED,
    DEV_QA_USER_PASSWORD: process.env.DEV_QA_USER_PASSWORD,
    OWNER_COUNTS_AS_SEAT: process.env.OWNER_COUNTS_AS_SEAT,
    DIRECTORY_DATABASE_URL: process.env.DIRECTORY_DATABASE_URL,
    SHARD_0_DATABASE_URL: process.env.SHARD_0_DATABASE_URL,
    SHARD_1_DATABASE_URL: process.env.SHARD_1_DATABASE_URL,
    SHARD_DATABASE_URL: process.env.SHARD_DATABASE_URL,
  };

  assertDevSeedEnvironmentSafe(envSnapshot);

  const directoryPrisma = getDirectoryClient();
  const shard0Prisma = getShard0Client();
  const shard1Prisma = getShard1Client();

  if (!directoryPrisma || !shard0Prisma || !shard1Prisma) {
    throw new Error(
      '[FATAL] Directory, Shard 0, and Shard 1 database clients must all be configured.'
    );
  }

  const getShardClient = (idx: ShardIndex) =>
    idx === 0 ? shard0Prisma : shard1Prisma;

  try {
    if (args.cleanup) {
      const previewOnly = args.preview || !args.confirmDev;
      const result = await cleanupSyntheticMembersOnly(
        { directoryPrisma, getShardClient },
        {
          env: envSnapshot,
          confirmDev: args.confirmDev,
          previewOnly,
        }
      );

      if (previewOnly) {
        console.log(
          '[LOADTEST_MEMBERS_CLEANUP_PREVIEW]',
          JSON.stringify(result, null, 2)
        );
        console.log(
          '[INFO] Cleanup preview complete (zero records deleted). Pass ALLOW_DEV_SEED=true and --confirm-dev to execute cleanup.'
        );
        return;
      }

      console.log(
        '[LOADTEST_MEMBERS_CLEANUP_DONE]',
        JSON.stringify(result, null, 2)
      );
      return;
    }

    // Default: Seed mode
    const previewOnly = args.preview || !args.confirmDev;
    if (previewOnly) {
      const preview = await previewLoadtestMembers(
        { directoryPrisma, getShardClient },
        { env: envSnapshot }
      );
      console.log(
        '[LOADTEST_MEMBERS_SEED_PREVIEW]',
        JSON.stringify(preview, null, 2)
      );
      console.log(
        '[INFO] Seed preview complete (zero database mutations). Pass ALLOW_DEV_SEED=true and --confirm-dev to execute seed.'
      );
      return;
    }

    const seeded = await seedLoadtestMembers(
      { directoryPrisma, getShardClient },
      {
        env: envSnapshot,
        confirmDev: args.confirmDev,
      }
    );

    console.log(
      '[LOADTEST_MEMBERS_SEED_DONE]',
      JSON.stringify(seeded, null, 2)
    );
  } finally {
    await Promise.allSettled([
      directoryPrisma.$disconnect(),
      shard0Prisma.$disconnect(),
      shard1Prisma.$disconnect(),
    ]);
  }
}

function safeResolveRealpath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync.native
      ? fs.realpathSync.native(resolved)
      : fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export function isCliMainModule(
  argvEntry: string | undefined,
  moduleUrl: string,
  platform: NodeJS.Platform = process.platform
): boolean {
  if (!argvEntry || argvEntry.trim() === '') return false;
  const entryPath = safeResolveRealpath(argvEntry);
  const selfPath = safeResolveRealpath(fileURLToPath(moduleUrl));
  if (platform === 'win32') {
    return entryPath.toLowerCase() === selfPath.toLowerCase();
  }
  return entryPath === selfPath;
}

if (isCliMainModule(process.argv[1], import.meta.url)) {
  runCli().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : 'Load-test member seed failed';
    console.error(`[FATAL] ${message}`);
    process.exit(1);
  });
}
