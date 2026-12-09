/**
 * Flutterwave Webhook Controller
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 9.10, FR-103
 *
 * Implements secure webhook ingestion:
 * 1. Constant-time signature verification (verif-hash vs FLW_SECRET_HASH).
 * 2. Raw request body capture and Zod schema validation.
 * 3. Atomic event deduplication and durable persistence into Directory DB WebhookEvent.
 * 4. Fast HTTP acknowledgement (<= 2 seconds).
 *
 * Explicitly out of scope (BILL-3C):
 * - Payment verification API calls (GET /v3/transactions/{id}/verify).
 * - Subscription activation or renewal.
 * - PaymentAttempt mutation.
 * - BillingLedger writes.
 */

import { Request, Response } from 'express';
import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { getDirectoryClient } from '../../db/client.js';
import { getRedisProducerClient } from '../../infra/redis/redis.client.js';
import { WEBHOOK_WAKEUP_CHANNEL } from './webhook.worker.js';
import { verifyFlutterwaveSignature } from './webhook.security.js';
import {
  baseWebhookPayloadSchema,
  chargeCompletedPayloadSchema,
} from './webhook.schemas.js';

export interface WebhookControllerDependencies {
  directoryClient?: DirectoryPrismaClient | null;
  secretHash?: string;
}

