import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { resolveTeamShard } from '@rota/shared/router';
import { createApp } from '../app.js';
import { createAuthRouter } from '../routes/auth.js';
import { createAuthController } from '../modules/auth/auth.controller.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { createGoogleIdTokenVerifier } from '../modules/auth/google.service.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';
import { hashPassword } from '../modules/auth/password.service.js';
import { verifyAccessToken } from '../modules/auth/token.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

describe('Google OAuth Sign-In Verification & Safe Linking (Phase 2)', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const clientId = 'rota-web-test-client.apps.googleusercontent.com';
  const { prisma, state, reset } = createInMemoryDirectoryPrisma();
  const mockEmail = new MockEmailDispatcher();

  // Generate an authentic RSA keypair for RS256 JWS testing
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const publicJwk = {
    ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>),
    kid: 'google-test-kid-1',
    alg: 'RS256',
    use: 'sig',
  };

  function signMockGoogleIdToken(
    claims: Record<string, unknown>,
    headerOverrides?: Record<string, unknown>
  ): string {
    const header = {
      alg: 'RS256',
      typ: 'JWT',
      kid: 'google-test-kid-1',
      ...headerOverrides,
    };
    const headerB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
    const payloadB64 = Buffer.from(JSON.stringify(claims)).toString('base64url');
    const signingInput = `${headerB64}.${payloadB64}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), privateKey);
    return `${signingInput}.${sig.toString('base64url')}`;
  }

  function createGoogleTestApp(options?: {
    clientIds?: string[];
    jwksStatus?: number;
    getShardClientForTeam?: (teamId: string) => any;
  }) {
    const mockFetch: typeof fetch = (async () => {
      const status = options?.jwksStatus ?? 200;
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: new Headers({ 'cache-control': 'public, max-age=300' }),
        json: async () => ({ keys: [publicJwk] }),
      } as Response;
    }) as typeof fetch;

    const verifyGoogleIdToken = createGoogleIdTokenVerifier({
      fetchFn: mockFetch,
    });

    const authService = new AuthService({
      prisma,
      emailDispatcher: mockEmail,
      jwtSecret,
      googleClientIds: options?.clientIds ?? [clientId],
      verifyGoogleIdToken,
      getShardClientForTeam: options?.getShardClientForTeam,
    });

    const controller = createAuthController(authService);
    const router = createAuthRouter({ authController: controller });
    return createApp({ authRouter: router });
  }

  beforeEach(() => {
    reset();
    mockEmail.clear();
  });

  it('creates a new verified Google-only account and issues Rota JWT + refresh session', async () => {
    const app = createGoogleTestApp();
    const idToken = signMockGoogleIdToken({
      iss: 'https://accounts.google.com',
      aud: clientId,
      sub: 'google-sub-001',
      email: 'NewUser@Example.com',
      email_verified: true,
      name: 'Ada Lovelace',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const res = await request(app)
      .post('/v1/auth/google')
      .send({ idToken, deviceId: 'pixel-9' });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('newuser@example.com');
    expect(res.body.user.displayName).toBe('');
    expect(res.body.user.emailVerified).toBe(true);
    expect(res.body.user.profileComplete).toBe(false);
    expect(typeof res.body.accessToken).toBe('string');
    expect(typeof res.body.refreshToken).toBe('string');
    expect(res.body.teams).toEqual([]);

    const jwtPayload = verifyAccessToken(res.body.accessToken, jwtSecret);
    expect(jwtPayload.sub).toBe(res.body.user.id);

    const storedUser = state.users.get(res.body.user.id);
    expect(storedUser.passwordHash).toBeNull();
    expect(storedUser.profileCompletedAt).toBeNull();
    expect(state.users.size).toBe(1);
    expect(state.userSettings.get(res.body.user.id)?.timeZone).toBe('UTC');
  });

  it('reuses existing Google-only account on repeat sign-in without creating duplicate users', async () => {
    const app = createGoogleTestApp();
    const claims = {
      iss: 'accounts.google.com',
      aud: clientId,
      sub: 'google-sub-002',
      email: 'repeat@example.com',
      email_verified: true,
      name: 'Grace Hopper',
      exp: Math.floor(Date.now() / 1000) + 3600,
    };

    const first = await request(app)
      .post('/v1/auth/google')
      .send({ idToken: signMockGoogleIdToken(claims), deviceId: 'device-a' });
    expect(first.status).toBe(200);

    const second = await request(app)
      .post('/v1/auth/google')
      .send({ idToken: signMockGoogleIdToken(claims), deviceId: 'device-b' });
    expect(second.status).toBe(200);
    expect(second.body.user.id).toBe(first.body.user.id);
    expect(state.users.size).toBe(1);
    expect(state.refreshTokens.size).toBe(2);
  });

  it('blocks unconsented linking to an existing email/password account with 409 ACCOUNT_LINK_REQUIRED', async () => {
    const app = createGoogleTestApp();
    const existingPasswordHash = await hashPassword('StrongPass123!');
    await prisma.user.create({
      data: {
        email: 'passworduser@example.com',
        displayName: 'Existing Password User',
        passwordHash: existingPasswordHash,
        emailVerifiedAt: new Date(),
        authEpoch: 0,
      },
    });

    const idToken = signMockGoogleIdToken({
      iss: 'https://accounts.google.com',
      aud: clientId,
      sub: 'google-sub-999',
      email: 'passworduser@example.com',
      email_verified: true,
      name: 'Attacker Name',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const res = await request(app)
      .post('/v1/auth/google')
      .send({ idToken, deviceId: 'mobile-1' });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('ACCOUNT_LINK_REQUIRED');
    expect(state.refreshTokens.size).toBe(0);
  });

  it('rejects unverified email, wrong audience, expired tokens, and tampered signatures with 401', async () => {
    const app = createGoogleTestApp();
    const nowSec = Math.floor(Date.now() / 1000);

    const unverifiedRes = await request(app).post('/v1/auth/google').send({
      idToken: signMockGoogleIdToken({
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'sub-1',
        email: 'unverified@example.com',
        email_verified: false,
        exp: nowSec + 3600,
      }),
    });
    expect(unverifiedRes.status).toBe(401);
    expect(unverifiedRes.body.error).toBe('INVALID_GOOGLE_TOKEN');

    const wrongAudRes = await request(app).post('/v1/auth/google').send({
      idToken: signMockGoogleIdToken({
        iss: 'https://accounts.google.com',
        aud: 'wrong-client.apps.googleusercontent.com',
        sub: 'sub-2',
        email: 'user@example.com',
        email_verified: true,
        exp: nowSec + 3600,
      }),
    });
    expect(wrongAudRes.status).toBe(401);
    expect(wrongAudRes.body.error).toBe('INVALID_GOOGLE_TOKEN');

    const expiredRes = await request(app).post('/v1/auth/google').send({
      idToken: signMockGoogleIdToken({
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'sub-3',
        email: 'user@example.com',
        email_verified: true,
        exp: nowSec - 60,
      }),
    });
    expect(expiredRes.status).toBe(401);
    expect(expiredRes.body.error).toBe('INVALID_GOOGLE_TOKEN');

    const validToken = signMockGoogleIdToken({
      iss: 'https://accounts.google.com',
      aud: clientId,
      sub: 'sub-4',
      email: 'user@example.com',
      email_verified: true,
      exp: nowSec + 3600,
    });
    const parts = validToken.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'sub-4',
        email: 'forged@example.com',
        email_verified: true,
        exp: nowSec + 3600,
      })
    ).toString('base64url');

    const tamperedRes = await request(app)
      .post('/v1/auth/google')
      .send({ idToken: `${parts[0]}.${forgedPayload}.${parts[2]}` });
    expect(tamperedRes.status).toBe(401);
    expect(tamperedRes.body.error).toBe('INVALID_GOOGLE_TOKEN');
  });

  it('returns 503 GOOGLE_AUTH_UNAVAILABLE when server GOOGLE_CLIENT_ID is unconfigured', async () => {
    const app = createGoogleTestApp({ clientIds: [] });

    const res = await request(app)
      .post('/v1/auth/google')
      .send({ idToken: 'header.payload.signaturetokenvalue123456' });

    expect(res.status).toBe(503);
    expect(res.body.error).toBe('GOOGLE_AUTH_UNAVAILABLE');
  });

  it('Fix 5: enriches login and Google auth team summaries with verified shard subscription state and omits unknown safely', async () => {
    const shard0 = createInMemoryShardPrisma();
    const shard1 = createInMemoryShardPrisma();
    const getShardForTeam = (teamId: string) =>
      resolveTeamShard(teamId) === 0 ? shard0.prisma : shard1.prisma;
    const getShardStateForTeam = (teamId: string) =>
      resolveTeamShard(teamId) === 0 ? shard0.state : shard1.state;

    const passwordHash = await hashPassword('StrongPass123!');
    const passwordUser = await prisma.user.create({
      data: {
        email: 'shard-owner@clinic.com',
        displayName: 'Shard Owner',
        passwordHash,
        emailVerifiedAt: new Date(),
        authEpoch: 0,
      },
    });
    const googleUser = await prisma.user.create({
      data: {
        email: 'shard-google@clinic.com',
        displayName: 'Shard Google',
        passwordHash: null,
        googleSub: 'google-sub-shard-1',
        emailVerifiedAt: new Date(),
        authEpoch: 0,
      },
    });

    const teamA = '11111111-1111-4111-8111-111111111111';
    const teamB = '22222222-2222-4222-8222-222222222222';
    await (prisma as any).userTeam.create({
      data: { userId: passwordUser.id, teamId: teamA, teamName: 'Alpha Clinic', role: 'OWNER' },
    });
    await (prisma as any).userTeam.create({
      data: { userId: googleUser.id, teamId: teamB, teamName: 'Beta Clinic', role: 'MANAGER' },
    });

    await getShardForTeam(teamA).subscription.create({
      data: { teamId: teamA, status: 'NO_SUBSCRIPTION' },
    });
    await getShardForTeam(teamB).subscription.create({
      data: {
        teamId: teamB,
        status: 'PAST_DUE',
        graceEndsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      },
    });

    const enrichedApp = createGoogleTestApp({ getShardClientForTeam: getShardForTeam });

    const loginRes = await request(enrichedApp).post('/v1/auth/login').send({
      email: 'shard-owner@clinic.com',
      password: 'StrongPass123!',
      deviceId: 'dev-shard-1',
    });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.teams).toEqual([
      {
        teamId: teamA,
        teamName: 'Alpha Clinic',
        role: 'Owner',
        accessState: 'NO_SUBSCRIPTION',
        status: 'NO_SUBSCRIPTION',
      },
    ]);

    const googleRes = await request(enrichedApp).post('/v1/auth/google').send({
      idToken: signMockGoogleIdToken({
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'google-sub-shard-1',
        email: 'shard-google@clinic.com',
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      deviceId: 'dev-shard-2',
    });
    expect(googleRes.status).toBe(200);
    expect(googleRes.body.teams).toEqual([
      {
        teamId: teamB,
        teamName: 'Beta Clinic',
        role: 'Manager',
        accessState: 'PAST_DUE',
        status: 'PAST_DUE',
      },
    ]);

    // Expired 3-day grace deadline resolves to RESTRICTED on Google login
    getShardStateForTeam(teamB).subscriptions.get(teamB).graceEndsAt = new Date(Date.now() - 60_000);
    const expiredGraceRes = await request(enrichedApp).post('/v1/auth/google').send({
      idToken: signMockGoogleIdToken({
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'google-sub-shard-1',
        email: 'shard-google@clinic.com',
        email_verified: true,
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      deviceId: 'dev-shard-2',
    });
    expect(expiredGraceRes.status).toBe(200);
    expect(expiredGraceRes.body.teams[0].accessState).toBe('RESTRICTED');

    // Update teamA to ACTIVE and verify login reflects ACTIVE
    getShardStateForTeam(teamA).subscriptions.get(teamA).status = 'ACTIVE';
    const activeLoginRes = await request(enrichedApp).post('/v1/auth/login').send({
      email: 'shard-owner@clinic.com',
      password: 'StrongPass123!',
      deviceId: 'dev-shard-1',
    });
    expect(activeLoginRes.status).toBe(200);
    expect(activeLoginRes.body.teams[0].accessState).toBe('ACTIVE');

    // When shard client is unavailable, do NOT fabricate ACTIVE
    const noShardApp = createGoogleTestApp({ getShardClientForTeam: () => null });
    const noShardLoginRes = await request(noShardApp).post('/v1/auth/login').send({
      email: 'shard-owner@clinic.com',
      password: 'StrongPass123!',
      deviceId: 'dev-shard-3',
    });
    expect(noShardLoginRes.status).toBe(200);
    expect(noShardLoginRes.body.teams[0].teamId).toBe(teamA);
    expect(noShardLoginRes.body.teams[0].accessState).toBeUndefined();
    expect(noShardLoginRes.body.teams[0].status).toBeUndefined();
  });

  it('rejects authentication with 409 GOOGLE_ACCOUNT_MISMATCH when email matches an account linked to a different googleSub', async () => {
    const app = createGoogleTestApp();
    await prisma.user.create({
      data: {
        email: 'user-mismatch@example.com',
        displayName: 'Original User',
        passwordHash: null,
        googleSub: 'google-sub-original',
        emailVerifiedAt: new Date(),
        authEpoch: 0,
      },
    });

    const idToken = signMockGoogleIdToken({
      iss: 'https://accounts.google.com',
      aud: clientId,
      sub: 'google-sub-imposter',
      email: 'user-mismatch@example.com',
      email_verified: true,
      name: 'Imposter User',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const res = await request(app)
      .post('/v1/auth/google')
      .send({ idToken, deviceId: 'mobile-mismatch' });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('GOOGLE_ACCOUNT_MISMATCH');
  });

  it('rejects automatic binding of legacy accounts (googleSub: null) with 409 LEGACY_ACCOUNT_LINK_REQUIRED', async () => {
    const app = createGoogleTestApp();
    await prisma.user.create({
      data: {
        email: 'legacy-user@example.com',
        displayName: 'Legacy User',
        passwordHash: null,
        googleSub: null,
        emailVerifiedAt: new Date(),
        authEpoch: 0,
      },
    });

    const idToken = signMockGoogleIdToken({
      iss: 'https://accounts.google.com',
      aud: clientId,
      sub: 'google-sub-new',
      email: 'legacy-user@example.com',
      email_verified: true,
      name: 'Legacy User Trying Google',
      exp: Math.floor(Date.now() / 1000) + 3600,
    });

    const res = await request(app)
      .post('/v1/auth/google')
      .send({ idToken, deviceId: 'mobile-legacy' });

    expect(res.status).toBe(409);
    expect(res.body.error).toBe('LEGACY_ACCOUNT_LINK_REQUIRED');
  });

  it('handles concurrent Google account registration collisions (P2002) gracefully', async () => {
    const app = createGoogleTestApp();
    const originalCreate = prisma.user.create;

    // Simulate concurrent creation: another request successfully creates the user during the race window
    (prisma.user.create as any) = async (args: any) => {
      const concurrentUser = {
        id: 'raced-user-uuid',
        email: args.data.email,
        displayName: args.data.displayName,
        googleSub: args.data.googleSub,
        passwordHash: null,
        emailVerifiedAt: new Date(),
        authEpoch: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      state.users.set(concurrentUser.id, concurrentUser);

      const p2002Error: any = new Error('Unique constraint failed on the fields: (`googleSub`)');
      p2002Error.code = 'P2002';
      throw p2002Error;
    };

    try {
      const idToken = signMockGoogleIdToken({
        iss: 'https://accounts.google.com',
        aud: clientId,
        sub: 'google-sub-concurrent',
        email: 'concurrent@example.com',
        email_verified: true,
        name: 'Concurrent User',
        exp: Math.floor(Date.now() / 1000) + 3600,
      });

      const res = await request(app)
        .post('/v1/auth/google')
        .send({ idToken, deviceId: 'mobile-concurrent' });

      expect(res.status).toBe(200);
      expect(res.body.user.id).toBe('raced-user-uuid');
      expect(res.body.user.email).toBe('concurrent@example.com');
      expect(typeof res.body.accessToken).toBe('string');
      expect(typeof res.body.refreshToken).toBe('string');
    } finally {
      prisma.user.create = originalCreate;
    }
  });
});

