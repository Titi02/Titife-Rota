/**
 * Rota Server — Tenant-Isolated Cache-Aside Service
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 7.7 (AR-11, AR-12, AR-70), Section 14
 *
 * Implements:
 * 1. Team Roster cache-aside with versioned keys (roster:{teamId}:{rosterver}, TTL 300s).
 * 2. Shift Calendar window cache-aside (cal:{teamId}:{calver}:{from}:{to}:{assigneeId-or-all}, TTL 120s).
 * 3. Versioned invalidation (rosterver:{teamId}, calver:{teamId}) providing O(1) eviction without key scanning.
 * 4. Stale-cache repopulation prevention during concurrent reads and writes using atomic Lua version check.
 * 5. Strict runtime invariant rejecting any attempt to cache billing, subscriptions, or ledgers (AR-12, T-CACHE-04).
 * 6. Fault-tolerant fail-open behavior during Redis outages (T-CACHE-05).
 */

import type { Redis } from 'ioredis';
import { getRedisProducerClient } from './redis.client.js';

export const FORBIDDEN_CACHE_PATTERNS = [
  /subscription/i,
  /payment/i,
  /credit/i,
  /ledger/i,
  /webhook/i,
  /refresh-token/i,
  /idempotency/i,
  /seat/i,
];

/**
 * Enforces AR-12: Never cache authoritative financial, billing, or security state.
 * Throws a fatal error if any attempt is made to cache forbidden categories.
 */
export function assertNotForbiddenKey(key: string): void {
  const lower = key.toLowerCase();
  for (const pattern of FORBIDDEN_CACHE_PATTERNS) {
    if (pattern.test(lower)) {
      throw new Error(
        `[FORBIDDEN_CACHE_KEY_VIOLATION] Refusing to cache authoritative data for key: "${key}" (violates PRD Section 7.7 & AR-12)`
      );
    }
  }
}

/**
 * Checks whether a calendar query window is eligible for caching per PRD Section 7.7.
 * Only windows <= 14 days are cached; wider queries bypass cache to protect Redis memory.
 */
export function isCalendarWindowCacheable(from: string, to: string): boolean {
  const fromDate = new Date(from);
  const toDate = new Date(to);
  if (isNaN(fromDate.getTime()) || isNaN(toDate.getTime())) return false;
  const diffMs = toDate.getTime() - fromDate.getTime();
  if (diffMs <= 0) return false;
  const max14DaysMs = 14 * 24 * 60 * 60 * 1000 + 5000; // 14 days with 5s tolerance
  return diffMs <= max14DaysMs;
}

export interface CalendarQueryParams {
  from: string;
  to: string;
  assigneeId?: string;
}

export interface CacheService {
  getRosterWithVersion(teamId: string): Promise<{ data: any | null; version: number }>;
  getRoster(teamId: string): Promise<any | null>;
  setRoster(teamId: string, version: number, data: any): Promise<boolean>;
  invalidateRoster(teamId: string): Promise<void>;

  getCalendarWithVersion(
    teamId: string,
    params: CalendarQueryParams
  ): Promise<{ data: any | null; version: number; cacheable: boolean }>;
  getCalendar(teamId: string, params: CalendarQueryParams): Promise<any | null>;
  setCalendar(
    teamId: string,
    params: CalendarQueryParams,
    version: number,
    data: any
  ): Promise<boolean>;
  invalidateCalendar(teamId: string): Promise<void>;

  getVersion(teamId: string, type: 'roster' | 'cal' | 'feed'): Promise<number>;
  bumpVersion(teamId: string, type: 'roster' | 'cal' | 'feed'): Promise<number>;
}

/**
 * Rolling TTL (7 days) applied to tenant cache-version pointer keys (`calver:*`, `rosterver:*`).
 * Because cached payloads expire in <= 330 seconds (roster 300s + 30s jitter, calendar 120s + 20s jitter),
 * a 7-day rolling TTL is > 1,800x longer than any cached payload, making stale cache collisions
 * mathematically impossible while preventing unbounded Redis memory growth from inactive/test teams.
 */
export const VERSION_KEY_TTL_SECONDS = 7 * 24 * 60 * 60;

