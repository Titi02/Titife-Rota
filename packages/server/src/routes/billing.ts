/**
 * Team Subscription & Billing Router
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9, Section 10.4 & Section 14
 */

import { Router } from 'express';
import { createBillingController } from '../modules/billing/billing.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware, defaultTeamMiddleware } from '../middleware/team.middleware.js';
import { requireRole } from '../middleware/rbac.middleware.js';
import { createRateLimitMiddleware, defaultInMemoryLimiter, RateLimiter, RedisRateLimiter } from '../middleware/rateLimit.middleware.js';
import { getRedisProducerClient } from '../infra/redis/redis.client.js';

export interface BillingRouterDependencies {
  billingController?: ReturnType<typeof createBillingController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  teamMiddleware?: ReturnType<typeof createTeamMiddleware>;
  rateLimiter?: RateLimiter;
  rateLimitLimit?: number;
  rateLimitWindowSeconds?: number;
  failClosed?: boolean;
}

export function createBillingRouter(deps?: BillingRouterDependencies): Router {
  const router = Router();
  const controller = deps?.billingController ?? createBillingController();
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;
  const teamMiddleware = deps?.teamMiddleware ?? defaultTeamMiddleware;

  // All team billing actions require authentication, tenant membership, and strictly Owner role
  // Non-members receive 404 to preserve tenant isolation (PRD Line 1642)
  // Non-owners (Manager, Staff) receive 403 FORBIDDEN (PRD Section 10.4 & T-PERM-06)
  const requireOwner = [authenticate, teamMiddleware.requireTeamMember, requireRole(['Owner'])];

  // Payment initiation rate limiter (PRD Section 8.4: 5 per min)
  // In production: strictly failClosed: true with zero memory fallback on Redis outage (503 SERVICE_UNAVAILABLE)
  // In development/test: fallback safely to defaultInMemoryLimiter during Redis outage so checkout flow can be exercised
  const isProduction = process.env.NODE_ENV === 'production';
  const shouldFailClosed = deps?.failClosed ?? isProduction;
  const redis = getRedisProducerClient();

  const limiter: RateLimiter = deps?.rateLimiter ?? (
    redis
      ? new RedisRateLimiter({
        redisClient: redis,
        fallbackLimiter: shouldFailClosed ? null : defaultInMemoryLimiter,
        fallbackToMemoryOnOutage: !shouldFailClosed,
      })
      : defaultInMemoryLimiter
  );

  const checkoutLimiter = createRateLimitMiddleware({
    keyPrefix: 'billing:payment-initiation',
    limit: deps?.rateLimitLimit ?? (process.env.NODE_ENV === 'test' ? 100 : 5),
    windowSeconds: deps?.rateLimitWindowSeconds ?? 60,
    failClosed: shouldFailClosed,
    keyGenerator: (req) => {
      const user = (req as any).user?.id || 'anon';
      const teamId = req.params?.teamId || 'unknown-team';
      return `${teamId}:${user}`;
    },
    limiter,
  });

  // 1. GET /v1/teams/:teamId/subscription
  router.get('/:teamId/subscription', ...requireOwner, controller.getSubscription);

  // 1b. GET /v1/teams/:teamId/subscription/pending-checkout (Owner-only read-only pending checkout inspection)
  if (controller.getPendingCheckout) {
    router.get('/:teamId/subscription/pending-checkout', ...requireOwner, controller.getPendingCheckout);
  }

  // 1c. POST /v1/teams/:teamId/subscription/resume-checkout (Owner-only safe checkout resumption)
  if (controller.resumeCheckout) {
    router.post('/:teamId/subscription/resume-checkout', ...requireOwner, checkoutLimiter, controller.resumeCheckout);
  }

  // 2. POST /v1/teams/:teamId/subscription/quote
  router.post('/:teamId/subscription/quote', ...requireOwner, controller.createQuote);

  // 3. POST /v1/teams/:teamId/subscription/checkout
  router.post('/:teamId/subscription/checkout', ...requireOwner, checkoutLimiter, controller.initiateCheckout);

  // 4. POST /v1/teams/:teamId/subscription/change
  router.post('/:teamId/subscription/change', ...requireOwner, checkoutLimiter, controller.changeSubscription);

  // 5. POST /v1/teams/:teamId/subscription/cancel
  router.post('/:teamId/subscription/cancel', ...requireOwner, controller.cancelSubscription);

  // 5b. POST /v1/teams/:teamId/subscription/cancel-downgrade (Owner cancels scheduled downgrade)
  router.post('/:teamId/subscription/cancel-downgrade', ...requireOwner, controller.cancelDowngrade);

  // 6. POST /v1/teams/:teamId/subscription/retry-payment
  router.post('/:teamId/subscription/retry-payment', ...requireOwner, checkoutLimiter, controller.retryPayment);

  // 7. GET /v1/teams/:teamId/payments/:paymentAttemptId (Read-only payment status)
  router.get('/:teamId/payments/:paymentAttemptId', ...requireOwner, controller.getPaymentStatus);

  // 7b. POST /v1/teams/:teamId/payments/:paymentAttemptId/verify (Owner-only server-side verification)
  if (controller.verifyPayment) {
    router.post('/:teamId/payments/:paymentAttemptId/verify', ...requireOwner, controller.verifyPayment);
    router.post('/:teamId/subscription/verify-payment', ...requireOwner, controller.verifyPayment);
  }

  // 8. GET /v1/teams/:teamId/billing/ledger
  router.get('/:teamId/billing/ledger', ...requireOwner, controller.getLedgerHistory);

  return router;
}

export const defaultBillingRouter = createBillingRouter();
