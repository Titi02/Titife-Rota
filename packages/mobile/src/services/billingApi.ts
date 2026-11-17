/**
 * Rota Mobile — Billing & Subscription API Service
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9, Section 10.4 & Section 12.2
 * Architecture: Mobile service layer; uses apiClient with single-flight token refresh;
 *               strictly enforces integer USD cents (AR-57, NFR-011).
 */

import { apiRequest, ApiClientResult } from './apiClient';
import { formatCentsToUsd as sharedFormatCentsToUsd } from '@rota/shared';

// ============================================================================
// Core Data Transfer Objects (matching backend schemas)
// ============================================================================

export type PlanTier = 'STARTER' | 'TEAM' | 'BUSINESS';
export type SubscriptionStatus =
  | 'NO_SUBSCRIPTION'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'GRACE'
  | 'RESTRICTED'
  | 'CANCELED';

export type PaymentStatus = 'PENDING' | 'SUCCESSFUL' | 'FAILED' | 'ABANDONED';

export type LedgerKind = 'CHARGE' | 'PAYMENT' | 'CREDIT' | 'REFUND' | 'DISPUTE';

export interface PlanDto {
  tier: PlanTier;
  name: string;
  monthlyCents: number;
  includedSeats: number;
  extraSeatCents: number | null;
}

export interface PlansResponseDto {
  plans: PlanDto[];
}

export interface SubscriptionPendingChange {
  planTier: PlanTier | null;
  extraSeats: number | null;
  effectiveAt: string | null;
}

export interface SubscriptionDto {
  status: SubscriptionStatus;
  planTier: PlanTier | null;
  extraSeats: number;
  seatLimit: number;
  seatsUsed: number;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pendingChange: SubscriptionPendingChange | null;
  graceEndsAt: string | null;
  creditBalanceCents: number;
}

export interface QuotePlanSnapshot {
  planTier: PlanTier | null;
  extraSeats: number;
}

export interface QuoteDto {
  quoteId: string;
  kind: string;
  from: QuotePlanSnapshot;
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
}

export interface CheckoutResponseDto {
  paymentAttemptId: string;
  checkoutUrl: string;
  reference: string;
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

// ============================================================================
// Query Keys for TanStack Query
// ============================================================================

export const billingQueryKeys = {
  plans: ['billing', 'plans'] as const,
  subscription: (teamId: string) => ['billing', 'subscription', teamId] as const,
  ledger: (teamId: string) => ['billing', 'ledger', teamId] as const,
  paymentStatus: (teamId: string, paymentAttemptId: string) =>
    ['billing', 'paymentStatus', teamId, paymentAttemptId] as const,
};

// ============================================================================
// In-Memory Active Checkout Session
// Securely maps the checkout transaction reference (tx_ref) to the backend
// paymentAttemptId for polling upon return from Flutterwave hosted checkout.
// ============================================================================

export interface ActiveCheckoutSession {
  paymentAttemptId: string;
  reference: string;
  teamId: string;
  createdAt: number;
}

let activeCheckoutSession: ActiveCheckoutSession | null = null;

export function setActiveCheckoutSession(session: {
  paymentAttemptId: string;
  reference: string;
  teamId: string;
} | null): void {
  if (!session) {
    activeCheckoutSession = null;
  } else {
    activeCheckoutSession = {
      ...session,
      createdAt: Date.now(),
    };
  }
}

export function getActiveCheckoutSession(): ActiveCheckoutSession | null {
  return activeCheckoutSession;
}

export function clearActiveCheckoutSession(): void {
  activeCheckoutSession = null;
}

// ============================================================================
// Helper Utilities
// ============================================================================

export function formatCentsToUsd(cents: number): string {
  try {
    return sharedFormatCentsToUsd(cents);
  } catch {
    const isNeg = cents < 0;
    const abs = Math.abs(Math.trunc(cents));
    const dollars = Math.trunc(abs / 100);
    const rem = String(abs % 100).padStart(2, '0');
    return `${isNeg ? '-$' : '$'}${dollars}.${rem}`;
  }
}

export function generateBillingIdempotencyKey(action: string): string {
  const timestamp = Date.now();
  const random = Math.random().toString(36).substring(2, 10);
  return `rota_mob_${action}_${timestamp}_${random}`;
}

export function formatBillingApiErrorMessage(error: unknown): string {
  if (!error) return 'An unexpected billing error occurred';
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null) {
    const apiErr = error as { message?: string; code?: string };
    if (apiErr.code === 'BILLING_BUSY') {
      return 'A payment or checkout attempt is currently processing for this team. Please wait a moment and refresh.';
    }
    if (apiErr.code === 'ALREADY_SUBSCRIBED') {
      return 'Your team already has an active subscription. Please use the Change Plan action.';
    }
    if (apiErr.code === 'SEAT_LIMIT_EXCEEDED') {
      return 'Selected seats are fewer than the current active members on your team roster.';
    }
    if (apiErr.code === 'QUOTE_EXPIRED') {
      return 'The pricing quote has expired. Refreshing latest pricing...';
    }
    if (apiErr.code === 'NOTHING_DUE') {
      return 'No outstanding balance is currently owed for your subscription.';
    }
    if (apiErr.code === 'PAYMENT_NOT_FOUND') {
      return 'Payment attempt record could not be found.';
    }
    if (apiErr.message) return apiErr.message;
  }
  return 'Unable to process billing request. Please check your network connection.';
}

// ============================================================================
// API Service Methods
// ============================================================================

