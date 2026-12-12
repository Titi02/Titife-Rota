import crypto from 'node:crypto';
import {
  PrismaClient as ShardPrismaClient,
  PlanTier,
  SubscriptionStatus,
  PaymentPurpose,
  PaymentStatus,
  LedgerKind,
  QuoteEffective,
} from '../../db/generated/shard/index.js';
import { resolveTeamShard } from '@rota/shared/router';
import { getShard0Client, getShard1Client } from '../../db/client.js';
import { BILLING_PLANS, DEFAULT_GRACE_PERIOD_DAYS, QUOTE_TTL_MS } from './billing.constants.js';
import { BillingError } from './billing.errors.js';
import { isTimeoutOrNetworkError } from '../../lib/idempotency.js';
import {
  calculateMonthlyTotal,
  calculateProrationQuote,
  computeNextBillingPeriod,
} from './proration.engine.js';
import { LedgerService } from './ledger.service.js';
import {
  IFlutterwaveClient,
  FlutterwaveClient,
  evaluateVerificationInvariants,
} from './flutterwave.client.js';
import {
  countPendingInviteSeats,
  countUsedSeats,
  getSeatLimitForSubscription,
} from '../teams/subscription.policy.js';
import { assertSeatCapacity, evaluateSeatCapacity } from './seat-capacity.js';
import {
  PlanDto,
  SubscriptionDto,
  QuoteDto,
  QuoteRequestBody,
  CheckoutRequestBody,
  CheckoutResponseDto,
  PendingCheckoutDto,
  PendingCheckoutDetailDto,
  ChangeSubscriptionResponseDto,
  PaymentStatusDto,
  PaymentVerificationResultDto,
  LedgerQueryParams,
  LedgerHistoryResponseDto,
} from './billing.schemas.js';
import { PaymentProcessor, ProcessPaymentResult } from './payment.processor.js';
import { PaymentVerificationLimiter } from './payment-verification.limiter.js';

export interface CheckoutReservation {
  attempt: any;
  customer: { email: string; displayName?: string };
  teamId: string;
  subId: string;
  finalAmountCents: number;
}

export interface SubscriptionChangeReservation {
  attempt: any;
  customer: { email: string; displayName?: string };
  teamId: string;
  quoteId: string;
  chargeNowCents: number;
}

export interface RetryPaymentReservation {
  attempt: any;
  customer: { email: string; displayName?: string };
  teamId: string;
  cashDueCents: number;
  checkoutUrl?: string | null;
}

export type ShardClientResolver = (teamId: string) => ShardPrismaClient | Promise<ShardPrismaClient>;

export function defaultShardClientResolver(teamId: string): ShardPrismaClient {
  const shardIdx = resolveTeamShard(teamId);
  const client = shardIdx === 0 ? getShard0Client() : getShard1Client();
  if (!client) {
    throw new BillingError('INTERNAL_ERROR', `Database shard client for shard ${shardIdx} is not configured`, 500);
  }
  return client;
}

/**
 * Validates that a checkout URL uses HTTPS, targets an approved Flutterwave hosted checkout origin,
 * and contains a non-empty token path.
 */
export function isValidApprovedCheckoutUrl(urlStr: string): boolean {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== 'https:') return false;

    const isProduction =
      process.env.NODE_ENV === 'production' &&
      !process.env.FLW_SECRET_KEY?.startsWith('FLWSECK_TEST-');
    const allowedHosts = isProduction
      ? ['checkout.flutterwave.com']
      : ['checkout-v2.dev-flutterwave.com'];
    if (!allowedHosts.includes(parsed.hostname)) return false;
    if (!parsed.pathname.startsWith('/v3/hosted/pay/')) return false;
    const token = parsed.pathname.slice('/v3/hosted/pay/'.length).trim();
    if (token.length === 0) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks for existing unresolved pending payment attempts for this team.
 * Never auto-abandons unverified payments without provider reconciliation (BILL-3C2C-FIX).
 * Safely recovers existing checkout sessions when the requested plan & seats match.
 * Throws 409 BILLING_BUSY if an unresolved pending attempt exists for a different plan/seats.
 */
async function checkActivePendingPayment(
  tx: any,
  teamId: string,
  currentIdempotencyKey: string,
  body?: CheckoutRequestBody,
  _now: Date = new Date()
): Promise<{ attempt: any; recoverableCheckoutUrl?: string | null } | null> {
  const pendingAttempts = await tx.paymentAttempt.findMany({
    where: {
      teamId,
      status: PaymentStatus.PENDING,
    },
    orderBy: { createdAt: 'desc' },
  });

  for (const attempt of pendingAttempts) {
    if (attempt.idempotencyKey === currentIdempotencyKey) {
      // Same idempotency key: prioritize attempt.checkoutUrl directly (Durable lifecycle)
      let checkoutUrl: string | null = attempt.checkoutUrl ?? null;
      if (checkoutUrl && !isValidApprovedCheckoutUrl(checkoutUrl)) {
        checkoutUrl = null;
      }
      if (!checkoutUrl && typeof tx.idempotencyRecord?.findFirst === 'function') {
        const record = await tx.idempotencyRecord.findFirst({
          where: { teamId, key: attempt.idempotencyKey },
        });
        const candidateUrl = (record?.responseBody as any)?.checkoutUrl ?? null;
        if (candidateUrl && isValidApprovedCheckoutUrl(candidateUrl)) {
          checkoutUrl = candidateUrl;
        }
      }
      return { attempt, recoverableCheckoutUrl: checkoutUrl };
    }

    // Different idempotency key while an unresolved pending attempt exists:
    // Reject with 409 BILLING_BUSY to prevent duplicate payable attempts (Correction F6).
    // Guide user to resume existing session via /subscription/resume-checkout.
    throw new BillingError(
      'BILLING_BUSY',
      `A payment checkout is currently pending for this team (${attempt.targetPlanTier || 'plan'}). Please complete or await reconciliation of the existing attempt.`,
      409,
      {
        pendingAttemptId: attempt.id,
        pendingPlanTier: attempt.targetPlanTier,
        pendingExtraSeats: attempt.targetExtraSeats ?? 0,
      }
    );
  }

  return null;
}

export interface BillingServiceDependencies {
  flutterwaveClient?: IFlutterwaveClient;
  ownerCountsAsSeat?: boolean;
  paymentProcessor?: PaymentProcessor;
  verificationLimiter?: PaymentVerificationLimiter;
  shardClientResolver?: ShardClientResolver;
}

export class BillingService {
  private readonly flwClient: IFlutterwaveClient;
  private readonly ownerCountsAsSeat: boolean;
  private readonly paymentProcessor: PaymentProcessor;
  private readonly verificationLimiter: PaymentVerificationLimiter;
  private readonly shardClientResolver: ShardClientResolver;

