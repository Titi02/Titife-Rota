import { ActivityFeedResponse } from './activity.schemas.js';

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
  set(key: string, value: string, mode?: string, duration?: number): Promise<unknown>;
  del(key: string | string[]): Promise<unknown>;
  keys?(pattern: string): Promise<string[]>;
}

/**
 * Production Redis-backed cache adapter.
 * Uses exact PRD keys: cache:activity:{teamId}:limit:{limit}:p1
 * Short 15-second TTL per FR-068.
 * Fault-tolerant: cache disconnects or exceptions fall back gracefully without blocking reads.
 */
export class RedisActivityCache implements ActivityCache {
  constructor(
    private readonly redis: RedisClientLike,
    private readonly defaultTtlSeconds = 15
  ) {}

  public buildKey(teamId: string, limit: number): string {
    return `cache:activity:${teamId}:limit:${limit}:p1`;
  }

  async getFirstPage(teamId: string, limit: number): Promise<ActivityFeedResponse | null> {
    try {
      const key = this.buildKey(teamId, limit);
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
      const key = this.buildKey(teamId, limit);
      await this.redis.set(key, JSON.stringify(data), 'EX', ttlSeconds);
    } catch {
      // Cache failures do not prevent request completion
    }
  }

  async invalidate(teamId: string): Promise<void> {
    try {
      if (typeof this.redis.keys === 'function') {
        const pattern = `cache:activity:${teamId}:*`;
        const matched = await this.redis.keys(pattern);
        if (matched.length > 0) {
          await this.redis.del(matched);
        }
      } else {
        await this.redis.del([
          `cache:activity:${teamId}:limit:20:p1`,
          `cache:activity:${teamId}:limit:50:p1`,
        ]);
      }
    } catch {
      // Invalidation failures do not fail the transaction
    }
  }
}

export const defaultActivityCache = new InMemoryActivityCache();