/**
 * 1. Fetch available subscription plans (GET /v1/plans)
 * Public to authenticated users (PRD Section 10.4).
 */
export async function fetchAvailablePlans(): Promise<ApiClientResult<PlansResponseDto>> {
  return apiRequest<PlansResponseDto>('/v1/plans', {
    method: 'GET',
    auth: true,
  });
}

/**
 * 2. Fetch the team's current subscription (GET /v1/teams/:teamId/subscription)
 * Restricted to workspace Owner (PRD Section 10.4).
 */
export async function fetchTeamSubscription(
  teamId: string
): Promise<ApiClientResult<SubscriptionDto>> {
  return apiRequest<SubscriptionDto>(`/v1/teams/${encodeURIComponent(teamId)}/subscription`, {
    method: 'GET',
    auth: true,
  });
}

/**
 * 3. Request a subscription pricing quote (POST /v1/teams/:teamId/subscription/quote)
 * Generates an integer-cents proration quote for plan or seat modifications.
 */
export async function fetchSubscriptionQuote(
  teamId: string,
  input: { planTier: PlanTier; extraSeats: number }
): Promise<ApiClientResult<QuoteDto>> {
  return apiRequest<QuoteDto>(`/v1/teams/${encodeURIComponent(teamId)}/subscription/quote`, {
    method: 'POST',
    auth: true,
    body: {
      planTier: input.planTier,
      extraSeats: input.extraSeats,
    },
  });
}

/**
 * 4. Initiate Flutterwave hosted checkout (POST /v1/teams/:teamId/subscription/checkout)
 * Reserves payment attempt and returns hosted checkout link.
 */
export async function initiateCheckout(
  teamId: string,
  input: { planTier: PlanTier; extraSeats: number },
  idempotencyKey?: string
): Promise<ApiClientResult<CheckoutResponseDto>> {
  const key = idempotencyKey || generateBillingIdempotencyKey('checkout');
  return apiRequest<CheckoutResponseDto>(
    `/v1/teams/${encodeURIComponent(teamId)}/subscription/checkout`,
    {
      method: 'POST',
      auth: true,
      headers: {
        'Idempotency-Key': key,
      },
      body: {
        planTier: input.planTier,
        extraSeats: input.extraSeats,
      },
    }
  );
}

/**
 * 5. Change subscription plan or seat count (POST /v1/teams/:teamId/subscription/change)
 * Applies upgrades, schedules downgrades, or returns checkout URL if payment is required.
 */
export async function changeSubscriptionPlan(
  teamId: string,
  input: { quoteId: string },
  idempotencyKey?: string
): Promise<ApiClientResult<ChangeSubscriptionResponseDto>> {
  const key = idempotencyKey || generateBillingIdempotencyKey('change');
  return apiRequest<ChangeSubscriptionResponseDto>(
    `/v1/teams/${encodeURIComponent(teamId)}/subscription/change`,
    {
      method: 'POST',
      auth: true,
      headers: {
        'Idempotency-Key': key,
      },
      body: {
        quoteId: input.quoteId,
      },
    }
  );
}

/**
 * 6. Cancel team subscription at period end (POST /v1/teams/:teamId/subscription/cancel)
 */
export async function cancelSubscription(
  teamId: string
): Promise<ApiClientResult<SubscriptionDto>> {
  return apiRequest<SubscriptionDto>(
    `/v1/teams/${encodeURIComponent(teamId)}/subscription/cancel`,
    {
      method: 'POST',
      auth: true,
    }
  );
}

/**
 * 7. Retry a failed renewal payment (POST /v1/teams/:teamId/subscription/retry-payment)
 * Allowed for PAST_DUE or RESTRICTED subscriptions.
 */
export async function retrySubscriptionPayment(
  teamId: string,
  idempotencyKey?: string
): Promise<ApiClientResult<CheckoutResponseDto>> {
  const key = idempotencyKey || generateBillingIdempotencyKey('retry');
  return apiRequest<CheckoutResponseDto>(
    `/v1/teams/${encodeURIComponent(teamId)}/subscription/retry-payment`,
    {
      method: 'POST',
      auth: true,
      headers: {
        'Idempotency-Key': key,
      },
      body: {},
    }
  );
}

/**
 * 8. Fetch payment attempt status (GET /v1/teams/:teamId/payments/:paymentAttemptId)
 * Used to poll payment status until SUCCESSFUL, FAILED, or ABANDONED.
 */
export async function fetchPaymentAttemptStatus(
  teamId: string,
  paymentAttemptId: string
): Promise<ApiClientResult<PaymentStatusDto>> {
  return apiRequest<PaymentStatusDto>(
    `/v1/teams/${encodeURIComponent(teamId)}/payments/${encodeURIComponent(paymentAttemptId)}`,
    {
      method: 'GET',
      auth: true,
    }
  );
}

/**
 * 9. Fetch paginated immutable billing ledger history (GET /v1/teams/:teamId/billing/ledger)
 */
export async function fetchBillingLedger(
  teamId: string,
  options?: { limit?: number; cursor?: string }
): Promise<ApiClientResult<LedgerHistoryResponseDto>> {
  const params = new URLSearchParams();
  if (options?.limit) params.set('limit', String(options.limit));
  if (options?.cursor) params.set('cursor', options.cursor);
  const queryStr = params.toString() ? `?${params.toString()}` : '';

  return apiRequest<LedgerHistoryResponseDto>(
    `/v1/teams/${encodeURIComponent(teamId)}/billing/ledger${queryStr}`,
    {
      method: 'GET',
      auth: true,
    }
  );
}
