/**
 * Billing Lifecycle Service — INT-2B
 *
 * Minimal, reliable renewal/grace/cancellation lifecycle handling.
 * Authorities: PRD 6.6, 6.7, 9.5, 9.8, FR-099, FR-100, FR-101, BR-01.
 *
 * Invariants:
 * - Flutterwave USD test mode only; no tokenized charges.
 * - No refund/credit policy invention.
 * - Definitive unpaid-at-deadline or definitive renewal failure moves to PAST_DUE; ambiguous provider state stays unresolved.
 * - Ledger is append-only; all lifecycle transitions are transactional.
 * - Billing notifications are Owner-only, non-urgent, deduped.
 */

import {
  PrismaClient as ShardPrismaClient,
  SubscriptionStatus,
  PaymentStatus,
  PaymentPurpose,
  PlanTier,
} from '../../db/generated/shard/index.js';
import { DEFAULT_GRACE_PERIOD_DAYS } from './billing.constants.js';
import { calculateMonthlyTotal, computeNextBillingPeriod } from './proration.engine.js';
import { LedgerService } from './ledger.service.js';
import { evaluateSeatCapacity } from './seat-capacity.js';
import {
  NotificationService,
  defaultNotificationService,
} from '../notifications/notification.service.js';

export const GRACE_PERIOD_MS = DEFAULT_GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000;
export const GRACE_REMINDER_MS = 36 * 60 * 60 * 1000;
export const FINAL_WARNING_MS = 48 * 60 * 60 * 1000;

export interface BillingLifecycleDeps {
  notificationService?: NotificationService;
  ownerCountsAsSeat?: boolean;
  now?: () => Date;
}

export class BillingLifecycleService {
  private readonly notificationService: NotificationService;
  private readonly ownerCountsAsSeat: boolean;
  private readonly now: () => Date;

  constructor(deps?: BillingLifecycleDeps) {
    this.notificationService = deps?.notificationService ?? defaultNotificationService;
    this.ownerCountsAsSeat = deps?.ownerCountsAsSeat ?? true;
    this.now = deps?.now ?? (() => new Date());
  }

  getNow(): Date {
    return this.now();
  }

  getGraceEndsAt(from: Date = this.getNow()): Date {
    return new Date(from.getTime() + GRACE_PERIOD_MS);
  }

  private async getOwnerUserId(tx: any, teamId: string): Promise<string | null> {
    const team = await tx.team?.findUnique?.({ where: { id: teamId }, select: { ownerUserId: true } });
    return team?.ownerUserId ?? null;
  }

  private async emitBillingNotification(
    tx: any,
    teamId: string,
    ownerUserId: string,
    eventType:
      | 'BILLING_RENEWAL_FAILED'
      | 'BILLING_GRACE_REMINDER'
      | 'BILLING_FINAL_WARNING'
      | 'BILLING_RESTRICTED',
    payload: any
  ): Promise<void> {
    await this.notificationService.recordBillingNotification(tx, {
      teamId,
      ownerUserId,
      eventType,
      payload: { teamId, ...payload },
    });
  }

