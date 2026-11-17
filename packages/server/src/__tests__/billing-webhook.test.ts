/**
 * Secure Flutterwave Webhook Ingestion Tests: Stage BILL-3B
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 9.10, FR-103
 * - .agents/rules/financial-integrity.md
 * - .agents/rules/backend-architecture.md
 * - .agents/rules/security-and-access.md
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { Router } from 'express';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createTeamMiddleware } from '../middleware/team.middleware.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { createBillingRouter } from '../routes/billing.js';
import { createWebhooksRouter } from '../routes/webhooks.js';
import { createWebhookController } from '../modules/billing/webhook.controller.js';
import { BillingService } from '../modules/billing/billing.service.js';
import { createBillingController } from '../modules/billing/billing.controller.js';
import { IFlutterwaveClient } from '../modules/billing/flutterwave.client.js';
import { SubscriptionStatus, PaymentStatus } from '../db/generated/shard/index.js';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';

describe('BILL-3B: Secure Flutterwave Webhook Ingestion', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const testSecretHash = 'test_flw_secret_hash_secure_9876543210';

  const dirPrisma = createInMemoryDirectoryPrisma();
  const shardPrisma = createInMemoryShardPrisma();

  const teamId = 'team-webhook-audit-001';

  const ownerUser = {
    id: 'user-owner-wh',
    email: 'owner-wh@example.com',
    displayName: 'Owner User',
    authEpoch: 0,
  };

  let mockFlwClient: IFlutterwaveClient;
  let verifyTransactionSpy: ReturnType<typeof vi.fn>;
  let verifyTransactionByRefSpy: ReturnType<typeof vi.fn>;
  let app: any;

  beforeEach(() => {
    dirPrisma.reset();
    shardPrisma.reset();

    // Setup owner user and membership in directory
    dirPrisma.state.users.set(ownerUser.id, ownerUser);
    dirPrisma.state.userTeams.set(`${ownerUser.id}:${teamId}`, {
      userId: ownerUser.id,
      teamId,
      role: 'OWNER',
      teamName: 'Webhook Test Team',
      createdAt: new Date(),
    });

    // Setup team and memberships on shard
    shardPrisma.state.teams.set(teamId, {
      id: teamId,
      name: 'Webhook Test Team',
      ownerUserId: ownerUser.id,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    shardPrisma.state.memberships.set(`${teamId}:${ownerUser.id}`, {
      id: 'm-owner-wh',
      teamId,
      userId: ownerUser.id,
      role: 'OWNER',
      displayName: ownerUser.displayName,
      joinedAt: new Date(),
    });

    // Setup active subscription on shard
    shardPrisma.state.subscriptions.set(teamId, {
      teamId,
      planTier: 'TEAM',
      extraSeats: 0,
      status: SubscriptionStatus.PAST_DUE,
      currentPeriodStart: new Date('2026-03-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-03-31T00:00:00Z'),
      graceEndsAt: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000),
      cancelAtPeriodEnd: false,
      canceledAt: null,
      scheduledDowngradeTier: null,
      scheduledDowngradeSeats: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Setup pending payment attempt
    shardPrisma.state.paymentAttempts.set('pa-webhook-001', {
      id: 'pa-webhook-001',
      teamId,
      amountCents: 5000,
      providerCurrency: 'USD',
      providerReference: 'rota_tx_test_webhook_ref_001',
      purpose: 'SUBSCRIPTION_RETRY',
      status: PaymentStatus.PENDING,
      paymentMethod: 'CARD',
      providerAmountMinor: null,
      providerFeeMinor: null,
      providerTransactionId: null,
      metadata: null,
      verifiedAt: null,
      failureCode: null,
      failureMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // Mock Flutterwave Client with spies to confirm zero calls in BILL-3B
    verifyTransactionSpy = vi.fn().mockResolvedValue({
      status: 'success',
      data: { id: 9999, tx_ref: 'rota_tx_test_webhook_ref_001', amount: 50, currency: 'USD', status: 'successful' },
    });
    verifyTransactionByRefSpy = vi.fn().mockResolvedValue({
      status: 'success',
      data: { id: 9999, tx_ref: 'rota_tx_test_webhook_ref_001', amount: 50, currency: 'USD', status: 'successful' },
    });

    mockFlwClient = {
      createPaymentLink: vi.fn(),
      verifyTransaction: verifyTransactionSpy,
      verifyTransactionByReference: verifyTransactionByRefSpy,
    };

    // Construct Billing Service & Controller for regression testing
    const billingService = new BillingService({
      shardClientResolver: async () => shardPrisma.prisma,
      flutterwaveClient: mockFlwClient,
      now: () => new Date('2026-03-15T12:00:00Z'),
      ownerCountsAsSeat: true,
    });

    const billingController = createBillingController(billingService);

    const authMiddleware = createAuthMiddleware({
      prisma: dirPrisma.prisma,
      jwtSecret,
    });

    const teamMiddleware = createTeamMiddleware({
      getShardClientForTeam: (_tId: string) => shardPrisma.prisma,
    });

    const billingRouter = createBillingRouter({
      billingController,
      authMiddleware,
      teamMiddleware,
    });

    // Construct Webhooks Controller & Router
    const webhookController = createWebhookController({
      directoryClient: dirPrisma.prisma,
      secretHash: testSecretHash,
    });

    const webhooksRouter = createWebhooksRouter({
      webhookController,
      bodyLimit: '1mb',
    });

    app = createApp({
      billingRouter,
      webhooksRouter,
      authRouter: Router(),
      meRouter: Router(),
      teamsRouter: Router(),
      invitesRouter: Router(),
      shiftsRouter: Router(),
      swapsRouter: Router(),
      activityRouter: Router(),
      linksRouter: Router(),
      plansRouter: Router(),
    });
  });

  // Helper to create synthetic Flutterwave charge.completed payload
  const createValidPayload = (txRef = 'rota_tx_test_webhook_ref_001', id: number | string = 123456) => ({
    event: 'charge.completed',
    data: {
      id,
      tx_ref: txRef,
      flw_ref: 'FLW_MOCK_REF_98765',
      device_fingerprint: 'mock_fingerprint',
      amount: 50,
      currency: 'USD',
      charged_amount: 50,
      app_fee: 0.7,
      merchant_fee: 0,
      processor_response: 'Approved',
      auth_model: 'AUTH',
      ip: '127.0.0.1',
      narration: 'Rota Team Plan',
      status: 'successful',
      payment_type: 'card',
      created_at: '2026-03-15T12:00:00.000Z',
      account_id: 11111,
      customer: {
        id: 54321,
        name: 'Alice Owner',
        phone_number: null,
        email: 'owner-wh@example.com',
        created_at: '2026-03-01T00:00:00.000Z',
      },
      meta: {
        teamId: 'untrusted-team-metadata-from-provider',
      },
    },
  });

  // ==========================================
  // Section 1: Authentication & Signature
  // ==========================================
  describe('Authentication & Signature Verification', () => {
    it('1. Valid signature accepted with HTTP 200', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload());

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('success');
      expect(res.body.duplicate).toBe(false);
      expect(res.body.eventId).toBe('charge.completed:123456');
    });

    it('2. Missing signature rejected with HTTP 401', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .send(createValidPayload());

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('WEBHOOK_SIGNATURE_INVALID');
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('3. Incorrect signature rejected with HTTP 401', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', 'completely-wrong-secret-hash-value')
        .send(createValidPayload());

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('WEBHOOK_SIGNATURE_INVALID');
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('4. Wrong-length signature rejected safely without crashing (HTTP 401)', async () => {
      // Shorter signature
      const resShort = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', 'short')
        .send(createValidPayload());

      expect(resShort.status).toBe(401);
      expect(resShort.body.error).toBe('WEBHOOK_SIGNATURE_INVALID');

      // Much longer signature
      const resLong = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', 'a'.repeat(256))
        .send(createValidPayload());

      expect(resLong.status).toBe(401);
      expect(resLong.body.error).toBe('WEBHOOK_SIGNATURE_INVALID');
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('5. Missing server secret fails closed with HTTP 500', async () => {
      const unconfiguredController = createWebhookController({
        directoryClient: dirPrisma.prisma,
        secretHash: '', // Unconfigured secret
      });

      const unconfiguredRouter = createWebhooksRouter({
        webhookController: unconfiguredController,
      });

      const unconfiguredApp = createApp({
        webhooksRouter: unconfiguredRouter,
      });

      const res = await request(unconfiguredApp)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload());

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('SERVER_CONFIGURATION_ERROR');
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('6. Webhook endpoint requires no user JWT authorization', async () => {
      // Send valid webhook with NO Authorization header
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload());

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('success');
    });
  });

  // ==========================================
  // Section 2: Payload Validation
  // ==========================================
  describe('Payload Validation', () => {
    it('7. Valid charge.completed payload is validated and accepted', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_custom_valid_ref', 777123));

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('success');
      expect(res.body.eventId).toBe('charge.completed:777123');
    });

    it('8. Malformed JSON is rejected with HTTP 400 MALFORMED_JSON', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .set('Content-Type', 'application/json')
        .send('{ invalid_json: "missing_quotes');

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('MALFORMED_JSON');
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('8b. Empty request body is rejected with HTTP 400 MALFORMED_JSON', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .set('Content-Type', 'application/json')
        .send('');

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('MALFORMED_JSON');
    });

    it('9. Missing event field is rejected with HTTP 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send({
          data: { id: 12345, tx_ref: 'rota_tx_test' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(res.body.message).toContain('event');
    });

    it('10. Missing transaction id is rejected with HTTP 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send({
          event: 'charge.completed',
          data: { tx_ref: 'rota_tx_test' },
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('11. Missing transaction reference (tx_ref) is rejected with HTTP 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send({
          event: 'charge.completed',
          data: { id: 12345 },
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('12. Unsupported event handled according to documented policy (HTTP 200 ignored, not persisted)', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send({
          event: 'transfer.completed',
          data: { id: 99999, tx_ref: 'rota_tx_transfer_ignored' },
        });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ignored');
      expect(res.body.reason).toBe('UNSUPPORTED_EVENT_TYPE');
      expect(res.body.event).toBe('transfer.completed');
      // Must NOT be persisted in WebhookEvent table to avoid table bloat
      expect(dirPrisma.state.webhookEvents.size).toBe(0);
    });

    it('13. Oversized request is rejected with HTTP 413 PAYLOAD_TOO_LARGE', async () => {
      // Create a router with small 512-byte limit to test payload limit enforcement
      const smallLimitRouter = createWebhooksRouter({
        webhookController: createWebhookController({
          directoryClient: dirPrisma.prisma,
          secretHash: testSecretHash,
        }),
        bodyLimit: 512,
      });

      const smallLimitApp = createApp({
        webhooksRouter: smallLimitRouter,
      });

      // Payload > 512 bytes
      const bigPayload = {
        ...createValidPayload(),
        largePadding: 'x'.repeat(1024),
      };

      const res = await request(smallLimitApp)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(bigPayload);

      expect(res.status).toBe(413);
      expect(res.body.error).toBe('PAYLOAD_TOO_LARGE');
    });

    it('13b. Supports both numeric and string transaction IDs safely', async () => {
      // String ID
      const resString = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_str_ref', 'flw_tx_str_999'));

      expect(resString.status).toBe(200);
      expect(resString.body.eventId).toBe('charge.completed:flw_tx_str_999');

      // Numeric ID
      const resNum = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_num_ref', 888222));

      expect(resNum.status).toBe(200);
      expect(resNum.body.eventId).toBe('charge.completed:888222');
    });
  });

  // ==========================================
  // Section 3: Durable Event Persistence & Deduplication
  // ==========================================
  describe('Durable Event Persistence & Deduplication', () => {
    it('14. First valid event persisted with status RECEIVED', async () => {
      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_persist_01', 5001));

      expect(res.status).toBe(200);

      const stored = dirPrisma.state.webhookEvents.get('flutterwave:charge.completed:5001');
      expect(stored).toBeDefined();
      expect(stored.provider).toBe('flutterwave');
      expect(stored.providerEventId).toBe('charge.completed:5001');
      expect(stored.eventType).toBe('charge.completed');
      expect(stored.status).toBe('RECEIVED');
    });

    it('15. signatureValid stored as true', async () => {
      await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_persist_sig', 5002));

      const stored = dirPrisma.state.webhookEvents.get('flutterwave:charge.completed:5002');
      expect(stored.signatureValid).toBe(true);
    });

    it('16. Processing attempts are not incremented (attempts = 0)', async () => {
      await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_persist_att', 5003));

      const stored = dirPrisma.state.webhookEvents.get('flutterwave:charge.completed:5003');
      expect(stored.attempts).toBe(0);
      expect(stored.processedAt).toBeNull();
    });

    it('17. Duplicate delivery is acknowledged with HTTP 200 duplicate: true', async () => {
      // First delivery
      const res1 = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_dup_ref', 5004));

      expect(res1.status).toBe(200);
      expect(res1.body.duplicate).toBe(false);

      // Duplicate delivery
      const res2 = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_dup_ref', 5004));

      expect(res2.status).toBe(200);
      expect(res2.body.duplicate).toBe(true);
      expect(res2.body.eventId).toBe('charge.completed:5004');

      // Confirm only 1 database record exists
      expect(dirPrisma.state.webhookEvents.size).toBe(1);
    });

    it('18. Duplicate delivery does NOT overwrite status, attempts, or original payload', async () => {
      // Simulate that an existing event was already picked up by a worker in later stages
      const originalPayload = createValidPayload('rota_tx_orig', 5005);
      dirPrisma.state.webhookEvents.set('flutterwave:charge.completed:5005', {
        id: 'wh-existing-5005',
        provider: 'flutterwave',
        providerEventId: 'charge.completed:5005',
        eventType: 'charge.completed',
        payload: originalPayload,
        signatureValid: true,
        status: 'PROCESSING',
        attempts: 2,
        teamId: null,
        lastError: null,
        receivedAt: new Date('2026-03-15T10:00:00Z'),
        processedAt: null,
      });

      // Redeliver duplicate event with slightly altered payload
      const alteredPayload = {
        ...createValidPayload('rota_tx_orig', 5005),
        data: {
          ...createValidPayload('rota_tx_orig', 5005).data,
          narration: 'Altered Narration Should Not Overwrite',
        },
      };

      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(alteredPayload);

      expect(res.status).toBe(200);
      expect(res.body.duplicate).toBe(true);

      // Verify the existing record was preserved completely
      const record = dirPrisma.state.webhookEvents.get('flutterwave:charge.completed:5005');
      expect(record.status).toBe('PROCESSING'); // NOT reset to RECEIVED
      expect(record.attempts).toBe(2); // NOT reset to 0
      expect(record.payload.data.narration).toBe('Rota Team Plan'); // Original payload preserved
    });

    it('19. Concurrent duplicate deliveries persist exactly one database record', async () => {
      const concurrentPayload = createValidPayload('rota_tx_concurrent', 5006);

      // Send 5 concurrent requests with the identical event key
      const requests = Array.from({ length: 5 }, () =>
        request(app)
          .post('/v1/webhooks/flutterwave')
          .set('verif-hash', testSecretHash)
          .send(concurrentPayload)
      );

      const responses = await Promise.all(requests);

      // All 5 must succeed with HTTP 200
      for (const res of responses) {
        expect(res.status).toBe(200);
      }

      // Exactly 1 must have duplicate: false, the other 4 must have duplicate: true
      const firstDeliveries = responses.filter((r) => r.body.duplicate === false);
      const duplicateDeliveries = responses.filter((r) => r.body.duplicate === true);

      expect(firstDeliveries.length).toBe(1);
      expect(duplicateDeliveries.length).toBe(4);

      // Database has exactly 1 record
      expect(dirPrisma.state.webhookEvents.size).toBe(1);
    });

    it('20. Database outage produces retryable HTTP 500 failure', async () => {
      // Directory client that fails
      const brokenDirPrisma: any = {
        webhookEvent: {
          create: vi.fn().mockRejectedValue(new Error('Connection to PostgreSQL directory lost')),
          findUnique: vi.fn().mockRejectedValue(new Error('Connection lost')),
        },
      };

      const brokenController = createWebhookController({
        directoryClient: brokenDirPrisma,
        secretHash: testSecretHash,
      });

      const brokenRouter = createWebhooksRouter({
        webhookController: brokenController,
      });

      const brokenApp = createApp({
        webhooksRouter: brokenRouter,
      });

      const res = await request(brokenApp)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload('rota_tx_db_fail', 5007));

      expect(res.status).toBe(500);
      expect(res.body.error).toBe('DATABASE_ERROR');
    });
  });

  // ==========================================
  // Section 4: Financial Safety Boundaries
  // ==========================================
  describe('Financial Safety Invariants (Zero Side Effects in BILL-3B)', () => {
    it('21. Webhook ingestion does NOT activate subscriptions', async () => {
      const subBefore = shardPrisma.state.subscriptions.get(teamId);
      expect(subBefore.status).toBe(SubscriptionStatus.PAST_DUE);

      const res = await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload());

      expect(res.status).toBe(200);

      const subAfter = shardPrisma.state.subscriptions.get(teamId);
      expect(subAfter.status).toBe(SubscriptionStatus.PAST_DUE); // Still PAST_DUE
    });

    it('22. Webhook ingestion does NOT modify PaymentAttempt status', async () => {
      const attemptBefore = shardPrisma.state.paymentAttempts.get('pa-webhook-001');
      expect(attemptBefore.status).toBe(PaymentStatus.PENDING);

      await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload());

      const attemptAfter = shardPrisma.state.paymentAttempts.get('pa-webhook-001');
      expect(attemptAfter.status).toBe(PaymentStatus.PENDING); // Still PENDING
      expect(attemptAfter.verifiedAt).toBeNull();
    });

    it('23. Webhook ingestion does NOT write ledger entries', async () => {
      expect(shardPrisma.state.ledgerEntries.size).toBe(0);

      await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload());

      expect(shardPrisma.state.ledgerEntries.size).toBe(0);
    });

    it('24. Webhook ingestion does NOT call Flutterwave verification APIs', async () => {
      await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(createValidPayload());

      expect(verifyTransactionSpy).not.toHaveBeenCalled();
      expect(verifyTransactionByRefSpy).not.toHaveBeenCalled();
    });

    it('25. Webhook ingestion does NOT trust or require teamId from payload metadata', async () => {
      const payloadWithForgedTeam = createValidPayload('rota_tx_untrusted_team', 5008);
      payloadWithForgedTeam.data.meta.teamId = 'untrusted-forged-team-id-999';

      await request(app)
        .post('/v1/webhooks/flutterwave')
        .set('verif-hash', testSecretHash)
        .send(payloadWithForgedTeam);

      const stored = dirPrisma.state.webhookEvents.get('flutterwave:charge.completed:5008');
      expect(stored.teamId).toBeNull(); // Must remain null; resolved from tx_ref on shard during BILL-3C
    });
  });

  // ==========================================
  // Section 5: Regression & Compatibility
  // ==========================================
  describe('Regression & Compatibility', () => {
    it('26. Existing billing API routes remain fully operational', async () => {
      const ownerToken = signAccessToken({ sub: ownerUser.id, sid: 'fam-1', epoch: 0 }, jwtSecret, 3600);

      const res = await request(app)
        .get(`/v1/teams/${teamId}/subscription`)
        .set('Authorization', `Bearer ${ownerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(SubscriptionStatus.PAST_DUE);
      expect(res.body.planTier).toBe('TEAM');
      expect(res.body.seatLimit).toBeDefined();
    });

    it('27. Existing JSON middleware behavior is preserved for standard routes', async () => {
      const ownerToken = signAccessToken({ sub: ownerUser.id, sid: 'fam-1', epoch: 0 }, jwtSecret, 3600);

      // POST to billing quote route parses JSON body as normal
      const res = await request(app)
        .post(`/v1/teams/${teamId}/subscription/quote`)
        .set('Authorization', `Bearer ${ownerToken}`)
        .send({
          planTier: 'BUSINESS',
          extraSeats: 5,
        });

      // PAST_DUE teams return 409 SUBSCRIPTION_PAST_DUE (from BILL-2F) confirming full JSON body receipt
      expect(res.status).toBe(409);
      expect(res.body.error).toBe('SUBSCRIPTION_PAST_DUE');
    });

    it('28. Existing authentication middleware remains unchanged (unauthorized access rejected)', async () => {
      const res = await request(app).get(`/v1/teams/${teamId}/subscription`);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });
  });
});

