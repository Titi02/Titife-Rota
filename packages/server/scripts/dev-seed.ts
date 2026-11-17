/**
 * Rota Development-Only QA Seed & Cleanup CLI
 * Never runs in production, never targets remote hosts, and never bypasses normal billing logic.
 *
 * Usage:
 *   Seed:            ALLOW_DEV_SEED=true DEV_QA_USER_PASSWORD="<10+chars>" npm run --workspace=@rota/server db:seed:dev -- --confirm-dev
 *   Cleanup preview: npm run --workspace=@rota/server db:seed:dev:cleanup
 *   Cleanup execute: ALLOW_DEV_SEED=true npm run --workspace=@rota/server db:seed:dev:cleanup -- --confirm-dev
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
import {
  assertDevSeedEnvironmentSafe,
  cleanupDevActiveTeam,
  seedDevActiveTeam,
} from '../src/db/devSeed.js';

export interface ParsedSeedCliArgs {
  cleanup: boolean;
  confirmDev: boolean;
  preview: boolean;
}

export function parseDevSeedCliArgs(argv: string[]): ParsedSeedCliArgs {
  const flags = new Set(argv);
  return {
    cleanup: flags.has('--cleanup'),
    confirmDev: flags.has('--confirm-dev'),
    preview: flags.has('--preview'),
  };
}

async function runCli(): Promise<void> {
  resolveAndLoadEnv();

  const args = parseDevSeedCliArgs(process.argv.slice(2));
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
      const result = await cleanupDevActiveTeam(
        { directoryPrisma, getShardClient },
        {
          env: envSnapshot,
          confirmDev: args.confirmDev,
          previewOnly,
        }
      );

      console.log('[DEV_SEED_CLEANUP_PREVIEW]', JSON.stringify(result.preview, null, 2));

      if (!result.executed) {
        console.log(
          '[INFO] Cleanup preview complete (zero records deleted). Pass ALLOW_DEV_SEED=true and --confirm-dev to execute cleanup.'
        );
        return;
      }

      console.log('[DEV_SEED_CLEANUP_DONE]', {
        teamId: result.preview.teamId,
        shardIndex: result.preview.shardIndex,
        deletedShardRecords: result.deletedShardRecords,
        deletedDirectoryUserTeams: result.deletedDirectoryUserTeams,
        deletedDirectoryUsers: result.deletedDirectoryUsers,
      });
      return;
    }

    const seeded = await seedDevActiveTeam(
      { directoryPrisma, getShardClient },
      {
        env: envSnapshot,
        confirmDev: args.confirmDev,
      }
    );

    console.log('[DEV_SEED_DONE]', JSON.stringify(seeded, null, 2));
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
    const message = err instanceof Error ? err.message : 'Dev QA seed failed';
    console.error(`[FATAL] ${message}`);
    process.exit(1);
  });
}
