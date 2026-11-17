/**
 * Flutterwave Webhook Zod Validation Schemas
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5 & Section 9.10
 */

import { z } from 'zod';

/**
 * Base webhook envelope schema for all incoming Flutterwave events.
 */
export const baseWebhookPayloadSchema = z
  .object({
    event: z.string().min(1, 'event is required'),
    data: z.record(z.unknown()).optional(),
  })
  .passthrough();

export type BaseWebhookPayload = z.infer<typeof baseWebhookPayloadSchema>;

/**
 * Validated schema for 'charge.completed' payment events.
 * data.id and data.tx_ref are mandatory for durable tracking and idempotency.
 */
export const chargeCompletedDataSchema = z
  .object({
    id: z.union([z.number(), z.string().min(1, 'id cannot be empty')]),
    tx_ref: z.string().min(1, 'tx_ref is required'),
    status: z.string().optional(),
    amount: z.union([z.number(), z.string()]).optional(),
    currency: z.string().optional(),
    customer: z.record(z.unknown()).optional(),
    meta: z.record(z.unknown()).optional(),
  })
  .passthrough();

export const chargeCompletedPayloadSchema = z
  .object({
    event: z.literal('charge.completed'),
    data: chargeCompletedDataSchema,
  })
  .passthrough();

export type ChargeCompletedPayload = z.infer<typeof chargeCompletedPayloadSchema>;

