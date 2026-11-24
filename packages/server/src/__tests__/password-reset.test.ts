import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { createAuthRouter } from '../routes/auth.js';
import { createAuthController } from '../modules/auth/auth.controller.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';
import { hashPassword, verifyPassword } from '../modules/auth/password.service.js';
import { hashToken, generateOpaqueToken } from '../modules/auth/token.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { RateLimiter, RateLimitResult } from '../middleware/rateLimit.middleware.js';

describe('Password Reset Workflows', () => {
  const { prisma, state, reset } = createInMemoryDirectoryPrisma();
  const mockEmail = new MockEmailDispatcher();
  const testSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';

  beforeEach(() => {
    reset();
    mockEmail.clear();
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
      rateLimiter: customRateLimiter,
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
      expect(mockEmail.passwordResetEmails[0].deepLink).toMatch(/^rota:\/\/reset-password\//);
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

      // Second request
      await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'bob@example.com' });

      expect(state.passwordResetTokens.size).toBe(2);
      // The first token should now be expired
      expect(firstToken.expiresAt.getTime()).toBeLessThanOrEqual(Date.now());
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
      const router = createAuthRouter({ authController: controller });
      const app = createApp({ authRouter: router });

      const charlie = await prisma.user.create({
        data: {
          email: 'charlie@example.com',
          displayName: 'Charlie',
          passwordHash: await hashPassword('Password123!'),
          authEpoch: 0,
        },
      });

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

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

      const rawToken = generateOpaqueToken(32);
      const tokenHash = hashToken(rawToken);
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 minutes
        },
      });

      const res = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: rawToken,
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

      // Verify token marked used
      const tokenRecord = Array.from(state.passwordResetTokens.values())[0];
      expect(tokenRecord.usedAt).not.toBeNull();

      // Verify refresh tokens revoked
      const refreshToken = Array.from(state.refreshTokens.values())[0];
      expect(refreshToken.revokedAt).not.toBeNull();
    });

    it('enforces single-use: rejecting second redemption attempt (T-AUTH-07)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'dave@example.com',
          displayName: 'Dave',
          passwordHash: await hashPassword('OldPassword123!'),
          authEpoch: 0,
        },
      });

      const rawToken = generateOpaqueToken(32);
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(rawToken),
          expiresAt: new Date(Date.now() + 30 * 60 * 1000),
        },
      });

      // First use - succeeds
      const firstRes = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: rawToken,
          newPassword: 'NewPassword123!',
          confirmPassword: 'NewPassword123!',
        });
      expect(firstRes.status).toBe(204);

      // Second use - must fail with TOKEN_INVALID
      const secondRes = await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: rawToken,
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

      const rawToken = generateOpaqueToken(32);
      await prisma.passwordResetToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(rawToken),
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

      const tokenA = generateOpaqueToken(32);
      await prisma.passwordResetToken.create({
        data: {
          userId: unverifiedUser.id,
          tokenHash: hashToken(tokenA),
          expiresAt: new Date(Date.now() + 1800000),
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: tokenA,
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

      const tokenB = generateOpaqueToken(32);
      await prisma.passwordResetToken.create({
        data: {
          userId: verifiedUser.id,
          tokenHash: hashToken(tokenB),
          expiresAt: new Date(Date.now() + 1800000),
        },
      });

      await request(app)
        .post('/v1/auth/password-reset/confirm')
        .send({
          token: tokenB,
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
          token: generateOpaqueToken(32),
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
          token: generateOpaqueToken(32),
          newPassword: 'ValidPassword123!',
          confirmPassword: 'DifferentPassword123!',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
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
          token: generateOpaqueToken(32),
          newPassword: 'ValidLengthPassword123!',
          confirmPassword: 'ValidLengthPassword123!',
        });

      expect(res.status).toBe(503);
      expect(res.header['retry-after']).toBe('30');
      expect(res.body.error).toBe('SERVICE_UNAVAILABLE');
    });

    it('fails open for general routes (password-reset/request) when rate limiter has an outage', async () => {
      const failingLimiter: RateLimiter = {
        async consume(): Promise<RateLimitResult> {
          throw new Error('Redis connection failure');
        },
      };

      const app = createTestApp(failingLimiter);

      // password-reset/request has failClosed: false (fail-open)
      const res = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'nonexistent@example.com' });

      // Should still succeed with 202 rather than 503
      expect(res.status).toBe(202);
    });
  });
});
