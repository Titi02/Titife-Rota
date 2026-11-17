import { Router } from 'express';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { requireRole } from '../middleware/rbac.middleware.js';
import { createTeamMiddleware, defaultTeamMiddleware } from '../middleware/team.middleware.js';
import {
  createSwapsController,
  defaultSwapsController,
} from '../modules/swaps/swaps.controller.js';

export interface SwapsRouterDependencies {
  swapsController?: ReturnType<typeof createSwapsController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  teamMiddleware?: ReturnType<typeof createTeamMiddleware>;
}

export function createSwapsRouter(deps?: SwapsRouterDependencies): Router {
  const router = Router();
  const controller = deps?.swapsController ?? defaultSwapsController;
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;
  const teamMiddleware = deps?.teamMiddleware ?? defaultTeamMiddleware;

  // Enforce authentication and active team membership across all swap routes (404 for non-members)
  router.use('/:teamId/swaps', authenticate, teamMiddleware.requireTeamMember);

  // 1. POST /v1/teams/:teamId/swaps (PRD FR-069..FR-074, FR-082)
  router.post(
    '/:teamId/swaps',
    teamMiddleware.enforceActiveSubscription,
    controller.createSwap
  );

  // 2. GET /v1/teams/:teamId/swaps (PRD FR-081)
  router.get('/:teamId/swaps', controller.listSwaps);

  // 3. GET /v1/teams/:teamId/swaps/:swapId (PRD Section 10.1)
  router.get('/:teamId/swaps/:swapId', controller.getSwapDetail);

  // 4. POST /v1/teams/:teamId/swaps/:swapId/respond (PRD FR-070, FR-082)
  router.post(
    '/:teamId/swaps/:swapId/respond',
    teamMiddleware.enforceActiveSubscription,
    controller.respondToSwap
  );

  // 5. POST /v1/teams/:teamId/swaps/:swapId/cancel (PRD FR-082 provisional billing block)
  router.post(
    '/:teamId/swaps/:swapId/cancel',
    teamMiddleware.enforceActiveSubscription,
    controller.cancelSwap
  );

  // 6. POST /v1/teams/:teamId/swaps/:swapId/decision (PRD FR-075, FR-082; requireRole before billing so Staff gets 403)
  router.post(
    '/:teamId/swaps/:swapId/decision',
    requireRole(['Owner', 'Manager']),
    teamMiddleware.enforceActiveSubscription,
    controller.decideSwap
  );

  return router;
}

export const defaultSwapsRouter = createSwapsRouter();

