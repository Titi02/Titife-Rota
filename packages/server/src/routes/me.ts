/**
 * Rota Server — User Account, Settings & Devices Router
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 & Section 10.4
 */

import { Router } from 'express';
import { createTeamsController, defaultTeamsController } from '../modules/teams/teams.controller.js';
import { createSettingsController, defaultSettingsController } from '../modules/settings/settings.controller.js';
import { createAuthMiddleware, defaultAuthMiddleware } from '../middleware/auth.middleware.js';

export interface MeRouterDependencies {
  teamsController?: ReturnType<typeof createTeamsController>;
  settingsController?: ReturnType<typeof createSettingsController>;
  authMiddleware?: ReturnType<typeof createAuthMiddleware>;
}

export function createMeRouter(deps?: MeRouterDependencies): Router {
  const router = Router();
  const teamsController = deps?.teamsController ?? defaultTeamsController;
  const settingsController = deps?.settingsController ?? defaultSettingsController;
  const authenticate = deps?.authMiddleware ?? defaultAuthMiddleware;

  // Account overview & workspace memberships (Section 10.4)
  router.get('/', authenticate, teamsController.getMe);

  // Google profile completion (mandatory manual name entry; idempotent)
  router.patch('/profile', authenticate, teamsController.completeProfile);

  // User Settings & Preferences (Section 5.9, FR-128 to FR-139, Section 10.4)
  router.get('/settings', authenticate, settingsController.getSettings);
  router.patch('/settings', authenticate, settingsController.updateSettings);

  // Push notification devices (Section 10.4, Section 11.2)
  router.put('/devices/:deviceId', authenticate, settingsController.registerDevice);
  router.delete('/devices/:deviceId', authenticate, settingsController.unregisterDevice);

  // Authenticated password update (Section 10.4)
  router.post('/password', authenticate, settingsController.changePassword);

  return router;
}

export const defaultMeRouter = createMeRouter();
