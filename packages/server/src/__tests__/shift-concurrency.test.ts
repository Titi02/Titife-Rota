import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { createShiftsRouter } from '../routes/shifts.js';
import { createShiftController } from '../modules/shifts/shift.controller.js';
import { ShiftService } from '../modules/shifts/shift.service.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { getShard0Client } from '../db/client.js';
import { resolveAndLoadEnv } from '../config/env.js';

const isLiveDbEnabled =
  process.env.RUN_LIVE_DB_TESTS === 'true' ||
  process.env.ENABLE_LIVE_DB_TESTS === 'true' ||
  process.env.RUN_INTEGRATION_TESTS === 'true';

if (isLiveDbEnabled) {
  resolveAndLoadEnv();
}

describe.skipIf(!isLiveDbEnabled)('Live PostgreSQL Shift Overlap Concurrency (T-SHIFT-02, AC-SHIFT-1)', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  let shardClient: ReturnType<typeof getShard0Client> = null;

  // Test Entities
  const testTeamId = '00000000-0000-4000-8000-000000000001';
  const managerUserId = '00000000-0000-4000-8000-000000000002';
  const staffUserId = '00000000-0000-4000-8000-000000000003';

  let managerToken: string;
  let app: any;

  beforeAll(async () => {
    if (!isLiveDbEnabled) {
      return;
    }

    shardClient = getShard0Client();
    if (!shardClient) {
      throw new Error('Shard 0 client is unavailable for live PostgreSQL concurrency testing');
    }

    // Clean up any leftovers from prior runs
    await shardClient.activityRecord.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.swapRequest.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.shift.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.subscription.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.membership.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.team.deleteMany({ where: { id: testTeamId } });

    // Seed Team
    await shardClient.team.create({
      data: {
        id: testTeamId,
        name: 'Concurrency Test Kitchen',
        ownerUserId: managerUserId,
      },
    });

    // Seed Memberships
    await shardClient.membership.create({
      data: {
        id: 'mem-mgr-concurrency',
        teamId: testTeamId,
        userId: managerUserId,
        role: 'MANAGER',
        displayName: 'Chef Manager',
      },
    });

    await shardClient.membership.create({
      data: {
        id: 'mem-staff-concurrency',
        teamId: testTeamId,
        userId: staffUserId,
        role: 'STAFF',
        displayName: 'Line Cook',
      },
    });

    // Seed Active Subscription
    await shardClient.subscription.create({
      data: {
        id: 'sub-concurrency',
        teamId: testTeamId,
        status: 'ACTIVE',
        billingAnchorDay: 1,
      },
    });

    managerToken = signAccessToken(
      { sub: managerUserId, sid: 'fam-concurrency', epoch: 0 },
      jwtSecret,
      3600
    );

    // Setup app using live Shard 0 client
    const authMiddleware = createAuthMiddleware({
      jwtSecret,
      prisma: {
        user: {
          findUnique: async ({ where }: any) => {
            if (where.id === managerUserId) {
              return {
                id: managerUserId,
                email: 'manager@concurrency.test',
                displayName: 'Chef Manager',
                authEpoch: 0,
              };
            }
            return null;
          },
        },
      } as any,
    });

    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: () => shardClient,
    });

    const shiftService = new ShiftService();
    const shiftController = createShiftController(shiftService);

    const shiftsRouter = createShiftsRouter({
      shiftController,
      authMiddleware,
      teamMiddleware,
    });

    app = createApp({ shiftsRouter });
  }, 30000);

  afterAll(async () => {
    if (!isLiveDbEnabled || !shardClient) {
      return;
    }

    // Clean up test data
    await shardClient.activityRecord.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.swapRequest.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.shift.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.subscription.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.membership.deleteMany({ where: { teamId: testTeamId } });
    await shardClient.team.deleteMany({ where: { id: testTeamId } });
    await shardClient.$disconnect();
  }, 30000);

  it('enforces exclusion constraint under 10 parallel create requests (T-SHIFT-02)', async () => {
    const targetStart = new Date(Date.now() + 86400000).toISOString(); // Tomorrow +0h
    const targetEnd = new Date(Date.now() + 86400000 + 28800000).toISOString(); // Tomorrow +8h

    // Dispatch 10 parallel HTTP requests simultaneously
    const requests = Array.from({ length: 10 }, (_, i) =>
      request(app)
        .post(`/v1/teams/${testTeamId}/shifts`)
        .set('Authorization', `Bearer ${managerToken}`)
        .send({
          assigneeUserId: staffUserId,
          startsAt: targetStart,
          endsAt: targetEnd,
          title: `Concurrent Shift Attempt #${i + 1}`,
        })
    );

    const responses = await Promise.all(requests);

    const successes = responses.filter((r) => r.status === 201);
    const conflicts = responses.filter((r) => r.status === 409);

    // Assert: Exactly ONE succeeds; exactly NINE fail with 409 SHIFT_OVERLAP
    expect(successes.length).toBe(1);
    expect(conflicts.length).toBe(9);

    for (const conflict of conflicts) {
      expect(conflict.body.error).toBe('SHIFT_OVERLAP');
    }

    // Database state assertions: Exactly 1 active shift exists in PostgreSQL
    const savedShifts = await shardClient!.shift.findMany({
      where: {
        teamId: testTeamId,
        assigneeUserId: staffUserId,
        deletedAt: null,
      },
    });

    expect(savedShifts.length).toBe(1);
    expect(savedShifts[0].id).toBe(successes[0].body.id);

    // Activity logging assertion: Exactly 1 ActivityRecord exists
    const activities = await shardClient!.activityRecord.findMany({
      where: {
        teamId: testTeamId,
        shiftId: savedShifts[0].id,
      },
    });

    expect(activities.length).toBe(1);
    expect(activities[0].type).toBe('SHIFT_CREATED');
  });

  it('permits adjacent contiguous shifts with half-open [) interval semantics', async () => {
    // Staff already has a shift from [tomorrow 09:00, tomorrow 17:00) from previous test
    // Now create adjacent back-to-back shift from [tomorrow 17:00, tomorrow 21:00)
    const shift1 = (
      await shardClient!.shift.findMany({
        where: { teamId: testTeamId, assigneeUserId: staffUserId, deletedAt: null },
      })
    )[0];

    const adjacentStart = shift1.endsAt.toISOString(); // Exactly shift 1's end
    const adjacentEnd = new Date(shift1.endsAt.getTime() + 14400000).toISOString(); // +4h later

    const res = await request(app)
      .post(`/v1/teams/${testTeamId}/shifts`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        assigneeUserId: staffUserId,
        startsAt: adjacentStart,
        endsAt: adjacentEnd,
        title: 'Contiguous Evening Shift',
      });

    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();

    // Verify both shifts now coexist in the database without exclusion violation
    const count = await shardClient!.shift.count({
      where: { teamId: testTeamId, assigneeUserId: staffUserId, deletedAt: null },
    });
    expect(count).toBe(2);
  });
});