export const SET_WITH_VERSION_CHECK_LUA = `
local verKey = KEYS[1]
local cacheKey = KEYS[2]
local expectedVer = tostring(ARGV[1])
local ttlSeconds = tonumber(ARGV[2])
local payload = ARGV[3]
local verTtlSeconds = tonumber(ARGV[4]) or 604800

local currentVer = redis.call('GET', verKey)
if not currentVer then
  currentVer = "1"
  redis.call('SETEX', verKey, verTtlSeconds, "1")
else
  redis.call('EXPIRE', verKey, verTtlSeconds)
end

if tostring(currentVer) == expectedVer then
  redis.call('SETEX', cacheKey, ttlSeconds, payload)
  return 1
else
  -- Version changed during database read; abort stale repopulation
  return 0
end
`;

/**
 * Atomic Lua script to bump a tenant cache version key.
 * On cold-start (key does not exist), initializes directly to "2" instead of "1".
 * This prevents a cold-key mutation from producing version "1", which would collide
 * with concurrent readers that initiated before the mutation with default version 1.
 * If the key exists, atomically increments it and refreshes its 7-day rolling TTL.
 */
export const BUMP_VERSION_LUA = `
local verKey = KEYS[1]
local verTtlSeconds = tonumber(ARGV[1]) or 604800
local current = redis.call('GET', verKey)
if not current then
  redis.call('SETEX', verKey, verTtlSeconds, "2")
  return 2
else
  local nextVal = redis.call('INCR', verKey)
  redis.call('EXPIRE', verKey, verTtlSeconds)
  return nextVal
end
`;

/**
 * In-memory cache adapter for unit tests and local development without live Redis.
 * Strictly implements the same versioned keys, TTLs, and concurrency protection.
 */
export class InMemoryCacheService implements CacheService {
  private cache = new Map<string, { payload: string; expiresAt: number }>();
  private versions = new Map<string, number>();

  public buildRosterKey(teamId: string, version: number): string {
    const key = `roster:${teamId}:${version}`;
    assertNotForbiddenKey(key);
    return key;
  }

  public buildCalendarKey(teamId: string, version: number, params: CalendarQueryParams): string {
    const assigneePart = params.assigneeId ? params.assigneeId : 'all';
    const key = `cal:${teamId}:${version}:${params.from}:${params.to}:${assigneePart}`;
    assertNotForbiddenKey(key);
    return key;
  }

  async getVersion(teamId: string, type: 'roster' | 'cal' | 'feed'): Promise<number> {
    const verKey = `${type}ver:${teamId}`;
    return this.versions.get(verKey) ?? 1;
  }

  async bumpVersion(teamId: string, type: 'roster' | 'cal' | 'feed'): Promise<number> {
    const verKey = `${type}ver:${teamId}`;
    const current = this.versions.get(verKey);
    // On cold-start (uninitialized key), advance directly to 2 to invalidate readers holding default 1
    const next = current !== undefined ? current + 1 : 2;
    this.versions.set(verKey, next);
    return next;
  }

  async getRosterWithVersion(teamId: string): Promise<{ data: any | null; version: number }> {
    const version = await this.getVersion(teamId, 'roster');
    const key = this.buildRosterKey(teamId, version);
    const entry = this.cache.get(key);
    if (!entry) return { data: null, version };

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return { data: null, version };
    }

