/**
 * Integration & Unit Tests: Phase 2 Server-Side Payment Verification & Dual-Tier Sweeper
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 8.4, 9.8, 9.10, 10.4, 14
 * - .agents/rules/financial-integrity.md
 * - Phase 2 Requirements 1 through 11
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { Router } from 'express';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createBillingRouter } from '../routes/billing.js';
import { BillingService } from '../modules/billing/billing.service.js';
import { createBillingController } from '../modules/billing/billing.controller.js';
import { PaymentProcessor } from '../modules/billing/payment.processor.js';
import { PaymentVerificationLimiter } from '../modules/billing/payment-verification.limiter.js';
import { PaymentSweeper } from '../modules/billing/payment.sweeper.js';
import { ProviderTransactionClaimService } from '../modules/billing/provider-transaction-claim.service.js';
import {
  IFlutterwaveClient,
  FlutterwavePaymentParams,
  FlutterwavePaymentResponse,
  FlutterwaveVerificationResponse,
} from '../modules/billing/flutterwave.client.js';
import { PlanTier, SubscriptionStatus, PaymentStatus, LedgerKind, PaymentPurpose } from '../db/generated/shard/index.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

describe('Phase 2: Server-Side Payment Verification & Dual-Tier Sweeper', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';

  const dirPrisma = createInMemoryDirectoryPrisma();
  const shardPrisma = createInMemoryShardPrisma();

  const teamId = 'team-verify-001';
  const otherTeamId = 'team-other-999';

  const ownerUser = {
    id: 'user-owner-1',
    email: 'owner@example.com',
    displayName: 'Alice Owner',
    authEpoch: 0,
  };

  const managerUser = {
    id: 'user-manager-1',
    email: 'manager@example.com',
    displayName: 'Bob Manager',
    authEpoch: 0,
  };

  const staffUser = {
    id: 'user-staff-1',
    email: 'staff@example.com',
    displayName: 'Charlie Staff',
    authEpoch: 0,
  };

  const outsiderUser = {
    id: 'user-outsider-1',
    email: 'outsider@example.com',
    displayName: 'Dave Outsider',
    authEpoch: 0,
  };

  function createTestTokens() {
    return {
      ownerToken: signAccessToken({ sub: ownerUser.id, sid: 'fam-1', epoch: 0 }, jwtSecret, 3600),
      managerToken: signAccessToken({ sub: managerUser.id, sid: 'fam-2', epoch: 0 }, jwtSecret, 3600),
      staffToken: signAccessToken({ sub: staffUser.id, sid: 'fam-3', epoch: 0 }, jwtSecret, 3600),
      outsiderToken: signAccessToken({ sub: outsiderUser.id, sid: 'fam-4', epoch: 0 }, jwtSecret, 3600),
    };
  }

  // Mock Flutterwave Client
  class MockFlutterwaveClient implements IFlutterwaveClient {
    public verifyByRefResponses = new Map<string, any>();
    public verifyByIdResponses = new Map<string, any>();
    public calls: string[] = [];

    async createPaymentLink(_params: FlutterwavePaymentParams): Promise<FlutterwavePaymentResponse> {
      return { link: 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/mock_link' };
    }

    async verifyTransaction(id: string | number): Promise<FlutterwaveVerificationResponse> {
      this.calls.push(`id:${id}`);
      const key = String(id);
      if (this.verifyByIdResponses.has(key)) {
        const val = this.verifyByIdResponses.get(key);
        if (val instanceof Error) throw val;
        return val;
      }
      throw new Error(`Transaction ${id} not found in mock`);
    }

    async verifyTransactionByReference(txRef: string): Promise<FlutterwaveVerificationResponse> {
      this.calls.push(`ref:${txRef}`);
      if (this.verifyByRefResponses.has(txRef)) {
        const val = this.verifyByRefResponses.get(txRef);
        if (val instanceof Error) throw val;
        return val;
      }
      const err: any = new Error('No transaction found');
      err.code = 'NO_TRANSACTION_FOUND';
      err.status = 404;
      throw err;
    }
  }

  let mockFlw: MockFlutterwaveClient;
  let limiter: PaymentVerificationLimiter;
  let processor: PaymentProcessor;
  let billingService: BillingService;
  let app: any;
  let tokens: ReturnType<typeof createTestTokens>;

  beforeEach(async () => {
    dirPrisma.reset();
    shardPrisma.reset();

    // Populate directory users
    await dirPrisma.prisma.user.create({ data: ownerUser });
    await dirPrisma.prisma.user.create({ data: managerUser });
    await dirPrisma.prisma.user.create({ data: staffUser });
    await dirPrisma.prisma.user.create({ data: outsiderUser });

    // Populate shard team
    shardPrisma.state.teams.set(teamId, {
      id: teamId,
      name: 'Verification Test Team',
      ownerUserId: ownerUser.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Populate memberships
    shardPrisma.state.memberships.set(`${teamId}:${ownerUser.id}`, {
      id: 'mem-1',
      teamId,
      userId: ownerUser.id,
      role: 'OWNER',
      displayName: 'Alice Owner',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${managerUser.id}`, {
      id: 'mem-2',
      teamId,
      userId: managerUser.id,
      role: 'MANAGER',
      displayName: 'Bob Manager',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${staffUser.id}`, {
      id: 'mem-3',
      teamId,
      userId: staffUser.id,
      role: 'STAFF',
      displayName: 'Charlie Staff',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Subscriptions
    shardPrisma.state.subscriptions.set(teamId, {
      id: 'sub-verify-1',
      teamId,
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      planTier: null,
      extraSeats: 0,
      currentPeriodStart: null,
      currentPeriodEnd: null,
      billingAnchorDay: 1,
      cancelAtPeriodEnd: false,
      graceEndsAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    mockFlw = new MockFlutterwaveClient();
    limiter = new PaymentVerificationLimiter({ redisClient: null, cooldownSeconds: 10, allowInMemoryFallback: true });
    const claimService = new ProviderTransactionClaimService(dirPrisma.prisma as any);
    processor = new PaymentProcessor({
      flutterwaveClient: mockFlw,
      shard0Client: shardPrisma.prisma as any,
      shard1Client: null,
      getShardClientForTeam: () => shardPrisma.prisma as any,
      claimService,
    });

    billingService = new BillingService({
      flutterwaveClient: mockFlw,
      paymentProcessor: processor,
      verificationLimiter: limiter,
      shardClientResolver: () => shardPrisma.prisma as any,
    });

    const billingController = createBillingController(billingService);

    // Auth & Team middlewares
    const authMiddleware = createAuthMiddleware({
      jwtSecret,
      prisma: dirPrisma.prisma as any,
    });

    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: () => shardPrisma.prisma as any,
      directoryClient: dirPrisma.prisma as any,
    });

    const billingRouter = createBillingRouter({
      billingController,
      authMiddleware,
      teamMiddleware,
      failClosed: false,
    });

    app = createApp({
      billingRouter,
      teamsRouter: Router(),
      shiftsRouter: Router(),
      swapsRouter: Router(),
      activityRouter: Router(),
      plansRouter: Router(),
    });

    tokens = createTestTokens();
  });

  describe('1. Authentication, RBAC & Tenant Isolation', () => {
    it('rejects unauthenticated verification requests with 401', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/att-101/verify`);
      expect(res.status).toBe(401);
    });

    it('rejects Manager role with 403 FORBIDDEN (Owner only)', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/att-101/verify`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);
      expect(res.status).toBe(403);
    });

    it('rejects Staff role with 403 FORBIDDEN (Owner only)', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/att-101/verify`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);
      expect(res.status).toBe(403);
    });

    it('returns 404 for non-team-member to preserve tenant isolation', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/att-101/verify`)
        .set('Authorization', `Bearer ${tokens.outsiderToken}`);
      expect(res.status).toBe(404);
    });

    it('returns 404 when payment attempt belongs to a different team (cross-tenant isolation)', async () => {
      const otherAttempt = {
        id: 'att-other-team',
        teamId: otherTeamId,
        subscriptionId: 'sub-other',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: 'rota_tx_other_123',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(otherAttempt.id, otherAttempt);

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${otherAttempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('PAYMENT_NOT_FOUND');
    });
  });

  describe('2. Read-Only GET Status Endpoint Preservation', () => {
    it('GET /payments/:id returns payment status without invoking provider or modifying state', async () => {
      const attempt = {
        id: 'att-read-only',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: 'rota_tx_ro_123',
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      const res = await request(app)
        .get(`/v1/teams/${teamId}/payments/${attempt.id}`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        status: PaymentStatus.PENDING,
        failureCode: undefined,
      });

      // Confirm zero Flutterwave calls made
      expect(mockFlw.calls.length).toBe(0);
    });
  });

  describe('3. Successful Payment Reconciliation & Ledger Safeguards', () => {
    it('verifies valid transaction, activates subscription, writes immutable ledger, and returns 200', async () => {
      const txRef = 'rota_tx_valid_001';
      const attempt = {
        id: 'att-valid-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000, // $50 USD Team Plan
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Mock Flutterwave successful response
      mockFlw.verifyByRefResponses.set(txRef, {
        status: 'success',
        message: 'Transaction fetched successfully',
        data: {
          id: 998877,
          tx_ref: txRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(PaymentStatus.SUCCEEDED);
      expect(res.body.paymentAttemptId).toBe(attempt.id);
      expect(res.body.subscription?.status).toBe(SubscriptionStatus.ACTIVE);
      expect(res.body.subscription?.planTier).toBe(PlanTier.TEAM);

      // Check DB state
      const updatedAttempt = shardPrisma.state.paymentAttempts.get(attempt.id);
      expect(updatedAttempt.status).toBe(PaymentStatus.SUCCEEDED);

      const updatedSub = shardPrisma.state.subscriptions.get(teamId);
      expect(updatedSub.status).toBe(SubscriptionStatus.ACTIVE);
      expect(updatedSub.planTier).toBe(PlanTier.TEAM);

      // Check BillingLedger entry exists
      const ledgerEntries = Array.from(shardPrisma.state.ledgerEntries.values());
      expect(ledgerEntries.length).toBe(1);
      expect(ledgerEntries[0].kind).toBe(LedgerKind.PERIOD_CHARGE);
      expect(ledgerEntries[0].amountCents).toBe(5000);
    });

    it('prevents duplicate ledger entries when verified repeatedly (idempotency)', async () => {
      const txRef = 'rota_tx_idempotent_001';
      const attempt = {
        id: 'att-idem-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.SUCCEEDED, // Already succeeded
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Existing ledger entry
      shardPrisma.state.ledgerEntries.set('seq-1', {
        id: 'led-1',
        seq: 1n,
        teamId,
        subscriptionId: 'sub-verify-1',
        kind: LedgerKind.PERIOD_CHARGE,
        amountCents: 5000,
        creditDeltaCents: 0,
        planTier: PlanTier.TEAM,
        extraSeats: 0,
        effectiveAt: new Date(),
        createdAt: new Date(),
        reversesEntryId: null,
      });

      const initialLedgerCount = shardPrisma.state.ledgerEntries.size;

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(PaymentStatus.SUCCEEDED);

      // Zero duplicate ledger entries created
      expect(shardPrisma.state.ledgerEntries.size).toBe(initialLedgerCount);
      // Zero provider API calls made for already-succeeded attempt
      expect(mockFlw.calls.length).toBe(0);
    });

    it('supports active pending payment verification via /subscription/verify-payment', async () => {
      const txRef = 'rota_tx_sub_verify_001';
      const attempt = {
        id: 'att-sub-verify-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      mockFlw.verifyByRefResponses.set(txRef, {
        status: 'success',
        message: 'Transaction fetched successfully',
        data: {
          id: 112233,
          tx_ref: txRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/verify-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(PaymentStatus.SUCCEEDED);
      expect(res.body.paymentAttemptId).toBe(attempt.id);
    });
  });

  describe('4. Unresolved States, No Transaction Found & Network Errors', () => {
    it('keeps payment PENDING when Flutterwave returns "No transaction found"', async () => {
      const txRef = 'rota_tx_unpaid_001';
      const attempt = {
        id: 'att-unpaid-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Mock 404 No transaction found
      const notFoundErr: any = new Error('No transaction found for provider reference');
      notFoundErr.code = 'NO_TRANSACTION_FOUND';
      notFoundErr.status = 404;
      mockFlw.verifyByRefResponses.set(txRef, notFoundErr);

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(PaymentStatus.PENDING);
      expect(res.body.message).toContain('not yet been completed');

      // Database record remains PENDING
      const dbAttempt = shardPrisma.state.paymentAttempts.get(attempt.id);
      expect(dbAttempt.status).toBe(PaymentStatus.PENDING);
    });

    it('keeps payment PENDING on provider network error or timeout', async () => {
      const txRef = 'rota_tx_timeout_001';
      const attempt = {
        id: 'att-timeout-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Mock network error
      mockFlw.verifyByRefResponses.set(txRef, new Error('ETIMEDOUT: upstream provider unreachable'));

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(PaymentStatus.PENDING);

      const dbAttempt = shardPrisma.state.paymentAttempts.get(attempt.id);
      expect(dbAttempt.status).toBe(PaymentStatus.PENDING);
    });

    it('retains PENDING status when individual transaction failed, allowing customer to retry on checkout page', async () => {
      const txRef = 'rota_tx_card_declined_001';
      const attempt = {
        id: 'att-declined-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      mockFlw.verifyByRefResponses.set(txRef, {
        status: 'success',
        message: 'Transaction fetched',
        data: {
          id: 554433,
          tx_ref: txRef,
          amount: '50.00',
          currency: 'USD',
          status: 'failed', // Provider card declined
        },
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(PaymentStatus.PENDING);
      expect(res.body.failureCode).toBe('TRANSACTION_NOT_SUCCESSFUL');

      // Database status is preserved as PENDING
      const dbAttempt = shardPrisma.state.paymentAttempts.get(attempt.id);
      expect(dbAttempt.status).toBe(PaymentStatus.PENDING);
    });
  });

  describe('5. Underpayment, Overpayment & Invariant Violations', () => {
    it('rejects underpayment with AMOUNT_MISMATCH and does not activate subscription', async () => {
      const txRef = 'rota_tx_underpaid_001';
      const attempt = {
        id: 'att-underpaid-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Underpayment: paid $20 instead of $50
      mockFlw.verifyByRefResponses.set(txRef, {
        status: 'success',
        message: 'Transaction fetched',
        data: {
          id: 332211,
          tx_ref: txRef,
          amount: '20.00',
          currency: 'USD',
          status: 'successful',
        },
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.failureCode).toBe('AMOUNT_MISMATCH_UNDERPAYMENT');

      const dbSub = shardPrisma.state.subscriptions.get(teamId);
      expect(dbSub.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
    });

    it('holds overpayment for reconciliation without activating subscription', async () => {
      const txRef = 'rota_tx_overpaid_001';
      const attempt = {
        id: 'att-overpaid-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Overpayment: paid $100 instead of $50
      mockFlw.verifyByRefResponses.set(txRef, {
        status: 'success',
        message: 'Transaction fetched',
        data: {
          id: 443322,
          tx_ref: txRef,
          amount: '100.00',
          currency: 'USD',
          status: 'successful',
        },
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.failureCode).toBe('AMOUNT_MISMATCH_OVERPAYMENT');

      const dbSub = shardPrisma.state.subscriptions.get(teamId);
      expect(dbSub.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
    });
  });

  describe('6. Cooldown & Concurrency Protection', () => {
    it('enforces 10-second per-reference cooldown preventing repeated provider requests', async () => {
      const txRef = 'rota_tx_cooldown_001';
      const attempt = {
        id: 'att-cd-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      mockFlw.verifyByRefResponses.set(txRef, {
        status: 'success',
        message: 'Transaction fetched',
        data: {
          id: 778899,
          tx_ref: txRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      });

      // 1. First verification succeeds
      const res1 = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);
      expect(res1.status).toBe(200);
      expect(mockFlw.calls.length).toBe(1);

      // 2. Second verification within cooldown window returns immediately without new provider call
      const res2 = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);
      expect(res2.status).toBe(200);
      expect(mockFlw.calls.length).toBe(1); // Call count unchanged!
    });

    it('enforces atomic concurrency lock between simultaneous verification calls', async () => {
      const txRef = 'rota_tx_concurrent_001';
      const attempt = {
        id: 'att-conc-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Simulate locked state
      await limiter.acquireLock(txRef, 'existing_worker');

      const res = await request(app)
        .post(`/v1/teams/${teamId}/payments/${attempt.id}/verify`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toContain('currently in progress');
      expect(mockFlw.calls.length).toBe(0);

      await limiter.releaseLock(txRef);
    });
  });

  describe('7. Payment Sweeper (Dual-Tier Reconciliation)', () => {
    it('Tier 1 sweeps and activates PENDING payments aged 5m to 24h', async () => {
      const txRef = 'rota_tx_sweep_tier1';
      const now = Date.now();
      const attempt = {
        id: 'att-sweep-1',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(now - 15 * 60 * 1000), // 15 minutes old
        updatedAt: new Date(now - 15 * 60 * 1000),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      mockFlw.verifyByRefResponses.set(txRef, {
        status: 'success',
        message: 'Fetched',
        data: {
          id: 665544,
          tx_ref: txRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      });

      const sweeper = new PaymentSweeper({
        shard0Client: shardPrisma.prisma as any,
        shard1Client: null,
        paymentProcessor: processor,
        verificationLimiter: limiter,
      });

      const summary = await sweeper.sweepTier1();
      expect(summary.scanned).toBe(1);
      expect(summary.activated).toBe(1);

      const updated = shardPrisma.state.paymentAttempts.get(attempt.id);
      expect(updated.status).toBe(PaymentStatus.SUCCEEDED);
    });

    it('Tier 2 reconciles older unresolved attempts (>24h) and retains PENDING with audit notice', async () => {
      const txRef = 'rota_tx_sweep_tier2';
      const now = Date.now();
      const attempt = {
        id: 'att-sweep-old',
        teamId,
        subscriptionId: 'sub-verify-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: txRef,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(now - 48 * 60 * 60 * 1000), // 48 hours old
        updatedAt: new Date(now - 48 * 60 * 60 * 1000),
      };
      shardPrisma.state.paymentAttempts.set(attempt.id, attempt);

      // Flutterwave reports no transaction found
      const notFoundErr: any = new Error('No transaction found');
      notFoundErr.code = 'NO_TRANSACTION_FOUND';
      notFoundErr.status = 404;
      mockFlw.verifyByRefResponses.set(txRef, notFoundErr);

      const sweeper = new PaymentSweeper({
        shard0Client: shardPrisma.prisma as any,
        shard1Client: null,
        paymentProcessor: processor,
        verificationLimiter: limiter,
      });

      const summary = await sweeper.sweepTier2();
      expect(summary.scanned).toBe(1);
      expect(summary.retainedPending).toBe(1);

      // Crucial: attempt remains PENDING and was NOT dropped or deleted
      const updated = shardPrisma.state.paymentAttempts.get(attempt.id);
      expect(updated.status).toBe(PaymentStatus.PENDING);
    });
  });

  describe('8. Redis Unavailability & Fallback', () => {
    it('operates reliably without crashing when Redis is disconnected', async () => {
      // By default without allowInMemoryFallback, limiter strictly fails closed (Blocker 2)
      const failClosedLimiter = new PaymentVerificationLimiter({
        redisClient: null,
      });

      const acquired = await failClosedLimiter.acquireLock('test-ref-offline');
      expect(acquired).toBe(false);

      const globalLimit = await failClosedLimiter.checkGlobalLimit();
      expect(globalLimit.allowed).toBe(false);
      expect(globalLimit.retryAfter).toBe(30);

      const cooldown = await failClosedLimiter.isCooldownActive('test-ref-offline');
      expect(cooldown).toBe(true);

      // When allowInMemoryFallback is explicitly enabled, it operates with in-memory fallback
      const fallbackLimiter = new PaymentVerificationLimiter({
        redisClient: null,
        allowInMemoryFallback: true,
      });

      const memAcquired = await fallbackLimiter.acquireLock('test-ref-offline');
      expect(memAcquired).toBe(true);

      const secondAcquired = await fallbackLimiter.acquireLock('test-ref-offline');
      expect(secondAcquired).toBe(false);

      await fallbackLimiter.releaseLock('test-ref-offline');
      const thirdAcquired = await fallbackLimiter.acquireLock('test-ref-offline');
      expect(thirdAcquired).toBe(true);
    });

    it('does not release another worker\'s lock when an ownership token is supplied', async () => {
      const limiter = new PaymentVerificationLimiter({
        redisClient: null,
        allowInMemoryFallback: true,
      });
      const ref = 'rota_tx_lock_token_test';

      expect(await limiter.acquireLock(ref, 'manual')).toBe(true);
      await limiter.releaseLock(ref, 'sweeper');
      expect(await limiter.acquireLock(ref, 'sweeper')).toBe(false);

      await limiter.releaseLock(ref, 'manual');
      expect(await limiter.acquireLock(ref, 'sweeper')).toBe(true);
    });
  });
});
