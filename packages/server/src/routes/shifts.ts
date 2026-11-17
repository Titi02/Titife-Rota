import { Router } from 'express';
import { createShiftController, defaultShiftController } from '../modules/shifts/shift.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware, defaultTeamMiddleware } from '../middleware/team.middleware.js';
import { requireRole } from '../middleware/rbac.middleware.js';

export interface ShiftsRouterDependencies {
  shiftController?: ReturnType<typeof createShiftController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  teamMiddleware?: ReturnType<typeof createTeamMiddleware>;
}

export function createShiftsRouter(deps?: ShiftsRouterDependencies): Router {
  const router = Router();
  const controller = deps?.shiftController ?? defaultShiftController;
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;
  const teamMiddleware = deps?.teamMiddleware ?? defaultTeamMiddleware;

  // All team routes require valid authentication and active team membership
  // Non-members receive 404 to preserve tenant isolation (PRD Section 10.1 Line 1642)
  router.use('/:teamId', authenticate, teamMiddleware.requireTeamMember);

  // 1. GET /v1/teams/:teamId/me/shifts/upcoming (PRD FR-053)
  router.get('/:teamId/me/shifts/upcoming', controller.getUpcomingShifts);

  // 2. GET /v1/teams/:teamId/shifts (PRD FR-049)
  router.get('/:teamId/shifts', controller.getCalendarShifts);

  // 3. POST /v1/teams/:teamId/shifts (PRD FR-041, FR-042, FR-044, FR-047)
  // Owner and Manager only; blocked with 402 if subscription is RESTRICTED (PRD Line 1643)
  router.post(
    '/:teamId/shifts',
    teamMiddleware.enforceActiveSubscription,
    requireRole(['Owner', 'Manager']),
    controller.createShift
  );

  // 4. GET /v1/teams/:teamId/shifts/:shiftId (PRD Section 10.1)
  router.get('/:teamId/shifts/:shiftId', controller.getShiftDetail);

  // 5. PATCH /v1/teams/:teamId/shifts/:shiftId (PRD FR-045, FR-047)
  router.patch(
    '/:teamId/shifts/:shiftId',
    teamMiddleware.enforceActiveSubscription,
    requireRole(['Owner', 'Manager']),
    controller.updateShift
  );

  // 6. DELETE /v1/teams/:teamId/shifts/:shiftId (PRD FR-046, FR-047)
  // Staff receives 403 FORBIDDEN per Section 10.1 Line 1731
  router.delete(
    '/:teamId/shifts/:shiftId',
    teamMiddleware.enforceActiveSubscription,
    requireRole(['Owner', 'Manager']),
    controller.deleteShift
  );

  return router;
}

export const defaultShiftsRouter = createShiftsRouter();
