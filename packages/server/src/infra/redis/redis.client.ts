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
let lastProducerRecreateAtMs = 0;
const PRODUCER_RECREATE_COOLDOWN_MS = 30_000;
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
 * Returns true strictly when the Redis connection URL uses TLS (`rediss://`).
 * Used to prevent sensitive OTP verification email payloads from traversing
 * unencrypted `redis://` connections (e.g. free-tier Redis plans without TLS).
 */
export function isRedisUrlTlsEnabled(redisUrl: string | null | undefined): boolean {
  if (!redisUrl || typeof redisUrl !== 'string') {
    return false;
  }
  return redisUrl.trim().toLowerCase().startsWith('rediss://');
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

  // Bounded recovery if the shared producer client permanently entered 'end'
  // after exhausting its 3 fast retries during a transient Redis blip.
  if (sharedProducerClient && sharedProducerClient.status === 'end') {
    const now = Date.now();
    if (now - lastProducerRecreateAtMs >= PRODUCER_RECREATE_COOLDOWN_MS) {
      lastProducerRecreateAtMs = now;
      try {
        sharedProducerClient.disconnect();
      } catch {
        // Ignore teardown errors on already-ended socket
      }
      sharedProducerClient = null;
    }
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
 * Inspects Redis `maxmemory-policy` (fail-open, bounded timeout).
 * BullMQ requires `noeviction` so active queue/lock keys are never silently dropped
 * on memory-capped cloud Redis tiers (e.g. Redis Cloud 30 MB Free defaults to `volatile-lru`).
 */
export async function checkRedisEvictionPolicy(
  client?: Redis | null,
  timeoutMs = 1500
): Promise<{ policy: string | null; isNoEviction: boolean | null }> {
  const targetClient = client !== undefined ? client : getRedisProducerClient();
  if (!targetClient || typeof (targetClient as any).config !== 'function') {
    return { policy: null, isNoEviction: null };
  }

  try {
    const raw = await withTimeout(
      (targetClient as any).config('GET', 'maxmemory-policy'),
      timeoutMs,
      'Redis CONFIG GET maxmemory-policy timed out'
    );
    let policy: string | null = null;
    if (Array.isArray(raw) && raw.length >= 2 && typeof raw[1] === 'string') {
      policy = raw[1].trim().toLowerCase();
    } else if (raw && typeof raw === 'object' && typeof (raw as any)['maxmemory-policy'] === 'string') {
      policy = (raw as any)['maxmemory-policy'].trim().toLowerCase();
    }
    if (!policy) {
      return { policy: null, isNoEviction: null };
    }
    return { policy, isNoEviction: policy === 'noeviction' };
  } catch {
    // Restricted Redis ACLs or mock clients may disallow CONFIG GET; fail open.
    return { policy: null, isNoEviction: null };
  }
}

/**
 * Gracefully disconnects only dedicated worker Redis clients (preserving the shared
 * producer client when running in embedded mode until LifecycleManager drains).
 */
export async function closeWorkerRedisClients(): Promise<void> {
  const promises: Promise<unknown>[] = [];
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
  lastProducerRecreateAtMs = 0;

  promises.push(closeWorkerRedisClients());

  await Promise.allSettled(promises);
}
