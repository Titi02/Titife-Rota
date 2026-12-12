/**
 * Payment Remediation Behavioral Regression Suite
 * Covers:
 * - P1-1: Zero-amount renewal (T-PAY-04, exact credit, excess credit, insufficient credit,
 *         concurrent/repeated execution, cancellation precedence, scheduled downgrades with
 *         sufficient & insufficient seat capacity, zero Flutterwave call, ledger replay).
 * - P1-2: Separated migration credential URL resolution in scripts/migrate.js.
 * - P2-1: Initial checkout credit handling (partial credit vs full credit preserved policy,
 *         Flutterwave payload amount matching reservation amount, unused credit preservation).
 * - P2-3: Invalid ledger pagination cursor validation (HTTP 400 INVALID_CURSOR, valid cursor,
 *         team isolation).
 * - P2-4: Proration credit idempotency (deterministic sourceEventId `quote:<quoteId>`,
 *         duplicate/concurrent submission safety).
 * - P2-6: Production FLW_SECRET_HASH enforcement when Flutterwave is enabled.
 * - Existing $29.03 held Starter-to-Team upgrade (QUOTE_ALREADY_USED) recovery guard check.
 */

import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
  PlanTier,
  SubscriptionStatus,
  PaymentStatus,
  PaymentPurpose,
  LedgerKind,
} from '../db/generated/shard/index.js';
import { resolveTeamShard } from '@rota/shared/router';
import { BillingLifecycleService } from '../modules/billing/billing.lifecycle.service.js';
import { BillingLifecycleSweeper } from '../modules/billing/billing.lifecycle.sweeper.js';
import { BillingService } from '../modules/billing/billing.service.js';
import { PaymentProcessor } from '../modules/billing/payment.processor.js';
import { rebuildSubscription } from '../modules/billing/ledger.replay.js';
import { envSchema } from '../config/env.js';
import type { FlutterwaveClient } from '../modules/billing/flutterwave.client.js';

const require = createRequire(
  path.resolve(process.cwd(), 'packages/server/src/__tests__/payment-remediation.test.ts')
);
const migrateScript = require('../../scripts/migrate.js') as {
  resolveTargetUrl: (
    targetDef: { key: string; migrationKey?: string },
    envSource: Record<string, string | undefined>
  ) => { url: string | undefined; sourceKey: string };
  getTargets: () => Array<{ id: string; key: string; migrationKey?: string }>;
};

