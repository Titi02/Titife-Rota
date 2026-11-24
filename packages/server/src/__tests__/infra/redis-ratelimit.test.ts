/**
 * Rota Server — Atomic Redis Rate Limiter & Concurrency Unit Tests
 * Authority: PRD Section 8.4, AR-13, AR-45
 *
 * Verifies:
 * 1. Sliding-window rate limiting with atomic sorted-set Lua script execution.
 * 2. High-concurrency race condition safety (zero limit bypass under parallel requests).
 * 3. Unique request member identifiers preventing same-millisecond collision.
 * 4. Window slide eviction of stale requests.
 * 5. Outage behavior: fail-closed (503 with Retry-After: 30) for sensitive endpoints, fail-open for non-sensitive.
 * 6. Automatic recovery without permanent in-memory latch when Redis connectivity returns.
 * 7. Redis server time (redis.call('TIME')) clock-drift protection.
 * 8. Lua script TTL refresh on both allowed and blocked requests.
 * 9. Tenant and key namespace isolation.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import { RedisRateLimiter, SLIDING_WINDOW_LUA } from '../../infra/redis/rateLimiter.redis.js';
import {
  createRateLimitMiddleware,
  InMemoryRateLimiter,
} from '../../middleware/rateLimit.middleware.js';

interface SortedSetEntry {
  score: number;
  member: string;
}

function createMockRedisClient() {
  const store = new Map<string, SortedSetEntry[]>();
  const ttls = new Map<string, number>();
  let shouldFail = false;

  const mock = {
    setFailure(fail: boolean) {
      shouldFail = fail;
    },
    clear() {
      store.clear();
      ttls.clear();
      shouldFail = false;
    },
    getStore() {
      return store;
    },
    getTtls() {
      return ttls;
    },
    eval: vi.fn(
      async (
        _script: string,
        _numKeys: number,
        key: string,
        nowStr: string,
        windowMsStr: string,
        limitStr: string,
        memberId: string,
        ttlStr: string
      ): Promise<[number, number, number]> => {
        if (shouldFail) {
          throw new Error('ECONNREFUSED: Connection to Redis failed on port 6379');
        }

        const now = Number(nowStr) > 0 ? Number(nowStr) : Date.now();
        const windowMs = Number(windowMsStr);
        const limit = Number(limitStr);
        const ttlSeconds = Number(ttlStr);
        const windowStart = now - windowMs;

        let entries = store.get(key) || [];

        // 1. ZREMRANGEBYSCORE key -inf windowStart
        entries = entries.filter((e) => e.score > windowStart);

        // Track TTL set by script
        ttls.set(key, ttlSeconds);

        // 2. ZCARD key
        const currentCount = entries.length;

        if (currentCount >= limit) {
          // ZRANGE key 0 0 WITHSCORES
          const oldest = entries[0];
          let retryAfterSec = 1;
          if (oldest) {
            const retryAfterMs = oldest.score + windowMs - now;
            if (retryAfterMs > 0) {
              retryAfterSec = Math.ceil(retryAfterMs / 1000);
            }
          }
          store.set(key, entries);
          return [0, 0, retryAfterSec];
        } else {
          // ZADD key now memberId
          entries.push({ score: now, member: memberId });
          entries.sort((a, b) => a.score - b.score);
          store.set(key, entries);
          const remaining = limit - (currentCount + 1);
          return [1, remaining, 0];
        }
      }
    ),
  };

  return mock;
}

describe('RedisRateLimiter (Atomic Sliding Window via Lua)', () => {
  let mockRedis: ReturnType<typeof createMockRedisClient>;

  beforeEach(() => {
    mockRedis = createMockRedisClient();
    vi.restoreAllMocks();
  });

  describe('Core Sliding-Window Consumption', () => {
    it('allows requests within the configured limit and decrements remaining tokens', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        keyPrefix: 'test:rl',
      });

      const res1 = await limiter.consume('user:101', 3, 60);
      expect(res1.allowed).toBe(true);
      expect(res1.remaining).toBe(2);
      expect(res1.retryAfter).toBeUndefined();

      const res2 = await limiter.consume('user:101', 3, 60);
      expect(res2.allowed).toBe(true);
      expect(res2.remaining).toBe(1);

      const res3 = await limiter.consume('user:101', 3, 60);
      expect(res3.allowed).toBe(true);
      expect(res3.remaining).toBe(0);

      // 4th request must be rejected
      const res4 = await limiter.consume('user:101', 3, 60);
      expect(res4.allowed).toBe(false);
      expect(res4.remaining).toBe(0);
      expect(res4.retryAfter).toBeGreaterThanOrEqual(1);

      expect(mockRedis.eval).toHaveBeenCalledTimes(4);
    });

    it('isolates different keys so consuming tokens on key A does not affect key B', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        keyPrefix: 'test:rl',
      });

      // Exhaust limit on tenant-A
      for (let i = 0; i < 5; i++) {
        const res = await limiter.consume('tenant-a:login', 5, 60);
        expect(res.allowed).toBe(true);
      }
      const blockedA = await limiter.consume('tenant-a:login', 5, 60);
      expect(blockedA.allowed).toBe(false);

      // tenant-B must have a completely full, unconsumed limit
      const allowedB = await limiter.consume('tenant-b:login', 5, 60);
      expect(allowedB.allowed).toBe(true);
      expect(allowedB.remaining).toBe(4);
    });
  });

  describe('Concurrency & Race-Condition Safety', () => {
    it('strictly enforces limits under 25 simultaneous concurrent requests (Zero Bypass)', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        keyPrefix: 'test:rl',
      });

      const limit = 10;
      const windowSeconds = 60;
      const concurrentAttempts = 25;

      // Dispatch 25 parallel requests simultaneously
      const results = await Promise.all(
        Array.from({ length: concurrentAttempts }, () =>
          limiter.consume('concurrent:account:1', limit, windowSeconds)
        )
      );

      const allowedCount = results.filter((r) => r.allowed).length;
      const blockedCount = results.filter((r) => !r.allowed).length;

      // Invariant: Exactly limit (10) allowed, exactly (25 - 10 = 15) blocked
      expect(allowedCount).toBe(limit);
      expect(blockedCount).toBe(concurrentAttempts - limit);

      // Verify that every blocked attempt received a valid retryAfter value
      const blockedResults = results.filter((r) => !r.allowed);
      for (const blocked of blockedResults) {
        expect(blocked.retryAfter).toBeDefined();
        expect(blocked.retryAfter).toBeGreaterThanOrEqual(1);
      }
    });

    it('uses unique request identifiers in member entries to prevent same-millisecond collision', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        keyPrefix: 'test:rl',
      });

      // Pin Date.now() to a static millisecond timestamp
      const fixedNow = 1700000000000;
      vi.spyOn(Date, 'now').mockReturnValue(fixedNow);

      // Make 3 calls at the exact same millisecond
      await limiter.consume('collision:test', 5, 60);
      await limiter.consume('collision:test', 5, 60);
      await limiter.consume('collision:test', 5, 60);

      const store = mockRedis.getStore();
      const entries = store.get('test:rl:collision:test') || [];

      // If members were just timestamps, 3 calls would overwrite to 1 entry.
      // With unique member IDs (timestamp:uuid), all 3 distinct entries exist.
      expect(entries.length).toBe(3);
      const uniqueMembers = new Set(entries.map((e) => e.member));
      expect(uniqueMembers.size).toBe(3);
    });
  });

  describe('Clock-Drift Mitigation & Redis Server Time', () => {
    it('passes "0" as nowParam by default so Lua script uses authoritative redis.call("TIME")', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        useRedisTime: true,
      });

      await limiter.consume('clock:drift:check', 5, 60);

      expect(mockRedis.eval).toHaveBeenCalledTimes(1);
      const callArgs = mockRedis.eval.mock.calls[0];
      // 4th parameter passed to eval is nowStr; "0" tells Lua to fetch redis.call('TIME')
      expect(callArgs[3]).toBe('0');
    });

    it('allows explicit local timestamp injection when useRedisTime is set to false', async () => {
      const fixedNow = 1700005555000;
      vi.spyOn(Date, 'now').mockReturnValue(fixedNow);

      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        useRedisTime: false,
      });

      await limiter.consume('local:clock:check', 5, 60);

      expect(mockRedis.eval).toHaveBeenCalledTimes(1);
      const callArgs = mockRedis.eval.mock.calls[0];
      expect(callArgs[3]).toBe(String(fixedNow));
    });
  });

  describe('Outage Policies, Fail-Closed Protection, and Automatic Recovery', () => {
    it('automatically resumes Redis rate limiting immediately after an outage without permanent in-memory switch', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        fallbackLimiter: null,
        fallbackToMemoryOnOutage: false,
      });

      // 1. Initial request succeeds against Redis
      const first = await limiter.consume('recovery:account', 5, 60);
      expect(first.allowed).toBe(true);
      expect(first.remaining).toBe(4);
      expect(mockRedis.eval).toHaveBeenCalledTimes(1);

      // 2. Redis experiences an outage
      mockRedis.setFailure(true);
      await expect(limiter.consume('recovery:account', 5, 60)).rejects.toThrow(
        /ECONNREFUSED/
      );
      expect(mockRedis.eval).toHaveBeenCalledTimes(2);

      // 3. Redis recovers
      mockRedis.setFailure(false);

      // 4. Rate limiter immediately resumes using Redis, respecting prior entries
      const afterRecovery = await limiter.consume('recovery:account', 5, 60);
      expect(afterRecovery.allowed).toBe(true);
      // Prior entry from step 1 was retained in the Redis sorted set
      expect(afterRecovery.remaining).toBe(3);
      expect(mockRedis.eval).toHaveBeenCalledTimes(3);
    });

    it('throws when Redis fails, no fallback is configured, and failClosed middleware halts with 503', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        fallbackLimiter: null,
        fallbackToMemoryOnOutage: false,
      });

      mockRedis.setFailure(true);

      const app = express();
      app.use(
        createRateLimitMiddleware({
          keyPrefix: 'sensitive:checkout',
          limit: 5,
          windowSeconds: 60,
          failClosed: true, // Strict policy for payments / auth (PRD §8.4)
          limiter,
        })
      );
      app.post('/checkout', (_req, res) => res.json({ status: 'ok' }));

      const res = await request(app).post('/checkout');
      expect(res.status).toBe(503);
      expect(res.body.error).toBe('SERVICE_UNAVAILABLE');
      expect(res.header['retry-after']).toBe('30');
    });

    it('fails open when Redis fails and failClosed is false (default non-critical path)', async () => {
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        fallbackLimiter: null,
        fallbackToMemoryOnOutage: false,
      });

      mockRedis.setFailure(true);

      const app = express();
      app.use(
        createRateLimitMiddleware({
          keyPrefix: 'feed:browse',
          limit: 100,
          windowSeconds: 60,
          failClosed: false, // Non-critical: allow traffic during outage
          limiter,
        })
      );
      app.get('/browse', (_req, res) => res.json({ status: 'allowed_open' }));

      const res = await request(app).get('/browse');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('allowed_open');
    });

    it('transparently falls back to in-memory rate limiter when Redis fails and fallbackToMemoryOnOutage is explicitly true', async () => {
      const fallback = new InMemoryRateLimiter();
      const limiter = new RedisRateLimiter({
        redisClient: mockRedis as any,
        fallbackLimiter: fallback,
        fallbackToMemoryOnOutage: true,
      });

      // Make Redis throw an outage error
      mockRedis.setFailure(true);

      const res = await limiter.consume('fallback:test', 2, 60);
      expect(res.allowed).toBe(true);
      expect(res.remaining).toBe(1);

      const res2 = await limiter.consume('fallback:test', 2, 60);
      expect(res2.allowed).toBe(true);
      expect(res2.remaining).toBe(0);

      const res3 = await limiter.consume('fallback:test', 2, 60);
      expect(res3.allowed).toBe(false);
    });
  });

  describe('Lua Script Integrity & TTL Handling', () => {
    it('contains valid ZREMRANGEBYSCORE, ZCARD, ZADD, and EXPIRE commands in SLIDING_WINDOW_LUA', () => {
      expect(SLIDING_WINDOW_LUA).toContain("redis.call('ZREMRANGEBYSCORE'");
      expect(SLIDING_WINDOW_LUA).toContain("redis.call('ZCARD'");
      expect(SLIDING_WINDOW_LUA).toContain("redis.call('ZADD'");
      expect(SLIDING_WINDOW_LUA).toContain("redis.call('EXPIRE'");
    });

    it('includes EXPIRE command in both allowed and blocked execution branches', () => {
      // Invariant: TTL must be refreshed on both branches to prevent key expiry during sustained requests
      const matches = SLIDING_WINDOW_LUA.match(/redis\.call\('EXPIRE', key, ttlSeconds\)/g);
      expect(matches).not.toBeNull();
      expect(matches!.length).toBe(2);
    });

    it('includes authoritative redis.call("TIME") fallback for distributed clock drift elimination', () => {
      expect(SLIDING_WINDOW_LUA).toContain("redis.call('TIME')");
    });
  });
});
