import crypto from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveTeamShard } from '@rota/shared/router';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { computeIdempotencyRequestHash } from '../lib/idempotency.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createShiftController } from '../modules/shifts/shift.controller.js';
import { ShiftService } from '../modules/shifts/shift.service.js';
import { createSwapsController } from '../modules/swaps/swaps.controller.js';
import { SwapsService } from '../modules/swaps/swaps.service.js';
import { createShiftsRouter } from '../routes/shifts.js';
import { createSwapsRouter } from '../routes/swaps.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';

const JWT_SECRET = 'test-jwt-secret-minimum-32-chars-long-stage-s1';

describe('Shift Swaps & Approvals APIs (Stage S1)', () => {
  let directoryMock: ReturnType<typeof createInMemoryDirectoryPrisma>;
  let shard0Mock: ReturnType<typeof createInMemoryShardPrisma>;
  let shard1Mock: ReturnType<typeof createInMemoryShardPrisma>;

  function shardForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0Mock.prisma : shard1Mock.prisma;
  }

  function shardMockForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0Mock : shard1Mock;
  }

  function buildHarness(options?: { nowFn?: () => Date }) {
    const authMiddleware = createAuthMiddleware({
      jwtSecret: JWT_SECRET,
      prisma: directoryMock.prisma,
    });
    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: (teamId) => shardForTeam(teamId),
    });

    const swapsService = new SwapsService({ nowFn: options?.nowFn });
    const swapsController = createSwapsController(swapsService);
    const swapsRouter = createSwapsRouter({
      swapsController,
      authMiddleware,
      teamMiddleware,
    });

    const shiftsRouter = createShiftsRouter({
      shiftController: createShiftController(new ShiftService()),
      authMiddleware,
      teamMiddleware,
    });

    const app = createApp({
      swapsRouter,
      shiftsRouter,
      nodeEnv: 'test',
    });

    return { app, swapsService };
  }

  async function seedUser(params: { id?: string; email: string; displayName: string }) {
    const id = params.id ?? crypto.randomUUID();
    await directoryMock.prisma.user.create({
      data: {
        id,
        email: params.email.toLowerCase(),
        displayName: params.displayName,
        emailVerifiedAt: new Date(),
      },
    });
    return {
      id,
      email: params.email.toLowerCase(),
      displayName: params.displayName,
      token: signAccessToken({ sub: id, sid: `sid-${id}`, epoch: 0 }, JWT_SECRET),
    };
  }

  async function seedTeam(params: {
    owner: { id: string; displayName: string };
    name?: string;
    status?: 'NO_SUBSCRIPTION' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED';
    graceEndsAt?: Date | null;
    extraMembers?: Array<{
      user: { id: string; displayName: string };
      role: 'MANAGER' | 'STAFF';
    }>;
  }) {
    const teamId = crypto.randomUUID();
    const shard = shardForTeam(teamId);

    await shard.team.create({
      data: {
        id: teamId,
        name: params.name ?? 'Bistro 42',
        ownerUserId: params.owner.id,
      },
    });

    await shard.subscription.create({
      data: {
        teamId,
        status: params.status ?? 'ACTIVE',
        planTier: 'TEAM',
        seatCount: 15,
        graceEndsAt: params.graceEndsAt ?? null,
      },
    });

    await shard.membership.create({
      data: {
        teamId,
        userId: params.owner.id,
        role: 'OWNER',
        displayName: params.owner.displayName,
      },
    });

    await directoryMock.prisma.userTeam.upsert({
      where: { userId_teamId: { userId: params.owner.id, teamId } },
      create: {
        userId: params.owner.id,
        teamId,
        role: 'OWNER',
        teamName: params.name ?? 'Bistro 42',
      },
      update: {
        role: 'OWNER',
        teamName: params.name ?? 'Bistro 42',
      },
    });

    for (const extra of params.extraMembers ?? []) {
      await shard.membership.create({
        data: {
          teamId,
          userId: extra.user.id,
          role: extra.role,
          displayName: extra.user.displayName,
        },
      });
      await directoryMock.prisma.userTeam.upsert({
        where: { userId_teamId: { userId: extra.user.id, teamId } },
        create: {
          userId: extra.user.id,
          teamId,
          role: extra.role,
          teamName: params.name ?? 'Bistro 42',
        },
        update: {
          role: extra.role,
          teamName: params.name ?? 'Bistro 42',
        },
      });
    }

    return teamId;
  }

  async function seedShift(params: {
    teamId: string;
    assigneeUserId: string;
    startsAt: Date;
    endsAt: Date;
    title?: string;
    createdByUserId?: string;
  }) {
    const shard = shardForTeam(params.teamId);
    return shard.shift.create({
      data: {
        teamId: params.teamId,
        assigneeUserId: params.assigneeUserId,
        startsAt: params.startsAt,
        endsAt: params.endsAt,
        title: params.title ?? 'Morning Shift',
        notes: 'Front counter',
        createdByUserId: params.createdByUserId ?? params.assigneeUserId,
      },
    });
  }

  function futureWindow(daysAhead: number, startHour = 9, durationHours = 4) {
    const startsAt = new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000);
    startsAt.setUTCHours(startHour, 0, 0, 0);
    const endsAt = new Date(startsAt.getTime() + durationHours * 60 * 60 * 1000);
    return { startsAt, endsAt };
  }

  beforeEach(() => {
    directoryMock = createInMemoryDirectoryPrisma();
    shard0Mock = createInMemoryShardPrisma();
    shard1Mock = createInMemoryShardPrisma();
  });

  describe('Happy paths & State Machine Transitions (T-SWAP-01..08)', () => {
    it('T-SWAP-01: completes full one-way swap lifecycle (request -> accept -> approve), reassigns shift, increments version, and records 3 ActivityRecords', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia Owner' });
      const manager = await seedUser({ email: 'manager@rota.test', displayName: 'Max Manager' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam Staff' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex Staff' });

      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const { startsAt, endsAt } = futureWindow(3);
      const shift = await seedShift({
        teamId,
        assigneeUserId: sam.id,
        startsAt,
        endsAt,
        title: 'Opening Espresso',
        createdByUserId: owner.id,
      });

      const createRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'swap-create-001')
        .send({ shiftId: shift.id, targetUserId: alex.id, note: 'Dentist appointment' });

      expect(createRes.status).toBe(201);
      expect(createRes.body.swap).toMatchObject({
        teamId,
        shiftId: shift.id,
        requesterUserId: sam.id,
        requesterName: 'Sam Staff',
        requesterRole: 'Staff',
        targetUserId: alex.id,
        targetName: 'Alex Staff',
        targetRole: 'Staff',
        status: 'PENDING_COLLEAGUE',
        requesterNote: 'Dentist appointment',
        shiftTitle: 'Opening Espresso',
        version: 1,
      });
      const swapId = createRes.body.swap.id;

      const respondRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      expect(respondRes.status).toBe(200);
      expect(respondRes.body.swap).toMatchObject({
        id: swapId,
        status: 'PENDING_MANAGER',
        version: 2,
      });
      expect(respondRes.body.swap.targetRespondedAt).toBeTruthy();

      const approveRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ decision: 'APPROVE', reason: 'Coverage looks good' });

      expect(approveRes.status).toBe(200);
      expect(approveRes.body.swap).toMatchObject({
        id: swapId,
        status: 'APPROVED',
        decisionReason: 'Coverage looks good',
        decidedByUserId: manager.id,
        decidedByName: 'Max Manager',
        version: 3,
      });

      const shard = shardForTeam(teamId);
      const updatedShift = await shard.shift.findUnique({ where: { id: shift.id } });
      expect(updatedShift?.assigneeUserId).toBe(alex.id);
      expect(updatedShift?.version).toBe(2);

      const activities = await shard.activityRecord.findMany({
        where: { teamId, swapRequestId: swapId },
      });
      expect(activities.map((a: any) => a.type).sort()).toEqual([
        'SWAP_ACCEPTED',
        'SWAP_APPROVED',
        'SWAP_REQUESTED',
      ]);
    });

    it('T-SWAP-04: colleague decline marks swap DECLINED and leaves shift untouched', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const { startsAt, endsAt } = futureWindow(4);
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, startsAt, endsAt });

      const createRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'decline-001')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      const swapId = createRes.body.swap.id;

      const res = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'DECLINE' });

      expect(res.status).toBe(200);
      expect(res.body.swap.status).toBe('DECLINED');
      expect(res.body.swap.version).toBe(2);

      const dbShift = await shardForTeam(teamId).shift.findUnique({ where: { id: shift.id } });
      expect(dbShift?.assigneeUserId).toBe(sam.id);
    });

    it('T-SWAP-05 & T-SWAP-06: requester can cancel from both PENDING_COLLEAGUE and PENDING_MANAGER', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const w1 = futureWindow(5, 9, 4);
      const w2 = futureWindow(6, 9, 4);
      const shift1 = await seedShift({ teamId, assigneeUserId: sam.id, ...w1 });
      const shift2 = await seedShift({ teamId, assigneeUserId: sam.id, ...w2 });

      const r1 = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'cancel-1')
        .send({ shiftId: shift1.id, targetUserId: alex.id });
      const cancel1 = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${r1.body.swap.id}/cancel`)
        .set('Authorization', `Bearer ${sam.token}`)
        .send({});
      expect(cancel1.status).toBe(200);
      expect(cancel1.body.swap.status).toBe('CANCELLED');
      expect(cancel1.body.swap.cancelReason).toBe('Cancelled by requester');

      const r2 = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'cancel-2')
        .send({ shiftId: shift2.id, targetUserId: alex.id });
      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${r2.body.swap.id}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });
      const cancel2 = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${r2.body.swap.id}/cancel`)
        .set('Authorization', `Bearer ${sam.token}`)
        .send({});
      expect(cancel2.status).toBe(200);
      expect(cancel2.body.swap.status).toBe('CANCELLED');
    });

    it('T-SWAP-07: Owner/Manager reject stores decisionReason and leaves shift assignee unchanged', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(5) });

      const cRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'reject-001')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      const swapId = cRes.body.swap.id;

      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      const rejRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'REJECT', reason: 'Need senior barista on Saturday' });

      expect(rejRes.status).toBe(200);
      expect(rejRes.body.swap.status).toBe('REJECTED');
      expect(rejRes.body.swap.decisionReason).toBe('Need senior barista on Saturday');
      expect(rejRes.body.swap.decidedByUserId).toBe(owner.id);

      const dbShift = await shardForTeam(teamId).shift.findUnique({ where: { id: shift.id } });
      expect(dbShift?.assigneeUserId).toBe(sam.id);
    });

    it('T-SWAP-08: Owner/Manager cannot approve or reject before colleague accepts (409 INVALID_STATE)', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(5) });

      const cRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'premature-001')
        .send({ shiftId: shift.id, targetUserId: alex.id });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${cRes.body.swap.id}/decision`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'APPROVE' });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('INVALID_STATE');
    });

    it('allows Owner or Manager to initiate a swap for their own shift (PRD 4.2) and supports list scope=mine|review & status filter', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const manager = await seedUser({ email: 'mgr@rota.test', displayName: 'Max' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const mgrShift = await seedShift({ teamId, assigneeUserId: manager.id, ...futureWindow(5) });
      const samShift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(6) });

      const mgrCreate = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${manager.token}`)
        .set('Idempotency-Key', 'mgr-swap-1')
        .send({ shiftId: mgrShift.id, targetUserId: sam.id });
      expect(mgrCreate.status).toBe(201);

      const samCreate = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'sam-swap-1')
        .send({ shiftId: samShift.id, targetUserId: alex.id });
      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${samCreate.body.swap.id}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      const samMine = await request(app)
        .get(`/v1/teams/${teamId}/swaps?scope=mine`)
        .set('Authorization', `Bearer ${sam.token}`);
      expect(samMine.status).toBe(200);
      expect(samMine.body.swaps.map((s: any) => s.id).sort()).toEqual(
        [mgrCreate.body.swap.id, samCreate.body.swap.id].sort()
      );

      const alexMine = await request(app)
        .get(`/v1/teams/${teamId}/swaps?scope=mine&status=PENDING_MANAGER`)
        .set('Authorization', `Bearer ${alex.token}`);
      expect(alexMine.status).toBe(200);
      expect(alexMine.body.swaps.map((s: any) => s.id)).toEqual([samCreate.body.swap.id]);

      const reviewPending = await request(app)
        .get(`/v1/teams/${teamId}/swaps?scope=review&status=PENDING_MANAGER`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(reviewPending.status).toBe(200);
      expect(reviewPending.body.swaps.map((s: any) => s.id)).toEqual([samCreate.body.swap.id]);
    });
  });

  describe('Idempotency & Concurrency (T-IDEM-01..03, T-SWAP-02, T-SWAP-03, T-SWAP-10)', () => {
    it('returns 400 VALIDATION_ERROR when Idempotency-Key header is missing or malformed', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });

      const missingRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .send({ shiftId: shift.id, targetUserId: alex.id });
      expect(missingRes.status).toBe(400);
      expect(missingRes.body.error).toBe('VALIDATION_ERROR');

      const whitespaceRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'bad key with spaces')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      expect(whitespaceRes.status).toBe(400);
      expect(whitespaceRes.body.error).toBe('VALIDATION_ERROR');
    });

    it('T-SWAP-02 & T-IDEM-01: 20 concurrent identical swap creations with same Idempotency-Key create 1 swap and return same 201 payload', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });

      const responses = await Promise.all(
        Array.from({ length: 20 }, () =>
          request(app)
            .post(`/v1/teams/${teamId}/swaps`)
            .set('Authorization', `Bearer ${sam.token}`)
            .set('Idempotency-Key', 'idem-burst-001')
            .send({ shiftId: shift.id, targetUserId: alex.id, note: 'Same payload' })
        )
      );

      expect(responses.every((r) => r.status === 201)).toBe(true);
      const swapIds = new Set(responses.map((r) => r.body.swap.id));
      expect(swapIds.size).toBe(1);

      const swapsInDb = await shardForTeam(teamId).swapRequest.findMany({ where: { teamId } });
      expect(swapsInDb).toHaveLength(1);
    });

    it('T-IDEM-02: rejects reused Idempotency-Key with different payload using 422 IDEMPOTENCY_KEY_REUSED', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const beth = await seedUser({ email: 'beth@rota.test', displayName: 'Beth' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
          { user: beth, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });

      const first = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'reuse-key-1')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      expect(first.status).toBe(201);

      const second = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'reuse-key-1')
        .send({ shiftId: shift.id, targetUserId: beth.id });
      expect(second.status).toBe(422);
      expect(second.body.error).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('T-IDEM-03: returns 409 IDEMPOTENCY_IN_PROGRESS when an active IN_PROGRESS record exists for the same key and payload', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });

      const requestHash = computeIdempotencyRequestHash('POST', '/swaps', {
        shiftId: shift.id,
        targetUserId: alex.id,
        note: null,
      });

      await shardForTeam(teamId).idempotencyRecord.create({
        data: {
          teamId,
          userId: sam.id,
          key: 'in-flight-key-1',
          requestHash,
          status: 'IN_PROGRESS',
          expiresAt: new Date(Date.now() + 60_000),
        },
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'in-flight-key-1')
        .send({ shiftId: shift.id, targetUserId: alex.id });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('IDEMPOTENCY_IN_PROGRESS');
    });

    it('T-SWAP-03: 20 parallel requests with distinct Idempotency-Keys on the same shift create 1 swap and return 409 SWAP_ALREADY_PENDING for the other 19', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });

      const responses = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          request(app)
            .post(`/v1/teams/${teamId}/swaps`)
            .set('Authorization', `Bearer ${sam.token}`)
            .set('Idempotency-Key', `distinct-key-${i}`)
            .send({ shiftId: shift.id, targetUserId: alex.id })
        )
      );

      const created = responses.filter((r) => r.status === 201);
      const conflicts = responses.filter((r) => r.status === 409);
      expect(created).toHaveLength(1);
      expect(conflicts).toHaveLength(19);
      expect(conflicts.every((r) => r.body.error === 'SWAP_ALREADY_PENDING')).toBe(true);
    });

    it('T-SWAP-10: concurrent manager approve and requester cancel results in one winning and the other receiving 409 INVALID_STATE', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(4) });

      const createRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'race-001')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      const swapId = createRes.body.swap.id;

      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      const [approveRes, cancelRes] = await Promise.all([
        request(app)
          .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ decision: 'APPROVE' }),
        request(app)
          .post(`/v1/teams/${teamId}/swaps/${swapId}/cancel`)
          .set('Authorization', `Bearer ${sam.token}`)
          .send({}),
      ]);

      const statuses = [approveRes.status, cancelRes.status].sort();
      expect(statuses).toEqual([200, 409]);

      const loser = approveRes.status === 409 ? approveRes : cancelRes;
      expect(loser.body.error).toBe('INVALID_STATE');

      const dbSwap = await shardForTeam(teamId).swapRequest.findFirst({ where: { id: swapId } });
      const dbShift = await shardForTeam(teamId).shift.findFirst({ where: { id: shift.id } });
      if (approveRes.status === 200) {
        expect(dbSwap?.status).toBe('APPROVED');
        expect(dbShift?.assigneeUserId).toBe(alex.id);
      } else {
        expect(dbSwap?.status).toBe('CANCELLED');
        expect(dbShift?.assigneeUserId).toBe(sam.id);
      }
    });
  });

  describe('Permissions & Tenant Isolation (T-PERM-07..14, T-ISO-04, T-ISO-06)', () => {
    it('T-PERM-07 & T-PERM-08: blocks Staff from review scope and /decision endpoint with 403 FORBIDDEN', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const other = await seedUser({ email: 'other@rota.test', displayName: 'Owen Staff' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
          { user: other, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });
      const cRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'perm-1')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      const swapId = cRes.body.swap.id;

      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      const reviewRes = await request(app)
        .get(`/v1/teams/${teamId}/swaps?scope=review`)
        .set('Authorization', `Bearer ${other.token}`);
      expect(reviewRes.status).toBe(403);
      expect(reviewRes.body.error).toBe('FORBIDDEN');

      const decisionRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
        .set('Authorization', `Bearer ${other.token}`)
        .send({ decision: 'APPROVE' });
      expect(decisionRes.status).toBe(403);
      expect(decisionRes.body.error).toBe('FORBIDDEN');
    });

    it('T-PERM-09 & T-PERM-14: prevents Manager or Owner from approving/rejecting a swap where they are requester OR target (403 FORBIDDEN)', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const manager = await seedUser({ email: 'mgr@rota.test', displayName: 'Max' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: sam, role: 'STAFF' },
        ],
      });
      const mgrShift = await seedShift({ teamId, assigneeUserId: manager.id, ...futureWindow(3) });
      const samShift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(4) });

      // Case 1: Manager is requester
      const s1 = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${manager.token}`)
        .set('Idempotency-Key', 'self-req-1')
        .send({ shiftId: mgrShift.id, targetUserId: sam.id });
      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${s1.body.swap.id}/respond`)
        .set('Authorization', `Bearer ${sam.token}`)
        .send({ decision: 'ACCEPT' });

      const selfReqDecision = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${s1.body.swap.id}/decision`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ decision: 'APPROVE' });
      expect(selfReqDecision.status).toBe(403);
      expect(selfReqDecision.body.error).toBe('FORBIDDEN');

      // Case 2: Manager is target
      const s2 = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'self-tgt-1')
        .send({ shiftId: samShift.id, targetUserId: manager.id });
      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${s2.body.swap.id}/respond`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ decision: 'ACCEPT' });

      const selfTgtReject = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${s2.body.swap.id}/decision`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ decision: 'REJECT', reason: 'Self reject test' });
      expect(selfTgtReject.status).toBe(403);
      expect(selfTgtReject.body.error).toBe('FORBIDDEN');

      // Owner can validly approve either swap
      const ownerApprove = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${s2.body.swap.id}/decision`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'APPROVE' });
      expect(ownerApprove.status).toBe(200);
    });

    it('T-PERM-12 & T-PERM-13 & detail isolation: blocks non-target respond, non-requester cancel, and unrelated Staff detail view', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const bystander = await seedUser({ email: 'bystander@rota.test', displayName: 'Bea' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
          { user: bystander, role: 'STAFF' },
        ],
      });
      const shift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });
      const cRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'perm-act-1')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      const swapId = cRes.body.swap.id;

      // Requester or bystander cannot respond
      const reqRespond = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${sam.token}`)
        .send({ decision: 'ACCEPT' });
      expect(reqRespond.status).toBe(403);
      expect(reqRespond.body.error).toBe('FORBIDDEN');

      const ownerRespond = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'ACCEPT' });
      expect(ownerRespond.status).toBe(403);

      // Target or Owner cannot cancel
      const targetCancel = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/cancel`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({});
      expect(targetCancel.status).toBe(403);
      expect(targetCancel.body.error).toBe('FORBIDDEN');

      const ownerCancel = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/cancel`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({});
      expect(ownerCancel.status).toBe(403);

      // Detail visibility: unrelated Staff gets 404; requester, target, and Owner get 200
      const bystanderDetail = await request(app)
        .get(`/v1/teams/${teamId}/swaps/${swapId}`)
        .set('Authorization', `Bearer ${bystander.token}`);
      expect(bystanderDetail.status).toBe(404);

      const ownerDetail = await request(app)
        .get(`/v1/teams/${teamId}/swaps/${swapId}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(ownerDetail.status).toBe(200);
    });

    it('T-ISO-04 & T-ISO-06: blocks non-members and cross-team shiftId references with 404', async () => {
      const { app } = buildHarness();
      const ownerA = await seedUser({ email: 'oa@rota.test', displayName: 'Owner A' });
      const staffA1 = await seedUser({ email: 'sa1@rota.test', displayName: 'Staff A1' });
      const staffA2 = await seedUser({ email: 'sa2@rota.test', displayName: 'Staff A2' });
      const ownerB = await seedUser({ email: 'ob@rota.test', displayName: 'Owner B' });
      const staffB = await seedUser({ email: 'sb@rota.test', displayName: 'Staff B' });

      const teamA = await seedTeam({
        owner: ownerA,
        name: 'Team A',
        extraMembers: [
          { user: staffA1, role: 'STAFF' },
          { user: staffA2, role: 'STAFF' },
        ],
      });
      const teamB = await seedTeam({
        owner: ownerB,
        name: 'Team B',
        extraMembers: [{ user: staffB, role: 'STAFF' }],
      });
      const shiftB = await seedShift({ teamId: teamB, assigneeUserId: staffB.id, ...futureWindow(3) });
      const shiftA = await seedShift({ teamId: teamA, assigneeUserId: staffA1.id, ...futureWindow(4) });
      const swapA = await request(app)
        .post(`/v1/teams/${teamA}/swaps`)
        .set('Authorization', `Bearer ${staffA1.token}`)
        .set('Idempotency-Key', 'iso-swap-a')
        .send({ shiftId: shiftA.id, targetUserId: staffA2.id });

      // Cross-team non-member reads return 404
      const nonMemberList = await request(app)
        .get(`/v1/teams/${teamA}/swaps?scope=mine`)
        .set('Authorization', `Bearer ${staffB.token}`);
      expect(nonMemberList.status).toBe(404);

      const nonMemberDetail = await request(app)
        .get(`/v1/teams/${teamA}/swaps/${swapA.body.swap.id}`)
        .set('Authorization', `Bearer ${ownerB.token}`);
      expect(nonMemberDetail.status).toBe(404);

      // Passing Team B shiftId into Team A create returns 404
      const crossShiftCreate = await request(app)
        .post(`/v1/teams/${teamA}/swaps`)
        .set('Authorization', `Bearer ${staffA1.token}`)
        .set('Idempotency-Key', 'iso-cross-shift')
        .send({ shiftId: shiftB.id, targetUserId: staffA2.id });
      expect(crossShiftCreate.status).toBe(404);
      expect(crossShiftCreate.body.error).toBe('NOT_FOUND');

      // Cross-team swapId in Team B detail URL returns 404
      const crossSwapUrl = await request(app)
        .get(`/v1/teams/${teamB}/swaps/${swapA.body.swap.id}`)
        .set('Authorization', `Bearer ${ownerB.token}`);
      expect(crossSwapUrl.status).toBe(404);
    });
  });

  describe('Edge cases, Overlaps, Shift Edits/Deletes, Expiry & Billing (T-SWAP-11..17)', () => {
    it('validates NOT_YOUR_SHIFT, INVALID_TARGET (self and outsider), and SHIFT_IN_PAST with 422', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const outsider = await seedUser({ email: 'out@rota.test', displayName: 'Out' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const alexShift = await seedShift({ teamId, assigneeUserId: alex.id, ...futureWindow(3) });
      const samShift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(4) });
      const pastShift = await seedShift({
        teamId,
        assigneeUserId: sam.id,
        startsAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
        endsAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
      });

      const notYours = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'err-1')
        .send({ shiftId: alexShift.id, targetUserId: owner.id });
      expect(notYours.status).toBe(422);
      expect(notYours.body.error).toBe('NOT_YOUR_SHIFT');

      const selfTarget = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'err-2')
        .send({ shiftId: samShift.id, targetUserId: sam.id });
      expect(selfTarget.status).toBe(422);
      expect(selfTarget.body.error).toBe('INVALID_TARGET');

      const outsiderTarget = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'err-3')
        .send({ shiftId: samShift.id, targetUserId: outsider.id });
      expect(outsiderTarget.status).toBe(422);
      expect(outsiderTarget.body.error).toBe('INVALID_TARGET');

      const pastRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'err-4')
        .send({ shiftId: pastShift.id, targetUserId: alex.id });
      expect(pastRes.status).toBe(422);
      expect(pastRes.body.error).toBe('SHIFT_IN_PAST');
    });

    it('T-SWAP-16: returns 409 NO_ELIGIBLE_APPROVER when the only Owner/Manager in the team is party to the swap', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [{ user: sam, role: 'STAFF' }],
      });
      const samShift = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(3) });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'no-approver-1')
        .send({ shiftId: samShift.id, targetUserId: owner.id });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('NO_ELIGIBLE_APPROVER');
    });

    it('T-SWAP-17 & T-SWAP-14: detects target overlap at create and at late approval (keeping swap PENDING_MANAGER so manager can reject)', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });

      const wOverlap = futureWindow(3, 10, 4);
      const samShift1 = await seedShift({ teamId, assigneeUserId: sam.id, ...wOverlap });
      await seedShift({
        teamId,
        assigneeUserId: alex.id,
        startsAt: new Date(wOverlap.startsAt.getTime() + 60 * 60 * 1000),
        endsAt: new Date(wOverlap.endsAt.getTime() + 60 * 60 * 1000),
      });

      // T-SWAP-17: Overlap exists at create
      const blockedCreate = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'overlap-create')
        .send({ shiftId: samShift1.id, targetUserId: alex.id });
      expect(blockedCreate.status).toBe(409);
      expect(blockedCreate.body.error).toBe('SHIFT_OVERLAP');

      // T-SWAP-14: No overlap at create/accept, then Alex gets scheduled into an overlapping shift before Owner approves
      const wFree = futureWindow(5, 10, 4);
      const samShift2 = await seedShift({ teamId, assigneeUserId: sam.id, ...wFree });
      const createRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'overlap-approve')
        .send({ shiftId: samShift2.id, targetUserId: alex.id });
      const swapId = createRes.body.swap.id;

      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      await seedShift({
        teamId,
        assigneeUserId: alex.id,
        startsAt: new Date(wFree.startsAt.getTime() + 30 * 60 * 1000),
        endsAt: new Date(wFree.endsAt.getTime() + 30 * 60 * 1000),
      });

      const approveRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'APPROVE' });
      expect(approveRes.status).toBe(409);
      expect(approveRes.body.error).toBe('SHIFT_OVERLAP');

      // Swap remains PENDING_MANAGER and shift stays with Sam; Manager can cleanly reject
      const midSwap = await shardForTeam(teamId).swapRequest.findFirst({ where: { id: swapId } });
      expect(midSwap?.status).toBe('PENDING_MANAGER');

      const rejectRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'REJECT', reason: 'Target double-booked' });
      expect(rejectRes.status).toBe(200);
      expect(rejectRes.body.swap.status).toBe('REJECTED');
    });

    it('T-SWAP-11 & T-SWAP-12: shift edit or delete cancels active swap with SWAP_CANCELLED activity and blocks subsequent decision', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });

      const s1 = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(6, 9, 4) });
      const s2 = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(7, 9, 4) });

      const c1 = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'edit-cancel')
        .send({ shiftId: s1.id, targetUserId: alex.id });
      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${c1.body.swap.id}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      // Manager edits shift time
      const patchRes = await request(app)
        .patch(`/v1/teams/${teamId}/shifts/${s1.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ version: s1.version, title: 'Updated Espresso Shift' });
      expect(patchRes.status).toBe(200);

      const postEditSwap = await request(app)
        .get(`/v1/teams/${teamId}/swaps/${c1.body.swap.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(postEditSwap.body.swap.status).toBe('CANCELLED');
      expect(postEditSwap.body.swap.cancelReason).toBe('Shift modified by manager');

      const lateApprove = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${c1.body.swap.id}/decision`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'APPROVE' });
      expect(lateApprove.status).toBe(409);
      expect(lateApprove.body.error).toBe('INVALID_STATE');

      // Delete second shift while swap pending
      const c2 = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'del-cancel')
        .send({ shiftId: s2.id, targetUserId: alex.id });

      const delRes = await request(app)
        .delete(`/v1/teams/${teamId}/shifts/${s2.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(delRes.status).toBe(204);

      const shard = shardForTeam(teamId);
      const delSwap = await shard.swapRequest.findFirst({ where: { id: c2.body.swap.id } });
      expect(delSwap?.status).toBe('CANCELLED');
      expect(delSwap?.cancelReason).toBe('Shift deleted by manager');

      const cancelActivities = await shard.activityRecord.findMany({
        where: { teamId, type: 'SWAP_CANCELLED' },
      });
      expect(cancelActivities).toHaveLength(2);
    });

    it('T-SWAP-13: blocks actions once shift start time passes and expireElapsedSwaps transitions pending swaps to EXPIRED', async () => {
      let currentTime = new Date('2026-11-20T08:00:00.000Z');
      const { app, swapsService } = buildHarness({ nowFn: () => currentTime });
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });

      const shift = await seedShift({
        teamId,
        assigneeUserId: sam.id,
        startsAt: new Date('2026-11-20T10:00:00.000Z'),
        endsAt: new Date('2026-11-20T14:00:00.000Z'),
      });

      const createRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'expiry-001')
        .send({ shiftId: shift.id, targetUserId: alex.id });
      expect(createRes.status).toBe(201);
      const swapId = createRes.body.swap.id;

      // Advance time to or past shift start
      currentTime = new Date('2026-11-20T10:00:00.000Z');

      const lateRespond = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });
      expect(lateRespond.status).toBe(409);
      expect(lateRespond.body.error).toBe('INVALID_STATE');

      const shard = shardForTeam(teamId);
      const sweep = await swapsService.expireElapsedSwaps(shard, { teamId, now: currentTime });
      expect(sweep.expiredCount).toBe(1);
      expect(sweep.expiredSwapIds).toEqual([swapId]);

      const dbSwap = await shard.swapRequest.findFirst({ where: { id: swapId } });
      expect(dbSwap?.status).toBe('EXPIRED');

      const expActivity = await shard.activityRecord.findMany({
        where: { teamId, swapRequestId: swapId, type: 'SWAP_EXPIRED' },
      });
      expect(expActivity).toHaveLength(1);
    });

    it('FR-082 billing restriction: blocks swap mutations with 402 TEAM_RESTRICTED while keeping GET reads accessible and Staff /decision at 403', async () => {
      const { app } = buildHarness();
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const sam = await seedUser({ email: 'sam@rota.test', displayName: 'Sam' });
      const alex = await seedUser({ email: 'alex@rota.test', displayName: 'Alex' });
      const teamId = await seedTeam({
        owner,
        status: 'ACTIVE',
        extraMembers: [
          { user: sam, role: 'STAFF' },
          { user: alex, role: 'STAFF' },
        ],
      });
      const shift1 = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(4) });
      const shift2 = await seedShift({ teamId, assigneeUserId: sam.id, ...futureWindow(5) });

      // Seed an existing PENDING_MANAGER swap while active
      const cRes = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'billing-seed')
        .send({ shiftId: shift1.id, targetUserId: alex.id });
      const swapId = cRes.body.swap.id;
      await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/respond`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'ACCEPT' });

      // Transition team subscription past grace period into restricted state
      const sub = shardMockForTeam(teamId).state.subscriptions.get(teamId);
      sub.status = 'PAST_DUE';
      sub.graceEndsAt = new Date(Date.now() - 60_000);

      const restrictedCreate = await request(app)
        .post(`/v1/teams/${teamId}/swaps`)
        .set('Authorization', `Bearer ${sam.token}`)
        .set('Idempotency-Key', 'billing-blocked-create')
        .send({ shiftId: shift2.id, targetUserId: alex.id });
      expect(restrictedCreate.status).toBe(402);
      expect(restrictedCreate.body.error).toBe('TEAM_RESTRICTED');

      const restrictedCancel = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/cancel`)
        .set('Authorization', `Bearer ${sam.token}`)
        .send({});
      expect(restrictedCancel.status).toBe(402);
      expect(restrictedCancel.body.error).toBe('TEAM_RESTRICTED');

      const restrictedOwnerDecision = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ decision: 'APPROVE' });
      expect(restrictedOwnerDecision.status).toBe(402);
      expect(restrictedOwnerDecision.body.error).toBe('TEAM_RESTRICTED');

      // Staff calling /decision still gets 403 before billing check
      const staffDecision = await request(app)
        .post(`/v1/teams/${teamId}/swaps/${swapId}/decision`)
        .set('Authorization', `Bearer ${alex.token}`)
        .send({ decision: 'APPROVE' });
      expect(staffDecision.status).toBe(403);
      expect(staffDecision.body.error).toBe('FORBIDDEN');

      // Read-only list & detail remain accessible
      const listRes = await request(app)
        .get(`/v1/teams/${teamId}/swaps?scope=mine`)
        .set('Authorization', `Bearer ${sam.token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.swaps).toHaveLength(1);
    });
  });
});

