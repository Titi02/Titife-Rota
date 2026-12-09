import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { createAuthRouter } from '../routes/auth.js';
import { createShiftsRouter } from '../routes/shifts.js';
import { createShiftController } from '../modules/shifts/shift.controller.js';
import { ShiftService } from '../modules/shifts/shift.service.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

describe('Shift Management API (Phase 1)', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';

  // In-memory Prisma stores
  const dirPrisma = createInMemoryDirectoryPrisma();
  const shardPrisma = createInMemoryShardPrisma();

  // Test Entities
  const teamId = 'team-alpha-001';
  const otherTeamId = 'team-beta-002';

  const ownerUser = {
    id: 'user-owner-1',
    email: 'owner@example.com',
    displayName: 'Alice Owner',
    authEpoch: 0,
  };

  const managerUser = {
    id: 'user-manager-1',
    email: 'manager@example.com',
    displayName: 'Bob Manager',
    authEpoch: 0,
  };

  const staffUser = {
    id: 'user-staff-1',
    email: 'staff@example.com',
    displayName: 'Charlie Staff',
    authEpoch: 0,
  };

  const outsiderUser = {
    id: 'user-outsider-1',
    email: 'outsider@example.com',
    displayName: 'Dave Outsider',
    authEpoch: 0,
  };

  function createTestTokens() {
    return {
      ownerToken: signAccessToken({ sub: ownerUser.id, sid: 'fam-1', epoch: 0 }, jwtSecret, 3600),
      managerToken: signAccessToken({ sub: managerUser.id, sid: 'fam-2', epoch: 0 }, jwtSecret, 3600),
      staffToken: signAccessToken({ sub: staffUser.id, sid: 'fam-3', epoch: 0 }, jwtSecret, 3600),
      outsiderToken: signAccessToken({ sub: outsiderUser.id, sid: 'fam-4', epoch: 0 }, jwtSecret, 3600),
    };
  }

  function setupApp() {
    const authMiddleware = createAuthMiddleware({
      jwtSecret,
      prisma: dirPrisma.prisma,
    });

    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: () => shardPrisma.prisma,
    });

    const shiftService = new ShiftService();
    const shiftController = createShiftController(shiftService);

    const shiftsRouter = createShiftsRouter({
      shiftController,
      authMiddleware,
      teamMiddleware,
    });

    return createApp({ shiftsRouter });
  }

  let tokens: ReturnType<typeof createTestTokens>;
  let app: ReturnType<typeof setupApp>;

  beforeEach(async () => {
    dirPrisma.reset();
    shardPrisma.reset();

    // Seed Directory Users
    await dirPrisma.prisma.user.create({ data: ownerUser });
    await dirPrisma.prisma.user.create({ data: managerUser });
    await dirPrisma.prisma.user.create({ data: staffUser });
    await dirPrisma.prisma.user.create({ data: outsiderUser });

    // Seed Shard Memberships
    await shardPrisma.prisma.membership.create({
      data: {
        teamId,
        userId: ownerUser.id,
        role: 'OWNER',
        displayName: ownerUser.displayName,
      },
    });

    await shardPrisma.prisma.membership.create({
      data: {
        teamId,
        userId: managerUser.id,
        role: 'MANAGER',
        displayName: managerUser.displayName,
      },
    });

    await shardPrisma.prisma.membership.create({
      data: {
        teamId,
        userId: staffUser.id,
        role: 'STAFF',
        displayName: staffUser.displayName,
      },
    });

    // Seed Active Subscription
    await shardPrisma.prisma.subscription.create({
      data: {
        teamId,
        status: 'ACTIVE',
        billingAnchorDay: 1,
      },
    });

    tokens = createTestTokens();
    app = setupApp();
  });

  // --- 1. Authentication & Team Membership Isolation ---
  describe('Authentication & Tenant Isolation', () => {
    it('rejects requests without an authorization token (401 UNAUTHORIZED)', async () => {
      const res = await request(app).get(`/v1/teams/${teamId}/shifts`);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('rejects requests with an invalid Bearer token (401 TOKEN_INVALID)', async () => {
      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', 'Bearer invalid-token');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('TOKEN_INVALID');
    });

    it('returns 404 for a user who is not a member of the team (PRD Section 10.1 Line 1642)', async () => {
      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.outsiderToken}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('TEAM_NOT_FOUND');
    });

    it('prevents cross-team data access (non-member on another team receives 404)', async () => {
      const res = await request(app)
        .get(`/v1/teams/${otherTeamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('TEAM_NOT_FOUND');
    });
  });

  // --- 2. Role-Based Access Control (RBAC) ---
  describe('Role-Based Authorization', () => {
    it('allows Staff to view calendar shifts (200 OK)', async () => {
      const now = new Date();
      const from = now.toISOString();
      const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(200);
      expect(Array.isArray(res.body.shifts)).toBe(true);
      expect(typeof res.body.serverTime).toBe('string');
    });

    it('forbids Staff from creating shifts (403 FORBIDDEN)', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.staffToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 7200000).toISOString(),
        });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('FORBIDDEN');
    });

    it('forbids Staff from editing shifts (403 FORBIDDEN)', async () => {
      const res = await request(app)
        .patch(`/v1/teams/${teamId}/shifts/shift-123`)
        .set('Authorization', `Bearer ${tokens.staffToken}`)
        .send({ version: 1, title: 'Updated' });

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('FORBIDDEN');
    });

    it('forbids Staff from deleting shifts (403 FORBIDDEN per PRD Line 1731)', async () => {
      const res = await request(app)
        .delete(`/v1/teams/${teamId}/shifts/shift-123`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('FORBIDDEN');
    });

    it('allows Manager to create shifts (201 Created)', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 7200000).toISOString(),
          title: 'Opening Shift',
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
      expect(res.body.assigneeName).toBe(staffUser.displayName);
      expect(res.body.version).toBe(1);
    });

    it('allows Owner to create shifts (201 Created)', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({
          assigneeUserId: managerUser.id,
          startsAt: new Date(now + 10000000).toISOString(),
          endsAt: new Date(now + 13600000).toISOString(),
          title: 'Supervisor Shift',
        });

      expect(res.status).toBe(201);
      expect(res.body.id).toBeDefined();
    });
  });

  // --- 3. Shift Field Validation & Boundaries ---
  describe('Input Validation & Constraints', () => {
    it('rejects calendar query window exceeding 42 days (400 WINDOW_TOO_LARGE per PRD FR-049)', async () => {
      const now = new Date();
      const from = now.toISOString();
      const to = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString(); // 45 days

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('WINDOW_TOO_LARGE');
    });

    it('rejects shift creation starting in the past (422 SHIFT_IN_PAST per PRD FR-043)', async () => {
      const pastTime = new Date(Date.now() - 3600000); // 1 hour ago
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: pastTime.toISOString(),
          endsAt: new Date(pastTime.getTime() + 7200000).toISOString(),
        });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('SHIFT_IN_PAST');
    });

    it('rejects shift with duration longer than 24 hours (400 VALIDATION_ERROR per PRD FR-043)', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 3600000 + 25 * 3600000).toISOString(), // 25 hours
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects shift where endsAt <= startsAt (400 VALIDATION_ERROR)', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 7200000).toISOString(),
          endsAt: new Date(now + 3600000).toISOString(),
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects shift when assignee is not an active team member (422 ASSIGNEE_NOT_MEMBER)', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: outsiderUser.id, // Not a member of teamId
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 7200000).toISOString(),
        });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('ASSIGNEE_NOT_MEMBER');
    });
  });

  // --- 4. Overlap Handling ---
  describe('Overlap Detection (PRD FR-044)', () => {
    it('rejects overlapping shift for same assignee in same team (409 SHIFT_OVERLAP)', async () => {
      const now = Date.now();
      const startsAt = new Date(now + 3600000).toISOString(); // +1h
      const endsAt = new Date(now + 10800000).toISOString();  // +3h

      // First shift succeeds
      const firstRes = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt,
          endsAt,
          title: 'Shift 1',
        });

      expect(firstRes.status).toBe(201);
      const shift1Id = firstRes.body.id;

      // Second overlapping shift for same assignee (+2h to +4h)
      const overlapRes = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 7200000).toISOString(), // +2h (overlaps)
          endsAt: new Date(now + 14400000).toISOString(), // +4h
          title: 'Shift 2 (Overlapping)',
        });

      expect(overlapRes.status).toBe(409);
      expect(overlapRes.body.error).toBe('SHIFT_OVERLAP');
      expect(overlapRes.body.conflictingShiftId).toBe(shift1Id);
    });

    it('allows overlapping times for different assignees in same team', async () => {
      const now = Date.now();
      const startsAt = new Date(now + 3600000).toISOString();
      const endsAt = new Date(now + 10800000).toISOString();

      const res1 = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt,
          endsAt,
          title: 'Staff Shift',
        });
      expect(res1.status).toBe(201);

      const res2 = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: managerUser.id,
          startsAt,
          endsAt,
          title: 'Manager Shift (Same Time)',
        });
      expect(res2.status).toBe(201);
    });

    it('translates PostgreSQL 23P01 exclusion constraint violations to 409 SHIFT_OVERLAP', async () => {
      // Mock shardPrisma shift.create to throw a PostgreSQL 23P01 error (as raised by no_overlapping_active_shifts)
      const originalCreate = shardPrisma.prisma.shift.create;
      shardPrisma.prisma.shift.create = async () => {
        const dbError: any = new Error('conflicting key value violates exclusion constraint "no_overlapping_active_shifts"');
        dbError.code = '23P01';
        throw dbError;
      };

      try {
        const now = Date.now();
        const res = await request(app)
          .post(`/v1/teams/${teamId}/shifts`)
          .set('Authorization', `Bearer ${tokens.managerToken}`)
          .send({
            assigneeUserId: staffUser.id,
            startsAt: new Date(now + 3600000).toISOString(),
            endsAt: new Date(now + 7200000).toISOString(),
          });

        expect(res.status).toBe(409);
        expect(res.body.error).toBe('SHIFT_OVERLAP');
        expect(res.body.message).toContain('database constraint');
      } finally {
        shardPrisma.prisma.shift.create = originalCreate;
      }
    });
  });

  // --- 5. Atomic Activity Logging ---
  describe('Transactional Activity Logging (PRD FR-048, AC-SHIFT-3)', () => {
    it('writes exactly one ActivityRecord in the same transaction when shift is created', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 7200000).toISOString(),
          title: 'Logged Shift',
        });

      expect(res.status).toBe(201);
      const shiftId = res.body.id;

      const activities = await shardPrisma.prisma.activityRecord.findMany({
        where: { teamId, shiftId },
      });

      expect(activities.length).toBe(1);
      expect(activities[0].type).toBe('SHIFT_CREATED');
      expect(activities[0].actorUserId).toBe(managerUser.id);
    });

    it('rolls back and writes no ActivityRecord if shift creation fails (T-SHIFT-04)', async () => {
      const initialActivities = (await shardPrisma.prisma.activityRecord.findMany({ where: { teamId } })).length;

      // Intentionally invalid: endsAt <= startsAt
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 7200000).toISOString(),
          endsAt: new Date(now + 3600000).toISOString(),
        });

      expect(res.status).toBe(400);

      const finalActivities = (await shardPrisma.prisma.activityRecord.findMany({ where: { teamId } })).length;
      expect(finalActivities).toBe(initialActivities);
    });
  });

  // --- 6. Edit & Optimistic Locking ---
  describe('Shift Modification & Optimistic Locking (PRD FR-045)', () => {
    let createdShiftId: string;

    beforeEach(async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 7200000).toISOString(),
          title: 'Original Title',
        });
      createdShiftId = res.body.id;
    });

    it('successfully edits shift and increments version (version + 1)', async () => {
      const res = await request(app)
        .patch(`/v1/teams/${teamId}/shifts/${createdShiftId}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          version: 1,
          title: 'Updated Shift Title',
        });

      expect(res.status).toBe(200);
      expect(res.body.title).toBe('Updated Shift Title');
      expect(res.body.version).toBe(2);

      // Verify update activity record was written
      const activities = await shardPrisma.prisma.activityRecord.findMany({
        where: { teamId, shiftId: createdShiftId },
      });
      const updateRecord = activities.find((a) => a.type === 'SHIFT_UPDATED');
      expect(updateRecord).toBeDefined();
    });

    it('returns 409 STALE_VERSION when editing with outdated version (PRD FR-045, T-SHIFT-03)', async () => {
      // First update brings version to 2
      await request(app)
        .patch(`/v1/teams/${teamId}/shifts/${createdShiftId}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({ version: 1, title: 'First Update' });

      // Second update still passes stale version 1
      const staleRes = await request(app)
        .patch(`/v1/teams/${teamId}/shifts/${createdShiftId}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({ version: 1, title: 'Conflicting Concurrent Update' });

      expect(staleRes.status).toBe(409);
      expect(staleRes.body.error).toBe('STALE_VERSION');
    });

    it('cancels pending swap requests when shift is modified by manager (PRD Line 450)', async () => {
      // Create a pending swap request for this shift
      const swap = await shardPrisma.prisma.swapRequest.create({
        data: {
          teamId,
          shiftId: createdShiftId,
          requesterUserId: staffUser.id,
          targetUserId: managerUser.id,
          status: 'PENDING_COLLEAGUE',
          shiftStartsAt: new Date(),
          shiftEndsAt: new Date(),
        },
      });

      // Manager updates the shift
      const updateRes = await request(app)
        .patch(`/v1/teams/${teamId}/shifts/${createdShiftId}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({ version: 1, title: 'Rescheduled Shift' });

      expect(updateRes.status).toBe(200);

      // Verify swap was cancelled
      const updatedSwap = shardPrisma.state.swapRequests.get(swap.id);
      expect(updatedSwap.status).toBe('CANCELLED');
      expect(updatedSwap.cancelReason).toBe('Shift modified by manager');
    });
  });

  // --- 7. Soft Delete ---
  describe('Soft Deletion (PRD FR-046)', () => {
    let shiftToDeleteId: string;

    beforeEach(async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 7200000).toISOString(),
          title: 'Shift to Delete',
        });
      shiftToDeleteId = res.body.id;
    });

    it('soft deletes shift with 204 No Content', async () => {
      const res = await request(app)
        .delete(`/v1/teams/${teamId}/shifts/${shiftToDeleteId}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      expect(res.status).toBe(204);

      // Verify soft deleted shift no longer appears in calendar reads
      const now = new Date();
      const from = now.toISOString();
      const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      const calendarRes = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      const found = calendarRes.body.shifts.find((s: any) => s.id === shiftToDeleteId);
      expect(found).toBeUndefined();

      // Verify activity record was written
      const activities = await shardPrisma.prisma.activityRecord.findMany({
        where: { teamId, shiftId: shiftToDeleteId },
      });
      const deleteRecord = activities.find((a) => a.type === 'SHIFT_DELETED');
      expect(deleteRecord).toBeDefined();
    });

    it('repeating delete returns 404 (PRD Section 10.1 Line 1731)', async () => {
      await request(app)
        .delete(`/v1/teams/${teamId}/shifts/${shiftToDeleteId}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      const repeatRes = await request(app)
        .delete(`/v1/teams/${teamId}/shifts/${shiftToDeleteId}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      expect(repeatRes.status).toBe(404);
      expect(repeatRes.body.error).toBe('SHIFT_NOT_FOUND');
    });
  });

  // --- 8. Subscription Restrictions ---
  describe('Subscription Restriction (PRD FR-100, FR-101, Section 10.1 Line 1643)', () => {
    beforeEach(() => {
      // Mark team subscription as RESTRICTED
      const sub = shardPrisma.state.subscriptions.get(teamId);
      if (sub) {
        sub.status = 'RESTRICTED';
      }
    });

    it('rejects POST /v1/teams/:teamId/shifts with 402 TEAM_RESTRICTED', async () => {
      const now = Date.now();
      const res = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000).toISOString(),
          endsAt: new Date(now + 7200000).toISOString(),
        });

      expect(res.status).toBe(402);
      expect(res.body.error).toBe('TEAM_RESTRICTED');
    });

    it('rejects PATCH /v1/teams/:teamId/shifts/:shiftId with 402 TEAM_RESTRICTED', async () => {
      const res = await request(app)
        .patch(`/v1/teams/${teamId}/shifts/any-shift`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .send({ version: 1, title: 'Updated' });

      expect(res.status).toBe(402);
      expect(res.body.error).toBe('TEAM_RESTRICTED');
    });

    it('rejects DELETE /v1/teams/:teamId/shifts/:shiftId with 402 TEAM_RESTRICTED', async () => {
      const res = await request(app)
        .delete(`/v1/teams/${teamId}/shifts/any-shift`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      expect(res.status).toBe(402);
      expect(res.body.error).toBe('TEAM_RESTRICTED');
    });

    it('permits GET /v1/teams/:teamId/shifts even when subscription is restricted (reads allowed)', async () => {
      const now = new Date();
      const from = now.toISOString();
      const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      expect(res.status).toBe(200);
    });
  });

  // --- 9. Upcoming Shifts Endpoint ---
  describe('Upcoming Shifts (PRD FR-053)', () => {
    it('returns caller upcoming shifts ordered by start time', async () => {
      const now = Date.now();

      // Create shift for staff member
      await shardPrisma.prisma.shift.create({
        data: {
          teamId,
          assigneeUserId: staffUser.id,
          startsAt: new Date(now + 3600000),
          endsAt: new Date(now + 7200000),
          title: 'Upcoming Staff Shift',
          createdByUserId: managerUser.id,
          updatedByUserId: managerUser.id,
        },
      });

      // Create shift for manager (should not appear in staff's upcoming)
      await shardPrisma.prisma.shift.create({
        data: {
          teamId,
          assigneeUserId: managerUser.id,
          startsAt: new Date(now + 3600000),
          endsAt: new Date(now + 7200000),
          title: 'Manager Shift',
          createdByUserId: managerUser.id,
          updatedByUserId: managerUser.id,
        },
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/me/shifts/upcoming`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(200);
      expect(res.body.shifts.length).toBe(1);
      expect(res.body.shifts[0].assigneeUserId).toBe(staffUser.id);
      expect(res.body.shifts[0].title).toBe('Upcoming Staff Shift');
      expect(typeof res.body.serverTime).toBe('string');
    });
  });

  // --- 10. Half-Open Interval Shift Retrieval ---
  describe('Half-Open Interval Shift Retrieval (startsAt < toDate AND endsAt > fromDate)', () => {
    it('excludes shift ending exactly at fromDate (endsAt === fromDate)', async () => {
      const from = '2027-06-01T09:00:00.000Z';
      const to = '2027-06-01T17:00:00.000Z';

      // Shift ending exactly at fromDate
      const shift = await shardPrisma.prisma.shift.create({
        data: {
          teamId,
          assigneeUserId: staffUser.id,
          startsAt: new Date('2027-06-01T05:00:00.000Z'),
          endsAt: new Date(from),
          title: 'Shift Ending At fromDate',
          createdByUserId: managerUser.id,
          updatedByUserId: managerUser.id,
        },
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(200);
      const found = res.body.shifts.find((s: any) => s.id === shift.id);
      expect(found).toBeUndefined();
    });

    it('excludes shift starting exactly at toDate (startsAt === toDate)', async () => {
      const from = '2027-06-02T09:00:00.000Z';
      const to = '2027-06-02T17:00:00.000Z';

      // Shift starting exactly at toDate
      const shift = await shardPrisma.prisma.shift.create({
        data: {
          teamId,
          assigneeUserId: staffUser.id,
          startsAt: new Date(to),
          endsAt: new Date('2027-06-02T21:00:00.000Z'),
          title: 'Shift Starting At toDate',
          createdByUserId: managerUser.id,
          updatedByUserId: managerUser.id,
        },
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(200);
      const found = res.body.shifts.find((s: any) => s.id === shift.id);
      expect(found).toBeUndefined();
    });

    it('includes overnight shift starting before fromDate and ending after fromDate', async () => {
      const from = '2027-06-03T09:00:00.000Z';
      const to = '2027-06-03T17:00:00.000Z';

      // Overnight shift starting the evening before fromDate and ending after fromDate
      const shift = await shardPrisma.prisma.shift.create({
        data: {
          teamId,
          assigneeUserId: staffUser.id,
          startsAt: new Date('2027-06-02T22:00:00.000Z'),
          endsAt: new Date('2027-06-03T10:00:00.000Z'),
          title: 'Overnight Intersecting Shift',
          createdByUserId: managerUser.id,
          updatedByUserId: managerUser.id,
        },
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(200);
      const found = res.body.shifts.find((s: any) => s.id === shift.id);
      expect(found).toBeDefined();
      expect(found?.id).toBe(shift.id);
      expect(found?.title).toBe('Overnight Intersecting Shift');
    });

    it('includes shift crossing midnight within the requested interval', async () => {
      const from = '2027-06-04T18:00:00.000Z';
      const to = '2027-06-05T08:00:00.000Z';

      // Shift crossing midnight inside interval
      const shift = await shardPrisma.prisma.shift.create({
        data: {
          teamId,
          assigneeUserId: staffUser.id,
          startsAt: new Date('2027-06-04T22:00:00.000Z'),
          endsAt: new Date('2027-06-05T06:00:00.000Z'),
          title: 'Midnight Crossing Shift',
          createdByUserId: managerUser.id,
          updatedByUserId: managerUser.id,
        },
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(200);
      const found = res.body.shifts.find((s: any) => s.id === shift.id);
      expect(found).toBeDefined();
      expect(found?.id).toBe(shift.id);
      expect(found?.title).toBe('Midnight Crossing Shift');
    });

    it('includes standard shift completely within the half-open interval', async () => {
      const from = '2027-06-06T09:00:00.000Z';
      const to = '2027-06-06T17:00:00.000Z';

      const shift = await shardPrisma.prisma.shift.create({
        data: {
          teamId,
          assigneeUserId: staffUser.id,
          startsAt: new Date('2027-06-06T10:00:00.000Z'),
          endsAt: new Date('2027-06-06T14:00:00.000Z'),
          title: 'Contained Shift',
          createdByUserId: managerUser.id,
          updatedByUserId: managerUser.id,
        },
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/shifts?from=${from}&to=${to}`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);

      expect(res.status).toBe(200);
      const found = res.body.shifts.find((s: any) => s.id === shift.id);
      expect(found).toBeDefined();
      expect(found?.id).toBe(shift.id);
    });
  });
});