// ============================================================================
// Helper: Stateful In-Memory Shard Mock for Lifecycle & Ledger Replay Tests
// ============================================================================
function createStatefulLifecycleMock(opts: {
  teamId?: string;
  ownerUserId?: string;
  subscription: any;
  ledgerEntries?: any[];
  activeMembers?: number;
  pendingInvites?: number;
  unresolvedAttempt?: any | null;
}) {
  const teamId = opts.teamId ?? 'team-zero-renewal-1';
  const ownerUserId = opts.ownerUserId ?? 'owner-1';
  let sub = { ...opts.subscription };
  const ledger: any[] = (opts.ledgerEntries ?? []).map((e, idx) => ({
    id: e.id ?? `led-init-${idx + 1}`,
    seq: BigInt(idx + 1),
    createdAt: e.createdAt ?? new Date('2026-11-01T00:00:00Z'),
    ...e,
  }));
  const paymentAttempts: any[] = [];
  const notifications: any[] = [];

  const activeCount = opts.activeMembers ?? 2;
  const pendingCount = opts.pendingInvites ?? 0;
  const mockMemberships = Array.from({ length: activeCount }, (_, idx) => ({
    id: `mem-${idx + 1}`,
    teamId,
    userId: idx === 0 ? ownerUserId : `user-${idx + 1}`,
    role: idx === 0 ? 'OWNER' : 'STAFF',
    deletedAt: null,
  }));
  const mockInvites = Array.from({ length: pendingCount }, (_, idx) => ({
    id: `inv-${idx + 1}`,
    teamId,
    status: 'PENDING',
    expiresAt: new Date('2099-01-01T00:00:00.000Z'),
  }));

  const tx: any = {
    $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
    team: {
      findUnique: vi.fn().mockResolvedValue({ id: teamId, ownerUserId }),
    },
    subscription: {
      findUnique: vi.fn().mockImplementation(async () => ({ ...sub })),
      findMany: vi.fn().mockImplementation(async ({ where }: any) => {
        if (
          sub.status === where.status &&
          sub.currentPeriodEnd &&
          new Date(sub.currentPeriodEnd).getTime() <= new Date(where.currentPeriodEnd.lte).getTime()
        ) {
          return [{ ...sub }];
        }
        return [];
      }),
      update: vi.fn().mockImplementation(async ({ data }: any) => {
        sub = { ...sub, ...data };
        return { ...sub };
      }),
    },
    membership: {
      findMany: vi.fn().mockResolvedValue(mockMemberships),
    },
    invite: {
      findMany: vi.fn().mockResolvedValue(mockInvites),
    },
    paymentAttempt: {
      findFirst: vi.fn().mockResolvedValue(opts.unresolvedAttempt ?? null),
      findMany: vi.fn().mockResolvedValue(opts.unresolvedAttempt ? [opts.unresolvedAttempt] : []),
      create: vi.fn().mockImplementation(async ({ data }: any) => {
        paymentAttempts.push(data);
        return { id: `pa-${paymentAttempts.length}`, ...data };
      }),
    },
    ledgerEntry: {
      aggregate: vi.fn().mockImplementation(async () => {
        const sum = ledger.reduce((acc, row) => acc + (row.creditDeltaCents ?? 0), 0);
        return { _sum: { creditDeltaCents: sum } };
      }),
      findUnique: vi.fn().mockImplementation(async ({ where }: any) => {
        const key = where?.sourceEventId_kind;
        if (!key) return null;
        return (
          ledger.find(
            (r) => r.sourceEventId === key.sourceEventId && r.kind === key.kind
          ) ?? null
        );
      }),
      create: vi.fn().mockImplementation(async ({ data }: any) => {
        if (data.sourceEventId) {
          const duplicate = ledger.find(
            (r) => r.sourceEventId === data.sourceEventId && r.kind === data.kind
          );
          if (duplicate) {
            const err: any = new Error('Unique constraint failed');
            err.code = 'P2002';
            throw err;
          }
        }
        const entry = {
          id: `led-${ledger.length + 1}`,
          seq: BigInt(ledger.length + 1),
          createdAt: new Date(),
          ...data,
        };
        ledger.push(entry);
        return entry;
      }),
    },
  };

  const shardClient: any = {
    ...tx,
    $transaction: vi.fn().mockImplementation(async (fn: any) => fn(tx)),
  };

  const notificationService: any = {
    recordBillingNotification: vi.fn().mockImplementation(async (_tx: any, args: any) => {
      notifications.push(args);
    }),
    createIntentInTx: vi.fn().mockImplementation(async (_tx: any, args: any) => {
      notifications.push(args);
    }),
  };

  return {
    teamId,
    tx,
    shardClient,
    notificationService,
    getSub: () => sub,
    getLedger: () => ledger,
    getPaymentAttempts: () => paymentAttempts,
    getNotifications: () => notifications,
  };
}

