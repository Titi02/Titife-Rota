import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { resolveTeamShard } from '@rota/shared/router';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { TeamsService } from '../modules/teams/teams.service.js';
import { createTeamsController } from '../modules/teams/teams.controller.js';
import { createMeRouter } from '../routes/me.js';
import { createTeamsRouter } from '../routes/teams.js';
import { createInvitesRouter } from '../routes/invites.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import { InMemoryRateLimiter } from '../middleware/rateLimit.middleware.js';

describe('Google Profile Completion (Option A)', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const dirDb = createInMemoryDirectoryPrisma();
  const shard0 = createInMemoryShardPrisma();
  const shard1 = createInMemoryShardPrisma();

  function getShardForTeam(teamId: string) {
    return resolveTeamShard(teamId) === 0 ? shard0.prisma : shard1.prisma;
  }

  function buildApp() {
    const authMiddleware = createAuthMiddleware({ jwtSecret, prisma: dirDb.prisma });
    const teamsService = new TeamsService({
      directoryPrisma: dirDb.prisma,
      getShardClientForTeam: getShardForTeam,
      getAllShardClients: () => [shard0.prisma, shard1.prisma],
    });
    const teamsController = createTeamsController(teamsService);
    return createApp({
      meRouter: createMeRouter({ teamsController, authMiddleware }),
      teamsRouter: createTeamsRouter({
        teamsController,
        authMiddleware,
      }),
      invitesRouter: createInvitesRouter({
        teamsController,
        authMiddleware,
        rateLimiter: new InMemoryRateLimiter(),
      }),
    });
  }

  function authHeader(userId: string) {
    const token = signAccessToken({ sub: userId, sid: 'fam-1', epoch: 0 }, jwtSecret);
    return `Bearer ${token}`;
  }

  async function createIncompleteGoogleUser() {
    return dirDb.prisma.user.create({
      data: {
        id: `google-incomplete-${Math.random().toString(36).slice(2, 8)}`,
        email: 'new.google@example.com',
        displayName: '',
        passwordHash: null,
        googleSub: `google-sub-${Math.random().toString(36).slice(2, 8)}`,
        emailVerifiedAt: new Date(),
        authEpoch: 0,
        profileCompletedAt: null,
      },
    });
  }

  beforeEach(() => {
    dirDb.reset();
    shard0.reset();
    shard1.reset();
  });

  it('completes a profile and persists the combined name as displayName', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();

    const res = await request(app)
      .patch('/v1/me/profile')
      .set('Authorization', authHeader(user.id))
      .send({ firstName: '  Ada  ', lastName: 'Lovelace' });

    expect(res.status).toBe(200);
    expect(res.body.user.displayName).toBe('Ada Lovelace');
    expect(res.body.user.profileComplete).toBe(true);

    const stored = dirDb.state.users.get(user.id);
    expect(stored.displayName).toBe('Ada Lovelace');
    expect(stored.profileCompletedAt).not.toBeNull();
  });

  it('is idempotent and never overwrites an already confirmed name', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();

    const first = await request(app)
      .patch('/v1/me/profile')
      .set('Authorization', authHeader(user.id))
      .send({ firstName: 'Grace', lastName: 'Hopper' });
    expect(first.status).toBe(200);
    expect(first.body.user.displayName).toBe('Grace Hopper');

    const second = await request(app)
      .patch('/v1/me/profile')
      .set('Authorization', authHeader(user.id))
      .send({ firstName: 'Imposter', lastName: 'Name' });
    expect(second.status).toBe(200);
    expect(second.body.user.displayName).toBe('Grace Hopper');

    expect(dirDb.state.users.get(user.id).displayName).toBe('Grace Hopper');
  });

  it('never overwrites a confirmed name under concurrent submissions', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();

    const [a, b] = await Promise.all([
      request(app)
        .patch('/v1/me/profile')
        .set('Authorization', authHeader(user.id))
        .send({ firstName: 'Ada', lastName: 'Lovelace' }),
      request(app)
        .patch('/v1/me/profile')
        .set('Authorization', authHeader(user.id))
        .send({ firstName: 'Grace', lastName: 'Hopper' }),
    ]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.body.user.displayName).toBe(b.body.user.displayName);

    const stored = dirDb.state.users.get(user.id);
    expect(stored.profileCompletedAt).not.toBeNull();
    expect(['Ada Lovelace', 'Grace Hopper']).toContain(stored.displayName);
  });

  it('rejects empty, whitespace-only, and over-length names', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();
    const auth = authHeader(user.id);

    const empty = await request(app)
      .patch('/v1/me/profile')
      .set('Authorization', auth)
      .send({ firstName: '', lastName: 'Doe' });
    expect(empty.status).toBe(400);

    const whitespace = await request(app)
      .patch('/v1/me/profile')
      .set('Authorization', auth)
      .send({ firstName: '   ', lastName: 'Doe' });
    expect(whitespace.status).toBe(400);

    const overLength = await request(app)
      .patch('/v1/me/profile')
      .set('Authorization', auth)
      .send({
        firstName: 'A'.repeat(40),
        lastName: 'B'.repeat(40),
      });
    expect(overLength.status).toBe(400);

    // Nothing was persisted by the rejected submissions.
    expect(dirDb.state.users.get(user.id).profileCompletedAt).toBeNull();
  });

  it('supports apostrophes, hyphens, and Unicode characters', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();

    const res = await request(app)
      .patch('/v1/me/profile')
      .set('Authorization', authHeader(user.id))
      .send({ firstName: "Jean-Luc", lastName: "D'Aubigné" });

    expect(res.status).toBe(200);
    expect(res.body.user.displayName).toBe("Jean-Luc D'Aubigné");
  });

  it('blocks team creation until the profile is complete', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();

    const res = await request(app)
      .post('/v1/teams')
      .set('Authorization', authHeader(user.id))
      .send({ name: 'Incomplete Team' });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('PROFILE_INCOMPLETE');
  });

  it('blocks invitation acceptance until the profile is complete', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();

    const res = await request(app)
      .post('/v1/invites/accept')
      .set('Authorization', authHeader(user.id))
      .send({ token: 'inv_anytoken123' });

    expect(res.status).toBe(403);
    expect(res.body.error).toBe('PROFILE_INCOMPLETE');
  });

  it('still allows incomplete users to read their own profile', async () => {
    const app = buildApp();
    const user = await createIncompleteGoogleUser();

    const res = await request(app)
      .get('/v1/me')
      .set('Authorization', authHeader(user.id));

    expect(res.status).toBe(200);
    expect(res.body.user.profileComplete).toBe(false);
    expect(res.body.user.displayName).toBe('');
  });
});
