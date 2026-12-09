import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveTeamShard } from '@rota/shared/router';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createActivityController } from '../modules/activity/activity.controller.js';
import { ActivityService } from '../modules/activity/activity.service.js';
import { InMemoryActivityCache } from '../modules/activity/activity.cache.js';
import { encodeCursor } from '../modules/activity/activity.schemas.js';
import { createActivityRouter } from '../routes/activity.js';
import { createShiftsRouter } from '../routes/shifts.js';
import { createShiftController } from '../modules/shifts/shift.controller.js';
import { ShiftService } from '../modules/shifts/shift.service.js';
import { createSwapsRouter } from '../routes/swaps.js';
import { createSwapsController } from '../modules/swaps/swaps.controller.js';
import { SwapsService } from '../modules/swaps/swaps.service.js';
import { TeamsService } from '../modules/teams/teams.service.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';

const JWT_SECRET = 'test-jwt-secret-minimum-32-chars-long-act-stage';

describe('Activity Feed Backend APIs (Stage ACT-1)', () => {
  let directoryMock: ReturnType<typeof createInMemoryDirectoryPrisma>;
  let shard0Mock: ReturnType<typeof createInMemoryShardPrisma>;
  let shard1Mock: ReturnType<typeof createInMemoryShardPrisma>;
  let activityCache: InMemoryActivityCache;

  function shardForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0Mock.prisma : shard1Mock.prisma;
  }

  function shardMockForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0Mock : shard1Mock;
  }

  function buildHarness(options?: { cache?: InMemoryActivityCache }) {
    const authMiddleware = createAuthMiddleware({
      jwtSecret: JWT_SECRET,
      prisma: directoryMock.prisma,
    });
    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: (teamId) => shardForTeam(teamId),
    });

    const activeCache = options?.cache ?? activityCache;
    const activityService = new ActivityService({ cache: activeCache });
    const activityController = createActivityController(activityService);
    const activityRouter = createActivityRouter({
      activityController,
      authMiddleware,
      teamMiddleware,
    });

    const shiftService = new ShiftService({ activityCache: activeCache });
    const shiftController = createShiftController(shiftService);
    const shiftsRouter = createShiftsRouter({
      shiftController,
      authMiddleware,
      teamMiddleware,
    });

    const swapsService = new SwapsService({ activityCache: activeCache });
    const swapsController = createSwapsController(swapsService);
    const swapsRouter = createSwapsRouter({
      swapsController,
      authMiddleware,
      teamMiddleware,
    });

    const app = createApp({
      activityRouter,
      shiftsRouter,
      swapsRouter,
      nodeEnv: 'test',
    });

    return {
      app,
      activityService,
      activityCache: activeCache,
    };
  }

  function createAuthToken(user: { id: string; email?: string; authEpoch?: number }) {
    return signAccessToken(
      {
        sub: user.id,
        sid: `fam-${user.id}`,
        epoch: user.authEpoch ?? 0,
      },
      JWT_SECRET
    );
  }

  beforeEach(() => {
    directoryMock = createInMemoryDirectoryPrisma();
    shard0Mock = createInMemoryShardPrisma();
    shard1Mock = createInMemoryShardPrisma();
    activityCache = new InMemoryActivityCache();
  });

  describe('Authentication & Tenant Isolation', () => {
    it('returns 401 UNAUTHORIZED when request lacks auth token', async () => {
      const { app } = buildHarness();
      const res = await request(app).get('/v1/teams/team-1/activity');

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('returns 404 TEAM_NOT_FOUND when user is not a member of the team', async () => {
      const { app } = buildHarness();
      const user = await directoryMock.prisma.user.create({
        data: {
          id: 'user-outsider',
          email: 'outsider@example.com',
          passwordHash: 'argon2id-hash',
          displayName: 'Outsider User',
        },
      });

      const token = createAuthToken(user);
      const res = await request(app)
        .get('/v1/teams/team-isolated/activity')
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('TEAM_NOT_FOUND');
    });

    it('allows access to all team roles: Owner, Manager, and Staff (FR-066)', async () => {
      const { app } = buildHarness();
      const teamId = 'team-roles-test';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({
        data: { id: teamId, name: 'Roles Test Team' },
      });

      const roles = ['OWNER', 'MANAGER', 'STAFF'] as const;

      for (const role of roles) {
        const user = await directoryMock.prisma.user.create({
          data: {
            id: `user-${role.toLowerCase()}`,
            email: `${role.toLowerCase()}@example.com`,
            passwordHash: 'hash',
            displayName: `${role} User`,
          },
        });

        await shardMock.prisma.membership.create({
          data: {
            teamId,
            userId: user.id,
            role,
            displayName: `${role} User`,
          },
        });

        const token = createAuthToken(user);
        const res = await request(app)
          .get(`/v1/teams/${teamId}/activity`)
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(200);
        expect(Array.isArray(res.body.items)).toBe(true);
      }
    });

    it('permits read-only feed access when team subscription is RESTRICTED (FR-101)', async () => {
      const { app } = buildHarness();
      const teamId = 'team-restricted-test';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({
        data: { id: teamId, name: 'Restricted Team' },
      });

      const user = await directoryMock.prisma.user.create({
        data: {
          id: 'user-staff',
          email: 'staff@example.com',
          passwordHash: 'hash',
          displayName: 'Staff Member',
        },
      });

      await shardMock.prisma.membership.create({
        data: {
          teamId,
          userId: user.id,
          role: 'STAFF',
          displayName: 'Staff Member',
        },
      });

      await shardMock.prisma.subscription.create({
        data: {
          teamId,
          status: 'RESTRICTED',
          billingAnchorDay: 1,
        },
      });

      const token = createAuthToken(user);
      const res = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.items).toBeDefined();
    });

    it('preserves strict tenant isolation: team A member never sees team B activity records', async () => {
      const { app } = buildHarness();
      const teamA = 'team-alpha';
      const teamB = 'team-beta';
      const shardA = shardMockForTeam(teamA);
      const shardB = shardMockForTeam(teamB);

      await shardA.prisma.team.create({ data: { id: teamA, name: 'Alpha' } });
      await shardB.prisma.team.create({ data: { id: teamB, name: 'Beta' } });

      const userA = await directoryMock.prisma.user.create({
        data: { id: 'u-a', email: 'a@example.com', passwordHash: 'h', displayName: 'User A' },
      });
      await shardA.prisma.membership.create({
        data: { teamId: teamA, userId: userA.id, role: 'STAFF', displayName: 'User A' },
      });

      // Insert record in Team A and record in Team B
      await shardA.prisma.activityRecord.create({
        data: {
          id: 'act-a1',
          teamId: teamA,
          type: 'SHIFT_CREATED',
          actorUserId: userA.id,
          actorName: 'User A',
          summary: { note: 'Team A Event' },
        },
      });
      await shardB.prisma.activityRecord.create({
        data: {
          id: 'act-b1',
          teamId: teamB,
          type: 'SHIFT_CREATED',
          actorUserId: 'other-user',
          actorName: 'Other',
          summary: { note: 'Team B Event' },
        },
      });

      const tokenA = createAuthToken(userA);
      const resA = await request(app)
        .get(`/v1/teams/${teamA}/activity`)
        .set('Authorization', `Bearer ${tokenA}`);

      expect(resA.status).toBe(200);
      expect(resA.body.items.length).toBe(1);
      expect(resA.body.items[0].id).toBe('act-a1');
      expect(resA.body.items[0].teamId).toBe(teamA);

      // User A attempting to read Team B receives 404 (anti-enumeration)
      const resB = await request(app)
        .get(`/v1/teams/${teamB}/activity`)
        .set('Authorization', `Bearer ${tokenA}`);

      expect(resB.status).toBe(404);
      expect(resB.body.error).toBe('TEAM_NOT_FOUND');
    });
  });

  describe('Cursor Pagination & Sorting', () => {
    it('returns empty array when no activity exists', async () => {
      const { app } = buildHarness();
      const teamId = 'team-empty-act';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Empty Team' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-1', email: 'u1@example.com', passwordHash: 'h', displayName: 'User 1' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: user.id, role: 'STAFF', displayName: 'User 1' },
      });

      const token = createAuthToken(user);
      const res = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
      expect(res.body.nextCursor).toBeNull();
      expect(res.body.hasMore).toBe(false);
    });

    it('pages records in createdAt DESC, id DESC order using base64url cursor (FR-055..FR-059)', async () => {
      const { app } = buildHarness();
      const teamId = 'team-paging-test';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Paging Team' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-pager', email: 'pager@example.com', passwordHash: 'h', displayName: 'Pager' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: user.id, role: 'STAFF', displayName: 'Pager' },
      });

      // Insert 25 activity records spaced 1 second apart
      const baseTime = new Date('2026-11-10T12:00:00.000Z').getTime();
      for (let i = 1; i <= 25; i++) {
        await shardMock.prisma.activityRecord.create({
          data: {
            id: `act-${String(i).padStart(3, '0')}`,
            teamId,
            type: 'SHIFT_CREATED',
            actorUserId: user.id,
            actorName: 'Pager',
            createdAt: new Date(baseTime + i * 1000),
            summary: { index: i },
          },
        });
      }

      const token = createAuthToken(user);

      // Page 1: Default limit 20 -> should return 20 items (newest 25 down to 6), hasMore = true
      const page1 = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${token}`);

      expect(page1.status).toBe(200);
      expect(page1.body.items.length).toBe(20);
      expect(page1.body.hasMore).toBe(true);
      expect(page1.body.nextCursor).toBeTruthy();
      expect(page1.body.items[0].id).toBe('act-025');
      expect(page1.body.items[19].id).toBe('act-006');

      // Page 2: Request with nextCursor -> returns remaining 5 items, hasMore = false, nextCursor = null
      const page2 = await request(app)
        .get(`/v1/teams/${teamId}/activity?cursor=${page1.body.nextCursor}`)
        .set('Authorization', `Bearer ${token}`);

      expect(page2.status).toBe(200);
      expect(page2.body.items.length).toBe(5);
      expect(page2.body.hasMore).toBe(false);
      expect(page2.body.nextCursor).toBeNull();
      expect(page2.body.items[0].id).toBe('act-005');
      expect(page2.body.items[4].id).toBe('act-001');

      // Verify no duplicates across pages
      const page1Ids = new Set(page1.body.items.map((it: any) => it.id));
      const page2Ids = new Set(page2.body.items.map((it: any) => it.id));
      for (const id of page2Ids) {
        expect(page1Ids.has(id)).toBe(false);
      }
      expect(page1Ids.size + page2Ids.size).toBe(25);
    });

    it('breaks ties using id DESC when records share the exact same createdAt timestamp (FR-056)', async () => {
      const { app } = buildHarness();
      const teamId = 'team-tie-break';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Tie Break' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-tie', email: 'tie@example.com', passwordHash: 'h', displayName: 'Tie' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: user.id, role: 'STAFF', displayName: 'Tie' },
      });

      const sharedTimestamp = new Date('2026-11-12T10:00:00.500Z');

      // 5 records with identical timestamp
      const ids = ['act-alpha', 'act-beta', 'act-gamma', 'act-delta', 'act-epsilon'];
      for (const id of ids) {
        await shardMock.prisma.activityRecord.create({
          data: {
            id,
            teamId,
            type: 'SHIFT_UPDATED',
            actorUserId: user.id,
            actorName: 'Tie',
            createdAt: sharedTimestamp,
            summary: { id },
          },
        });
      }

      const token = createAuthToken(user);

      // Fetch with limit=2
      const page1 = await request(app)
        .get(`/v1/teams/${teamId}/activity?limit=2`)
        .set('Authorization', `Bearer ${token}`);

      expect(page1.status).toBe(200);
      expect(page1.body.items.length).toBe(2);
      expect(page1.body.hasMore).toBe(true);

      // Lexicographical desc order: act-gamma, act-epsilon, act-delta, act-beta, act-alpha
      // Specifically 'act-gamma' > 'act-epsilon' > 'act-delta' > 'act-beta' > 'act-alpha'
      expect(page1.body.items[0].id).toBe('act-gamma');
      expect(page1.body.items[1].id).toBe('act-epsilon');

      // Page 2
      const page2 = await request(app)
        .get(`/v1/teams/${teamId}/activity?limit=2&cursor=${page1.body.nextCursor}`)
        .set('Authorization', `Bearer ${token}`);

      expect(page2.status).toBe(200);
      expect(page2.body.items.length).toBe(2);
      expect(page2.body.items[0].id).toBe('act-delta');
      expect(page2.body.items[1].id).toBe('act-beta');

      // Page 3
      const page3 = await request(app)
        .get(`/v1/teams/${teamId}/activity?limit=2&cursor=${page2.body.nextCursor}`)
        .set('Authorization', `Bearer ${token}`);

      expect(page3.status).toBe(200);
      expect(page3.body.items.length).toBe(1);
      expect(page3.body.items[0].id).toBe('act-alpha');
      expect(page3.body.hasMore).toBe(false);
      expect(page3.body.nextCursor).toBeNull();
    });

    it('enforces limit boundary constraints (min 1, max 50)', async () => {
      const { app } = buildHarness();
      const teamId = 'team-limit-bounds';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Limits' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-l', email: 'l@example.com', passwordHash: 'h', displayName: 'Limit User' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: user.id, role: 'STAFF', displayName: 'Limit User' },
      });

      const token = createAuthToken(user);

      // limit = 0 -> 400 VALIDATION_ERROR
      const res0 = await request(app)
        .get(`/v1/teams/${teamId}/activity?limit=0`)
        .set('Authorization', `Bearer ${token}`);
      expect(res0.status).toBe(400);
      expect(res0.body.error).toBe('VALIDATION_ERROR');

      // limit = 51 -> 400 VALIDATION_ERROR
      const res51 = await request(app)
        .get(`/v1/teams/${teamId}/activity?limit=51`)
        .set('Authorization', `Bearer ${token}`);
      expect(res51.status).toBe(400);
      expect(res51.body.error).toBe('VALIDATION_ERROR');

      // limit = not-a-number -> 400 VALIDATION_ERROR
      const resNan = await request(app)
        .get(`/v1/teams/${teamId}/activity?limit=invalid`)
        .set('Authorization', `Bearer ${token}`);
      expect(resNan.status).toBe(400);
      expect(resNan.body.error).toBe('VALIDATION_ERROR');
    });
  });

  describe('Cursor Validation & Error Cases (FR-057)', () => {
    it('returns 400 INVALID_CURSOR when cursor is not valid base64url or malformed', async () => {
      const { app } = buildHarness();
      const teamId = 'team-bad-cursor';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Bad Cursor Team' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-bc', email: 'bc@example.com', passwordHash: 'h', displayName: 'Bad Cursor' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: user.id, role: 'STAFF', displayName: 'Bad Cursor' },
      });

      const token = createAuthToken(user);

      const invalidCursors = [
        'not-json-content',
        Buffer.from('not json', 'utf-8').toString('base64url'),
        Buffer.from(JSON.stringify({ v: 2, t: new Date().toISOString(), id: 'act-1' }), 'utf-8').toString('base64url'), // unsupported version
        Buffer.from(JSON.stringify({ v: 1, t: 'invalid-date', id: 'act-1' }), 'utf-8').toString('base64url'), // bad timestamp
        Buffer.from(JSON.stringify({ v: 1, t: new Date().toISOString(), id: '' }), 'utf-8').toString('base64url'), // empty id
        Buffer.from(JSON.stringify({ v: 1 }), 'utf-8').toString('base64url'), // missing fields
      ];

      for (const badCursor of invalidCursors) {
        const res = await request(app)
          .get(`/v1/teams/${teamId}/activity?cursor=${badCursor}`)
          .set('Authorization', `Bearer ${token}`);

        expect(res.status).toBe(400);
        expect(res.body.error).toBe('INVALID_CURSOR');
      }
    });

    it('ignores foreign team IDs encoded in cursor; strictly bounds query to path teamId (PRD failure states)', async () => {
      const { app } = buildHarness();
      const teamTarget = 'team-target';
      const shardMock = shardMockForTeam(teamTarget);

      await shardMock.prisma.team.create({ data: { id: teamTarget, name: 'Target' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-t', email: 't@example.com', passwordHash: 'h', displayName: 'Target User' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId: teamTarget, userId: user.id, role: 'STAFF', displayName: 'Target User' },
      });

      // Insert record in target team
      await shardMock.prisma.activityRecord.create({
        data: {
          id: 'act-target-1',
          teamId: teamTarget,
          type: 'SHIFT_CREATED',
          actorUserId: user.id,
          actorName: 'Target User',
          createdAt: new Date('2026-11-10T10:00:00.000Z'),
          summary: {},
        },
      });

      const token = createAuthToken(user);

      // Create cursor that references another team or includes extra foreign team claims
      const cursorWithForeignTeam = encodeCursor({
        v: 1,
        t: '2026-11-10T12:00:00.000Z',
        id: 'foreign-id',
      });

      const res = await request(app)
        .get(`/v1/teams/${teamTarget}/activity?cursor=${cursorWithForeignTeam}`)
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBe(1);
      expect(res.body.items[0].teamId).toBe(teamTarget);
    });
  });

  describe('First-Page Redis Caching & Invalidation (FR-068, NFR-020)', () => {
    it('caches the first page and serves it on subsequent requests', async () => {
      const { app, activityCache } = buildHarness();
      const teamId = 'team-cache-test';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Cache Team' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-c', email: 'c@example.com', passwordHash: 'h', displayName: 'Cache User' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: user.id, role: 'STAFF', displayName: 'Cache User' },
      });

      await shardMock.prisma.activityRecord.create({
        data: {
          id: 'act-c1',
          teamId,
          type: 'SHIFT_CREATED',
          actorUserId: user.id,
          actorName: 'Cache User',
          summary: { label: 'Original' },
        },
      });

      const token = createAuthToken(user);

      // Request 1: DB fetch + cache set
      const res1 = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${token}`);

      expect(res1.status).toBe(200);
      expect(res1.body.items.length).toBe(1);
      expect(activityCache.size()).toBe(1);

      // Direct inspection of cached entry
      const cached = await activityCache.getFirstPage(teamId, 20);
      expect(cached).not.toBeNull();
      expect(cached?.items[0].id).toBe('act-c1');

      // Request 2: Served directly from cache
      const res2 = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${token}`);

      expect(res2.status).toBe(200);
      expect(res2.body.items[0].id).toBe('act-c1');
    });

    it('ensures cache read failures do not prevent valid database reads', async () => {
      const brokenCache = new InMemoryActivityCache();
      brokenCache.getFirstPage = async () => {
        throw new Error('Redis connection timeout');
      };
      brokenCache.setFirstPage = async () => {
        throw new Error('Redis connection timeout');
      };

      const { app } = buildHarness({ cache: brokenCache });

      const teamId = 'team-broken-cache';
      const shardMock = shardMockForTeam(teamId);
      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Broken Cache Team' } });
      const user = await directoryMock.prisma.user.create({
        data: { id: 'u-bc', email: 'bc@example.com', passwordHash: 'h', displayName: 'User' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: user.id, role: 'STAFF', displayName: 'User' },
      });

      await shardMock.prisma.activityRecord.create({
        data: {
          id: 'act-bc1',
          teamId,
          type: 'SHIFT_CREATED',
          actorUserId: user.id,
          actorName: 'User',
          summary: {},
        },
      });

      const token = createAuthToken(user);
      const res = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${token}`);

      expect(res.status).toBe(200);
      expect(res.body.items.length).toBe(1);
      expect(res.body.items[0].id).toBe('act-bc1');
    });

    it('invalidates first-page cache when a shift is created, updated, or deleted', async () => {
      const { app, activityCache } = buildHarness();
      const teamId = 'team-shift-invalidation';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Shift Invalidation' } });
      const manager = await directoryMock.prisma.user.create({
        data: { id: 'u-mgr', email: 'mgr@example.com', passwordHash: 'h', displayName: 'Manager' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: manager.id, role: 'MANAGER', displayName: 'Manager' },
      });

      const staff = await directoryMock.prisma.user.create({
        data: { id: 'u-stf', email: 'stf@example.com', passwordHash: 'h', displayName: 'Staff' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: staff.id, role: 'STAFF', displayName: 'Staff' },
      });

      await shardMock.prisma.subscription.create({
        data: {
          teamId,
          status: 'ACTIVE',
          billingAnchorDay: 1,
        },
      });

      const mgrToken = createAuthToken(manager);

      // 1. Initial activity read populates cache
      await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${mgrToken}`);
      expect(activityCache.size()).toBe(1);

      // 2. Create shift -> invalidates cache
      const createRes = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({
          assigneeUserId: staff.id,
          startsAt: '2027-11-26T09:00:00.000Z',
          endsAt: '2027-11-26T17:00:00.000Z',
          title: 'Morning Shift',
        });
      expect(createRes.status).toBe(201);
      expect(activityCache.size()).toBe(0);

      // Re-populate cache
      await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${mgrToken}`);
      expect(activityCache.size()).toBe(1);

      // 3. Update shift -> invalidates cache
      const updateRes = await request(app)
        .patch(`/v1/teams/${teamId}/shifts/${createRes.body.id}`)
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({
          version: createRes.body.version,
          title: 'Updated Shift Title',
        });
      expect(updateRes.status).toBe(200);
      expect(activityCache.size()).toBe(0);

      // Re-populate cache
      await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${mgrToken}`);
      expect(activityCache.size()).toBe(1);

      // 4. Delete shift -> invalidates cache
      const deleteRes = await request(app)
        .delete(`/v1/teams/${teamId}/shifts/${createRes.body.id}`)
        .set('Authorization', `Bearer ${mgrToken}`);
      expect(deleteRes.status).toBe(204);
      expect(activityCache.size()).toBe(0);
    });

    it('invalidates first-page cache when a swap request is submitted or approved', async () => {
      const { app, activityCache } = buildHarness();
      const teamId = 'team-swap-invalidation';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Swap Invalidation' } });
      const owner = await directoryMock.prisma.user.create({
        data: { id: 'u-own', email: 'own@example.com', passwordHash: 'h', displayName: 'Owner' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: owner.id, role: 'OWNER', displayName: 'Owner' },
      });

      const staff1 = await directoryMock.prisma.user.create({
        data: { id: 'u-s1', email: 's1@example.com', passwordHash: 'h', displayName: 'Staff 1' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: staff1.id, role: 'STAFF', displayName: 'Staff 1' },
      });

      const staff2 = await directoryMock.prisma.user.create({
        data: { id: 'u-s2', email: 's2@example.com', passwordHash: 'h', displayName: 'Staff 2' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: staff2.id, role: 'STAFF', displayName: 'Staff 2' },
      });

      await shardMock.prisma.subscription.create({
        data: {
          teamId,
          status: 'ACTIVE',
          billingAnchorDay: 1,
        },
      });

      const shift = await shardMock.prisma.shift.create({
        data: {
          id: 'shift-to-swap',
          teamId,
          assigneeUserId: staff1.id,
          startsAt: new Date(Date.now() + 86400000),
          endsAt: new Date(Date.now() + 86400000 + 28800000),
          title: 'Shift to Swap',
          version: 1,
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });

      const staff1Token = createAuthToken(staff1);
      const ownerToken = createAuthToken(owner);

      // Re-populate cache
      await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${staff1Token}`);
      expect(activityCache.size()).toBe(1);

      // 1. Submit swap request -> invalidates cache
      const swapRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${staff1Token}`)
        .set('Idempotency-Key', 'idem-act-swap-1')
        .send({
          shiftId: shift.id,
          targetUserId: staff2.id,
          note: 'Can you cover this?',
        });

      expect(swapRes.status).toBe(201);
      expect(activityCache.size()).toBe(0);

      // Re-populate cache
      await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${staff1Token}`);
      expect(activityCache.size()).toBe(1);

      // Colleague accepts
      const staff2Token = createAuthToken(staff2);
      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapRes.body.swap.id}/respond`)
        .set('Authorization', `Bearer ${staff2Token}`)
        .send({ decision: 'ACCEPT' });

      // Owner approves -> invalidates cache
      await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(activityCache.size()).toBe(1);

      const decisionRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapRes.body.swap.id}/decision`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({ decision: 'APPROVE', reason: 'Coverage confirmed' });

      expect(decisionRes.status).toBe(200);
      expect(activityCache.size()).toBe(0);
    });

    it('invalidates first-page cache when a member removal cancels active swaps', async () => {
      const { app, activityCache } = buildHarness();
      const teamId = 'team-member-remove-act';
      const shardMock = shardMockForTeam(teamId);

      await shardMock.prisma.team.create({ data: { id: teamId, name: 'Remove Invalidation', ownerUserId: 'u-own' } });
      const owner = await directoryMock.prisma.user.create({
        data: { id: 'u-own', email: 'own-rem@example.com', passwordHash: 'h', displayName: 'Owner' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: owner.id, role: 'OWNER', displayName: 'Owner' },
      });

      const staff1 = await directoryMock.prisma.user.create({
        data: { id: 'u-rem-s1', email: 's1-rem@example.com', passwordHash: 'h', displayName: 'Staff 1' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: staff1.id, role: 'STAFF', displayName: 'Staff 1' },
      });

      const staff2 = await directoryMock.prisma.user.create({
        data: { id: 'u-rem-s2', email: 's2-rem@example.com', passwordHash: 'h', displayName: 'Staff 2' },
      });
      await shardMock.prisma.membership.create({
        data: { teamId, userId: staff2.id, role: 'STAFF', displayName: 'Staff 2' },
      });

      await shardMock.prisma.subscription.create({
        data: { teamId, status: 'ACTIVE', billingAnchorDay: 1 },
      });

      // Past shift so removeMember does not block on upcoming shifts
      const pastShift = await shardMock.prisma.shift.create({
        data: {
          id: 'shift-past-rem',
          teamId,
          assigneeUserId: staff1.id,
          startsAt: new Date(Date.now() - 3600 * 1000),
          endsAt: new Date(Date.now() - 1800 * 1000),
          title: 'Past Shift',
          version: 1,
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });

      // Active swap request involving staff1
      await shardMock.prisma.swapRequest.create({
        data: {
          id: 'swap-to-cancel-on-remove',
          teamId,
          shiftId: pastShift.id,
          requesterUserId: staff1.id,
          targetUserId: staff2.id,
          status: 'PENDING_COLLEAGUE',
          version: 1,
        },
      });

      const ownerToken = createAuthToken(owner);

      // 1. Initial activity read populates cache
      const initialFeed = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(initialFeed.status).toBe(200);
      expect(activityCache.size()).toBe(1);

      // 2. Remove member staff1 using TeamsService wired with activityCache
      const teamsService = new TeamsService({
        directoryPrisma: directoryMock.prisma,
        getShardClientForTeam: (tId) => shardForTeam(tId),
        getAllShardClients: () => [shard0Mock.prisma, shard1Mock.prisma],
        activityCache,
      });

      await teamsService.removeMember(
        shardMock.prisma,
        teamId,
        owner.id,
        'Owner',
        staff1.id
      );

      // Invalidation occurred: cache size reset to 0
      expect(activityCache.size()).toBe(0);

      // 3. Second read fetches fresh data from DB and includes SWAP_CANCELLED record
      const freshFeed = await request(app)
        .get(`/v1/teams/${teamId}/activity`)
        .set('Authorization', `Bearer ${ownerToken}`);
      expect(freshFeed.status).toBe(200);
      expect(activityCache.size()).toBe(1);

      const items = freshFeed.body.items;
      const cancelledItem = items.find((it: any) => it.type === 'SWAP_CANCELLED');
      expect(cancelledItem).toBeDefined();
      expect(cancelledItem.swapId).toBe('swap-to-cancel-on-remove');
    });
  });
});

