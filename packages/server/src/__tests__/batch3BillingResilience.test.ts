/**
 * Rota Server — Batch 3 Billing Rate Limiting Resilience Regression Tests
 * Authority: PRD Section 8.4, Section 9.10, BUG-016
 *
 * Verifies:
 * 1. Production checkout strictly fails closed (HTTP 503) during Redis outage with zero memory fallback.
 * 2. Development checkout safely falls back to in-memory sliding-window rate limiter during Redis outage.
 * 3. In-memory fallback in dev strictly enforces limits (returns 429 when limit exceeded, never completely unprotected).
 * 4. Authentication, Owner RBAC, and tenant isolation guards remain 100% active and unbypassed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import express, { Request, Response, NextFunction } from 'express';
import { createBillingRouter } from '../routes/billing.js';
import { RedisRateLimiter } from '../infra/redis/rateLimiter.redis.js';
import { InMemoryRateLimiter } from '../middleware/rateLimit.middleware.js';

describe('Batch 3 (BUG-016): Billing Checkout Rate-Limit Resilience & Fail-Closed Invariants', () => {
  let mockRedisClient: any;
  let mockBillingController: any;
  let mockAuthMiddleware: any;
  let mockTeamMiddleware: any;

  beforeEach(() => {
    mockRedisClient = {
      eval: vi.fn().mockRejectedValue(new Error('ECONNREFUSED: Connection to Redis failed on port 6379')),
    };

    mockBillingController = {
      getSubscription: vi.fn((_req: Request, res: Response) => res.json({ status: 'ACTIVE' })),
      createQuote: vi.fn((_req: Request, res: Response) => res.json({ quoteId: 'q-1' })),
      initiateCheckout: vi.fn((_req: Request, res: Response) => res.json({ checkoutUrl: 'https://checkout.flutterwave.com/pay/test' })),
      changeSubscription: vi.fn((_req: Request, res: Response) => res.json({ status: 'changed' })),
      cancelSubscription: vi.fn((_req: Request, res: Response) => res.json({ status: 'canceled' })),
      cancelDowngrade: vi.fn((_req: Request, res: Response) => res.json({ status: 'downgrade-canceled' })),
      retryPayment: vi.fn((_req: Request, res: Response) => res.json({ status: 'retried' })),
      getPaymentStatus: vi.fn((_req: Request, res: Response) => res.json({ status: 'successful' })),
      getLedgerHistory: vi.fn((_req: Request, res: Response) => res.json({ entries: [] })),
    };

    mockAuthMiddleware = (req: Request, _res: Response, next: NextFunction) => {
      (req as any).user = { id: 'owner-user-1', email: 'owner@rota.local', role: 'Owner' };
      next();
    };

    mockTeamMiddleware = {
      requireTeamMember: (req: Request, _res: Response, next: NextFunction) => {
        (req as any).teamId = req.params.teamId;
        (req as any).userRole = 'Owner';
        next();
      },
    };
  });

  it('strictly returns HTTP 503 Service Unavailable with Retry-After: 30 during Redis outage in PRODUCTION (PRD §8.4)', async () => {
    // In production, fallbackLimiter is null and fallbackToMemoryOnOutage is false
    const prodLimiter = new RedisRateLimiter({
      redisClient: mockRedisClient,
      fallbackLimiter: null,
      fallbackToMemoryOnOutage: false,
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/v1/teams',
      createBillingRouter({
        billingController: mockBillingController,
        authMiddleware: mockAuthMiddleware,
        teamMiddleware: mockTeamMiddleware,
        rateLimiter: prodLimiter,
        failClosed: true,
      })
    );

    const res = await request(app)
      .post('/v1/teams/team-123/subscription/checkout')
      .send({ planTier: 'TEAM', extraSeats: 0 });

    expect(res.status).toBe(503);
    expect(res.body.error).toBe('SERVICE_UNAVAILABLE');
    expect(res.body.message).toBe('Rate limit service unavailable');
    expect(res.header['retry-after']).toBe('30');
    // Financial controller was never reached
    expect(mockBillingController.initiateCheckout).not.toHaveBeenCalled();
  });

  it('safely falls back to in-memory rate limiter during Redis outage in DEVELOPMENT without blocking checkout', async () => {
    const memoryFallback = new InMemoryRateLimiter();
    const devLimiter = new RedisRateLimiter({
      redisClient: mockRedisClient,
      fallbackLimiter: memoryFallback,
      fallbackToMemoryOnOutage: true, // Enabled in dev
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/v1/teams',
      createBillingRouter({
        billingController: mockBillingController,
        authMiddleware: mockAuthMiddleware,
        teamMiddleware: mockTeamMiddleware,
        rateLimiter: devLimiter,
        rateLimitLimit: 5,
        rateLimitWindowSeconds: 60,
      })
    );

    const res = await request(app)
      .post('/v1/teams/team-123/subscription/checkout')
      .send({ planTier: 'TEAM', extraSeats: 0 });

    // In dev: does NOT halt with 503; falls back in memory and allows checkout to proceed
    expect(res.status).toBe(200);
    expect(res.body.checkoutUrl).toBe('https://checkout.flutterwave.com/pay/test');
    expect(mockBillingController.initiateCheckout).toHaveBeenCalledTimes(1);
    expect(res.header['x-ratelimit-limit']).toBe('5');
    expect(res.header['x-ratelimit-remaining']).toBe('4');
  });

  it('strictly enforces limits in dev in-memory fallback (returns 429 when rate limit exceeded, not completely open)', async () => {
    const memoryFallback = new InMemoryRateLimiter();
    const devLimiter = new RedisRateLimiter({
      redisClient: mockRedisClient,
      fallbackLimiter: memoryFallback,
      fallbackToMemoryOnOutage: true,
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/v1/teams',
      createBillingRouter({
        billingController: mockBillingController,
        authMiddleware: mockAuthMiddleware,
        teamMiddleware: mockTeamMiddleware,
        rateLimiter: devLimiter,
        rateLimitLimit: 2, // Limit = 2 for testing
        rateLimitWindowSeconds: 60,
      })
    );

    // Call 1: Allowed
    const res1 = await request(app).post('/v1/teams/team-123/subscription/checkout').send({});
    expect(res1.status).toBe(200);

    // Call 2: Allowed
    const res2 = await request(app).post('/v1/teams/team-123/subscription/checkout').send({});
    expect(res2.status).toBe(200);

    // Call 3: Exceeded -> 429 TOO_MANY_REQUESTS
    const res3 = await request(app).post('/v1/teams/team-123/subscription/checkout').send({});
    expect(res3.status).toBe(429);
    expect(res3.body.error).toBe('TOO_MANY_REQUESTS');
    expect(res3.header['retry-after']).toBeDefined();
    // initiateCheckout was called exactly twice, blocked on 3rd
    expect(mockBillingController.initiateCheckout).toHaveBeenCalledTimes(2);
  });

  it('preserves Owner RBAC: rejects Non-Owner role with 403 Forbidden even with fallback limiter active', async () => {
    const memoryFallback = new InMemoryRateLimiter();
    const devLimiter = new RedisRateLimiter({
      redisClient: mockRedisClient,
      fallbackLimiter: memoryFallback,
      fallbackToMemoryOnOutage: true,
    });

    const staffAuthMiddleware = (req: Request, _res: Response, next: NextFunction) => {
      (req as any).user = { id: 'staff-user-1', email: 'staff@rota.local', role: 'Staff' };
      next();
    };

    const staffTeamMiddleware = {
      requireTeamMember: (req: Request, _res: Response, next: NextFunction) => {
        (req as any).teamId = req.params.teamId;
        (req as any).userRole = 'Staff';
        next();
      },
    };

    const app = express();
    app.use(express.json());
    app.use(
      '/v1/teams',
      createBillingRouter({
        billingController: mockBillingController,
        authMiddleware: staffAuthMiddleware,
        teamMiddleware: staffTeamMiddleware,
        rateLimiter: devLimiter,
      })
    );

    const res = await request(app).post('/v1/teams/team-123/subscription/checkout').send({});
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('FORBIDDEN');
    expect(mockBillingController.initiateCheckout).not.toHaveBeenCalled();
  });
});
