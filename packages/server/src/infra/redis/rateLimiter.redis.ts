/**
 * Rota Server — Atomic Redis Sliding-Window Distributed Rate Limiter
 * Authority: PRD Section 8.4, AR-13, AR-45
 *
 * Implements atomic sliding-window rate limiting using Redis sorted sets (ZSET)
 * and an atomic Lua script to guarantee that concurrent requests across multiple
 * backend instances cannot bypass configured limits.
 */

import crypto from 'node:crypto';
import type { Redis } from 'ioredis';
import type { RateLimiter, RateLimitResult } from '../../middleware/rateLimit.middleware.js';

export const SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = 0
if ARGV[1] and tonumber(ARGV[1]) and tonumber(ARGV[1]) > 0 then
  now = tonumber(ARGV[1])
else
  local redisTime = redis.call('TIME')
  now = tonumber(redisTime[1]) * 1000 + math.floor(tonumber(redisTime[2]) / 1000)
end
local windowMs = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local memberId = ARGV[4]
local ttlSeconds = tonumber(ARGV[5])

local windowStart = now - windowMs

-- 1. Evict stale entries older than the sliding window start
redis.call('ZREMRANGEBYSCORE', key, '-inf', windowStart)

-- 2. Count active entries in the current sliding window
local currentCount = redis.call('ZCARD', key)

if currentCount >= limit then
  -- Limit reached: refresh TTL to prevent premature key expiry under sustained attack
  redis.call('EXPIRE', key, ttlSeconds)
  -- Compute retry-after based on oldest entry in window
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local retryAfterSec = 1
  if oldest and #oldest >= 2 then
    local oldestScore = tonumber(oldest[2])
    local retryAfterMs = (oldestScore + windowMs) - now
    if retryAfterMs > 0 then
      retryAfterSec = math.ceil(retryAfterMs / 1000)
    end
  end
  return {0, 0, retryAfterSec}
else
  -- Request allowed: add new member with score = now and set sliding TTL
  redis.call('ZADD', key, now, memberId)
  redis.call('EXPIRE', key, ttlSeconds)
  local remaining = limit - (currentCount + 1)
  return {1, remaining, 0}
end
`;

export interface RedisRateLimiterOptions {
  redisClient?: Redis | null;
  fallbackLimiter?: RateLimiter | null;
  fallbackToMemoryOnOutage?: boolean;
  keyPrefix?: string;
  useRedisTime?: boolean;
}

export class RedisRateLimiter implements RateLimiter {
  private readonly redisClient: Redis | null;
  private readonly fallbackLimiter: RateLimiter | null;
  private readonly fallbackToMemoryOnOutage: boolean;
  private readonly keyPrefix: string;
  private readonly useRedisTime: boolean;

  constructor(options?: RedisRateLimiterOptions) {
    this.redisClient = options?.redisClient ?? null;
    this.fallbackLimiter = options?.fallbackLimiter ?? null;
    this.fallbackToMemoryOnOutage = options?.fallbackToMemoryOnOutage ?? false;
    this.keyPrefix = options?.keyPrefix ?? 'rota:rl';
    this.useRedisTime = options?.useRedisTime ?? true;
  }

  /**
   * Consumes a single rate-limit token for the specified key within the sliding window.
   * Atomically executes Lua script to guarantee consistency under high concurrency.
   * If Redis experiences an outage, re-throws by default so createRateLimitMiddleware
   * can enforce the route's configured failClosed (503) or failOpen policy without
   * permanently switching to an in-memory limiter.
   */
  async consume(key: string, limit: number, windowSeconds: number): Promise<RateLimitResult> {
    if (!this.redisClient) {
      if (this.fallbackLimiter) {
        return this.fallbackLimiter.consume(key, limit, windowSeconds);
      }
      throw new Error(`[REDIS_RATE_LIMIT_ERROR] Redis client is not configured for key: ${key}`);
    }

    const fullKey = `${this.keyPrefix}:${key}`;
    const windowMs = windowSeconds * 1000;
    const ttlSeconds = Math.max(windowSeconds + 2, 5);
    // Passing '0' instructs Lua script to fetch authoritative redis.call('TIME')
    const nowParam = this.useRedisTime ? '0' : String(Date.now());
    // Unique request identifier to prevent collision when requests land on the exact same millisecond
    const uniqueMemberId = `${Date.now()}:${crypto.randomUUID()}`;

    try {
      const result = (await (this.redisClient as any).eval(
        SLIDING_WINDOW_LUA,
        1,
        fullKey,
        nowParam,
        String(windowMs),
        String(limit),
        uniqueMemberId,
        String(ttlSeconds)
      )) as [number, number, number];

      const allowed = Number(result[0]) === 1;
      const remaining = Math.max(0, Number(result[1]));
      const retryAfterSec = Number(result[2]);

      return {
        allowed,
        remaining,
        retryAfter: allowed ? undefined : Math.max(1, retryAfterSec),
      };
    } catch (err: any) {
      if (this.fallbackToMemoryOnOutage && this.fallbackLimiter) {
        console.warn(
          `[REDIS_RATE_LIMIT_WARN] Redis execution failed (${err.message}); falling back to in-memory rate limiter for key: ${key}`
        );
        return this.fallbackLimiter.consume(key, limit, windowSeconds);
      }
      // Re-throw so caller/middleware enforces route-level failClosed or failOpen policy
      throw err;
    }
  }
}