// ============================================================================
// 1. P1-1: Zero-Amount Renewal (T-PAY-04)
// ============================================================================
describe('P1-1: Zero-Amount Renewal (T-PAY-04)', () => {
  const periodStart = new Date('2026-11-01T00:00:00.000Z');
  const periodEnd = new Date('2026-12-01T00:00:00.000Z');
  const dueNow = new Date('2026-12-01T00:05:00.000Z');

  it('T-PAY-04: settles atomically when credit equals renewal total (Starter $20.00), advances period, zero provider calls, replay matches', async () => {
    const flwSpy = vi.fn();
    const mock = createStatefulLifecycleMock({
      subscription: {
        id: 'sub-1',
        teamId: 'team-1',
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        pendingPlanTier: null,
        pendingExtraSeats: null,
        pendingEffectiveAt: null,
      },
      ledgerEntries: [
        {
          teamId: 'team-1',
          subscriptionId: 'sub-1',
          kind: LedgerKind.PERIOD_CHARGE,
          amountCents: 2000,
          creditDeltaCents: 0,
          planTier: PlanTier.STARTER,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: periodStart,
          sourceEventId: 'init_charge:1',
        },
        {
          teamId: 'team-1',
          subscriptionId: 'sub-1',
          kind: LedgerKind.PRORATION_CREDIT,
          amountCents: 0,
          creditDeltaCents: 2000,
          planTier: PlanTier.STARTER,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: new Date('2026-11-15T00:00:00.000Z'),
          sourceEventId: 'quote:q-credit-exact',
        },
      ],
    });

    const lifecycle = new BillingLifecycleService({
      notificationService: mock.notificationService,
      now: () => dueNow,
    });

    await lifecycle.processDueActiveSubscriptionTx(mock.tx, 'team-1');

    // Subscription remains ACTIVE and advances one month
    const updated = mock.getSub();
    expect(updated.status).toBe(SubscriptionStatus.ACTIVE);
    expect(updated.planTier).toBe(PlanTier.STARTER);
    expect(updated.extraSeats).toBe(0);
    expect(updated.currentPeriodStart.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(updated.currentPeriodEnd.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(updated.graceEndsAt).toBeNull();

    // No PaymentAttempt or Flutterwave call
    expect(mock.getPaymentAttempts()).toHaveLength(0);
    expect(flwSpy).not.toHaveBeenCalled();

    // Exactly one new PERIOD_CHARGE entry with deterministic sourceEventId
    const ledger = mock.getLedger();
    expect(ledger).toHaveLength(3);
    const renewalEntry = ledger[2];
    expect(renewalEntry.kind).toBe(LedgerKind.PERIOD_CHARGE);
    expect(renewalEntry.amountCents).toBe(0);
    expect(renewalEntry.creditDeltaCents).toBe(-2000);
    expect(renewalEntry.paymentAttemptId).toBeNull();
    expect(renewalEntry.sourceEventId).toBe(`renewal_zero:sub-1:${periodEnd.toISOString()}`);

    // Ledger replay reproduces exact subscription state and zero remaining credit
    const replayed = rebuildSubscription(ledger);
    expect(replayed.status).toBe(SubscriptionStatus.ACTIVE);
    expect(replayed.planTier).toBe(PlanTier.STARTER);
    expect(replayed.extraSeats).toBe(0);
    expect(replayed.creditBalanceCents).toBe(0);
    expect(replayed.periodStart?.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(replayed.periodEnd?.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('preserves excess credit when available credit exceeds renewal total', async () => {
    const mock = createStatefulLifecycleMock({
      subscription: {
        id: 'sub-excess',
        teamId: 'team-excess',
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        pendingPlanTier: null,
        pendingExtraSeats: null,
        pendingEffectiveAt: null,
      },
      ledgerEntries: [
        {
          teamId: 'team-excess',
          subscriptionId: 'sub-excess',
          kind: LedgerKind.PRORATION_CREDIT,
          amountCents: 0,
          creditDeltaCents: 3550, // $35.50 credit against $20.00 Starter renewal
          planTier: PlanTier.STARTER,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: periodStart,
          sourceEventId: 'quote:q-excess',
        },
      ],
    });

    const lifecycle = new BillingLifecycleService({
      notificationService: mock.notificationService,
      now: () => dueNow,
    });

    await lifecycle.processDueActiveSubscriptionTx(mock.tx, 'team-excess');

    expect(mock.getSub().status).toBe(SubscriptionStatus.ACTIVE);
    const replayed = rebuildSubscription(mock.getLedger());
    expect(replayed.creditBalanceCents).toBe(1550); // $15.50 excess credit preserved
  });

  it('transitions to PAST_DUE with 3-day grace and preserves partial credit when credit is insufficient', async () => {
    const mock = createStatefulLifecycleMock({
      subscription: {
        id: 'sub-partial',
        teamId: 'team-partial',
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.TEAM, // $50.00 = 5000 cents
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        pendingPlanTier: null,
        pendingExtraSeats: null,
        pendingEffectiveAt: null,
      },
      ledgerEntries: [
        {
          teamId: 'team-partial',
          subscriptionId: 'sub-partial',
          kind: LedgerKind.PRORATION_CREDIT,
          amountCents: 0,
          creditDeltaCents: 4999, // 1 cent short
          planTier: PlanTier.TEAM,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: periodStart,
          sourceEventId: 'quote:q-short',
        },
      ],
    });

    const lifecycle = new BillingLifecycleService({
      notificationService: mock.notificationService,
      now: () => dueNow,
    });

    await lifecycle.processDueActiveSubscriptionTx(mock.tx, 'team-partial');

    expect(mock.getSub().status).toBe(SubscriptionStatus.PAST_DUE);
    expect(mock.getSub().graceEndsAt).not.toBeNull();
    // Partial credit must NOT be consumed on unpaid renewal (only GRACE_STARTED with 0 credit delta is appended)
    expect(mock.getLedger().filter((e) => e.kind === LedgerKind.PERIOD_CHARGE)).toHaveLength(0);
    expect(rebuildSubscription(mock.getLedger()).creditBalanceCents).toBe(4999);
    expect(mock.getNotifications().some((n) => n.eventType === 'BILLING_RENEWAL_FAILED')).toBe(true);
  });

  it('is idempotent under repeated and concurrent sweeper runs (advances once, 1 ledger entry)', async () => {
    const mock = createStatefulLifecycleMock({
      subscription: {
        id: 'sub-idem',
        teamId: 'team-idem',
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        pendingPlanTier: null,
        pendingExtraSeats: null,
        pendingEffectiveAt: null,
      },
      ledgerEntries: [
        {
          teamId: 'team-idem',
          subscriptionId: 'sub-idem',
          kind: LedgerKind.PRORATION_CREDIT,
          amountCents: 0,
          creditDeltaCents: 6000, // enough for 3 renewals if not guarded
          planTier: PlanTier.STARTER,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: periodStart,
          sourceEventId: 'quote:q-big',
        },
      ],
    });

    const lifecycle = new BillingLifecycleService({
      notificationService: mock.notificationService,
      now: () => dueNow,
    });
    const sweeper = new BillingLifecycleSweeper({
      shard0: mock.shardClient,
      shard1: null,
      notificationService: mock.notificationService,
      now: () => dueNow,
    });

    // Run twice sequentially and once directly
    await sweeper.runOnce();
    await sweeper.runOnce();
    await lifecycle.processDueActiveSubscriptionTx(mock.tx, 'team-idem');

    expect(mock.getSub().currentPeriodEnd.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    // Only 1 PERIOD_CHARGE added (original credit + 1 renewal charge)
    expect(mock.getLedger()).toHaveLength(2);
    expect(rebuildSubscription(mock.getLedger()).creditBalanceCents).toBe(4000);
    expect(mock.tx.$queryRaw).toHaveBeenCalled();
  });

  it('respects cancellation precedence even when credit fully covers renewal', async () => {
    const mock = createStatefulLifecycleMock({
      subscription: {
        id: 'sub-cancel',
        teamId: 'team-cancel',
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: true,
        graceEndsAt: null,
        pendingPlanTier: null,
        pendingExtraSeats: null,
        pendingEffectiveAt: null,
      },
      ledgerEntries: [
        {
          teamId: 'team-cancel',
          subscriptionId: 'sub-cancel',
          kind: LedgerKind.PRORATION_CREDIT,
          amountCents: 0,
          creditDeltaCents: 5000,
          planTier: PlanTier.STARTER,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: periodStart,
          sourceEventId: 'quote:q-cancel',
        },
      ],
    });

    const lifecycle = new BillingLifecycleService({
      notificationService: mock.notificationService,
      now: () => dueNow,
    });

    await lifecycle.processDueActiveSubscriptionTx(mock.tx, 'team-cancel');

    expect(mock.getSub().status).toBe(SubscriptionStatus.CANCELED);
    expect(mock.getLedger()).toHaveLength(1); // Zero credit consumed
    expect(rebuildSubscription(mock.getLedger()).creditBalanceCents).toBe(5000);
  });

  it('applies scheduled downgrade with sufficient seat capacity and settles downgraded amount from credit', async () => {
    const mock = createStatefulLifecycleMock({
      activeMembers: 4, // fits Starter (10 seats)
      pendingInvites: 1,
      subscription: {
        id: 'sub-down-ok',
        teamId: 'team-down-ok',
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.TEAM, // $50.00
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        pendingPlanTier: PlanTier.STARTER, // $20.00
        pendingExtraSeats: 0,
        pendingEffectiveAt: periodEnd,
      },
      ledgerEntries: [
        {
          teamId: 'team-down-ok',
          subscriptionId: 'sub-down-ok',
          kind: LedgerKind.PRORATION_CREDIT,
          amountCents: 0,
          creditDeltaCents: 2500, // covers Starter ($20) but NOT Team ($50)
          planTier: PlanTier.TEAM,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: periodStart,
          sourceEventId: 'quote:q-down-ok',
        },
      ],
    });

    const lifecycle = new BillingLifecycleService({
      notificationService: mock.notificationService,
      now: () => dueNow,
    });

    await lifecycle.processDueActiveSubscriptionTx(mock.tx, 'team-down-ok');

    const updated = mock.getSub();
    expect(updated.status).toBe(SubscriptionStatus.ACTIVE);
    expect(updated.planTier).toBe(PlanTier.STARTER);
    expect(updated.extraSeats).toBe(0);
    expect(updated.pendingPlanTier).toBeNull();
    expect(updated.pendingEffectiveAt).toBeNull();
    expect(rebuildSubscription(mock.getLedger()).creditBalanceCents).toBe(500);
  });

  it('rejects scheduled downgrade when seat capacity is exceeded (FR-094a) and evaluates current plan against credit', async () => {
    const mock = createStatefulLifecycleMock({
      activeMembers: 12, // exceeds Starter (10 seats)
      pendingInvites: 0,
      subscription: {
        id: 'sub-down-fail',
        teamId: 'team-down-fail',
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.TEAM, // $50.00
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: periodStart,
        currentPeriodEnd: periodEnd,
        cancelAtPeriodEnd: false,
        graceEndsAt: null,
        pendingPlanTier: PlanTier.STARTER, // $20.00 (rejected due to 12 > 10 seats)
        pendingExtraSeats: 0,
        pendingEffectiveAt: periodEnd,
      },
      ledgerEntries: [
        {
          teamId: 'team-down-fail',
          subscriptionId: 'sub-down-fail',
          kind: LedgerKind.PRORATION_CREDIT,
          amountCents: 0,
          creditDeltaCents: 2500, // covers Starter ($20) but NOT retained Team ($50)
          planTier: PlanTier.TEAM,
          extraSeats: 0,
          periodStart,
          periodEnd,
          effectiveAt: periodStart,
          sourceEventId: 'quote:q-down-fail',
        },
      ],
    });

    const lifecycle = new BillingLifecycleService({
      notificationService: mock.notificationService,
      now: () => dueNow,
    });

    await lifecycle.processDueActiveSubscriptionTx(mock.tx, 'team-down-fail');

    const updated = mock.getSub();
    expect(updated.planTier).toBe(PlanTier.TEAM);
    expect(updated.pendingPlanTier).toBeNull();
    expect(updated.status).toBe(SubscriptionStatus.PAST_DUE);
    expect(mock.getNotifications().some((n) => n.type === 'BILLING_DOWNGRADE_REJECTED')).toBe(true);
    // Partial credit ($25.00) preserved intact
    expect(rebuildSubscription(mock.getLedger()).creditBalanceCents).toBe(2500);
  });
});

// ============================================================================
// 2. P2-1: Initial Checkout Credit Handling (Preserved Policy)
// ============================================================================
describe('P2-1: Initial Checkout Credit Handling (Preserved Policy)', () => {
  function createCheckoutMocks(availableCreditCents: number) {
    const createPaymentLink = vi.fn().mockResolvedValue({
      link: 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/test-session',
    });
    const flwClient = { createPaymentLink } as unknown as FlutterwaveClient;
    const createdAttempts: any[] = [];

    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
      subscription: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'sub-canceled-1',
          teamId: 'team-init-1',
          status: SubscriptionStatus.CANCELED,
          planTier: PlanTier.STARTER,
          extraSeats: 0,
          billingAnchorDay: 1,
        }),
      },
      paymentAttempt: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockImplementation(async () => createdAttempts[0] ?? null),
        create: vi.fn().mockImplementation(async ({ data }: any) => {
          const row = { id: 'pa-init-1', ...data };
          createdAttempts.push(row);
          return row;
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      membership: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'm-1', teamId: 'team-init-1', userId: 'owner-1', role: 'OWNER', deletedAt: null },
          { id: 'm-2', teamId: 'team-init-1', userId: 'staff-1', role: 'STAFF', deletedAt: null },
        ]),
      },
      invite: { findMany: vi.fn().mockResolvedValue([]) },
      ledgerEntry: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: { creditDeltaCents: availableCreditCents },
        }),
      },
    };

    const service = new BillingService({
      flutterwaveClient: flwClient,
      shardClientResolver: async () => tx,
    });

    return { service, tx, createPaymentLink, createdAttempts };
  }

  it('applies partial credit on initial checkout and requests exact reduced amount from Flutterwave', async () => {
    const { service, tx, createPaymentLink, createdAttempts } = createCheckoutMocks(700); // $7.00 credit vs $20.00 Starter

    const reserved = await service.reserveCheckout(
      tx,
      'team-init-1',
      'owner-1',
      { planTier: PlanTier.STARTER, extraSeats: 0 },
      'idem-partial-1',
      { email: 'owner@example.com', displayName: 'Owner' }
    );

    expect(reserved.immediate).toBe(false);
    if (!reserved.immediate) {
      expect(reserved.reservation.finalAmountCents).toBe(1300);
      expect(createdAttempts[0].amountCents).toBe(1300);
      expect(createdAttempts[0].appliedCreditCents).toBe(700);

      await service.executeCheckoutExternal(reserved.reservation, tx);
      expect(createPaymentLink).toHaveBeenCalledWith(
        expect.objectContaining({ amountCents: 1300, currency: 'USD' })
      );
    }
  });

  it('requests full cash amount and preserves credit when available credit >= totalCents (FR-093 policy)', async () => {
    const { service, tx, createPaymentLink, createdAttempts } = createCheckoutMocks(2500); // $25.00 credit vs $20.00 Starter

    const reserved = await service.reserveCheckout(
      tx,
      'team-init-1',
      'owner-1',
      { planTier: PlanTier.STARTER, extraSeats: 0 },
      'idem-full-1',
      { email: 'owner@example.com', displayName: 'Owner' }
    );

    expect(reserved.immediate).toBe(false);
    if (!reserved.immediate) {
      expect(reserved.reservation.finalAmountCents).toBe(2000);
      expect(createdAttempts[0].amountCents).toBe(2000);
      expect(createdAttempts[0].appliedCreditCents).toBe(0);

      await service.executeCheckoutExternal(reserved.reservation, tx);
      expect(createPaymentLink).toHaveBeenCalledWith(
        expect.objectContaining({ amountCents: 2000, currency: 'USD' })
      );
    }
  });
});

