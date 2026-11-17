import { Router } from 'express';
import { createTeamsController, defaultTeamsController } from '../modules/teams/teams.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';
import { createRateLimitMiddleware, RateLimiter } from '../middleware/rateLimit.middleware.js';

export interface InvitesRouterDependencies {
  teamsController?: ReturnType<typeof createTeamsController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
  rateLimiter?: RateLimiter;
}

export function createInvitesRouter(deps?: InvitesRouterDependencies): Router {
  const router = Router();
  const controller = deps?.teamsController ?? defaultTeamsController;
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;

  const previewLimiter = createRateLimitMiddleware({
    keyPrefix: 'invites:preview',
    limit: 30,
    windowSeconds: 60,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  const acceptLimiter = createRateLimitMiddleware({
    keyPrefix: 'invites:accept',
    limit: 20,
    windowSeconds: 60,
    failClosed: false,
    limiter: deps?.rateLimiter,
  });

  // Public invite metadata preview (no sensitive internal IDs or invitee emails)
  router.get('/:token/preview', previewLimiter, controller.previewInvite);

  // Authenticated invitation claim
  router.post('/accept', authenticate, acceptLimiter, controller.acceptInvite);

  return router;
}

export const defaultInvitesRouter = createInvitesRouter();

