/**
 * Subscription Plans Router
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9.2 & Section 10.4
 */

import { Router } from 'express';
import { createBillingController } from '../modules/billing/billing.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';

export interface PlansRouterDependencies {
  billingController?: ReturnType<typeof createBillingController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
}

export function createPlansRouter(deps?: PlansRouterDependencies): Router {
  const router = Router();
  const controller = deps?.billingController ?? createBillingController();
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;

  // GET /v1/plans (Auth: user, Section 10.4)
  router.get('/', authenticate, controller.getPlans);

  return router;
}

export const defaultPlansRouter = createPlansRouter();

