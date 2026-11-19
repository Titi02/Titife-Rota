import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ActivityCache,
  BypassActivityCache,
  InMemoryActivityCache,
  RedisActivityCache,
  RedisClientLike,
  resolveActivityCache,
} from '../modules/activity/activity.cache.js';
import { ActivityService } from '../modules/activity/activity.service.js';
import { ActivityFeedResponse } from '../modules/activity/activity.schemas.js';

function createMockSampleFeed(teamId: string): ActivityFeedResponse {
  return {
    items: [
      {
        id: 'act-1',
        teamId,
        type: 'SHIFT_CREATED',
        actorUserId: 'user-1',
        actorName: 'Alice',
        shiftId: 'shift-1',
        swapRequestId: null,
        summary: { title: 'Morning Shift' },
        createdAt: new Date().toISOString(),
      },
    ],
    nextCursor: null,
    hasMore: false,
  };
}

function createMockRedis(): RedisClientLike & { store: Map<string, string>; failNext: boolean } {
  const store = new Map<string, string>();
  return {
    store,
    failNext: false,
    async get(key: string) {
      if (this.failNext) throw new Error('ECONNREFUSED: Redis is down');
      return store.get(key) ?? null;
    },
    async set(key: string, value: string) {
      if (this.failNext) throw new Error('ECONNREFUSED: Redis is down');
      store.set(key, value);
      return 'OK';
    },
    async del(keyOrKeys: string | string[]) {
      if (this.failNext) throw new Error('ECONNREFUSED: Redis is down');
      const keys = Array.isArray(keyOrKeys) ? keyOrKeys : [keyOrKeys];
      for (const k of keys) store.delete(k);
      return keys.length;
    },
    async incr(key: string) {
      if (this.failNext) throw new Error('ECONNREFUSED: Redis is down');
      const current = parseInt(store.get(key) || '1', 10);
      const next = current + 1;
      store.set(key, String(next));
      return next;
    },
  };
}

function createMockShardClient(rows: any[]) {
  const findManySpy = vi.fn().mockResolvedValue(rows);
  return {
    findManySpy,
    client: {
      activityRecord: {
        findMany: findManySpy,
      },
    } as any,
  };
}