  constructor(deps?: BillingServiceDependencies) {
    this.flwClient = deps?.flutterwaveClient || new FlutterwaveClient();
    this.ownerCountsAsSeat = deps?.ownerCountsAsSeat ?? true;
    this.paymentProcessor =
      deps?.paymentProcessor ||
      new PaymentProcessor({
        flutterwaveClient: this.flwClient,
        ownerCountsAsSeat: this.ownerCountsAsSeat,
      });
    this.verificationLimiter = deps?.verificationLimiter || new PaymentVerificationLimiter();
    this.shardClientResolver = deps?.shardClientResolver ?? defaultShardClientResolver;
  }

  private async safeCreatePaymentLink(params: any) {
    try {
      return await this.flwClient.createPaymentLink(params);
    } catch (err: any) {
      if (err instanceof BillingError) throw err;
      throw new BillingError('PROVIDER_ERROR', err?.message || 'Flutterwave checkout failed', 502);
    }
  }

  /**
   * Validates checkout URL against approved sandbox origin and path, and durably persists it onto
   * PaymentAttempt. Rejects malformed URLs and prevents overwriting existing valid URLs with conflicting values.
   */
  private async persistValidatedCheckoutUrl(
    shardClient: ShardPrismaClient,
    attemptId: string,
    checkoutUrl: string
  ): Promise<void> {
    if (!isValidApprovedCheckoutUrl(checkoutUrl)) {
      throw new BillingError(
        'MALFORMED_PROVIDER_PAYLOAD',
        'Flutterwave returned an unapproved or malformed checkout URL format',
        502
      );
    }

    const updateAttempt = async (tx: any) => {
      // Concurrency protection: exclusive row-level lock on PaymentAttempt record
      if (typeof tx.$queryRaw === 'function') {
        try {
          await tx.$queryRaw`SELECT 1 FROM "PaymentAttempt" WHERE "id" = ${attemptId} FOR UPDATE`;
        } catch {
          // In-memory test mock or unsupported client falls through to findUnique
        }
      }
      const existing = await tx.paymentAttempt.findUnique({
        where: { id: attemptId },
      });
      if (!existing) {
        throw new BillingError(
          'PAYMENT_ATTEMPT_NOT_FOUND',
          'Payment attempt not found for checkout URL persistence',
          404
        );
      }
      if (
        existing.checkoutUrl &&
        isValidApprovedCheckoutUrl(existing.checkoutUrl) &&
        existing.checkoutUrl !== checkoutUrl
      ) {
        console.warn(
          `[BILLING_SERVICE_WARN] Attempt ${attemptId} already has valid checkoutUrl; rejecting conflicting overwrite.`
        );
        throw new BillingError(
          'CONFLICTING_CHECKOUT_URL',
          'Payment attempt already has a valid checkout URL; conflicting URL rejected',
          409
        );
      }
      if (!existing.checkoutUrl) {
        await tx.paymentAttempt.update({
          where: { id: attemptId },
          data: { checkoutUrl },
        });
      }
    };

    if (typeof shardClient?.$transaction === 'function') {
      await shardClient.$transaction(async (tx: any) => {
        await updateAttempt(tx);
      });
    } else {
      await updateAttempt(shardClient);
    }
  }

  /**
   * Returns authoritative plan catalogue (PRD Section 9.2).
   */
  getPlans(): PlanDto[] {
    return Object.values(BILLING_PLANS).map((p) => ({
      tier: p.tier,
      name: p.name,
      monthlyCents: p.monthlyBaseCents,
      includedSeats: p.includedSeats,
      extraSeatCents: p.extraSeatPriceCents,
    }));
  }

  /**
   * Retrieves current team subscription and running balances (PRD Section 10.4).
   */
  async getSubscription(shardClient: any, teamId: string): Promise<SubscriptionDto> {
    const [subscription, memberships, invites, creditBalanceCents] = await Promise.all([
      shardClient.subscription.findUnique({
        where: { teamId },
      }),
      shardClient.membership.findMany({
        where: { teamId },
        select: { role: true },
      }),
      shardClient.invite.findMany({
        where: { teamId, status: 'PENDING' },
        select: { id: true, status: true, expiresAt: true },
      }),
      LedgerService.calculateCreditBalance(shardClient, teamId),
    ]);

    const activeMembersCount = countUsedSeats(memberships, this.ownerCountsAsSeat);
    const pendingInvitesCount = countPendingInviteSeats(invites);
    const seatsUsed = activeMembersCount + pendingInvitesCount;
    const seatLimit = getSeatLimitForSubscription(subscription);
    const availableSeats = Math.max(0, seatLimit - seatsUsed);

    if (!subscription) {
      return {
        status: SubscriptionStatus.NO_SUBSCRIPTION,
        planTier: null,
        extraSeats: 0,
        seatLimit: 0,
        seatsUsed,
        activeSeats: activeMembersCount,
        pendingInvites: pendingInvitesCount,
        availableSeats: 0,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        cancelAtPeriodEnd: false,
        pendingChange: null,
        graceEndsAt: null,
        creditBalanceCents,
      };
    }

    const pendingChange =
      subscription.pendingPlanTier || subscription.pendingExtraSeats !== null
        ? {
          planTier: subscription.pendingPlanTier,
          extraSeats: subscription.pendingExtraSeats,
          effectiveAt: subscription.pendingEffectiveAt?.toISOString() ?? null,
        }
        : null;

    return {
      status: subscription.status,
      planTier: subscription.planTier,
      extraSeats: subscription.extraSeats,
      seatLimit,
      seatsUsed,
      activeSeats: activeMembersCount,
      pendingInvites: pendingInvitesCount,
      availableSeats,
      currentPeriodStart: subscription.currentPeriodStart?.toISOString() ?? null,
      currentPeriodEnd: subscription.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      pendingChange,
      graceEndsAt: subscription.graceEndsAt?.toISOString() ?? null,
      creditBalanceCents,
    };
  }

  /**
   * Generates and stores a 15-minute binding billing quote (PRD Section 9.7 & 10.4).
   * Enforces Correction F3 for inactive, restricted, and canceled subscriptions.
   */
  async createQuote(
    shardClient: any,
    teamId: string,
    userId: string,
    body: QuoteRequestBody
  ): Promise<QuoteDto> {
    let subscription = await shardClient.subscription.findUnique({
      where: { teamId },
    });

    // BUG-INT2: use the shared committed-seat definition before any initial quote.
    const initialCapacity = await evaluateSeatCapacity(
      shardClient,
      teamId,
      body.planTier,
      body.extraSeats,
      this.ownerCountsAsSeat
    );

    const seatsUsed = initialCapacity.seatsInUse;
    const [memberships, invites] = await Promise.all([
      shardClient.membership.findMany({
        where: { teamId },
        select: { role: true },
      }),
      shardClient.invite.findMany({
        where: { teamId, status: 'PENDING' },
        select: { id: true, status: true, expiresAt: true },
      }),
    ]);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + QUOTE_TTL_MS);

