/**
 * Webhooks Router
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5 & Section 9.10
 */

import { Router } from 'express';
import { createWebhookController } from '../modules/billing/webhook.controller.js';
import { rawBodyMiddleware } from '../modules/billing/webhook.security.js';

export interface WebhooksRouterDependencies {
  webhookController?: ReturnType<typeof createWebhookController>;
  bodyLimit?: string | number;
}

export function createWebhooksRouter(deps?: WebhooksRouterDependencies): Router {
  const router = Router();
  const controller = deps?.webhookController ?? createWebhookController();

  // POST /v1/webhooks/flutterwave
  // Uses dedicated raw body middleware with 1MB limit before any JSON parsing
  router.post(
    '/flutterwave',
    rawBodyMiddleware({ limit: deps?.bodyLimit ?? '1mb' }),
    controller.handleFlutterwaveWebhook
  );

  return router;
}

export const defaultWebhooksRouter = createWebhooksRouter();