describe('Activity Cache Selection & Modes (Phase 4.C)', () => {
  const TEAM_A = 'd0000000-0000-4000-8000-000000000001';
  const TEAM_B = 'd0000000-0000-4000-8000-000000000002';

  describe('1. Mode Resolution & Fallbacks', () => {
    it('resolves BypassActivityCache when mode is none, uncached, or bypass', () => {
      expect(resolveActivityCache({ mode: 'none' })).toBeInstanceOf(BypassActivityCache);
      expect(resolveActivityCache({ mode: 'uncached' })).toBeInstanceOf(BypassActivityCache);
      expect(resolveActivityCache({ mode: 'bypass' })).toBeInstanceOf(BypassActivityCache);
      expect(resolveActivityCache({ mode: 'NONE' })).toBeInstanceOf(BypassActivityCache);
    });

    it('resolves BypassActivityCache when CACHE_ENABLED is false in env', () => {
      const cache = resolveActivityCache({ env: { CACHE_ENABLED: 'false' } });
      expect(cache).toBeInstanceOf(BypassActivityCache);
    });

    it('resolves RedisActivityCache when mode is redis and client is provided', () => {
      const mockRedis = createMockRedis();
      const cache = resolveActivityCache({ mode: 'redis', redisClient: mockRedis });
      expect(cache).toBeInstanceOf(RedisActivityCache);
    });

    it('safely falls back to InMemoryActivityCache when mode is redis but Redis client is null', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const cache = resolveActivityCache({ mode: 'redis', redisClient: null });
      expect(cache).toBeInstanceOf(InMemoryActivityCache);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('resolves InMemoryActivityCache by default when mode is empty, undefined, or memory', () => {
      expect(resolveActivityCache()).toBeInstanceOf(InMemoryActivityCache);
      expect(resolveActivityCache({ mode: 'memory' })).toBeInstanceOf(InMemoryActivityCache);
      expect(resolveActivityCache({ env: {} })).toBeInstanceOf(InMemoryActivityCache);
    });

    it('safely falls back to InMemoryActivityCache on invalid or unrecognized mode strings', () => {
      expect(resolveActivityCache({ mode: 'unknown-cache-mode' })).toBeInstanceOf(InMemoryActivityCache);
    });
  });

  describe('2. BypassActivityCache (Uncached Baseline Mode)', () => {
    let bypassCache: BypassActivityCache;

    beforeEach(() => {
      bypassCache = new BypassActivityCache();
    });

    it('always returns null on getFirstPage, never caching data', async () => {
      const sample = createMockSampleFeed(TEAM_A);
      await bypassCache.setFirstPage(TEAM_A, 20, sample);
      const retrieved = await bypassCache.getFirstPage(TEAM_A, 20);
      expect(retrieved).toBeNull();
    });

    it('safely handles setFirstPage and invalidate without throwing', async () => {
      const sample = createMockSampleFeed(TEAM_A);
      await expect(bypassCache.setFirstPage(TEAM_A, 20, sample)).resolves.not.toThrow();
      await expect(bypassCache.invalidate(TEAM_A)).resolves.not.toThrow();
    });

    it('ensures ActivityService always queries PostgreSQL on every first-page read', async () => {
      const service = new ActivityService({ cache: bypassCache });
      const mockRows = [
        {
          id: 'row-1',
          teamId: TEAM_A,
          type: 'SHIFT_CREATED',
          actorUserId: 'u1',
          actorName: 'Alice',
          shiftId: null,
          swapRequestId: null,
          summary: {},
          createdAt: new Date(),
        },
      ];
      const { client, findManySpy } = createMockShardClient(mockRows);

      // Call 1
      const res1 = await service.getActivityFeed(client, TEAM_A, { limit: 20 });
      expect(res1.items.length).toBe(1);
      expect(findManySpy).toHaveBeenCalledTimes(1);

      // Call 2: Must query database again (zero cache hit)
      const res2 = await service.getActivityFeed(client, TEAM_A, { limit: 20 });
      expect(res2.items.length).toBe(1);
      expect(findManySpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('3. InMemoryActivityCache (Default Mode & Tenant Isolation)', () => {
    let memoryCache: InMemoryActivityCache;

    beforeEach(() => {
      memoryCache = new InMemoryActivityCache();
    });

    it('caches first page and returns cached copy on subsequent read', async () => {
      const sampleA = createMockSampleFeed(TEAM_A);
      await memoryCache.setFirstPage(TEAM_A, 20, sampleA);

      const cached = await memoryCache.getFirstPage(TEAM_A, 20);
      expect(cached).toEqual(sampleA);
    });

    it('strictly preserves tenant isolation between teams', async () => {
      const sampleA = createMockSampleFeed(TEAM_A);
      const sampleB = createMockSampleFeed(TEAM_B);

      await memoryCache.setFirstPage(TEAM_A, 20, sampleA);
      await memoryCache.setFirstPage(TEAM_B, 20, sampleB);

      const cachedA = await memoryCache.getFirstPage(TEAM_A, 20);
      const cachedB = await memoryCache.getFirstPage(TEAM_B, 20);

      expect(cachedA?.items[0].teamId).toBe(TEAM_A);
      expect(cachedB?.items[0].teamId).toBe(TEAM_B);

      // Invalidate Team A only
      await memoryCache.invalidate(TEAM_A);

      expect(await memoryCache.getFirstPage(TEAM_A, 20)).toBeNull();
      expect(await memoryCache.getFirstPage(TEAM_B, 20)).not.toBeNull();
    });
  });

  describe('4. RedisActivityCache (Redis Mode & Versioned Invalidation)', () => {
    let mockRedis: ReturnType<typeof createMockRedis>;
    let redisCache: RedisActivityCache;

    beforeEach(() => {
      mockRedis = createMockRedis();
      redisCache = new RedisActivityCache(mockRedis);
    });

    it('caches with versioned keys and retrieves successfully', async () => {
      const sampleA = createMockSampleFeed(TEAM_A);
      await redisCache.setFirstPage(TEAM_A, 20, sampleA);

      const cached = await redisCache.getFirstPage(TEAM_A, 20);
      expect(cached).toEqual(sampleA);

      // Key must include teamId, version, and limit
      const expectedKey = 'cache:activity:d0000000-0000-4000-8000-000000000001:v1:limit:20:p1';
      expect(mockRedis.store.has(expectedKey)).toBe(true);
    });

    it('bumps version on invalidate and isolates teams', async () => {
      const sampleA = createMockSampleFeed(TEAM_A);
      const sampleB = createMockSampleFeed(TEAM_B);

      await redisCache.setFirstPage(TEAM_A, 20, sampleA);
      await redisCache.setFirstPage(TEAM_B, 20, sampleB);

      // Invalidate Team A
      await redisCache.invalidate(TEAM_A);

      // Team A version bumped to 2; old key invalid
      expect(await redisCache.getVersion(TEAM_A)).toBe(2);
      expect(await redisCache.getFirstPage(TEAM_A, 20)).toBeNull();

      // Team B remains unaffected at version 1
      expect(await redisCache.getVersion(TEAM_B)).toBe(1);
      expect(await redisCache.getFirstPage(TEAM_B, 20)).toEqual(sampleB);
    });

    it('fails open on Redis outage: getFirstPage returns null and does not throw', async () => {
      const sampleA = createMockSampleFeed(TEAM_A);
      await redisCache.setFirstPage(TEAM_A, 20, sampleA);

      // Simulate Redis disconnect / network failure
      mockRedis.failNext = true;

      // getFirstPage must fail open and return null (never crash)
      const outcome = await redisCache.getFirstPage(TEAM_A, 20);
      expect(outcome).toBeNull();
    });

    it('allows ActivityService to read from database during Redis outage', async () => {
      const service = new ActivityService({ cache: redisCache });
      const mockRows = [
        {
          id: 'row-db-1',
          teamId: TEAM_A,
          type: 'SHIFT_CREATED',
          actorUserId: 'u1',
          actorName: 'Alice',
          shiftId: null,
          swapRequestId: null,
          summary: {},
          createdAt: new Date(),
        },
      ];
      const { client, findManySpy } = createMockShardClient(mockRows);

      // Simulate Redis disconnect
      mockRedis.failNext = true;

      // Service call must succeed via database fallback
      const feed = await service.getActivityFeed(client, TEAM_A, { limit: 20 });
      expect(feed.items.length).toBe(1);
      expect(feed.items[0].id).toBe('row-db-1');
      expect(findManySpy).toHaveBeenCalledTimes(1);
    });
  });
});
