/**
 * Rota Server — Redis Team Roster & Shift Calendar Caching Unit Tests
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 7.7, AR-11, AR-12, AR-70
 *
 * Verifies:
 * - T-CACHE-01: Second calendar / roster read is a cache hit.
 * - T-CACHE-02: Shift create / edit / delete invalidates the calendar cache.
 * - T-CACHE-03: Roster cache invalidated on membership changes (role update, remove, join).
 * - T-CACHE-04: Strict invariant: Never cache subscriptions, payments, ledgers, or webhooks.
 * - T-CACHE-05: Fault-tolerance: Redis outage fails open (reads still succeed from DB).
 * - T-CACHE-06: Swap request / decision invalidates calendar cache.
 * - Concurrency: Prevents stale cache repopulation during concurrent reads and mutations.
 * - Tenant isolation: Cache keys strictly isolated by teamId.
 * - Calendar window limits: Windows <= 14 days cached; windows > 14 days bypass cache.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  CacheService,
  InMemoryCacheService,
  RedisCacheService,
  assertNotForbiddenKey,
  isCalendarWindowCacheable,
  SET_WITH_VERSION_CHECK_LUA,
  BUMP_VERSION_LUA,
} from '../../infra/redis/cache.service.js';
import { TeamsService } from '../../modules/teams/teams.service.js';

function createMockRedisForCache() {
  const store = new Map<string, string>();
  const ttls = new Map<string, number>();
  let shouldFail = false;

  return {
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
    incr: vi.fn(async (key: string): Promise<number> => {
      if (shouldFail) throw new Error('ECONNREFUSED: Redis down');
      const current = parseInt(store.get(key) || '1', 10);
      const next = current + 1;
      store.set(key, String(next));
      return next;
    }),
    eval: vi.fn(
      async (
        _script: string,
        numKeys: number,
        ...args: string[]
      ): Promise<number> => {
        if (shouldFail) throw new Error('ECONNREFUSED: Redis down');

        if (numKeys === 1) {
          // BUMP_VERSION_LUA: args[0] = verKey
          const verKey = args[0];
          const current = store.get(verKey);
          if (!current) {
            store.set(verKey, '2');
            return 2;
          } else {
            const next = parseInt(current, 10) + 1;
            store.set(verKey, String(next));
            return next;
          }
        }

        // SET_WITH_VERSION_CHECK_LUA: args = [verKey, cacheKey, expectedVerStr, ttlStr, payload]
        const [verKey, cacheKey, expectedVerStr, ttlStr, payload] = args;
        let currentVer = store.get(verKey);
        if (!currentVer) {
          currentVer = '1';
          store.set(verKey, '1');
        }

        if (currentVer === expectedVerStr) {
          store.set(cacheKey, payload);
          ttls.set(cacheKey, parseInt(ttlStr, 10));
          return 1;
        } else {
          // Stale write aborted
          return 0;
        }
      }
    ),
  };
}

describe('Cache-Aside Service (PRD Section 7.7, AR-11, AR-70)', () => {
  let mockRedis: ReturnType<typeof createMockRedisForCache>;
  let redisCache: CacheService;
  let inMemoryCache: InMemoryCacheService;

  beforeEach(() => {
    mockRedis = createMockRedisForCache();
    redisCache = new RedisCacheService(mockRedis as any);
    inMemoryCache = new InMemoryCacheService();
    vi.restoreAllMocks();
  });

  describe('T-CACHE-01: Cache Hit and Miss Semantics', () => {
    it('returns null on cache miss and successfully caches data with version on set', async () => {
      const teamId = 'team-101';
      const mockRoster = {
        members: [
          { userId: 'u1', displayName: 'Alice', role: 'Owner' },
          { userId: 'u2', displayName: 'Bob', role: 'Staff' },
        ],
      };

      // 1. First read is a cache miss
      const { data: firstRead, version } = await redisCache.getRosterWithVersion(teamId);
      expect(firstRead).toBeNull();
      expect(version).toBe(1);

      // 2. Populate cache
      const stored = await redisCache.setRoster(teamId, version, mockRoster);
      expect(stored).toBe(true);

      // 3. Second read is a cache hit
      const { data: secondRead } = await redisCache.getRosterWithVersion(teamId);
      expect(secondRead).toEqual(mockRoster);
      // 2 calls in first read (verKey + cacheKey) + 2 calls in second read (verKey + cacheKey)
      expect(mockRedis.get).toHaveBeenCalledTimes(4);
    });

    it('caches 7-day calendar query and returns cached shifts on subsequent read', async () => {
      const teamId = 'team-cal-1';
      const params = {
        from: '2026-11-20T00:00:00.000Z',
        to: '2026-11-27T00:00:00.000Z',
      };
      const mockCalendar = {
        shifts: [
          { id: 's1', startsAt: params.from, endsAt: params.to, title: 'Morning Shift' },
        ],
        serverTime: '2026-11-20T00:00:00.000Z',
      };

      // Miss
      const { data: miss, version, cacheable } = await redisCache.getCalendarWithVersion(
        teamId,
        params
      );
      expect(miss).toBeNull();
      expect(cacheable).toBe(true);

      // Store
      await redisCache.setCalendar(teamId, params, version, mockCalendar);

      // Hit
      const hit = await redisCache.getCalendar(teamId, params);
      expect(hit).toEqual(mockCalendar);
    });
  });

  describe('T-CACHE-02 & T-CACHE-06: Shift & Swap Invalidation', () => {
    it('invalidates calendar cache when calver is bumped (O(1) versioned eviction)', async () => {
      const teamId = 'team-cal-inv';
      const params = {
        from: '2026-11-20T00:00:00.000Z',
        to: '2026-11-25T00:00:00.000Z',
      };
      const initialCalendar = { shifts: [{ id: 's1', title: 'Original Shift' }] };
      const updatedCalendar = { shifts: [{ id: 's1', title: 'Updated Shift' }] };

      // 1. Populate initial calendar
      const { version } = await redisCache.getCalendarWithVersion(teamId, params);
      await redisCache.setCalendar(teamId, params, version, initialCalendar);

      const cached = await redisCache.getCalendar(teamId, params);
      expect(cached).toEqual(initialCalendar);

      // 2. Invalidate calendar (triggered by shift update or swap request/approval)
      await redisCache.invalidateCalendar(teamId);

      // 3. Next read misses the cache because version is now 2
      const { data: afterInvalidation, version: newVer } =
        await redisCache.getCalendarWithVersion(teamId, params);
      expect(afterInvalidation).toBeNull();
      expect(newVer).toBe(2);

      // 4. Store fresh data under new version
      await redisCache.setCalendar(teamId, params, newVer, updatedCalendar);
      const freshHit = await redisCache.getCalendar(teamId, params);
      expect(freshHit).toEqual(updatedCalendar);
    });
  });

  describe('T-CACHE-03: Team Roster Invalidation', () => {
    it('invalidates roster cache when membership changes occur (role update, member leave, invite accept)', async () => {
      const teamId = 'team-roster-inv';
      const initialRoster = { members: [{ userId: 'u1', role: 'Staff' }] };
      const freshRoster = { members: [{ userId: 'u1', role: 'Manager' }] };

      const { version } = await redisCache.getRosterWithVersion(teamId);
      await redisCache.setRoster(teamId, version, initialRoster);

      expect(await redisCache.getRoster(teamId)).toEqual(initialRoster);

      // Membership changed: bump rosterver
      await redisCache.invalidateRoster(teamId);

      // Subsequent read misses
      const { data: miss, version: nextVer } = await redisCache.getRosterWithVersion(teamId);
      expect(miss).toBeNull();
      expect(nextVer).toBe(2);

      await redisCache.setRoster(teamId, nextVer, freshRoster);
      expect(await redisCache.getRoster(teamId)).toEqual(freshRoster);
    });

    it('TeamsService.updateMemberRole invalidates both roster and calendar caches post-commit', async () => {
      const mockCacheService: CacheService = {
        getRosterWithVersion: vi.fn(),
        getRoster: vi.fn(),
        setRoster: vi.fn(),
        invalidateRoster: vi.fn().mockResolvedValue(undefined),
        getCalendarWithVersion: vi.fn(),
        getCalendar: vi.fn(),
        setCalendar: vi.fn(),
        invalidateCalendar: vi.fn().mockResolvedValue(undefined),
        getVersion: vi.fn().mockResolvedValue(1),
        bumpVersion: vi.fn().mockResolvedValue(2),
      };

      const teamId = 'team-role-inv';
      const actorUserId = 'u-owner';
      const targetUserId = 'u-staff';

      const mockShardPrisma = {
        $transaction: vi.fn(async (cb: any) => {
          return cb({
            $executeRaw: vi.fn(),
            team: {
              findUnique: vi.fn().mockResolvedValue({ id: teamId, name: 'Test Team', ownerUserId: actorUserId }),
            },
            subscription: {
              findUnique: vi.fn().mockResolvedValue({ status: 'ACTIVE' }),
            },
            membership: {
              findUnique: vi.fn().mockImplementation(({ where }: any) => {
                const uid = where.teamId_userId.userId;
                return Promise.resolve({
                  teamId,
                  userId: uid,
                  displayName: uid === actorUserId ? 'Owner' : 'Staff Member',
                  role: uid === actorUserId ? 'OWNER' : 'STAFF',
                  joinedAt: new Date(),
                });
              }),
              update: vi.fn().mockResolvedValue({
                teamId,
                userId: targetUserId,
                displayName: 'Staff Member',
                role: 'MANAGER',
                joinedAt: new Date(),
              }),
            },
          });
        }),
      };

      const mockDirectoryPrisma = {
        userTeam: {
          upsert: vi.fn().mockResolvedValue({}),
        },
      };

      const teamsService = new TeamsService({
        directoryPrisma: mockDirectoryPrisma as any,
        getShardClientForTeam: () => mockShardPrisma as any,
        getAllShardClients: () => [mockShardPrisma as any],
        cacheService: mockCacheService,
      });

      await teamsService.updateMemberRole(
        mockShardPrisma as any,
        teamId,
        targetUserId,
        'MANAGER'
      );

      // Verifies Correction 2: both roster and calendar caches are invalidated
      expect(mockCacheService.invalidateRoster).toHaveBeenCalledWith(teamId);
      expect(mockCacheService.invalidateCalendar).toHaveBeenCalledWith(teamId);
    });
  });

  describe('T-CACHE-04: AR-12 Strict Financial & Security Non-Cache Invariant', () => {
    it('strictly throws when an attempt is made to cache subscriptions or payments', () => {
      expect(() => assertNotForbiddenKey('cal:team:1:subscription:active')).toThrow(
        /FORBIDDEN_CACHE_KEY_VIOLATION/
      );
      expect(() => assertNotForbiddenKey('payment:attempt:101')).toThrow(
        /FORBIDDEN_CACHE_KEY_VIOLATION/
      );
      expect(() => assertNotForbiddenKey('ledger:team:balance')).toThrow(
        /FORBIDDEN_CACHE_KEY_VIOLATION/
      );
      expect(() => assertNotForbiddenKey('webhook:event:123')).toThrow(
        /FORBIDDEN_CACHE_KEY_VIOLATION/
      );
      expect(() => assertNotForbiddenKey('seat:limits:team:2')).toThrow(
        /FORBIDDEN_CACHE_KEY_VIOLATION/
      );
      expect(() => assertNotForbiddenKey('refresh-token:family:7')).toThrow(
        /FORBIDDEN_CACHE_KEY_VIOLATION/
      );
    });

    it('allows valid roster, calendar, and feed keys', () => {
      expect(() => assertNotForbiddenKey('roster:team-1:1')).not.toThrow();
      expect(() => assertNotForbiddenKey('cal:team-1:1:2026-11-20:2026-11-27:all')).not.toThrow();
      expect(() => assertNotForbiddenKey('feed:team-1:1:50')).not.toThrow();
    });
  });

  describe('T-CACHE-05: Fault Tolerance & Outage Fail-Open', () => {
    it('returns null on Redis read failures without crashing the application', async () => {
      mockRedis.setFailure(true);

      const roster = await redisCache.getRoster('team-outage');
      expect(roster).toBeNull();

      const calendar = await redisCache.getCalendar('team-outage', {
        from: '2026-11-20T00:00:00.000Z',
        to: '2026-11-25T00:00:00.000Z',
      });
      expect(calendar).toBeNull();
    });

    it('gracefully handles write and invalidation failures when Redis is offline', async () => {
      mockRedis.setFailure(true);

      const setSuccess = await redisCache.setRoster('team-outage', 1, { members: [] });
      expect(setSuccess).toBe(false);

      // Invalidation does not throw during outage
      await expect(redisCache.invalidateRoster('team-outage')).resolves.toBeUndefined();
      await expect(redisCache.invalidateCalendar('team-outage')).resolves.toBeUndefined();
    });

    it('Redis invalidation failure retries up to 3 times before failing gracefully without throwing', async () => {
      mockRedis.setFailure(true);

      const teamId = 'team-retry-inv';
      await expect(redisCache.invalidateRoster(teamId)).resolves.toBeUndefined();

      // eval was called 3 times due to retry loop (initial + 2 backoff retries)
      expect(mockRedis.eval).toHaveBeenCalledTimes(3);
    });

    it('Redis invalidation failure never deletes version key and preserves monotonic counters upon reconnection', async () => {
      const teamId = 'team-reconnect-mono';

      // Initialize version to 5
      mockRedis.getStore().set(`rosterver:${teamId}`, '5');

      // Redis experiences a transient outage
      mockRedis.setFailure(true);
      await redisCache.invalidateRoster(teamId);

      // Version key must NOT be deleted or reset to null/0/1 as a fallback
      expect(mockRedis.getStore().get(`rosterver:${teamId}`)).toBe('5');

      // Redis reconnects
      mockRedis.setFailure(false);

      // Next mutation succeeds and increments monotonically from 5 to 6
      const nextVer = await redisCache.bumpVersion(teamId, 'roster');
      expect(nextVer).toBe(6);
      expect(mockRedis.getStore().get(`rosterver:${teamId}`)).toBe('6');
    });
  });

  describe('Stale-Cache Repopulation Prevention under Concurrency', () => {
    it('aborts cache write if version changed concurrently during database read (Redis Lua)', async () => {
      const teamId = 'team-race-1';

      // 1. Reader starts read when version is 1
      const { version: readerVer } = await redisCache.getRosterWithVersion(teamId);
      expect(readerVer).toBe(1);

      // 2. While reader is querying DB, a concurrent mutation bumps version to 2
      await redisCache.invalidateRoster(teamId);
      const currentVer = await redisCache.getVersion(teamId, 'roster');
      expect(currentVer).toBe(2);

      // 3. Reader finishes slow DB query and attempts to populate cache with stale version 1 data
      const staleData = { members: [{ userId: 'stale-user' }] };
      const stored = await redisCache.setRoster(teamId, readerVer, staleData);

      // Lua script detects version mismatch (currentVer: 2 !== expectedVer: 1) and aborts write
      expect(stored).toBe(false);

      // Verify that cache under current version 2 remains empty
      const { data: currentData } = await redisCache.getRosterWithVersion(teamId);
      expect(currentData).toBeNull();
    });

    it('aborts cache write if version changed concurrently in InMemoryCacheService', async () => {
      const teamId = 'team-race-inmem';

      const { version: readerVer } = await inMemoryCache.getRosterWithVersion(teamId);
      expect(readerVer).toBe(1);

      await inMemoryCache.invalidateRoster(teamId);

      const staleData = { members: [{ userId: 'stale-user' }] };
      const stored = await inMemoryCache.setRoster(teamId, readerVer, staleData);
      expect(stored).toBe(false);

      const { data: currentData } = await inMemoryCache.getRosterWithVersion(teamId);
      expect(currentData).toBeNull();
    });

    it('cold-start version race: cold mutation bumps missing key to 2, preventing stale write from concurrent cold reader in Redis', async () => {
      const teamId = 'team-cold-race-redis';
      // Store has NO entry for rosterver:team-cold-race-redis
      expect(mockRedis.getStore().has(`rosterver:${teamId}`)).toBe(false);

      // 1. Cold reader starts query; getVersion sees no key, defaults to version 1
      const { version: readerVer } = await redisCache.getRosterWithVersion(teamId);
      expect(readerVer).toBe(1);

      // 2. Cold mutation commits and calls invalidateRoster BEFORE reader sets cache
      await redisCache.invalidateRoster(teamId);

      // Atomic BUMP_VERSION_LUA initialized missing key directly to "2" instead of "1"
      expect(mockRedis.getStore().get(`rosterver:${teamId}`)).toBe('2');

      // 3. Cold reader finishes slow DB read and attempts to populate cache with stale data for version 1
      const staleData = { members: [{ userId: 'stale-user', role: 'Staff' }] };
      const stored = await redisCache.setRoster(teamId, readerVer, staleData);

      // SET_WITH_VERSION_CHECK_LUA detects mismatch (current: "2" !== expected: "1") and aborts
      expect(stored).toBe(false);
      expect(mockRedis.getStore().has(`roster:${teamId}:1`)).toBe(false);

      // 4. Subsequent reader receives version 2 and observes a cache miss
      const { data: currentData, version: freshVer } = await redisCache.getRosterWithVersion(teamId);
      expect(currentData).toBeNull();
      expect(freshVer).toBe(2);

      // 5. Subsequent reader caches fresh data under version 2 successfully
      const freshData = { members: [{ userId: 'fresh-user', role: 'Manager' }] };
      const freshStored = await redisCache.setRoster(teamId, freshVer, freshData);
      expect(freshStored).toBe(true);
      expect(await redisCache.getRoster(teamId)).toEqual(freshData);
    });

    it('cold-start version race: cold mutation bumps missing key to 2 in InMemoryCacheService', async () => {
      const teamId = 'team-cold-race-inmem';

      // 1. Cold reader starts query; gets default version 1
      const { version: readerVer } = await inMemoryCache.getRosterWithVersion(teamId);
      expect(readerVer).toBe(1);

      // 2. Cold mutation calls invalidateRoster before reader writes
      await inMemoryCache.invalidateRoster(teamId);

      // Bumping uninitialized key sets next version to 2
      expect(await inMemoryCache.getVersion(teamId, 'roster')).toBe(2);

      // 3. Cold reader attempts to write stale data under version 1
      const stored = await inMemoryCache.setRoster(teamId, readerVer, { members: [] });
      expect(stored).toBe(false);
    });
  });

  describe('Calendar Window Caching Eligibility & Rules', () => {
    it('caches windows <= 14 days and rejects windows > 14 days', () => {
      // 7 days -> cacheable
      expect(
        isCalendarWindowCacheable('2026-11-20T00:00:00.000Z', '2026-11-27T00:00:00.000Z')
      ).toBe(true);

      // 14 days -> cacheable
      expect(
        isCalendarWindowCacheable('2026-11-01T00:00:00.000Z', '2026-11-15T00:00:00.000Z')
      ).toBe(true);

      // 15 days -> bypass cache
      expect(
        isCalendarWindowCacheable('2026-11-01T00:00:00.000Z', '2026-11-16T00:00:00.000Z')
      ).toBe(false);

      // 42 days (monthly overview) -> bypass cache
      expect(
        isCalendarWindowCacheable('2026-11-01T00:00:00.000Z', '2026-12-13T00:00:00.000Z')
      ).toBe(false);

      // Invalid dates -> bypass cache
      expect(isCalendarWindowCacheable('invalid', 'dates')).toBe(false);
      expect(
        isCalendarWindowCacheable('2026-11-20T00:00:00.000Z', '2026-11-19T00:00:00.000Z')
      ).toBe(false);
    });

    it('bypasses Redis cache when window exceeds 14 days', async () => {
      const teamId = 'team-wide-window';
      const wideParams = {
        from: '2026-11-01T00:00:00.000Z',
        to: '2026-12-15T00:00:00.000Z', // 44 days
      };

      const { data, cacheable } = await redisCache.getCalendarWithVersion(teamId, wideParams);
      expect(cacheable).toBe(false);
      expect(data).toBeNull();

      const stored = await redisCache.setCalendar(teamId, wideParams, 1, { shifts: [] });
      expect(stored).toBe(false);
    });
  });

  describe('Tenant Isolation', () => {
    it('guarantees tenant isolation: caching team A never exposes data to team B', async () => {
      const teamA = 'team-alpha';
      const teamB = 'team-beta';

      const rosterA = { members: [{ userId: 'uA', displayName: 'Alpha Member' }] };
      const rosterB = { members: [{ userId: 'uB', displayName: 'Beta Member' }] };

      const { version: verA } = await redisCache.getRosterWithVersion(teamA);
      const { version: verB } = await redisCache.getRosterWithVersion(teamB);

      await redisCache.setRoster(teamA, verA, rosterA);
      await redisCache.setRoster(teamB, verB, rosterB);

      expect(await redisCache.getRoster(teamA)).toEqual(rosterA);
      expect(await redisCache.getRoster(teamB)).toEqual(rosterB);

      // Invalidating team A leaves team B untouched
      await redisCache.invalidateRoster(teamA);

      expect(await redisCache.getRoster(teamA)).toBeNull();
      expect(await redisCache.getRoster(teamB)).toEqual(rosterB);
    });
  });

  describe('Lua Script Verification', () => {
    it('contains valid GET, SET, SETEX, and version comparison logic in SET_WITH_VERSION_CHECK_LUA', () => {
      expect(SET_WITH_VERSION_CHECK_LUA).toContain("redis.call('GET', verKey)");
      expect(SET_WITH_VERSION_CHECK_LUA).toContain("redis.call('SETEX', cacheKey, ttlSeconds, payload)");
      expect(SET_WITH_VERSION_CHECK_LUA).toContain('if tostring(currentVer) == expectedVer then');
    });

    it('contains valid GET, SETEX/EXPIRE TTL, and INCR logic in BUMP_VERSION_LUA', () => {
      expect(BUMP_VERSION_LUA).toContain("redis.call('GET', verKey)");
      expect(BUMP_VERSION_LUA).toContain("redis.call('SETEX', verKey, verTtlSeconds, \"2\")");
      expect(BUMP_VERSION_LUA).toContain("redis.call('INCR', verKey)");
      expect(BUMP_VERSION_LUA).toContain("redis.call('EXPIRE', verKey, verTtlSeconds)");
    });
  });
});
