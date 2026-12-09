import { z } from 'zod';
import { PlanTier, SubscriptionStatus, PaymentStatus, LedgerKind } from '../../db/generated/shard/index.js';

export const planTierSchema = z.enum(['STARTER', 'TEAM', 'BUSINESS']);

export const quoteRequestSchema = z.object({
  planTier: planTierSchema,
  extraSeats: z.number().int({ message: 'extraSeats must be an integer' }).min(0, { message: 'extraSeats cannot be negative' }).default(0),
});

export type QuoteRequestBody = z.infer<typeof quoteRequestSchema>;

export const checkoutRequestSchema = z.object({
  planTier: planTierSchema,
  extraSeats: z.number().int({ message: 'extraSeats must be an integer' }).min(0, { message: 'extraSeats cannot be negative' }).default(0),
});

export type CheckoutRequestBody = z.infer<typeof checkoutRequestSchema>;

export const changeSubscriptionRequestSchema = z.object({
  quoteId: z.string().min(1, { message: 'quoteId is required' }),
});

export type ChangeSubscriptionRequestBody = z.infer<typeof changeSubscriptionRequestSchema>;

export const ledgerQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
});

export type LedgerQueryParams = z.infer<typeof ledgerQuerySchema>;

// Response shapes per PRD Section 10.2
export interface PlanDto {
  tier: PlanTier;
  name: string;
  monthlyCents: number;
  includedSeats: number;
  extraSeatCents: number | null;
}

export interface SubscriptionDto {
  status: SubscriptionStatus;
  planTier: PlanTier | null;
  extraSeats: number;
  seatLimit: number;
  seatsUsed: number;
  activeSeats: number;
  pendingInvites: number;
  availableSeats: number;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pendingChange: {
    planTier: PlanTier | null;
    extraSeats: number | null;
    effectiveAt: string | null;
  } | null;
  graceEndsAt: string | null;
  creditBalanceCents: number;
}

export interface QuoteDto {
  quoteId: string;
  kind: string;
  from: {
    planTier: PlanTier | null;
    extraSeats: number;
  };
  to: {
    planTier: PlanTier;
    extraSeats: number;
  };
  periodDays: number;
  daysRemaining: number;
  chargeNowCents: number;
  creditCents: number;
  nextRenewalCents: number;
  effective: 'NOW' | 'PERIOD_END';
  expiresAt: string;
  currentPeriodEnd?: string | null;
}

export interface CheckoutResponseDto {
  paymentAttemptId: string;
  checkoutUrl: string;
  reference: string;
  resumed?: boolean;
}

export interface PendingCheckoutDetailDto {
  paymentAttemptId: string;
  targetPlanTier: PlanTier | null;
  targetExtraSeats: number;
  amountCents: number;
  currency: string;
  providerReference: string;
  checkoutUrl: string | null;
  createdAt: string;
  status: PaymentStatus;
}

export interface PendingCheckoutDto {
  hasPendingCheckout: boolean;
  pendingCheckout: PendingCheckoutDetailDto | null;
}

export interface ChangeSubscriptionResponseDto {
  result: 'APPLIED' | 'SCHEDULED' | 'PAYMENT_REQUIRED';
  paymentAttemptId?: string;
  checkoutUrl?: string;
  reference?: string;
}

export interface PaymentStatusDto {
  status: PaymentStatus;
  failureCode?: string | null;
}

export interface PaymentVerificationResultDto {
  status: PaymentStatus;
  paymentAttemptId: string;
  providerReference: string;
  amountCents: number;
  failureCode?: string | null;
  message?: string;
  subscription?: SubscriptionDto;
}

export interface LedgerEntryDto {
  id: string;
  seq: string;
  kind: LedgerKind;
  amountCents: number;
  creditDeltaCents: number;
  planTier: PlanTier | null;
  extraSeats: number | null;
  effectiveAt: string;
  createdAt: string;
  reversesEntryId: string | null;
}

export interface LedgerHistoryResponseDto {
  entries: LedgerEntryDto[];
  nextCursor: string | null;
}