export function createWebhookController(deps?: WebhookControllerDependencies) {
  const getDirClient = (): DirectoryPrismaClient | null => {
    return deps?.directoryClient !== undefined ? deps.directoryClient : getDirectoryClient();
  };

  const getSecretHash = (): string | undefined => {
    return deps?.secretHash !== undefined ? deps.secretHash : process.env.FLW_SECRET_HASH;
  };

  /**
   * POST /v1/webhooks/flutterwave
   * Authenticates and persists Flutterwave payment webhook events.
   */
  const handleFlutterwaveWebhook = async (req: Request, res: Response): Promise<void> => {
    // 1. Authenticate configured server secret
    const configuredSecret = getSecretHash();
    if (!configuredSecret || configuredSecret.trim() === '') {
      console.error('[WEBHOOK_AUTH_ERROR] FLW_SECRET_HASH is not configured on server');
      res.status(500).json({
        error: 'SERVER_CONFIGURATION_ERROR',
        message: 'Webhook authentication is not configured on the server',
      });
      return;
    }

    // 2. Authenticate incoming signature header in constant time
    const headerValue = req.headers['verif-hash'];
    const receivedSignature = Array.isArray(headerValue) ? headerValue[0] : headerValue;

    if (!receivedSignature || !verifyFlutterwaveSignature(receivedSignature, configuredSecret)) {
      console.warn('[WEBHOOK_AUTH] webhook_signature_invalid');
      res.status(401).json({
        error: 'WEBHOOK_SIGNATURE_INVALID',
        message: 'Invalid or missing webhook signature',
      });
      return;
    }

    // 3. Extract and parse raw request body
    const reqWithRaw = req as Request & { rawBody?: Buffer };
    const rawBuffer = Buffer.isBuffer(req.body)
      ? req.body
      : reqWithRaw.rawBody && Buffer.isBuffer(reqWithRaw.rawBody)
      ? reqWithRaw.rawBody
      : typeof req.body === 'string'
      ? Buffer.from(req.body, 'utf8')
      : null;

    if (!rawBuffer || rawBuffer.length === 0) {
      res.status(400).json({
        error: 'MALFORMED_JSON',
        message: 'Request body is empty or missing',
      });
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBuffer.toString('utf8'));
    } catch {
      res.status(400).json({
        error: 'MALFORMED_JSON',
        message: 'Request body is not valid JSON',
      });
      return;
    }

    if (!parsedJson || typeof parsedJson !== 'object' || Array.isArray(parsedJson)) {
      res.status(400).json({
        error: 'MALFORMED_JSON',
        message: 'Request body must be a JSON object',
      });
      return;
    }

    // 4. Validate base structure
    const baseResult = baseWebhookPayloadSchema.safeParse(parsedJson);
    if (!baseResult.success) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Missing or invalid event field in webhook payload',
      });
      return;
    }

    const event = baseResult.data.event;

    // 5. Handle supported vs unsupported event types
    // Supported payment event is 'charge.completed' (PRD Section 6.5 & Section 9.10)
    if (event !== 'charge.completed') {
      // Documented policy: Authenticated events not handled by Rota are acknowledged with HTTP 200
      // without persistence to prevent infinite webhook retries from the provider.
      res.status(200).json({
        status: 'ignored',
        reason: 'UNSUPPORTED_EVENT_TYPE',
        event,
      });
      return;
    }

    // 6. Validate charge.completed required fields (data.id, data.tx_ref)
    const chargeResult = chargeCompletedPayloadSchema.safeParse(parsedJson);
    if (!chargeResult.success) {
      const issueDetails = chargeResult.error.issues.map((i) => ({
        path: i.path.join('.'),
        message: i.message,
      }));
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Invalid payload structure for charge.completed event',
        issues: issueDetails,
      });
      return;
    }

    const { data } = chargeResult.data;
    const provider = 'flutterwave';
    // Canonical composite provider event ID per PRD Section 6.5: ${event}:${data.id}
    const providerEventId = `${event}:${String(data.id)}`;

    // 7. Acquire Directory Database Client
    const directoryClient = getDirClient();
    if (!directoryClient) {
      console.error('[WEBHOOK_PERSISTENCE_ERROR] Directory database client unavailable');
      res.status(500).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'Directory database is not available to persist webhook event',
      });
      return;
    }

    // 8. Atomic insertion with composite uniqueness constraint (provider, providerEventId)
    try {
      await directoryClient.webhookEvent.create({
        data: {
          provider,
          providerEventId,
          eventType: event,
          payload: parsedJson as any,
          signatureValid: true,
          status: 'RECEIVED',
          attempts: 0,
          teamId: null, // Never trust client-supplied teamId; resolved from tx_ref on shard in BILL-3C
          receivedAt: new Date(),
        },
      });

      // Best-effort non-blocking wakeup for idle adaptive WebhookWorker (fail-open; DB remains source of truth)
      try {
        const redis = getRedisProducerClient();
        if (redis && redis.status === 'ready') {
          void redis.publish(WEBHOOK_WAKEUP_CHANNEL, providerEventId).catch(() => {});
        }
      } catch {
        // Ignore pub/sub errors — WebhookWorker's durable DB poll guarantees delivery
      }

      res.status(200).json({
        status: 'success',
        duplicate: false,
        eventId: providerEventId,
      });
      return;
    } catch (err: unknown) {
      const prismaError = err as { code?: string; message?: string };
      const isUniqueViolation =
        prismaError?.code === 'P2002' ||
        (typeof prismaError?.message === 'string' &&
          (prismaError.message.includes('Unique constraint failed') ||
            prismaError.message.includes('unique constraint') ||
            prismaError.message.includes('duplicate key')));

      if (isUniqueViolation) {
        // Atomic duplicate recognition:
        // A previous delivery already inserted this event.
        // Confirm the existing record exists.
        const existing = await directoryClient.webhookEvent.findUnique({
          where: {
            provider_providerEventId: {
              provider,
              providerEventId,
            },
          },
        });

        if (existing) {
          // Invariant preservation:
          // - Do not reset status to RECEIVED
          // - Do not increment attempts
          // - Do not overwrite original payload
          // - Do not produce financial side effects
          res.status(200).json({
            status: 'success',
            duplicate: true,
            eventId: providerEventId,
          });
          return;
        }
      }

      // Non-unique DB error (connection outage, disk full, etc.)
      console.error('[WEBHOOK_PERSISTENCE_FAILED]', err);
      res.status(500).json({
        error: 'DATABASE_ERROR',
        message: 'Failed to persist webhook event; retry expected',
      });
      return;
    }
  };

  return {
    handleFlutterwaveWebhook,
  };
}