    try {
      return { data: JSON.parse(entry.payload), version };
    } catch {
      return { data: null, version };
    }
  }

  async getRoster(teamId: string): Promise<any | null> {
    const { data } = await this.getRosterWithVersion(teamId);
    return data;
  }

  async setRoster(teamId: string, version: number, data: any): Promise<boolean> {
    const verKey = `rosterver:${teamId}`;
    const currentVersion = await this.getVersion(teamId, 'roster');
    if (currentVersion !== version) {
      // Version changed concurrently; prevent stale cache repopulation
      return false;
    }

    if (!this.versions.has(verKey)) {
      this.versions.set(verKey, 1);
    }

    const key = this.buildRosterKey(teamId, version);
    const ttlSeconds = 300;
    this.cache.set(key, {
      payload: JSON.stringify(data),
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    return true;
  }

  async invalidateRoster(teamId: string): Promise<void> {
    await this.bumpVersion(teamId, 'roster');
  }

  async getCalendarWithVersion(
    teamId: string,
    params: CalendarQueryParams
  ): Promise<{ data: any | null; version: number; cacheable: boolean }> {
    const cacheable = isCalendarWindowCacheable(params.from, params.to);
    const version = await this.getVersion(teamId, 'cal');
    if (!cacheable) {
      return { data: null, version, cacheable: false };
    }

    const key = this.buildCalendarKey(teamId, version, params);
    const entry = this.cache.get(key);
    if (!entry) return { data: null, version, cacheable: true };

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return { data: null, version, cacheable: true };
    }

    try {
      return { data: JSON.parse(entry.payload), version, cacheable: true };
    } catch {
      return { data: null, version, cacheable: true };
    }
  }

  async getCalendar(teamId: string, params: CalendarQueryParams): Promise<any | null> {
    const { data } = await this.getCalendarWithVersion(teamId, params);
    return data;
  }

  async setCalendar(
    teamId: string,
    params: CalendarQueryParams,
    version: number,
    data: any
  ): Promise<boolean> {
    if (!isCalendarWindowCacheable(params.from, params.to)) {
      return false;
    }

    const verKey = `calver:${teamId}`;
    const currentVersion = await this.getVersion(teamId, 'cal');
    if (currentVersion !== version) {
      // Version changed concurrently; abort stale repopulation
      return false;
    }

    if (!this.versions.has(verKey)) {
      this.versions.set(verKey, 1);
    }

    const key = this.buildCalendarKey(teamId, version, params);
    const ttlSeconds = 120;
    this.cache.set(key, {
      payload: JSON.stringify(data),
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
    return true;
  }

  async invalidateCalendar(teamId: string): Promise<void> {
    await this.bumpVersion(teamId, 'cal');
  }

  clear(): void {
    this.cache.clear();
    this.versions.clear();
  }

  size(): number {
    return this.cache.size;
  }
}

/**
 * Production Redis cache adapter implementing distributed versioned keys,
 * jittered TTLs, and atomic Lua script synchronization.
 */
export class RedisCacheService implements CacheService {
  constructor(private readonly redisClient: Redis | null) {}

  public buildRosterKey(teamId: string, version: number): string {
    const key = `roster:${teamId}:${version}`;
    assertNotForbiddenKey(key);
    return key;
  }

  public buildCalendarKey(teamId: string, version: number, params: CalendarQueryParams): string {
    const assigneePart = params.assigneeId ? params.assigneeId : 'all';
    const key = `cal:${teamId}:${version}:${params.from}:${params.to}:${assigneePart}`;
    assertNotForbiddenKey(key);
    return key;
  }

  async getVersion(teamId: string, type: 'roster' | 'cal' | 'feed'): Promise<number> {
    if (!this.redisClient) return 1;
    try {
      const verKey = `${type}ver:${teamId}`;
      const raw = await this.redisClient.get(verKey);
      return raw ? parseInt(raw, 10) || 1 : 1;
    } catch (err: any) {
      console.warn(`[CACHE_WARN] Failed to read version ${type}ver:${teamId}: ${err.message}`);
      return 1;
    }
  }

  async bumpVersion(teamId: string, type: 'roster' | 'cal' | 'feed'): Promise<number> {
    if (!this.redisClient) return 1;
    const verKey = `${type}ver:${teamId}`;
    const maxAttempts = 3;
    const backoffsMs = [0, 50, 150];

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (attempt > 0) {
        await new Promise((resolve) => setTimeout(resolve, backoffsMs[attempt]));
      }
      try {
        const next = await (this.redisClient as any).eval(
          BUMP_VERSION_LUA,
          1,
          verKey,
          String(VERSION_KEY_TTL_SECONDS)
        );
        return Number(next);
      } catch (err: any) {
        if (attempt === maxAttempts - 1) {
          console.warn(
            `[CACHE_WARN] Failed to bump version ${verKey} after ${maxAttempts} attempts: ${err.message}`
          );
        }
      }
    }

    // Never delete verKey as fallback. Deleting version keys would reset version to cold/uninitialized,
    // which causes old version 1 cached entries to become valid again!
    return 1;
  }

  async getRosterWithVersion(teamId: string): Promise<{ data: any | null; version: number }> {
    const version = await this.getVersion(teamId, 'roster');
    if (!this.redisClient) return { data: null, version };

    try {
      const key = this.buildRosterKey(teamId, version);
      const raw = await this.redisClient.get(key);
      if (!raw) return { data: null, version };
      return { data: JSON.parse(raw), version };
    } catch (err: any) {
      console.warn(`[CACHE_WARN] Roster cache read failure for team ${teamId}: ${err.message}`);
      return { data: null, version };
    }
  }

  async getRoster(teamId: string): Promise<any | null> {
    const { data } = await this.getRosterWithVersion(teamId);
    return data;
  }

  async setRoster(teamId: string, version: number, data: any): Promise<boolean> {
    if (!this.redisClient) return false;

    try {
      const verKey = `rosterver:${teamId}`;
      const cacheKey = this.buildRosterKey(teamId, version);
      // Base TTL: 300s with random jitter (+/- 10%)
      const jitterSeconds = Math.floor(Math.random() * 30);
      const ttlSeconds = 300 + jitterSeconds;
      const payload = JSON.stringify(data);

      const result = await (this.redisClient as any).eval(
        SET_WITH_VERSION_CHECK_LUA,
        2,
        verKey,
        cacheKey,
        String(version),
        String(ttlSeconds),
        payload,
        String(VERSION_KEY_TTL_SECONDS)
      );

      return Number(result) === 1;
    } catch (err: any) {
      console.warn(`[CACHE_WARN] Roster cache write failure for team ${teamId}: ${err.message}`);
      return false;
    }
  }

  async invalidateRoster(teamId: string): Promise<void> {
    await this.bumpVersion(teamId, 'roster');
  }

  async getCalendarWithVersion(
    teamId: string,
    params: CalendarQueryParams
  ): Promise<{ data: any | null; version: number; cacheable: boolean }> {
    const cacheable = isCalendarWindowCacheable(params.from, params.to);
    const version = await this.getVersion(teamId, 'cal');
    if (!cacheable || !this.redisClient) {
      return { data: null, version, cacheable };
    }

    try {
      const key = this.buildCalendarKey(teamId, version, params);
      const raw = await this.redisClient.get(key);
      if (!raw) return { data: null, version, cacheable: true };
      return { data: JSON.parse(raw), version, cacheable: true };
    } catch (err: any) {
      console.warn(`[CACHE_WARN] Calendar cache read failure for team ${teamId}: ${err.message}`);
      return { data: null, version, cacheable: true };
    }
  }

  async getCalendar(teamId: string, params: CalendarQueryParams): Promise<any | null> {
    const { data } = await this.getCalendarWithVersion(teamId, params);
    return data;
  }

  async setCalendar(
    teamId: string,
    params: CalendarQueryParams,
    version: number,
    data: any
  ): Promise<boolean> {
    if (!this.redisClient || !isCalendarWindowCacheable(params.from, params.to)) {
      return false;
    }

    try {
      const verKey = `calver:${teamId}`;
      const cacheKey = this.buildCalendarKey(teamId, version, params);
      // Base TTL: 120s with random jitter (+/- 10%)
      const jitterSeconds = Math.floor(Math.random() * 20);
      const ttlSeconds = 120 + jitterSeconds;
      const payload = JSON.stringify(data);

      const result = await (this.redisClient as any).eval(
        SET_WITH_VERSION_CHECK_LUA,
        2,
        verKey,
        cacheKey,
        String(version),
        String(ttlSeconds),
        payload,
        String(VERSION_KEY_TTL_SECONDS)
      );

      return Number(result) === 1;
    } catch (err: any) {
      console.warn(`[CACHE_WARN] Calendar cache write failure for team ${teamId}: ${err.message}`);
      return false;
    }
  }

  async invalidateCalendar(teamId: string): Promise<void> {
    await this.bumpVersion(teamId, 'cal');
  }
}

export const defaultInMemoryCache = new InMemoryCacheService();

/**
 * Returns the active CacheService instance.
 * Automatically binds RedisCacheService if REDIS_URL is configured,
 * otherwise falls back to InMemoryCacheService.
 */
export function getDefaultCacheService(): CacheService {
  const redis = getRedisProducerClient();
  if (redis) {
    return new RedisCacheService(redis);
  }
  return defaultInMemoryCache;
}
