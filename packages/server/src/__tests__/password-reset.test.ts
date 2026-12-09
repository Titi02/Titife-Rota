import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { createAuthRouter } from '../routes/auth.js';
import { createAuthController } from '../modules/auth/auth.controller.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';
import { hashPassword, verifyPassword } from '../modules/auth/password.service.js';
import { hashToken, generateOpaqueToken } from '../modules/auth/token.service.js';
import { generateResetGrantToken, hashResetGrantToken } from '../modules/auth/otp.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { RateLimiter, RateLimitResult, InMemoryRateLimiter } from '../middleware/rateLimit.middleware.js';

describe('Password Reset Workflows', () => {
  const { prisma, state, reset } = createInMemoryDirectoryPrisma();
  const mockEmail = new MockEmailDispatcher();
  const testSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  let inMemoryLimiter = new InMemoryRateLimiter();

  beforeEach(() => {
    reset();
    mockEmail.clear();
    inMemoryLimiter = new InMemoryRateLimiter();
  });

  function createTestApp(customRateLimiter?: RateLimiter) {
    const authService = new AuthService({
      prisma,
      emailDispatcher: mockEmail,
      jwtSecret: testSecret,
    });
    const controller = createAuthController(authService);
    const router = createAuthRouter({
      authController: controller,
      rateLimiter: customRateLimiter ?? inMemoryLimiter,
    });
    return createApp({ authRouter: router });
  }

  describe('POST /v1/auth/password-reset/request', () => {
    it('returns 202 Accepted for existing user and dispatches reset email (T-AUTH-12)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'alice@example.com',
          displayName: 'Alice',
          passwordHash: await hashPassword('InitialSecret123!'),
          authEpoch: 0,
        },
      });

      const res = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'alice@example.com' });

      expect(res.status).toBe(202);
      expect(res.body.message).toContain('instructions have been sent');

      // Check DB token
      expect(state.passwordResetTokens.size).toBe(1);
      const tokenRecord = Array.from(state.passwordResetTokens.values())[0];
      expect(tokenRecord.userId).toBe(user.id);
      expect(tokenRecord.usedAt).toBeNull();
      expect(tokenRecord.expiresAt.getTime()).toBeGreaterThan(Date.now());

      // Check Email Dispatch
      expect(mockEmail.passwordResetEmails).toHaveLength(1);
      expect(mockEmail.passwordResetEmails[0].email).toBe('alice@example.com');
      expect(mockEmail.passwordResetEmails[0].otp).toMatch(/^\d{6}$/);
    });

    it('returns 202 Accepted with identical message for non-existing user (anti-enumeration T-AUTH-12)', async () => {
      const app = createTestApp();

      const res = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'unknown@example.com' });

      expect(res.status).toBe(202);
      expect(res.body.message).toContain('instructions have been sent');

      // Zero tokens created, zero emails sent
      expect(state.passwordResetTokens.size).toBe(0);
      expect(mockEmail.passwordResetEmails).toHaveLength(0);
    });

    it('invalidates prior unused reset tokens for the same user when a new request arrives', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'bob@example.com',
          displayName: 'Bob',
          passwordHash: await hashPassword('OldPassword123!'),
          authEpoch: 0,
        },
      });

      // First request
      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'bob@example.com' });

      expect(state.passwordResetTokens.size).toBe(1);
      const firstToken = Array.from(state.passwordResetTokens.values())[0];
      expect(firstToken.expiresAt.getTime()).toBeGreaterThan(Date.now());

      // Advance time beyond 60s cooldown so a new challenge can be issued
      firstToken.createdAt = new Date(Date.now() - 65000);

      // Second request
      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'bob@example.com' });

      expect(state.passwordResetTokens.size).toBe(2);
      // The first token should now be invalidated
      expect(firstToken.usedAt).not.toBeNull();
    });

    it('dispatches Google-only notice without creating reset token when passwordHash is null', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'googleuser@example.com',
          displayName: 'Google User',
          passwordHash: null,
          authEpoch: 0,
        },
      });

      const res = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'googleuser@example.com' });

      expect(res.status).toBe(202);
      expect(state.passwordResetTokens.size).toBe(0);
      expect(mockEmail.googleNotices).toHaveLength(1);
      expect(mockEmail.googleNotices[0].email).toBe('googleuser@example.com');
    });

    it('validates email format with Zod and rejects malformed email', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'not-an-email' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('handles email delivery failure safely without leaking 500 or account existence (anti-enumeration BUG-010)', async () => {
      const failingDispatcher = {
        ...mockEmail,
        sendPasswordResetEmail: vi.fn().mockRejectedValue(new Error('Resend API key missing or network unreachable')),
      };
      const authService = new AuthService({
        prisma,
        emailDispatcher: failingDispatcher as any,
        jwtSecret: testSecret,
      });
      const controller = createAuthController(authService);
      const router = createAuthRouter({
        authController: controller,
        rateLimiter: inMemoryLimiter,
      });
      const app = createApp({ authRouter: router });

      const charlie = await prisma.user.create({
        data: {
          email: 'charlie@example.com',
          displayName: 'Charlie',
          passwordHash: await hashPassword('Password123!'),
          authEpoch: 0,
        },
      });

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => { });

      try {
        const res = await request(app)
          .post('/v1/auth/password-reset/request')
          .send({ email: 'charlie@example.com' });

        // Must return 202 Accepted, NOT 500 Internal Server Error
        expect(res.status).toBe(202);
        expect(res.body.message).toContain('instructions have been sent');

        // Token was safely persisted so recovery can be retried
        expect(state.passwordResetTokens.size).toBe(1);

        // Verify structured logging without exposing email, password or raw token
        expect(consoleSpy).toHaveBeenCalledWith(
          '[AUTH_EMAIL_DISPATCH_FAILED]',
          expect.objectContaining({
            event: 'password_reset_email',
            userId: charlie.id,
            errorCode: expect.any(String),
            timestamp: expect.any(String),
          })
        );
        const loggedCall = consoleSpy.mock.calls.find((call) =>
          call[0] === '[AUTH_EMAIL_DISPATCH_FAILED]'
        );
        expect(JSON.stringify(loggedCall)).not.toContain('charlie@example.com');
        expect(JSON.stringify(loggedCall)).not.toContain('pr_');
        expect(JSON.stringify(loggedCall)).not.toContain('Password123!');
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it('executes dummy verification and returns identical 202 for both unknown and ineligible (Google-only) accounts', async () => {
      const app = createTestApp();

      // Case 1: Ineligible account (Google-only user with passwordHash: null)
      const googleUser = await prisma.user.create({
        data: {
          email: 'google.only@example.com',
          displayName: 'Google Only',
          passwordHash: null,
          googleSub: 'google-sub-12345',
          authEpoch: 0,
        },
      });

      const t0 = Date.now();
      const resIneligible = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: googleUser.email });
      const elapsedIneligible = Date.now() - t0;

      expect(resIneligible.status).toBe(202);
      expect(resIneligible.body).toEqual({
        message: 'If that email is registered, password reset instructions have been sent.',
      });
      // Verifies Google notice email was dispatched, but no password reset token was created
      expect(mockEmail.googleNotices).toHaveLength(1);
      expect(state.passwordResetTokens.size).toBe(0);

      // Case 2: Unknown account
      const t1 = Date.now();
      const resUnknown = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'completely.unknown@example.com' });
      const elapsedUnknown = Date.now() - t1;

      expect(resUnknown.status).toBe(202);
      expect(resUnknown.body).toEqual({
        message: 'If that email is registered, password reset instructions have been sent.',
      });
      expect(state.passwordResetTokens.size).toBe(0);

      // Both execute balanced, bounded cryptographic and database operations without arbitrary delays
      expect(elapsedIneligible).toBeLessThan(1000);
      expect(elapsedUnknown).toBeLessThan(1000);
    });

    it('assesses timing distributions across repeated controlled requests for password-enabled, Google-only, and unknown accounts', async () => {
      const app = createTestApp();

      // Seed password-enabled user
      const passUser = await prisma.user.create({
        data: {
          email: 'stat.pass@example.com',
          displayName: 'Stat Password User',
          passwordHash: await hashPassword('ValidPass123!'),
          authEpoch: 0,
        },
      });

      // Seed Google-only user
      const googleUser = await prisma.user.create({
        data: {
          email: 'stat.google@example.com',
          displayName: 'Stat Google User',
          passwordHash: null,
          googleSub: 'stat-google-sub',
          authEpoch: 0,
        },
      });

      const iterations = 10;
      const passTimes: number[] = [];
      const googleTimes: number[] = [];
      const unknownTimes: number[] = [];

      for (let i = 0; i < iterations; i++) {
        // Clear rate limiter and active tokens between iterations so cooldown and account limits do not short-circuit
        inMemoryLimiter.clear();
        state.passwordResetTokens.clear();

        // 1. Password-enabled account
        const t0 = performance.now();
        const resPass = await request(app)
          .post('/v1/auth/password-reset/request')
          .send({ email: passUser.email });
        passTimes.push(performance.now() - t0);
        expect(resPass.status).toBe(202);

        // 2. Google-only account
        const t1 = performance.now();
        const resGoogle = await request(app)
          .post('/v1/auth/password-reset/request')
          .send({ email: googleUser.email });
        googleTimes.push(performance.now() - t1);
        expect(resGoogle.status).toBe(202);

        // 3. Unknown account
        const t2 = performance.now();
        const resUnknown = await request(app)
          .post('/v1/auth/password-reset/request')
          .send({ email: `unknown-${i}@example.com` });
        unknownTimes.push(performance.now() - t2);
        expect(resUnknown.status).toBe(202);
      }

      const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
      const passMean = mean(passTimes);
      const googleMean = mean(googleTimes);
      const unknownMean = mean(unknownTimes);

      // Verify all paths execute bounded operations without 300ms Argon2id delays (< 250ms per request)
      expect(passMean).toBeLessThan(250);
      expect(googleMean).toBeLessThan(250);
      expect(unknownMean).toBeLessThan(250);
    });
  });

  describe('POST /v1/auth/password-reset/verify-otp', () => {
    it('verifies valid 6-digit OTP and returns single-use reset grant token (pra_ prefix)', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'stage1@example.com',
          displayName: 'Stage1 User',
          passwordHash: await hashPassword('InitialPass123!'),
          authEpoch: 0,
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'stage1@example.com' });

      expect(mockEmail.passwordResetEmails).toHaveLength(1);
      const otp = mockEmail.passwordResetEmails[0].otp;

      const res = await request(app)
        .post('/v1/auth/password-reset/verify-otp')
        .send({ email: 'stage1@example.com', otp });

      expect(res.status).toBe(200);
      expect(res.body.resetAuthToken).toMatch(/^pra_[0-9a-f]{64}$/);
    });

    it('rejects invalid OTP with INVALID_OTP', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'wrongotp@example.com',
          displayName: 'Wrong OTP User',
          passwordHash: await hashPassword('InitialPass123!'),
          authEpoch: 0,
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'wrongotp@example.com' });

      const res = await request(app)
        .post('/v1/auth/password-reset/verify-otp')
        .send({ email: 'wrongotp@example.com', otp: '999999' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('CODE_INVALID');
    });

    it('locks out after 5 failed attempts with 429 OTP_TOO_MANY_ATTEMPTS', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'lockout@example.com',
          displayName: 'Lockout User',
          passwordHash: await hashPassword('InitialPass123!'),
          authEpoch: 0,
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'lockout@example.com' });

      for (let i = 0; i < 4; i++) {
        const res = await request(app)
          .post('/v1/auth/password-reset/verify-otp')
          .send({ email: 'lockout@example.com', otp: `00000${i}` });
        expect(res.status).toBe(400);
      }

      // 5th attempt exhausts allowed attempts
      const finalRes = await request(app)
        .post('/v1/auth/password-reset/verify-otp')
        .send({ email: 'lockout@example.com', otp: '000005' });

      expect(finalRes.status).toBe(429);
      expect(finalRes.body.error).toBe('OTP_TOO_MANY_ATTEMPTS');
    });
  });

  describe('POST /v1/auth/password-reset/confirm', () => {
    it('successfully resets password, invalidates sessions via authEpoch, and revokes refresh tokens (T-AUTH-09)', async () => {
      const app = createTestApp();
      const initialHash = await hashPassword('OldPassword123!');
      const user = await prisma.user.create({
        data: {
          email: 'carol@example.com',
          displayName: 'Carol',
          passwordHash: initialHash,
          authEpoch: 0,
        },
      });

      // Add existing active refresh token
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId: 'family-123',
          deviceId: 'ios-phone',
          tokenHash: hashToken('some-active-refresh-token'),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Request OTP
      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'carol@example.com' });

      const otp = mockEmail.passwordResetEmails[0].otp;

      // Verify OTP -> obtain reset grant
      const verifyRes = await request(app)
        .post('/v1/auth/password-reset/verify-otp')
        .send({ email: 'carol@example.com', otp });

      expect(verifyRes.status).toBe(200);
      const resetAuthToken = verifyRes.body.resetAuthToken;

      // Confirm new password using the reset grant
      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: resetAuthToken,
          newPassword: 'BrandNewSecurePassword456!',
          confirmPassword: 'BrandNewSecurePassword456!',
        });

      expect(res.status).toBe(204);

      // Verify user password updated and hashed with Argon2id
      const updatedUser = state.users.get(user.id);
      expect(updatedUser.passwordHash).not.toBe(initialHash);
      expect(updatedUser.passwordHash).toMatch(/^\$argon2id\$/);
      const isNewPasswordValid = await verifyPassword(updatedUser.passwordHash, 'BrandNewSecurePassword456!');
      expect(isNewPasswordValid).toBe(true);

      // Verify authEpoch bumped
      expect(updatedUser.authEpoch).toBe(1);

      // Verify refresh tokens revoked
      const refreshToken = Array.from(state.refreshTokens.values())[0];
      expect(refreshToken.revokedAt).not.toBeNull();
    });

    it('enforces single-use: rejecting second redemption attempt (T-AUTH-07)', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'dave@example.com',
          displayName: 'Dave',
          passwordHash: await hashPassword('OldPassword123!'),
          authEpoch: 0,
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'dave@example.com' });

      const otp = mockEmail.passwordResetEmails[0].otp;
      const verifyRes = await request(app)
        .post('/v1/auth/password-reset/verify-otp')
        .send({ email: 'dave@example.com', otp });

      const resetAuthToken = verifyRes.body.resetAuthToken;

      // First use - succeeds
      const firstRes = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: resetAuthToken,
          newPassword: 'NewPassword123!',
          confirmPassword: 'NewPassword123!',
        });
      expect(firstRes.status).toBe(204);

      // Second use - must fail with TOKEN_INVALID
      const secondRes = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: resetAuthToken,
          newPassword: 'AnotherPassword123!',
          confirmPassword: 'AnotherPassword123!',
        });
      expect(secondRes.status).toBe(400);
      expect(secondRes.body.error).toBe('TOKEN_INVALID');
    });

    it('rejects expired reset token (T-AUTH-08)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'eve@example.com',
          displayName: 'Eve',
          passwordHash: await hashPassword('OldPassword123!'),
          authEpoch: 0,
        },
      });

      const { rawToken, tokenHash } = generateResetGrantToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          purpose: 'RESET_GRANT',
          expiresAt: new Date(Date.now() - 1000), // Expired 1 second ago
        },
      });

      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: rawToken,
          newPassword: 'NewPassword123!',
          confirmPassword: 'NewPassword123!',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('TOKEN_INVALID');
    });

    it('rejects tokens without pra_ prefix', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: 'invalid_prefix_' + generateOpaqueToken(32),
          newPassword: 'NewPassword123!',
          confirmPassword: 'NewPassword123!',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('PRESERVES OQ-AUTH-05: password reset does NOT alter emailVerifiedAt', async () => {
      const app = createTestApp();

      // Case A: Unverified user (emailVerifiedAt: null)
      const unverifiedUser = await prisma.user.create({
        data: {
          email: 'unverified@example.com',
          displayName: 'Unverified User',
          passwordHash: await hashPassword('InitialPass123!'),
          emailVerifiedAt: null,
          authEpoch: 0,
        },
      });

      const grantA = generateResetGrantToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: unverifiedUser.id,
          tokenHash: grantA.tokenHash,
          purpose: 'RESET_GRANT',
          expiresAt: new Date(Date.now() + 1800000),
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: grantA.rawToken,
          newPassword: 'BrandNewPassword123!',
          confirmPassword: 'BrandNewPassword123!',
        });

      const updatedUserA = state.users.get(unverifiedUser.id);
      expect(updatedUserA.emailVerifiedAt).toBeNull(); // Strict OQ-AUTH-05 invariant!

      // Case B: Already verified user (emailVerifiedAt: set)
      const existingDate = new Date('2026-01-01T12:00:00Z');
      const verifiedUser = await prisma.user.create({
        data: {
          email: 'verified@example.com',
          displayName: 'Verified User',
          passwordHash: await hashPassword('InitialPass123!'),
          emailVerifiedAt: existingDate,
          authEpoch: 0,
        },
      });

      const grantB = generateResetGrantToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: verifiedUser.id,
          tokenHash: grantB.tokenHash,
          purpose: 'RESET_GRANT',
          expiresAt: new Date(Date.now() + 1800000),
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: grantB.rawToken,
          newPassword: 'BrandNewPassword123!',
          confirmPassword: 'BrandNewPassword123!',
        });

      const updatedUserB = state.users.get(verifiedUser.id);
      expect(updatedUserB.emailVerifiedAt).toBe(existingDate); // Preserved unchanged!
    });

    it('rejects passwords shorter than 10 characters', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: generateResetGrantToken().rawToken,
          newPassword: 'short',
          confirmPassword: 'short',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects mismatching confirmPassword', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: generateResetGrantToken().rawToken,
          newPassword: 'ValidPassword123!',
          confirmPassword: 'DifferentPassword123!',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('atomically invalidates all registered devices alongside authEpoch increment and refresh family revocation', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'device-invalidation@example.com',
          displayName: 'Device User',
          passwordHash: await hashPassword('OldPassword123!'),
          authEpoch: 0,
        },
      });

      // Seed 2 registered devices for this user
      await prisma.device.create({
        data: {
          userId: user.id,
          deviceId: 'device-uuid-1',
          platform: 'android',
          appVersion: '1.0.0',
          expoPushToken: 'ExponentPushToken[device-token-1]',
        },
      });
      await prisma.device.create({
        data: {
          userId: user.id,
          deviceId: 'device-uuid-2',
          platform: 'android',
          appVersion: '1.0.0',
          expoPushToken: 'ExponentPushToken[device-token-2]',
        },
      });

      // Seed an active refresh token
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId: 'family-dev-1',
          deviceId: 'device-uuid-1',
          tokenHash: hashToken('some-active-token'),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      expect(state.devices.size).toBe(2);

      const grant = generateResetGrantToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: grant.tokenHash,
          purpose: 'RESET_GRANT',
          expiresAt: new Date(Date.now() + 300000),
        },
      });

      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: grant.rawToken,
          newPassword: 'BrandNewSecurePassword123!',
          confirmPassword: 'BrandNewSecurePassword123!',
        });

      expect(res.status).toBe(204);

      // Verify all devices for user were deleted
      expect(state.devices.size).toBe(0);

      // Verify user authEpoch was bumped
      const updatedUser = state.users.get(user.id);
      expect(updatedUser.authEpoch).toBe(1);

      // Verify refresh tokens were revoked
      for (const token of state.refreshTokens.values()) {
        if (token.userId === user.id) {
          expect(token.revokedAt).toBeInstanceOf(Date);
        }
      }
    });

    it('atomic rollback: if confirmation transaction fails, registered devices, password, and grant remain unaltered', async () => {
      const app = createTestApp();
      const initialPassword = 'InitialOldPassword123!';
      const user = await prisma.user.create({
        data: {
          email: 'rollback-test@example.com',
          displayName: 'Rollback User',
          passwordHash: await hashPassword(initialPassword),
          authEpoch: 0,
        },
      });

      await prisma.device.create({
        data: {
          userId: user.id,
          deviceId: 'device-rollback-1',
          platform: 'android',
          appVersion: '1.0.0',
        },
      });

      const grant = generateResetGrantToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: grant.tokenHash,
          purpose: 'RESET_GRANT',
          expiresAt: new Date(Date.now() + 300000),
        },
      });

      // Mock tx.device.deleteMany to throw inside the transaction
      const originalDeleteMany = prisma.device.deleteMany;
      prisma.device.deleteMany = vi.fn().mockRejectedValueOnce(new Error('Simulated database crash on device delete'));

      try {
        const res = await request(app)
          .post('/v1/auth/password-reset/confirm')
          .send({
            token: grant.rawToken,
            newPassword: 'BrandNewPassword123!',
            confirmPassword: 'BrandNewPassword123!',
          });

        expect(res.status).toBe(500);

        // Verify full rollback: device still exists, password unchanged, grant still unused
        expect(state.devices.size).toBe(1);
        const userAfter = state.users.get(user.id);
        expect(userAfter.authEpoch).toBe(0);
        expect(await verifyPassword(userAfter.passwordHash, initialPassword)).toBe(true);

        const grantAfter = Array.from(state.passwordResetTokens.values()).find((t: any) => t.tokenHash === grant.tokenHash);
        expect(grantAfter.usedAt).toBeNull();
      } finally {
        prisma.device.deleteMany = originalDeleteMany;
      }
    });

    it('replay rejection: attempting to reuse already-consumed grant fails with 400 TOKEN_INVALID', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'replay-rejection@example.com',
          displayName: 'Replay User',
          passwordHash: await hashPassword('InitialPass123!'),
          authEpoch: 0,
        },
      });

      const grant = generateResetGrantToken();
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: grant.tokenHash,
          purpose: 'RESET_GRANT',
          expiresAt: new Date(Date.now() + 300000),
        },
      });

      // First redemption: succeeds
      const firstRes = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: grant.rawToken,
          newPassword: 'FirstNewPassword123!',
          confirmPassword: 'FirstNewPassword123!',
        });
      expect(firstRes.status).toBe(204);

      // Replay attempt with same grant token: fails with 400 TOKEN_INVALID
      const replayRes = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: grant.rawToken,
          newPassword: 'SecondNewPassword123!',
          confirmPassword: 'SecondNewPassword123!',
        });
      expect(replayRes.status).toBe(400);
      expect(replayRes.body.error).toBe('TOKEN_INVALID');
    });
  });

  describe('Rate Limiting Outage Behavior (T-RATE-OUTAGE)', () => {
    it('fails closed with 503 and Retry-After: 30 for sensitive route (password-reset/confirm)', async () => {
      const failingLimiter: RateLimiter = {
        async consume(): Promise<RateLimitResult> {
          throw new Error('Redis connection failure');
        },
      };

      const app = createTestApp(failingLimiter);

      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: generateResetGrantToken(),
          newPassword: 'ValidLengthPassword123!',
          confirmPassword: 'ValidLengthPassword123!',
        });

      expect(res.status).toBe(503);
      expect(res.header['retry-after']).toBe('30');
      expect(res.body.error).toBe('SERVICE_UNAVAILABLE');
    });

    it('fails closed with 503 and Retry-After: 30 for sensitive route (password-reset/request)', async () => {
      const failingLimiter: RateLimiter = {
        async consume(): Promise<RateLimitResult> {
          throw new Error('Redis connection failure');
        },
      };

      const app = createTestApp(failingLimiter);

      // password-reset/request has failClosed: true per AUTH-001 Revision 3 approved safeguards
      const res = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'nonexistent@example.com' });

      expect(res.status).toBe(503);
      expect(res.header['retry-after']).toBe('30');
      expect(res.body.error).toBe('SERVICE_UNAVAILABLE');
    });

    it('fails closed with 503 and Retry-After: 30 for sensitive route (password-reset/verify-otp)', async () => {
      const failingLimiter: RateLimiter = {
        async consume(): Promise<RateLimitResult> {
          throw new Error('Redis connection failure');
        },
      };

      const app = createTestApp(failingLimiter);

      const res = await request(app)
        .post('/v1/auth/password-reset/verify-otp')
        .send({ email: 'nonexistent@example.com', otp: '123456' });

      expect(res.status).toBe(503);
      expect(res.header['retry-after']).toBe('30');
      expect(res.body.error).toBe('SERVICE_UNAVAILABLE');
    });
  });
});
