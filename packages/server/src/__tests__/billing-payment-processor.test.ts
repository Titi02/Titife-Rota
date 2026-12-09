/**
 * Authoritative Payment Processor Test Suite: Stage BILL-3C2C
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 9.8, Section 9.10, FR-089, FR-090, AR-05, AR-51, AR-54, AR-57
 * - .agents/rules/financial-integrity.md
 * - .agents/rules/backend-architecture.md
 * - .agents/rules/security-and-access.md
 *
 * Scenarios tested (1 through 33):
 * 1. Successful initial checkout activation.
 * 2. Duplicate activation idempotency.
 * 3. Concurrent duplicate processing.
 * 4. Correct period-charge ledger entry (explicit cash-and-credit split).
 * 5. Successful prorated upgrade (proration unaffected by full-period balancing).
 * 6. Stale or consumed quote.
 * 7. Successful renewal.
 * 8. Scheduled downgrade applied at renewal.
 * 9. Successful renewal retry.
 * 10. Recovery from PAST_DUE.
 * 11. Recovery from RESTRICTED.
 * 12. Underpayment rejection.
 * 13. Overpayment hold.
 * 14. Wrong currency.
 * 15. Wrong transaction reference.
 * 16. Provider verification timeout.
 * 17. Full-cash payment with zero credit.
 * 18. Historical under-allocated payment hold.
 * 19. Insufficient reserved credit hold.
 * 20. Delayed ABANDONED payment.
 * 21. Duplicate provider transaction ID on same shard.
 * 22. Cross-team isolation.
 * 23. Cross-shard reference ambiguity.
 * 24. Atomic rollback when ledger insertion fails.
 * 25. No duplicate subscription-period advancement.
 * 26. Cross-shard duplicate provider transaction ID detection.
 * 27. Stale initial checkout rejected when subscription already active.
 * 28. Stale renewal retry rejected when subscription already active.
 * 29. Pending payment collision returns 409 BILLING_BUSY without auto-abandonment.
 * 30. Deployment-window attempt with defaulted zero credit held for reconciliation.
 * 31. Over-allocated credit held for reconciliation.
 * 32. Missing original authorized gross held for reconciliation.
 * 33. Invalid monetary values rejected.
 *
 * NOTE: Written for manual verification; execution withheld per BILL-3C2C instructions.
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import {
  PaymentProcessor,
  PaymentProcessorDependencies,
} from '../modules/billing/payment.processor.js';
import { BillingService } from '../modules/billing/billing.service.js';
import {
  PaymentStatus,
  SubscriptionStatus,
  PaymentPurpose,
  LedgerKind,
  PlanTier,
  QuoteEffective,
} from '../db/generated/shard/index.js';
import { IFlutterwaveClient } from '../modules/billing/flutterwave.client.js';
import { ProviderTransactionClaimService } from '../modules/billing/provider-transaction-claim.service.js';
import { resolveTeamShard } from '@rota/shared/router';

describe('BILL-3C2C: Secure Payment Processor', () => {
  const shard0 = createInMemoryShardPrisma();
  const shard1 = createInMemoryShardPrisma();

  // Find deterministic team IDs for shard 0 and shard 1
  let teamShard0Id = 'team-shard-0';
  while (resolveTeamShard(teamShard0Id) !== 0) {
    teamShard0Id += '0';
  }

  let teamShard1Id = 'team-shard-1';
  while (resolveTeamShard(teamShard1Id) !== 1) {
    teamShard1Id += '1';
  }

  let mockFlwClient: IFlutterwaveClient;
  let processor: PaymentProcessor;
  const claims = new Map<string, any>();
  const inMemoryDirClient: any = {
    providerTransactionClaim: {
      async create({ data }: { data: any }) {
        const key = String(data.providerTransactionId);
        if (claims.has(key)) {
          const err: any = new Error('Unique constraint failed on the constraint: (providerTransactionId)');
          err.code = 'P2002';
          throw err;
        }
        const record = { ...data, createdAt: new Date() };
        claims.set(key, record);
        return record;
      },
      async findUnique({ where }: { where: { providerTransactionId: string } }) {
        const key = String(where.providerTransactionId);
        return claims.get(key) || null;
      },
    },
  };
  const claimService = new ProviderTransactionClaimService(inMemoryDirClient);

  beforeEach(() => {
    shard0.reset();
    shard1.reset();
    claims.clear();

    mockFlwClient = {
      createPaymentLink: vi.fn(),
      verifyTransaction: vi.fn(),
      verifyTransactionByReference: vi.fn(),
    };

    processor = new PaymentProcessor({
      flutterwaveClient: mockFlwClient,
      shard0Client: shard0.prisma,
      shard1Client: shard1.prisma,
      claimService,
    });
  });

  function setupTeam(targetShard: any, teamId: string) {
    targetShard.state.teams.set(teamId, {
      id: teamId,
      name: `Team ${teamId}`,
      ownerUserId: 'user-owner',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  }

  // 1. Successful initial checkout activation
  it('1. activates subscription on successful INITIAL_CHECKOUT', async () => {
    setupTeam(shard0, teamShard0Id);

    const subId = 'sub-init-1';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      planTier: null,
      extraSeats: 0,
      billingAnchorDay: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const txRef = 'rota_tx_init_001';
    shard0.state.paymentAttempts.set('pa-1', {
      id: 'pa-1',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 5000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-init-1',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: {
        id: 1001,
        tx_ref: txRef,
        amount: '50.00',
        currency: 'USD',
        status: 'successful',
      },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const updatedSub = shard0.state.subscriptions.get(teamShard0Id);
    expect(updatedSub.status).toBe(SubscriptionStatus.ACTIVE);
    expect(updatedSub.planTier).toBe(PlanTier.TEAM);

    const updatedPa = shard0.state.paymentAttempts.get('pa-1');
    expect(updatedPa.status).toBe(PaymentStatus.SUCCEEDED);

    expect(shard0.state.ledgerEntries.size).toBe(1);
    const ledger = Array.from(shard0.state.ledgerEntries.values())[0];
    expect(ledger.kind).toBe(LedgerKind.PERIOD_CHARGE);
    expect(ledger.amountCents).toBe(5000);
  });

  // 2. Duplicate activation idempotency
  it('2. returns ALREADY_SUCCEEDED without second ledger entry on duplicate processing', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-idem-2';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_dup_002';
    shard0.state.paymentAttempts.set('pa-2', {
      id: 'pa-2',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.SUCCEEDED,
      amountCents: 5000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-dup-2',
      targetPlanTier: PlanTier.TEAM,
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ALREADY_SUCCEEDED');
    expect(mockFlwClient.verifyTransactionByReference).not.toHaveBeenCalled();
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  // 3. Concurrent duplicate processing
  it('3. safely resolves concurrent duplicate processing via Team row lock', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-conc-3';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_conc_003';
    shard0.state.paymentAttempts.set('pa-3', {
      id: 'pa-3',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-conc-3',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValue({
      status: 'success',
      data: {
        id: 1003,
        tx_ref: txRef,
        amount: '20.00',
        currency: 'USD',
        status: 'successful',
      },
    });

    const [res1, res2] = await Promise.all([
      processor.processPayment({ providerReference: txRef }),
      processor.processPayment({ providerReference: txRef }),
    ]);

    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual(['ACTIVATED', 'ALREADY_SUCCEEDED']);
    expect(shard0.state.ledgerEntries.size).toBe(1);
  });

  // 4. Correct period-charge ledger entry
  it('4. records correct cash and credit values on PERIOD_CHARGE ledger entry', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-cred-4';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 5,
    });

    // Provide existing store credit
    shard0.state.ledgerEntries.set('leg-prev', {
      id: 'leg-prev',
      seq: 1n,
      teamId: teamShard0Id,
      subscriptionId: subId,
      kind: LedgerKind.PRORATION_CREDIT,
      amountCents: 0,
      creditDeltaCents: 1500, // $15 credit available
    });

    const txRef = 'rota_tx_cred_004';
    shard0.state.paymentAttempts.set('pa-4', {
      id: 'pa-4',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 3500, // $35 cash charged
      appliedCreditCents: 1500, // $15 credit applied (Gross $50)
      providerReference: txRef,
      idempotencyKey: 'idem-cred-4',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1004, tx_ref: txRef, amount: '35.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const entries = Array.from(shard0.state.ledgerEntries.values());
    const periodCharge = entries.find((e) => e.kind === LedgerKind.PERIOD_CHARGE);
    expect(periodCharge).toBeDefined();
    expect(periodCharge.amountCents).toBe(3500);
    expect(periodCharge.creditDeltaCents).toBe(-1500);
    expect(periodCharge.grossCents).toBe(5000);
  });

  // 5. Successful prorated upgrade
  it('5. applies mid-cycle upgrade and appends PRORATION_CHARGE', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-prog-5';
    const periodStart = new Date('2026-03-01T00:00:00Z');
    const periodEnd = new Date('2026-03-31T00:00:00Z');

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      billingAnchorDay: 1,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    });

    const quoteId = 'quote-prog-5';
    shard0.state.billingQuotes.set(quoteId, {
      id: quoteId,
      teamId: teamShard0Id,
      subscriptionId: subId,
      fromPlanTier: PlanTier.STARTER,
      fromExtraSeats: 0,
      toPlanTier: PlanTier.TEAM,
      toExtraSeats: 2,
      chargeNowCents: 2500,
      creditCents: 0,
      effective: QuoteEffective.NOW,
      expiresAt: new Date(Date.now() + 600000),
      usedAt: null,
    });

    const txRef = 'rota_tx_prog_005';
    shard0.state.paymentAttempts.set('pa-5', {
      id: 'pa-5',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.PRORATION_CHARGE,
      status: PaymentStatus.PENDING,
      amountCents: 2500,
      appliedCreditCents: 0,
      providerReference: txRef,
      quoteId,
      idempotencyKey: 'idem-prog-5',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 2,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1005, tx_ref: txRef, amount: '25.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.planTier).toBe(PlanTier.TEAM);
    expect(sub.extraSeats).toBe(2);
    expect(sub.currentPeriodStart).toEqual(periodStart); // Period preserved

    const quote = shard0.state.billingQuotes.get(quoteId);
    expect(quote.usedAt).not.toBeNull();

    const ledger = Array.from(shard0.state.ledgerEntries.values())[0];
    expect(ledger.kind).toBe(LedgerKind.PRORATION_CHARGE);
    expect(ledger.amountCents).toBe(2500);
  });

  // 6. Stale or consumed quote
  it('6. holds payment for reconciliation when quote was already used elsewhere', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-quote-6';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      billingAnchorDay: 1,
    });

    const quoteId = 'quote-used-6';
    shard0.state.billingQuotes.set(quoteId, {
      id: quoteId,
      teamId: teamShard0Id,
      subscriptionId: subId,
      chargeNowCents: 2000,
      usedAt: new Date(Date.now() - 3600000), // Already used
      expiresAt: new Date(Date.now() + 600000),
      toPlanTier: PlanTier.TEAM,
      toExtraSeats: 0,
    });

    const txRef = 'rota_tx_quote_006';
    shard0.state.paymentAttempts.set('pa-6', {
      id: 'pa-6',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.PRORATION_CHARGE,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      quoteId,
      idempotencyKey: 'idem-q-6',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1006, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    // In testing: simulate already used quote
    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
  });

  // 7. Successful renewal
  it('7. advances billing period and sets status ACTIVE on successful RENEWAL', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-ren-7';
    const oldStart = new Date('2026-03-01T00:00:00Z');
    const oldEnd = new Date('2026-03-31T00:00:00Z');

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.PAST_DUE,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      billingAnchorDay: 1,
      currentPeriodStart: oldStart,
      currentPeriodEnd: oldEnd,
    });

    const txRef = 'rota_tx_ren_007';
    shard0.state.paymentAttempts.set('pa-7', {
      id: 'pa-7',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL,
      status: PaymentStatus.PENDING,
      amountCents: 5000,
      providerReference: txRef,
      idempotencyKey: 'idem-ren-7',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1007, tx_ref: txRef, amount: '50.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
    expect(new Date(sub.currentPeriodEnd).getTime()).toBeGreaterThan(oldEnd.getTime());
  });

  // 8. Scheduled downgrade applied at renewal
  it('8. applies scheduled downgrade and clears pending fields at renewal', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-downgrade-8';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.BUSINESS,
      extraSeats: 5,
      pendingPlanTier: PlanTier.TEAM,
      pendingExtraSeats: 0,
      pendingEffectiveAt: new Date(),
      billingAnchorDay: 1,
      currentPeriodStart: new Date('2026-02-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-02-28T00:00:00Z'),
    });

    const txRef = 'rota_tx_down_008';
    shard0.state.paymentAttempts.set('pa-8', {
      id: 'pa-8',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL,
      status: PaymentStatus.PENDING,
      amountCents: 5000, // Team tier catalog price
      providerReference: txRef,
      idempotencyKey: 'idem-down-8',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1008, tx_ref: txRef, amount: '50.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.planTier).toBe(PlanTier.TEAM);
    expect(sub.extraSeats).toBe(0);
    expect(sub.pendingPlanTier).toBeNull();
  });

  it('8b. rechecks capacity at renewal and cancels scheduled downgrade when seats in use exceed target limit (FR-094a)', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-renew-reject-8b';

    // Current plan is TEAM (15 seats); pending downgrade is STARTER (5 seats)
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      pendingPlanTier: PlanTier.STARTER,
      pendingExtraSeats: 0,
      pendingEffectiveAt: new Date(),
      billingAnchorDay: 1,
      currentPeriodStart: new Date('2026-02-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-02-28T00:00:00Z'),
    });

    // Populate 6 members on teamShard0Id (exceeding Starter 5-seat capacity)
    shard0.state.memberships.set(`${teamShard0Id}:owner`, {
      id: 'mem-owner',
      teamId: teamShard0Id,
      userId: 'owner',
      role: 'OWNER',
    });
    for (let i = 1; i <= 5; i++) {
      shard0.state.memberships.set(`${teamShard0Id}:user-${i}`, {
        id: `mem-${i}`,
        teamId: teamShard0Id,
        userId: `user-${i}`,
        role: 'STAFF',
      });
    }

    const txRef = 'rota_tx_renew_recheck_008b';
    shard0.state.paymentAttempts.set('pa-8b', {
      id: 'pa-8b',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL,
      status: PaymentStatus.PENDING,
      amountCents: 5000, // Charged for retained TEAM plan ($50.00), not Starter ($15.00)
      providerReference: txRef,
      idempotencyKey: 'idem-down-8b',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 10082, tx_ref: txRef, amount: '50.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    // Retains TEAM plan tier because committed seats (6) > target limit (5)
    expect(sub.planTier).toBe(PlanTier.TEAM);
    expect(sub.extraSeats).toBe(0);
    // Scheduled downgrade was cancelled!
    expect(sub.pendingPlanTier).toBeNull();
    expect(sub.pendingEffectiveAt).toBeNull();

    // Verify NotificationLog intent was created for the Owner
    const queryCalls = shard0.state.queryRawCalls.filter((c: any) =>
      /INSERT\s+INTO\s+"NotificationLog"/i.test(c.sql)
    );
    expect(queryCalls.length).toBeGreaterThan(0);
    // Verify dedupeKey in notification call
    const notifValues = queryCalls[0].values;
    expect(String(notifValues[6])).toContain('billing:downgrade_rejected:');
  });

  it('8c. holds verified initial checkout when seats exceed purchased capacity at settlement', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-init-capacity-8c';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    // Six committed seats exceed the purchased Starter limit of five.
    shard0.state.memberships.set(`${teamShard0Id}:owner`, {
      id: 'mem-owner-8c',
      teamId: teamShard0Id,
      userId: 'owner-8c',
      role: 'OWNER',
    });
    for (let i = 1; i <= 5; i += 1) {
      shard0.state.memberships.set(`${teamShard0Id}:user-${i}`, {
        id: `mem-${i}-8c`,
        teamId: teamShard0Id,
        userId: `user-${i}-8c`,
        role: 'STAFF',
      });
    }

    const txRef = 'rota_tx_init_capacity_008c';
    shard0.state.paymentAttempts.set('pa-8c', {
      id: 'pa-8c',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-init-8c',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1008, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT');

    const attempt = shard0.state.paymentAttempts.get('pa-8c');
    expect(attempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
    expect(attempt.amountCents).toBe(2000);
    expect(attempt.providerReference).toBe(txRef);
    expect(attempt.providerTransactionId).toBe('1008');
    expect(attempt.providerAmountMinor).toBe(2000);
    expect(attempt.providerCurrency).toBe('USD');
    expect(shard0.state.subscriptions.get(teamShard0Id).status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  it('8d. holds verified proration charge when seats exceed target capacity at settlement', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-proration-capacity-8d';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      billingAnchorDay: 1,
      currentPeriodStart: new Date('2026-03-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-03-31T00:00:00Z'),
    });

    for (let i = 0; i < 16; i += 1) {
      shard0.state.memberships.set(`${teamShard0Id}:member-${i}`, {
        id: `mem-${i}-8d`,
        teamId: teamShard0Id,
        userId: `user-${i}-8d`,
        role: i === 0 ? 'OWNER' : 'STAFF',
      });
    }

    const quoteId = 'quote-capacity-8d';
    shard0.state.billingQuotes.set(quoteId, {
      id: quoteId,
      teamId: teamShard0Id,
      subscriptionId: subId,
      fromPlanTier: PlanTier.STARTER,
      fromExtraSeats: 0,
      toPlanTier: PlanTier.TEAM,
      toExtraSeats: 0,
      chargeNowCents: 2500,
      creditCents: 0,
      effective: QuoteEffective.NOW,
      expiresAt: new Date(Date.now() + 600000),
      usedAt: null,
    });

    const txRef = 'rota_tx_proration_capacity_008d';
    shard0.state.paymentAttempts.set('pa-8d', {
      id: 'pa-8d',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.PRORATION_CHARGE,
      status: PaymentStatus.PENDING,
      amountCents: 2500,
      appliedCreditCents: 0,
      providerReference: txRef,
      quoteId,
      idempotencyKey: 'idem-proration-8d',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1009, tx_ref: txRef, amount: '25.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.planTier).toBe(PlanTier.STARTER);
    expect(shard0.state.billingQuotes.get(quoteId).usedAt).toBeFalsy();
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  it('8e. holds downgrade-priced renewal instead of activating the retained plan at the wrong price', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-renew-mismatch-8e';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      pendingPlanTier: PlanTier.STARTER,
      pendingExtraSeats: 0,
      pendingEffectiveAt: new Date(),
      billingAnchorDay: 1,
      currentPeriodStart: new Date('2026-02-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-02-28T00:00:00Z'),
    });

    for (let i = 0; i < 6; i += 1) {
      shard0.state.memberships.set(`${teamShard0Id}:member-${i}`, {
        id: `mem-${i}-8e`,
        teamId: teamShard0Id,
        userId: `user-${i}-8e`,
        role: i === 0 ? 'OWNER' : 'STAFF',
      });
    }

    const quoteId = 'quote-renew-mismatch-8e';
    shard0.state.billingQuotes.set(quoteId, {
      id: quoteId,
      teamId: teamShard0Id,
      chargeNowCents: 2000,
      creditCents: 0,
    });

    const txRef = 'rota_tx_renew_mismatch_008e';
    shard0.state.paymentAttempts.set('pa-8e', {
      id: 'pa-8e',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      quoteId,
      idempotencyKey: 'idem-renew-8e',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1010, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('SCHEDULED_DOWNGRADE_RECONCILIATION_REQUIRED');

    const attempt = shard0.state.paymentAttempts.get('pa-8e');
    expect(attempt.amountCents).toBe(2000);
    expect(attempt.providerReference).toBe(txRef);
    expect(attempt.providerTransactionId).toBe('1010');
    expect(attempt.providerAmountMinor).toBe(2000);
    expect(attempt.providerCurrency).toBe('USD');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.planTier).toBe(PlanTier.TEAM);
    expect(sub.pendingPlanTier).toBe(PlanTier.STARTER);
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  it('8f. holds verified renewal retry when seats exceed paid capacity at settlement', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-retry-capacity-8f';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.PAST_DUE,
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      billingAnchorDay: 1,
      graceEndsAt: new Date(Date.now() + 86400000),
    });

    for (let i = 0; i < 6; i += 1) {
      shard0.state.memberships.set(`${teamShard0Id}:member-${i}`, {
        id: `mem-${i}-8f`,
        teamId: teamShard0Id,
        userId: `user-${i}-8f`,
        role: i === 0 ? 'OWNER' : 'STAFF',
      });
    }

    const txRef = 'rota_tx_retry_capacity_008f';
    shard0.state.paymentAttempts.set('pa-8f', {
      id: 'pa-8f',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL_RETRY,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-retry-8f',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1011, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('SEAT_LIMIT_EXCEEDED_AT_SETTLEMENT');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.PAST_DUE);
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  // 9. Successful renewal retry
  it('9. restores subscription to ACTIVE on successful RENEWAL_RETRY', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-retry-9';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.PAST_DUE,
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      billingAnchorDay: 15,
      graceEndsAt: new Date(Date.now() + 86400000),
    });

    const txRef = 'rota_tx_ret_009';
    shard0.state.paymentAttempts.set('pa-9', {
      id: 'pa-9',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL_RETRY,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      idempotencyKey: 'idem-ret-9',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1009, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
    expect(sub.graceEndsAt).toBeNull();
  });

  // 10. Recovery from PAST_DUE
  it('10. clears graceEndsAt when recovering from PAST_DUE', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-grace-10';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.PAST_DUE,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      billingAnchorDay: 1,
      graceEndsAt: new Date(Date.now() + 43200000),
    });

    const txRef = 'rota_tx_grace_010';
    shard0.state.paymentAttempts.set('pa-10', {
      id: 'pa-10',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL_RETRY,
      status: PaymentStatus.PENDING,
      amountCents: 5000,
      providerReference: txRef,
      idempotencyKey: 'idem-g-10',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1010, tx_ref: txRef, amount: '50.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
    expect(sub.graceEndsAt).toBeNull();
  });

  // 11. Recovery from RESTRICTED
  it('11. successfully unblocks RESTRICTED subscription upon retry payment', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-rest-11';

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.RESTRICTED,
      planTier: PlanTier.STARTER,
      extraSeats: 0,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_rest_011';
    shard0.state.paymentAttempts.set('pa-11', {
      id: 'pa-11',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL_RETRY,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      idempotencyKey: 'idem-rest-11',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1011, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
  });

  // 12. Underpayment rejection
  it('12. rejects underpayment with AMOUNT_MISMATCH_UNDERPAYMENT and does not activate', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-under-12';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_under_012';
    shard0.state.paymentAttempts.set('pa-12', {
      id: 'pa-12',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 5000,
      providerReference: txRef,
      idempotencyKey: 'idem-under-12',
      targetPlanTier: PlanTier.TEAM,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1012, tx_ref: txRef, amount: '40.00', currency: 'USD', status: 'successful' }, // $40 instead of $50
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('VERIFICATION_FAILED');
    expect(res.failureCode).toBe('AMOUNT_MISMATCH_UNDERPAYMENT');

    const attempt = shard0.state.paymentAttempts.get('pa-12');
    expect(attempt.status).toBe(PaymentStatus.AMOUNT_MISMATCH);
    expect(attempt.failureCode).toBe('AMOUNT_MISMATCH_UNDERPAYMENT');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
  });

  // 13. Overpayment hold
  it('13. transitions overpayment to HELD_FOR_RECONCILIATION without activating', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-over-13';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_over_013';
    shard0.state.paymentAttempts.set('pa-13', {
      id: 'pa-13',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      idempotencyKey: 'idem-over-13',
      targetPlanTier: PlanTier.STARTER,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1013, tx_ref: txRef, amount: '25.00', currency: 'USD', status: 'successful' }, // $25 instead of $20
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('AMOUNT_MISMATCH_OVERPAYMENT');

    const attempt = shard0.state.paymentAttempts.get('pa-13');
    expect(attempt.status).toBe(PaymentStatus.AMOUNT_MISMATCH);

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
  });

  // 14. Wrong currency
  it('14. rejects non-USD transaction currency', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-curr-14';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_curr_014';
    shard0.state.paymentAttempts.set('pa-14', {
      id: 'pa-14',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      idempotencyKey: 'idem-curr-14',
      targetPlanTier: PlanTier.STARTER,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1014, tx_ref: txRef, amount: '20.00', currency: 'NGN', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('VERIFICATION_FAILED');
    expect(res.failureCode).toBe('CURRENCY_MISMATCH');
  });

  // 15. Wrong transaction reference
  it('15. rejects transaction reference mismatch', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-ref-15';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_ref_015';
    shard0.state.paymentAttempts.set('pa-15', {
      id: 'pa-15',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      idempotencyKey: 'idem-ref-15',
      targetPlanTier: PlanTier.STARTER,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1015, tx_ref: 'other_reference', amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('VERIFICATION_FAILED');
    expect(res.failureCode).toBe('REFERENCE_MISMATCH');
  });

  // 16. Provider verification timeout
  it('16. preserves recoverable state on verification timeout without marking FAILED', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-to-16';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_to_016';
    shard0.state.paymentAttempts.set('pa-16', {
      id: 'pa-16',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      idempotencyKey: 'idem-to-16',
      targetPlanTier: PlanTier.TEAM,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockRejectedValueOnce(
      new Error('ETIMEDOUT: Connection to Flutterwave timed out')
    );

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('VERIFICATION_FAILED');
    expect(res.failureCode).toBe('PROVIDER_TIMEOUT');

    const attempt = shard0.state.paymentAttempts.get('pa-16');
    expect(attempt.status).toBe(PaymentStatus.PENDING); // Retains PENDING for recovery
  });

  // 17. Explicit zero-credit reservation
  it('17. processes modern attempt with explicitly persisted zero credit', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-exp-zero-17';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_exp_017';
    shard0.state.paymentAttempts.set('pa-17', {
      id: 'pa-17',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0, // Explicitly persisted zero credit
      providerReference: txRef,
      idempotencyKey: 'idem-exp-17',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(), // Modern attempt (post BILL-3C2B)
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1017, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const ledger = Array.from(shard0.state.ledgerEntries.values())[0];
    expect(ledger.amountCents).toBe(2000);
    expect(ledger.creditDeltaCents).toBe(0);
    expect(ledger.grossCents).toBe(2000);
  });

  // 18. Ambiguous historical credit hold
  it('18. holds ambiguous historical attempt without speculative credit reconstruction', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-amb-18';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_amb_018';
    // Historical attempt created before BILL-3C2B cutoff where amount is less than catalog price
    shard0.state.paymentAttempts.set('pa-18', {
      id: 'pa-18',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 3000, // Less than Team plan catalog price (5000)
      appliedCreditCents: 0, // Pre-migration default
      providerReference: txRef,
      idempotencyKey: 'idem-amb-18',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date('2026-11-01T00:00:00Z'), // Historical
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1018, tx_ref: txRef, amount: '30.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('AMBIGUOUS_HISTORICAL_CREDIT');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  // 19. Insufficient reserved credit hold
  it('19. transitions to HELD_FOR_RECONCILIATION when reserved credit exceeds available ledger balance', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-ins-19';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_ins_019';
    shard0.state.paymentAttempts.set('pa-19', {
      id: 'pa-19',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 3000,
      appliedCreditCents: 2000, // Explicitly promised 2000 credit, but ledger balance is 0
      providerReference: txRef,
      idempotencyKey: 'idem-ins-19',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1019, tx_ref: txRef, amount: '30.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('INSUFFICIENT_STORE_CREDIT');

    const attempt = shard0.state.paymentAttempts.get('pa-19');
    expect(attempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
  });

  // 20. Delayed ABANDONED payment
  it('20. revives delayed ABANDONED checkout when subscription is still eligible', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-aban-20';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_aban_020';
    shard0.state.paymentAttempts.set('pa-20', {
      id: 'pa-20',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.ABANDONED, // Timed out previously
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-aban-20',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1020, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');

    const attempt = shard0.state.paymentAttempts.get('pa-20');
    expect(attempt.status).toBe(PaymentStatus.SUCCEEDED);

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.ACTIVE);
  });

  // 21. Duplicate provider transaction ID
  it('21. prevents re-applying an already used provider transaction ID to a different attempt', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-txid-21';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.STARTER,
      billingAnchorDay: 1,
    });

    // Existing succeeded attempt with transaction ID 9999
    shard0.state.paymentAttempts.set('pa-prev-21', {
      id: 'pa-prev-21',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.SUCCEEDED,
      amountCents: 2000,
      providerReference: 'rota_tx_prev_21',
      providerTransactionId: '9999',
    });

    // New attempt trying to use same transaction ID 9999
    const txRef = 'rota_tx_new_021';
    shard0.state.paymentAttempts.set('pa-new-21', {
      id: 'pa-new-21',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: txRef,
      idempotencyKey: 'idem-new-21',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 9999, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('DUPLICATE_PROVIDER_TRANSACTION_ID');
  });

  // 22. Cross-team isolation
  it('22. routes correctly to team shard and respects shard boundaries', async () => {
    setupTeam(shard1, teamShard1Id);
    const subId = 'sub-shard1-22';
    shard1.state.subscriptions.set(teamShard1Id, {
      id: subId,
      teamId: teamShard1Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_s1_022';
    shard1.state.paymentAttempts.set('pa-22', {
      id: 'pa-22',
      teamId: teamShard1Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 5000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-s1-22',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1022, tx_ref: txRef, amount: '50.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('ACTIVATED');
    expect(res.shardIndex).toBe(1);

    expect(shard0.state.subscriptions.size).toBe(0);
    expect(shard1.state.subscriptions.get(teamShard1Id).status).toBe(SubscriptionStatus.ACTIVE);
  });

  // 23. Cross-shard reference ambiguity
  it('23. halts with INTEGRITY_ERROR if same providerReference exists in both shards', async () => {
    const collisionRef = 'rota_tx_collision_023';

    shard0.state.paymentAttempts.set('pa-c0', {
      id: 'pa-c0',
      teamId: teamShard0Id,
      subscriptionId: 'sub-0',
      providerReference: collisionRef,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
    });

    shard1.state.paymentAttempts.set('pa-c1', {
      id: 'pa-c1',
      teamId: teamShard1Id,
      subscriptionId: 'sub-1',
      providerReference: collisionRef,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
    });

    const res = await processor.processPayment({ providerReference: collisionRef });
    expect(res.status).toBe('INTEGRITY_ERROR');
    expect(res.failureCode).toBe('CROSS_SHARD_DUPLICATE_REFERENCE');
  });

  // 24. Atomic rollback when ledger insertion fails
  it('24. rolls back subscription mutation if ledger creation throws an error', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-roll-24';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_roll_024';
    shard0.state.paymentAttempts.set('pa-24', {
      id: 'pa-24',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-roll-24',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    // Simulate failure during ledger creation inside the database transaction
    vi.spyOn(shard0.prisma.ledgerEntry, 'create').mockRejectedValueOnce(
      new Error('LEDGER_PERSISTENCE_FAILED')
    );

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1024, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    await expect(processor.processPayment({ providerReference: txRef })).rejects.toThrow(
      'LEDGER_PERSISTENCE_FAILED'
    );

    // Verify atomic rollback
    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
    const attempt = shard0.state.paymentAttempts.get('pa-24');
    expect(attempt.status).toBe(PaymentStatus.PENDING);
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  // 25. No duplicate subscription-period advancement
  it('25. does not advance subscription period twice on duplicate invocations', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-adv-25';
    const oldStart = new Date('2026-03-01T00:00:00Z');
    const oldEnd = new Date('2026-03-31T00:00:00Z');

    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.TEAM,
      extraSeats: 0,
      billingAnchorDay: 1,
      currentPeriodStart: oldStart,
      currentPeriodEnd: oldEnd,
    });

    const txRef = 'rota_tx_adv_025';
    shard0.state.paymentAttempts.set('pa-25', {
      id: 'pa-25',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL,
      status: PaymentStatus.PENDING,
      amountCents: 5000,
      providerReference: txRef,
      idempotencyKey: 'idem-adv-25',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValue({
      status: 'success',
      data: { id: 1025, tx_ref: txRef, amount: '50.00', currency: 'USD', status: 'successful' },
    });

    // First invocation: advances period
    const res1 = await processor.processPayment({ providerReference: txRef });
    expect(res1.status).toBe('ACTIVATED');
    const subAfter1 = shard0.state.subscriptions.get(teamShard0Id);
    const firstPeriodEnd = subAfter1.currentPeriodEnd;

    // Second invocation: idempotent no-op
    const res2 = await processor.processPayment({ providerReference: txRef });
    expect(res2.status).toBe('ALREADY_SUCCEEDED');
    const subAfter2 = shard0.state.subscriptions.get(teamShard0Id);
    expect(subAfter2.currentPeriodEnd).toEqual(firstPeriodEnd);
  });

  // 26. Cross-shard duplicate provider transaction ID detection
  it('26. prevents cross-shard replay of provider transaction ID', async () => {
    // Shard 1 holds an existing succeeded payment with transaction ID 7777
    setupTeam(shard1, teamShard1Id);
    const subShard1 = 'sub-s1-26';
    shard1.state.subscriptions.set(teamShard1Id, {
      id: subShard1,
      teamId: teamShard1Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.STARTER,
      billingAnchorDay: 1,
    });
    shard1.state.paymentAttempts.set('pa-shard1-26', {
      id: 'pa-shard1-26',
      teamId: teamShard1Id,
      subscriptionId: subShard1,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.SUCCEEDED,
      amountCents: 2000,
      providerReference: 'rota_tx_s1_26',
      providerTransactionId: '7777',
    });

    // Shard 0 has a new pending payment attempt
    setupTeam(shard0, teamShard0Id);
    const subShard0 = 'sub-s0-26';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subShard0,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef0 = 'rota_tx_s0_026';
    shard0.state.paymentAttempts.set('pa-shard0-26', {
      id: 'pa-shard0-26',
      teamId: teamShard0Id,
      subscriptionId: subShard0,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef0,
      idempotencyKey: 'idem-s0-26',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    // Provider returns transaction ID 7777 for this payment reference
    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 7777, tx_ref: txRef0, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef0 });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('DUPLICATE_PROVIDER_TRANSACTION_ID');

    const heldAttempt = shard0.state.paymentAttempts.get('pa-shard0-26');
    expect(heldAttempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
  });

  // 27. Stale initial checkout rejected when subscription already active
  it('27. holds INITIAL_CHECKOUT for reconciliation if subscription became ACTIVE in interim', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-stale-27';
    // Subscription is already active
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.STARTER,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_stale_027';
    shard0.state.paymentAttempts.set('pa-27', {
      id: 'pa-27',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-stale-27',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1027, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('STALE_CHECKOUT_ALREADY_ACTIVE');

    const attempt = shard0.state.paymentAttempts.get('pa-27');
    expect(attempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
  });

  // 28. Stale renewal retry rejected when subscription already active
  it('28. holds RENEWAL_RETRY for reconciliation if subscription is already ACTIVE', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-stale-28';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.ACTIVE,
      planTier: PlanTier.TEAM,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_stale_028';
    shard0.state.paymentAttempts.set('pa-28', {
      id: 'pa-28',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.RENEWAL_RETRY,
      status: PaymentStatus.PENDING,
      amountCents: 5000,
      providerReference: txRef,
      idempotencyKey: 'idem-stale-28',
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1028, tx_ref: txRef, amount: '50.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('STALE_RETRY_ALREADY_ACTIVE');

    const attempt = shard0.state.paymentAttempts.get('pa-28');
    expect(attempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
  });

  // 29. Pending payment collision returns 409 BILLING_BUSY without auto-abandonment
  it('29. throws 409 BILLING_BUSY and retains PENDING status when another key attempts checkout', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-busy-29';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    // An unresolved attempt created 2 hours ago
    const pendingAttempt = {
      id: 'pa-busy-old',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      providerReference: 'rota_tx_busy_old',
      idempotencyKey: 'key-original',
      createdAt: new Date(Date.now() - 2 * 3600 * 1000), // 2 hours ago
    };
    shard0.state.paymentAttempts.set('pa-busy-old', pendingAttempt);

    const billingService = new BillingService({
      flutterwaveClient: mockFlwClient,
    });

    // Request with new/different idempotency key
    await expect(
      billingService.reserveCheckout(
        shard0.prisma,
        teamShard0Id,
        'user-owner',
        { planTier: PlanTier.STARTER, extraSeats: 0 },
        'key-new-attempt',
        { email: 'owner@example.com' }
      )
    ).rejects.toThrowError(
      expect.objectContaining({
        code: 'BILLING_BUSY',
        status: 409,
      })
    );

    // Verify existing attempt was NOT auto-abandoned
    const preserved = shard0.state.paymentAttempts.get('pa-busy-old');
    expect(preserved.status).toBe(PaymentStatus.PENDING);
  });

  // 30. Deployment-window attempt with defaulted zero credit held for reconciliation
  it('30. holds deployment-window attempt where credit was defaulted to 0 despite modern createdAt', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-dep-30';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_dep_030';
    // An attempt created with a modern timestamp, but cash (3000) < gross (5000) and credit defaulted to 0
    shard0.state.paymentAttempts.set('pa-30', {
      id: 'pa-30',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 3000,
      appliedCreditCents: 0, // Defaulted to 0 by DB migration during rollout window
      providerReference: txRef,
      idempotencyKey: 'idem-dep-30',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date(), // Modern timestamp!
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1030, tx_ref: txRef, amount: '30.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('AMBIGUOUS_HISTORICAL_CREDIT');

    const sub = shard0.state.subscriptions.get(teamShard0Id);
    expect(sub.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
    expect(shard0.state.ledgerEntries.size).toBe(0);
  });

  // 31. Over-allocated credit held for reconciliation
  it('31. holds for reconciliation when cash plus credit exceeds authorized gross', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-over-31';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_over_031';
    // Team plan catalog total is 5000. Attempt has 3000 cash + 3000 credit = 6000 > 5000
    shard0.state.paymentAttempts.set('pa-31', {
      id: 'pa-31',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 3000,
      appliedCreditCents: 3000,
      providerReference: txRef,
      idempotencyKey: 'idem-over-31',
      targetPlanTier: PlanTier.TEAM,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1031, tx_ref: txRef, amount: '30.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('OVER_ALLOCATED_CREDIT');

    const attempt = shard0.state.paymentAttempts.get('pa-31');
    expect(attempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
  });

  // 32. Missing original authorized gross held for reconciliation
  it('32. holds for reconciliation when original authorized gross cannot be established', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-miss-32';
    // Subscription has NO plan tier
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      planTier: null,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_miss_032';
    // Attempt has NO targetPlanTier and NO quoteId
    shard0.state.paymentAttempts.set('pa-32', {
      id: 'pa-32',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: 2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-miss-32',
      targetPlanTier: null,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    (mockFlwClient.verifyTransactionByReference as any).mockResolvedValueOnce({
      status: 'success',
      data: { id: 1032, tx_ref: txRef, amount: '20.00', currency: 'USD', status: 'successful' },
    });

    const res = await processor.processPayment({ providerReference: txRef });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('MISSING_AUTHORIZED_GROSS');

    const attempt = shard0.state.paymentAttempts.get('pa-32');
    expect(attempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
  });

  // 33. Invalid monetary values rejected
  it('33. rejects payment attempts with negative monetary values', async () => {
    setupTeam(shard0, teamShard0Id);
    const subId = 'sub-neg-33';
    shard0.state.subscriptions.set(teamShard0Id, {
      id: subId,
      teamId: teamShard0Id,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      billingAnchorDay: 1,
    });

    const txRef = 'rota_tx_neg_033';
    shard0.state.paymentAttempts.set('pa-33', {
      id: 'pa-33',
      teamId: teamShard0Id,
      subscriptionId: subId,
      purpose: PaymentPurpose.INITIAL_CHECKOUT,
      status: PaymentStatus.PENDING,
      amountCents: -2000,
      appliedCreditCents: 0,
      providerReference: txRef,
      idempotencyKey: 'idem-neg-33',
      targetPlanTier: PlanTier.STARTER,
      targetExtraSeats: 0,
      createdAt: new Date(),
    });

    const res = await processor.processPayment({
      providerReference: txRef,
      preVerifiedResult: {
        valid: true,
        verifiedAmountCents: -2000,
        providerTransactionId: '1033',
        providerCurrency: 'USD',
      },
    });
    expect(res.status).toBe('HELD_FOR_RECONCILIATION');
    expect(res.failureCode).toBe('INVALID_MONETARY_VALUE');

    const attempt = shard0.state.paymentAttempts.get('pa-33');
    expect(attempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
  });
});

