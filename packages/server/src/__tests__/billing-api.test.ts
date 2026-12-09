/**
 * Integration & Unit Tests: Billing APIs & Flutterwave Hosted Checkout (Stage BILL-2)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 9, 10.4, 14 (T-PERM-06, T-IDEM-01..03, T-WH-05, T-PAY-01..09)
 * - .agents/rules/financial-integrity.md
 * - .agents/skills/flutterwave-v3-checkout/SKILL.md
 */

import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { Router } from 'express';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createPlansRouter } from '../routes/plans.js';
import { createBillingRouter } from '../routes/billing.js';
import { BillingService } from '../modules/billing/billing.service.js';
import { createBillingController } from '../modules/billing/billing.controller.js';
import {
  IFlutterwaveClient,
  FlutterwavePaymentParams,
  FlutterwavePaymentResponse,
  FlutterwaveVerificationResponse,
  evaluateVerificationInvariants,
} from '../modules/billing/flutterwave.client.js';
import { PlanTier, SubscriptionStatus, PaymentStatus, LedgerKind } from '../db/generated/shard/index.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

describe('BILL-2: Billing APIs & Flutterwave Hosted Checkout Integration', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';

  const dirPrisma = createInMemoryDirectoryPrisma();
  const shardPrisma = createInMemoryShardPrisma();

  const teamId = 'team-billing-001';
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
    public paymentCalls: FlutterwavePaymentParams[] = [];
    public shouldFailNetwork = false;
    public checkoutUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/mock_link_123';

    async createPaymentLink(params: FlutterwavePaymentParams): Promise<FlutterwavePaymentResponse> {
      this.paymentCalls.push(params);
      if (this.shouldFailNetwork) {
        throw new Error('Connection timeout to api.flutterwave.com');
      }
      return { link: this.checkoutUrl };
    }

    async verifyTransaction(_id: string | number): Promise<FlutterwaveVerificationResponse> {
      throw new Error('Not implemented in mock');
    }

    async verifyTransactionByReference(_txRef: string): Promise<FlutterwaveVerificationResponse> {
      throw new Error('Not implemented in mock');
    }
  }

  let mockFlw: MockFlutterwaveClient;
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
      name: 'Billing Test Team',
      ownerUserId: ownerUser.id,
      createdAt: new Date(),
    });

    // Populate memberships
    shardPrisma.state.memberships.set(`${teamId}:${ownerUser.id}`, {
      id: 'mem-owner',
      teamId,
      userId: ownerUser.id,
      role: 'OWNER',
      displayName: ownerUser.displayName,
    });
    shardPrisma.state.memberships.set(`${teamId}:${managerUser.id}`, {
      id: 'mem-manager',
      teamId,
      userId: managerUser.id,
      role: 'MANAGER',
      displayName: managerUser.displayName,
    });
    shardPrisma.state.memberships.set(`${teamId}:${staffUser.id}`, {
      id: 'mem-staff',
      teamId,
      userId: staffUser.id,
      role: 'STAFF',
      displayName: staffUser.displayName,
    });

    mockFlw = new MockFlutterwaveClient();
    const billingService = new BillingService({
      flutterwaveClient: mockFlw,
      ownerCountsAsSeat: true,
      shardClientResolver: (_teamId: string) => shardPrisma.prisma,
    });
    const billingController = createBillingController(billingService);

    const authMiddleware = createAuthMiddleware({
      prisma: dirPrisma.prisma,
      jwtSecret,
    });

    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: () => shardPrisma.prisma,
    });

    const plansRouter = createPlansRouter({
      billingController,
      authMiddleware,
    });

    const billingRouter = createBillingRouter({
      billingController,
      authMiddleware,
      teamMiddleware,
    });

    app = createApp({
      plansRouter,
      billingRouter,
      teamsRouter: Router(),
      shiftsRouter: Router(),
      swapsRouter: Router(),
      activityRouter: Router(),
    });

    tokens = createTestTokens();
  });

  describe('1. Plan Catalogue (GET /v1/plans)', () => {
    it('returns all 3 canonical plans with integer cents prices and seat rules', async () => {
      const res = await request(app)
        .get('/v1/plans')
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.plans).toHaveLength(3);

      const starter = res.body.plans.find((p: any) => p.tier === 'STARTER');
      expect(starter).toEqual({
        tier: 'STARTER',
        name: 'Starter',
        monthlyCents: 2000,
        includedSeats: 5,
        extraSeatCents: null,
      });

      const team = res.body.plans.find((p: any) => p.tier === 'TEAM');
      expect(team).toEqual({
        tier: 'TEAM',
        name: 'Team',
        monthlyCents: 5000,
        includedSeats: 15,
        extraSeatCents: 300,
      });

      const business = res.body.plans.find((p: any) => p.tier === 'BUSINESS');
      expect(business).toEqual({
        tier: 'BUSINESS',
        name: 'Business',
        monthlyCents: 12000,
        includedSeats: 40,
        extraSeatCents: 200,
      });
    });

    it('rejects unauthenticated requests with 401', async () => {
      const res = await request(app).get('/v1/plans');
      expect(res.status).toBe(401);
    });
  });

  describe('2. Owner Authorization & Tenant Isolation (T-PERM-06, Line 1642)', () => {
    it('rejects Manager with 403 on GET /subscription (T-PERM-06)', async () => {
      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);
      expect(res.status).toBe(403);
    });

    it('rejects Staff with 403 on POST /subscription/checkout', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.staffToken}`)
        .set('Idempotency-Key', 'a0000000-0000-0000-0000-000000000001')
        .send({ planTier: 'TEAM', extraSeats: 0 });
      expect(res.status).toBe(403);
    });

    it('rejects non-team member with 404 to preserve tenant isolation', async () => {
      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription`)
        .set('Authorization', `Bearer ${tokens.outsiderToken}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe('TEAM_NOT_FOUND');
    });

    it('allows Owner to access GET /subscription', async () => {
      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);
      expect(res.status).toBe(200);
      expect(res.header['cache-control']).toBe('no-store');
    });
  });

  describe('3. Current Subscription Retrieval & Seat Counting', () => {
    it('returns NO_SUBSCRIPTION baseline with accurate seats used (owner + manager + staff = 3)', async () => {
      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('NO_SUBSCRIPTION');
      expect(res.body.seatsUsed).toBe(3); // Alice, Bob, Charlie (Owner counts as seat)
      expect(res.body.activeSeats).toBe(3);
      expect(res.body.pendingInvites).toBe(0);
      expect(res.body.availableSeats).toBe(0);
      expect(res.body.seatLimit).toBe(0);
      expect(res.body.creditBalanceCents).toBe(0);
    });

    it('accurately counts pending invites towards seatsUsed and distinguishes active vs pending (BUG-041)', async () => {
      shardPrisma.state.invites.set('inv-1', {
        id: 'inv-1',
        teamId,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 86400000),
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.seatsUsed).toBe(4); // 3 members + 1 pending invite
      expect(res.body.activeSeats).toBe(3);
      expect(res.body.pendingInvites).toBe(1);
      expect(res.body.availableSeats).toBe(0);
    });

    it('returns authoritative seatLimit, activeSeats, pendingInvites, and availableSeats across Starter, Team, and Business plans (BUG-041)', async () => {
      shardPrisma.state.invites.set('inv-active-1', {
        id: 'inv-active-1',
        teamId,
        status: 'PENDING',
        expiresAt: new Date(Date.now() + 86400000),
      });

      const cases: Array<{ planTier: 'STARTER' | 'TEAM' | 'BUSINESS'; extraSeats: number; expectedLimit: number }> = [
        { planTier: 'STARTER', extraSeats: 0, expectedLimit: 5 },
        { planTier: 'TEAM', extraSeats: 3, expectedLimit: 18 },
        { planTier: 'BUSINESS', extraSeats: 5, expectedLimit: 45 },
      ];

      for (const c of cases) {
        shardPrisma.state.subscriptions.set(teamId, {
          id: `sub-${c.planTier}`,
          teamId,
          status: 'ACTIVE',
          planTier: c.planTier,
          extraSeats: c.extraSeats,
          currentPeriodStart: new Date(),
          currentPeriodEnd: new Date(Date.now() + 30 * 86400000),
          cancelAtPeriodEnd: false,
          pendingPlanTier: null,
          pendingExtraSeats: null,
          pendingEffectiveAt: null,
          graceEndsAt: null,
        });

        const res = await request(app)
          .get(`/v1/teams/${teamId}/subscription`)
          .set('Authorization', `Bearer ${tokens.ownerToken}`);

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('ACTIVE');
        expect(res.body.planTier).toBe(c.planTier);
        expect(res.body.seatLimit).toBe(c.expectedLimit);
        expect(res.body.activeSeats).toBe(3);
        expect(res.body.pendingInvites).toBe(1);
        expect(res.body.seatsUsed).toBe(4);
        expect(res.body.availableSeats).toBe(c.expectedLimit - 4);
      }
    });
  });

  describe('4. Billing Quote API (POST /v1/teams/:teamId/subscription/quote)', () => {
    it('generates a 15-minute binding quote for Starter to Team upgrade', async () => {
      // Create initial active Starter subscription
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'STARTER',
        extraSeats: 0,
        billingAnchorDay: 1,
        currentPeriodStart: new Date(Date.now() - 5 * 86400000),
        currentPeriodEnd: new Date(Date.now() + 25 * 86400000),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/quote`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({ planTier: 'TEAM', extraSeats: 0 });

      expect(res.status).toBe(200);
      expect(res.body.quoteId).toBeDefined();
      expect(res.body.from).toEqual({ planTier: 'STARTER', extraSeats: 0 });
      expect(res.body.to).toEqual({ planTier: 'TEAM', extraSeats: 0 });
      expect(res.body.effective).toBe('NOW');
      expect(res.body.expiresAt).toBeDefined();
      expect(res.body.currentPeriodEnd).toBeDefined();

      // Quote should be stored in shard database
      expect(shardPrisma.state.billingQuotes.has(res.body.quoteId)).toBe(true);
    });

    it('rejects Starter plan with extra seats with 422 EXTRA_SEATS_NOT_AVAILABLE', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/quote`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({ planTier: 'STARTER', extraSeats: 2 });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('EXTRA_SEATS_NOT_AVAILABLE');
    });

    it('rejects identical plan and seats with 409 NO_CHANGE', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 3,
        billingAnchorDay: 1,
        currentPeriodStart: new Date(Date.now() - 5 * 86400000),
        currentPeriodEnd: new Date(Date.now() + 25 * 86400000),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/quote`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({ planTier: 'TEAM', extraSeats: 3 });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('NO_CHANGE');
    });
  });

  describe('5. Flutterwave Hosted Checkout (POST /v1/teams/:teamId/subscription/checkout)', () => {
    it('initiates checkout with server-calculated amount and unique tx_ref', async () => {
      const idempotencyKey = 'a1111111-1111-1111-1111-111111111111';

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send({ planTier: 'TEAM', extraSeats: 2 });

      expect(res.status).toBe(201);
      expect(res.body.paymentAttemptId).toBeDefined();
      expect(res.body.checkoutUrl).toBe(mockFlw.checkoutUrl);
      expect(res.body.reference).toMatch(/^rota_tx_[0-9a-f-]+$/);

      // Verify PaymentAttempt was persisted with PENDING status
      const attempt = shardPrisma.state.paymentAttempts.get(res.body.paymentAttemptId);
      expect(attempt).toBeDefined();
      expect(attempt.status).toBe('PENDING');
      expect(attempt.amountCents).toBe(5600); // 5000 + 2 * 300 = 5600
      expect(attempt.providerReference).toBe(res.body.reference);

      // Verify Flutterwave call payload
      expect(mockFlw.paymentCalls).toHaveLength(1);
      expect(mockFlw.paymentCalls[0].amountCents).toBe(5600);
      expect(mockFlw.paymentCalls[0].customer.email).toBe(ownerUser.email);
    });

    it('rejects initial checkout before provider call when committed seats exceed target capacity', async () => {
      // Six committed seats exceed the Starter plan's five-seat limit.
      for (let i = 0; i < 6; i += 1) {
        shardPrisma.state.memberships.set(`${teamId}:extra-${i}`, {
          id: `mem-extra-${i}`,
          teamId,
          userId: `user-extra-${i}`,
          role: i === 0 ? 'OWNER' : 'STAFF',
          displayName: `Extra User ${i}`,
        });
      }

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'a1111111-1111-1111-1111-111111111119')
        .send({ planTier: 'STARTER', extraSeats: 0 });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('SEAT_LIMIT_EXCEEDED');
      expect(mockFlw.paymentCalls).toHaveLength(0);
      expect(shardPrisma.state.paymentAttempts.size).toBe(0);
    });

    it('rejects checkout without Idempotency-Key header with 400', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .send({ planTier: 'TEAM', extraSeats: 0 });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('replays identical response for repeated request with same Idempotency-Key (T-IDEM-01)', async () => {
      const idempotencyKey = 'a2222222-2222-2222-2222-222222222222';
      const body = { planTier: 'TEAM', extraSeats: 0 };

      const first = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(body);
      expect(first.status).toBe(201);

      // Second identical request
      const second = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send(body);

      expect(second.status).toBe(201);
      expect(second.body).toEqual(first.body);
      // Only 1 outbound Flutterwave call made!
      expect(mockFlw.paymentCalls).toHaveLength(1);
    });

    it('rejects conflicting payload with same Idempotency-Key with 422 (T-IDEM-02)', async () => {
      const idempotencyKey = 'a3333333-3333-3333-3333-333333333333';

      await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send({ planTier: 'TEAM', extraSeats: 0 });

      // Changed payload with same key
      const conflicting = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send({ planTier: 'BUSINESS', extraSeats: 0 });

      expect(conflicting.status).toBe(422);
      expect(conflicting.body.error).toBe('IDEMPOTENCY_KEY_REUSED');
    });

    it('handles Flutterwave network failures gracefully with 502 PROVIDER_ERROR', async () => {
      mockFlw.shouldFailNetwork = true;
      const idempotencyKey = 'a4444444-4444-4444-4444-444444444444';

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/checkout`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', idempotencyKey)
        .send({ planTier: 'TEAM', extraSeats: 0 });

      expect(res.status).toBe(502);
      expect(res.body.error).toBe('PROVIDER_ERROR');
    });
  });

  describe('6. Subscription Changes & Downgrades (POST /v1/teams/:teamId/subscription/change)', () => {
    it('applies immediate seat reduction without cash charge (result: APPLIED)', async () => {
      // Active team with 3 extra seats
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 3,
        currentPeriodStart: new Date(Date.now() - 5 * 86400000),
        currentPeriodEnd: new Date(Date.now() + 25 * 86400000),
      });

      // Valid quote for removing 1 seat
      const quoteId = 'quote-reduction-1';
      shardPrisma.state.billingQuotes.set(quoteId, {
        id: quoteId,
        teamId,
        toPlanTier: 'TEAM',
        toExtraSeats: 2,
        chargeNowCents: 0,
        creditCents: 10,
        effective: 'NOW',
        expiresAt: new Date(Date.now() + 600000),
        usedAt: null,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/change`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'a5555555-5555-5555-5555-555555555555')
        .send({ quoteId });

      expect(res.status).toBe(200);
      expect(res.body.result).toBe('APPLIED');

      // Subscription updated immediately
      const sub = shardPrisma.state.subscriptions.get(teamId);
      expect(sub.extraSeats).toBe(2);

      // Quote marked used
      const quote = shardPrisma.state.billingQuotes.get(quoteId);
      expect(quote.usedAt).toBeDefined();

      // Proration credit posted to ledger
      const ledgerRows = Array.from(shardPrisma.state.ledgerEntries.values());
      const creditRow = ledgerRows.find((r) => r.kind === LedgerKind.PRORATION_CREDIT);
      expect(creditRow).toBeDefined();
      expect(creditRow.creditDeltaCents).toBe(10);
    });

    it('schedules plan downgrade for period end (result: SCHEDULED, T-PRO-09)', async () => {
      const periodEnd = new Date(Date.now() + 25 * 86400000);
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 0,
        currentPeriodStart: new Date(Date.now() - 5 * 86400000),
        currentPeriodEnd: periodEnd,
      });

      const quoteId = 'quote-downgrade-1';
      shardPrisma.state.billingQuotes.set(quoteId, {
        id: quoteId,
        teamId,
        toPlanTier: 'STARTER',
        toExtraSeats: 0,
        chargeNowCents: 0,
        creditCents: 0,
        effective: 'PERIOD_END',
        expiresAt: new Date(Date.now() + 600000),
        usedAt: null,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/change`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'a6666666-6666-6666-6666-666666666666')
        .send({ quoteId });

      expect(res.status).toBe(200);
      expect(res.body.result).toBe('SCHEDULED');

      const sub = shardPrisma.state.subscriptions.get(teamId);
      expect(sub.planTier).toBe('TEAM'); // Current plan unchanged until period end!
      expect(sub.pendingPlanTier).toBe('STARTER');
    });

    it('rejects expired quote with 409 QUOTE_EXPIRED', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 0,
      });

      const expiredQuoteId = 'quote-expired-1';
      shardPrisma.state.billingQuotes.set(expiredQuoteId, {
        id: expiredQuoteId,
        teamId,
        toPlanTier: 'BUSINESS',
        toExtraSeats: 0,
        chargeNowCents: 3500,
        effective: 'NOW',
        expiresAt: new Date(Date.now() - 1000), // Expired!
        usedAt: null,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/change`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'a7777777-7777-7777-7777-777777777777')
        .send({ quoteId: expiredQuoteId });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('QUOTE_EXPIRED');
    });

    it('rejects already-used quote with 409 QUOTE_ALREADY_USED', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 0,
      });

      const usedQuoteId = 'quote-used-1';
      shardPrisma.state.billingQuotes.set(usedQuoteId, {
        id: usedQuoteId,
        teamId,
        toPlanTier: 'BUSINESS',
        toExtraSeats: 0,
        chargeNowCents: 3500,
        effective: 'NOW',
        expiresAt: new Date(Date.now() + 600000),
        usedAt: new Date(), // Already used!
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/change`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'a8888888-8888-8888-8888-888888888888')
        .send({ quoteId: usedQuoteId });

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('QUOTE_ALREADY_USED');
    });
  });

  describe('7. Cancellation (POST /v1/teams/:teamId/subscription/cancel)', () => {
    it('sets cancelAtPeriodEnd = true and repeat is an idempotent no-op', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-active',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 0,
        cancelAtPeriodEnd: false,
      });

      const first = await request(app)
        .post(`/v1/teams/${teamId}/subscription/cancel`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(first.status).toBe(200);
      expect(first.body.cancelAtPeriodEnd).toBe(true);

      const sub = shardPrisma.state.subscriptions.get(teamId);
      expect(sub.cancelAtPeriodEnd).toBe(true);

      // Repeat is a clean no-op
      const second = await request(app)
        .post(`/v1/teams/${teamId}/subscription/cancel`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(second.status).toBe(200);
      expect(second.body.cancelAtPeriodEnd).toBe(true);
    });

    it('rejects cancellation if team has NO_SUBSCRIPTION with 409 NOT_ACTIVE', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/cancel`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('NOT_ACTIVE');
    });
  });

  describe('7b. Scheduled Downgrade Cancellation (POST /v1/teams/:teamId/subscription/cancel-downgrade)', () => {
    it('successfully cancels scheduled downgrade and clears pending fields without touching subscription status', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-with-downgrade',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 0,
        pendingPlanTier: 'STARTER',
        pendingExtraSeats: 0,
        pendingEffectiveAt: new Date(Date.now() + 15 * 86400000),
        cancelAtPeriodEnd: false,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/cancel-downgrade`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.planTier).toBe('TEAM');
      expect(res.body.pendingChange).toBeNull();

      const sub = shardPrisma.state.subscriptions.get(teamId);
      expect(sub.pendingPlanTier).toBeNull();
      expect(sub.pendingExtraSeats).toBeNull();
      expect(sub.pendingEffectiveAt).toBeNull();
      expect(sub.status).toBe('ACTIVE');
      expect(sub.cancelAtPeriodEnd).toBe(false);
    });

    it('rejects cancellation when no scheduled downgrade exists with 409 NO_PENDING_DOWNGRADE', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-no-downgrade',
        teamId,
        status: 'ACTIVE',
        planTier: 'TEAM',
        extraSeats: 0,
        pendingPlanTier: null,
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/cancel-downgrade`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('NO_PENDING_DOWNGRADE');
    });

    it('rejects non-Owner with 403 Forbidden', async () => {
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/cancel-downgrade`)
        .set('Authorization', `Bearer ${tokens.managerToken}`);

      expect(res.status).toBe(403);
    });
  });

  describe('8. Payment Retry (POST /v1/teams/:teamId/subscription/retry-payment)', () => {
    it('initiates checkout if subscription is PAST_DUE during grace period', async () => {
      shardPrisma.state.subscriptions.set(teamId, {
        id: 'sub-past-due',
        teamId,
        status: 'PAST_DUE',
        planTier: 'TEAM',
        extraSeats: 0,
        graceEndsAt: new Date(Date.now() + 86400000),
      });

      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/retry-payment`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`)
        .set('Idempotency-Key', 'b1111111-1111-1111-1111-111111111111');

      expect(res.status).toBe(201);
      expect(res.body.paymentAttemptId).toBeDefined();
      expect(res.body.checkoutUrl).toBe(mockFlw.checkoutUrl);
    });

    it('rejects retry if subscription is ACTIVE with 409 NOTHING_DUE', async () => {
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
        .set('Idempotency-Key', 'b2222222-2222-2222-2222-222222222222');

      expect(res.status).toBe(409);
      expect(res.body.error).toBe('NOTHING_DUE');
    });
  });

  describe('9. Payment Status & Ledger Retrieval', () => {
    it('returns payment status without modifying or activating subscription', async () => {
      const paymentId = 'pay-attempt-1';
      shardPrisma.state.paymentAttempts.set(paymentId, {
        id: paymentId,
        teamId,
        status: 'PENDING',
        failureCode: null,
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/payments/${paymentId}`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('PENDING');
      expect(res.header['cache-control']).toBe('no-store');
    });

    it('returns paginated ledger entries with nextCursor', async () => {
      shardPrisma.state.ledgerEntries.set('l-1', {
        id: 'l-1',
        seq: 1n,
        teamId,
        kind: 'PERIOD_CHARGE',
        amountCents: 5000,
        creditDeltaCents: 0,
        effectiveAt: new Date(),
        createdAt: new Date(),
      });
      shardPrisma.state.ledgerEntries.set('l-2', {
        id: 'l-2',
        seq: 2n,
        teamId,
        kind: 'PRORATION_CHARGE',
        amountCents: 2000,
        creditDeltaCents: 0,
        effectiveAt: new Date(),
        createdAt: new Date(),
      });

      const res = await request(app)
        .get(`/v1/teams/${teamId}/billing/ledger?limit=1`)
        .set('Authorization', `Bearer ${tokens.ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.entries).toHaveLength(1);
      expect(res.body.nextCursor).toBe('2');
    });
  });

  describe('10. Flutterwave Verification Invariants (AR-05, AR-51, T-WH-05)', () => {
    const expected = {
      expectedReference: 'rota_tx_test_123',
      expectedAmountCents: 5000,
      expectedCurrency: 'USD',
    };

    it('passes when all 4 invariants match exactly', () => {
      const result = evaluateVerificationInvariants(expected, {
        id: 998877,
        tx_ref: 'rota_tx_test_123',
        amount: '50.00',
        currency: 'USD',
        status: 'successful',
      });

      expect(result.valid).toBe(true);
      expect(result.verifiedAmountCents).toBe(5000);
      expect(result.failureCode).toBeUndefined();
    });

    it('fails when provider status is not successful (Invariant 1)', () => {
      const result = evaluateVerificationInvariants(expected, {
        id: 998877,
        tx_ref: 'rota_tx_test_123',
        amount: '50.00',
        currency: 'USD',
        status: 'failed',
      });

      expect(result.valid).toBe(false);
      expect(result.failureCode).toBe('TRANSACTION_NOT_SUCCESSFUL');
    });

    it('fails on tx_ref mismatch (Invariant 2)', () => {
      const result = evaluateVerificationInvariants(expected, {
        id: 998877,
        tx_ref: 'rota_tx_different_ref',
        amount: '50.00',
        currency: 'USD',
        status: 'successful',
      });

      expect(result.valid).toBe(false);
      expect(result.failureCode).toBe('REFERENCE_MISMATCH');
    });

    it('fails on currency mismatch (Invariant 3)', () => {
      const result = evaluateVerificationInvariants(expected, {
        id: 998877,
        tx_ref: 'rota_tx_test_123',
        amount: '50.00',
        currency: 'NGN', // Mismatch!
        status: 'successful',
      });

      expect(result.valid).toBe(false);
      expect(result.failureCode).toBe('CURRENCY_MISMATCH');
    });

    it('rejects underpayment with AMOUNT_MISMATCH_UNDERPAYMENT (Invariant 4, T-WH-05)', () => {
      const result = evaluateVerificationInvariants(expected, {
        id: 998877,
        tx_ref: 'rota_tx_test_123',
        amount: '40.00', // Underpaid! 4000 vs 5000 expected
        currency: 'USD',
        status: 'successful',
      });

      expect(result.valid).toBe(false);
      expect(result.failureCode).toBe('AMOUNT_MISMATCH_UNDERPAYMENT');
    });

    it('rejects overpayment with AMOUNT_MISMATCH_OVERPAYMENT (Invariant 4, T-PAY-07)', () => {
      const result = evaluateVerificationInvariants(expected, {
        id: 998877,
        tx_ref: 'rota_tx_test_123',
        amount: '60.00', // Overpaid! 6000 vs 5000 expected
        currency: 'USD',
        status: 'successful',
      });

      expect(result.valid).toBe(false);
      expect(result.failureCode).toBe('AMOUNT_MISMATCH_OVERPAYMENT');
    });
  });
});
