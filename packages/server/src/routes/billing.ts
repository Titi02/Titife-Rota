/**
 * Team Subscription & Billing Router
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9, Section 10.4 & Section 14
 */

import { Router } from 'express';
import { createBillingController } from '../modules/billing/billing.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware, defaultTeamMiddleware } from '../middleware/team.middleware.js';
import { requireRole } from '../middleware/rbac.middleware.js';

export interface BillingRouterDependencies {
  billingController?: ReturnType<typeof createBillingController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  teamMiddleware?: ReturnType<typeof createTeamMiddleware>;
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

  // 1. GET /v1/teams/:teamId/subscription
  router.get('/:teamId/subscription', ...requireOwner, controller.getSubscription);

  // 2. POST /v1/teams/:teamId/subscription/quote
  router.post('/:teamId/subscription/quote', ...requireOwner, controller.createQuote);

  // 3. POST /v1/teams/:teamId/subscription/checkout
  router.post('/:teamId/subscription/checkout', ...requireOwner, controller.initiateCheckout);

  // 4. POST /v1/teams/:teamId/subscription/change
  router.post('/:teamId/subscription/change', ...requireOwner, controller.changeSubscription);

  // 5. POST /v1/teams/:teamId/subscription/cancel
  router.post('/:teamId/subscription/cancel', ...requireOwner, controller.cancelSubscription);

  // 6. POST /v1/teams/:teamId/subscription/retry-payment
  router.post('/:teamId/subscription/retry-payment', ...requireOwner, controller.retryPayment);

  // 7. GET /v1/teams/:teamId/payments/:paymentAttemptId
  router.get('/:teamId/payments/:paymentAttemptId', ...requireOwner, controller.getPaymentStatus);

  // 8. GET /v1/teams/:teamId/billing/ledger
  router.get('/:teamId/billing/ledger', ...requireOwner, controller.getLedgerHistory);

  return router;
}

export const defaultBillingRouter = createBillingRouter();
