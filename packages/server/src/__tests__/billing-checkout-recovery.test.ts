/**
 * Integration Tests: Phase 3 Pending Checkout Recovery & Safe Resumption
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 8.4, 9.8, 9.10, 10.4, 11.4
 * - .agents/rules/financial-integrity.md
 * - Phase 3 Requirements 7.1 through 7.5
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
import { PaymentProcessor } from '../modules/billing/payment.processor.js';
import { PaymentVerificationLimiter } from '../modules/billing/payment-verification.limiter.js';
import {
  IFlutterwaveClient,
  FlutterwavePaymentParams,
  FlutterwavePaymentResponse,
  FlutterwaveVerificationResponse,
} from '../modules/billing/flutterwave.client.js';
import { PlanTier, SubscriptionStatus, PaymentStatus, PaymentPurpose } from '../db/generated/shard/index.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

describe('Phase 3: Pending Checkout Recovery & Safe Resumption', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';

  const dirPrisma = createInMemoryDirectoryPrisma();
  const shardPrisma = createInMemoryShardPrisma();

  const teamId = 'team-recovery-001';
  const otherTeamId = 'team-other-999';

  const ownerUser = {
    id: 'user-owner-rec',
    email: 'owner@rec.test',
    displayName: 'Alice Owner',
    authEpoch: 0,
  };

  const managerUser = {
    id: 'user-manager-rec',
    email: 'manager@rec.test',
    displayName: 'Bob Manager',
    authEpoch: 0,
  };

  const staffUser = {
    id: 'user-staff-rec',
    email: 'staff@rec.test',
    displayName: 'Charlie Staff',
    authEpoch: 0,
  };

  function createTestTokens() {
    return {
      ownerToken: signAccessToken({ sub: ownerUser.id, sid: 'fam-rec-1', epoch: 0 }, jwtSecret, 3600),
      managerToken: signAccessToken({ sub: managerUser.id, sid: 'fam-rec-2', epoch: 0 }, jwtSecret, 3600),
      staffToken: signAccessToken({ sub: staffUser.id, sid: 'fam-rec-3', epoch: 0 }, jwtSecret, 3600),
    };
  }

  class MockFlutterwaveClient implements IFlutterwaveClient {
    public calls: string[] = [];

    async createPaymentLink(params: FlutterwavePaymentParams): Promise<FlutterwavePaymentResponse> {
      this.calls.push(`create:${params.tx_ref}`);
      return { link: `https://checkout.flutterwave.com/v3/hosted/pay/mock_${params.tx_ref}` };
    }

    async verifyTransaction(_id: string | number): Promise<FlutterwaveVerificationResponse> {
      throw new Error('Not implemented in recovery tests');
    }

    async verifyTransactionByReference(_txRef: string): Promise<FlutterwaveVerificationResponse> {
      throw new Error('Not implemented in recovery tests');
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

    // Populate shard team
    shardPrisma.state.teams.set(teamId, {
      id: teamId,
      name: 'Recovery Test Team',
      ownerUserId: ownerUser.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${ownerUser.id}`, {
      id: 'mem-owner',
      teamId,
      userId: ownerUser.id,
      role: 'OWNER',
      displayName: 'Alice Owner',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${managerUser.id}`, {
      id: 'mem-manager',
      teamId,
      userId: managerUser.id,
      role: 'MANAGER',
      displayName: 'Bob Manager',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${staffUser.id}`, {
      id: 'mem-staff',
      teamId,
      userId: staffUser.id,
      role: 'STAFF',
      displayName: 'Charlie Staff',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.subscriptions.set(teamId, {
      id: 'sub-rec-1',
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
    limiter = new PaymentVerificationLimiter({ redisClient: null });
    processor = new PaymentProcessor({
      flutterwaveClient: mockFlw,
      shard0Client: shardPrisma.prisma as any,
      shard1Client: null,
      getShardClientForTeam: () => shardPrisma.prisma as any,
    });

    billingService = new BillingService({
      flutterwaveClient: mockFlw,
      paymentProcessor: processor,
      verificationLimiter: limiter,
      shardClientResolver: () => shardPrisma.prisma as any,
    });

    const billingController = createBillingController(billingService);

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

  describe('1. GET /v1/teams/:teamId/subscription/pending-checkout', () => {
    it('enforces authentication (401)', async () => {
      const res = await request(app).get(`/v1/teams/${teamId}/subscription/pending-checkout`);
      expect(res.status).toBe(401);
    });

    it('enforces Owner-only RBAC (403 for Manager and Staff)', async () => {
      const resManager = await request(app)
        .get(`/v1/teams/${teamId}/subscription/pending-checkout`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);
      expect(resManager.status).toBe(403);

      const resStaff = await request(app)
        .get(`/v1/teams/${teamId}/subscription/pending-checkout`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);
      expect(resStaff.status).toBe(403);
    });

    it('returns hasPendingCheckout: false when no pending attempts exist', async () => {
      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription/pending-checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.hasPendingCheckout).toBe(false);
      expect(res.body.pendingCheckout).toBeNull();
      expect(mockFlw.calls.length).toBe(0); // Strictly read-only
    });

    it('returns authoritative pending checkout details when an unresolved checkout exists', async () => {
      const attemptId = 'att-rec-1';
      const ref = 'rota_tx_rec_001';
      const idemKey = 'idem-rec-key-1';
      const checkoutUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/mock_rec_001';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: ref,
        providerCurrency: 'USD',
        idempotencyKey: idemKey,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date('2026-11-24T20:00:00Z'),
        updatedAt: new Date('2026-11-24T20:00:00Z'),
      });

      shardPrisma.state.idempotencyRecords.set(`${teamId}:${ownerUser.id}:${idemKey}`, {
        id: 'idem-rec-row-1',
        teamId,
        userId: ownerUser.id,
        key: idemKey,
        method: 'POST',
        path: `/v1/teams/${teamId}/subscription/checkout`,
        requestHash: 'hash123',
        status: 'COMPLETED',
        responseStatus: 201,
        responseBody: {
          paymentAttemptId: attemptId,
          checkoutUrl,
          reference: ref,
        },
        createdAt: new Date('2026-11-24T20:00:00Z'),
        expiresAt: new Date('2026-12-01T20:00:00Z'),
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription/pending-checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.hasPendingCheckout).toBe(true);
      expect(res.body.pendingCheckout).toBeDefined();
      expect(res.body.pendingCheckout.paymentAttemptId).toBe(attemptId);
      expect(res.body.pendingCheckout.targetPlanTier).toBe('TEAM');
      expect(res.body.pendingCheckout.targetExtraSeats).toBe(0);
      expect(res.body.pendingCheckout.amountCents).toBe(5000);
      expect(res.body.pendingCheckout.currency).toBe('USD');
      expect(res.body.pendingCheckout.providerReference).toBe(ref);
      expect(res.body.pendingCheckout.checkoutUrl).toBe(checkoutUrl);
      expect(res.body.pendingCheckout.status).toBe('PENDING');
      expect(mockFlw.calls.length).toBe(0);
    });

    it('returns checkoutUrl: null when IdempotencyRecord has expired or is missing', async () => {
      const attemptId = 'att-rec-expired-idem';
      const ref = 'rota_tx_rec_expired';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: ref,
        providerCurrency: 'USD',
        idempotencyKey: 'idem-expired-or-missing',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription/pending-checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.hasPendingCheckout).toBe(true);
      expect(res.body.pendingCheckout.paymentAttemptId).toBe(attemptId);
      expect(res.body.pendingCheckout.checkoutUrl).toBeNull();
    });
  });

  describe('2. POST /v1/teams/:teamId/subscription/resume-checkout', () => {
    it('enforces authentication (401) and Owner role (403)', async () => {
      const resUnauth = await request(app).post(`/v1/teams/${teamId}/subscription/resume-checkout`);
      expect(resUnauth.status).toBe(401);

      const resStaff = await request(app)
        .post(`/v1/teams/${teamId}/subscription/resume-checkout`)
        .set('Authorization', `Bearer ${tokens.staffToken}`);
      expect(resStaff.status).toBe(403);
    });

    it('returns 404 NO_PENDING_CHECKOUT when no pending checkout exists', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/resume-checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('NO_PENDING_CHECKOUT');
    });

    it('resumes checkout cleanly with existing attempt and recoverable checkoutUrl', async () => {
      const attemptId = 'att-rec-resume';
      const ref = 'rota_tx_rec_resume';
      const idemKey = 'idem-rec-resume';
      const checkoutUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/resume_link';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: ref,
        providerCurrency: 'USD',
        idempotencyKey: idemKey,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      shardPrisma.state.idempotencyRecords.set(`${teamId}:${ownerUser.id}:${idemKey}`, {
        id: 'idem-rec-row-resume',
        teamId,
        userId: ownerUser.id,
        key: idemKey,
        method: 'POST',
        path: `/v1/teams/${teamId}/subscription/checkout`,
        requestHash: 'hash',
        status: 'COMPLETED',
        responseStatus: 201,
        responseBody: {
          paymentAttemptId: attemptId,
          checkoutUrl,
          reference: ref,
        },
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/resume-checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.paymentAttemptId).toBe(attemptId);
      expect(res.body.checkoutUrl).toBe(checkoutUrl);
      expect(res.body.reference).toBe(ref);
      expect(res.body.resumed).toBe(true);
      expect(mockFlw.calls.length).toBe(0); // Reused without new external API call
    });

    it('returns 409 PENDING_CHECKOUT_RECONCILIATION_REQUIRED when checkoutUrl cannot be recovered', async () => {
      const attemptId = 'att-rec-missing-url';
      const ref = 'rota_tx_missing_url';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: ref,
        providerCurrency: 'USD',
        idempotencyKey: 'idem-missing-url',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/resume-checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('PENDING_CHECKOUT_RECONCILIATION_REQUIRED');
      expect(res.body.details?.paymentAttemptId).toBe(attemptId);
    });
  });

  describe('3. Matching Checkout Initiation & Conflict Prevention', () => {
    it('rejects new checkout initiation with 409 BILLING_BUSY when an unresolved attempt exists (Correction F6) and enables resumption', async () => {
      const attemptId = 'att-rec-same-plan';
      const ref = 'rota_tx_same_plan';
      const origIdemKey = 'idem-orig-key';
      const checkoutUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/same_plan_link';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: ref,
        providerCurrency: 'USD',
        idempotencyKey: origIdemKey,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      shardPrisma.state.idempotencyRecords.set(`${teamId}:${ownerUser.id}:${origIdemKey}`, {
        id: 'idem-orig-row',
        teamId,
        userId: ownerUser.id,
        key: origIdemKey,
        method: 'POST',
        path: `/v1/teams/${teamId}/subscription/checkout`,
        requestHash: 'hash',
        status: 'COMPLETED',
        responseStatus: 201,
        responseBody: {
          paymentAttemptId: attemptId,
          checkoutUrl,
          reference: ref,
        },
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
      });

      // User submits a new checkout request for TEAM plan with a different key
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'new-idem-key-for-same-plan')
        .send({
          planTier: 'TEAM',
          extraSeats: 0,
        });

      // Correction F6: Rejects duplicate checkout with 409 BILLING_BUSY
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('BILLING_BUSY');
      expect(res.body.details?.pendingAttemptId).toBe(attemptId);

      // Verify no duplicate PaymentAttempt was created
      const attemptsForTeam = Array.from(shardPrisma.state.paymentAttempts.values()).filter(
        (a) => a.teamId === teamId
      );
      expect(attemptsForTeam.length).toBe(1);

      // Verify user can seamlessly resume via resume-checkout
      const resumeRes = await request(app)
        .post(`/v1/teams/${teamId}/subscription/resume-checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(resumeRes.status).toBe(200);
      expect(resumeRes.body.paymentAttemptId).toBe(attemptId);
      expect(resumeRes.body.checkoutUrl).toBe(checkoutUrl);
      expect(resumeRes.body.resumed).toBe(true);
    });

    it('rejects checkout with 409 BILLING_BUSY when requested plan differs from pending attempt', async () => {
      const attemptId = 'att-rec-busy';
      const ref = 'rota_tx_busy';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: ref,
        providerCurrency: 'USD',
        idempotencyKey: 'idem-busy',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Attempt to initiate checkout for BUSINESS plan
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'different-plan-idem-key')
        .send({
          planTier: 'BUSINESS',
          extraSeats: 0,
        });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('BILLING_BUSY');
      expect(res.body.details?.pendingAttemptId).toBe(attemptId);
      expect(res.body.details?.pendingPlanTier).toBe('TEAM');
    });

    it('rejects checkout with 409 BILLING_BUSY when requested extraSeats differ', async () => {
      const attemptId = 'att-rec-seats-diff';
      const ref = 'rota_tx_seats_diff';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: ref,
        providerCurrency: 'USD',
        idempotencyKey: 'idem-seats-diff',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      // Attempt to initiate checkout for TEAM with 5 extra seats
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'different-seats-idem-key')
        .send({
          planTier: 'TEAM',
          extraSeats: 5,
        });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('BILLING_BUSY');
      expect(res.body.details?.pendingAttemptId).toBe(attemptId);
      expect(res.body.details?.pendingExtraSeats).toBe(0);
    });
  });

  describe('BUG-035: Atomic Checkout URL Persistence and Row Locking', () => {
    it('executes SELECT ... FOR UPDATE row lock and persists valid checkout URL atomically', async () => {
      const attemptId = 'att-persist-valid';
      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: 'tx_persist_valid',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-persist-valid',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const validUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/valid_token_12345';
      await (billingService as any).persistValidatedCheckoutUrl(shardPrisma.prisma, attemptId, validUrl);

      const record = shardPrisma.state.paymentAttempts.get(attemptId);
      expect(record?.checkoutUrl).toBe(validUrl);
    });

    it('rejects conflicting checkout URL overwrite with 409 CONFLICTING_CHECKOUT_URL', async () => {
      const attemptId = 'att-persist-conflict';
      const initialUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/initial_url_111';
      const conflictingUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/conflict_url_222';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: 'tx_persist_conflict',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-persist-conflict',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        checkoutUrl: initialUrl,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await expect(
        (billingService as any).persistValidatedCheckoutUrl(shardPrisma.prisma, attemptId, conflictingUrl)
      ).rejects.toMatchObject({
        code: 'CONFLICTING_CHECKOUT_URL',
        status: 409,
      });

      // Assert original URL remains intact and unchanged
      const record = shardPrisma.state.paymentAttempts.get(attemptId);
      expect(record?.checkoutUrl).toBe(initialUrl);
    });

    it('is idempotent when persisting the identical valid checkout URL', async () => {
      const attemptId = 'att-persist-idempotent';
      const url = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/same_url_333';

      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: 'tx_persist_idem',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-persist-idem',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        checkoutUrl: url,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await expect(
        (billingService as any).persistValidatedCheckoutUrl(shardPrisma.prisma, attemptId, url)
      ).resolves.toBeUndefined();
    });

    it('rejects missing payment attempt with 404 PAYMENT_ATTEMPT_NOT_FOUND', async () => {
      const missingAttemptId = 'att-missing-999';
      const url = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/valid_url_444';

      await expect(
        (billingService as any).persistValidatedCheckoutUrl(shardPrisma.prisma, missingAttemptId, url)
      ).rejects.toMatchObject({
        code: 'PAYMENT_ATTEMPT_NOT_FOUND',
        status: 404,
      });
    });

    it('rejects unapproved or malformed checkout URL format with 502 MALFORMED_PROVIDER_PAYLOAD', async () => {
      const attemptId = 'att-malformed-url';
      shardPrisma.state.paymentAttempts.set(attemptId, {
        id: attemptId,
        teamId,
        subscriptionId: 'sub-rec-1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        appliedCreditCents: 0,
        providerReference: 'tx_malformed',
        providerCurrency: 'USD',
        idempotencyKey: 'idem-malformed',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const badUrl = 'https://malicious-site.com/checkout/fake';
      await expect(
        (billingService as any).persistValidatedCheckoutUrl(shardPrisma.prisma, attemptId, badUrl)
      ).rejects.toMatchObject({
        code: 'MALFORMED_PROVIDER_PAYLOAD',
        status: 502,
      });
    });
  });
});

