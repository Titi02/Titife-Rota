import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { resolveTeamShard } from '@rota/shared/router';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { TeamsService } from '../modules/teams/teams.service.js';
import {
  countCommittedSeats,
  countPendingInviteSeats,
  getSeatLimitForSubscription,
} from '../modules/teams/subscription.policy.js';
import { createTeamsController } from '../modules/teams/teams.controller.js';
import { createMeRouter } from '../routes/me.js';
import { createTeamsRouter } from '../routes/teams.js';
import { createInvitesRouter } from '../routes/invites.js';
import { createShiftsRouter } from '../routes/shifts.js';
import { createShiftController } from '../modules/shifts/shift.controller.js';
import { ShiftService } from '../modules/shifts/shift.service.js';
import { signAccessToken, hashToken } from '../modules/auth/token.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import { InMemoryRateLimiter } from '../middleware/rateLimit.middleware.js';

describe('Teams, Invites, User Profile & Subscription Gating (Phase 2 & 3)', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const dirDb = createInMemoryDirectoryPrisma();
  const shard0 = createInMemoryShardPrisma();
  const shard1 = createInMemoryShardPrisma();

  function getShardForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0.prisma : shard1.prisma;
  }

  function getShardStateForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0.state : shard1.state;
  }

  function buildApp(options?: { ownerCountsAsSeat?: boolean }) {
    const authMiddleware = createAuthMiddleware({
      jwtSecret,
      prisma: dirDb.prisma,
    });
    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: getShardForTeam,
    });
    const teamsService = new TeamsService({
      directoryPrisma: dirDb.prisma,
      getShardClientForTeam: getShardForTeam,
      getAllShardClients: () => [shard0.prisma, shard1.prisma],
      ownerCountsAsSeat: options?.ownerCountsAsSeat,
    });
    const teamsController = createTeamsController(teamsService);
    const shiftController = createShiftController(new ShiftService());

    return createApp({
      meRouter: createMeRouter({ teamsController, authMiddleware }),
      teamsRouter: createTeamsRouter({
        teamsController,
        authMiddleware,
        teamMiddleware,
      }),
      invitesRouter: createInvitesRouter({
        teamsController,
        authMiddleware,
        rateLimiter: new InMemoryRateLimiter(),
      }),
      shiftsRouter: createShiftsRouter({
        shiftController,
        authMiddleware,
        teamMiddleware,
      }),
    });
  }

  function authHeader(userId: string) {
    const token = signAccessToken({ sub: userId, sid: 'fam-1', epoch: 0 }, jwtSecret);
    return `Bearer ${token}`;
  }

  let ownerUser: any;
  let staffUser: any;
  let outsiderUser: any;

  beforeEach(async () => {
    dirDb.reset();
    shard0.reset();
    shard1.reset();

    ownerUser = await dirDb.prisma.user.create({
      data: {
        id: 'user-owner-1',
        email: 'owner@clinic.com',
        displayName: 'Dr. Jordan Patel',
        passwordHash: 'hash',
        emailVerifiedAt: new Date(),
        authEpoch: 0,
      },
    });

    await (dirDb.prisma as any).userSettings.upsert({
      where: { userId: ownerUser.id },
      create: { userId: ownerUser.id, timeZone: 'America/New_York' },
      update: { timeZone: 'America/New_York' },
    });

    staffUser = await dirDb.prisma.user.create({
      data: {
        id: 'user-staff-1',
        email: 'nurse@clinic.com',
        displayName: 'Sam Rivera',
        passwordHash: 'hash',
        emailVerifiedAt: null,
        authEpoch: 0,
      },
    });

    outsiderUser = await dirDb.prisma.user.create({
      data: {
        id: 'user-outsider-1',
        email: 'outsider@other.com',
        displayName: 'Casey Outsider',
        passwordHash: 'hash',
        emailVerifiedAt: new Date(),
        authEpoch: 0,
      },
    });
  });

  afterEach(() => {
    delete process.env.OWNER_COUNTS_AS_SEAT;
  });

  it('creates team on shard with NO_SUBSCRIPTION (no free trial) and exposes profile on /v1/me & /v1/teams', async () => {
    const app = buildApp();

    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Bistro West' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.team.teamName).toBe('Bistro West');
    expect(createRes.body.team.myRole).toBe('Owner');
    expect(createRes.body.team.accessState).toBe('NO_SUBSCRIPTION');
    expect(createRes.body.membership.role).toBe('Owner');

    const teamId = createRes.body.team.teamId;
    const shardState = getShardStateForTeam(teamId);
    expect(shardState.teams.get(teamId)?.name).toBe('Bistro West');
    expect(shardState.subscriptions.get(teamId)?.status).toBe('NO_SUBSCRIPTION');

    const meRes = await request(app)
      .get('/v1/me')
      .set('Authorization', authHeader(ownerUser.id));

    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('owner@clinic.com');
    expect(meRes.body.settings.timeZone).toBe('America/New_York');
    expect(meRes.body.teams).toHaveLength(1);
    expect(meRes.body.teams[0].accessState).toBe('NO_SUBSCRIPTION');

    const teamsRes = await request(app)
      .get('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id));

    expect(teamsRes.status).toBe(200);
    expect(teamsRes.body.teams).toHaveLength(1);
    expect(teamsRes.body.teams[0].teamId).toBe(teamId);
  });

  it('enforces team isolation (404 non-member) and returns sorted team members', async () => {
    const app = buildApp();
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Care Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);

    await shardPrisma.membership.create({
      data: {
        teamId,
        userId: staffUser.id,
        role: 'STAFF',
        displayName: staffUser.displayName,
      },
    });

    const detailRes = await request(app)
      .get(`/v1/teams/${teamId}`)
      .set('Authorization', authHeader(ownerUser.id));
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.team.memberCount).toBe(2);

    const membersRes = await request(app)
      .get(`/v1/teams/${teamId}/members`)
      .set('Authorization', authHeader(staffUser.id));
    expect(membersRes.status).toBe(200);
    expect(membersRes.body.members.map((m: any) => m.role)).toEqual(['Owner', 'Staff']);

    const outsiderRes = await request(app)
      .get(`/v1/teams/${teamId}`)
      .set('Authorization', authHeader(outsiderUser.id));
    expect(outsiderRes.status).toBe(404);

    const outsiderMembersRes = await request(app)
      .get(`/v1/teams/${teamId}/members`)
      .set('Authorization', authHeader(outsiderUser.id));
    expect(outsiderMembersRes.status).toBe(404);
  });

  it('previews and accepts valid invites, enforces email binding & seat limits, and marks email verified', async () => {
    const app = buildApp();
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Downtown Clinic' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);

    const rawInviteToken = `${teamId}.secretInviteCode12345`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'EMAIL',
        email: staffUser.email,
        role: 'STAFF',
        tokenHash: hashToken(rawInviteToken),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });

    // Public preview does not require auth
    const previewRes = await request(app).get(`/v1/invites/${rawInviteToken}/preview`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.teamName).toBe('Downtown Clinic');
    expect(previewRes.body.role).toBe('Staff');
    expect(previewRes.body.teamId).toBeUndefined();

    // Unpaid NO_SUBSCRIPTION has 0 seats -> 409 SEAT_LIMIT_REACHED
    const unpaidAccept = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: rawInviteToken });
    expect(unpaidAccept.status).toBe(409);
    expect(unpaidAccept.body.error).toBe('SEAT_LIMIT_REACHED');

    // Activate STARTER plan (5 seats)
    const sub = shardState.subscriptions.get(teamId);
    sub.status = 'ACTIVE';
    sub.planTier = 'STARTER';

    // Wrong user email gets 403 INVITE_EMAIL_MISMATCH
    const mismatchRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ token: rawInviteToken });
    expect(mismatchRes.status).toBe(403);
    expect(mismatchRes.body.error).toBe('INVITE_EMAIL_MISMATCH');

    // Matching user accepts invite -> 200 + verified email
    const acceptRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: rawInviteToken });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.body.team.teamName).toBe('Downtown Clinic');
    expect(acceptRes.body.team.myRole).toBe('Staff');
    expect(acceptRes.body.team.accessState).toBe('ACTIVE');

    expect(dirDb.state.users.get(staffUser.id)?.emailVerifiedAt).not.toBeNull();

    // Idempotent retry for same user returns 200; claim by another user returns 410 INVITE_UNAVAILABLE
    const retryRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: rawInviteToken });
    expect(retryRes.status).toBe(200);

    const claimedByOther = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ token: rawInviteToken });
    expect(claimedByOther.status).toBe(410);
    expect(claimedByOther.body.error).toBe('INVITE_UNAVAILABLE');

    // Expired invite preview returns 410 INVITE_UNAVAILABLE
    const expiredToken = `${teamId}.expiredSecretToken123`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(expiredToken),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    const expiredPreview = await request(app).get(`/v1/invites/${expiredToken}/preview`);
    expect(expiredPreview.status).toBe(410);
    expect(expiredPreview.body.error).toBe('INVITE_UNAVAILABLE');
  });

  it('respects configurable OWNER_COUNTS_AS_SEAT=false (OQ-06) when checking STARTER 5-seat limit', async () => {
    const app = buildApp({ ownerCountsAsSeat: false });
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Seat Config Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);

    const sub = shardState.subscriptions.get(teamId);
    sub.status = 'ACTIVE';
    sub.planTier = 'STARTER'; // 5 non-owner seats

    // Add 4 non-owner members -> 4 occupied seats when owner does not count
    for (let i = 1; i <= 4; i++) {
      await shardPrisma.membership.create({
        data: {
          teamId,
          userId: `extra-member-${i}`,
          role: 'STAFF',
          displayName: `Staff ${i}`,
        },
      });
    }

    const fifthInviteToken = `${teamId}.fifthMemberInvite123`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(fifthInviteToken),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const fifthAccept = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: fifthInviteToken });
    expect(fifthAccept.status).toBe(200);

    // 6th non-owner member hits 5-seat cap -> 409 SEAT_LIMIT_REACHED
    const sixthInviteToken = `${teamId}.sixthMemberInvite123`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(sixthInviteToken),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const sixthAccept = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ token: sixthInviteToken });
    expect(sixthAccept.status).toBe(409);
    expect(sixthAccept.body.error).toBe('SEAT_LIMIT_REACHED');
  });

  it('blocks shift mutations on NO_SUBSCRIPTION and CANCELED teams with 402 TEAM_RESTRICTED while returning role & activeSwapStatus on active shifts', async () => {
    const app = buildApp();
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Bakery Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);

    const start = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const end = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString();

    // NO_SUBSCRIPTION -> 402 TEAM_RESTRICTED
    const unpaidCreate = await request(app)
      .post(`/v1/teams/${teamId}/shifts`)
      .set('Authorization', authHeader(ownerUser.id))
      .send({
        assigneeUserId: ownerUser.id,
        startsAt: start,
        endsAt: end,
        title: 'Morning Prep',
      });
    expect(unpaidCreate.status).toBe(402);
    expect(unpaidCreate.body.error).toBe('TEAM_RESTRICTED');

    // Activate subscription -> shift create succeeds and includes role + activeSwapStatus
    const sub = shardState.subscriptions.get(teamId);
    sub.status = 'ACTIVE';
    sub.planTier = 'STARTER';

    const paidCreate = await request(app)
      .post(`/v1/teams/${teamId}/shifts`)
      .set('Authorization', authHeader(ownerUser.id))
      .send({
        assigneeUserId: ownerUser.id,
        startsAt: start,
        endsAt: end,
        title: 'Morning Prep',
      });
    expect(paidCreate.status).toBe(201);
    expect(paidCreate.body.role).toBe('Owner');

    // Attach pending swap on shard and verify calendar query returns activeSwapStatus
    await shardPrisma.swapRequest.create({
      data: {
        teamId,
        shiftId: paidCreate.body.id,
        requesterUserId: ownerUser.id,
        targetUserId: ownerUser.id,
        status: 'PENDING_MANAGER',
        shiftStartsAt: new Date(start),
        shiftEndsAt: new Date(end),
      },
    });

    const from = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const to = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const listRes = await request(app)
      .get(`/v1/teams/${teamId}/shifts?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .set('Authorization', authHeader(ownerUser.id));

    expect(listRes.status).toBe(200);
    expect(listRes.body.shifts).toHaveLength(1);
    expect(listRes.body.shifts[0].role).toBe('Owner');
    expect(listRes.body.shifts[0].activeSwapStatus).toBe('PENDING_MANAGER');

    // CANCELED -> 402 TEAM_RESTRICTED
    sub.status = 'CANCELED';
    const canceledUpdate = await request(app)
      .patch(`/v1/teams/${teamId}/shifts/${paidCreate.body.id}`)
      .set('Authorization', authHeader(ownerUser.id))
      .send({ version: 1, title: 'Updated Prep' });
    expect(canceledUpdate.status).toBe(402);
    expect(canceledUpdate.body.error).toBe('TEAM_RESTRICTED');
  });

  it('enforces PRD FR-083 plan capacities (Starter 5, Team 15, Business 40) and pending-invite seat helpers', () => {
    expect(
      getSeatLimitForSubscription({ status: 'ACTIVE', planTier: 'STARTER', extraSeats: 0 })
    ).toBe(5);
    expect(
      getSeatLimitForSubscription({ status: 'ACTIVE', planTier: 'TEAM', extraSeats: 3 })
    ).toBe(18);
    expect(
      getSeatLimitForSubscription({ status: 'ACTIVE', planTier: 'BUSINESS', extraSeats: 0 })
    ).toBe(40);
    expect(
      getSeatLimitForSubscription({ status: 'ACTIVE', planTier: 'BUSINESS', extraSeats: 5 })
    ).toBe(45);
    expect(
      getSeatLimitForSubscription({ status: 'RESTRICTED', planTier: 'BUSINESS', extraSeats: 5 })
    ).toBe(0);
    expect(
      getSeatLimitForSubscription({
        status: 'PAST_DUE',
        planTier: 'BUSINESS',
        graceEndsAt: new Date(Date.now() - 1_000),
      })
    ).toBe(0);

    const nowMs = Date.now();
    const pendingCount = countPendingInviteSeats(
      [
        { id: 'inv-current', status: 'PENDING', expiresAt: new Date(nowMs + 60_000) },
        { id: 'inv-active', status: 'PENDING', expiresAt: new Date(nowMs + 60_000) },
        { id: 'inv-expired-ts', status: 'PENDING', expiresAt: new Date(nowMs - 1_000) },
        { id: 'inv-revoked', status: 'REVOKED', expiresAt: new Date(nowMs + 60_000) },
        { id: 'inv-expired-status', status: 'EXPIRED', expiresAt: new Date(nowMs + 60_000) },
      ],
      { nowMs, excludeInviteId: 'inv-current' }
    );
    expect(pendingCount).toBe(1);

    const committedOwnerIncluded = countCommittedSeats({
      memberships: [{ role: 'OWNER' }, { role: 'STAFF' }],
      invites: [{ id: 'inv-active', status: 'PENDING', expiresAt: new Date(nowMs + 60_000) }],
      ownerCountsAsSeat: true,
      nowMs,
    });
    expect(committedOwnerIncluded).toEqual({
      activeSeats: 2,
      pendingInviteSeats: 1,
      totalSeats: 3,
    });

    const committedOwnerExcluded = countCommittedSeats({
      memberships: [{ role: 'OWNER' }, { role: 'STAFF' }],
      invites: [{ id: 'inv-active', status: 'PENDING', expiresAt: new Date(nowMs + 60_000) }],
      ownerCountsAsSeat: false,
      nowMs,
    });
    expect(committedOwnerExcluded).toEqual({
      activeSeats: 1,
      pendingInviteSeats: 1,
      totalSeats: 2,
    });
  });

  it('enforces Business plan 40-seat cap during invitation acceptance', async () => {
    const app = buildApp({ ownerCountsAsSeat: true });
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Business 40 Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);

    const sub = shardState.subscriptions.get(teamId);
    sub.status = 'ACTIVE';
    sub.planTier = 'BUSINESS'; // 40 included seats

    // 1 Owner + 38 Staff = 39 used seats
    for (let i = 1; i <= 38; i++) {
      await shardPrisma.membership.create({
        data: {
          teamId,
          userId: `biz-member-${i}`,
          role: 'STAFF',
          displayName: `Member ${i}`,
        },
      });
    }

    const token40 = `${teamId}.bizInvite40SecretToken`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(token40),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const res40 = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: token40 });
    expect(res40.status).toBe(200);

    // 41st member exceeds Business 40-seat cap -> 409 SEAT_LIMIT_REACHED
    const token41 = `${teamId}.bizInvite41SecretToken`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(token41),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const res41 = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ token: token41 });
    expect(res41.status).toBe(409);
    expect(res41.body.error).toBe('SEAT_LIMIT_REACHED');
  });

  it('reads OWNER_COUNTS_AS_SEAT env config dynamically (default true vs explicit true/false)', async () => {
    delete process.env.OWNER_COUNTS_AS_SEAT;
    const defaultApp = buildApp();
    const createDefault = await request(defaultApp)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Env Default True Team' });
    const defaultTeamId = createDefault.body.team.teamId;
    const defaultShard = getShardForTeam(defaultTeamId);
    const defaultState = getShardStateForTeam(defaultTeamId);
    defaultState.subscriptions.get(defaultTeamId).status = 'ACTIVE';
    defaultState.subscriptions.get(defaultTeamId).planTier = 'STARTER';

    // 1 Owner + 4 Staff = 5 seats consumed under default true
    for (let i = 1; i <= 4; i++) {
      await defaultShard.membership.create({
        data: {
          teamId: defaultTeamId,
          userId: `def-staff-${i}`,
          role: 'STAFF',
          displayName: `Default Staff ${i}`,
        },
      });
    }
    const overflowToken = `${defaultTeamId}.overflowDefaultEnvToken`;
    await defaultShard.invite.create({
      data: {
        teamId: defaultTeamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(overflowToken),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const overflowRes = await request(defaultApp)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: overflowToken });
    expect(overflowRes.status).toBe(409);
    expect(overflowRes.body.error).toBe('SEAT_LIMIT_REACHED');

    // Explicit OWNER_COUNTS_AS_SEAT='false' permits 5th non-owner member (total 6 rows including Owner)
    process.env.OWNER_COUNTS_AS_SEAT = 'false';
    const envFalseApp = buildApp();
    const envFalseRes = await request(envFalseApp)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: overflowToken });
    expect(envFalseRes.status).toBe(200);
  });

  it('accounts for pending non-expired invite reservations without double-counting the accepted invite or counting expired/revoked invites', async () => {
    const app = buildApp({ ownerCountsAsSeat: true });
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Pending Seat Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);

    const sub = shardState.subscriptions.get(teamId);
    sub.status = 'ACTIVE';
    sub.planTier = 'STARTER'; // 5 seats

    // 1 Owner + 2 Staff = 3 active seats
    for (let i = 1; i <= 2; i++) {
      await shardPrisma.membership.create({
        data: {
          teamId,
          userId: `active-staff-${i}`,
          role: 'STAFF',
          displayName: `Active Staff ${i}`,
        },
      });
    }

    // Expired/revoked invites MUST NOT consume seats
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(`${teamId}.stalePendingExpired123`),
        createdByUserId: ownerUser.id,
        status: 'PENDING',
        expiresAt: new Date(Date.now() - 10_000),
      },
    });
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(`${teamId}.revokedReservation123`),
        createdByUserId: ownerUser.id,
        status: 'REVOKED',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    // Two active non-expired pending invites reserve seats #4 and #5
    const pendingHold1 = `${teamId}.pendingHoldOneSecret12`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(pendingHold1),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const pendingHold2 = `${teamId}.pendingHoldTwoSecret12`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(pendingHold2),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    // Accepting a 3rd distinct pending invite while 3 active + 2 other pending = 5 must fail 409 SEAT_LIMIT_REACHED
    const thirdOverflowToken = `${teamId}.thirdOverflowSecret123`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(thirdOverflowToken),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const blockedByReservations = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ token: thirdOverflowToken });
    expect(blockedByReservations.status).toBe(409);
    expect(blockedByReservations.body.error).toBe('SEAT_LIMIT_REACHED');

    // Revoking thirdOverflow and checking pendingHold1 + pendingHold2:
    // Accepting pendingHold1 (3 active + 2 other valid pending = 5 including thirdOverflow; revoke thirdOverflow first)
    for (const inv of shardState.invites.values()) {
      if (inv.tokenHash === hashToken(thirdOverflowToken)) {
        inv.status = 'REVOKED';
      }
    }

    // Now 3 active + pendingHold1 + pendingHold2 = 5 committed seats.
    // pendingHold1 must NOT double-count itself (3 active + 1 other pending = 4 < 5) -> 200
    const acceptHold1 = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: pendingHold1 });
    expect(acceptHold1.status).toBe(200);

    // Accepting pendingHold2 now (4 active + 0 other pending = 4 < 5) -> 200
    const acceptHold2 = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ token: pendingHold2 });
    expect(acceptHold2.status).toBe(200);
  });

  it('rejects expired, revoked, invalid, and OWNER-role invitations cleanly', async () => {
    const app = buildApp();
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Validation Gate Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);

    const sub = shardState.subscriptions.get(teamId);
    sub.status = 'ACTIVE';
    sub.planTier = 'STARTER';

    const expiredPending = `${teamId}.expiredPendingAccept1`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(expiredPending),
        createdByUserId: ownerUser.id,
        status: 'PENDING',
        expiresAt: new Date(Date.now() - 5_000),
      },
    });
    const expiredRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: expiredPending });
    expect(expiredRes.status).toBe(410);
    expect(expiredRes.body.error).toBe('INVITE_UNAVAILABLE');

    const revokedToken = `${teamId}.revokedInviteAccept123`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(revokedToken),
        createdByUserId: ownerUser.id,
        status: 'REVOKED',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const revokedRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: revokedToken });
    expect(revokedRes.status).toBe(410);
    expect(revokedRes.body.error).toBe('INVITE_UNAVAILABLE');

    const ownerInviteToken = `${teamId}.forgedOwnerInvite123`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'OWNER',
        tokenHash: hashToken(ownerInviteToken),
        createdByUserId: ownerUser.id,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const forgedOwnerRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: ownerInviteToken });
    expect(forgedOwnerRes.status).toBe(410);
    expect(forgedOwnerRes.body.error).toBe('INVITE_UNAVAILABLE');

    const unknownRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: `${teamId}.nonExistentSecret999` });
    expect(unknownRes.status).toBe(410);
    expect(unknownRes.body.error).toBe('INVITE_UNAVAILABLE');
  });

  it('serializes concurrent acceptances with Subscription FOR UPDATE locking and prevents exceeding seat cap', async () => {
    const app = buildApp({ ownerCountsAsSeat: true });
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Concurrency Invite Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);

    const sub = shardState.subscriptions.get(teamId);
    sub.status = 'ACTIVE';
    sub.planTier = 'STARTER'; // 5 seats total

    // 1 Owner + 3 Staff = 4 active seats (exactly 1 seat free)
    for (let i = 1; i <= 3; i++) {
      await shardPrisma.membership.create({
        data: {
          teamId,
          userId: `conc-staff-${i}`,
          role: 'STAFF',
          displayName: `Existing Staff ${i}`,
        },
      });
    }

    // Create additional racing users
    const extraUsers: string[] = [staffUser.id, outsiderUser.id];
    for (let i = 3; i <= 5; i++) {
      const u = await dirDb.prisma.user.create({
        data: {
          id: `racer-${i}`,
          email: `racer-${i}@clinic.com`,
          displayName: `Racer ${i}`,
          passwordHash: 'hash',
          emailVerifiedAt: new Date(),
          authEpoch: 0,
        },
      });
      extraUsers.push(u.id);
    }

    const sharedLinkToken = `${teamId}.singleUseRaceLinkSecret123`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(sharedLinkToken),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    const raceResponses = await Promise.all(
      extraUsers.map((uid) =>
        request(app)
          .post('/v1/invites/accept')
          .set('Authorization', authHeader(uid))
          .send({ token: sharedLinkToken })
      )
    );

    const successes = raceResponses.filter((r) => r.status === 200);
    const rejected = raceResponses.filter((r) => r.status === 410);
    expect(successes).toHaveLength(1);
    expect(rejected).toHaveLength(4);

    const finalMembers = await shardPrisma.membership.findMany({ where: { teamId } });
    expect(finalMembers).toHaveLength(5);

    // Verify Subscription row lock was executed via $queryRaw FOR UPDATE
    const subLockCalls = shardState.queryRawCalls.filter(
      (call) => /"Subscription"/.test(call.sql) && /FOR\s+UPDATE/i.test(call.sql)
    );
    expect(subLockCalls.length).toBeGreaterThanOrEqual(extraUsers.length);

    // Winner retrying concurrently (double-tap) receives idempotent 200 without adding a 6th member
    const winnerId = successes[0].body.membership.userId;
    const duplicateConcurrent = await Promise.all([
      request(app)
        .post('/v1/invites/accept')
        .set('Authorization', authHeader(winnerId))
        .send({ token: sharedLinkToken }),
      request(app)
        .post('/v1/invites/accept')
        .set('Authorization', authHeader(winnerId))
        .send({ token: sharedLinkToken }),
    ]);
    expect(duplicateConcurrent.map((r) => r.status)).toEqual([200, 200]);
    const membersAfterRetry = await shardPrisma.membership.findMany({ where: { teamId } });
    expect(membersAfterRetry).toHaveLength(5);
  });

  it('refuses duplicate invite reuse if the user was subsequently removed and isolates invites strictly per team', async () => {
    const app = buildApp();
    const createA = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Team Alpha' });
    const teamA = createA.body.team.teamId;
    const shardA = getShardForTeam(teamA);
    const stateA = getShardStateForTeam(teamA);
    stateA.subscriptions.get(teamA).status = 'ACTIVE';
    stateA.subscriptions.get(teamA).planTier = 'STARTER';

    const createB = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ name: 'Team Beta' });
    const teamB = createB.body.team.teamId;
    const shardB = getShardForTeam(teamB);
    const stateB = getShardStateForTeam(teamB);
    stateB.subscriptions.get(teamB).status = 'ACTIVE';
    stateB.subscriptions.get(teamB).planTier = 'STARTER';

    // Fill Team B completely (1 Owner + 4 Staff + 0 free) -> must NOT affect Team A capacity!
    for (let i = 1; i <= 4; i++) {
      await shardB.membership.create({
        data: {
          teamId: teamB,
          userId: `beta-staff-${i}`,
          role: 'STAFF',
          displayName: `Beta Staff ${i}`,
        },
      });
    }

    const tokenA = `${teamA}.teamASecretToken12345`;
    await shardA.invite.create({
      data: {
        teamId: teamA,
        channel: 'LINK',
        email: null,
        role: 'MANAGER',
        tokenHash: hashToken(tokenA),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    // Tampered cross-team prefix with Team B's ID and Team A's secret fails 410 INVITE_UNAVAILABLE
    const tamperedPrefixRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: `${teamB}.teamASecretToken12345` });
    expect(tamperedPrefixRes.status).toBe(410);
    expect(tamperedPrefixRes.body.error).toBe('INVITE_UNAVAILABLE');

    // Valid Team A accept succeeds despite Team B being full, and leaves Team B inaccessible (404)
    const acceptA = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: tokenA });
    expect(acceptA.status).toBe(200);
    expect(acceptA.body.team.teamId).toBe(teamA);
    expect(acceptA.body.team.myRole).toBe('Manager');

    const teamBProbe = await request(app)
      .get(`/v1/teams/${teamB}/members`)
      .set('Authorization', authHeader(staffUser.id));
    expect(teamBProbe.status).toBe(404);

    // Simulate Owner removing staffUser from Team A; retrying the previously ACCEPTED invite returns 410
    stateA.memberships.delete(`${teamA}:${staffUser.id}`);
    for (const [k, v] of stateA.memberships.entries()) {
      if (v.teamId === teamA && v.userId === staffUser.id) {
        stateA.memberships.delete(k);
      }
    }

    const reuseAfterRemoval = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: tokenA });
    expect(reuseAfterRemoval.status).toBe(410);
    expect(reuseAfterRemoval.body.error).toBe('INVITE_UNAVAILABLE');
  });

  it('preserves subscription gating on expired vs active 3-day PAST_DUE grace and RESTRICTED teams during invite acceptance', async () => {
    const app = buildApp();
    const createRes = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(ownerUser.id))
      .send({ name: 'Grace Policy Team' });
    const teamId = createRes.body.team.teamId;
    const shardPrisma = getShardForTeam(teamId);
    const shardState = getShardStateForTeam(teamId);
    const sub = shardState.subscriptions.get(teamId);

    const tokenExpiredGrace = `${teamId}.expiredGraceInviteToken`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(tokenExpiredGrace),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });

    // Expired 3-day grace rejects acceptance (0 available seats -> 409 SEAT_LIMIT_REACHED)
    sub.status = 'PAST_DUE';
    sub.planTier = 'STARTER';
    sub.graceEndsAt = new Date(Date.now() - 60_000);
    const expiredGraceRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: tokenExpiredGrace });
    expect(expiredGraceRes.status).toBe(409);
    expect(expiredGraceRes.body.error).toBe('SEAT_LIMIT_REACHED');

    // Active grace window (within 3 days) permits acceptance
    sub.graceEndsAt = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    const activeGraceRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(staffUser.id))
      .send({ token: tokenExpiredGrace });
    expect(activeGraceRes.status).toBe(200);
    expect(activeGraceRes.body.team.accessState).toBe('PAST_DUE');

    // Explicitly RESTRICTED team blocks new invite acceptance
    const tokenRestricted = `${teamId}.restrictedTeamInviteToken`;
    await shardPrisma.invite.create({
      data: {
        teamId,
        channel: 'LINK',
        email: null,
        role: 'STAFF',
        tokenHash: hashToken(tokenRestricted),
        createdByUserId: ownerUser.id,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    sub.status = 'RESTRICTED';
    const restrictedRes = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(outsiderUser.id))
      .send({ token: tokenRestricted });
    expect(restrictedRes.status).toBe(409);
    expect(restrictedRes.body.error).toBe('SEAT_LIMIT_REACHED');
  });
});