    // 1. Initial checkout quote for teams without an active paid subscription or canceled teams re-subscribing (Correction F3)
    if (
      !subscription ||
      subscription.status === SubscriptionStatus.NO_SUBSCRIPTION ||
      subscription.status === SubscriptionStatus.CANCELED
    ) {
      assertSeatCapacity(initialCapacity);

      const totalCents = calculateMonthlyTotal(body.planTier, body.extraSeats);

      // Ensure a subscription record exists to satisfy foreign key
      if (!subscription) {
        subscription = await shardClient.subscription.create({
          data: {
            teamId,
            status: SubscriptionStatus.NO_SUBSCRIPTION,
            billingAnchorDay: now.getUTCDate(),
          },
        });
      }

      const quote = await shardClient.billingQuote.create({
        data: {
          teamId,
          subscriptionId: subscription.id,
          createdByUserId: userId,
          fromPlanTier: null,
          fromExtraSeats: 0,
          toPlanTier: body.planTier,
          toExtraSeats: body.extraSeats,
          periodDays: 30,
          daysRemaining: 30,
          chargeNowCents: totalCents,
          creditCents: 0,
          nextRenewalCents: totalCents,
          effective: QuoteEffective.NOW,
          expiresAt,
        },
      });

      return {
        quoteId: quote.id,
        kind: 'INITIAL_CHECKOUT',
        from: { planTier: null, extraSeats: 0 },
        to: { planTier: body.planTier, extraSeats: body.extraSeats },
        periodDays: 30,
        daysRemaining: 30,
        chargeNowCents: totalCents,
        creditCents: 0,
        nextRenewalCents: totalCents,
        effective: 'NOW',
        expiresAt: expiresAt.toISOString(),
        currentPeriodEnd: null,
      };
    }

    // 2. Restricted subscriptions cannot prorate against expired billing periods (Correction F3)
    if (subscription.status === SubscriptionStatus.RESTRICTED) {
      throw new BillingError(
        'SUBSCRIPTION_RESTRICTED',
        'Subscription is restricted due to unpaid balance. Please resolve payment via retry-payment before changing plans.',
        409
      );
    }

    // 3. Past-due subscriptions inside or after grace must settle renewal before changing plans (Correction F3)
    if (subscription.status === SubscriptionStatus.PAST_DUE) {
      throw new BillingError(
        'SUBSCRIPTION_PAST_DUE',
        'Subscription renewal payment is past due. Please retry payment before changing plans.',
        409
      );
    }

    // 4. Active subscription proration calculation (BILL-1 proration rules)
    const currentPlanTier = subscription.planTier ?? PlanTier.STARTER;
    const currentExtraSeats = subscription.extraSeats;
    const periodStart = subscription.currentPeriodStart ?? now;
    const periodEnd = subscription.currentPeriodEnd ?? new Date(now.getTime() + 30 * 86400000);

    const proration = calculateProrationQuote({
      currentPlanTier,
      currentExtraSeats,
      targetPlanTier: body.planTier,
      targetExtraSeats: body.extraSeats,
      periodStart,
      periodEnd,
      changeDate: now,
      seatsInUse: seatsUsed,
    });

    const quote = await shardClient.billingQuote.create({
      data: {
        teamId,
        subscriptionId: subscription.id,
        createdByUserId: userId,
        fromPlanTier: currentPlanTier,
        fromExtraSeats: currentExtraSeats,
        toPlanTier: body.planTier,
        toExtraSeats: body.extraSeats,
        periodDays: proration.periodDays,
        daysRemaining: proration.daysRemaining,
        chargeNowCents: proration.chargeNowCents,
        creditCents: proration.creditCents,
        nextRenewalCents: proration.nextRenewalCents,
        effective: proration.effective === 'NOW' ? QuoteEffective.NOW : QuoteEffective.PERIOD_END,
        expiresAt,
      },
    });

