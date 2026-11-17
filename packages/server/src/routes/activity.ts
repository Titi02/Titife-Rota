import { Router } from 'express';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware, defaultTeamMiddleware } from '../middleware/team.middleware.js';
import {
  createActivityController,
  defaultActivityController,
} from '../modules/activity/activity.controller.js';

export interface ActivityRouterDependencies {
  activityController?: ReturnType<typeof createActivityController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  teamMiddleware?: ReturnType<typeof createTeamMiddleware>;
}

export function createActivityRouter(deps?: ActivityRouterDependencies): Router {
  const router = Router();
  const controller = deps?.activityController ?? defaultActivityController;
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;
  const teamMiddleware = deps?.teamMiddleware ?? defaultTeamMiddleware;

  // GET /v1/teams/:teamId/activity (PRD Section 5.5, FR-054..FR-068, Section 10.4)
  // Requires authenticated caller and active team membership (Owner, Manager, Staff).
  // Non-members receive 404 to preserve tenant isolation (PRD Section 10.1 Line 1642).
  // Read-only endpoint; permitted during restricted subscription mode (PRD Section 5.7 Line 664).
  router.get(
    '/:teamId/activity',
    authenticate,
    teamMiddleware.requireTeamMember,
    controller.getActivity
  );

  return router;
}

export const defaultActivityRouter = createActivityRouter();

