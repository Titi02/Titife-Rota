/**
 * Rota Server — Redis Activity Cache Unit Tests
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5 (FR-068), Section 7.7 (NFR-020)
 *
 * Verifies:
 * - Version-based caching: uses monotonic feedver:{teamId} counters.
 * - Eliminates blocking Redis KEYS scanning: invalidate() does NOT invoke keys().
 * - Bounded key eviction: invalidation bounds eviction to known limit variants (20, 50).
 * - Cache hit / miss semantics for page 1 activity feeds.
 * - Fault tolerance: Redis outages and errors fail open without throwing.
 * - Strict tenant isolation between teams.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  RedisActivityCache,
  RedisClientLike,
} from '../../modules/activity/activity.cache.js';
import { ActivityFeedResponse } from '../../modules/activity/activity.schemas.js';

function createMockRedisForActivityCache() {
  const store = new Map<string, string>();
  const ttls = new Map<string, number>();
  let shouldFail = false;

  const mockClient: RedisClientLike & {
    setFailure: (fail: boolean) => void;
    clear: () => void;
    getStore: () => Map<string, string>;
  } = {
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
    get: vi.fn(async (key: string): Promise<string | null> => {
      if (shouldFail) throw new Error('ECONNREFUSED: Redis down');
      return store.get(key) ?? null;
    }),
    set: vi.fn(
      async (key: string, value: string, mode?: string, duration?: number): Promise<unknown> => {
        if (shouldFail) throw new Error('ECONNREFUSED: Redis down');
        store.set(key, value);
        if (duration) ttls.set(key, duration);
        return 'OK';
      }
    ),
    del: vi.fn(async (keys: string | string[]): Promise<unknown> => {
      if (shouldFail) throw new Error('ECONNREFUSED: Redis down');
      const keyList = Array.isArray(keys) ? keys : [keys];
      for (const k of keyList) {
        store.delete(k);
        ttls.delete(k);
      }
      return keyList.length;
    }),
    incr: vi.fn(async (key: string): Promise<number> => {
      if (shouldFail) throw new Error('ECONNREFUSED: Redis down');
      const current = parseInt(store.get(key) || '1', 10);
      const next = current + 1;
      store.set(key, String(next));
      return next;
    }),
    // keys is intentionally undefined or spied to prove it is NEVER called
    keys: vi.fn(async () => {
      throw new Error('BLOCKED: Unbounded KEYS command called!');
    }),
  };

  return mockClient;
}

describe('RedisActivityCache (Bounded Version-Based Invalidation)', () => {
  let mockRedis: ReturnType<typeof createMockRedisForActivityCache>;
  let cache: RedisActivityCache;

  const sampleFeed: ActivityFeedResponse = {
    items: [
      {
        id: 'act-1',
        teamId: 'team-a',
        type: 'SHIFT_CREATED',
        actor: { userId: 'u-1', name: 'Alice' },
        shiftId: 's-1',
        summary: {},
        createdAt: '2026-11-20T10:00:00.000Z',
      },
    ],
    nextCursor: null,
    hasMore: false,
  };

  beforeEach(() => {
    mockRedis = createMockRedisForActivityCache();
    cache = new RedisActivityCache(mockRedis, 15);
  });

  describe('1. Version-Based Invalidation & KEYS Elimination', () => {
    it('invalidates cache by atomically bumping feedver without calling redis.keys', async () => {
      const teamId = 'team-keys-test';

      // 1. First write caches under version 1
      await cache.setFirstPage(teamId, 20, sampleFeed);
      const initialKey = cache.buildKey(teamId, 20, 1);
      expect(mockRedis.getStore().has(initialKey)).toBe(true);

      // 2. Invalidate cache
      await cache.invalidate(teamId);

      // Verify redis.keys was NEVER invoked (O(1) version bumping)
      expect(mockRedis.keys).not.toHaveBeenCalled();

      // Verify version key was bumped to 2
      expect(mockRedis.getStore().get(`feedver:${teamId}`)).toBe('2');

      // Verify bounded eviction deleted old version's key
      expect(mockRedis.getStore().has(initialKey)).toBe(false);

      // 3. Subsequent getFirstPage checks version 2 and observes a cache miss
      const result = await cache.getFirstPage(teamId, 20);
      expect(result).toBeNull();
    });

    it('bounds deletion to limit 20 and 50 keys without deleting unrelated keys', async () => {
      const teamId = 'team-bounded-del';
      await cache.setFirstPage(teamId, 20, sampleFeed);

      // Set an unrelated key
      mockRedis.getStore().set('unrelated:key:keep', 'keep-me');

      await cache.invalidate(teamId);

      // Unrelated key is completely untouched
      expect(mockRedis.getStore().get('unrelated:key:keep')).toBe('keep-me');
    });
  });

  describe('2. Cache Hit and Miss Semantics', () => {
    it('returns null on cache miss and returns cached data on subsequent read', async () => {
      const teamId = 'team-hit-miss';

      // Miss
      const miss = await cache.getFirstPage(teamId, 20);
      expect(miss).toBeNull();

      // Set
      await cache.setFirstPage(teamId, 20, sampleFeed, 15);

      // Hit
      const hit = await cache.getFirstPage(teamId, 20);
      expect(hit).toEqual(sampleFeed);
    });
  });

  describe('3. Tenant Isolation', () => {
    it('isolates feed caches between team A and team B', async () => {
      const teamA = 'team-alpha';
      const teamB = 'team-beta';

      const feedA: ActivityFeedResponse = { ...sampleFeed, items: [{ ...sampleFeed.items[0], teamId: teamA }] };
      const feedB: ActivityFeedResponse = { ...sampleFeed, items: [{ ...sampleFeed.items[0], teamId: teamB }] };

      await cache.setFirstPage(teamA, 20, feedA);
      await cache.setFirstPage(teamB, 20, feedB);

      expect(await cache.getFirstPage(teamA, 20)).toEqual(feedA);
      expect(await cache.getFirstPage(teamB, 20)).toEqual(feedB);

      // Invalidating team A leaves team B cached
      await cache.invalidate(teamA);

      expect(await cache.getFirstPage(teamA, 20)).toBeNull();
      expect(await cache.getFirstPage(teamB, 20)).toEqual(feedB);
    });
  });

  describe('4. Fault Tolerance & Outage Fail-Open', () => {
    it('returns null on read error without throwing', async () => {
      mockRedis.setFailure(true);

      const result = await cache.getFirstPage('team-fail', 20);
      expect(result).toBeNull();
    });

    it('absorbs write and invalidation failures gracefully during Redis outage', async () => {
      mockRedis.setFailure(true);

      await expect(cache.setFirstPage('team-fail', 20, sampleFeed)).resolves.toBeUndefined();
      await expect(cache.invalidate('team-fail')).resolves.toBeUndefined();
    });
  });
});
