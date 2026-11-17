import crypto from 'node:crypto';
import {
  PlanTier,
  SubscriptionStatus,
  PaymentPurpose,
  PaymentStatus,
  LedgerKind,
  QuoteEffective,
} from '../../db/generated/shard/index.js';
import { BILLING_PLANS, DEFAULT_GRACE_PERIOD_DAYS, QUOTE_TTL_MS } from './billing.constants.js';
import { BillingError } from './billing.errors.js';
import { isTimeoutOrNetworkError } from '../../lib/idempotency.js';
import {
  calculateMonthlyTotal,
  calculateProrationQuote,
  calculateSeatLimit,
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
import {
  PlanDto,
  SubscriptionDto,
  QuoteDto,
  QuoteRequestBody,
  CheckoutRequestBody,
  CheckoutResponseDto,
  ChangeSubscriptionResponseDto,
  PaymentStatusDto,
  LedgerQueryParams,
  LedgerHistoryResponseDto,
} from './billing.schemas.js';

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
}

/**
 * Checks for existing unresolved pending payment attempts for this team.
 * Never auto-abandons unverified payments without provider reconciliation (BILL-3C2C-FIX).
 * Throws 409 BILLING_BUSY if an unresolved pending attempt exists under a different key.
 * Returns the existing attempt if it matches the current idempotency key for safe reconciliation.
 */
async function checkActivePendingPayment(
  tx: any,
  teamId: string,
  currentIdempotencyKey: string,
  _now: Date = new Date()
): Promise<any | null> {
  const pendingAttempts = await tx.paymentAttempt.findMany({
    where: {
      teamId,
      status: PaymentStatus.PENDING,
    },
    orderBy: { createdAt: 'desc' },
  });

  for (const attempt of pendingAttempts) {
    if (attempt.idempotencyKey === currentIdempotencyKey) {
      // Same idempotency key: reuse existing reservation with original providerReference
      return attempt;
    }

    // Different key with an unresolved pending attempt: return recoverable billing-busy state
    throw new BillingError(
      'BILLING_BUSY',
      'A payment checkout is currently pending for this team. Please complete or await reconciliation of the existing attempt.',
      409
    );
  }

  return null;
}

export interface BillingServiceDependencies {
  flutterwaveClient?: IFlutterwaveClient;
  ownerCountsAsSeat?: boolean;
}

export class BillingService {
  private readonly flwClient: IFlutterwaveClient;
  private readonly ownerCountsAsSeat: boolean;

  constructor(deps?: BillingServiceDependencies) {
    this.flwClient = deps?.flutterwaveClient || new FlutterwaveClient();
    this.ownerCountsAsSeat = deps?.ownerCountsAsSeat ?? true;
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
    const subscription = await shardClient.subscription.findUnique({
      where: { teamId },
    });

    const [memberships, invites, creditBalanceCents] = await Promise.all([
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

    if (!subscription) {
      return {
        status: SubscriptionStatus.NO_SUBSCRIPTION,
        planTier: null,
        extraSeats: 0,
        seatLimit: 0,
        seatsUsed,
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

    const seatsUsed =
      countUsedSeats(memberships, this.ownerCountsAsSeat) + countPendingInviteSeats(invites);

    const now = new Date();
    const expiresAt = new Date(now.getTime() + QUOTE_TTL_MS);

    // 1. Initial checkout quote for teams without an active paid subscription or canceled teams re-subscribing (Correction F3)
    if (
      !subscription ||
      subscription.status === SubscriptionStatus.NO_SUBSCRIPTION ||
      subscription.status === SubscriptionStatus.CANCELED
    ) {
      const targetSeatLimit = calculateSeatLimit(body.planTier, body.extraSeats);
      if (seatsUsed > targetSeatLimit) {
        throw new BillingError(
          'SEAT_LIMIT_EXCEEDED',
          `Seats in use (${seatsUsed}) exceed target plan seat limit (${targetSeatLimit})`,
          409
        );
      }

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
  ): Promise<CheckoutReservation> {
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
    const existingAttempt = await checkActivePendingPayment(tx, teamId, idempotencyKey);
    if (existingAttempt) {
      return {
        attempt: existingAttempt,
        customer,
        teamId,
        subId: existingAttempt.subscriptionId,
        finalAmountCents: existingAttempt.amountCents,
      };
    }

    // Check available ledger credit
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
      attempt,
      customer,
      teamId,
      subId: sub.id,
      finalAmountCents,
    };
  }

  /**
   * Phase 2: Performs external Flutterwave call outside database transaction (Correction F1).
   */
  async executeCheckoutExternal(
    reservation: CheckoutReservation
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
    const reservation = await this.reserveCheckout(shardClient, teamId, userId, body, idempotencyKey, customer);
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

    // Recheck occupied seat limit
    const [memberships, invites] = await Promise.all([
      tx.membership.findMany({ where: { teamId }, select: { role: true } }),
      tx.invite.findMany({ where: { teamId, status: 'PENDING' }, select: { id: true, status: true, expiresAt: true } }),
    ]);
    const seatsUsed = countUsedSeats(memberships, this.ownerCountsAsSeat) + countPendingInviteSeats(invites);
    const targetSeatLimit = calculateSeatLimit(quote.toPlanTier, quote.toExtraSeats);
    if (seatsUsed > targetSeatLimit) {
      throw new BillingError(
        'SEAT_LIMIT_EXCEEDED',
        `Current seats in use (${seatsUsed}) exceed target plan seat limit (${targetSeatLimit})`,
        409
      );
    }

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

      // If credit was earned (e.g. seat reduction), record in ledger
      if (quote.creditCents > 0) {
        await LedgerService.recordProrationCredit(tx, {
          teamId,
          subscriptionId: subscription.id,
          creditCents: quote.creditCents,
          planTier: quote.toPlanTier,
          extraSeats: quote.toExtraSeats,
          periodStart: subscription.currentPeriodStart ?? now,
          periodEnd: subscription.currentPeriodEnd ?? now,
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
      return {
        immediate: false,
        reservation: {
          attempt: existingAttempt,
          customer,
          teamId,
          quoteId,
          chargeNowCents: existingAttempt.amountCents,
        },
      };
    }

    await tx.billingQuote.update({
      where: { id: quoteId },
      data: { usedAt: now },
    });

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
    reservation: SubscriptionChangeReservation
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

    await tx.billingQuote.update({
      where: { id: reservation.quoteId },
      data: { usedAt: null },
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
      return {
        attempt: existingAttempt,
        customer,
        teamId,
        cashDueCents: existingAttempt.amountCents,
      };
    }

    const availableCredit = await LedgerService.calculateCreditBalance(tx, teamId);
    const planTier = subscription.planTier ?? PlanTier.STARTER;
    const extraSeats = subscription.extraSeats;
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
    reservation: RetryPaymentReservation
  ): Promise<{ status: number; body: CheckoutResponseDto }> {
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
    if (cursor) {
      try {
        where.seq = { lt: BigInt(cursor) };
      } catch {
        // Fallback or ignore invalid cursor
      }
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
}
