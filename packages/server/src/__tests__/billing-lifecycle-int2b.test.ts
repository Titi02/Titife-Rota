import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import { BillingLifecycleService, GRACE_PERIOD_MS, GRACE_REMINDER_MS, FINAL_WARNING_MS } from '../modules/billing/billing.lifecycle.service.js';
import { SubscriptionStatus, PaymentStatus, PaymentPurpose, PlanTier } from '../db/generated/shard/index.js';

function makeNotificationService() {
  const calls: any[] = [];
  return {
    calls,
    service: {
      recordBillingNotification: vi.fn(async (_tx: any, params: any) => {
        calls.push(params);
        return { id: `n-${calls.length}`, dedupeKey: `${params.eventType}` };
      }),
      createIntentInTx: vi.fn(async (_tx: any, params: any) => {
        calls.push(params);
        return { id: `n-${calls.length}`, dedupeKey: params.dedupeKey };
      }),
    } as any,
  };
}

describe('INT-2B billing lifecycle', () => {
  let shard: ReturnType<typeof createInMemoryShardPrisma>;
  let notifications: ReturnType<typeof makeNotificationService>;

  beforeEach(() => {
    shard = createInMemoryShardPrisma();
    notifications = makeNotificationService();
    shard.state.teams.set('team-1', { id: 'team-1', name: 'Team 1', ownerUserId: 'owner-1' });
  });

  it('marks overdue active subscription as PAST_DUE with 3-day grace and renewal-failed notification', async () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const periodEnd = new Date('2026-11-30T00:00:00.000Z');
    shard.state.subscriptions.set('team-1', {
      id: 'sub-1', teamId: 'team-1', status: SubscriptionStatus.ACTIVE, planTier: PlanTier.TEAM,
      extraSeats: 0, billingAnchorDay: 1, currentPeriodStart: new Date('2026-11-01T00:00:00.000Z'),
      currentPeriodEnd: periodEnd, cancelAtPeriodEnd: false, pendingPlanTier: null, pendingExtraSeats: null,
      pendingEffectiveAt: null, graceEndsAt: null, version: 1,
    });

    const svc = new BillingLifecycleService({ notificationService: notifications.service, now: () => now });
    await shard.prisma.$transaction(async (tx: any) => {
      await svc.processDueActiveSubscriptionTx(tx, 'team-1');
    });

    const sub = shard.state.subscriptions.get('team-1');
    expect(sub.status).toBe(SubscriptionStatus.PAST_DUE);
    expect(new Date(sub.graceEndsAt).getTime()).toBe(now.getTime() + GRACE_PERIOD_MS);
    expect(notifications.calls.some(c => c.eventType === 'BILLING_RENEWAL_FAILED')).toBe(true);
    const failedLedger = Array.from(shard.state.ledgerEntries.values()).filter((e: any) => e.kind === 'PAYMENT_FAILED');
    expect(failedLedger.length).toBe(1);
  });

  it('does not mark PAST_DUE when unresolved renewal/retry payment attempt exists', async () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    shard.state.subscriptions.set('team-1', {
      id: 'sub-1', teamId: 'team-1', status: SubscriptionStatus.ACTIVE, planTier: PlanTier.TEAM,
      extraSeats: 0, billingAnchorDay: 1, currentPeriodStart: new Date('2026-11-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-11-30T00:00:00.000Z'), cancelAtPeriodEnd: false,
      pendingPlanTier: null, pendingExtraSeats: null, pendingEffectiveAt: null, graceEndsAt: null, version: 1,
    });
    shard.state.paymentAttempts.set('pa-pending', {
      id: 'pa-pending', teamId: 'team-1', subscriptionId: 'sub-1', purpose: PaymentPurpose.RENEWAL_RETRY,
      status: PaymentStatus.PENDING, amountCents: 5000, appliedCreditCents: 0, currency: 'USD',
      providerReference: 'rota_tx_pending', idempotencyKey: 'idem', createdAt: new Date(),
    });

    const svc = new BillingLifecycleService({ notificationService: notifications.service, now: () => now });
    await shard.prisma.$transaction(async (tx: any) => { await svc.processDueActiveSubscriptionTx(tx, 'team-1'); });

    expect(shard.state.subscriptions.get('team-1').status).toBe(SubscriptionStatus.ACTIVE);
    expect(notifications.calls.some(c => c.eventType === 'BILLING_RENEWAL_FAILED')).toBe(false);
  });

  it('emits grace reminder, final warning, and restriction at appropriate times', async () => {
    const graceEndsAt = new Date('2026-12-04T00:00:00.000Z');
    shard.state.subscriptions.set('team-1', {
      id: 'sub-1', teamId: 'team-1', status: SubscriptionStatus.PAST_DUE, planTier: PlanTier.TEAM,
      extraSeats: 0, billingAnchorDay: 1, currentPeriodStart: new Date(), currentPeriodEnd: new Date(),
      cancelAtPeriodEnd: false, pendingPlanTier: null, pendingExtraSeats: null, pendingEffectiveAt: null,
      graceEndsAt, version: 1,
    });

    const reminderSvc = new BillingLifecycleService({ notificationService: notifications.service, now: () => new Date(graceEndsAt.getTime() - GRACE_PERIOD_MS + GRACE_REMINDER_MS + 1000) });
    await shard.prisma.$transaction(async (tx: any) => { await reminderSvc.applyGraceProgressionTx(tx, 'team-1'); });
    expect(notifications.calls.some(c => c.eventType === 'BILLING_GRACE_REMINDER')).toBe(true);

    const warningSvc = new BillingLifecycleService({ notificationService: notifications.service, now: () => new Date(graceEndsAt.getTime() - GRACE_PERIOD_MS + FINAL_WARNING_MS + 1000) });
    await shard.prisma.$transaction(async (tx: any) => { await warningSvc.applyGraceProgressionTx(tx, 'team-1'); });
    expect(notifications.calls.some(c => c.eventType === 'BILLING_FINAL_WARNING')).toBe(true);

    const restrictSvc = new BillingLifecycleService({ notificationService: notifications.service, now: () => new Date(graceEndsAt.getTime() + 1000) });
    await shard.prisma.$transaction(async (tx: any) => { await restrictSvc.applyGraceProgressionTx(tx, 'team-1'); });
    expect(shard.state.subscriptions.get('team-1').status).toBe(SubscriptionStatus.RESTRICTED);
    expect(notifications.calls.some(c => c.eventType === 'BILLING_RESTRICTED')).toBe(true);
  });

  it('cancels at period end without charging', async () => {
    const now = new Date('2026-12-02T00:00:00.000Z');
    shard.state.subscriptions.set('team-1', {
      id: 'sub-1', teamId: 'team-1', status: SubscriptionStatus.ACTIVE, planTier: PlanTier.TEAM,
      extraSeats: 0, billingAnchorDay: 1, currentPeriodStart: new Date('2026-11-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-12-01T00:00:00.000Z'), cancelAtPeriodEnd: true,
      pendingPlanTier: null, pendingExtraSeats: null, pendingEffectiveAt: null, graceEndsAt: null, version: 1,
    });
    const svc = new BillingLifecycleService({ notificationService: notifications.service, now: () => now });
    await shard.prisma.$transaction(async (tx: any) => { await svc.processDueActiveSubscriptionTx(tx, 'team-1'); });
    const sub = shard.state.subscriptions.get('team-1');
    expect(sub.status).toBe(SubscriptionStatus.CANCELED);
    expect(Array.from(shard.state.paymentAttempts.values()).length).toBe(0);
  });

  it('definitive renewal failure sets PAST_DUE and emits renewal-failed notification', async () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    shard.state.subscriptions.set('team-1', {
      id: 'sub-1', teamId: 'team-1', status: SubscriptionStatus.ACTIVE, planTier: PlanTier.TEAM,
      extraSeats: 0, billingAnchorDay: 1, currentPeriodStart: new Date('2026-11-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2026-11-30T00:00:00.000Z'), cancelAtPeriodEnd: false,
      pendingPlanTier: null, pendingExtraSeats: null, pendingEffectiveAt: null, graceEndsAt: null, version: 1,
    });
    const svc = new BillingLifecycleService({ notificationService: notifications.service, now: () => now });
    await shard.prisma.$transaction(async (tx: any) => {
      await svc.handleDefinitiveRenewalFailureTx(tx, {
        teamId: 'team-1', subscriptionId: 'sub-1', paymentAttemptId: 'pa-failed', periodEnd: new Date('2026-11-30T00:00:00.000Z'),
        reason: 'Provider declined',
      });
    });
    const sub = shard.state.subscriptions.get('team-1');
    expect(sub.status).toBe(SubscriptionStatus.PAST_DUE);
    expect(notifications.calls.filter(c => c.eventType === 'BILLING_RENEWAL_FAILED').length).toBe(1);
  });
});