  /**
   * Apply pending scheduled downgrade at renewal boundary (FR-094a).
   * If target exceeds capacity, cancel pending change and notify owner; keep current plan.
   */
  async resolveRenewalPlanAtBoundaryTx(
    tx: any,
    teamId: string,
    subscription: any,
    periodEnd: Date
  ): Promise<{ planTier: PlanTier; extraSeats: number }> {
    let nextPlanTier = (subscription.planTier ?? PlanTier.STARTER) as PlanTier;
    let nextExtraSeats = subscription.extraSeats ?? 0;

    const hasPending =
      subscription.pendingPlanTier != null &&
      subscription.pendingEffectiveAt != null &&
      new Date(subscription.pendingEffectiveAt).getTime() <= periodEnd.getTime();

    if (!hasPending) return { planTier: nextPlanTier, extraSeats: nextExtraSeats };

    const pendingPlanTier = subscription.pendingPlanTier as PlanTier;
    const pendingExtraSeats = subscription.pendingExtraSeats ?? 0;
    const capacity = await evaluateSeatCapacity(tx, teamId, pendingPlanTier, pendingExtraSeats, this.ownerCountsAsSeat);

    if (capacity.allowed) {
      return { planTier: pendingPlanTier, extraSeats: pendingExtraSeats };
    }

    await tx.subscription.update({
      where: { id: subscription.id },
      data: {
        pendingPlanTier: null,
        pendingExtraSeats: null,
        pendingEffectiveAt: null,
      },
    });

    const ownerUserId = await this.getOwnerUserId(tx, teamId);
    if (ownerUserId) {
      try {
        await this.notificationService.createIntentInTx(tx, {
          teamId,
          recipientUserId: ownerUserId,
          category: 'BILLING',
          type: 'BILLING_DOWNGRADE_REJECTED',
          urgent: false,
          dedupeKey: `billing:downgrade_rejected:${teamId}:${periodEnd.toISOString()}`,
          payload: {
            teamId,
            subscriptionId: subscription.id,
            planTier: pendingPlanTier,
            title: 'Scheduled Downgrade Cancelled',
            body: `Your scheduled downgrade to ${pendingPlanTier} was cancelled because your team is using ${capacity.seatsInUse} seats, above the target limit of ${capacity.seatLimit}. The current plan remains active.`,
          },
        });
      } catch (err) {
        console.warn('[BILLING_LIFECYCLE] downgrade rejection notification failed', err);
      }
    }

    return { planTier: nextPlanTier, extraSeats: nextExtraSeats };
  }

