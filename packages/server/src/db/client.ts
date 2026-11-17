import { PrismaClient as DirectoryPrismaClient } from './generated/directory/index.js';
import { PrismaClient as ShardPrismaClient } from './generated/shard/index.js';
import { loadEnv } from '../config/env.js';

let directoryClient: DirectoryPrismaClient | null = null;
let shard0Client: ShardPrismaClient | null = null;
let shard1Client: ShardPrismaClient | null = null;

export function getDirectoryClient(): DirectoryPrismaClient | null {
  const env = loadEnv();
  if (!env.DIRECTORY_DATABASE_URL || env.DIRECTORY_DATABASE_URL.trim() === '' || env.DIRECTORY_DATABASE_URL.includes('placeholder')) {
    return null;
  }
  if (!directoryClient) {
    directoryClient = new DirectoryPrismaClient({
      datasources: { db: { url: env.DIRECTORY_DATABASE_URL } },
    });
  }
  return directoryClient;
}

export function getShard0Client(): ShardPrismaClient | null {
  const env = loadEnv();
  if (!env.SHARD_0_DATABASE_URL || env.SHARD_0_DATABASE_URL.trim() === '' || env.SHARD_0_DATABASE_URL.includes('placeholder')) {
    return null;
  }
  if (!shard0Client) {
    shard0Client = new ShardPrismaClient({
      datasources: { db: { url: env.SHARD_0_DATABASE_URL } },
    });
  }
  return shard0Client;
}

export function getShard1Client(): ShardPrismaClient | null {
  const env = loadEnv();
  if (!env.SHARD_1_DATABASE_URL || env.SHARD_1_DATABASE_URL.trim() === '' || env.SHARD_1_DATABASE_URL.includes('placeholder')) {
    return null;
  }
  if (!shard1Client) {
    shard1Client = new ShardPrismaClient({
      datasources: { db: { url: env.SHARD_1_DATABASE_URL } },
    });
  }
  return shard1Client;
}

export type ProbeStatus = 'connected' | 'unconfigured' | 'timeout' | 'error';

export interface DatabaseProbeTarget {
  $queryRaw: (query: TemplateStringsArray) => Promise<unknown>;
}

const inFlightProbes = new Map<string, Promise<'connected' | 'error'>>();

/**
 * Executes or reuses a single-flight background database probe while enforcing
 * an independent HTTP response deadline for the calling request.
 */
export async function probeDatabaseWithDeadline(
  dbKey: 'directory' | 'shard0' | 'shard1',
  client: DatabaseProbeTarget | null | undefined,
  databaseUrl: string | undefined,
  requestTimeoutMs = 2000
): Promise<ProbeStatus> {
  // 1. Truthful unconfigured check
  if (!databaseUrl || databaseUrl.trim() === '' || databaseUrl.includes('placeholder')) {
    return 'unconfigured';
  }
  if (!client) {
    return 'unconfigured';
  }

  // 2. Obtain or launch the single shared background database probe
  let probePromise = inFlightProbes.get(dbKey);
  if (!probePromise) {
    probePromise = (async () => {
      try {
        await client.$queryRaw`SELECT 1`;
        return 'connected' as const;
      } catch {
        return 'error' as const;
      } finally {
        // Safe instance check: only delete if the map still holds this exact promise
        if (inFlightProbes.get(dbKey) === probePromise) {
          inFlightProbes.delete(dbKey);
        }
      }
    })();
    inFlightProbes.set(dbKey, probePromise);
  }

  // 3. Enforce an independent 2-second deadline for THIS specific HTTP request
  let timer: NodeJS.Timeout | undefined;
  try {
    const outcome = await Promise.race([
      probePromise,
      new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), requestTimeoutMs);
      }),
    ]);
    return outcome;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Test helper to inspect or reset single-flight in-flight probes */
export function _inFlightProbesCountForTesting(): number {
  return inFlightProbes.size;
}

export function _clearInFlightProbesForTesting(): void {
  inFlightProbes.clear();
}