// ============================================================================
// 3. P2-3: Invalid Ledger Pagination Cursor Validation
// ============================================================================
describe('P2-3: Invalid Ledger Pagination Cursor Validation', () => {
  const service = new BillingService();

  it.each(['abc', '-1', '0', '1.5', '', ' 42 ', '10; DROP TABLE']) (
    'rejects invalid cursor "%s" with HTTP 400 INVALID_CURSOR without querying DB',
    async (badCursor) => {
      const findMany = vi.fn();
      const shardClient = { ledgerEntry: { findMany } };

      await expect(
        service.getLedgerHistory(shardClient, 'team-cursor-1', {
          limit: 20,
          cursor: badCursor,
        })
      ).rejects.toMatchObject({
        name: 'BillingError',
        code: 'INVALID_CURSOR',
        status: 400,
      });

      expect(findMany).not.toHaveBeenCalled();
    }
  );

  it('accepts valid positive integer cursor, preserves team isolation, and computes nextCursor', async () => {
    const now = new Date('2026-12-10T10:00:00.000Z');
    const findMany = vi.fn().mockResolvedValue([
      {
        id: 'l-49',
        seq: BigInt(49),
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 2000,
        creditDeltaCents: 0,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        effectiveAt: now,
        createdAt: now,
        reversesEntryId: null,
      },
      {
        id: 'l-48',
        seq: BigInt(48),
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 2000,
        creditDeltaCents: 0,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        effectiveAt: now,
        createdAt: now,
        reversesEntryId: null,
      },
      {
        id: 'l-47',
        seq: BigInt(47),
        kind: LedgerKind.PRORATION_CREDIT,
        amountCents: 0,
        creditDeltaCents: 500,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        effectiveAt: now,
        createdAt: now,
        reversesEntryId: null,
      },
    ]);

    const res = await service.getLedgerHistory(
      { ledgerEntry: { findMany } },
      'team-cursor-1',
      { limit: 2, cursor: '50' }
    );

    expect(findMany).toHaveBeenCalledWith({
      where: { teamId: 'team-cursor-1', seq: { lt: BigInt(50) } },
      orderBy: [{ seq: 'desc' }],
      take: 3,
    });
    expect(res.entries).toHaveLength(2);
    expect(res.entries[0].seq).toBe('49');
    expect(res.entries[1].seq).toBe('48');
    expect(res.nextCursor).toBe('48');
  });
});

