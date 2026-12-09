import { Router } from 'express';
import { createTeamsController, defaultTeamsController } from '../modules/teams/teams.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware, defaultTeamMiddleware } from '../middleware/team.middleware.js';
import { requireRole } from '../middleware/rbac.middleware.js';
import { createRateLimitMiddleware, RateLimiter } from '../middleware/rateLimit.middleware.js';

export interface TeamsRouterDependencies {
  teamsController?: ReturnType<typeof createTeamsController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  teamMiddleware?: ReturnType<typeof createTeamMiddleware>;
  rateLimiter?: RateLimiter;
}

export function createTeamsRouter(deps?: TeamsRouterDependencies): Router {
  const router = Router();
  const controller = deps?.teamsController ?? defaultTeamsController;
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;
  const teamMiddleware = deps?.teamMiddleware ?? defaultTeamMiddleware;

  const inviteCreateUserLimiter = createRateLimitMiddleware({
    keyPrefix: 'invites:create:user',
    limit: 20,
    windowSeconds: 3600,
    failClosed: false,
    keyGenerator: (req) => req.user?.id || req.ip || 'unknown-user',
    limiter: deps?.rateLimiter,
  });

  const inviteCreateTeamLimiter = createRateLimitMiddleware({
    keyPrefix: 'invites:create:team',
    limit: 50,
    windowSeconds: 86400,
    failClosed: false,
    keyGenerator: (req) => req.params.teamId || req.ip || 'unknown-team',
    limiter: deps?.rateLimiter,
  });

  // Collection endpoints require user authentication only
  router.post('/', authenticate, controller.createTeam);
  router.get('/', authenticate, controller.listTeams);

  // Scoped team inspection & active members require tenant membership (404 for non-members)
  router.get('/:teamId', authenticate, teamMiddleware.requireTeamMember, controller.getTeamDetails);
  router.get('/:teamId/members', authenticate, teamMiddleware.requireTeamMember, controller.listMembers);

  // Owner-only Team Management routes (requireRole BEFORE enforceActiveSubscription so non-Owners get 403)
  router.post(
    '/:teamId/invites',
    authenticate,
    teamMiddleware.requireTeamMember,
    requireRole(['Owner']),
    inviteCreateUserLimiter,
    inviteCreateTeamLimiter,
    teamMiddleware.enforceActiveSubscription,
    controller.createInvite
  );
  router.post(
    '/:teamId/invites/:inviteId/resend',
    authenticate,
    teamMiddleware.requireTeamMember,
    requireRole(['Owner']),
    inviteCreateUserLimiter,
    inviteCreateTeamLimiter,
    teamMiddleware.enforceActiveSubscription,
    controller.resendInvite
  );
  router.get(
    '/:teamId/invites',
    authenticate,
    teamMiddleware.requireTeamMember,
    requireRole(['Owner']),
    controller.listInvites
  );
  router.delete(
    '/:teamId/invites/:inviteId',
    authenticate,
    teamMiddleware.requireTeamMember,
    requireRole(['Owner']),
    teamMiddleware.enforceActiveSubscription,
    controller.revokeInvite
  );
  router.patch(
    '/:teamId/members/:userId',
    authenticate,
    teamMiddleware.requireTeamMember,
    requireRole(['Owner']),
    teamMiddleware.enforceActiveSubscription,
    controller.updateMemberRole
  );
  router.delete(
    '/:teamId/members/:userId',
    authenticate,
    teamMiddleware.requireTeamMember,
    requireRole(['Owner']),
    teamMiddleware.enforceActiveSubscription,
    controller.removeMember
  );

  return router;
}

export const defaultTeamsRouter = createTeamsRouter();

