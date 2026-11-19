import { ActivityFeedResponse } from './activity.schemas.js';
import { getRedisProducerClient } from '../../infra/redis/redis.client.js';

/**
 * Activity feed caching contract.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5 (FR-068) & Section 7.7 (NFR-020).
 * Rule: The first page of the feed is cached for a short TTL and invalidated when a new record is written.
 */
export interface ActivityCache {
  getFirstPage(teamId: string, limit: number): Promise<ActivityFeedResponse | null>;
  setFirstPage(
    teamId: string,
    limit: number,
    data: ActivityFeedResponse,
    ttlSeconds?: number
  ): Promise<void>;
  invalidate(teamId: string): Promise<void>;
}

interface CacheEntry {
  data: ActivityFeedResponse;
  expiresAt: number;
}

/**
 * In-memory / fallback cache adapter for activity first-page caching.
 * Follows cache-aside with short TTL (default 15 seconds) and explicit invalidation.
 * Error-safe: failures never prevent valid database-backed reads.
 */
export class InMemoryActivityCache implements ActivityCache {
  private cache = new Map<string, CacheEntry>();

  public buildKey(teamId: string, limit: number): string {
    return `cache:activity:${teamId}:limit:${limit}:p1`;
  }

  async getFirstPage(teamId: string, limit: number): Promise<ActivityFeedResponse | null> {
    try {
      const key = this.buildKey(teamId, limit);
      const entry = this.cache.get(key);
      if (!entry) return null;

      if (Date.now() > entry.expiresAt) {
        this.cache.delete(key);
        return null;
      }

      return structuredClone(entry.data);
    } catch {
      // Cache failures must never block database-backed reads
      return null;
    }
  }

  async setFirstPage(
    teamId: string,
    limit: number,
    data: ActivityFeedResponse,
    ttlSeconds = 15
  ): Promise<void> {
    try {
      const key = this.buildKey(teamId, limit);
      this.cache.set(key, {
        data: structuredClone(data),
        expiresAt: Date.now() + ttlSeconds * 1000,
      });
    } catch {
      // Cache failures do not prevent request completion
    }
  }

  async invalidate(teamId: string): Promise<void> {
    try {
      const prefix = `cache:activity:${teamId}:`;
      for (const key of this.cache.keys()) {
        if (key.startsWith(prefix)) {
          this.cache.delete(key);
        }
      }
    } catch {
      // Invalidation failures do not fail the transaction
    }
  }

  clear(): void {
    this.cache.clear();
  }

  size(): number {
    return this.cache.size;
  }
}

/**
 * Generic Redis client interface compatible with ioredis and node-redis.
 */
export interface RedisClientLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ...args: any[]): Promise<unknown>;
  del(...args: any[]): Promise<unknown>;
  incr?(key: string): Promise<number>;
  keys?(pattern: string): Promise<string[]>;
}

/**
 * Production Redis-backed cache adapter.
 * Uses PRD Section 7.7 versioned keys: cache:activity:{teamId}:v{feedver}:limit:{limit}:p1
 * Short 15-second TTL per FR-068.
 * Eliminates blocking Redis KEYS scanning: invalidation monotonically bumps feedver:{teamId} (O(1)).
 * Fault-tolerant: cache disconnects or exceptions fall back gracefully without blocking reads.
 */
export class RedisActivityCache implements ActivityCache {
  constructor(
    private readonly redis: RedisClientLike,
    private readonly defaultTtlSeconds = 15
  ) { }

  public buildKey(teamId: string, limit: number, version = 1): string {
    return `cache:activity:${teamId}:v${version}:limit:${limit}:p1`;
  }

  async getVersion(teamId: string): Promise<number> {
    try {
      const verKey = `feedver:${teamId}`;
      const raw = await this.redis.get(verKey);
      return raw ? parseInt(raw, 10) || 1 : 1;
    } catch (err: any) {
      console.warn(`[CACHE_WARN] Failed to read version feedver:${teamId}: ${err?.message}`);
      return 1;
    }
  }

  async bumpVersion(teamId: string): Promise<number> {
    const verKey = `feedver:${teamId}`;
    try {
      if (typeof this.redis.incr === 'function') {
        const next = await this.redis.incr(verKey);
        return Number(next);
      }
      const current = await this.getVersion(teamId);
      const next = current + 1;
      await this.redis.set(verKey, String(next));
      return next;
    } catch (err: any) {
      console.warn(`[CACHE_WARN] Failed to bump version ${verKey}: ${err?.message}`);
      return 1;
    }
  }