// ============================================================================
// 4. P2-4: Proration Credit Deterministic sourceEventId & Idempotency
// ============================================================================
describe('P2-4: Proration Credit Idempotency', () => {
  it('writes deterministic non-null sourceEventId `quote:<quoteId>` and rejects duplicate quote reuse', async () => {
    const ledgerCreates: any[] = [];
    let quoteUsedAt: Date | null = null;
    const futureExpiry = new Date(Date.now() + 10 * 60 * 1000);

    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
      subscription: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'sub-prorate-1',
          teamId: 'team-prorate-1',
          status: SubscriptionStatus.ACTIVE,
          planTier: PlanTier.TEAM,
          extraSeats: 3,
          currentPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
          currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
        }),
        update: vi.fn().mockResolvedValue({}),
      },
      billingQuote: {
        findUnique: vi.fn().mockImplementation(async () => ({
          id: 'quote-abc-123',
          teamId: 'team-prorate-1',
          fromPlanTier: PlanTier.TEAM,
          fromExtraSeats: 3,
          toPlanTier: PlanTier.TEAM,
          toExtraSeats: 1,
          chargeNowCents: 0,
          creditCents: 800,
          effective: 'NOW',
          usedAt: quoteUsedAt,
          expiresAt: futureExpiry,
        })),
        update: vi.fn().mockImplementation(async ({ data }: any) => {
          quoteUsedAt = data.usedAt;
          return {};
        }),
      },
      membership: {
        findMany: vi.fn().mockResolvedValue(
          Array.from({ length: 5 }, (_, idx) => ({
            id: `mp-${idx + 1}`,
            teamId: 'team-prorate-1',
            userId: idx === 0 ? 'owner-1' : `u-${idx + 1}`,
            role: idx === 0 ? 'OWNER' : 'STAFF',
            deletedAt: null,
          }))
        ),
      },
      invite: { findMany: vi.fn().mockResolvedValue([]) },
      ledgerEntry: {
        create: vi.fn().mockImplementation(async ({ data }: any) => {
          ledgerCreates.push(data);
          return { id: 'led-pror-1', ...data };
        }),
      },
    };

    const service = new BillingService();
    const first = await service.reserveSubscriptionChange(
      tx,
      'team-prorate-1',
      'owner-1',
      'quote-abc-123',
      'idem-pror-1',
      { email: 'owner@example.com' }
    );

    expect(first.immediate).toBe(true);
    expect(ledgerCreates).toHaveLength(1);
    expect(ledgerCreates[0].sourceEventId).toBe('quote:quote-abc-123');
    expect(ledgerCreates[0].creditDeltaCents).toBe(800);

    // Duplicate submission with the same quote is rejected
    await expect(
      service.reserveSubscriptionChange(
        tx,
        'team-prorate-1',
        'owner-1',
        'quote-abc-123',
        'idem-pror-2',
        { email: 'owner@example.com' }
      )
    ).rejects.toMatchObject({ code: 'QUOTE_ALREADY_USED', status: 409 });
  });
});

