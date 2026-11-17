/**
 * Redis Client Management & Connection Factory (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md AR-03, AR-04, NFR-031
 * - Condition 2: Ensure Redis connection failures do not cause API requests to hang indefinitely.
 * - BullMQ Invariant: Worker connections require `maxRetriesPerRequest: null`.
 * - Producer Invariant: Queue producers use bounded connect/command timeouts and fast-fail retry policies.
 */

import { Redis, RedisOptions } from 'ioredis';
import { loadEnv } from '../../config/env.js';

export interface RedisClientConfig {
  url?: string;
  connectTimeoutMs?: number;
  commandTimeoutMs?: number;
  lazyConnect?: boolean;
}

let sharedProducerClient: Redis | null = null;
const workerClients: Set<Redis> = new Set();

/**
 * Builds base ioredis connection options adhering to timeout and retry bounds.
 */
function buildBaseRedisOptions(role: 'producer' | 'worker', config?: RedisClientConfig): RedisOptions {
  const env = loadEnv();
  const connectTimeout = config?.connectTimeoutMs ?? env.REDIS_CONNECT_TIMEOUT_MS ?? 2000;
  const commandTimeout = config?.commandTimeoutMs ?? env.REDIS_COMMAND_TIMEOUT_MS ?? 2000;

  if (role === 'worker') {
    return {
      // BullMQ strictly requires maxRetriesPerRequest = null for blocking worker connections
      maxRetriesPerRequest: null,
      connectTimeout,
      lazyConnect: config?.lazyConnect ?? true,
      retryStrategy(times) {
        // Linear backoff with cap: 50ms up to 2000ms
        return Math.min(times * 100, 2000);
      },
    };
  }

  // Producer / General client options: fast-fail to prevent HTTP requests from hanging
  return {
    maxRetriesPerRequest: 1, // Fail fast on dropped connections
    connectTimeout,
    commandTimeout,
    enableOfflineQueue: false, // Disallow unbounded memory buffering during outages
    lazyConnect: config?.lazyConnect ?? true,
    retryStrategy(times) {
      if (times > 3) {
        return null; // Stop retrying after 3 attempts to prevent hanging
      }
      return Math.min(times * 200, 1000);
    },
  };
}

/**
 * Resolves the Redis connection target URL.
 */
export function resolveRedisUrl(overrideUrl?: string): string | null {
  if (overrideUrl) return overrideUrl;
  const env = loadEnv();
  if (env.REDIS_URL && env.REDIS_URL.trim() !== '') {
    return env.REDIS_URL.trim();
  }
  return null;
}

/**
 * Returns or initializes the shared singleton Redis client for queue producers,
 * cache operations, and health checks.
 */
export function getRedisProducerClient(config?: RedisClientConfig): Redis | null {
  const url = resolveRedisUrl(config?.url);
  if (!url) {
    return null;
  }

  if (!sharedProducerClient) {
    const options = buildBaseRedisOptions('producer', config);
    sharedProducerClient = new Redis(url, options);

    sharedProducerClient.on('error', (err) => {
      // Catch and log to prevent unhandled EventEmitter exceptions from crashing the process
      console.warn(`[REDIS_PRODUCER_WARN] Redis connection issue: ${err.message}`);
    });
  }

  return sharedProducerClient;
}

/**
 * Creates a dedicated, non-shared Redis connection for BullMQ Worker instances.
 * BullMQ workers require an unshared connection due to blocking commands (BRPOPLPUSH).
 */
export function createRedisWorkerClient(config?: RedisClientConfig): Redis {
  const url = resolveRedisUrl(config?.url);
  if (!url) {
    throw new Error('REDIS_URL is required to initialize a BullMQ Worker connection');
  }

  const options = buildBaseRedisOptions('worker', config);
  const client = new Redis(url, options);

  client.on('error', (err) => {
    console.warn(`[REDIS_WORKER_WARN] Worker Redis connection issue: ${err.message}`);
  });

  workerClients.add(client);
  return client;
}

/**
 * Executes a promise with a hard timeout deadline.
 * Used around Redis operations to guarantee that API requests never hang indefinitely.
 */
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  errorMessage = 'Redis operation timed out'
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(errorMessage));
    }, timeoutMs);

    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

/**
 * Diagnostic health probe for readiness check (/readyz per PRD NFR-031).
 * Executes PING bounded by an independent timeout.
 */
export async function probeRedisWithDeadline(
  client?: Redis | null,
  timeoutMs = 1500
): Promise<'connected' | 'unconfigured' | 'timeout' | 'error'> {
  const targetClient = client !== undefined ? client : getRedisProducerClient();
  if (!targetClient) {
    return 'unconfigured';
  }

  try {
    const pingPromise = (async () => {
      // Connect if lazy-connected and not yet ready
      if (targetClient.status === 'wait') {
        await targetClient.connect();
      }
      const pong = await targetClient.ping();
      return pong === 'PONG' ? ('connected' as const) : ('error' as const);
    })();

    return await withTimeout(pingPromise, timeoutMs, 'Redis ping timeout');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('timeout')) {
      return 'timeout';
    }
    return 'error';
  }
}

/**
 * Gracefully disconnects all Redis clients (producer and worker instances).
 */
export async function closeRedisClients(): Promise<void> {
  const promises: Promise<unknown>[] = [];

  if (sharedProducerClient) {
    const client = sharedProducerClient;
    sharedProducerClient = null;
    promises.push(
      client.quit().catch(() => {
        client.disconnect();
      })
    );
  }

  for (const client of workerClients) {
    promises.push(
      client.quit().catch(() => {
        client.disconnect();
      })
    );
  }
  workerClients.clear();

  await Promise.allSettled(promises);
}