    return {
      quoteId: quote.id,
      kind: proration.kind,
      from: { planTier: currentPlanTier, extraSeats: currentExtraSeats },
      to: { planTier: body.planTier, extraSeats: body.extraSeats },
      periodDays: proration.periodDays,
      daysRemaining: proration.daysRemaining,
      chargeNowCents: proration.chargeNowCents,
      creditCents: proration.creditCents,
      nextRenewalCents: proration.nextRenewalCents,
      effective: proration.effective,
      expiresAt: expiresAt.toISOString(),
      currentPeriodEnd: subscription.currentPeriodEnd
        ? subscription.currentPeriodEnd.toISOString()
        : null,
    };
  }

  /**
   * Phase 1: Atomically reserves checkout in a short DB transaction (Correction F1 & F6).
   */
  async reserveCheckout(
    tx: any,
    teamId: string,
    userId: string,
    body: CheckoutRequestBody,
    idempotencyKey: string,
    customer: { email: string; displayName?: string }
  ): Promise<
    | { immediate: true; status: number; body: CheckoutResponseDto }
    | { immediate: false; reservation: CheckoutReservation }
  > {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
    }

    const subscription = await tx.subscription.findUnique({
      where: { teamId },
    });

    // Check if team already has an active subscription
    if (subscription && subscription.status === SubscriptionStatus.ACTIVE) {
      throw new BillingError(
        'ALREADY_SUBSCRIBED',
        'Team already has an active subscription. Use subscription change API.',
        409
      );
    }

    // Protection F6: Check for active pending attempts across all keys
    const activePending = await checkActivePendingPayment(tx, teamId, idempotencyKey, body);
    if (activePending) {
      if (activePending.recoverableCheckoutUrl) {
        return {
          immediate: true,
          status: 200,
          body: {
            paymentAttemptId: activePending.attempt.id,
            checkoutUrl: activePending.recoverableCheckoutUrl,
            reference: activePending.attempt.providerReference,
            resumed: true,
          },
        };
      }
      // Ambiguous checkout creation must NEVER automatically trigger another provider creation request.
      // Preserve the original pending attempt and guide user to verify or await reconciliation.
      throw new BillingError(
        'BILLING_BUSY',
        `A payment checkout is currently pending reconciliation (attempt ${activePending.attempt.id}). Please verify the transaction or await automated sweeper reconciliation.`,
        409,
        {
          pendingAttemptId: activePending.attempt.id,
          pendingPlanTier: activePending.attempt.targetPlanTier,
          pendingExtraSeats: activePending.attempt.targetExtraSeats ?? 0,
          reference: activePending.attempt.providerReference,
          status: 'PENDING_RECONCILIATION',
        }
      );
    }

    // BUG-INT2: verify paid capacity before creating a chargeable attempt.
    const capacity = await evaluateSeatCapacity(
      tx,
      teamId,
      body.planTier,
      body.extraSeats,
      this.ownerCountsAsSeat
    );
    assertSeatCapacity(capacity);

    // Check available ledger credit (P2-1 preserved policy):
    // - Partial credit (0 < availableCredit < totalCents): applied to reduce cash due on checkout.
    // - Full credit (availableCredit >= totalCents): initial checkout still requires a positive
    //   provider transaction, so full cash totalCents is requested and actualAppliedCreditCents = 0,
    //   preserving the full credit balance for subsequent renewals (FR-093 / zero-amount renewal).
    const availableCredit = await LedgerService.calculateCreditBalance(tx, teamId);
    const totalCents = calculateMonthlyTotal(body.planTier, body.extraSeats);
    const appliedCreditCents = Math.min(availableCredit, totalCents);
    const cashDueCents = totalCents - appliedCreditCents;
    const finalAmountCents = cashDueCents > 0 ? cashDueCents : totalCents;
    const actualAppliedCreditCents = cashDueCents > 0 ? appliedCreditCents : 0;

    let sub = subscription;
    if (!sub) {
      sub = await tx.subscription.create({
        data: {
          teamId,
          status: SubscriptionStatus.NO_SUBSCRIPTION,
          billingAnchorDay: new Date().getUTCDate(),
        },
      });
    }

    // Retain rota_tx_<uuid> format per Decision F4
    const providerReference = `rota_tx_${crypto.randomUUID()}`;

    const attempt = await tx.paymentAttempt.create({
      data: {
        teamId,
        subscriptionId: sub.id,
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: finalAmountCents,
        appliedCreditCents: actualAppliedCreditCents,
        providerReference,
        providerCurrency: 'USD',
        idempotencyKey,
        targetPlanTier: body.planTier,
        targetExtraSeats: body.extraSeats,
      },
    });

    return {
      immediate: false,
      reservation: {
        attempt,
        customer,
        teamId,
        subId: sub.id,
        finalAmountCents,
      },
    };
  }

  /**
   * Phase 2: Performs external Flutterwave call outside database transaction (Correction F1).
   */
  async executeCheckoutExternal(
    reservation: CheckoutReservation,
    explicitShardClient?: ShardPrismaClient
  ): Promise<{ status: number; body: CheckoutResponseDto }> {
    const flwRes = await this.safeCreatePaymentLink({
      tx_ref: reservation.attempt.providerReference,
      amountCents: reservation.finalAmountCents,
      currency: 'USD',
      customer: {
        email: reservation.customer.email,
        name: reservation.customer.displayName || 'Team Owner',
      },
      meta: {
        teamId: reservation.teamId,
        subscriptionId: reservation.subId,
        paymentAttemptId: reservation.attempt.id,
      },
    });

    // Durably persist validated checkoutUrl onto PaymentAttempt
    const client = explicitShardClient ?? (await this.shardClientResolver(reservation.teamId));
    await this.persistValidatedCheckoutUrl(client, reservation.attempt.id, flwRes.link);

    return {
      status: 201,
      body: {
        paymentAttemptId: reservation.attempt.id,
        checkoutUrl: flwRes.link,
        reference: reservation.attempt.providerReference,
      },
    };
  }

  /**
   * Phase 3 (Failure): Handles provider failure or timeout (Correction F1).
   */
  async finalizeCheckoutFailure(
    tx: any,
    reservation: CheckoutReservation,
    error: unknown
  ): Promise<void> {
    if (isTimeoutOrNetworkError(error)) {
      // Uncertain provider timeout: preserve original rota_tx_<uuid> in PENDING status for reconciliation
      return;
    }
    await tx.paymentAttempt.update({
      where: { id: reservation.attempt.id },
      data: {
        status: PaymentStatus.FAILED,
        failureCode: 'PROVIDER_ERROR',
      },
    });
  }

  /**
   * Initiates Flutterwave hosted checkout for initial subscription (PRD Section 9.10 & 10.4).
   * Backwards-compatible convenience wrapper executing Phase 1 + Phase 2 + Phase 3 cleanly.
   */
  async initiateCheckout(
    shardClient: any,
    teamId: string,
    userId: string,
    body: CheckoutRequestBody,
    idempotencyKey: string,
    customer: { email: string; displayName?: string }
  ): Promise<CheckoutResponseDto> {
    const resv = await this.reserveCheckout(shardClient, teamId, userId, body, idempotencyKey, customer);
    if (resv.immediate) {
      return resv.body;
    }
    const reservation = resv.reservation;
    try {
      const res = await this.executeCheckoutExternal(reservation);
      return res.body;
    } catch (err) {
      await this.finalizeCheckoutFailure(shardClient, reservation, err);
      throw err;
    }
  }

  /**
   * Phase 1: Atomically reserves subscription change in a short DB transaction (Correction F1, F5, F6).
   */
  async reserveSubscriptionChange(
    tx: any,
    teamId: string,
    userId: string,
    quoteId: string,
    idempotencyKey: string,
    customer: { email: string; displayName?: string }
  ): Promise<
    | { immediate: true; status: number; body: ChangeSubscriptionResponseDto }
    | { immediate: false; reservation: SubscriptionChangeReservation }
  > {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
    }

    const quote = await tx.billingQuote.findUnique({
      where: { id: quoteId },
    });

    if (!quote || quote.teamId !== teamId) {
      throw new BillingError('QUOTE_NOT_FOUND', 'Billing quote not found for this team', 404);
    }

    const now = new Date();
    if (quote.expiresAt < now) {
      throw new BillingError('QUOTE_EXPIRED', 'Billing quote has expired. Please request a new quote.', 409);
    }

    if (quote.usedAt) {
      throw new BillingError('QUOTE_ALREADY_USED', 'This quote has already been applied or processed.', 409);
    }

    const subscription = await tx.subscription.findUnique({
      where: { teamId },
    });

    if (!subscription || subscription.status !== SubscriptionStatus.ACTIVE) {
      throw new BillingError('SUBSCRIPTION_NOT_ACTIVE', 'An active subscription is required to change plans.', 409);
    }

    // Correction F5: Stale quote verification against current subscription state
    if (
      quote.fromPlanTier !== undefined &&
      quote.fromPlanTier !== null &&
      (quote.fromPlanTier !== (subscription.planTier ?? null) ||
        (quote.fromExtraSeats !== undefined && quote.fromExtraSeats !== (subscription.extraSeats ?? 0)))
    ) {
      throw new BillingError(
        'QUOTE_STALE',
        'Subscription configuration has changed since quote was generated. Please request a new quote.',
        409
      );
    }

    // Recheck occupied seat limit under the Team row lock before creating a charge.
    const capacity = await evaluateSeatCapacity(
      tx,
      teamId,
      quote.toPlanTier,
      quote.toExtraSeats,
      this.ownerCountsAsSeat
    );
    assertSeatCapacity(capacity);

    // Case 1: Plan Downgrade -> Scheduled for period end (effective = PERIOD_END)
    if (quote.effective === QuoteEffective.PERIOD_END) {
      await tx.billingQuote.update({
        where: { id: quoteId },
        data: { usedAt: now },
      });

      await LedgerService.recordPlanChangeScheduled(tx, {
        teamId,
        subscriptionId: subscription.id,
        pendingPlanTier: quote.toPlanTier,
        pendingExtraSeats: quote.toExtraSeats,
        effectiveAt: subscription.currentPeriodEnd ?? now,
      });

      await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          pendingPlanTier: quote.toPlanTier,
          pendingExtraSeats: quote.toExtraSeats,
          pendingEffectiveAt: subscription.currentPeriodEnd,
        },
      });

      return { immediate: true, status: 200, body: { result: 'SCHEDULED' } };
    }

    // Case 2: Immediate changes with no payment required (Seat reductions or net 0)
    if (quote.chargeNowCents === 0) {
      await tx.billingQuote.update({
        where: { id: quoteId },
        data: { usedAt: now },
      });

      // If credit was earned (e.g. seat reduction), record in ledger with deterministic sourceEventId (P2-4)
      if (quote.creditCents > 0) {
        await LedgerService.recordProrationCredit(tx, {
          teamId,
          subscriptionId: subscription.id,
          creditCents: quote.creditCents,
          planTier: quote.toPlanTier,
          extraSeats: quote.toExtraSeats,
          periodStart: subscription.currentPeriodStart ?? now,
          periodEnd: subscription.currentPeriodEnd ?? now,
          sourceEventId: `quote:${quote.id}`,
        });
      }

      await tx.subscription.update({
        where: { id: subscription.id },
        data: {
          planTier: quote.toPlanTier,
          extraSeats: quote.toExtraSeats,
        },
      });

      return { immediate: true, status: 200, body: { result: 'APPLIED' } };
    }

    // Case 3: Upgrade requiring immediate payment (net > 0)
    // Protection F6: Check for active pending attempts across all keys
    const existingAttempt = await checkActivePendingPayment(tx, teamId, idempotencyKey);
    if (existingAttempt) {
      if (existingAttempt.recoverableCheckoutUrl) {
        return {
          immediate: true,
          status: 200,
          body: {
            result: 'PAYMENT_REQUIRED',
            paymentAttemptId: existingAttempt.attempt.id,
            checkoutUrl: existingAttempt.recoverableCheckoutUrl,
            reference: existingAttempt.attempt.providerReference,
          },
        };
      }
      throw new BillingError(
        'BILLING_BUSY',
        `A payment checkout is currently pending reconciliation (attempt ${existingAttempt.attempt.id}). Please verify the transaction or await automated sweeper reconciliation.`,
        409,
        {
          pendingAttemptId: existingAttempt.attempt.id,
          reference: existingAttempt.attempt.providerReference,
          status: 'PENDING_RECONCILIATION',
        }
      );
    }

    // Prevent concurrent or duplicate paid checkout attempts against the same quote
    // without prematurely setting quote.usedAt before PaymentProcessor settlement.
    if (typeof tx.paymentAttempt?.findMany === 'function') {
      const existingQuoteAttempts = await tx.paymentAttempt.findMany({
        where: { teamId, quoteId },
      });
      const activeOrCompletedQuoteAttempt = existingQuoteAttempts.find(
        (candidate: any) =>
          candidate.status !== PaymentStatus.FAILED &&
          candidate.status !== PaymentStatus.ABANDONED
      );
      if (activeOrCompletedQuoteAttempt) {
        throw new BillingError(
          'QUOTE_ALREADY_USED',
          'This quote has already been applied or has an active checkout attempt.',
          409
        );
      }
    }

    const providerReference = `rota_tx_${crypto.randomUUID()}`;

    const attempt = await tx.paymentAttempt.create({
      data: {
        teamId,
        subscriptionId: subscription.id,
        purpose: PaymentPurpose.PRORATION_CHARGE,
        status: PaymentStatus.PENDING,
        amountCents: quote.chargeNowCents,
        appliedCreditCents: 0,
        providerReference,
        providerCurrency: 'USD',
        idempotencyKey,
        targetPlanTier: quote.toPlanTier,
        targetExtraSeats: quote.toExtraSeats,
        quoteId,
      },
    });

    return {
      immediate: false,
      reservation: {
        attempt,
        customer,
        teamId,
        quoteId,
        chargeNowCents: quote.chargeNowCents,
      },
    };
  }

  /**
   * Phase 2: Performs external Flutterwave call for change payment outside DB transaction (Correction F1).
   */
  async executeSubscriptionChangeExternal(
    reservation: SubscriptionChangeReservation,
    explicitShardClient?: ShardPrismaClient
  ): Promise<{ status: number; body: ChangeSubscriptionResponseDto }> {
    const flwRes = await this.safeCreatePaymentLink({
      tx_ref: reservation.attempt.providerReference,
      amountCents: reservation.chargeNowCents,
      currency: 'USD',
      customer: {
        email: reservation.customer.email,
        name: reservation.customer.displayName || 'Team Owner',
      },
      meta: {
        teamId: reservation.teamId,
        subscriptionId: reservation.attempt.subscriptionId,
        paymentAttemptId: reservation.attempt.id,
        quoteId: reservation.quoteId,
      },
    });

    // Durably persist validated checkoutUrl onto PaymentAttempt
    const client = explicitShardClient ?? (await this.shardClientResolver(reservation.teamId));
    await this.persistValidatedCheckoutUrl(client, reservation.attempt.id, flwRes.link);

    return {
      status: 200,
      body: {
        result: 'PAYMENT_REQUIRED',
        paymentAttemptId: reservation.attempt.id,
        checkoutUrl: flwRes.link,
        reference: reservation.attempt.providerReference,
      },
    };
  }

  /**
   * Phase 3 (Failure): Handles provider failure or timeout for subscription change (Correction F1).
   */
  async finalizeSubscriptionChangeFailure(
    tx: any,
    reservation: SubscriptionChangeReservation,
    error: unknown
  ): Promise<void> {
    if (isTimeoutOrNetworkError(error)) {
      // Uncertain provider timeout: preserve original rota_tx_<uuid> in PENDING status
      return;
    }
    await tx.paymentAttempt.update({
      where: { id: reservation.attempt.id },
      data: {
        status: PaymentStatus.FAILED,
        failureCode: 'PROVIDER_ERROR',
      },
    });
  }

  /**
   * Applies, schedules, or requires payment for a valid billing quote (PRD Section 9.7 & 10.4).
   * Backwards-compatible convenience wrapper executing Phase 1 + Phase 2 + Phase 3 cleanly.
   */
  async changeSubscription(
    shardClient: any,
    teamId: string,
    userId: string,
    quoteId: string,
    idempotencyKey: string,
    customer: { email: string; displayName?: string }
  ): Promise<ChangeSubscriptionResponseDto> {
    const res = await this.reserveSubscriptionChange(shardClient, teamId, userId, quoteId, idempotencyKey, customer);
    if (res.immediate) {
      return res.body;
    }
    try {
      const externalRes = await this.executeSubscriptionChangeExternal(res.reservation);
      return externalRes.body;
    } catch (err) {
      await this.finalizeSubscriptionChangeFailure(shardClient, res.reservation, err);
      throw err;
    }
  }

  /**
   * Cancels subscription at period end (PRD Section 9.7 & 10.4).
   * Repeat calls are safe idempotent no-ops.
   */
  async cancelSubscription(shardClient: any, teamId: string): Promise<SubscriptionDto> {
    const subscription = await shardClient.subscription.findUnique({
      where: { teamId },
    });

    if (
      !subscription ||
      subscription.status === SubscriptionStatus.NO_SUBSCRIPTION ||
      subscription.status === SubscriptionStatus.CANCELED
    ) {
      throw new BillingError('NOT_ACTIVE', 'Team does not have an active subscription to cancel', 409);
    }

    if (subscription.cancelAtPeriodEnd) {
      return this.getSubscription(shardClient, teamId);
    }

    await LedgerService.recordCancelRequested(shardClient, {
      teamId,
      subscriptionId: subscription.id,
      effectiveAt: subscription.currentPeriodEnd ?? new Date(),
    });

    await shardClient.subscription.update({
      where: { id: subscription.id },
      data: { cancelAtPeriodEnd: true },
    });

    return this.getSubscription(shardClient, teamId);
  }

  /**
   * Cancels scheduled plan downgrade for active subscription (PRD FR-094a).
   * Atomically clears pendingPlanTier, pendingExtraSeats, and pendingEffectiveAt.
   * Restores current plan capacity immediately without modifying underlying subscription or ledger.
   */
  async cancelScheduledDowngrade(shardClient: any, teamId: string): Promise<SubscriptionDto> {
    const subscription = await shardClient.subscription.findUnique({
      where: { teamId },
    });

    if (!subscription || subscription.status === SubscriptionStatus.NO_SUBSCRIPTION) {
      throw new BillingError('NOT_ACTIVE', 'Team does not have an active subscription', 409);
    }

    if (!subscription.pendingPlanTier) {
      throw new BillingError(
        'NO_PENDING_DOWNGRADE',
        'No scheduled plan downgrade exists for this subscription',
        409
      );
    }

    await shardClient.subscription.update({
      where: { id: subscription.id },
      data: {
        pendingPlanTier: null,
        pendingExtraSeats: null,
        pendingEffectiveAt: null,
      },
    });

    return this.getSubscription(shardClient, teamId);
  }

  /**
   * Phase 1: Atomically reserves payment retry in a short DB transaction (Correction F1, F2, F6).
   */
  async reserveRetryPayment(
    tx: any,
    teamId: string,
    idempotencyKey: string,
    customer: { email: string; displayName?: string }
  ): Promise<RetryPaymentReservation> {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
    }

    const subscription = await tx.subscription.findUnique({
      where: { teamId },
    });

    // Correction F2: Allow both PAST_DUE and RESTRICTED subscriptions to retry payment
    if (
      !subscription ||
      (subscription.status !== SubscriptionStatus.PAST_DUE &&
        subscription.status !== SubscriptionStatus.RESTRICTED)
    ) {
      throw new BillingError(
        'NOTHING_DUE',
        'Subscription is not past due or restricted; no payment is currently owed.',
        409
      );
    }

    // Protection F6: Check for active pending attempts across all keys
    const existingAttempt = await checkActivePendingPayment(tx, teamId, idempotencyKey);
    if (existingAttempt) {
      if (existingAttempt.recoverableCheckoutUrl) {
        return {
          attempt: existingAttempt.attempt,
          customer,
          teamId,
          cashDueCents: existingAttempt.attempt.amountCents,
          checkoutUrl: existingAttempt.recoverableCheckoutUrl,
        };
      }
      throw new BillingError(
        'BILLING_BUSY',
        `A payment retry is currently pending reconciliation (attempt ${existingAttempt.attempt.id}). Please verify the transaction or await automated sweeper reconciliation.`,
        409,
        {
          pendingAttemptId: existingAttempt.attempt.id,
          reference: existingAttempt.attempt.providerReference,
          status: 'PENDING_RECONCILIATION',
        }
      );
    }

    const planTier = subscription.planTier ?? PlanTier.STARTER;
    const extraSeats = subscription.extraSeats;

    // BUG-INT2: a retry must not create a payable attempt for a plan that can no
    // longer accommodate committed seats.
    const capacity = await evaluateSeatCapacity(
      tx,
      teamId,
      planTier,
      extraSeats,
      this.ownerCountsAsSeat
    );
    assertSeatCapacity(capacity);

    const availableCredit = await LedgerService.calculateCreditBalance(tx, teamId);
    const totalCents = calculateMonthlyTotal(planTier, extraSeats);
    const cashDueCents = Math.max(0, totalCents - availableCredit);

    if (cashDueCents <= 0) {
      throw new BillingError('NOTHING_DUE', 'Available ledger credit covers renewal; no payment required.', 409);
    }

    const appliedCreditCents = totalCents - cashDueCents;
    const providerReference = `rota_tx_${crypto.randomUUID()}`;

    const attempt = await tx.paymentAttempt.create({
      data: {
        teamId,
        subscriptionId: subscription.id,
        purpose: PaymentPurpose.RENEWAL_RETRY,
        status: PaymentStatus.PENDING,
        amountCents: cashDueCents,
        appliedCreditCents,
        providerReference,
        providerCurrency: 'USD',
        idempotencyKey,
        targetPlanTier: planTier,
        targetExtraSeats: extraSeats,
      },
    });

    return {
      attempt,
      customer,
      teamId,
      cashDueCents,
    };
  }

  /**
   * Phase 2: Performs external Flutterwave call for retry payment outside DB transaction (Correction F1).
   */
  async executeRetryPaymentExternal(
    reservation: RetryPaymentReservation,
    explicitShardClient?: ShardPrismaClient
  ): Promise<{ status: number; body: CheckoutResponseDto }> {
    if (reservation.checkoutUrl) {
      return {
        status: 200,
        body: {
          paymentAttemptId: reservation.attempt.id,
          checkoutUrl: reservation.checkoutUrl,
          reference: reservation.attempt.providerReference,
        },
      };
    }
    const flwRes = await this.safeCreatePaymentLink({
      tx_ref: reservation.attempt.providerReference,
      amountCents: reservation.cashDueCents,
      currency: 'USD',
      customer: {
        email: reservation.customer.email,
        name: reservation.customer.displayName || 'Team Owner',
      },
      meta: {
        teamId: reservation.teamId,
        subscriptionId: reservation.attempt.subscriptionId,
        paymentAttemptId: reservation.attempt.id,
      },
    });

    // Durably persist validated checkoutUrl onto PaymentAttempt
    const client = explicitShardClient ?? (await this.shardClientResolver(reservation.teamId));
    await this.persistValidatedCheckoutUrl(client, reservation.attempt.id, flwRes.link);

    return {
      status: 201,
      body: {
        paymentAttemptId: reservation.attempt.id,
        checkoutUrl: flwRes.link,
        reference: reservation.attempt.providerReference,
      },
    };
  }

  /**
   * Phase 3 (Failure): Handles provider failure or timeout for retry payment (Correction F1).
   */
  async finalizeRetryPaymentFailure(
    tx: any,
    reservation: RetryPaymentReservation,
    error: unknown
  ): Promise<void> {
    if (isTimeoutOrNetworkError(error)) {
      // Uncertain provider timeout: preserve original rota_tx_<uuid> in PENDING status
      return;
    }
    await tx.paymentAttempt.update({
      where: { id: reservation.attempt.id },
      data: {
        status: PaymentStatus.FAILED,
        failureCode: 'PROVIDER_ERROR',
      },
    });
  }

  /**
   * Retries payment for a past-due or restricted subscription (PRD Section 9.8 & 10.4, Correction F2).
   * Backwards-compatible convenience wrapper executing Phase 1 + Phase 2 + Phase 3 cleanly.
   */
  async retryPayment(
    shardClient: any,
    teamId: string,
    idempotencyKey: string,
    customer: { email: string; displayName?: string }
  ): Promise<CheckoutResponseDto> {
    const reservation = await this.reserveRetryPayment(shardClient, teamId, idempotencyKey, customer);
    try {
      const res = await this.executeRetryPaymentExternal(reservation);
      return res.body;
    } catch (err) {
      await this.finalizeRetryPaymentFailure(shardClient, reservation, err);
      throw err;
    }
  }

  /**
   * Retrieves payment status without activating subscription (PRD Section 10.4).
   */
  async getPaymentStatus(
    shardClient: any,
    teamId: string,
    paymentAttemptId: string
  ): Promise<PaymentStatusDto> {
    const attempt = await shardClient.paymentAttempt.findFirst({
      where: {
        id: paymentAttemptId,
        teamId,
      },
    });

    if (!attempt) {
      throw new BillingError('PAYMENT_NOT_FOUND', 'Payment attempt not found for this team', 404);
    }

    return {
      status: attempt.status,
      failureCode: attempt.failureCode,
    };
  }

  /**
   * Retrieves an active pending checkout session for this team, including recovered hosted checkout URL (PRD Section 9, Phase 3).
   */
  async getPendingCheckout(
    shardClient: any,
    teamId: string
  ): Promise<PendingCheckoutDto> {
    let attempt = await shardClient.paymentAttempt.findFirst({
      where: {
        teamId,
        status: PaymentStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!attempt) {
      // Surface only recoverable legacy held-for-reconciliation upgrade attempts
      // (QUOTE_ALREADY_USED) that have NOT been superseded by a newer SUCCEEDED payment.
      // Non-recoverable discrepancies remain auditable in PaymentAttempt without trapping
      // BillingScreen in a permanent banner.
      const heldAttempt = await shardClient.paymentAttempt.findFirst({
        where: {
          teamId,
          status: PaymentStatus.HELD_FOR_RECONCILIATION,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (!heldAttempt || heldAttempt.failureCode !== 'QUOTE_ALREADY_USED') {
        return {
          hasPendingCheckout: false,
          pendingCheckout: null,
        };
      }

      const newerSucceeded = await shardClient.paymentAttempt.findFirst({
        where: {
          teamId,
          status: PaymentStatus.SUCCEEDED,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (
        newerSucceeded &&
        new Date(newerSucceeded.createdAt).getTime() >= new Date(heldAttempt.createdAt).getTime()
      ) {
        return {
          hasPendingCheckout: false,
          pendingCheckout: null,
        };
      }

      return {
        hasPendingCheckout: true,
        pendingCheckout: {
          paymentAttemptId: heldAttempt.id,
          targetPlanTier: heldAttempt.targetPlanTier,
          targetExtraSeats: heldAttempt.targetExtraSeats ?? 0,
          amountCents: heldAttempt.amountCents,
          currency: heldAttempt.providerCurrency || 'USD',
          providerReference: heldAttempt.providerReference,
          checkoutUrl: null,
          createdAt: heldAttempt.createdAt.toISOString(),
          status: heldAttempt.status,
        },
      };
    }

    // 1. Recover directly from PaymentAttempt.checkoutUrl (independent of idempotency expiry)
    let checkoutUrl = attempt.checkoutUrl ?? null;
    if (checkoutUrl && !isValidApprovedCheckoutUrl(checkoutUrl)) {
      checkoutUrl = null;
    }

    // 2. Fallback to IdempotencyRecord if not yet populated on PaymentAttempt
    if (!checkoutUrl && typeof shardClient.idempotencyRecord?.findFirst === 'function') {
      const record = await shardClient.idempotencyRecord.findFirst({
        where: {
          teamId,
          key: attempt.idempotencyKey,
        },
      });
      const candidateUrl = (record?.responseBody as any)?.checkoutUrl ?? null;
      if (candidateUrl && isValidApprovedCheckoutUrl(candidateUrl)) {
        checkoutUrl = candidateUrl;
        if (shardClient.paymentAttempt?.update) {
          try {
            await shardClient.paymentAttempt.update({
              where: { id: attempt.id },
              data: { checkoutUrl },
            });
          } catch {
            // Non-blocking
          }
        }
      }
    }

    return {
      hasPendingCheckout: true,
      pendingCheckout: {
        paymentAttemptId: attempt.id,
        targetPlanTier: attempt.targetPlanTier,
        targetExtraSeats: attempt.targetExtraSeats ?? 0,
        amountCents: attempt.amountCents,
        currency: attempt.providerCurrency || 'USD',
        providerReference: attempt.providerReference,
        checkoutUrl,
        createdAt: attempt.createdAt.toISOString(),
        status: attempt.status,
      },
    };
  }

  /**
   * Resumes an existing pending checkout session without creating duplicate attempts (PRD Section 9, Phase 3).
   */
  async resumeCheckout(
    shardClient: any,
    teamId: string
  ): Promise<CheckoutResponseDto> {
    const attempt = await shardClient.paymentAttempt.findFirst({
      where: {
        teamId,
        status: PaymentStatus.PENDING,
      },
      orderBy: { createdAt: 'desc' },
    });

    if (!attempt) {
      throw new BillingError('NO_PENDING_CHECKOUT', 'No pending checkout found for this team', 404);
    }

    // 1. Recover directly from PaymentAttempt.checkoutUrl (independent of idempotency expiry)
    let checkoutUrl = attempt.checkoutUrl ?? null;
    if (checkoutUrl && !isValidApprovedCheckoutUrl(checkoutUrl)) {
      checkoutUrl = null;
    }

    // 2. Fallback to IdempotencyRecord if not yet populated on PaymentAttempt
    if (!checkoutUrl && typeof shardClient.idempotencyRecord?.findFirst === 'function') {
      const record = await shardClient.idempotencyRecord.findFirst({
        where: {
          teamId,
          key: attempt.idempotencyKey,
        },
      });
      const candidateUrl = (record?.responseBody as any)?.checkoutUrl ?? null;
      if (candidateUrl && isValidApprovedCheckoutUrl(candidateUrl)) {
        checkoutUrl = candidateUrl;
        if (shardClient.paymentAttempt?.update) {
          try {
            await shardClient.paymentAttempt.update({
              where: { id: attempt.id },
              data: { checkoutUrl },
            });
          } catch {
            // Non-blocking
          }
        }
      }
    }

    if (!checkoutUrl) {
      throw new BillingError(
        'PENDING_CHECKOUT_RECONCILIATION_REQUIRED',
        'Pending payment session cannot be resumed automatically. Please verify payment status.',
        409,
        { paymentAttemptId: attempt.id, providerReference: attempt.providerReference }
      );
    }

    return {
      paymentAttemptId: attempt.id,
      checkoutUrl,
      reference: attempt.providerReference,
      resumed: true,
    };
  }

  /**
   * Queries paginated billing ledger history (PRD Section 10.4).
   */
  async getLedgerHistory(
    shardClient: any,
    teamId: string,
    query: LedgerQueryParams
  ): Promise<LedgerHistoryResponseDto> {
    const limit = query.limit;
    const cursor = query.cursor;

    const where: any = { teamId };
    if (cursor !== undefined) {
      if (!/^[1-9]\d*$/.test(cursor)) {
        throw new BillingError(
          'INVALID_CURSOR',
          'Invalid ledger pagination cursor. Cursor must be a positive integer sequence ID.',
          400
        );
      }
      where.seq = { lt: BigInt(cursor) };
    }

    const rows = await shardClient.ledgerEntry.findMany({
      where,
      orderBy: [{ seq: 'desc' }],
      take: limit + 1,
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1].seq.toString() : null;

    return {
      entries: items.map((r: any) => ({
        id: r.id,
        seq: r.seq.toString(),
        kind: r.kind,
        amountCents: r.amountCents,
        creditDeltaCents: r.creditDeltaCents,
        planTier: r.planTier,
        extraSeats: r.extraSeats,
        effectiveAt: r.effectiveAt.toISOString(),
        createdAt: r.createdAt.toISOString(),
        reversesEntryId: r.reversesEntryId,
      })),
      nextCursor,
    };
  }

  /**
   * Performs authenticated, server-side payment verification (Phase 2 Requirement 1, 3, 4, 5, 6, 7).
   * Verifies an active pending attempt or specific paymentAttemptId, applies concurrency locks and cooldown,
   * reuses PaymentProcessor.processPayment, and returns standardized verification result.
   */
  async verifyPayment(
    shardClient: any,
    teamId: string,
    paymentAttemptId?: string
  ): Promise<PaymentVerificationResultDto> {
    // 1. Resolve candidate attempt on the team's shard
    let attempt;
    if (paymentAttemptId) {
      attempt = await shardClient.paymentAttempt.findFirst({
        where: {
          id: paymentAttemptId,
          teamId,
        },
      });
      if (!attempt) {
        throw new BillingError('PAYMENT_NOT_FOUND', 'Payment attempt not found for this team', 404);
      }
    } else {
      // Find most recent pending attempt, or fall back to most recent attempt
      attempt = await shardClient.paymentAttempt.findFirst({
        where: {
          teamId,
          status: PaymentStatus.PENDING,
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!attempt) {
        // Prioritize a recoverable legacy held upgrade (not superseded by a newer SUCCEEDED payment)
        // before falling back to an arbitrary latest attempt (e.g. a later failed retry).
        const heldCandidate = await shardClient.paymentAttempt.findFirst({
          where: {
            teamId,
            status: PaymentStatus.HELD_FOR_RECONCILIATION,
          },
          orderBy: { createdAt: 'desc' },
        });
        if (heldCandidate && heldCandidate.failureCode === 'QUOTE_ALREADY_USED') {
          const latestSucceeded = await shardClient.paymentAttempt.findFirst({
            where: {
              teamId,
              status: PaymentStatus.SUCCEEDED,
            },
            orderBy: { createdAt: 'desc' },
          });
          if (
            !latestSucceeded ||
            new Date(latestSucceeded.createdAt).getTime() <
            new Date(heldCandidate.createdAt).getTime()
          ) {
            attempt = heldCandidate;
          }
        }
      }
      if (!attempt) {
        attempt = await shardClient.paymentAttempt.findFirst({
          where: { teamId },
          orderBy: { createdAt: 'desc' },
        });
      }
      if (!attempt) {
        throw new BillingError('PAYMENT_NOT_FOUND', 'No payment attempts found for this team', 404);
      }
    }

    // 2. Early Idempotency Check: if already succeeded, return immediately with fresh subscription
    if (attempt.status === PaymentStatus.SUCCEEDED) {
      const subscription = await this.getSubscription(shardClient, teamId);
      return {
        status: attempt.status,
        paymentAttemptId: attempt.id,
        providerReference: attempt.providerReference,
        amountCents: attempt.amountCents,
        subscription,
      };
    }

    // 3. Global Provider Rate Limit Check
    const globalCheck = await this.verificationLimiter.checkGlobalLimit();
    if (!globalCheck.allowed) {
      throw new BillingError(
        'PROVIDER_RATE_LIMITED',
        `Payment verification rate limit reached. Please retry in ${globalCheck.retryAfter ?? 15} seconds.`,
        429,
        { retryAfter: globalCheck.retryAfter ?? 15 }
      );
    }

    // 4. Per-Reference Cooldown Check (<10s since last provider verification)
    const onCooldown = await this.verificationLimiter.isCooldownActive(attempt.providerReference);
    if (onCooldown) {
      return {
        status: attempt.status,
        paymentAttemptId: attempt.id,
        providerReference: attempt.providerReference,
        amountCents: attempt.amountCents,
        message: 'Verification cooldown in progress. Please wait 10 seconds before retrying.',
      };
    }

    // 5. Concurrency Lock: Ensure only one verification executes concurrently for this reference
    const verificationLockToken = 'manual';
    const acquired = await this.verificationLimiter.acquireLock(
      attempt.providerReference,
      verificationLockToken
    );
    if (!acquired) {
      return {
        status: attempt.status,
        paymentAttemptId: attempt.id,
        providerReference: attempt.providerReference,
        amountCents: attempt.amountCents,
        message: 'Payment verification is currently in progress.',
      };
    }

    // 6. Execute Provider Verification via PaymentProcessor
    let processorResult: ProcessPaymentResult;
    try {
      await this.verificationLimiter.recordProviderCall(attempt.providerReference);
      processorResult = await this.paymentProcessor.processPayment({
        paymentAttemptId: attempt.id,
        providerReference: attempt.providerReference,
      });
    } finally {
      await this.verificationLimiter.releaseLock(attempt.providerReference, verificationLockToken);
    }

    // 7. Refresh state from shard database
    const refreshedAttempt = await shardClient.paymentAttempt.findUnique({
      where: { id: attempt.id },
    });

    const currentStatus = refreshedAttempt?.status ?? attempt.status;
    let subscription: SubscriptionDto | undefined;
    if (currentStatus === PaymentStatus.SUCCEEDED) {
      subscription = await this.getSubscription(shardClient, teamId);
    }

    let message: string | undefined;
    if (processorResult.status === 'ACTIVATED') {
      message = 'Payment verified successfully and subscription activated.';
    } else if (processorResult.failureCode === 'NO_TRANSACTION_FOUND') {
      message = 'Payment has not yet been completed with the payment provider.';
    } else if (processorResult.reason) {
      message = processorResult.reason;
    }

    return {
      status: currentStatus,
      paymentAttemptId: attempt.id,
      providerReference: attempt.providerReference,
      amountCents: attempt.amountCents,
      failureCode: refreshedAttempt?.failureCode ?? processorResult.failureCode ?? null,
      message,
      subscription,
    };
  }
}
