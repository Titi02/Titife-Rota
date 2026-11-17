/**
 * Rota Server — Dual-Key Rate Limiting & Concurrency Integration Tests
 * Authority: Security Remediation Plan Section 2.2
 * Verifies account-aware and IP-based rate limiting, in-memory concurrency,
 * malformed email fallback, account isolation, password reset independence,
 * and fail-open outage behavior.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { createAuthRouter } from '../routes/auth.js';
import { createAuthController } from '../modules/auth/auth.controller.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { InMemoryRateLimiter, RateLimiter } from '../middleware/rateLimit.middleware.js';
import { hashPassword } from '../modules/auth/password.service.js';

describe('Authentication Dual-Key Rate Limiting & Concurrency', () => {
  const { prisma, reset } = createInMemoryDirectoryPrisma();
  const mockEmail = new MockEmailDispatcher();
  const testSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';

  beforeEach(() => {
    reset();
    mockEmail.clear();
  });

  function createTestApp(customRateLimiter?: RateLimiter, trustProxy: boolean = true) {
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
    return createApp({ authRouter: router, trustProxy });
  }

  describe('Distributed Login Attack Protection (Account-Aware Limiting)', () => {
    it('blocks after 10 failed login attempts on a single account across 10 distinct IP addresses', async () => {
      const limiter = new InMemoryRateLimiter();
      const app = createTestApp(limiter);

      // Create existing test user
      await prisma.user.create({
        data: {
          email: 'target@example.com',
          displayName: 'Target User',
          passwordHash: await hashPassword('CorrectPassword123!'),
          authEpoch: 0,
        },
      });

      // Dispatch 10 attempts from 10 distinct IPs (simulating distributed proxy/botnet)
      for (let i = 1; i <= 10; i++) {
        const ip = `192.168.1.${i}`;
        const res = await request(app)
          .post('/v1/auth/login')
          .set('X-Forwarded-For', ip)
          .send({ email: 'target@example.com', password: 'WrongPassword!' });

        expect(res.status).toBe(401);
        expect(res.body.error).toBe('INVALID_CREDENTIALS');
      }

      // 11th attempt from an 11th distinct IP must trip the account-level limit (10 req / 15 min)
      const res11 = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-For', '192.168.1.11')
        .send({ email: 'target@example.com', password: 'WrongPassword!' });

      expect(res11.status).toBe(429);
      expect(res11.body.error).toBe('TOO_MANY_REQUESTS');
      expect(res11.header['retry-after']).toBeDefined();
    });

    it('preserves account isolation: rate-limiting account A does not block account B', async () => {
      const limiter = new InMemoryRateLimiter();
      const app = createTestApp(limiter);

      await prisma.user.create({
        data: {
          email: 'alice@example.com',
          displayName: 'Alice',
          passwordHash: await hashPassword('AliceSecret123!'),
          authEpoch: 0,
        },
      });

      await prisma.user.create({
        data: {
          email: 'bob@example.com',
          displayName: 'Bob',
          passwordHash: await hashPassword('BobSecret123!'),
          authEpoch: 0,
        },
      });

      // Exhaust Alice's 10-attempt quota
      for (let i = 1; i <= 10; i++) {
        await request(app)
          .post('/v1/auth/login')
          .set('X-Forwarded-For', `10.0.0.${i}`)
          .send({ email: 'alice@example.com', password: 'WrongPassword!' });
      }

      // Alice is now rate limited
      const aliceRes = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-For', '10.0.0.11')
        .send({ email: 'alice@example.com', password: 'WrongPassword!' });
      expect(aliceRes.status).toBe(429);

      // Bob remains completely unaffected
      const bobRes = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-For', '10.0.0.12')
        .send({ email: 'bob@example.com', password: 'BobSecret123!' });
      expect(bobRes.status).toBe(200);
      expect(bobRes.body.user.email).toBe('bob@example.com');
    });

    it('falls back to per-IP keying on malformed input without colliding on a shared key', async () => {
      const limiter = new InMemoryRateLimiter();
      const app = createTestApp(limiter, true);

      // Client A sends 10 malformed requests with whitespace email, exhausting its per-IP fallback bucket
      for (let i = 1; i <= 10; i++) {
        const res = await request(app)
          .post('/v1/auth/login')
          .set('X-Forwarded-For', '10.1.1.1')
          .send({ email: '   ' });

        expect(res.status).toBe(400);
        expect(res.body.error).toBe('VALIDATION_ERROR');
      }

      // Client A's 11th malformed request must be rate-limited (429)
      const resA11 = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-For', '10.1.1.1')
        .send({ email: '   ' });

      expect(resA11.status).toBe(429);
      expect(resA11.body.error).toBe('TOO_MANY_REQUESTS');
      expect(resA11.header['retry-after']).toBeDefined();

      // Client B from a distinct IP sends a malformed request and receives expected validation error 400 (not 429)
      const resB = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-For', '10.2.2.2')
        .send({ email: '' });

      expect(resB.status).toBe(400);
      expect(resB.body.error).toBe('VALIDATION_ERROR');
    });

    it('maintains independent password reset path when account is rate-limited on login', async () => {
      const limiter = new InMemoryRateLimiter();
      const app = createTestApp(limiter);

      const user = await prisma.user.create({
        data: {
          email: 'locked@example.com',
          displayName: 'Locked User',
          passwordHash: await hashPassword('Secret123!'),
          authEpoch: 0,
        },
      });

      // Trip account login limit
      for (let i = 1; i <= 10; i++) {
        await request(app)
          .post('/v1/auth/login')
          .set('X-Forwarded-For', `10.5.5.${i}`)
          .send({ email: 'locked@example.com', password: 'Wrong!' });
      }

      // Login is blocked
      const loginRes = await request(app)
        .post('/v1/auth/login')
        .set('X-Forwarded-For', '10.5.5.11')
        .send({ email: 'locked@example.com', password: 'Wrong!' });
      expect(loginRes.status).toBe(429);

      // Password reset request path remains functional and unblocked
      const resetRes = await request(app)
        .post('/v1/auth/password-reset/request')
        .send({ email: 'locked@example.com' });

      expect(resetRes.status).toBe(202);
      expect(mockEmail.passwordResetEmails).toHaveLength(1);
      expect(mockEmail.passwordResetEmails[0].email).toBe('locked@example.com');
    });
  });

  describe('Rate Limiter Concurrency (In-Memory Event Loop Verification)', () => {
    it('accurately limits concurrent parallel requests without race condition leaks', async () => {
      const limiter = new InMemoryRateLimiter();
      const limit = 10;
      const windowSeconds = 60;
      const testKey = 'test:concurrency:key';

      // Dispatch 20 simultaneous parallel consume calls
      const results = await Promise.all(
        Array.from({ length: 20 }, () => limiter.consume(testKey, limit, windowSeconds))
      );

      const allowedCount = results.filter((r) => r.allowed).length;
      const rejectedCount = results.filter((r) => !r.allowed).length;

      expect(allowedCount).toBe(10);
      expect(rejectedCount).toBe(10);

      const rejections = results.filter((r) => !r.allowed);
      rejections.forEach((r) => {
        expect(r.remaining).toBe(0);
        expect(r.retryAfter).toBeGreaterThan(0);
      });
    });
  });

  describe('Rate Limiter Outage Policy (PRD §8.4 / T-RATE-OUTAGE)', () => {
    it('fails open for login when the rate limiter store experiences an outage', async () => {
      const failingLimiter: RateLimiter = {
        async consume() {
          throw new Error('Redis store unreachable');
        },
      };

      const app = createTestApp(failingLimiter);
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      await prisma.user.create({
        data: {
          email: 'valid@example.com',
          displayName: 'Valid User',
          passwordHash: await hashPassword('ValidPassword123!'),
          authEpoch: 0,
        },
      });

      // Login succeeds despite limiter outage
      const res = await request(app)
        .post('/v1/auth/login')
        .send({ email: 'valid@example.com', password: 'ValidPassword123!' });

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeDefined();

      // Verified failure warning was logged
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('failing open per policy'));
      warnSpy.mockRestore();
    });
  });

  describe('Registration Rate Limiting (Account & IP)', () => {
    it('limits duplicate registration attempts to 3 per hour per account', async () => {
      const limiter = new InMemoryRateLimiter();
      const app = createTestApp(limiter);

      await prisma.user.create({
        data: {
          email: 'existing@example.com',
          displayName: 'Existing User',
          passwordHash: await hashPassword('Pass12345!'),
          authEpoch: 0,
        },
      });

      // 3 attempts on existing email return 409
      for (let i = 1; i <= 3; i++) {
        const res = await request(app)
          .post('/v1/auth/register')
          .set('X-Forwarded-For', `10.9.9.${i}`)
          .send({
            displayName: 'Existing User',
            email: 'existing@example.com',
            password: 'NewPassword123!',
            confirmPassword: 'NewPassword123!',
          });
        expect(res.status).toBe(409);
        expect(res.body.error).toBe('EMAIL_UNAVAILABLE');
      }

      // 4th attempt trips account registration limiter (3 per hour)
      const res4 = await request(app)
        .post('/v1/auth/register')
        .set('X-Forwarded-For', '10.9.9.4')
        .send({
          displayName: 'Existing User',
          email: 'existing@example.com',
          password: 'NewPassword123!',
          confirmPassword: 'NewPassword123!',
        });

      expect(res4.status).toBe(429);
      expect(res4.body.error).toBe('TOO_MANY_REQUESTS');
    });
  });
});