  async getFirstPage(teamId: string, limit: number): Promise<ActivityFeedResponse | null> {
    try {
      const version = await this.getVersion(teamId);
      const key = this.buildKey(teamId, limit, version);
      const raw = await this.redis.get(key);
      if (!raw) return null;
      return JSON.parse(raw) as ActivityFeedResponse;
    } catch {
      // Cache failures must never block database-backed reads
      return null;
    }
  }

  async setFirstPage(
    teamId: string,
    limit: number,
    data: ActivityFeedResponse,
    ttlSeconds = this.defaultTtlSeconds
  ): Promise<void> {
    try {
      const version = await this.getVersion(teamId);
      const key = this.buildKey(teamId, limit, version);
      await this.redis.set(key, JSON.stringify(data), 'EX', ttlSeconds);
    } catch {
      // Cache failures do not prevent request completion
    }
  }

  async invalidate(teamId: string): Promise<void> {
    try {
      const currentVer = await this.getVersion(teamId);
      // 1. Monotonically advance feedver counter (O(1) versioned eviction without keys scanning)
      await this.bumpVersion(teamId);

      // 2. Best-effort bounded eviction of known limit variants (20 and 50) for the old version
      const boundedKeys = [
        this.buildKey(teamId, 20, currentVer),
        this.buildKey(teamId, 50, currentVer),
      ];
      await this.redis.del(boundedKeys).catch(() => { });
    } catch {
      // Invalidation failures do not fail the transaction
    }
  }
}

/**
 * Uncached baseline adapter for performance evaluation (Run A).
 * Completely bypasses caching, ensuring every read query reaches PostgreSQL directly.
 */
export class BypassActivityCache implements ActivityCache {
  async getFirstPage(_teamId: string, _limit: number): Promise<ActivityFeedResponse | null> {
    return null;
  }

  async setFirstPage(
    _teamId: string,
    _limit: number,
    _data: ActivityFeedResponse,
    _ttlSeconds?: number
  ): Promise<void> { }

  async invalidate(_teamId: string): Promise<void> { }
}

export type ActivityCacheMode = 'memory' | 'redis' | 'uncached' | 'bypass' | 'none';

export interface ActivityCacheFactoryOptions {
  mode?: string;
  redisClient?: RedisClientLike | null;
  defaultTtlSeconds?: number;
  env?: Record<string, string | undefined>;
}

/**
 * Resolves the appropriate ActivityCache instance based on environment configuration.
 *
 * Supported modes:
 * - 'none' | 'uncached' | 'bypass' (or CACHE_ENABLED === 'false'):
 *     Returns BypassActivityCache (direct PostgreSQL queries, Run A baseline).
 * - 'redis':
 *     Returns RedisActivityCache connected to the provided or singleton Redis producer.
 *     If Redis is unreachable/unconfigured, safely falls back to InMemoryActivityCache with a warning.
 * - 'memory' | undefined (default):
 *     Preserves existing InMemoryActivityCache (normal application mode).
 *
 * Fails safely on invalid or unexpected strings by defaulting to InMemoryActivityCache.
 */
export function resolveActivityCache(options?: ActivityCacheFactoryOptions): ActivityCache {
  const env = options?.env ?? process.env;
  const rawMode = (options?.mode || env.ACTIVITY_CACHE_MODE || env.CACHE_MODE || '').trim().toLowerCase();
  const cacheEnabled = (env.CACHE_ENABLED || '').trim().toLowerCase();

  // 1. Explicit uncached / bypass baseline
  if (
    cacheEnabled === 'false' ||
    rawMode === 'none' ||
    rawMode === 'uncached' ||
    rawMode === 'bypass'
  ) {
    return new BypassActivityCache();
  }

  // 2. Redis-cached mode
  if (rawMode === 'redis') {
    const redis = options?.redisClient !== undefined ? options.redisClient : getRedisProducerClient();
    if (redis) {
      return new RedisActivityCache(redis, options?.defaultTtlSeconds ?? 15);
    }
    console.warn(
      '[ACTIVITY_CACHE_WARN] Redis activity cache requested (ACTIVITY_CACHE_MODE=redis), but Redis client is unconfigured or null. Falling back to in-memory cache.'
    );
  }

  // 3. Normal / default application mode: preserve existing InMemoryActivityCache
  return new InMemoryActivityCache();
}

export const defaultActivityCache: ActivityCache = resolveActivityCache();

