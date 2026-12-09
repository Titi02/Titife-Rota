/**
 * INT — Google Profile Confirmation scratch-DB validation (Option A).
 *
 * Runs EXCLUSIVELY against a fresh scratch restore of the Directory baseline with
 * the `20261201000000_user_profile_completion` migration applied. Uses real Prisma
 * transactions on the scratch database. Google verification and email dispatch are
 * mocked; no Redis, queue, HTTP server, or app worker is started.
 *
 * Gated by PROFILE_SCRATCH_TESTS='true' and PROFILE_SCRATCH_DIRECTORY_URL.
 */

import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { AuthService } from '../../modules/auth/auth.service.js';
import { TeamsService } from '../../modules/teams/teams.service.js';

const enabled = process.env.PROFILE_SCRATCH_TESTS === 'true';
const EXPECTED_DB = 'rota_scratch_20261201_profile_directory';

function databaseName(rawUrl: string): string {
  return decodeURIComponent(new URL(rawUrl).pathname.replace(/^\//, ''));
}

async function assertCurrentDatabase(client: any, expected: string): Promise<void> {
  const rows = (await client.$queryRaw`SELECT current_database() AS db`) as Array<{ db: string }>;
  expect(rows[0]?.db).toBe(expected);
}

describe.skipIf(!enabled)('Google Profile Confirmation — scratch validation', () => {
  let prisma: DirectoryPrismaClient;
  let auth: AuthService;
  let teams: TeamsService;

  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const googleSub = `google-sub-scratch-${crypto.randomUUID()}`;
  const googleEmail = `scratch.google.${crypto.randomUUID().slice(0, 8)}@example.com`;

  beforeAll(async () => {
    const url = process.env.PROFILE_SCRATCH_DIRECTORY_URL ?? '';
    if (!url) throw new Error('PROFILE_SCRATCH_DIRECTORY_URL is required');
    if (databaseName(url) !== EXPECTED_DB) {
      throw new Error(`must target ${EXPECTED_DB}, received ${databaseName(url)}`);
    }
    if (!/^rota_scratch_20261201_profile_directory$/.test(databaseName(url))) {
      throw new Error('not an approved profile-confirmation scratch database');
    }
    if (databaseName(url) === 'rota_directory') throw new Error('refusing live directory');

    prisma = new DirectoryPrismaClient({ datasources: { db: { url } } });
    await prisma.$connect();
    await assertCurrentDatabase(prisma, EXPECTED_DB);

    auth = new AuthService({
      prisma,
      getShardClientForTeam: () => null,
      emailDispatcher: vi.fn(async () => undefined) as any,
      jwtSecret,
      googleClientIds: ['profile-scratch-test-client'],
      verifyGoogleIdToken: async () => ({
        sub: googleSub,
        email: googleEmail,
        emailVerified: true,
        name: 'Should Never Be Used',
        aud: 'profile-scratch-test-client',
        iss: 'https://accounts.google.com',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      otpPepper: 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19',
    });

    teams = new TeamsService({
      directoryPrisma: prisma,
      getShardClientForTeam: () => null,
      getAllShardClients: () => [],
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it('new Google sign-in creates an incomplete profile (empty name, null completion) and repeated sign-in restores the same session', async () => {
    const first = await auth.loginWithGoogle({ idToken: 'id-token', deviceId: 'scratch-dev-a' });
    expect(first.user.displayName).toBe('');
    expect(first.user.profileComplete).toBe(false);

    const stored = await prisma.user.findUnique({ where: { id: first.user.id } });
    expect(stored?.profileCompletedAt).toBeNull();
    expect(stored?.googleSub).toBe(googleSub);

    // Session restoration: a second sign-in returns the same user, still incomplete.
    const second = await auth.loginWithGoogle({ idToken: 'id-token', deviceId: 'scratch-dev-b' });
    expect(second.user.id).toBe(first.user.id);
    expect(second.user.profileComplete).toBe(false);
  });

  it('email/password registration is automatically profile-complete', async () => {
    const email = `scratch.register.${crypto.randomUUID().slice(0, 8)}@example.com`;
    const result = await auth.register({
      displayName: 'Registered User',
      email,
      password: 'Password12345!',
      confirmPassword: 'Password12345!',
    });
    expect(result.user.profileComplete).toBe(true);
    const stored = await prisma.user.findUnique({ where: { id: result.user.id } });
    expect(stored?.profileCompletedAt).not.toBeNull();
    expect(stored?.displayName).toBe('Registered User');
  });

  it('completeProfile persists the manual name and flips completion', async () => {
    const google = await auth.loginWithGoogle({ idToken: 'id-token', deviceId: 'scratch-dev-c' });
    const result = await teams.completeProfile(google.user.id, { firstName: 'Ada', lastName: 'Lovelace' });
    expect(result.user.displayName).toBe('Ada Lovelace');
    expect(result.user.profileComplete).toBe(true);

    const stored = await prisma.user.findUnique({ where: { id: google.user.id } });
    expect(stored?.displayName).toBe('Ada Lovelace');
    expect(stored?.profileCompletedAt).not.toBeNull();
  });

  it('concurrent profile submissions never overwrite a confirmed name', async () => {
    const freshSub = `google-sub-conc-${crypto.randomUUID()}`;
    const freshEmail = `scratch.conc.${crypto.randomUUID().slice(0, 8)}@example.com`;
    const dedicatedAuth = new AuthService({
      prisma,
      getShardClientForTeam: () => null,
      emailDispatcher: vi.fn(async () => undefined) as any,
      jwtSecret,
      googleClientIds: ['profile-scratch-test-client'],
      verifyGoogleIdToken: async () => ({
        sub: freshSub,
        email: freshEmail,
        emailVerified: true,
        name: '',
        aud: 'profile-scratch-test-client',
        iss: 'https://accounts.google.com',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      otpPepper: 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19',
    });
    const fresh = await dedicatedAuth.loginWithGoogle({ idToken: 'id-token', deviceId: 'scratch-dev-e' });

    const [a, b] = await Promise.all([
      teams.completeProfile(fresh.user.id, { firstName: 'Grace', lastName: 'Hopper' }),
      teams.completeProfile(fresh.user.id, { firstName: 'Imposter', lastName: 'Name' }),
    ]);

    expect(a.user.displayName).toBe(b.user.displayName);
    const stored = await prisma.user.findUnique({ where: { id: fresh.user.id } });
    expect(stored?.profileCompletedAt).not.toBeNull();
    expect(['Grace Hopper', 'Imposter Name']).toContain(stored?.displayName);
  });

  it('incomplete profiles cannot bypass protected business operations', async () => {
    const freshSub = `google-sub-guard-${crypto.randomUUID()}`;
    const freshEmail = `scratch.guard.${crypto.randomUUID().slice(0, 8)}@example.com`;
    const guardAuth = new AuthService({
      prisma,
      getShardClientForTeam: () => null,
      emailDispatcher: vi.fn(async () => undefined) as any,
      jwtSecret,
      googleClientIds: ['profile-scratch-test-client'],
      verifyGoogleIdToken: async () => ({
        sub: freshSub,
        email: freshEmail,
        emailVerified: true,
        name: '',
        aud: 'profile-scratch-test-client',
        iss: 'https://accounts.google.com',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      otpPepper: 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19',
    });
    const fresh = await guardAuth.loginWithGoogle({ idToken: 'id-token', deviceId: 'scratch-dev-f' });

    await expect(teams.createTeam(fresh.user.id, 'Scratch Team')).rejects.toMatchObject({
      code: 'PROFILE_INCOMPLETE',
      status: 403,
    });
    await expect(teams.acceptInvite(fresh.user.id, 'inv_anytoken123')).rejects.toMatchObject({
      code: 'PROFILE_INCOMPLETE',
      status: 403,
    });
  });

  it('backfill is recorded once and does not re-run against newly created incomplete users', async () => {
    // The migration row is present exactly once and finished.
    const migrationRows = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name FROM "_prisma_migrations"
      WHERE migration_name = '20261201000000_user_profile_completion'
    `;
    expect(migrationRows.length).toBe(1);

    // A brand-new Google user remains incomplete; the one-time backfill did not and
    // will not touch it (Prisma migration history prevents re-application).
    const freshSub = `google-sub-norerun-${crypto.randomUUID()}`;
    const freshEmail = `scratch.norerun.${crypto.randomUUID().slice(0, 8)}@example.com`;
    const noRerunAuth = new AuthService({
      prisma,
      getShardClientForTeam: () => null,
      emailDispatcher: vi.fn(async () => undefined) as any,
      jwtSecret,
      googleClientIds: ['profile-scratch-test-client'],
      verifyGoogleIdToken: async () => ({
        sub: freshSub,
        email: freshEmail,
        emailVerified: true,
        name: '',
        aud: 'profile-scratch-test-client',
        iss: 'https://accounts.google.com',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
      otpPepper: 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19',
    });
    const fresh = await noRerunAuth.loginWithGoogle({ idToken: 'id-token', deviceId: 'scratch-dev-g' });
    const stored = await prisma.user.findUnique({ where: { id: fresh.user.id } });
    expect(stored?.profileCompletedAt).toBeNull();
    expect(stored?.displayName).toBe('');
  });
});
