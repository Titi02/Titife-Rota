import crypto from 'node:crypto';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { resolveTeamShard } from '@rota/shared/router';
import { BillingService } from '../modules/billing/billing.service.js';
import { BillingError } from '../modules/billing/billing.errors.js';
import { PaymentProcessor } from '../modules/billing/payment.processor.js';
import { PaymentVerificationLimiter } from '../modules/billing/payment-verification.limiter.js';
import { ProviderTransactionClaimService } from '../modules/billing/provider-transaction-claim.service.js';
import { NotificationService } from '../modules/notifications/notification.service.js';
import { NotificationWorker } from '../modules/notifications/notification.worker.js';
import { ShiftService } from '../modules/shifts/shift.service.js';
import { SwapsService } from '../modules/swaps/swaps.service.js';
import { TeamsService } from '../modules/teams/teams.service.js';
import { TeamsError } from '../modules/teams/teams.errors.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

function createClaimDirMock() {
  const claims = new Map<string, any>();
  const dirClient: any = {
    providerTransactionClaim: {
      async create({ data }: { data: any }) {
        const key = String(data.providerTransactionId);
        if (claims.has(key)) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        const rec = { ...data, createdAt: new Date() };
        claims.set(key, rec);
        return rec;
      },
      async findUnique({ where }: { where: { providerTransactionId: string } }) {
        return claims.get(String(where.providerTransactionId)) ?? null;
      },
    },
    pushTicket: {
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  return { dirClient, claims };
}

describe('Cloud Beta Bug Fix Batch 2 — Server Regression Suite', () => {
  describe('Section 6.2 — Paid Upgrade ($29.03) Quote Lifecycle & Idempotent Reconciliation', () => {
    const shard0 = createInMemoryShardPrisma();
    const shard1 = createInMemoryShardPrisma();
    let teamId = 'team-upgrade-batch2';
    while (resolveTeamShard(teamId) !== 0) {
      teamId += '0';
    }
    const subId = 'sub-upgrade-batch2';
    let claimService: ProviderTransactionClaimService;

    beforeEach(() => {
      shard0.reset();
      shard1.reset();
      const { dirClient } = createClaimDirMock();
      claimService = new ProviderTransactionClaimService(dirClient);

      shard0.state.teams.set(teamId, {
        id: teamId,
        name: 'Cloud Beta Team',
        ownerUserId: 'owner-1',
        createdAt: new Date(),
      });
      shard0.state.memberships.set(`${teamId}:owner-1`, {
        id: 'mem-owner-1',
        teamId,
        userId: 'owner-1',
        role: 'OWNER',
        status: 'ACTIVE',
        displayName: 'Owner One',
        createdAt: new Date(),
      });
      shard0.state.subscriptions.set(teamId, {
        id: subId,
        teamId,
        planTier: 'STARTER',
        extraSeats: 0,
        status: 'ACTIVE',
        currentPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
        currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
        creditBalanceCents: 0,
        cancelAtPeriodEnd: false,
      });
    });

    it('completes Starter -> Team ($29.03 / 2903 cents) upgrade end-to-end without premature QUOTE_ALREADY_USED hold', async () => {
      const quoteId = 'quote-starter-to-team-2903';
      shard0.state.billingQuotes.set(quoteId, {
        id: quoteId,
        teamId,
        fromPlanTier: 'STARTER',
        fromExtraSeats: 0,
        toPlanTier: 'TEAM',
        toExtraSeats: 0,
        effective: 'IMMEDIATE',
        chargeNowCents: 2903,
        creditCents: 0,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        usedAt: null,
        createdAt: new Date(),
      });

      const flwClient: any = {
        createPaymentLink: vi.fn().mockResolvedValue({
          link: 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/batch2-upgrade',
        }),
        verifyTransaction: vi.fn(),
        verifyTransactionByReference: vi.fn(),
      };

      const billingService = new BillingService({
        flutterwaveClient: flwClient,
        shardClientResolver: async () => shard0.prisma,
      });

      const changeRes = await billingService.changeSubscription(
        shard0.prisma,
        teamId,
        'owner-1',
        quoteId,
        'idem-upgrade-2903',
        { email: 'owner@example.com', displayName: 'Owner One' }
      );

      expect(changeRes.result).toBe('PAYMENT_REQUIRED');
      expect(changeRes.paymentAttemptId).toBeTruthy();

      // Quote MUST remain unused while PaymentAttempt is PENDING
      expect(shard0.state.billingQuotes.get(quoteId).usedAt).toBeNull();

      // Duplicate change request on the same quote while PENDING is rejected
      await expect(
        billingService.changeSubscription(
          shard0.prisma,
          teamId,
          'owner-1',
          quoteId,
          'idem-upgrade-2903-second',
          { email: 'owner@example.com', displayName: 'Owner One' }
        )
      ).rejects.toThrow(BillingError);

      // Flutterwave verifies exact $29.03 (2903 cents) payment
      flwClient.verifyTransaction.mockResolvedValue({
        status: 'success',
        data: {
          id: 987654321,
          tx_ref: changeRes.reference,
          status: 'successful',
          amount: 29.03,
          currency: 'USD',
        },
      });

      const processor = new PaymentProcessor({
        flutterwaveClient: flwClient,
        shard0Client: shard0.prisma,
        shard1Client: shard1.prisma,
        claimService,
      });

      const processRes = await processor.processPayment({
        paymentAttemptId: changeRes.paymentAttemptId!,
        flwTransactionId: '987654321',
      });

      expect(processRes.status).toBe('ACTIVATED');

      // Subscription upgraded to TEAM, quote now marked used, single ledger entry written
      expect(shard0.state.subscriptions.get(teamId).planTier).toBe('TEAM');
      expect(shard0.state.billingQuotes.get(quoteId).usedAt).toBeInstanceOf(Date);
      const prorationEntries = Array.from(shard0.state.ledgerEntries.values()).filter(
        (e: any) => e.kind === 'PRORATION_CHARGE' && e.amountCents === 2903
      );
      expect(prorationEntries).toHaveLength(1);

      // Repeat verification is strictly idempotent with zero duplicate charges
      const repeatRes = await processor.processPayment({
        paymentAttemptId: changeRes.paymentAttemptId!,
        flwTransactionId: '987654321',
      });
      expect(repeatRes.status).toBe('ALREADY_SUCCEEDED');
      expect(
        Array.from(shard0.state.ledgerEntries.values()).filter(
          (e: any) => e.kind === 'PRORATION_CHARGE' && e.amountCents === 2903
        )
      ).toHaveLength(1);
    });

    it('safely reconciles a pre-existing HELD_FOR_RECONCILIATION (QUOTE_ALREADY_USED) upgrade attempt and surfaces it in getPendingCheckout', async () => {
      const quoteId = 'quote-legacy-held-2903';
      const attemptId = 'pa-legacy-held-2903';
      const txRef = 'rota_tx_legacy_held_2903';

      shard0.state.billingQuotes.set(quoteId, {
        id: quoteId,
        teamId,
        fromPlanTier: 'STARTER',
        fromExtraSeats: 0,
        toPlanTier: 'TEAM',
        toExtraSeats: 0,
        effective: 'IMMEDIATE',
        chargeNowCents: 2903,
        creditCents: 0,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        usedAt: new Date('2026-12-10T10:00:00.000Z'), // prematurely set by old bug
        createdAt: new Date('2026-12-10T10:00:00.000Z'),
      });
      shard0.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: subId,
        purpose: 'PRORATION_CHARGE',
        status: 'HELD_FOR_RECONCILIATION',
        failureCode: 'QUOTE_ALREADY_USED',
        amountCents: 2903,
        appliedCreditCents: 0,
        providerReference: txRef,
        providerTransactionId: '11223344',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-legacy-2903',
        targetPlanTier: 'TEAM',
        targetExtraSeats: 0,
        quoteId,
        checkoutUrl: 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/old',
        createdAt: new Date('2026-12-10T10:00:00.000Z'),
      });

      const billingService = new BillingService({
        flutterwaveClient: { createPaymentLink: vi.fn() } as any,
        shardClientResolver: async () => shard0.prisma,
      });

      // Owner can see held attempt in BillingScreen with checkoutUrl=null (verify only, never repay)
      const pendingDto = await billingService.getPendingCheckout(shard0.prisma, teamId);
      expect(pendingDto.hasPendingCheckout).toBe(true);
      expect(pendingDto.pendingCheckout?.paymentAttemptId).toBe(attemptId);
      expect(pendingDto.pendingCheckout?.status).toBe('HELD_FOR_RECONCILIATION');
      expect(pendingDto.pendingCheckout?.checkoutUrl).toBeNull();

      // Server-side Flutterwave verification reconciles the held upgrade cleanly
      const flwClient: any = {
        verifyTransaction: vi.fn().mockResolvedValue({
          status: 'success',
          data: {
            id: 11223344,
            tx_ref: txRef,
            status: 'successful',
            amount: 29.03,
            currency: 'USD',
          },
        }),
        verifyTransactionByReference: vi.fn().mockResolvedValue({
          status: 'success',
          data: {
            id: 11223344,
            tx_ref: txRef,
            status: 'successful',
            amount: 29.03,
            currency: 'USD',
          },
        }),
      };

      const processor = new PaymentProcessor({
        flutterwaveClient: flwClient,
        shard0Client: shard0.prisma,
        shard1Client: shard1.prisma,
        claimService,
      });

      const res = await processor.processPayment({
        paymentAttemptId: attemptId,
      });

      expect(res.status).toBe('ACTIVATED');
      expect(shard0.state.subscriptions.get(teamId).planTier).toBe('TEAM');
      expect(shard0.state.paymentAttempts.get(attemptId).status).toBe('SUCCEEDED');
      expect(shard0.state.paymentAttempts.get(attemptId).failureCode).toBeNull();
    });

    it('P0-3: BillingService.getPendingCheckout hides non-recoverable or superseded holds and verifyPayment prioritizes recoverable holds over newer FAILED attempts', async () => {
      const quoteId = 'quote-p03-recoverable';
      const heldId = 'pa-p03-held';
      const failedId = 'pa-p03-failed';
      const txRef = 'rota_tx_p03_recoverable';
      const baseTime = new Date('2026-12-10T10:00:00.000Z');

      shard0.state.billingQuotes.set(quoteId, {
        id: quoteId,
        teamId,
        fromPlanTier: 'STARTER',
        fromExtraSeats: 0,
        toPlanTier: 'TEAM',
        toExtraSeats: 0,
        effective: 'IMMEDIATE',
        chargeNowCents: 2903,
        creditCents: 0,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        usedAt: baseTime,
        createdAt: baseTime,
      });

      // Recoverable legacy QUOTE_ALREADY_USED hold
      shard0.state.paymentAttempts.set(heldId, {
        id: heldId,
        teamId,
        subscriptionId: subId,
        purpose: 'PRORATION_CHARGE',
        status: 'HELD_FOR_RECONCILIATION',
        failureCode: 'QUOTE_ALREADY_USED',
        amountCents: 2903,
        appliedCreditCents: 0,
        providerReference: txRef,
        providerTransactionId: '55443322',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-p03-held',
        targetPlanTier: 'TEAM',
        targetExtraSeats: 0,
        quoteId,
        checkoutUrl: 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/held',
        createdAt: baseTime,
      });

      // Newer FAILED attempt that should NOT mask the recoverable held attempt
      shard0.state.paymentAttempts.set(failedId, {
        id: failedId,
        teamId,
        subscriptionId: subId,
        purpose: 'PRORATION_CHARGE',
        status: 'FAILED',
        failureCode: 'CARD_DECLINED',
        amountCents: 2903,
        appliedCreditCents: 0,
        providerReference: 'rota_tx_p03_failed',
        providerTransactionId: null,
        providerCurrency: 'USD',
        idempotencyKey: 'idem-p03-failed',
        targetPlanTier: 'TEAM',
        targetExtraSeats: 0,
        quoteId: 'other-quote',
        checkoutUrl: null,
        createdAt: new Date('2026-12-10T10:05:00.000Z'),
      });

      const flwTxPayload = {
        status: 'success',
        data: {
          id: 55443322,
          tx_ref: txRef,
          status: 'successful',
          amount: 29.03,
          currency: 'USD',
        },
      };
      const flwClient: any = {
        verifyTransaction: vi.fn().mockResolvedValue(flwTxPayload),
        verifyTransactionByReference: vi.fn().mockResolvedValue(flwTxPayload),
      };
      const notificationService = new NotificationService({
        producer: { enqueueNotification: vi.fn().mockResolvedValue({ enqueued: true }) } as any,
      });
      const dispatchSpy = vi.spyOn(notificationService, 'dispatchCommittedIntents').mockResolvedValue();

      const processor = new PaymentProcessor({
        flutterwaveClient: flwClient,
        shard0Client: shard0.prisma,
        shard1Client: shard1.prisma,
        claimService,
        notificationService,
      });

      const billingService = new BillingService({
        flutterwaveClient: flwClient,
        paymentProcessor: processor,
        verificationLimiter: new PaymentVerificationLimiter({
          redisClient: null,
          cooldownSeconds: 10,
          allowInMemoryFallback: true,
        }),
        shardClientResolver: async () => shard0.prisma,
      });

      // Verify BillingService.verifyPayment without explicit ID selects the recoverable held attempt (not failedId)
      const verifyResult = await billingService.verifyPayment(shard0.prisma, teamId);
      expect(verifyResult.paymentAttemptId).toBe(heldId);
      expect(verifyResult.status).toBe('SUCCEEDED');
      expect(shard0.state.subscriptions.get(teamId).planTier).toBe('TEAM');
      // P2-3: Billing payment success notification dispatched immediately post-commit
      expect(dispatchSpy).toHaveBeenCalledTimes(1);

      // Non-recoverable hold (e.g. AMOUNT_MISMATCH_OVERPAYMENT) must NOT show a permanent pending checkout banner
      shard0.state.paymentAttempts.set('pa-nonrecoverable-hold', {
        id: 'pa-nonrecoverable-hold',
        teamId,
        subscriptionId: subId,
        purpose: 'PRORATION_CHARGE',
        status: 'HELD_FOR_RECONCILIATION',
        failureCode: 'AMOUNT_MISMATCH_OVERPAYMENT',
        amountCents: 2903,
        appliedCreditCents: 0,
        providerReference: 'rota_tx_overpay',
        providerTransactionId: '99999',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-overpay',
        targetPlanTier: 'TEAM',
        targetExtraSeats: 0,
        quoteId: 'quote-overpay',
        checkoutUrl: null,
        createdAt: new Date('2026-12-10T11:00:00.000Z'),
      });
      const pendingAfter = await billingService.getPendingCheckout(shard0.prisma, teamId);
      expect(pendingAfter.hasPendingCheckout).toBe(false);
    });

    it('P2-2: prevents 2-call self-bypass on a newly created PENDING attempt referencing an already-used quote', async () => {
      const quoteId = 'quote-already-consumed-earlier';
      const bogusAttemptId = 'pa-bogus-reuse';
      const bogusTxRef = 'rota_tx_bogus_reuse';

      // Quote was already used 10 minutes BEFORE bogusAttempt was created
      shard0.state.billingQuotes.set(quoteId, {
        id: quoteId,
        teamId,
        fromPlanTier: 'STARTER',
        fromExtraSeats: 0,
        toPlanTier: 'TEAM',
        toExtraSeats: 0,
        effective: 'IMMEDIATE',
        chargeNowCents: 2903,
        creditCents: 0,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000),
        usedAt: new Date('2026-12-10T09:50:00.000Z'),
        createdAt: new Date('2026-12-10T09:45:00.000Z'),
      });
      shard0.state.paymentAttempts.set(bogusAttemptId, {
        id: bogusAttemptId,
        teamId,
        subscriptionId: subId,
        purpose: 'PRORATION_CHARGE',
        status: 'PENDING',
        failureCode: null,
        amountCents: 2903,
        appliedCreditCents: 0,
        providerReference: bogusTxRef,
        providerTransactionId: '77889900',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-bogus-reuse',
        targetPlanTier: 'TEAM',
        targetExtraSeats: 0,
        quoteId,
        checkoutUrl: null,
        createdAt: new Date('2026-12-10T10:00:00.000Z'), // 10 min after usedAt!
      });

      const flwClient: any = {
        verifyTransaction: vi.fn().mockResolvedValue({
          status: 'success',
          data: {
            id: 77889900,
            tx_ref: bogusTxRef,
            status: 'successful',
            amount: 29.03,
            currency: 'USD',
          },
        }),
        verifyTransactionByReference: vi.fn(),
      };

      const processor = new PaymentProcessor({
        flutterwaveClient: flwClient,
        shard0Client: shard0.prisma,
        shard1Client: shard1.prisma,
        claimService,
      });

      const firstCall = await processor.processPayment({
        paymentAttemptId: bogusAttemptId,
        flwTransactionId: '77889900',
      });
      expect(firstCall.status).toBe('HELD_FOR_RECONCILIATION');
      expect(shard0.state.subscriptions.get(teamId).planTier).toBe('STARTER');

      // Second call must STILL hold it — never self-bypass into ACTIVATED!
      const secondCall = await processor.processPayment({
        paymentAttemptId: bogusAttemptId,
        flwTransactionId: '77889900',
      });
      expect(secondCall.status).toBe('HELD_FOR_RECONCILIATION');
      expect(shard0.state.subscriptions.get(teamId).planTier).toBe('STARTER');
    });
  });

  describe('Section 8 (BUG-040) — Accurate Terminal Invitation Status Codes', () => {
    it('distinguishes INVITE_ALREADY_ACCEPTED, INVITE_REVOKED, and INVITE_EXPIRED in previewInvite', async () => {
      const shard0 = createInMemoryShardPrisma();
      const shard1 = createInMemoryShardPrisma();
      const hash = (raw: string) => crypto.createHash('sha256').update(raw).digest('hex');

      let teamId = 'team-inv-batch2';
      while (resolveTeamShard(teamId) !== 0) {
        teamId += '0';
      }

      const rawAccepted = `${teamId}.acceptedSecret123456`;
      const rawRevoked = `${teamId}.revokedSecret123456`;
      const rawExpired = `${teamId}.expiredSecret123456`;

      shard0.state.teams.set(teamId, { id: teamId, name: 'Alpha Team', ownerUserId: 'u-owner' });
      shard0.state.invites.set('i1', {
        id: 'i1',
        teamId,
        tokenHash: hash(rawAccepted),
        status: 'ACCEPTED',
        role: 'STAFF',
        channel: 'EMAIL',
        expiresAt: new Date(Date.now() + 86400_000),
      });
      shard0.state.invites.set('i2', {
        id: 'i2',
        teamId,
        tokenHash: hash(rawRevoked),
        status: 'REVOKED',
        role: 'STAFF',
        channel: 'LINK',
        expiresAt: new Date(Date.now() + 86400_000),
      });
      shard0.state.invites.set('i3', {
        id: 'i3',
        teamId,
        tokenHash: hash(rawExpired),
        status: 'PENDING',
        role: 'STAFF',
        channel: 'LINK',
        expiresAt: new Date(Date.now() - 60_000),
      });

      const teamsService = new TeamsService({
        getShardClientForTeam: () => shard0.prisma,
        getAllShardClients: () => [shard0.prisma, shard1.prisma],
        directoryPrisma: {} as any,
      });

      await expect(teamsService.previewInvite(rawAccepted)).rejects.toMatchObject({
        code: 'INVITE_ALREADY_ACCEPTED',
        status: 410,
      } satisfies Partial<TeamsError>);

      await expect(teamsService.previewInvite(rawRevoked)).rejects.toMatchObject({
        code: 'INVITE_REVOKED',
        status: 410,
      } satisfies Partial<TeamsError>);

      await expect(teamsService.previewInvite(rawExpired)).rejects.toMatchObject({
        code: 'INVITE_EXPIRED',
        status: 410,
      } satisfies Partial<TeamsError>);
    });
  });

  describe('Section 11 — Push Notification Immediate Post-Commit Enqueue & Worker Payload/Obsolete Rules', () => {
    it('enqueues shift notification immediately after commit without waiting for 2-minute outbox sweeper', async () => {
      const mockEnqueue = vi.fn().mockResolvedValue({
        enqueued: true,
        jobId: 'job-shift-1',
        intentPreserved: true,
      });
      const notificationService = new NotificationService({
        producer: { enqueueNotification: mockEnqueue } as any,
      });

      const shard = createInMemoryShardPrisma();
      const teamId = 'team-push-immediate';
      shard.state.memberships.set(`${teamId}:staff-1`, {
        id: 'm-staff-1',
        teamId,
        userId: 'staff-1',
        role: 'STAFF',
        status: 'ACTIVE',
        displayName: 'Staff One',
      });

      // Intercept NotificationService.createIntentInTx to return a realistic committed NotificationLog row
      vi.spyOn(notificationService, 'createIntentInTx').mockImplementation(
        async (_tx: any, input: any) => ({
          id: 'notif-shift-immediate-1',
          teamId: input.teamId,
          recipientUserId: input.recipientUserId,
          category: input.category,
          type: input.type,
          urgent: Boolean(input.urgent),
          dedupeKey: input.dedupeKey,
          status: 'PENDING',
          attempts: 0,
          scheduledFor: input.scheduledFor ?? null,
          payload: input.payload,
          createdAt: new Date(),
        })
      );

      const shiftService = new ShiftService({
        notificationService,
        activityCache: { invalidate: vi.fn() } as any,
        cacheService: { invalidateCalendar: vi.fn() } as any,
      });

      const startsAt = new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString();
      const endsAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();

      await shiftService.createShift(shard.prisma, teamId, 'owner-1', 'Owner One', {
        assigneeUserId: 'staff-1',
        startsAt,
        endsAt,
        title: 'Afternoon Floor',
      });

      await new Promise((r) => setTimeout(r, 15));

      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      expect(mockEnqueue.mock.calls[0][0]).toMatchObject({
        teamId,
        recipientUserId: 'staff-1',
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
      });
    });

    it('includes recipientUserId, sentAt, channelId, high priority, and delivers SWAP_APPROVED outcome notifications', async () => {
      const { dirClient } = createClaimDirMock();
      const teamId = 'team-push-worker';
      const swapId = 'swap-approved-1';
      const logId = 'notif-swap-approved-1';
      const now = new Date('2026-12-10T12:00:00.000Z');

      const logRow: any = {
        id: logId,
        teamId,
        recipientUserId: 'staff-1',
        category: 'SWAPS',
        type: 'SWAP_APPROVED',
        urgent: false,
        dedupeKey: 'swap:approved:1',
        status: 'PENDING',
        attempts: 0,
        scheduledFor: null,
        payload: { swapRequestId: swapId, shiftId: 'shift-1' },
        createdAt: new Date('2026-12-10T11:59:59.500Z'),
        claimToken: null,
        leaseExpiresAt: null,
      };

      const mockShardClient: any = {
        $queryRaw: vi.fn().mockImplementation(async () => {
          logRow.status = 'PROCESSING';
          logRow.attempts += 1;
          logRow.claimToken = 'claim-tok-1';
          return [logRow];
        }),
        $executeRaw: vi.fn().mockResolvedValue(1),
        swapRequest: {
          findUnique: vi.fn().mockResolvedValue({ id: swapId, status: 'APPROVED' }),
        },
        notificationLog: {
          findUnique: vi.fn().mockResolvedValue(logRow),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };

      const sendPushNotifications = vi.fn().mockResolvedValue({
        successfulTickets: ['expo-ticket-1'],
        ticketResults: [
          {
            status: 'ok',
            ticketId: 'expo-ticket-1',
            expoPushToken: 'ExponentPushToken[test-token]',
          },
        ],
        deviceNotRegisteredTokens: [],
        transientErrors: [],
        permanentErrors: [],
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => mockShardClient,
        directoryPrisma: dirClient,
        expoClient: { sendPushNotifications } as any,
        recipientResolver: {
          resolveRecipient: vi.fn().mockResolvedValue({
            found: true,
            settings: {
              notify: { shifts: true, swaps: true, billing: true },
              quietHours: { enabled: false, start: '22:00', end: '07:00' },
              timeZone: 'Africa/Lagos',
            },
            hasActiveDevices: true,
            activePushTokens: ['ExponentPushToken[test-token]'],
            devices: [
              {
                id: 'dev-row-1',
                deviceId: 'dev-1',
                expoPushToken: 'ExponentPushToken[test-token]',
                sessionId: 'sess-1',
              },
            ],
          }),
        } as any,
        now: () => now,
      });

      const outcome = await worker.processNotification({
        teamId,
        notificationLogId: logId,
        dedupeKey: 'swap:approved:1',
        recipientUserId: 'staff-1',
        category: 'SWAPS',
        type: 'SWAP_APPROVED',
        urgent: false,
      });

      expect(outcome.status).toBe('SENT');
      expect(sendPushNotifications).toHaveBeenCalledTimes(1);
      const sentMsg = sendPushNotifications.mock.calls[0][0][0];
      expect(sentMsg.channelId).toBe('swaps');
      expect(sentMsg.priority).toBe('high');
      expect(sentMsg.title).toBe('Shift Swap Approved');
      expect(sentMsg.data.recipientUserId).toBe('staff-1');
      expect(sentMsg.data.sentAt).toBe(now.toISOString());
    });

    it('P1-2: formats SWAP_ACCEPTED with explicit approval copy rather than generic Rota Notification', async () => {
      const { dirClient } = createClaimDirMock();
      const teamId = 'team-swap-accepted-copy';
      const swapId = 'swap-accepted-copy-1';
      const logId = 'notif-swap-accepted-1';
      const now = new Date('2026-12-10T12:00:00.000Z');

      const logRow: any = {
        id: logId,
        teamId,
        recipientUserId: 'manager-1',
        category: 'SWAPS',
        type: 'SWAP_ACCEPTED',
        urgent: false,
        dedupeKey: 'swap:accepted:copy:1',
        status: 'PENDING',
        attempts: 0,
        scheduledFor: null,
        payload: { swapRequestId: swapId, shiftId: 'shift-1' },
        createdAt: now,
        claimToken: null,
        leaseExpiresAt: null,
      };

      const mockShardClient: any = {
        $queryRaw: vi.fn().mockImplementation(async () => {
          logRow.status = 'PROCESSING';
          logRow.attempts += 1;
          logRow.claimToken = 'claim-tok-swap-acc';
          return [logRow];
        }),
        $executeRaw: vi.fn().mockResolvedValue(1),
        swapRequest: {
          findUnique: vi.fn().mockResolvedValue({ id: swapId, status: 'PENDING_MANAGER' }),
        },
        notificationLog: {
          findUnique: vi.fn().mockResolvedValue(logRow),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };

      const sendPushNotifications = vi.fn().mockResolvedValue({
        successfulTickets: ['expo-ticket-acc'],
        ticketResults: [{ status: 'ok', ticketId: 'expo-ticket-acc', expoPushToken: 'ExponentPushToken[mgr]' }],
        deviceNotRegisteredTokens: [],
        transientErrors: [],
        permanentErrors: [],
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => mockShardClient,
        directoryPrisma: dirClient,
        expoClient: { sendPushNotifications } as any,
        recipientResolver: {
          resolveRecipient: vi.fn().mockResolvedValue({
            found: true,
            settings: {
              notify: { shifts: true, swaps: true, billing: true },
              quietHours: { enabled: false, start: '22:00', end: '07:00' },
              timeZone: 'UTC',
            },
            hasActiveDevices: true,
            activePushTokens: ['ExponentPushToken[mgr]'],
            devices: [{ id: 'd1', deviceId: 'dev1', expoPushToken: 'ExponentPushToken[mgr]', sessionId: 's1' }],
          }),
        } as any,
        now: () => now,
      });

      const outcome = await worker.processNotification({
        teamId,
        notificationLogId: logId,
        dedupeKey: 'swap:accepted:copy:1',
        recipientUserId: 'manager-1',
        category: 'SWAPS',
        type: 'SWAP_ACCEPTED',
        urgent: false,
      });

      expect(outcome.status).toBe('SENT');
      const sentMsg = sendPushNotifications.mock.calls[0][0][0];
      expect(sentMsg.title).toBe('Swap Ready for Approval');
      expect(sentMsg.body).toContain('Manager approval');
    });

    it('P1-9 (FR-117): bypasses Quiet Hours when shift starts within 2 hours of earliest normal delivery, and schedules shifts further out', async () => {
      const { dirClient } = createClaimDirMock();
      const teamId = 'team-qh-fr117';
      // 04:00 UTC is inside Quiet Hours (22:00-07:00 UTC); earliest normal delivery = 07:00 UTC
      const now = new Date('2026-12-10T04:00:00.000Z');

      const runForShiftStart = async (shiftStartsAt: string, logId: string) => {
        const logRow: any = {
          id: logId,
          teamId,
          recipientUserId: 'staff-qh',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          urgent: false,
          dedupeKey: `qh:${logId}`,
          status: 'PENDING',
          attempts: 0,
          scheduledFor: null,
          payload: { shiftId: `shift-${logId}`, startsAt: shiftStartsAt },
          createdAt: now,
          claimToken: null,
          leaseExpiresAt: null,
        };
        const mockShardClient: any = {
          $queryRaw: vi.fn().mockImplementation(async () => {
            logRow.status = 'PROCESSING';
            logRow.attempts += 1;
            logRow.claimToken = `claim-${logId}`;
            return [logRow];
          }),
          $executeRaw: vi.fn().mockResolvedValue(1),
          shift: {
            findUnique: vi.fn().mockResolvedValue({
              id: `shift-${logId}`,
              startsAt: new Date(shiftStartsAt),
              endsAt: new Date(Date.parse(shiftStartsAt) + 4 * 3600_000),
              deletedAt: null,
            }),
          },
          notificationLog: {
            findUnique: vi.fn().mockResolvedValue(logRow),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
        };
        const sendPushNotifications = vi.fn().mockResolvedValue({
          successfulTickets: ['t1'],
          ticketResults: [{ status: 'ok', ticketId: 't1', expoPushToken: 'ExponentPushToken[qh]' }],
          deviceNotRegisteredTokens: [],
          transientErrors: [],
          permanentErrors: [],
        });

        const worker = new NotificationWorker({
          getShardClientForTeam: () => mockShardClient,
          directoryPrisma: dirClient,
          expoClient: { sendPushNotifications } as any,
          recipientResolver: {
            resolveRecipient: vi.fn().mockResolvedValue({
              found: true,
              settings: {
                notify: { shifts: true, swaps: true, billing: true },
                quietHours: { enabled: true, start: '22:00', end: '07:00' },
                timeZone: 'UTC',
              },
              hasActiveDevices: true,
              activePushTokens: ['ExponentPushToken[qh]'],
              devices: [{ id: 'dq1', deviceId: 'devq1', expoPushToken: 'ExponentPushToken[qh]', sessionId: 'sq1' }],
            }),
          } as any,
          now: () => now,
        });

        const outcome = await worker.processNotification({
          teamId,
          notificationLogId: logId,
          dedupeKey: `qh:${logId}`,
          recipientUserId: 'staff-qh',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          urgent: false,
        });
        return { outcome, sendPushNotifications };
      };

      // Shift starts 08:30 UTC (< 07:00 + 2h = 09:00 UTC) => MUST bypass quiet hours and SEND immediately
      const urgentCase = await runForShiftStart('2026-12-10T08:30:00.000Z', 'urgent-fr117');
      expect(urgentCase.outcome.status).toBe('SENT');
      expect(urgentCase.sendPushNotifications).toHaveBeenCalledTimes(1);

      // Shift starts 11:00 UTC (>= 07:00 + 2h = 09:00 UTC) => MUST schedule until 07:00 UTC
      const normalCase = await runForShiftStart('2026-12-10T11:00:00.000Z', 'normal-fr117');
      expect(normalCase.outcome.status).toBe('SCHEDULED');
      expect(normalCase.outcome.scheduledFor?.toISOString()).toBe('2026-12-10T07:00:00.000Z');
      expect(normalCase.sendPushNotifications).not.toHaveBeenCalled();
    });

    it('P2-4: suppresses SHIFT_UPDATED for soft-deleted shifts while still delivering SHIFT_DELETED', async () => {
      const { dirClient } = createClaimDirMock();
      const teamId = 'team-soft-delete-obsolete';
      const now = new Date('2026-12-10T12:00:00.000Z');

      const runType = async (type: 'SHIFT_UPDATED' | 'SHIFT_DELETED') => {
        const logRow: any = {
          id: `log-${type}`,
          teamId,
          recipientUserId: 'staff-sd',
          category: 'SHIFTS',
          type,
          urgent: false,
          dedupeKey: `sd:${type}`,
          status: 'PENDING',
          attempts: 0,
          scheduledFor: null,
          payload: { shiftId: 'shift-soft-deleted' },
          createdAt: now,
          claimToken: null,
          leaseExpiresAt: null,
        };
        const mockShardClient: any = {
          $queryRaw: vi.fn().mockImplementation(async () => {
            logRow.status = 'PROCESSING';
            logRow.attempts += 1;
            logRow.claimToken = `claim-${type}`;
            return [logRow];
          }),
          $executeRaw: vi.fn().mockResolvedValue(1),
          shift: {
            findUnique: vi.fn().mockResolvedValue({
              id: 'shift-soft-deleted',
              startsAt: new Date(now.getTime() + 4 * 3600_000),
              endsAt: new Date(now.getTime() + 8 * 3600_000),
              deletedAt: new Date('2026-12-10T11:55:00.000Z'),
            }),
          },
          notificationLog: {
            findUnique: vi.fn().mockResolvedValue(logRow),
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
        };
        const sendPushNotifications = vi.fn().mockResolvedValue({
          successfulTickets: ['ts1'],
          ticketResults: [{ status: 'ok', ticketId: 'ts1', expoPushToken: 'ExponentPushToken[sd]' }],
          deviceNotRegisteredTokens: [],
          transientErrors: [],
          permanentErrors: [],
        });

        const worker = new NotificationWorker({
          getShardClientForTeam: () => mockShardClient,
          directoryPrisma: dirClient,
          expoClient: { sendPushNotifications } as any,
          recipientResolver: {
            resolveRecipient: vi.fn().mockResolvedValue({
              found: true,
              settings: {
                notify: { shifts: true, swaps: true, billing: true },
                quietHours: { enabled: false, start: '22:00', end: '07:00' },
                timeZone: 'UTC',
              },
              hasActiveDevices: true,
              activePushTokens: ['ExponentPushToken[sd]'],
              devices: [{ id: 'ds1', deviceId: 'devs1', expoPushToken: 'ExponentPushToken[sd]', sessionId: 'ss1' }],
            }),
          } as any,
          now: () => now,
        });

        return worker.processNotification({
          teamId,
          notificationLogId: `log-${type}`,
          dedupeKey: `sd:${type}`,
          recipientUserId: 'staff-sd',
          category: 'SHIFTS',
          type,
          urgent: false,
        });
      };

      const updatedOutcome = await runType('SHIFT_UPDATED');
      expect(updatedOutcome.status).toBe('SKIPPED_OBSOLETE');

      const deletedOutcome = await runType('SHIFT_DELETED');
      expect(deletedOutcome.status).toBe('SENT');
    });

    it('dispatches swap notifications immediately post-commit and avoids duplicate dispatch on idempotent replay', async () => {
      const mockEnqueue = vi.fn().mockResolvedValue({ enqueued: true, jobId: 'swap-job-1' });
      const notificationService = new NotificationService({
        producer: { enqueueNotification: mockEnqueue } as any,
      });
      vi.spyOn(notificationService, 'createIntentInTx').mockImplementation(
        async (_tx: any, input: any) => ({
          id: `notif-${input.dedupeKey}`,
          teamId: input.teamId,
          recipientUserId: input.recipientUserId,
          category: input.category,
          type: input.type,
          urgent: Boolean(input.urgent),
          dedupeKey: input.dedupeKey,
          status: 'PENDING',
          attempts: 0,
          scheduledFor: null,
          payload: input.payload,
          createdAt: new Date(),
        })
      );

      const shard = createInMemoryShardPrisma();
      const teamId = 'team-swap-dispatch';
      const shiftId = 'shift-swap-1';
      const startsAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const endsAt = new Date(startsAt.getTime() + 8 * 60 * 60 * 1000);

      shard.state.memberships.set(`${teamId}:owner-mgr`, {
        id: 'mmgr', teamId, userId: 'owner-mgr', role: 'OWNER', status: 'ACTIVE', displayName: 'Owner Mgr',
      });
      shard.state.memberships.set(`${teamId}:staff-a`, {
        id: 'ma', teamId, userId: 'staff-a', role: 'STAFF', status: 'ACTIVE', displayName: 'Staff A',
      });
      shard.state.memberships.set(`${teamId}:staff-b`, {
        id: 'mb', teamId, userId: 'staff-b', role: 'STAFF', status: 'ACTIVE', displayName: 'Staff B',
      });
      shard.state.shifts.set(shiftId, {
        id: shiftId,
        teamId,
        assigneeUserId: 'staff-a',
        startsAt,
        endsAt,
        title: 'Closing Shift',
        notes: null,
        version: 1,
        deletedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const swapsService = new SwapsService({
        notificationService,
        activityCache: { invalidate: vi.fn() } as any,
        cacheService: { invalidateCalendar: vi.fn() } as any,
      });

      // First createSwapRequest call enqueues notification immediately
      const first = await swapsService.createSwapRequest(shard.prisma, {
        teamId,
        shiftId,
        requesterUserId: 'staff-a',
        actorName: 'Staff A',
        targetUserId: 'staff-b',
        note: 'Need to trade',
        idempotencyKey: 'idem-swap-create-1',
      });
      expect(first.replayed).toBe(false);
      await new Promise((r) => setTimeout(r, 15));
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
      expect(mockEnqueue.mock.calls[0][0]).toMatchObject({
        teamId,
        recipientUserId: 'staff-b',
        category: 'SWAPS',
        type: 'SWAP_REQUESTED',
      });

      // Replaying same idempotency key must NOT re-enqueue a duplicate notification
      const replay = await swapsService.createSwapRequest(shard.prisma, {
        teamId,
        shiftId,
        requesterUserId: 'staff-a',
        actorName: 'Staff A',
        targetUserId: 'staff-b',
        note: 'Need to trade',
        idempotencyKey: 'idem-swap-create-1',
      });
      expect(replay.replayed).toBe(true);
      await new Promise((r) => setTimeout(r, 15));
      expect(mockEnqueue).toHaveBeenCalledTimes(1);
    });
  });
});
