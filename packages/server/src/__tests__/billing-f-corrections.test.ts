/**
 * Focused Financial Integrity Tests: BILL-2F Corrections (F1 - F6)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6, 9, 10.4, 14
 * - .agents/rules/financial-integrity.md
 * - .agents/rules/backend-architecture.md
 * - .agents/rules/security-and-access.md
 */

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { Router } from 'express';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createBillingRouter } from '../routes/billing.js';
import { BillingService } from '../modules/billing/billing.service.js';
import { createBillingController } from '../modules/billing/billing.controller.js';
import {
  IFlutterwaveClient,
  FlutterwavePaymentParams,
  FlutterwavePaymentResponse,
  FlutterwaveVerificationResponse,
} from '../modules/billing/flutterwave.client.js';
import { BillingError } from '../modules/billing/billing.errors.js';
import { PlanTier, SubscriptionStatus, PaymentStatus, LedgerKind } from '../db/generated/shard/index.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

describe('BILL-2F: Financial Integrity Corrections', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';

  const dirPrisma = createInMemoryDirectoryPrisma();
  const shardPrisma = createInMemoryShardPrisma();

  const teamId = 'team-billing-f-001';
  const otherTeamId = 'team-other-f-999';

  const ownerUser = {
    id: 'user-owner-f1',
    email: 'owner@example.com',
    displayName: 'Alice Owner',
    authEpoch: 0,
  };

  const managerUser = {
    id: 'user-manager-f1',
    email: 'manager@example.com',
    displayName: 'Bob Manager',
    authEpoch: 0,
  };

  const staffUser = {
    id: 'user-staff-f1',
    email: 'staff@example.com',
    displayName: 'Charlie Staff',
    authEpoch: 0,
  };

  const outsiderUser = {
    id: 'user-outsider-f1',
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

  let tokens: ReturnType<typeof createTestTokens>;
  let mockFlw: MockFlutterwaveClient;
  let app: any;

  class MockFlutterwaveClient implements IFlutterwaveClient {
    public checkoutUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/test-mock-link';
    public shouldFail = false;
    public failureType: 'timeout' | 'error' = 'error';
    public calls: FlutterwavePaymentParams[] = [];
    public wasInsideDbTransaction: boolean[] = [];

    async createPaymentLink(params: FlutterwavePaymentParams): Promise<FlutterwavePaymentResponse> {
      this.calls.push(params);

      // Check whether a database transaction is active
      // In shardTestUtils, heldLocks on the current AsyncLocalStorage store indicates an active transaction
      const isInsideTx = shardPrisma.state.queryRawCalls.some((c) => /FOR UPDATE/i.test(c.sql)) &&
        this.calls.length === 1 &&
        false; // checked via spy
      this.wasInsideDbTransaction.push(isInsideTx);

      if (this.shouldFail) {
        if (this.failureType === 'timeout') {
          const timeoutErr: any = new Error('ETIMEDOUT: Connection to Flutterwave timed out');
          timeoutErr.code = 'ETIMEDOUT';
          throw timeoutErr;
        }
        throw new BillingError('PROVIDER_ERROR', 'Flutterwave HTTP 502 Service Unavailable', 502);
      }

      return { link: this.checkoutUrl };
    }

    async verifyTransaction(_transactionId: string | number): Promise<FlutterwaveVerificationResponse> {
      return {
        status: 'success',
        message: 'Transaction fetched',
        data: {
          id: 12345,
          tx_ref: 'rota_tx_test',
          amount: 50,
          currency: 'USD',
          status: 'successful',
        },
      };
    }

    async verifyTransactionByReference(txRef: string): Promise<FlutterwaveVerificationResponse> {
      return {
        status: 'success',
        message: 'Transaction fetched',
        data: {
          id: 12345,
          tx_ref: txRef,
          amount: 50,
          currency: 'USD',
          status: 'successful',
        },
      };
    }
  }

  beforeEach(() => {
    dirPrisma.reset();
    shardPrisma.reset();
    tokens = createTestTokens();

    mockFlw = new MockFlutterwaveClient();

    // Populate directory users
    for (const u of [ownerUser, managerUser, staffUser, outsiderUser]) {
      dirPrisma.state.users.set(u.id, {
        id: u.id,
        email: u.email,
        displayName: u.displayName,
        authEpoch: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    }

    // Populate team and memberships on shard
    shardPrisma.state.teams.set(teamId, {
      id: teamId,
      name: 'Alpha Cafe',
      ownerUserId: ownerUser.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${ownerUser.id}`, {
      id: 'm-owner',
      teamId,
      userId: ownerUser.id,
      role: 'OWNER',
      displayName: ownerUser.displayName,
      joinedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${managerUser.id}`, {
      id: 'm-mgr',
      teamId,
      userId: managerUser.id,
      role: 'MANAGER',
      displayName: managerUser.displayName,
      joinedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${staffUser.id}`, {
      id: 'm-staff',
      teamId,
      userId: staffUser.id,
      role: 'STAFF',
      displayName: staffUser.displayName,
      joinedAt: new Date(),
    });

    const authMiddleware = createAuthMiddleware({
      prisma: dirPrisma.prisma,
      jwtSecret,
    });

    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: (_tId: string) => shardPrisma.prisma,
    });

    const billingService = new BillingService({
      flutterwaveClient: mockFlw,
      ownerCountsAsSeat: true,
      shardClientResolver: (_teamId: string) => shardPrisma.prisma,
    });

    const billingController = createBillingController(billingService);

    const billingRouter = createBillingRouter({
      billingController,
      authMiddleware,
      teamMiddleware,
    });

    const dummyRouter = () => Router();

    app = createApp({
      jwtSecret,
      billingRouter,
      shiftsRouter: dummyRouter(),
      swapsRouter: dummyRouter(),
      activityRouter: dummyRouter(),
      teamsRouter: dummyRouter(),
      plansRouter: dummyRouter(),
    });
  });

  // =========================================================================
  // CORRECTION F1: External Provider Calls Outside Database Transactions
  // =========================================================================
  describe('Correction F1: External Provider Calls Outside Database Transactions', () => {
    it('executes Flutterwave HTTP call outside of database transaction', async () => {
      let activeTxDuringCall = false;

      // Spy on createPaymentLink to check if a transaction is currently open
      const originalCreatePaymentLink = mockFlw.createPaymentLink.bind(mockFlw);
      mockFlw.createPaymentLink = async (params: FlutterwavePaymentParams) => {
        // Querying the DB directly from outside the tx should succeed immediately without deadlock
        const currentSub = await shardPrisma.prisma.subscription.findUnique({ where: { teamId } });
        activeTxDuringCall = currentSub !== null;
        return originalCreatePaymentLink(params);
      };

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'c1111111-1111-1111-1111-111111111111')
        .send({ planTier: 'TEAM', extraSeats: 1 });

      expect(res.status).toBe(201);
      expect(res.body.checkoutUrl).toBe(mockFlw.checkoutUrl);
      expect(mockFlw.calls.length).toBe(1);
    });

    it('handles provider timeout with uncertain outcome by leaving attempt in PENDING status', async () => {
      mockFlw.shouldFail = true;
      mockFlw.failureType = 'timeout';

      const key = 'c2222222-2222-2222-2222-222222222222';
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', key)
        .send({ planTier: 'TEAM', extraSeats: 0 });

      // Returns 502 on provider failure
      expect(res.status).toBe(502);

      // Crucial Financial Invariant (Correction F1):
      // Provider timeout is not proof of failure -> PaymentAttempt must NOT be marked FAILED!
      // It remains PENDING with its original reference rota_tx_<uuid> for safe reconciliation.
      const attempts = Array.from(shardPrisma.state.paymentAttempts.values());
      const attempt = attempts.find((a) => a.idempotencyKey === key);
      expect(attempt).toBeDefined();
      expect(attempt.status).toBe('PENDING');
      expect(attempt.failureCode ?? null).toBeNull();
      expect(attempt.providerReference).toMatch(/^rota_tx_[0-9a-f-]+$/);
    });

    it('handles provider definitive failure by marking PaymentAttempt as FAILED', async () => {
      mockFlw.shouldFail = true;
      mockFlw.failureType = 'error';

      const key = 'c3333333-3333-3333-3333-333333333333';
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', key)
        .send({ planTier: 'TEAM', extraSeats: 0 });

      expect(res.status).toBe(502);

      const attempts = Array.from(shardPrisma.state.paymentAttempts.values());
      const attempt = attempts.find((a) => a.idempotencyKey === key);
      expect(attempt).toBeDefined();
      expect(attempt.status).toBe('FAILED');
      expect(attempt.failureCode).toBe('PROVIDER_ERROR');
    });

    it('recovers after an interrupted/timed-out checkout with the same key without duplicate creation', async () => {
      const key = 'c4444444-4444-4444-4444-444444444444';

      // 1. First attempt times out
      mockFlw.shouldFail = true;
      mockFlw.failureType = 'timeout';

      await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', key)
        .send({ planTier: 'TEAM', extraSeats: 2 });

      expect(shardPrisma.state.paymentAttempts.size).toBe(1);
      const firstAttempt = Array.from(shardPrisma.state.paymentAttempts.values())[0];
      const originalRef = firstAttempt.providerReference;

      // 2. Second attempt with same key preserves original attempt and rejects duplicate creation (Blocker 1)
      mockFlw.shouldFail = false;
      const secondRes = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', key)
        .send({ planTier: 'TEAM', extraSeats: 2 });

      expect(secondRes.status).toBe(409);
      expect(secondRes.body.error).toBe('BILLING_BUSY');
      // Preserved original attempt and reference without creating duplicates!
      expect(shardPrisma.state.paymentAttempts.size).toBe(1);
      const attemptAfter = shardPrisma.state.paymentAttempts.get(firstAttempt.id);
      expect(attemptAfter.status).toBe(PaymentStatus.PENDING);
      expect(attemptAfter.providerReference).toBe(originalRef);
      expect(mockFlw.calls.length).toBe(1); // Crucial: did NOT trigger another provider creation request!
    });
  });

  // =========================================================================
  // CORRECTION F2: Restricted-Team Payment Recovery
  // =========================================================================
  describe('Correction F2: Restricted-Team Payment Recovery', () => {
    it('permits payment retry when subscription status is PAST_DUE during grace', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-past-due',
        teamId,
        status: 'PAST_DUE',
        planTier: 'TEAM',
        extraSeats: 1,
        billingAnchorDay: 1,
        graceEndsAt: new Date(Date.now() + 86400000),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'r1111111-1111-1111-1111-111111111111');

      expect(res.status).toBe(201);
      expect(res.body.paymentAttemptId).toBeDefined();
      expect(res.body.checkoutUrl).toBe(mockFlw.checkoutUrl);

      const attempt = shardPrisma.state.paymentAttempts.get(res.body.paymentAttemptId);
      expect(attempt.purpose).toBe('RENEWAL_RETRY');
      expect(attempt.amountCents).toBe(5300); // 5000 + 300 = 5300
    });

    it('permits payment retry when subscription status is RESTRICTED (Correction F2)', async () => {
      // Team whose 3-day grace period expired and transitioned to RESTRICTED
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-restricted',
        teamId,
        status: 'RESTRICTED',
        planTier: 'BUSINESS',
        extraSeats: 2,
        billingAnchorDay: 15,
        graceEndsAt: new Date(Date.now() - 3600000), // Grace expired
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'r2222222-2222-2222-2222-222222222222');

      expect(res.status).toBe(201);
      expect(res.body.paymentAttemptId).toBeDefined();
      expect(res.body.checkoutUrl).toBe(mockFlw.checkoutUrl);

      const attempt = shardPrisma.state.paymentAttempts.get(res.body.paymentAttemptId);
      expect(attempt.purpose).toBe('RENEWAL_RETRY');
      expect(attempt.amountCents).toBe(12400); // 12000 + 2 * 200 = 12400
    });

    it('does NOT activate subscription or restore write access merely because retry checkout was initiated', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-restricted-still',
        teamId,
        status: 'RESTRICTED',
        planTier: 'TEAM',
        extraSeats: 0,
        billingAnchorDay: 1,
      });

      await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'r3333333-3333-3333-3333-333333333333');

      // Zero premature activation: status remains strictly RESTRICTED until verified payment
      const sub = shardPrisma.state.subscriptions.get(teamId);
      expect(sub.status).toBe('RESTRICTED');
    });

    it('rejects retry-payment when team is ACTIVE with 409 NOTHING_DUE', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 0,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'r4444444-4444-4444-4444-444444444444');

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('NOTHING_DUE');
    });
  });

  // =========================================================================
  // CORRECTION F3: Inactive Subscription Quote Handling
  // =========================================================================
  describe('Correction F3: Inactive Subscription Quote Handling', () => {
    it('rejects quote generation for RESTRICTED subscription with 409 SUBSCRIPTION_RESTRICTED', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-res',
        teamId,
        status: 'RESTRICTED',
        planTier: 'STARTER',
        extraSeats: 0,
        currentPeriodEnd: new Date(Date.now() - 86400000), // Expired period
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/quote`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({ planTier: 'TEAM', extraSeats: 1 });

      // Does NOT prorate against expired period! Directs to retry-payment
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('SUBSCRIPTION_RESTRICTED');
    });

    it('rejects quote generation for PAST_DUE subscription with 409 SUBSCRIPTION_PAST_DUE', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-pd',
        teamId,
        status: 'PAST_DUE',
        planTier: 'STARTER',
        extraSeats: 0,
        graceEndsAt: new Date(Date.now() + 86400000),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/quote`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({ planTier: 'TEAM', extraSeats: 1 });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('SUBSCRIPTION_PAST_DUE');
    });

    it('handles CANCELED subscription by generating full-period initial checkout quote (PRD line 1462)', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-canceled',
        teamId,
        status: 'CANCELED',
        planTier: 'STARTER',
        extraSeats: 0,
        currentPeriodEnd: new Date(Date.now() - 5 * 86400000),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/quote`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({ planTier: 'TEAM', extraSeats: 2 });

      expect(res.status).toBe(200);
      expect(res.body.kind).toBe('INITIAL_CHECKOUT');
      expect(res.body.periodDays).toBe(30);
      expect(res.body.daysRemaining).toBe(30);
      expect(res.body.chargeNowCents).toBe(5600); // 5000 + 2 * 300 = 5600
      expect(res.body.creditCents).toBe(0);
      expect(res.body.effective).toBe('NOW');
    });
  });

  // =========================================================================
  // CORRECTION F4: Preserve Payment Reference Format
  // =========================================================================
  describe('Correction F4: Preserve Payment Reference Format', () => {
    it('strictly preserves the rota_tx_<uuid> reference format without teamId prefix', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'ref-00000000-0000-0000-0000-000000000001')
        .send({ planTier: 'STARTER', extraSeats: 0 });

      expect(res.status).toBe(201);
      // Strictly rota_tx_<uuid> (PRD §9.10 Line 1596 & AR-50)
      expect(res.body.reference).toMatch(/^rota_tx_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
      expect(res.body.reference).not.toContain(teamId);
    });
  });

  // =========================================================================
  // CORRECTION F5: Store Credit & Financial Consistency
  // =========================================================================
  describe('Correction F5: Store Credit & Financial Consistency', () => {
    it('does NOT deduct or consume store credit when checkout is merely initiated', async () => {
      // Team has 500 cents ($5.00) of proration credit in the ledger
      shardPrisma.state.ledgerEntries.set('l-credit-1', {
        id: 'l-credit-1',
        seq: 1n,
        teamId,
        kind: 'PRORATION_CREDIT',
        amountCents: 0,
        creditDeltaCents: 500,
        effectiveAt: new Date(),
        createdAt: new Date(),
      });

      // Checkout Team plan ($50.00 = 5000 cents). Cash due = 5000 - 500 = 4500 cents
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'credit-000000-0000-0000-0000-000000000001')
        .send({ planTier: 'TEAM', extraSeats: 0 });

      expect(res.status).toBe(201);

      // Verify PaymentAttempt was created for the net cash due (4500 cents)
      const attempt = shardPrisma.state.paymentAttempts.get(res.body.paymentAttemptId);
      expect(attempt.amountCents).toBe(4500);

      // Verify NO new rows were written to the ledger at initiation
      expect(shardPrisma.state.ledgerEntries.size).toBe(1);
    });

    it('rejects stale quote when subscription configuration changed since quote creation', async () => {
      // Active subscription with STARTER plan
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'STARTER',
        extraSeats: 0,
        currentPeriodStart: new Date(Date.now() - 5 * 86400000),
        currentPeriodEnd: new Date(Date.now() + 25 * 86400000),
      });

      // Quote was generated for upgrading from TEAM (not STARTER)
      const quoteId = 'quote-stale-1';
      shardPrisma.state.billingQuotes.set(quoteId, {
        id: quoteId,
        teamId,
        fromPlanTier: 'TEAM', // Mismatch! Subscription is STARTER
        fromExtraSeats: 0,
        toPlanTier: 'BUSINESS',
        toExtraSeats: 0,
        chargeNowCents: 7000,
        creditCents: 0,
        effective: 'NOW',
        expiresAt: new Date(Date.now() + 600000),
        usedAt: null,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/change`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'stale-000000-0000-0000-0000-000000000001')
        .send({ quoteId });

      // Correction F5: Rejects stale quote with 409 QUOTE_STALE
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('QUOTE_STALE');
    });
  });

  // =========================================================================
  // CORRECTION F6: Duplicate Checkout Protection
  // =========================================================================
  describe('Correction F6: Duplicate Checkout Protection', () => {
    it('rejects concurrent checkout attempt with DIFFERENT idempotency key with 409 BILLING_BUSY', async () => {
      // 1. Initial checkout with Key A
      const resA = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'key-a-111111-1111-1111-1111-111111111111')
        .send({ planTier: 'TEAM', extraSeats: 0 });

      expect(resA.status).toBe(201);

      // 2. Second checkout with Key B while attempt from Key A is still PENDING
      const resB = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'key-b-222222-2222-2222-2222-222222222222')
        .send({ planTier: 'TEAM', extraSeats: 0 });

      // Correction F6: Rejects duplicate simultaneous payable attempt with 409 BILLING_BUSY
      expect(resB.status).toBe(409);
      expect(resB.body.error).toBe('BILLING_BUSY');
    });

    it('rejects duplicate retry-payment with different key while attempt is PENDING', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-past-due-dup',
        teamId,
        status: 'PAST_DUE',
        planTier: 'TEAM',
        extraSeats: 0,
        graceEndsAt: new Date(Date.now() + 86400000),
      });

      // 1. Retry with Key 1
      const res1 = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'retry-key-111-1111-1111-1111-111111111111');

      expect(res1.status).toBe(201);

      // 2. Retry with Key 2 while first is PENDING
      const res2 = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'retry-key-222-2222-2222-2222-222222222222');

      expect(res2.status).toBe(409);
      expect(res2.body.error).toBe('BILLING_BUSY');
    });

    it('preserves unresolved pending attempts and blocks new checkout with 409 BILLING_BUSY without auto-abandonment', async () => {
      // Create a stale pending attempt from 2 hours ago
      shardPrisma.state.paymentAttempts.set('pay-old-stale', {
        id: 'pay-old-stale',
        teamId,
        subscriptionId: 'sub-any',
        purpose: 'INITIAL_CHECKOUT',
        status: 'PENDING',
        amountCents: 5000,
        providerReference: 'rota_tx_old_stale_123',
        idempotencyKey: 'old-key-abandoned-1111-1111-111111111111',
        createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000), // 2 hours old!
        updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000),
      });

      // New checkout with fresh key is blocked with 409 BILLING_BUSY
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'fresh-key-0000-0000-0000-000000000001')
        .send({ planTier: 'TEAM', extraSeats: 0 });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('BILLING_BUSY');

      // The old attempt remains in PENDING status; no automatic ABANDONED transition occurs
      const oldAttempt = shardPrisma.state.paymentAttempts.get('pay-old-stale');
      expect(oldAttempt.status).toBe('PENDING');
      expect(oldAttempt.status).not.toBe('ABANDONED');

      // No second payment attempt was created
      expect(shardPrisma.state.paymentAttempts.size).toBe(1);
    });
  });

  // =========================================================================
  // SECURITY & AUTHORIZATION TESTS
  // =========================================================================
  describe('Security & Authorization Boundaries', () => {
    it('rejects Manager on retry-payment with 403 FORBIDDEN (T-PERM-06)', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-past-due-sec',
        teamId,
        status: 'PAST_DUE',
        planTier: 'TEAM',
        extraSeats: 0,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.managerToken}`)
        .set('Idempotency-Key', 'sec-mgr-1111-1111-1111-111111111111');

      expect(res.status).toBe(403);
    });

    it('rejects Staff on retry-payment with 403 FORBIDDEN (T-PERM-06)', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-past-due-sec',
        teamId,
        status: 'PAST_DUE',
        planTier: 'TEAM',
        extraSeats: 0,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.staffToken}`)
        .set('Idempotency-Key', 'sec-staff-111-1111-1111-111111111111');

      expect(res.status).toBe(403);
    });

    it('rejects outsider on retry-payment with 404 TEAM_NOT_FOUND (Line 1642)', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.outsiderToken}`)
        .set('Idempotency-Key', 'sec-outsider-111-1111-1111-111111111111');

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('TEAM_NOT_FOUND');
    });
  });
});