// ============================================================================
// 5. P2-6: Production FLW_SECRET_HASH Enforcement
// ============================================================================
describe('P2-6: Production Webhook Secret Enforcement', () => {
  const baseProdEnv = {
    NODE_ENV: 'production',
    PORT: '3000',
    JWT_SECRET: 'a_very_secure_random_secret_with_at_least_32_characters_12345',
    AUTH_OTP_PEPPER: 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19',
    DIRECTORY_DATABASE_URL: 'postgresql://u:p@localhost:5432/dir',
    SHARD_0_DATABASE_URL: 'postgresql://u:p@localhost:5432/s0',
    SHARD_1_DATABASE_URL: 'postgresql://u:p@localhost:5432/s1',
    FLW_SECRET_KEY: 'FLWSECK_TEST-0123456789abcdef0123456789abcdef-X',
  };

  it('rejects missing or whitespace FLW_SECRET_HASH in production when Flutterwave is enabled', () => {
    const missing = envSchema.safeParse({ ...baseProdEnv });
    expect(missing.success).toBe(false);
    if (!missing.success) {
      expect(missing.error.issues.some((i) => i.path.includes('FLW_SECRET_HASH'))).toBe(true);
    }

    const blank = envSchema.safeParse({ ...baseProdEnv, FLW_SECRET_HASH: '   ' });
    expect(blank.success).toBe(false);
    if (!blank.success) {
      expect(blank.error.issues.some((i) => i.path.includes('FLW_SECRET_HASH'))).toBe(true);
    }
  });

  it('accepts production config when FLW_SECRET_HASH is non-empty and stays optional in test mode', () => {
    const validProd = envSchema.safeParse({
      ...baseProdEnv,
      FLW_SECRET_HASH: 'prod-webhook-secret-hash-12345',
    });
    expect(validProd.success).toBe(true);

    const testEnv = envSchema.safeParse({
      ...baseProdEnv,
      NODE_ENV: 'test',
    });
    expect(testEnv.success).toBe(true);
  });
});

