import { z } from 'zod';

const entityIdRule = z
  .string()
  .trim()
  .min(1, 'Invalid identifier')
  .max(128, 'Invalid identifier')
  .refine((val) => /^[A-Za-z0-9_-]+$/.test(val), {
    message: 'Invalid identifier format',
  });

export const swapStatusValues = [
  'PENDING_COLLEAGUE',
  'PENDING_MANAGER',
  'APPROVED',
  'REJECTED',
  'DECLINED',
  'CANCELLED',
  'EXPIRED',
] as const;

export type SwapStatusValue = (typeof swapStatusValues)[number];

export const teamSwapsParamsSchema = z.object({
  teamId: entityIdRule,
});

export const teamSwapDetailParamsSchema = z.object({
  teamId: entityIdRule,
  swapId: entityIdRule,
});

export const createSwapSchema = z.object({
  shiftId: entityIdRule,
  targetUserId: entityIdRule,
  note: z
    .string()
    .trim()
    .max(500, 'Swap note cannot exceed 500 characters')
    .nullable()
    .optional(),
});

export type CreateSwapInput = z.infer<typeof createSwapSchema>;

export const listSwapsQuerySchema = z.object({
  scope: z.enum(['mine', 'review']).default('mine'),
  status: z.enum(swapStatusValues).optional(),
});

export type ListSwapsQuery = z.infer<typeof listSwapsQuerySchema>;

export const respondSwapSchema = z.object({
  decision: z.enum(['ACCEPT', 'DECLINE']),
});

export type RespondSwapInput = z.infer<typeof respondSwapSchema>;

export const cancelSwapSchema = z.object({}).optional();

export const decisionSwapSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  reason: z
    .string()
    .trim()
    .max(500, 'Decision reason cannot exceed 500 characters')
    .nullable()
    .optional(),
});

export type DecisionSwapInput = z.infer<typeof decisionSwapSchema>;