  /**
   * Handles period-end for ACTIVE subscriptions. Called by sweeper under shard transaction.
   * - cancelAtPeriodEnd => CANCELED (restricted) at period end, no charge and no credit consumed.
   * - otherwise resolves scheduled downgrades (FR-094a) and checks available ledger credit:
   *   - if availableCredit >= renewalTotalCents => zero-amount renewal (PRD T-PAY-04 / FR-093):
   *     atomically advances period, keeps ACTIVE, consumes exact renewalTotalCents, records one
   *     PERIOD_CHARGE ledger entry with deterministic sourceEventId, and skips Flutterwave completely.
   *   - otherwise => marks PAST_DUE with 3-day grace and notifies Owner to complete renewal via
   *     retry-payment hosted checkout.
   */
  async processDueActiveSubscriptionTx(tx: any, teamId: string): Promise<void> {
    const now = this.getNow();
    const sub = await tx.subscription.findUnique({ where: { teamId } });
    if (!sub || sub.status !== SubscriptionStatus.ACTIVE) return;
    if (!sub.currentPeriodEnd) return;
    const periodEnd = new Date(sub.currentPeriodEnd);
    if (periodEnd.getTime() > now.getTime()) return;

    if (sub.cancelAtPeriodEnd) {
      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          status: SubscriptionStatus.CANCELED,
          cancelAtPeriodEnd: true,
          pendingPlanTier: null,
          pendingExtraSeats: null,
          pendingEffectiveAt: null,
          graceEndsAt: null,
        },
      });
      return;
    }

    // If a renewal payment for this period is already succeeded, processor should have advanced period.
    // Do not create duplicate attempts. If a PENDING/HELD/MISMATCH renewal/retry exists, do not flip to PAST_DUE as ambiguous.
    const unresolved = await tx.paymentAttempt.findFirst({
      where: {
        teamId,
        status: { in: [PaymentStatus.PENDING, PaymentStatus.AMOUNT_MISMATCH, PaymentStatus.HELD_FOR_RECONCILIATION] },
        purpose: { in: [PaymentPurpose.RENEWAL, PaymentPurpose.RENEWAL_RETRY, PaymentPurpose.INITIAL_CHECKOUT] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (unresolved) return;

    // Resolve any pending scheduled downgrade at the renewal boundary (FR-094a) before computing renewal total.
    const resolved = await this.resolveRenewalPlanAtBoundaryTx(tx, teamId, sub, periodEnd);
    const renewalTotalCents = calculateMonthlyTotal(resolved.planTier, resolved.extraSeats);
    const availableCreditCents = await LedgerService.calculateCreditBalance(tx, teamId);

    // Zero-amount renewal (T-PAY-04 / FR-093): settle atomically from available credit without calling Flutterwave.
    if (availableCreditCents >= renewalTotalCents) {
      const anchorDay = sub.billingAnchorDay ?? periodEnd.getUTCDate();
      const { periodStart: nextStart, periodEnd: nextEnd } = computeNextBillingPeriod(periodEnd, anchorDay);
      const sourceEventId = `renewal_zero:${sub.id}:${periodEnd.toISOString()}`;

      await tx.subscription.update({
        where: { id: sub.id },
        data: {
          status: SubscriptionStatus.ACTIVE,
          planTier: resolved.planTier,
          extraSeats: resolved.extraSeats,
          currentPeriodStart: nextStart,
          currentPeriodEnd: nextEnd,
          graceEndsAt: null,
          cancelAtPeriodEnd: false,
          pendingPlanTier: null,
          pendingExtraSeats: null,
          pendingEffectiveAt: null,
        },
      });

      await LedgerService.recordPeriodCharge(tx, {
        teamId,
        subscriptionId: sub.id,
        cashChargedCents: 0,
        appliedCreditCents: renewalTotalCents,
        grossCents: renewalTotalCents,
        planTier: resolved.planTier,
        extraSeats: resolved.extraSeats,
        periodStart: nextStart,
        periodEnd: nextEnd,
        paymentAttemptId: undefined,
        sourceEventId,
        note: 'Zero-amount renewal settled from available billing credit',
      });
      return;
    }

    // Definitive unpaid at deadline: enter PAST_DUE with 3-day grace.
    await this.markPastDueAtDeadlineTx(tx, teamId, sub, periodEnd, {
      reason: 'Renewal unpaid at period end',
      paymentAttemptId: null,
      allowActiveAtDeadline: true,
    });
  }

  async markPastDueAtDeadlineTx(
    tx: any,
    teamId: string,
    subscription: any,
    periodEnd: Date,
    opts: { reason: string; paymentAttemptId?: string | null; allowActiveAtDeadline?: boolean }
  ): Promise<void> {
    const now = this.getNow();
    const sub = subscription?.id ? await tx.subscription.findUnique({ where: { id: subscription.id } }) : await tx.subscription.findUnique({ where: { teamId } });
    if (!sub) return;
    if ([SubscriptionStatus.CANCELED, SubscriptionStatus.NO_SUBSCRIPTION, SubscriptionStatus.RESTRICTED].includes(sub.status)) return;
    if (
      !opts.allowActiveAtDeadline &&
      sub.status === SubscriptionStatus.ACTIVE &&
      sub.currentPeriodEnd &&
      new Date(sub.currentPeriodEnd).getTime() > now.getTime()
    ) {
      return;
    }

    const graceEndsAt = sub.graceEndsAt && new Date(sub.graceEndsAt).getTime() > now.getTime()
      ? new Date(sub.graceEndsAt)
      : this.getGraceEndsAt(now);

    await tx.subscription.update({
      where: { id: sub.id },
      data: {
        status: SubscriptionStatus.PAST_DUE,
        graceEndsAt,
      },
    });

    const sourceEventId = `renewal-failed:${teamId}:${periodEnd.toISOString()}`;
    try {
      await LedgerService.recordPaymentFailed(tx, {
        teamId,
        subscriptionId: sub.id,
        sourceEventId,
        failedAt: now,
        note: opts.reason,
      });
    } catch (err) {
      console.warn('[BILLING_LIFECYCLE] PAYMENT_FAILED ledger append skipped (possible duplicate)', err);
    }

    const ownerUserId = await this.getOwnerUserId(tx, teamId);
    if (ownerUserId) {
      try {
        await this.emitBillingNotification(tx, teamId, ownerUserId, 'BILLING_RENEWAL_FAILED', {
          subscriptionId: sub.id,
          paymentAttemptId: opts.paymentAttemptId ?? undefined,
          periodEnd: periodEnd.toISOString(),
          graceEndsAt: graceEndsAt.toISOString(),
          reason: opts.reason,
        });
      } catch (err) {
        console.warn('[BILLING_LIFECYCLE] BILLING_RENEWAL_FAILED notification skipped', err);
      }
    }
  }

  /**
   * Grace progression for PAST_DUE/RESTRICTED subscriptions. Idempotent, safe to run repeatedly.
   */
  async applyGraceProgressionTx(tx: any, teamId: string): Promise<void> {
    const now = this.getNow();
    const sub = await tx.subscription.findUnique({ where: { teamId } });
    if (!sub) return;
    if ([SubscriptionStatus.ACTIVE, SubscriptionStatus.NO_SUBSCRIPTION, SubscriptionStatus.CANCELED].includes(sub.status)) return;

    const graceEndsAt = sub.graceEndsAt ? new Date(sub.graceEndsAt) : null;
    if (!graceEndsAt) return;

    const ownerUserId = await this.getOwnerUserId(tx, teamId);

    if (now.getTime() >= graceEndsAt.getTime()) {
      if (sub.status !== SubscriptionStatus.RESTRICTED) {
        await tx.subscription.update({ where: { id: sub.id }, data: { status: SubscriptionStatus.RESTRICTED } });
      }
      if (ownerUserId) {
        await this.emitBillingNotification(tx, teamId, ownerUserId, 'BILLING_RESTRICTED', {
          subscriptionId: sub.id,
          graceEndsAt: graceEndsAt.toISOString(),
          restrictedAt: graceEndsAt.toISOString(),
        });
      }
      return;
    }

    if (sub.status !== SubscriptionStatus.PAST_DUE) return;

    const graceStartMs = graceEndsAt.getTime() - GRACE_PERIOD_MS;
    const elapsed = now.getTime() - graceStartMs;
    if (!ownerUserId) return;

    if (elapsed >= FINAL_WARNING_MS) {
      await this.emitBillingNotification(tx, teamId, ownerUserId, 'BILLING_FINAL_WARNING', {
        subscriptionId: sub.id,
        graceEndsAt: graceEndsAt.toISOString(),
      });
    } else if (elapsed >= GRACE_REMINDER_MS) {
      await this.emitBillingNotification(tx, teamId, ownerUserId, 'BILLING_GRACE_REMINDER', {
        subscriptionId: sub.id,
        graceEndsAt: graceEndsAt.toISOString(),
      });
    }
  }

  /**
   * Definitive renewal/retry payment failure hook. Call only when failure is definitive and
   * there is no unresolved verification. Transitions ACTIVE->PAST_DUE at deadline, or records failure context.
   */
  async handleDefinitiveRenewalFailureTx(
    tx: any,
    params: {
      teamId: string;
      subscriptionId: string;
      paymentAttemptId?: string | null;
      periodEnd?: Date | null;
      reason: string;
    }
  ): Promise<void> {
    const sub = await tx.subscription.findUnique({ where: { teamId: params.teamId } });
    if (!sub) return;
    const periodEnd = params.periodEnd ?? sub.currentPeriodEnd ?? this.getNow();
    await this.markPastDueAtDeadlineTx(tx, params.teamId, sub, new Date(periodEnd), {
      reason: params.reason,
      paymentAttemptId: params.paymentAttemptId ?? null,
    });
  }
}