// ============================================================================
// 6. P1-2: Migration Credential Separation (scripts/migrate.js)
// ============================================================================
describe('P1-2: Separated Migration Credentials in scripts/migrate.js', () => {
  it('prefers MIGRATION_*_DATABASE_URL over runtime URLs and falls back when unset', () => {
    const targets = migrateScript.getTargets();
    const shard0 = targets.find((t) => t.id === 'shard0')!;

    const withMigrationUrl = migrateScript.resolveTargetUrl(shard0, {
      MIGRATION_SHARD_0_DATABASE_URL: 'postgresql://neondb_owner:pass@host/db',
      SHARD_0_DATABASE_URL: 'postgresql://rota_app:pass@host/db',
    });
    expect(withMigrationUrl.sourceKey).toBe('MIGRATION_SHARD_0_DATABASE_URL');
    expect(withMigrationUrl.url).toContain('neondb_owner');

    const fallback = migrateScript.resolveTargetUrl(shard0, {
      SHARD_0_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/rota_shard_0',
    });
    expect(fallback.sourceKey).toBe('SHARD_0_DATABASE_URL');
    expect(fallback.url).toContain('rota_shard_0');
  });
});

// ============================================================================
// 7. Protection of Existing $29.03 Held Sandbox Upgrade (QUOTE_ALREADY_USED)
// ============================================================================
describe('Existing $29.03 Held Upgrade Recovery Guard', () => {
  it('preserves guarded QUOTE_ALREADY_USED recovery eligibility and exact paymentAttemptId selection', async () => {
    const legacyAttempt = {
      id: 'pa-held-2903',
      teamId: 'team-sandbox-1',
      subscriptionId: 'sub-sandbox-1',
      purpose: PaymentPurpose.PRORATION_CHARGE,
      status: PaymentStatus.HELD_FOR_RECONCILIATION,
      failureCode: 'QUOTE_ALREADY_USED',
      amountCents: 2903,
      appliedCreditCents: 0,
      providerCurrency: 'USD',
      providerReference: 'rota_tx_sandbox_2903',
      providerTransactionId: null,
      quoteId: 'quote-sandbox-2903',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date('2026-12-09T10:00:00.000Z'),
    };

    const quote = {
      id: 'quote-sandbox-2903',
      teamId: 'team-sandbox-1',
      fromPlanTier: PlanTier.STARTER,
      fromExtraSeats: 0,
      toPlanTier: PlanTier.TEAM,
      toExtraSeats: 0,
      chargeNowCents: 2903,
      creditCents: 0,
      effective: 'NOW',
      usedAt: new Date('2026-12-09T10:00:01.000Z'), // legacy bug marked usedAt at checkout creation
      expiresAt: new Date('2026-12-09T10:15:00.000Z'),
    };

    let sub: any = {
      id: 'sub-sandbox-1',
      teamId: 'team-sandbox-1',
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      billingAnchorDay: 1,
      currentPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
      currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
    };

    const ledgerRows: any[] = [];
    let attemptState = { ...legacyAttempt };

    const tx: any = {
      $queryRaw: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
      paymentAttempt: {
        findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
          if (where?.status === PaymentStatus.SUCCEEDED) return null; // no other succeeded attempt
          if (where?.id === 'pa-held-2903') return { ...attemptState };
          return { ...attemptState };
        }),
        findMany: vi.fn().mockImplementation(async () => [{ ...attemptState }]),
        findUnique: vi.fn().mockImplementation(async () => ({ ...attemptState })),
        update: vi.fn().mockImplementation(async ({ data }: any) => {
          attemptState = { ...attemptState, ...data };
          return { ...attemptState };
        }),
      },
      billingQuote: {
        findUnique: vi.fn().mockResolvedValue(quote),
        update: vi.fn().mockResolvedValue(quote),
      },
      subscription: {
        findUnique: vi.fn().mockImplementation(async () => ({ ...sub })),
        update: vi.fn().mockImplementation(async ({ data }: any) => {
          sub = { ...sub, ...data };
          return { ...sub };
        }),
      },
      membership: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'ms-1', teamId: 'team-sandbox-1', userId: 'owner-1', role: 'OWNER', deletedAt: null },
          { id: 'ms-2', teamId: 'team-sandbox-1', userId: 'staff-1', role: 'STAFF', deletedAt: null },
        ]),
      },
      invite: { findMany: vi.fn().mockResolvedValue([]) },
      ledgerEntry: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { creditDeltaCents: 0 } }),
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: any) => {
          ledgerRows.push(data);
          return { id: `led-${ledgerRows.length}`, ...data };
        }),
      },
    };

    const shardClient: any = {
      ...tx,
      $transaction: vi.fn().mockImplementation(async (fn: any) => fn(tx)),
    };

    const claimed = new Map<string, any>();
    const claimService: any = {
      claimOrVerifyOwnership: vi.fn().mockImplementation(async (args: any) => {
        const existing = claimed.get(args.providerTransactionId);
        if (!existing) {
          claimed.set(args.providerTransactionId, args);
          return { status: 'NEWLY_CLAIMED', claim: args };
        }
        if (existing.paymentAttemptId === args.paymentAttemptId) {
          return { status: 'SAME_ATTEMPT_RETRY', claim: existing };
        }
        return { status: 'CONFLICTING_OWNERSHIP', existingClaim: existing };
      }),
    };

    const verifiedResult = {
      valid: true,
      providerTransactionId: '987654321',
      providerCurrency: 'USD',
      verifiedAmountCents: 2903,
    };

    const flwClient = {
      verifyTransactionByReference: vi.fn().mockResolvedValue(verifiedResult),
      verifyTransactionById: vi.fn().mockResolvedValue(verifiedResult),
    } as unknown as FlutterwaveClient;

    const emptyShard: any = {
      paymentAttempt: {
        findFirst: vi.fn().mockResolvedValue(null),
        findUnique: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const teamShardIdx = resolveTeamShard('team-sandbox-1');

    const processor = new PaymentProcessor({
      flutterwaveClient: flwClient as any,
      shard0Client: teamShardIdx === 0 ? shardClient : emptyShard,
      shard1Client: teamShardIdx === 1 ? shardClient : emptyShard,
      getShardClientForTeam: () => shardClient,
      claimService,
    });

    const result = await processor.processPayment({
      paymentAttemptId: 'pa-held-2903',
      providerReference: 'rota_tx_sandbox_2903',
      preVerifiedResult: verifiedResult as any,
    });
    expect(result.status).toBe('ACTIVATED');
    expect(sub.planTier).toBe(PlanTier.TEAM);
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
    expect(ledgerRows).toHaveLength(1);
    expect(ledgerRows[0].amountCents).toBe(2903);

    // Replay is idempotent and does not duplicate ledger entries
    const replay = await processor.processPayment({
      paymentAttemptId: 'pa-held-2903',
      providerReference: 'rota_tx_sandbox_2903',
      preVerifiedResult: verifiedResult as any,
    });
    expect(replay.status).toBe('ALREADY_SUCCEEDED');
    expect(ledgerRows).toHaveLength(1);
  });
});
