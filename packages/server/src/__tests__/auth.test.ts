import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import argon2 from 'argon2';
import { createApp } from '../app.js';
import { createAuthRouter } from '../routes/auth.js';
import { createAuthController } from '../modules/auth/auth.controller.js';
import { AuthService } from '../modules/auth/auth.service.js';
import { MockEmailDispatcher } from '../modules/auth/email.service.js';
import {
  signAccessToken,
  verifyAccessToken,
  generateOpaqueToken,
  hashToken,
  timingSafeEqualString,
} from '../modules/auth/token.service.js';
import {
  hashPassword,
  verifyPassword,
  dummyVerifyPassword,
} from '../modules/auth/password.service.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { InMemoryRateLimiter } from '../middleware/rateLimit.middleware.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';

describe('Authentication & Token Infrastructure (Phase 3B)', () => {
  const testSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const { prisma, state, reset } = createInMemoryDirectoryPrisma();
  const mockEmail = new MockEmailDispatcher();
  const testRateLimiter = new InMemoryRateLimiter();

  beforeEach(() => {
    reset();
    mockEmail.clear();
    testRateLimiter.clear();
  });

  function createTestApp() {
    const authService = new AuthService({
      prisma,
      emailDispatcher: mockEmail,
      jwtSecret: testSecret,
    });
    const authMiddleware = createAuthMiddleware({
      jwtSecret: testSecret,
      prisma,
    });
    const controller = createAuthController(authService);
    const router = createAuthRouter({
      authController: controller,
      authMiddleware,
      rateLimiter: testRateLimiter,
    });
    return createApp({ authRouter: router });
  }

  describe('HS256 Built-in Crypto JWT Service', () => {
    it('signs and verifies a valid HS256 access token (T-JWT-01)', () => {
      const payload = { sub: 'user-123', sid: 'family-456', epoch: 0 };
      const token = signAccessToken(payload, testSecret, { expiresInSeconds: 900 });

      const verified = verifyAccessToken(token, testSecret);
      expect(verified.sub).toBe('user-123');
      expect(verified.sid).toBe('family-456');
      expect(verified.epoch).toBe(0);
      expect(verified.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
    });

    it('strictly enforces alg === HS256 and rejects non-HS256 tokens (T-JWT-02)', () => {
      // Craft a token with "alg": "none"
      const headerNone = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
      const payloadB64 = Buffer.from(
        JSON.stringify({ sub: 'user-123', sid: 'fam-1', epoch: 0, exp: Math.floor(Date.now() / 1000) + 900 })
      ).toString('base64url');
      const forgedNoneToken = `${headerNone}.${payloadB64}.`;

      expect(() => verifyAccessToken(forgedNoneToken, testSecret)).toThrow(/TOKEN_INVALID_ALGORITHM.*HS256/);

      // Craft a token with "alg": "RS256"
      const headerRs = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
      const forgedRsToken = `${headerRs}.${payloadB64}.somesignature`;
      expect(() => verifyAccessToken(forgedRsToken, testSecret)).toThrow(/TOKEN_INVALID_ALGORITHM.*HS256/);
    });

    it('rejects tampered signature or modified payload (T-JWT-03)', () => {
      const token = signAccessToken({ sub: 'user-1', sid: 'fam-1', epoch: 0 }, testSecret);
      const parts = token.split('.');

      // Tampered payload
      const tamperedPayload = Buffer.from(
        JSON.stringify({ sub: 'user-hacked', sid: 'fam-1', epoch: 0, exp: Math.floor(Date.now() / 1000) + 900 })
      ).toString('base64url');
      const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

      expect(() => verifyAccessToken(tamperedToken, testSecret)).toThrow(/TOKEN_INVALID_SIGNATURE/);

      // Tampered signature
      const badSigToken = `${parts[0]}.${parts[1]}.badsignaturecharacters`;
      expect(() => verifyAccessToken(badSigToken, testSecret)).toThrow(/TOKEN_INVALID_SIGNATURE/);
    });

    it('rejects expired tokens (T-JWT-04)', () => {
      // Sign token with -10 seconds
      const token = signAccessToken({ sub: 'user-1', sid: 'fam-1', epoch: 0 }, testSecret, { expiresInSeconds: -10 });
      expect(() => verifyAccessToken(token, testSecret)).toThrow(/TOKEN_EXPIRED/);
    });

    it('rejects malformed tokens (T-JWT-05)', () => {
      expect(() => verifyAccessToken('only-one-part', testSecret)).toThrow(/TOKEN_MALFORMED/);
      expect(() => verifyAccessToken('part1.part2', testSecret)).toThrow(/TOKEN_MALFORMED/);
      expect(() => verifyAccessToken('part1.part2.part3.part4', testSecret)).toThrow(/TOKEN_MALFORMED/);
    });

    it('rejects secrets shorter than 32 characters', () => {
      expect(() => signAccessToken({ sub: 'u', sid: 's', epoch: 0 }, 'short-secret')).toThrow(/at least 32 characters/);
    });

    it('compares strings safely in constant time', () => {
      expect(timingSafeEqualString('secret-token-1234', 'secret-token-1234')).toBe(true);
      expect(timingSafeEqualString('secret-token-1234', 'secret-token-5678')).toBe(false);
      expect(timingSafeEqualString('secret-token-1234', 'short')).toBe(false);
    });

    it('strictly validates required claims (sub, sid, epoch, iat, exp) and rejects missing or invalid types (S-04)', () => {
      function signRawPayload(rawPayload: unknown): string {
        const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
        const payload = Buffer.from(JSON.stringify(rawPayload)).toString('base64url');
        const data = `${header}.${payload}`;
        const sig = crypto.createHmac('sha256', testSecret).update(data).digest().toString('base64url');
        return `${data}.${sig}`;
      }

      const validBase = {
        sub: 'user-1',
        sid: 'sid-1',
        epoch: 0,
        iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 900,
      };

      // Non-object payload
      expect(() => verifyAccessToken(signRawPayload('string-payload'), testSecret)).toThrow(/must be a non-null object/);
      expect(() => verifyAccessToken(signRawPayload([1, 2, 3]), testSecret)).toThrow(/must be a non-null object/);

      // Missing or invalid sub
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, sub: undefined }), testSecret)).toThrow(/sub claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, sub: '' }), testSecret)).toThrow(/sub claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, sub: 12345 }), testSecret)).toThrow(/sub claim/);

      // Missing or invalid sid
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, sid: undefined }), testSecret)).toThrow(/sid claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, sid: '  ' }), testSecret)).toThrow(/sid claim/);

      // Missing or invalid epoch
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, epoch: undefined }), testSecret)).toThrow(/epoch claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, epoch: -1 }), testSecret)).toThrow(/epoch claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, epoch: 1.5 }), testSecret)).toThrow(/epoch claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, epoch: '0' }), testSecret)).toThrow(/epoch claim/);

      // Missing or invalid iat
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, iat: undefined }), testSecret)).toThrow(/iat claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, iat: -5 }), testSecret)).toThrow(/iat claim/);

      // Missing or invalid exp
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, exp: undefined }), testSecret)).toThrow(/exp claim/);
      expect(() => verifyAccessToken(signRawPayload({ ...validBase, exp: 'not-a-number' }), testSecret)).toThrow(/exp claim/);
    });
  });

  describe('Argon2id Password Service', () => {
    it('hashes passwords using Argon2id ($argon2id$)', async () => {
      const hash = await hashPassword('MySecurePassword123!');
      expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,p=1,t=3\$/);

      const isValid = await verifyPassword(hash, 'MySecurePassword123!');
      expect(isValid).toBe(true);

      const isInvalid = await verifyPassword(hash, 'WrongPassword456!');
      expect(isInvalid).toBe(false);
    });

    it('executes dummyVerifyPassword safely for timing attack mitigation (T-AUTH-11)', async () => {
      const result = await dummyVerifyPassword();
      expect(result).toBe(false);
    });

    it('safely handles unexpected Argon2 failures in dummyVerifyPassword with sanitized diagnostic', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const verifySpy = vi.spyOn(argon2, 'verify').mockRejectedValueOnce(new Error('Simulated native binding allocation fault'));

      const result = await dummyVerifyPassword();
      expect(result).toBe(false);

      expect(errorSpy).toHaveBeenCalledWith(
        '[SECURITY_ALERT] Dummy password verification failed; timing defense degraded.'
      );

      errorSpy.mockRestore();
      verifySpy.mockRestore();
    });
  });

  describe('POST /v1/auth/register', () => {
    it('successfully registers, hashes password, enqueues ev_ verification token, and omits confirmPassword from DB (T-AUTH-01)', async () => {
      const app = createTestApp();

      const res = await request(app)
        .post('/v1/auth/register')
        .send({
          displayName: 'Jane Doe',
          email: 'jane@example.com',
          password: 'Password12345!',
          confirmPassword: 'Password12345!',
        });

      expect(res.status).toBe(201);
      expect(res.body.user).toEqual({
        id: expect.any(String),
        email: 'jane@example.com',
        displayName: 'Jane Doe',
        emailVerified: false,
        profileComplete: true,
      });
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();

      // Check DB user
      const dbUser = state.users.get(res.body.user.id);
      expect(dbUser).toBeDefined();
      expect(dbUser.passwordHash).toMatch(/^\$argon2id\$/);
      expect(dbUser.authEpoch).toBe(0);
      expect(dbUser.emailVerifiedAt).toBeNull();
      // Ensure confirmPassword was never stored on user
      expect((dbUser as any).confirmPassword).toBeUndefined();

      // Check email verification token & dispatch
      expect(state.emailVerificationTokens.size).toBe(1);
      expect(mockEmail.verificationEmails).toHaveLength(1);
      const emailJob = mockEmail.verificationEmails[0];
      expect(emailJob.email).toBe('jane@example.com');
      expect(emailJob.otp).toMatch(/^\d{6}$/);
    });

    it('rejects registration when confirmPassword does not match', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/v1/auth/register')
        .send({
          displayName: 'Jane Doe',
          email: 'jane2@example.com',
          password: 'Password12345!',
          confirmPassword: 'MismatchPassword999!',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects registration with duplicate email for verified user (409 EMAIL_UNAVAILABLE)', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'duplicate@example.com',
          displayName: 'First User',
          passwordHash: await hashPassword('Password12345!'),
          authEpoch: 0,
          emailVerifiedAt: new Date(),
        },
      });

      const res = await request(app)
        .post('/v1/auth/register')
        .send({
          displayName: 'Second User',
          email: 'duplicate@example.com',
          password: 'Password12345!',
          confirmPassword: 'Password12345!',
        });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('EMAIL_UNAVAILABLE');
    });

    it('safe registration handling when email delivery fails: creates user, issues session, does not delete user, and logs failure (BUG-008)', async () => {
      const failingDispatcher = {
        ...mockEmail,
        sendVerificationEmail: vi.fn().mockRejectedValue(new Error('Email service temporarily unavailable')),
      };
      const authService = new AuthService({
        prisma,
        emailDispatcher: failingDispatcher as any,
        jwtSecret: testSecret,
      });
      const controller = createAuthController(authService);
      const router = createAuthRouter({ authController: controller, rateLimiter: testRateLimiter });
      const app = createApp({ authRouter: router });

      const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      try {
        const res = await request(app)
          .post('/v1/auth/register')
          .send({
            displayName: 'Bob Unsent',
            email: 'bob.unsent@example.com',
            password: 'Password12345!',
            confirmPassword: 'Password12345!',
          });

        expect(res.status).toBe(201);
        expect(res.body.user.email).toBe('bob.unsent@example.com');
        expect(res.body.user.emailVerified).toBe(false);
        expect(res.body.accessToken).toBeDefined();

        // Verify user was NOT deleted
        const dbUser = state.users.get(res.body.user.id);
        expect(dbUser).toBeDefined();
        expect(dbUser.emailVerifiedAt).toBeNull();

        // Verify token was stored
        expect(state.emailVerificationTokens.size).toBe(1);

        // Verify structured logging without leaking email, raw verification token or password
        expect(consoleSpy).toHaveBeenCalledWith(
          '[AUTH_EMAIL_DISPATCH_FAILED]',
          expect.objectContaining({
            event: 'registration_verification_email',
            userId: res.body.user.id,
            errorCode: expect.any(String),
            timestamp: expect.any(String),
          })
        );
        const loggedCall = consoleSpy.mock.calls.find((call) =>
          call[0] === '[AUTH_EMAIL_DISPATCH_FAILED]'
        );
        expect(JSON.stringify(loggedCall)).not.toContain('bob.unsent@example.com');
        expect(JSON.stringify(loggedCall)).not.toContain('ev_');
        expect(JSON.stringify(loggedCall)).not.toContain('Password12345!');
      } finally {
        consoleSpy.mockRestore();
      }
    });

    it('safely recovers existing unverified account when identical registration credentials are submitted (BUG-008)', async () => {
      const app = createTestApp();
      // Pre-existing unverified user
      const existingUser = await prisma.user.create({
        data: {
          email: 'unverified.recovery@example.com',
          displayName: 'Unverified User',
          passwordHash: await hashPassword('MatchingPassword123!'),
          authEpoch: 0,
          emailVerifiedAt: null,
        },
      });

      const res = await request(app)
        .post('/v1/auth/register')
        .send({
          displayName: 'Unverified User',
          email: 'unverified.recovery@example.com',
          password: 'MatchingPassword123!',
          confirmPassword: 'MatchingPassword123!',
        });

      expect(res.status).toBe(201);
      expect(res.body.user.id).toBe(existingUser.id);
      expect(res.body.user.emailVerified).toBe(false);
      expect(res.body.accessToken).toBeDefined();

      // Fresh verification token re-enqueued
      expect(mockEmail.verificationEmails).toHaveLength(1);
      expect(mockEmail.verificationEmails[0].email).toBe('unverified.recovery@example.com');
    });

    it('rejects registration of existing unverified account when password does not match (BUG-008)', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'unverified.mismatch@example.com',
          displayName: 'Original Unverified User',
          passwordHash: await hashPassword('CorrectPassword123!'),
          authEpoch: 0,
          emailVerifiedAt: null,
        },
      });

      const res = await request(app)
        .post('/v1/auth/register')
        .send({
          displayName: 'Attacker User',
          email: 'unverified.mismatch@example.com',
          password: 'WrongPassword999!',
          confirmPassword: 'WrongPassword999!',
        });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('EMAIL_UNAVAILABLE');
      // No verification email sent to attacker
      expect(mockEmail.verificationEmails).toHaveLength(0);
    });

    it('translates Prisma P2002 unique constraint error into 409 EMAIL_UNAVAILABLE (D-01)', async () => {
      const mockP2002Prisma = {
        ...prisma,
        user: {
          ...prisma.user,
          findUnique: async () => null, // passes pre-check
          create: async () => {
            const p2002Error: any = new Error('Unique constraint failed on the fields: (`email`)');
            p2002Error.code = 'P2002';
            p2002Error.meta = { target: ['email'] };
            throw p2002Error;
          },
        },
      };

      const authService = new AuthService({
        prisma: mockP2002Prisma as any,
        emailDispatcher: mockEmail,
        jwtSecret: testSecret,
      });
      const controller = createAuthController(authService);
      const router = createAuthRouter({ authController: controller, rateLimiter: testRateLimiter });
      const app = createApp({ authRouter: router });

      const res = await request(app)
        .post('/v1/auth/register')
        .send({
          displayName: 'Race User',
          email: 'race@example.com',
          password: 'Password12345!',
          confirmPassword: 'Password12345!',
        });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        error: 'EMAIL_UNAVAILABLE',
        message: 'An account with this email address already exists',
      });
    });

    it('returns consistent JSON 500 on unexpected internal errors without leaking details (D-01)', async () => {
      const mockFailingPrisma = {
        ...prisma,
        user: {
          ...prisma.user,
          findUnique: async () => {
            throw new Error('Database disk I/O failure');
          },
        },
      };

      const authService = new AuthService({
        prisma: mockFailingPrisma as any,
        emailDispatcher: mockEmail,
        jwtSecret: testSecret,
      });
      const controller = createAuthController(authService);
      const router = createAuthRouter({ authController: controller, rateLimiter: testRateLimiter });
      const app = createApp({ authRouter: router });

      const res = await request(app)
        .post('/v1/auth/register')
        .send({
          displayName: 'Crash User',
          email: 'crash@example.com',
          password: 'Password12345!',
          confirmPassword: 'Password12345!',
        });

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        error: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected internal error occurred',
      });
      expect(res.text).not.toContain('Database disk I/O failure');
    });
  });

  describe('POST /v1/auth/login', () => {
    it('returns tokens and user profile on successful login', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'login@example.com',
          displayName: 'Login User',
          passwordHash: await hashPassword('ValidPass123!'),
          emailVerifiedAt: null,
          authEpoch: 0,
        },
      });

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          email: 'login@example.com',
          password: 'ValidPass123!',
          deviceId: 'android-phone',
        });

      expect(res.status).toBe(200);
      expect(res.body.user.email).toBe('login@example.com');
      expect(res.body.user.emailVerified).toBe(false); // OQ-AUTH-02
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();
    });

    it('returns 401 INVALID_CREDENTIALS for wrong password', async () => {
      const app = createTestApp();
      await prisma.user.create({
        data: {
          email: 'login2@example.com',
          displayName: 'Login User 2',
          passwordHash: await hashPassword('ValidPass123!'),
          authEpoch: 0,
        },
      });

      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          email: 'login2@example.com',
          password: 'WrongPassword!',
        });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('INVALID_CREDENTIALS');
    });

    it('returns 401 INVALID_CREDENTIALS and executes dummy hash for unknown email (T-AUTH-11)', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/v1/auth/login')
        .send({
          email: 'unknown-email@example.com',
          password: 'SomePassword123!',
        });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('INVALID_CREDENTIALS');
    });
  });

  describe('Email Verification Workflows', () => {
    it('confirms email with valid 6-digit OTP and rejects reuse (T-AUTH-10)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'verify@example.com',
          displayName: 'Verify User',
          passwordHash: await hashPassword('Pass1234567!'),
          emailVerifiedAt: null,
          authEpoch: 0,
        },
      });

      const accessToken = signAccessToken(
        { sub: user.id, sid: 'session-1', epoch: user.authEpoch },
        testSecret
      );

      // Trigger OTP issuance
      await request(app)
        .post('/v1/auth/verify-email/request')
        .set('Authorization', `Bearer ${accessToken}`)
        .send();

      expect(mockEmail.verificationEmails).toHaveLength(1);
      const otp = mockEmail.verificationEmails[0].otp;
      expect(otp).toMatch(/^\d{6}$/);

      // Confirm with correct OTP - succeeds
      const res = await request(app)
        .post('/v1/auth/verify-email/confirm')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ otp });

      expect(res.status).toBe(200);
      expect(res.body.verified).toBe(true);

      const updatedUser = state.users.get(user.id);
      expect(updatedUser.emailVerifiedAt).toBeInstanceOf(Date);

      // Re-use attempt - fails with TOKEN_INVALID
      const reuseRes = await request(app)
        .post('/v1/auth/verify-email/confirm')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ otp });

      expect(reuseRes.status).toBe(400);
      expect(reuseRes.body.error).toBe('TOKEN_INVALID');
    });

    it('rejects invalid OTP format (T-AUTH-12-PURPOSE)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'invalidotp@example.com',
          displayName: 'Invalid OTP User',
          passwordHash: await hashPassword('Pass1234567!'),
          emailVerifiedAt: null,
          authEpoch: 0,
        },
      });

      const accessToken = signAccessToken(
        { sub: user.id, sid: 'session-1', epoch: user.authEpoch },
        testSecret
      );

      const res = await request(app)
        .post('/v1/auth/verify-email/confirm')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({ otp: '123' }); // Not 6 digits

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects unauthenticated verification requests', async () => {
      const app = createTestApp();
      const res = await request(app)
        .post('/v1/auth/verify-email/confirm')
        .send({ otp: '123456' });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('resends verification OTP on authenticated request', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'resend@example.com',
          displayName: 'Resend User',
          passwordHash: await hashPassword('Pass1234567!'),
          emailVerifiedAt: null,
          authEpoch: 0,
        },
      });

      const accessToken = signAccessToken(
        { sub: user.id, sid: 'session-1', epoch: user.authEpoch },
        testSecret
      );

      const res = await request(app)
        .post('/v1/auth/verify-email/request')
        .set('Authorization', `Bearer ${accessToken}`)
        .send();

      expect(res.status).toBe(202);
      expect(mockEmail.verificationEmails).toHaveLength(1);
      expect(mockEmail.verificationEmails[0].email).toBe('resend@example.com');
      expect(mockEmail.verificationEmails[0].otp).toMatch(/^\d{6}$/);
    });
  });

  describe('Refresh Token Rotation & Strict Reuse Detection', () => {
    it('rotates refresh token in the same family on valid refresh', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'refresh@example.com',
          displayName: 'Refresh User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });

      const familyId = crypto.randomUUID();
      const rawInitialToken = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawInitialToken),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      const res = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawInitialToken });

      expect(res.status).toBe(200);
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();
      expect(res.body.refreshToken).not.toBe(rawInitialToken);

      // Verify the new token was created in the same family
      const newHash = hashToken(res.body.refreshToken);
      const newRecord = Array.from(state.refreshTokens.values()).find((r) => r.tokenHash === newHash);
      expect(newRecord).toBeDefined();
      expect(newRecord.familyId).toBe(familyId);
    });

    it('rolls back in-memory mutations across state collections when an interactive transaction throws', async () => {
      // NOTE: This test validates that the in-memory test double correctly simulates transaction rollback
      // across all state collections when a transaction callback throws an error.
      // This verifies test-double fidelity and application rollback expectations; it does not prove real PostgreSQL transaction isolation.
      const initialUserCount = state.users.size;
      const initialTokenCount = state.refreshTokens.size;

      await expect(
        prisma.$transaction(async (tx) => {
          await tx.user.create({
            data: {
              email: 'rollback-test@example.com',
              displayName: 'Rollback User',
              passwordHash: 'dummy-hash',
              authEpoch: 0,
            },
          });
          await tx.refreshToken.create({
            data: {
              userId: 'user-rollback',
              familyId: 'family-rollback',
              deviceId: 'web',
              tokenHash: 'dummy-token-hash',
              expiresAt: new Date(Date.now() + 86400000),
            },
          });
          throw new Error('Simulated transaction failure');
        })
      ).rejects.toThrow('Simulated transaction failure');

      // Verify that mutations inside the failed transaction were completely rolled back
      expect(state.users.size).toBe(initialUserCount);
      expect(state.refreshTokens.size).toBe(initialTokenCount);
      expect(Array.from(state.users.values()).find((u) => u.email === 'rollback-test@example.com')).toBeUndefined();
    });

    it('triggers strict reuse detection: revokes entire family after transaction and persists revocation (T-AUTH-02, T-AUTH-03)', async () => {
      // NOTE: This test verifies that reuse detection executes family revocation outside the transaction
      // so the revocation is committed and not rolled back. It tests application logic and test-double
      // rollback behavior; it does not prove real PostgreSQL concurrency behavior.
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'reuse@example.com',
          displayName: 'Reuse User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });

      const familyId = crypto.randomUUID();
      const rawTokenA = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawTokenA),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Legitimate refresh: consumes Token A, yields Token B
      const legitRes = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA });
      expect(legitRes.status).toBe(200);
      const rawTokenB = legitRes.body.refreshToken;

      // Attacker replays consumed Token A (T-AUTH-02)
      const reuseRes = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA });

      expect(reuseRes.status).toBe(401);
      expect(reuseRes.body.error).toBe('REFRESH_REUSED');

      // Verify entire family is now revoked and persisted in the database
      const familyTokens = Array.from(state.refreshTokens.values()).filter((r) => r.familyId === familyId);
      expect(familyTokens).toHaveLength(2); // Only Token A and Token B exist; no successor was created for the replay
      for (const record of familyTokens) {
        expect(record.revokedAt).not.toBeNull();
      }

      // Subsequent attempt with Token B from the revoked family also fails (T-AUTH-03)
      const postRevocationRes = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenB });

      expect(postRevocationRes.status).toBe(401);
      expect(postRevocationRes.body.error).toBe('REFRESH_REUSED');
    });

    it('rejects expired refresh token (T-AUTH-04)', async () => {
      const app = createTestApp();
      const rawExpired = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: 'user-expired',
          familyId: 'fam-exp',
          deviceId: 'web',
          tokenHash: hashToken(rawExpired),
          expiresAt: new Date(Date.now() - 5000), // 5 seconds ago
        },
      });

      const res = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawExpired });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('REFRESH_INVALID');
    });

    it('prevents concurrent double-consumption of the same refresh token via atomic conditional update (S-01)', async () => {
      // NOTE: This test exercises the atomic conditional update logic (where: { id, usedAt: null, revokedAt: null })
      // and verifies that the loser of the race cannot receive a successor token and the family is revoked.
      // This validates application logic and test-double rollback behavior; it does not prove real PostgreSQL concurrency behavior.
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'atomic@example.com',
          displayName: 'Atomic User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });

      const familyId = crypto.randomUUID();
      const rawToken = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawToken),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Simulate a concurrent race: Request 1 and Request 2 both submit the same rawToken simultaneously
      const [res1, res2] = await Promise.all([
        request(app).post('/v1/auth/refresh').send({ refreshToken: rawToken }),
        request(app).post('/v1/auth/refresh').send({ refreshToken: rawToken }),
      ]);

      const statuses = [res1.status, res2.status].sort();
      // One request should succeed with 200, and the loser must be rejected with 401 REFRESH_REUSED
      expect(statuses).not.toEqual([200, 200]);
      expect(statuses).toContain(401);

      // Verify that the concurrent-claim loser did not receive a successor token:
      // Exactly 1 successor token was created for the winning request, so total tokens in the family is exactly 2.
      const familyTokens = Array.from(state.refreshTokens.values()).filter((r) => r.familyId === familyId);
      expect(familyTokens).toHaveLength(2);

      // Verify that family is ultimately revoked by reuse handling
      const revokedTokens = familyTokens.filter((r) => r.revokedAt !== null);
      expect(revokedTokens.length).toBeGreaterThan(0);
    });

    it('safely logs diagnostic and returns HTTP 401 if family revocation write fails during reuse detection', async () => {
      // NOTE: Tests the failure path where the separate family-revocation write outside the transaction fails.
      // Validates that a sanitized diagnostic is logged and a safe 401 error response is preserved.
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'revocation-failure@example.com',
          displayName: 'Revocation Failure User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });

      const familyId = crypto.randomUUID();
      const rawToken = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawToken),
          expiresAt: new Date(Date.now() + 86400000),
          usedAt: new Date(), // Already used!
        },
      });

      // Mock updateMany on prisma to simulate database write failure during family revocation
      const originalUpdateMany = prisma.refreshToken.updateMany;
      prisma.refreshToken.updateMany = async () => {
        throw new Error('Database connection dropped during revocation');
      };

      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      try {
        const res = await request(app)
          .post('/v1/auth/refresh')
          .send({ refreshToken: rawToken });

        expect(res.status).toBe(401);
        expect(res.body.error).toBe('REFRESH_REUSED');
        expect(consoleErrorSpy).toHaveBeenCalledWith(
          '[SECURITY] Failed to write family revocation during reuse detection',
          expect.objectContaining({
            familyId,
            error: 'Database connection dropped during revocation',
          })
        );
      } finally {
        prisma.refreshToken.updateMany = originalUpdateMany;
        consoleErrorSpy.mockRestore();
      }
    });

    it('allows only the narrowly constrained 10s same-device retry (FR-008a, T-AUTH-15)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'grace@example.com',
          displayName: 'Grace User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });
      const familyId = crypto.randomUUID();
      const rawTokenA = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawTokenA),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      const legitimate = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA, deviceId: 'web' });
      expect(legitimate.status).toBe(200);

      const retry = await request(app)
        .post('/v1/auth/refresh')
        .set('Authorization', `Bearer ${legitimate.body.accessToken}`)
        .send({ refreshToken: rawTokenA, deviceId: 'web' });

      expect(retry.status).toBe(200);
      expect(retry.body.refreshToken).not.toBe(legitimate.body.refreshToken);

      const familyTokens = Array.from(state.refreshTokens.values()).filter(
        (record) => record.familyId === familyId
      );
      expect(familyTokens).toHaveLength(3);
      const predecessor = familyTokens.find(
        (record) => record.tokenHash === hashToken(legitimate.body.refreshToken)
      );
      const replacement = familyTokens.find(
        (record) => record.tokenHash === hashToken(retry.body.refreshToken)
      );
      expect(predecessor?.revokedAt).not.toBeNull();
      expect(replacement?.revokedAt).toBeNull();
      expect(replacement?.deviceId).toBe('web');
      expect(familyTokens.some((record) => record.revokedAt !== null && record.tokenHash === hashToken(rawTokenA))).toBe(false);

      const replacementUse = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: retry.body.refreshToken, deviceId: 'web' });
      expect(replacementUse.status).toBe(200);
    });

    it('revokes the family when a used token has no server-issued session proof', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'no-proof@example.com',
          displayName: 'No Proof User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });
      const familyId = crypto.randomUUID();
      const rawTokenA = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawTokenA),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      const legitimate = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA, deviceId: 'web' });
      expect(legitimate.status).toBe(200);

      const replay = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA, deviceId: 'web' });
      expect(replay.status).toBe(401);
      expect(replay.body.error).toBe('REFRESH_REUSED');

      const familyTokens = Array.from(state.refreshTokens.values()).filter(
        (record) => record.familyId === familyId
      );
      expect(familyTokens.every((record) => record.revokedAt !== null)).toBe(true);
    });

    it('rejects grace when device identity or session proof does not match', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'grace-mismatch@example.com',
          displayName: 'Grace Mismatch User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });
      const familyId = crypto.randomUUID();
      const rawTokenA = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawTokenA),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      const legitimate = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA, deviceId: 'web' });
      expect(legitimate.status).toBe(200);

      const wrongDevice = await request(app)
        .post('/v1/auth/refresh')
        .set('Authorization', `Bearer ${legitimate.body.accessToken}`)
        .send({ refreshToken: rawTokenA, deviceId: 'other-device' });
      expect(wrongDevice.status).toBe(401);
      expect(wrongDevice.body.error).toBe('REFRESH_REUSED');
    });

    it('revokes the family when reuse occurs outside the 10-second window', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'grace-expired@example.com',
          displayName: 'Grace Expired User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });
      const familyId = crypto.randomUUID();
      const rawTokenA = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawTokenA),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      const legitimate = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA, deviceId: 'web' });
      expect(legitimate.status).toBe(200);

      const original = Array.from(state.refreshTokens.values()).find(
        (record) => record.tokenHash === hashToken(rawTokenA)
      );
      expect(original).toBeDefined();
      original!.usedAt = new Date(Date.now() - 11_000);

      const replay = await request(app)
        .post('/v1/auth/refresh')
        .set('Authorization', `Bearer ${legitimate.body.accessToken}`)
        .send({ refreshToken: rawTokenA, deviceId: 'web' });
      expect(replay.status).toBe(401);
      expect(replay.body.error).toBe('REFRESH_REUSED');

      const familyTokens = Array.from(state.refreshTokens.values()).filter(
        (record) => record.familyId === familyId
      );
      expect(familyTokens.every((record) => record.revokedAt !== null)).toBe(true);
    });

    it('serializes concurrent grace retries so only one successor remains usable', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'grace-race@example.com',
          displayName: 'Grace Race User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });
      const familyId = crypto.randomUUID();
      const rawTokenA = generateOpaqueToken(32);
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken(rawTokenA),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      const legitimate = await request(app)
        .post('/v1/auth/refresh')
        .send({ refreshToken: rawTokenA, deviceId: 'web' });
      expect(legitimate.status).toBe(200);

      const [first, second] = await Promise.all([
        request(app)
          .post('/v1/auth/refresh')
          .set('Authorization', `Bearer ${legitimate.body.accessToken}`)
          .send({ refreshToken: rawTokenA, deviceId: 'web' }),
        request(app)
          .post('/v1/auth/refresh')
          .set('Authorization', `Bearer ${legitimate.body.accessToken}`)
          .send({ refreshToken: rawTokenA, deviceId: 'web' }),
      ]);

      expect([first.status, second.status].sort()).toEqual([200, 200]);
      const familyTokens = Array.from(state.refreshTokens.values()).filter(
        (record) => record.familyId === familyId
      );
      expect(familyTokens).toHaveLength(4);
      // Only the final successor is usable; each grace retry revoked its predecessor.
      const usableSuccessors = familyTokens.filter(
        (record) => record.usedAt === null && record.revokedAt === null
      );
      expect(usableSuccessors).toHaveLength(1);
    });
  });

  describe('Logout & Session Invalidation Workflows', () => {
    it('revokes current family on single logout (FR-010)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'logout@example.com',
          displayName: 'Logout User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });

      const familyId = crypto.randomUUID();
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'phone',
          tokenHash: hashToken('some-token'),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      const accessToken = signAccessToken({ sub: user.id, sid: familyId, epoch: 0 }, testSecret);

      const res = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(204);

      const tokenRecord = Array.from(state.refreshTokens.values())[0];
      expect(tokenRecord.revokedAt).not.toBeNull();
    });

    it('logout-all bumps authEpoch, revokes all refresh tokens, and purges devices (T-AUTH-05)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'logoutall@example.com',
          displayName: 'Logout All User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });

      // Add two refresh token families
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId: 'fam-1',
          deviceId: 'device-1',
          tokenHash: hashToken('token-1'),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId: 'fam-2',
          deviceId: 'device-2',
          tokenHash: hashToken('token-2'),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });

      // Add a registered device
      state.devices.set('device-1', { id: 'device-1', userId: user.id });

      const accessToken = signAccessToken({ sub: user.id, sid: 'fam-1', epoch: 0 }, testSecret);

      const res = await request(app)
        .post('/v1/auth/logout-all')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(res.status).toBe(204);

      // Verify authEpoch bumped
      const updatedUser = state.users.get(user.id);
      expect(updatedUser.authEpoch).toBe(1);

      // Verify all refresh tokens revoked
      for (const record of state.refreshTokens.values()) {
        expect(record.revokedAt).not.toBeNull();
      }

      // Verify devices purged
      expect(state.devices.size).toBe(0);
    });

    it('rejects access tokens with stale authEpoch with 401 TOKEN_EXPIRED (T-AUTH-06)', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'stale@example.com',
          displayName: 'Stale User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 2, // Current epoch is 2
        },
      });

      // Token was signed with stale epoch 1
      const staleToken = signAccessToken({ sub: user.id, sid: 'fam-old', epoch: 1 }, testSecret);

      const res = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', `Bearer ${staleToken}`);

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('TOKEN_EXPIRED');
    });

    it('rejects requests without Bearer token', async () => {
      const app = createTestApp();
      const res = await request(app).post('/v1/auth/logout');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('rejects signed access tokens with missing sub or sid claims before querying database (S-04)', async () => {
      const app = createTestApp();
      // Token signed with valid secret but missing sub
      const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
      const payload = Buffer.from(
        JSON.stringify({ sid: 'sid-1', epoch: 0, iat: 1000, exp: Math.floor(Date.now() / 1000) + 900 })
      ).toString('base64url');
      const data = `${header}.${payload}`;
      const sig = crypto.createHmac('sha256', testSecret).update(data).digest().toString('base64url');
      const tokenWithoutSub = `${data}.${sig}`;

      const res = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', `Bearer ${tokenWithoutSub}`);

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('TOKEN_INVALID');
    });

    it('handles malformed, empty, or array Authorization headers safely without 500 error (BUG-047)', async () => {
      const app = createTestApp();

      // 1. Non-Bearer scheme
      const resBasic = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', 'Basic dXNlcjpwYXNz');
      expect(resBasic.status).toBe(401);
      expect(resBasic.body.error).toBe('UNAUTHORIZED');

      // 2. Empty Bearer header (whitespace only)
      const resEmpty = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', 'Bearer    ');
      expect(resEmpty.status).toBe(401);
      expect(resEmpty.body.error).toBe('UNAUTHORIZED');

      // 3. Array header handling in middleware
      const authMiddleware = createAuthMiddleware({ jwtSecret: testSecret, prisma });
      let statusCalled = 0;
      let jsonBody: any = null;
      let nextCalled = false;
      const mockRes: any = {
        status: (code: number) => {
          statusCalled = code;
          return {
            json: (body: any) => {
              jsonBody = body;
            },
          };
        },
      };

      await authMiddleware(
        { headers: { authorization: ['Bearer invalid.token.value', 'Bearer secondary'] } } as any,
        mockRes,
        () => {
          nextCalled = true;
        }
      );
      expect(statusCalled).toBe(401);
      expect(jsonBody.error).toBe('UNAUTHORIZED');
      expect(jsonBody.message).toMatch(/Ambiguous Authorization header/);
      expect(nextCalled).toBe(false);

      // 4. Case-insensitive bearer prefix check with valid token
      const user = await prisma.user.create({
        data: {
          email: 'case@example.com',
          displayName: 'Case User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });
      const validToken = signAccessToken({ sub: user.id, sid: 'fam-case', epoch: 0 }, testSecret);
      const resCase = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', `bearer ${validToken}`);
      expect(resCase.status).toBe(204);
    });
  });

  describe('Authorization Header Ambiguity (INT-1)', () => {
    it('rejects real HTTP duplicate Authorization headers and preserves single-header Bearer auth', async () => {
      const app = createTestApp();
      const user = await prisma.user.create({
        data: {
          email: 'ambiguous-header@example.com',
          displayName: 'Ambiguous Header User',
          passwordHash: await hashPassword('Pass1234567!'),
          authEpoch: 0,
        },
      });
      const familyId = crypto.randomUUID();
      await prisma.refreshToken.create({
        data: {
          userId: user.id,
          familyId,
          deviceId: 'web',
          tokenHash: hashToken('ambiguous-family-token'),
          expiresAt: new Date(Date.now() + 86400000),
        },
      });
      const validToken = signAccessToken({ sub: user.id, sid: familyId, epoch: 0 }, testSecret);

      // Supertest sends two actual Authorization header lines; Node exposes both in req.rawHeaders.
      const duplicateRes = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', [`Bearer ${validToken}`, 'Bearer secondary-token']);

      expect(duplicateRes.status).toBe(401);
      expect(duplicateRes.body.error).toBe('UNAUTHORIZED');
      expect(duplicateRes.body.message).toMatch(/Ambiguous Authorization header/);

      // The rejected ambiguous request must not mutate the session.
      const singleRes = await request(app)
        .post('/v1/auth/logout')
        .set('Authorization', `bearer ${validToken}`);
      expect(singleRes.status).toBe(204);
    });
  });
});
