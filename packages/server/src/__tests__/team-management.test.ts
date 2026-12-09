import crypto from 'node:crypto';
import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveTeamShard } from '@rota/shared/router';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { InMemoryRateLimiter } from '../middleware/rateLimit.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';
import { hashToken, signAccessToken } from '../modules/auth/token.service.js';
import { createShiftController } from '../modules/shifts/shift.controller.js';
import { ShiftService } from '../modules/shifts/shift.service.js';
import { createTeamsController } from '../modules/teams/teams.controller.js';
import { TeamsService } from '../modules/teams/teams.service.js';
import { createInvitesRouter } from '../routes/invites.js';
import { createLinksRouter } from '../routes/links.js';
import { createShiftsRouter } from '../routes/shifts.js';
import { createTeamsRouter } from '../routes/teams.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';

const JWT_SECRET = 'test-jwt-secret-minimum-32-chars-long-stage-b';

describe('Team Management APIs & Invite Redirects (Stage B)', () => {
  let directoryMock: ReturnType<typeof createInMemoryDirectoryPrisma>;
  let shard0Mock: ReturnType<typeof createInMemoryShardPrisma>;
  let shard1Mock: ReturnType<typeof createInMemoryShardPrisma>;
  let emailDispatcher: MockEmailDispatcher;
  let rateLimiter: InMemoryRateLimiter;

  function shardForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0Mock.prisma : shard1Mock.prisma;
  }

  function shardMockForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0Mock : shard1Mock;
  }

  function buildHarness(options?: {
    ownerCountsAsSeat?: boolean;
    publicBaseUrl?: string;
    nodeEnv?: string;
  }) {
    const authMiddleware = createAuthMiddleware({
      jwtSecret: JWT_SECRET,
      prisma: directoryMock.prisma,
    });
    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: (teamId) => shardForTeam(teamId),
    });
    const teamsService = new TeamsService({
      directoryPrisma: directoryMock.prisma,
      getShardClientForTeam: (teamId) => shardForTeam(teamId),
      getAllShardClients: () => [shard0Mock.prisma, shard1Mock.prisma],
      ownerCountsAsSeat: options?.ownerCountsAsSeat ?? true,
      emailDispatcher,
      publicBaseUrl: options?.publicBaseUrl,
    });
    const teamsController = createTeamsController(teamsService);
    const teamsRouter = createTeamsRouter({
      teamsController,
      authMiddleware,
      teamMiddleware,
      rateLimiter,
    });
    const invitesRouter = createInvitesRouter({
      teamsController,
      authMiddleware,
      rateLimiter,
    });
    const shiftsRouter = createShiftsRouter({
      shiftController: createShiftController(new ShiftService()),
      authMiddleware,
      teamMiddleware,
    });
    const linksRouter = createLinksRouter({ nodeEnv: options?.nodeEnv });

    const app = createApp({
      teamsRouter,
      invitesRouter,
      shiftsRouter,
      linksRouter,
      nodeEnv: options?.nodeEnv ?? 'test',
      trustProxy: options?.nodeEnv === 'production' ? 1 : false,
    });

    return { app, teamsService };
  }

  async function seedUser(params: {
    id?: string;
    email: string;
    displayName: string;
  }) {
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
    planTier?: 'STARTER' | 'TEAM' | 'BUSINESS';
    status?: 'NO_SUBSCRIPTION' | 'ACTIVE' | 'PAST_DUE' | 'CANCELED';
    seatCount?: number;
    graceEndsAt?: Date | null;
    extraMembers?: Array<{
      user: { id: string; displayName: string };
      role: 'MANAGER' | 'STAFF';
    }>;
  }) {
    const teamId = crypto.randomUUID();
    const shard = shardForTeam(teamId);
    const planTier = params.planTier ?? 'STARTER';
    const seatCount =
      params.seatCount ?? (planTier === 'STARTER' ? 5 : planTier === 'TEAM' ? 15 : 40);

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
        planTier,
        seatCount,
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
      where: {
        userId_teamId: {
          userId: params.owner.id,
          teamId,
        },
      },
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
        where: {
          userId_teamId: {
            userId: extra.user.id,
            teamId,
          },
        },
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

  beforeEach(() => {
    directoryMock = createInMemoryDirectoryPrisma();
    shard0Mock = createInMemoryShardPrisma();
    shard1Mock = createInMemoryShardPrisma();
    emailDispatcher = new MockEmailDispatcher();
    rateLimiter = new InMemoryRateLimiter();
  });

  describe('GET /v1/teams/:teamId capacity summary extension', () => {
    it('returns additive seatLimit, seatsUsed, activeSeats, pendingInviteCount, planTier, and ownerCountsAsSeat fields', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const staff = await seedUser({ email: 'staff@rota.test', displayName: 'Sam' });
      const teamId = await seedTeam({
        owner,
        planTier: 'STARTER',
        status: 'ACTIVE',
        extraMembers: [{ user: staff, role: 'STAFF' }],
      });

      const shard = shardForTeam(teamId);
      // 1 valid pending invite + 1 expired pending invite
      await shard.invite.create({
        data: {
          teamId,
          channel: 'LINK',
          role: 'STAFF',
          tokenHash: hashToken(`${teamId}.active`),
          createdByUserId: owner.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 86_400_000),
        },
      });
      await shard.invite.create({
        data: {
          teamId,
          channel: 'LINK',
          role: 'STAFF',
          tokenHash: hashToken(`${teamId}.expired`),
          createdByUserId: owner.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() - 86_400_000),
        },
      });

      const { app } = buildHarness({ ownerCountsAsSeat: true });
      const res = await request(app)
        .get(`/v1/teams/${teamId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(200);
      expect(res.body.team).toMatchObject({
        teamId,
        planTier: 'STARTER',
        memberCount: 2,
        activeSeats: 2,
        pendingInviteCount: 1,
        seatsUsed: 3,
        seatLimit: 5,
        ownerCountsAsSeat: true,
      });

      const { app: appOwnerFree } = buildHarness({ ownerCountsAsSeat: false });
      const resOwnerFree = await request(appOwnerFree)
        .get(`/v1/teams/${teamId}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(resOwnerFree.status).toBe(200);
      expect(resOwnerFree.body.team).toMatchObject({
        memberCount: 2,
        activeSeats: 1,
        pendingInviteCount: 1,
        seatsUsed: 2,
        seatLimit: 5,
        ownerCountsAsSeat: false,
      });
    });
  });

  describe('POST /v1/teams/:teamId/invites', () => {
    it('creates EMAIL invite, stores only hashed token, dispatches email via EmailDispatcher, and supports full fragment accept flow', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia Owner' });
      const candidate = await seedUser({
        email: 'newbie@rota.test',
        displayName: 'Nora Newbie',
      });
      const teamId = await seedTeam({ owner, name: 'Harbor Grill', status: 'ACTIVE' });
      const { app } = buildHarness({ publicBaseUrl: 'https://invite.rota.test' });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({
          channel: 'EMAIL',
          email: 'Newbie@Rota.test',
          role: 'Manager',
        });

      expect(res.status).toBe(201);
      expect(res.body.url).toMatch(new RegExp(`^https://invite\\.rota\\.test/i#${teamId}\\.[A-Za-z0-9_-]{30,}$`));
      expect(res.body.invite).toMatchObject({
        teamId,
        channel: 'EMAIL',
        email: 'newbie@rota.test',
        role: 'Manager',
        status: 'PENDING',
        createdByUserId: owner.id,
      });
      expect(res.body.invite.tokenHash).toBeUndefined();

      const rawToken = res.body.url.split('#')[1];
      const storedInvites = Array.from(shardMockForTeam(teamId).state.invites.values());
      expect(storedInvites).toHaveLength(1);
      expect(storedInvites[0].tokenHash).toBe(hashToken(rawToken));
      expect(storedInvites[0].tokenHash).not.toBe(rawToken);

      expect(emailDispatcher.teamInviteEmails).toHaveLength(1);
      expect(emailDispatcher.teamInviteEmails[0]).toMatchObject({
        email: 'newbie@rota.test',
        teamName: 'Harbor Grill',
        inviterName: 'Olivia Owner',
        role: 'Manager',
        inviteUrl: res.body.url,
        deepLink: `rota://invite/${rawToken}`,
      });

      // End-to-end preview + accept via extracted URL fragment token
      const previewRes = await request(app).get(`/v1/invites/${rawToken}/preview`);
      expect(previewRes.status).toBe(200);
      expect(previewRes.body).toMatchObject({
        teamName: 'Harbor Grill',
        role: 'Manager',
      });
      expect(previewRes.body.teamId).toBeUndefined();

      const acceptRes = await request(app)
        .post('/v1/invites/accept')
        .set('Authorization', `Bearer ${candidate.token}`)
        .send({ token: rawToken });
      expect(acceptRes.status).toBe(200);
      expect(acceptRes.body.membership).toMatchObject({
        userId: candidate.id,
        role: 'Manager',
      });
    });

    it('creates LINK invite without sending email and validates inputs strictly with Zod', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const teamId = await seedTeam({ owner, status: 'ACTIVE' });
      const { app } = buildHarness();

      const okRes = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });

      expect(okRes.status).toBe(201);
      expect(okRes.body.url).toContain(`/i#${teamId}.`);
      expect(okRes.body.invite.channel).toBe('LINK');
      expect(okRes.body.invite.email).toBeNull();
      expect(emailDispatcher.teamInviteEmails).toHaveLength(0);

      // Validation errors
      const ownerRoleRes = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'OWNER' });
      expect(ownerRoleRes.status).toBe(400);
      expect(ownerRoleRes.body.error).toBe('VALIDATION_ERROR');

      const missingEmailRes = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'EMAIL', role: 'STAFF' });
      expect(missingEmailRes.status).toBe(400);

      const linkWithEmailRes = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', email: 'extra@rota.test', role: 'STAFF' });
      expect(linkWithEmailRes.status).toBe(400);
    });

    it('enforces RBAC (Manager/Staff get 403 even on restricted team), tenant isolation (404), and 402 TEAM_RESTRICTED for Owner', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const manager = await seedUser({ email: 'mgr@rota.test', displayName: 'Morgan' });
      const staff = await seedUser({ email: 'staff@rota.test', displayName: 'Sam' });
      const outsider = await seedUser({ email: 'out@rota.test', displayName: 'Owen' });
      const restrictedTeamId = await seedTeam({
        owner,
        status: 'CANCELED',
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: staff, role: 'STAFF' },
        ],
      });

      const { app } = buildHarness();

      for (const caller of [manager, staff]) {
        const res = await request(app)
          .post(`/v1/teams/${restrictedTeamId}/invites`)
          .set('Authorization', `Bearer ${caller.token}`)
          .send({ channel: 'LINK', role: 'STAFF' });
        expect(res.status).toBe(403);
        expect(res.body.error).toBe('FORBIDDEN');
      }

      const outsiderRes = await request(app)
        .post(`/v1/teams/${restrictedTeamId}/invites`)
        .set('Authorization', `Bearer ${outsider.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(outsiderRes.status).toBe(404);
      expect(outsiderRes.body.error).toBe('TEAM_NOT_FOUND');

      const restrictedOwnerRes = await request(app)
        .post(`/v1/teams/${restrictedTeamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(restrictedOwnerRes.status).toBe(402);
      expect(restrictedOwnerRes.body.error).toBe('TEAM_RESTRICTED');
    });

    it('rejects duplicate pending email invites, existing members, and respects OWNER_COUNTS_AS_SEAT in both modes', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const member = await seedUser({ email: 'member@rota.test', displayName: 'Mia' });
      const teamId = await seedTeam({
        owner,
        planTier: 'STARTER', // 5 seats
        status: 'ACTIVE',
        extraMembers: [{ user: member, role: 'STAFF' }],
      });

      const { app } = buildHarness({ ownerCountsAsSeat: true });

      const alreadyMemberRes = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'EMAIL', email: 'MEMBER@rota.test', role: 'STAFF' });
      expect(alreadyMemberRes.status).toBe(409);
      expect(alreadyMemberRes.body.error).toBe('ALREADY_MEMBER');

      const firstInvite = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'EMAIL', email: 'dup@rota.test', role: 'STAFF' });
      expect(firstInvite.status).toBe(201);

      const dupInvite = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'EMAIL', email: 'DUP@rota.test', role: 'MANAGER' });
      expect(dupInvite.status).toBe(409);
      expect(dupInvite.body.error).toBe('DUPLICATE_INVITE');

      // Now committed = 2 active + 1 pending = 3 / 5. Fill 2 more LINK invites -> 5 / 5
      expect(
        (
          await request(app)
            .post(`/v1/teams/${teamId}/invites`)
            .set('Authorization', `Bearer ${owner.token}`)
            .send({ channel: 'LINK', role: 'STAFF' })
        ).status
      ).toBe(201);
      expect(
        (
          await request(app)
            .post(`/v1/teams/${teamId}/invites`)
            .set('Authorization', `Bearer ${owner.token}`)
            .send({ channel: 'LINK', role: 'STAFF' })
        ).status
      ).toBe(201);

      const sixthTrue = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(sixthTrue.status).toBe(409);
      expect(sixthTrue.body.error).toBe('SEAT_LIMIT_REACHED');

      // With OWNER_COUNTS_AS_SEAT=false, Owner does not occupy a seat so 1 more seat is available (4/5 -> 5/5)
      const { app: appOwnerFree } = buildHarness({ ownerCountsAsSeat: false });
      const extraUnderFalse = await request(appOwnerFree)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(extraUnderFalse.status).toBe(201);

      const fullUnderFalse = await request(appOwnerFree)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(fullUnderFalse.status).toBe(409);
      expect(fullUnderFalse.body.error).toBe('SEAT_LIMIT_REACHED');
    });

    it('serializes 10 concurrent invite creations when 1 free seat remains so exactly 1 succeeds (AC-TEAM-2)', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const m1 = await seedUser({ email: 'm1@rota.test', displayName: 'M1' });
      const m2 = await seedUser({ email: 'm2@rota.test', displayName: 'M2' });
      const m3 = await seedUser({ email: 'm3@rota.test', displayName: 'M3' });
      const teamId = await seedTeam({
        owner,
        planTier: 'STARTER', // 5 seats, 4 active members -> 1 free seat
        status: 'ACTIVE',
        extraMembers: [
          { user: m1, role: 'STAFF' },
          { user: m2, role: 'MANAGER' },
          { user: m3, role: 'STAFF' },
        ],
      });

      const { app } = buildHarness({ ownerCountsAsSeat: true });

      const responses = await Promise.all(
        Array.from({ length: 10 }, () =>
          request(app)
            .post(`/v1/teams/${teamId}/invites`)
            .set('Authorization', `Bearer ${owner.token}`)
            .send({ channel: 'LINK', role: 'STAFF' })
        )
      );

      const created = responses.filter((r) => r.status === 201);
      const seatFull = responses.filter(
        (r) => r.status === 409 && r.body.error === 'SEAT_LIMIT_REACHED'
      );
      expect(created).toHaveLength(1);
      expect(seatFull).toHaveLength(9);
    });

    it('enforces per-user (20/hr) and per-team (50/day) rate limits on POST /invites', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const owner2 = await seedUser({ email: 'owner2@rota.test', displayName: 'Omar' });
      const team1 = await seedTeam({ owner, planTier: 'BUSINESS', status: 'ACTIVE' });
      const team2 = await seedTeam({ owner, planTier: 'BUSINESS', status: 'ACTIVE' });
      const sharedTeam = await seedTeam({
        owner: owner2,
        planTier: 'BUSINESS',
        status: 'ACTIVE',
      });

      const { app } = buildHarness();

      // Owner hits 20/hr user limit across team1 and team2
      for (let i = 0; i < 20; i++) {
        const res = await request(app)
          .post(`/v1/teams/${i % 2 === 0 ? team1 : team2}/invites`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ channel: 'LINK', role: 'STAFF' });
        expect(res.status).toBe(201);
      }

      const userLimited = await request(app)
        .post(`/v1/teams/${team1}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(userLimited.status).toBe(429);
      expect(userLimited.body.error).toBe('TOO_MANY_REQUESTS');

      // Seed team bucket to 49 consumed slots in 24h for owner2's sharedTeam, then verify 50th ok and 51st hits 429 team limit
      for (let i = 0; i < 49; i++) {
        await rateLimiter.consume(`invites:create:team:${sharedTeam}`, 50, 86400);
      }

      const fiftieth = await request(app)
        .post(`/v1/teams/${sharedTeam}/invites`)
        .set('Authorization', `Bearer ${owner2.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(fiftieth.status).toBe(201);

      const teamLimited = await request(app)
        .post(`/v1/teams/${sharedTeam}/invites`)
        .set('Authorization', `Bearer ${owner2.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(teamLimited.status).toBe(429);
      expect(teamLimited.body.error).toBe('TOO_MANY_REQUESTS');
    });

    it('enforces FR-094a immediate seat capacity capping when a scheduled downgrade is pending and restores capacity upon cancellation', async () => {
      const owner = await seedUser({ email: 'owner-downgrade@rota.test', displayName: 'Olivia Downgrade' });
      const m1 = await seedUser({ email: 'm1-dg@rota.test', displayName: 'M1' });
      const m2 = await seedUser({ email: 'm2-dg@rota.test', displayName: 'M2' });
      const m3 = await seedUser({ email: 'm3-dg@rota.test', displayName: 'M3' });
      const m4 = await seedUser({ email: 'm4-dg@rota.test', displayName: 'M4' });

      const teamId = await seedTeam({
        owner,
        planTier: 'TEAM', // 15 seats
        status: 'ACTIVE',
        extraMembers: [
          { user: m1, role: 'STAFF' },
          { user: m2, role: 'STAFF' },
          { user: m3, role: 'STAFF' },
          { user: m4, role: 'STAFF' },
        ],
      });

      // 5 committed members (Owner + 4 staff).
      // Now attach a pending downgrade to STARTER (limit 5)
      const shard = shardForTeam(teamId);
      const sub = await shard.subscription.findUnique({ where: { teamId } });
      expect(sub).toBeDefined();

      await shard.subscription.update({
        where: { id: sub!.id },
        data: {
          pendingPlanTier: 'STARTER',
          pendingExtraSeats: 0,
          pendingEffectiveAt: new Date(Date.now() + 86400000 * 14),
        },
      });

      const { app } = buildHarness({ ownerCountsAsSeat: true });

      // With pending STARTER (5 seats), committed seats = 5. Creating a 6th invite must be rejected with 409 SEAT_LIMIT_REACHED
      const blockedInvite = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(blockedInvite.status).toBe(409);
      expect(blockedInvite.body.error).toBe('SEAT_LIMIT_REACHED');

      // Now cancel the scheduled downgrade (clear pending fields)
      await shard.subscription.update({
        where: { id: sub!.id },
        data: {
          pendingPlanTier: null,
          pendingExtraSeats: null,
          pendingEffectiveAt: null,
        },
      });

      // With downgrade cancelled, capacity restores to 15. The 6th invite must now succeed (201)
      const successInvite = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(successInvite.status).toBe(201);
    });

    it('enforces PRD Section 10.4 Owner-only invite creation and member role updates on ACTIVE teams (Manager/Staff receive 403 Forbidden)', async () => {
      const owner = await seedUser({ email: 'owner-sec10@rota.test', displayName: 'Owner Sec10' });
      const manager = await seedUser({ email: 'mgr-sec10@rota.test', displayName: 'Mgr Sec10' });
      const staff = await seedUser({ email: 'staff-sec10@rota.test', displayName: 'Staff Sec10' });
      const teamId = await seedTeam({
        owner,
        status: 'ACTIVE',
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: staff, role: 'STAFF' },
        ],
      });

      const { app } = buildHarness();

      // Manager attempting to create invite -> 403 FORBIDDEN
      const mgrInvite = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(mgrInvite.status).toBe(403);
      expect(mgrInvite.body.error).toBe('FORBIDDEN');

      // Staff attempting to create invite -> 403 FORBIDDEN
      const staffInvite = await request(app)
        .post(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${staff.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(staffInvite.status).toBe(403);
      expect(staffInvite.body.error).toBe('FORBIDDEN');

      // Staff attempting to update member role -> 403 FORBIDDEN
      const staffRoleUpdate = await request(app)
        .patch(`/v1/teams/${teamId}/members/${manager.id}`)
        .set('Authorization', `Bearer ${staff.token}`)
        .send({ role: 'STAFF' });
      expect(staffRoleUpdate.status).toBe(403);
      expect(staffRoleUpdate.body.error).toBe('FORBIDDEN');
    });
  });

  describe('GET /v1/teams/:teamId/invites & DELETE /v1/teams/:teamId/invites/:inviteId', () => {
    it('lists invites with expiry normalization and status filter, and blocks non-Owners', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const manager = await seedUser({ email: 'mgr@rota.test', displayName: 'Morgan' });
      const staff = await seedUser({ email: 'staff@rota.test', displayName: 'Sam' });
      const teamId = await seedTeam({
        owner,
        status: 'CANCELED', // Also proves Owner can inspect & revoke even while RESTRICTED
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: staff, role: 'STAFF' },
        ],
      });

      const shard = shardForTeam(teamId);
      const pendingInvite = await shard.invite.create({
        data: {
          teamId,
          channel: 'EMAIL',
          email: 'p@rota.test',
          role: 'STAFF',
          tokenHash: hashToken(`${teamId}.pending`),
          createdByUserId: owner.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + 86_400_000),
          createdAt: new Date(Date.now() - 1_000),
        },
      });
      const overdueInvite = await shard.invite.create({
        data: {
          teamId,
          channel: 'LINK',
          role: 'MANAGER',
          tokenHash: hashToken(`${teamId}.overdue`),
          createdByUserId: owner.id,
          status: 'PENDING',
          expiresAt: new Date(Date.now() - 60_000),
          createdAt: new Date(Date.now() - 2_000),
        },
      });
      await shard.invite.create({
        data: {
          teamId,
          channel: 'LINK',
          role: 'STAFF',
          tokenHash: hashToken(`${teamId}.revoked`),
          createdByUserId: owner.id,
          status: 'REVOKED',
          expiresAt: new Date(Date.now() + 86_400_000),
          createdAt: new Date(Date.now() - 3_000),
        },
      });

      const { app } = buildHarness();

      expect(
        (
          await request(app)
            .get(`/v1/teams/${teamId}/invites`)
            .set('Authorization', `Bearer ${manager.token}`)
        ).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .get(`/v1/teams/${teamId}/invites`)
            .set('Authorization', `Bearer ${staff.token}`)
        ).status
      ).toBe(403);

      const allRes = await request(app)
        .get(`/v1/teams/${teamId}/invites`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(allRes.status).toBe(200);
      expect(allRes.body.invites).toHaveLength(3);
      expect(allRes.body.invites[0].id).toBe(pendingInvite.id);
      expect(allRes.body.invites.every((i: any) => i.tokenHash === undefined)).toBe(true);

      const expiredRes = await request(app)
        .get(`/v1/teams/${teamId}/invites?status=EXPIRED`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(expiredRes.status).toBe(200);
      expect(expiredRes.body.invites).toHaveLength(1);
      expect(expiredRes.body.invites[0]).toMatchObject({
        id: overdueInvite.id,
        status: 'EXPIRED',
        role: 'Manager',
      });
    });

    it('revokes pending invite cleanly, frees seat immediately, handles idempotent revoke & cross-team 404, and fails closed while RESTRICTED', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const candidate = await seedUser({ email: 'cand@rota.test', displayName: 'Casey' });
      const otherOwner = await seedUser({ email: 'other@rota.test', displayName: 'Omar' });

      const activeTeam = await seedTeam({
        owner,
        planTier: 'STARTER',
        status: 'ACTIVE',
      });
      const otherTeam = await seedTeam({
        owner: otherOwner,
        planTier: 'STARTER',
        status: 'ACTIVE',
      });

      const { app } = buildHarness();

      // Create 4 invites on activeTeam (1 owner + 4 invites = 5/5)
      const createdUrls: string[] = [];
      const createdIds: string[] = [];
      for (let i = 0; i < 4; i++) {
        const res = await request(app)
          .post(`/v1/teams/${activeTeam}/invites`)
          .set('Authorization', `Bearer ${owner.token}`)
          .send({ channel: 'LINK', role: 'STAFF' });
        expect(res.status).toBe(201);
        createdUrls.push(res.body.url);
        createdIds.push(res.body.invite.id);
      }

      // Cross-team revoke MUST return 404 INVITE_NOT_FOUND (T-ISO-08)
      const crossTeamRes = await request(app)
        .delete(`/v1/teams/${otherTeam}/invites/${createdIds[0]}`)
        .set('Authorization', `Bearer ${otherOwner.token}`);
      expect(crossTeamRes.status).toBe(404);
      expect(crossTeamRes.body.error).toBe('INVITE_NOT_FOUND');

      // Revoke first invite -> 204 & frees 1 seat immediately
      const revokeRes = await request(app)
        .delete(`/v1/teams/${activeTeam}/invites/${createdIds[0]}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(revokeRes.status).toBe(204);

      // Idempotent repeat revoke -> 204
      const repeatRes = await request(app)
        .delete(`/v1/teams/${activeTeam}/invites/${createdIds[0]}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(repeatRes.status).toBe(204);

      // Revoked token cannot be accepted
      const revokedToken = createdUrls[0].split('#')[1];
      const acceptRevoked = await request(app)
        .post('/v1/invites/accept')
        .set('Authorization', `Bearer ${candidate.token}`)
        .send({ token: revokedToken });
      expect(acceptRevoked.status).toBe(410);
      expect(acceptRevoked.body.error).toBe('INVITE_UNAVAILABLE');

      // New invite now fits into freed 5th seat
      const replacementInvite = await request(app)
        .post(`/v1/teams/${activeTeam}/invites`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ channel: 'LINK', role: 'STAFF' });
      expect(replacementInvite.status).toBe(201);

      // Accept replacement invite -> cannot revoke ACCEPTED invite (409 INVITE_ALREADY_ACCEPTED)
      const acceptOk = await request(app)
        .post('/v1/invites/accept')
        .set('Authorization', `Bearer ${candidate.token}`)
        .send({ token: replacementInvite.body.url.split('#')[1] });
      expect(acceptOk.status).toBe(200);

      const revokeAccepted = await request(app)
        .delete(`/v1/teams/${activeTeam}/invites/${replacementInvite.body.invite.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(revokeAccepted.status).toBe(409);
      expect(revokeAccepted.body.error).toBe('INVITE_ALREADY_ACCEPTED');

      // BUG-036: restricted mode is read-only for every role, including invite revocation.
      const sub = shardMockForTeam(activeTeam).state.subscriptions.get(activeTeam);
      sub.status = 'CANCELED';
      const revokeWhileRestricted = await request(app)
        .delete(`/v1/teams/${activeTeam}/invites/${createdIds[1]}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(revokeWhileRestricted.status).toBe(402);
      expect(revokeWhileRestricted.body.error).toBe('TEAM_RESTRICTED');

      // Restoring ACTIVE access re-enables revocation.
      sub.status = 'ACTIVE';
      const revokeAfterRecovery = await request(app)
        .delete(`/v1/teams/${activeTeam}/invites/${createdIds[1]}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(revokeAfterRecovery.status).toBe(204);
    });
  });

  describe('PATCH /v1/teams/:teamId/members/:userId', () => {
    it('promotes/demotes between Manager and Staff, syncs Shard & Directory, takes immediate effect (FR-037), and guards Owner/Restricted', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const manager = await seedUser({ email: 'mgr@rota.test', displayName: 'Morgan' });
      const staff = await seedUser({ email: 'staff@rota.test', displayName: 'Sam' });
      const teamId = await seedTeam({
        owner,
        status: 'ACTIVE',
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: staff, role: 'STAFF' },
        ],
      });

      const { app } = buildHarness();

      // Manager cannot change roles -> 403
      const mgrAttempt = await request(app)
        .patch(`/v1/teams/${teamId}/members/${staff.id}`)
        .set('Authorization', `Bearer ${manager.token}`)
        .send({ role: 'MANAGER' });
      expect(mgrAttempt.status).toBe(403);

      // Cannot set role to OWNER -> 400 VALIDATION_ERROR
      const ownerRoleInput = await request(app)
        .patch(`/v1/teams/${teamId}/members/${staff.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'OWNER' });
      expect(ownerRoleInput.status).toBe(400);
      expect(ownerRoleInput.body.error).toBe('VALIDATION_ERROR');

      // Cannot change Owner's own role -> 409 CANNOT_CHANGE_OWNER
      const targetOwnerRes = await request(app)
        .patch(`/v1/teams/${teamId}/members/${owner.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'MANAGER' });
      expect(targetOwnerRes.status).toBe(409);
      expect(targetOwnerRes.body.error).toBe('CANNOT_CHANGE_OWNER');

      // Promote Staff -> Manager
      const promoteRes = await request(app)
        .patch(`/v1/teams/${teamId}/members/${staff.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'MANAGER' });
      expect(promoteRes.status).toBe(200);
      expect(promoteRes.body.member).toMatchObject({
        userId: staff.id,
        displayName: 'Sam',
        role: 'Manager',
      });

      // Verify both Shard Membership and Directory UserTeam are updated
      expect(
        shardMockForTeam(teamId).state.memberships.get(`${teamId}:${staff.id}`).role
      ).toBe('MANAGER');
      expect(
        directoryMock.state.userTeams.get(`${staff.id}:${teamId}`).role
      ).toBe('MANAGER');

      // Immediate effect on next request (FR-037): newly promoted Sam can create a shift!
      const start = new Date(Date.now() + 3_600_000).toISOString();
      const end = new Date(Date.now() + 7_200_000).toISOString();
      const createShiftRes = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${staff.token}`)
        .send({
          assigneeUserId: staff.id,
          startsAt: start,
          endsAt: end,
          title: 'Evening Bar',
        });
      expect(createShiftRes.status).toBe(201);

      // Demote Sam back -> Staff; next shift creation attempt fails immediately with 403
      const demoteRes = await request(app)
        .patch(`/v1/teams/${teamId}/members/${staff.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'Staff' });
      expect(demoteRes.status).toBe(200);
      expect(demoteRes.body.member.role).toBe('Staff');

      const deniedShiftRes = await request(app)
        .post(`/v1/teams/${teamId}/shifts`)
        .set('Authorization', `Bearer ${staff.token}`)
        .send({
          assigneeUserId: staff.id,
          startsAt: new Date(Date.now() + 10_800_000).toISOString(),
          endsAt: new Date(Date.now() + 14_400_000).toISOString(),
          title: 'Denied Shift',
        });
      expect(deniedShiftRes.status).toBe(403);

      // Restricted team blocks Owner from updating roles -> 402 TEAM_RESTRICTED
      shardMockForTeam(teamId).state.subscriptions.get(teamId).status = 'CANCELED';
      const restrictedRes = await request(app)
        .patch(`/v1/teams/${teamId}/members/${manager.id}`)
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ role: 'STAFF' });
      expect(restrictedRes.status).toBe(402);
      expect(restrictedRes.body.error).toBe('TEAM_RESTRICTED');
    });
  });

  describe('DELETE /v1/teams/:teamId/members/:userId', () => {
    it('blocks removal with 409 MEMBER_HAS_UPCOMING_SHIFTS and returns structured upcomingShifts when future or ongoing shifts exist', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const staff = await seedUser({ email: 'staff@rota.test', displayName: 'Sam' });
      const teamId = await seedTeam({
        owner,
        status: 'ACTIVE',
        extraMembers: [{ user: staff, role: 'STAFF' }],
      });

      const shard = shardForTeam(teamId);
      const laterShift = await shard.shift.create({
        data: {
          teamId,
          assigneeUserId: staff.id,
          startsAt: new Date(Date.now() + 7_200_000),
          endsAt: new Date(Date.now() + 14_400_000),
          title: 'Closing Shift',
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });
      const ongoingShift = await shard.shift.create({
        data: {
          teamId,
          assigneeUserId: staff.id,
          startsAt: new Date(Date.now() - 1_800_000),
          endsAt: new Date(Date.now() + 1_800_000),
          title: 'Ongoing Shift',
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });
      // Past shift & soft-deleted future shift should NOT appear
      await shard.shift.create({
        data: {
          teamId,
          assigneeUserId: staff.id,
          startsAt: new Date(Date.now() - 10_000_000),
          endsAt: new Date(Date.now() - 5_000_000),
          title: 'Old Shift',
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });
      await shard.shift.create({
        data: {
          teamId,
          assigneeUserId: staff.id,
          startsAt: new Date(Date.now() + 20_000_000),
          endsAt: new Date(Date.now() + 25_000_000),
          title: 'Deleted Shift',
          deletedAt: new Date(),
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });

      const { app } = buildHarness();
      const res = await request(app)
        .delete(`/v1/teams/${teamId}/members/${staff.id}`)
        .set('Authorization', `Bearer ${owner.token}`);

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('MEMBER_HAS_UPCOMING_SHIFTS');
      expect(res.body.details.upcomingShifts).toHaveLength(2);
      expect(res.body.details.upcomingShifts[0]).toMatchObject({
        id: ongoingShift.id,
        title: 'Ongoing Shift',
      });
      expect(res.body.details.upcomingShifts[1]).toMatchObject({
        id: laterShift.id,
        title: 'Closing Shift',
      });
    });

    it('cancels active swaps involving removed member, writes SWAP_CANCELLED activity records, frees seat, and revokes team access immediately', async () => {
      const owner = await seedUser({ email: 'owner@rota.test', displayName: 'Olivia' });
      const manager = await seedUser({ email: 'mgr@rota.test', displayName: 'Morgan' });
      const departing = await seedUser({ email: 'dep@rota.test', displayName: 'Devon' });
      const colleague = await seedUser({ email: 'col@rota.test', displayName: 'Chloe' });
      const teamId = await seedTeam({
        owner,
        planTier: 'STARTER',
        status: 'ACTIVE',
        extraMembers: [
          { user: manager, role: 'MANAGER' },
          { user: departing, role: 'STAFF' },
          { user: colleague, role: 'STAFF' },
        ],
      });

      const shard = shardForTeam(teamId);
      // Only a past shift for departing member, plus active shift for colleague
      const pastShift = await shard.shift.create({
        data: {
          teamId,
          assigneeUserId: departing.id,
          startsAt: new Date(Date.now() - 86_400_000),
          endsAt: new Date(Date.now() - 72_000_000),
          title: 'Completed Shift',
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });
      const colleagueShift = await shard.shift.create({
        data: {
          teamId,
          assigneeUserId: colleague.id,
          startsAt: new Date(Date.now() + 86_400_000),
          endsAt: new Date(Date.now() + 100_000_000),
          title: 'Colleague Future Shift',
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });
      const managerShift = await shard.shift.create({
        data: {
          teamId,
          assigneeUserId: manager.id,
          startsAt: new Date(Date.now() + 172_800_000),
          endsAt: new Date(Date.now() + 187_200_000),
          title: 'Manager Future Shift',
          createdByUserId: owner.id,
          updatedByUserId: owner.id,
        },
      });

      // Swap 1: departing is requester (PENDING_COLLEAGUE)
      const swapAsRequester = await shard.swapRequest.create({
        data: {
          teamId,
          shiftId: managerShift.id,
          requesterUserId: departing.id,
          targetUserId: colleague.id,
          status: 'PENDING_COLLEAGUE',
          shiftStartsAt: managerShift.startsAt,
          shiftEndsAt: managerShift.endsAt,
          shiftTitle: managerShift.title,
        },
      });
      // Swap 2: departing is target (PENDING_MANAGER)
      const swapAsTarget = await shard.swapRequest.create({
        data: {
          teamId,
          shiftId: colleagueShift.id,
          requesterUserId: colleague.id,
          targetUserId: departing.id,
          status: 'PENDING_MANAGER',
          shiftStartsAt: colleagueShift.startsAt,
          shiftEndsAt: colleagueShift.endsAt,
          shiftTitle: colleagueShift.title,
        },
      });
      // Swap 3: unrelated APPROVED swap should remain untouched
      const approvedSwap = await shard.swapRequest.create({
        data: {
          teamId,
          shiftId: pastShift.id,
          requesterUserId: colleague.id,
          targetUserId: manager.id,
          status: 'APPROVED',
          shiftStartsAt: pastShift.startsAt,
          shiftEndsAt: pastShift.endsAt,
          shiftTitle: pastShift.title,
        },
      });

      const { app } = buildHarness();

      // Manager forbidden, Owner cannot remove self
      expect(
        (
          await request(app)
            .delete(`/v1/teams/${teamId}/members/${departing.id}`)
            .set('Authorization', `Bearer ${manager.token}`)
        ).status
      ).toBe(403);
      const selfOwnerRes = await request(app)
        .delete(`/v1/teams/${teamId}/members/${owner.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(selfOwnerRes.status).toBe(409);
      expect(selfOwnerRes.body.error).toBe('CANNOT_REMOVE_OWNER');

      // Remove departing staff
      const removeRes = await request(app)
        .delete(`/v1/teams/${teamId}/members/${departing.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(removeRes.status).toBe(204);

      // Both active swaps cancelled + unrelated APPROVED swap untouched
      const swapsMap = shardMockForTeam(teamId).state.swapRequests;
      expect(swapsMap.get(swapAsRequester.id)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'Member removed from team',
      });
      expect(swapsMap.get(swapAsTarget.id)).toMatchObject({
        status: 'CANCELLED',
        cancelReason: 'Member removed from team',
      });
      expect(swapsMap.get(approvedSwap.id).status).toBe('APPROVED');

      // Two SWAP_CANCELLED activity records created
      const activities = Array.from(
        shardMockForTeam(teamId).state.activityRecords.values()
      );
      const cancelActivities = activities.filter((a) => a.type === 'SWAP_CANCELLED');
      expect(cancelActivities).toHaveLength(2);
      expect(cancelActivities.map((a) => a.swapRequestId).sort()).toEqual(
        [swapAsRequester.id, swapAsTarget.id].sort()
      );

      // Shard membership and Directory UserTeam removed; seat count decreased from 4 to 3
      expect(
        shardMockForTeam(teamId).state.memberships.get(`${teamId}:${departing.id}`)
      ).toBeUndefined();
      expect(
        directoryMock.state.userTeams.get(`${departing.id}:${teamId}`)
      ).toBeUndefined();

      // Departing member loses access immediately on next request
      const lostAccessRes = await request(app)
        .get(`/v1/teams/${teamId}`)
        .set('Authorization', `Bearer ${departing.token}`);
      expect(lostAccessRes.status).toBe(404);
      expect(lostAccessRes.body.error).toBe('TEAM_NOT_FOUND');

      const teamSummaryRes = await request(app)
        .get(`/v1/teams/${teamId}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(teamSummaryRes.status).toBe(200);
      expect(teamSummaryRes.body.team.seatsUsed).toBe(3);

      // Removing missing member returns 404 NOT_FOUND
      const missingRes = await request(app)
        .delete(`/v1/teams/${teamId}/members/${departing.id}`)
        .set('Authorization', `Bearer ${owner.token}`);
      expect(missingRes.status).toBe(404);
      expect(missingRes.body.error).toBe('NOT_FOUND');
    });
  });

  describe('Public invitation redirect routes (/i, /i/:token, /i/redirect.js)', () => {
    it('serves hardened HTML + external JS without inline scripts, validates tokens, and prevents XSS reflection', async () => {
      const { app } = buildHarness();

      const rootRes = await request(app).get('/i');
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers['content-type']).toContain('text/html');
      expect(rootRes.headers['cache-control']).toBe('no-store');
      expect(rootRes.headers['referrer-policy']).toBe('no-referrer');
      expect(rootRes.headers['x-content-type-options']).toBe('nosniff');
      expect(rootRes.text).toContain('Open Rota');
      expect(rootRes.text).toContain('Install the Rota app');
      expect(rootRes.text).toContain('src="/i/redirect.js"');
      expect(rootRes.text).not.toMatch(/<script>[\s\S]*<\/script>/i);

      const jsRes = await request(app).get('/i/redirect.js');
      expect(jsRes.status).toBe(200);
      expect(jsRes.headers['content-type']).toContain('javascript');
      expect(jsRes.headers['cache-control']).toBe('no-store');
      expect(jsRes.headers['referrer-policy']).toBe('no-referrer');
      expect(jsRes.text).toContain('rota://invite/');
      expect(jsRes.text).not.toContain('innerHTML');

      const sampleToken = `${crypto.randomUUID()}.abcDEF_123-xyz`;
      const tokenRes = await request(app).get(`/i/${sampleToken}`);
      expect(tokenRes.status).toBe(200);
      expect(tokenRes.headers['cache-control']).toBe('no-store');
      expect(tokenRes.headers['referrer-policy']).toBe('no-referrer');
      expect(tokenRes.text).toContain(`href="rota://invite/${sampleToken}"`);

      // XSS attempts rejected cleanly without reflection
      const xssEncoded = await request(app).get('/i/%3Cscript%3Ealert(1)%3C%2Fscript%3E');
      expect(xssEncoded.status).toBe(400);
      expect(xssEncoded.text).not.toContain('alert(1)');
      expect(xssEncoded.text).not.toContain('<script>');

      const xssPath = await request(app).get('/i/<script>alert(1)</script>');
      expect(xssPath.status).toBe(400);
      expect(xssPath.text).not.toContain('alert(1)');
    });

    it('rejects plain HTTP /i/:token requests with 403 HTTPS_REQUIRED and allows HTTPS in production mode', async () => {
      const { app } = buildHarness({ nodeEnv: 'production' });
      const sampleToken = `${crypto.randomUUID()}.secure_token_123`;

      const httpRes = await request(app)
        .get(`/i/${sampleToken}`)
        .set('Host', 'rota.app')
        .set('X-Forwarded-Proto', 'http');
      expect(httpRes.status).toBe(403);
      expect(httpRes.body.error).toBe('HTTPS_REQUIRED');

      const httpsRes = await request(app)
        .get(`/i/${sampleToken}`)
        .set('Host', 'rota.app')
        .set('X-Forwarded-Proto', 'https');
      expect(httpsRes.status).toBe(200);
      expect(httpsRes.text).toContain(`href="rota://invite/${sampleToken}"`);
      expect(httpsRes.headers['content-security-policy']).toContain('upgrade-insecure-requests');
    });

    it('omits upgrade-insecure-requests in development while preserving strict CSP and script-src-attr none', async () => {
      const { app } = buildHarness({ nodeEnv: 'development' });

      const devRootRes = await request(app).get('/i');
      expect(devRootRes.status).toBe(200);
      const csp = devRootRes.headers['content-security-policy'];
      expect(csp).toBeDefined();
      expect(csp).not.toContain('upgrade-insecure-requests');
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("script-src-attr 'none'");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'self'");

      const devJsRes = await request(app).get('/i/redirect.js');
      expect(devJsRes.status).toBe(200);
      expect(devJsRes.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');
      expect(devJsRes.headers['content-security-policy']).toContain("script-src 'self'");
    });
  });
});

