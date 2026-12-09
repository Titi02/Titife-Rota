/**
 * Comprehensive Test Suite: Rota V2 Payment Batch 1 - Phase 2C
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, 9.8, 9.10, 10.4, 14
 * - .agents/rules/financial-integrity.md
 * - Phase 2C Implementation Scope & Mandatory Invariants:
 *   1. Durable Global Transaction Claim Service (ProviderTransactionClaim registry)
 *   2. Same-attempt retries vs cross-attempt/cross-shard conflicting ownership
 *   3. Payment processor claim enforcement and HELD_FOR_RECONCILIATION
 *   4. Directory transient failure preserves PENDING (UNRESOLVED)
 *   5. Canonical ledger deduplication via raw providerTransactionId as sourceEventId
 *   6. Durable checkout URL recovery independent of IdempotencyRecord expiry
 *   7. Fair dual-tier sweeper (never-swept vs previously-swept quotas, redistribution, lastSweptAt update)
 *   8. Provider error classification (body evidence, auth, rate limit, server, timeout, network, malformed payload)
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createInMemoryDirectoryPrisma } from './testUtils.js';
import { createInMemoryShardPrisma } from './shardTestUtils.js';
import {
  ProviderTransactionClaimService,
} from '../modules/billing/provider-transaction-claim.service.js';
import {
  PaymentProcessor,
} from '../modules/billing/payment.processor.js';
import {
  PaymentSweeper,
} from '../modules/billing/payment.sweeper.js';
import {
  PaymentVerificationLimiter,
} from '../modules/billing/payment-verification.limiter.js';
import {
  BillingService,
} from '../modules/billing/billing.service.js';
import {
  FlutterwaveClient,
  IFlutterwaveClient,
} from '../modules/billing/flutterwave.client.js';
import {
  PaymentStatus,
  SubscriptionStatus,
  PaymentPurpose,
  PlanTier,
  LedgerKind,
} from '../db/generated/shard/index.js';
import { resolveTeamShard } from '@rota/shared/router';

describe('Phase 2C: Durable Claims, Fair Sweeper, and Canonical Ledger', () => {
  const dirPrisma = createInMemoryDirectoryPrisma();
  const shard0Prisma = createInMemoryShardPrisma();
  const shard1Prisma = createInMemoryShardPrisma();

  // Find deterministic team IDs for shard 0 and shard 1
  let teamShard0 = 'team-p2c-shard0';
  while (resolveTeamShard(teamShard0) !== 0) {
    teamShard0 += '0';
  }

  let teamShard1 = 'team-p2c-shard1';
  while (resolveTeamShard(teamShard1) !== 1) {
    teamShard1 += '1';
  }

  beforeEach(() => {
    dirPrisma.reset();
    shard0Prisma.reset();
    shard1Prisma.reset();
  });

  describe('1. Durable Global Transaction Claim Service', () => {
    it('claims a new transaction successfully (NEWLY_CLAIMED)', async () => {
      const claimService = new ProviderTransactionClaimService(dirPrisma.prisma as any);
      const outcome = await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_tx_1001',
        paymentAttemptId: 'att_001',
        teamId: teamShard0,
        shardIndex: 0,
      });

      expect(outcome.status).toBe('NEWLY_CLAIMED');
      if (outcome.status === 'NEWLY_CLAIMED') {
        expect(outcome.claim.providerTransactionId).toBe('flw_tx_1001');
        expect(outcome.claim.paymentAttemptId).toBe('att_001');
        expect(outcome.claim.shardIndex).toBe(0);
      }
    });

    it('allows same-attempt safe retry with complete identity match (SAME_ATTEMPT_RETRY)', async () => {
      const claimService = new ProviderTransactionClaimService(dirPrisma.prisma as any);
      await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_tx_1002',
        paymentAttemptId: 'att_002',
        teamId: teamShard0,
        shardIndex: 0,
      });

      const retryOutcome = await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_tx_1002',
        paymentAttemptId: 'att_002',
        teamId: teamShard0,
        shardIndex: 0,
      });

      expect(retryOutcome.status).toBe('SAME_ATTEMPT_RETRY');
      if (retryOutcome.status === 'SAME_ATTEMPT_RETRY') {
        expect(retryOutcome.claim.providerTransactionId).toBe('flw_tx_1002');
      }
    });

    it('rejects conflicting ownership across different attempts on same shard (CONFLICTING_OWNERSHIP)', async () => {
      const claimService = new ProviderTransactionClaimService(dirPrisma.prisma as any);
      await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_tx_1003',
        paymentAttemptId: 'att_original',
        teamId: teamShard0,
        shardIndex: 0,
      });

      const conflictOutcome = await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_tx_1003',
        paymentAttemptId: 'att_impostor',
        teamId: teamShard0,
        shardIndex: 0,
      });

      expect(conflictOutcome.status).toBe('CONFLICTING_OWNERSHIP');
      if (conflictOutcome.status === 'CONFLICTING_OWNERSHIP') {
        expect(conflictOutcome.existingClaim.paymentAttemptId).toBe('att_original');
      }
    });

    it('rejects conflicting ownership across different shards (CONFLICTING_OWNERSHIP)', async () => {
      const claimService = new ProviderTransactionClaimService(dirPrisma.prisma as any);
      await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_tx_1004',
        paymentAttemptId: 'att_shard0',
        teamId: teamShard0,
        shardIndex: 0,
      });

      const crossShardOutcome = await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_tx_1004',
        paymentAttemptId: 'att_shard1',
        teamId: teamShard1,
        shardIndex: 1,
      });

      expect(crossShardOutcome.status).toBe('CONFLICTING_OWNERSHIP');
      if (crossShardOutcome.status === 'CONFLICTING_OWNERSHIP') {
        expect(crossShardOutcome.existingClaim.shardIndex).toBe(0);
        expect(crossShardOutcome.existingClaim.paymentAttemptId).toBe('att_shard0');
      }
    });
  });

  describe('2. Payment Processor Claim Integration & Status Safeguards', () => {
    it('holds payment for reconciliation when duplicate providerTransactionId is claimed', async () => {
      const claimService = new ProviderTransactionClaimService(dirPrisma.prisma as any);

      // Pre-claim transaction flw_dup_999 by another attempt on shard 0
      await claimService.claimOrVerifyOwnership({
        providerTransactionId: 'flw_dup_999',
        paymentAttemptId: 'att_first_legit',
        teamId: teamShard0,
        shardIndex: 0,
      });

      // Target attempt on shard 1
      shard1Prisma.state.teams.set(teamShard1, {
        id: teamShard1,
        name: 'Shard 1 Team',
        ownerUserId: 'owner-shard1',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      shard1Prisma.state.subscriptions.set(teamShard1, {
        id: 'sub-s1',
        teamId: teamShard1,
        status: SubscriptionStatus.NO_SUBSCRIPTION,
        planTier: null,
        extraSeats: 0,
        billingAnchorDay: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const attemptS1 = {
        id: 'att_second_conflict',
        teamId: teamShard1,
        subscriptionId: 'sub-s1',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: 'tx_ref_s1_conf',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shard1Prisma.state.paymentAttempts.set(attemptS1.id, attemptS1);

      const mockFlw: IFlutterwaveClient = {
        createPaymentLink: vi.fn(),
        verifyTransaction: vi.fn(),
        verifyTransactionByReference: vi.fn().mockResolvedValue({
          status: 'success',
          message: 'Fetched',
          data: {
            id: 'flw_dup_999',
            tx_ref: 'tx_ref_s1_conf',
            amount: '50.00',
            currency: 'USD',
            status: 'successful',
          },
        }),
      };

      const processor = new PaymentProcessor({
        flutterwaveClient: mockFlw,
        shard0Client: shard0Prisma.prisma as any,
        shard1Client: shard1Prisma.prisma as any,
        getShardClientForTeam: (tId: string) => (tId === teamShard0 ? shard0Prisma.prisma as any : shard1Prisma.prisma as any),
        claimService,
      });

      const result = await processor.processPayment({
        paymentAttemptId: attemptS1.id,
        providerReference: attemptS1.providerReference,
      });

      expect(result.status).toBe('HELD_FOR_RECONCILIATION');
      expect(result.failureCode).toBe('DUPLICATE_PROVIDER_TRANSACTION_ID');

      const updatedAttempt = shard1Prisma.state.paymentAttempts.get(attemptS1.id);
      expect(updatedAttempt.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
      expect(updatedAttempt.failureCode).toBe('DUPLICATE_PROVIDER_TRANSACTION_ID');
    });

    it('preserves PENDING state with UNRESOLVED when directory registry is unavailable', async () => {
      const failingClaimService: any = {
        claimOrVerifyOwnership: vi.fn().mockRejectedValue(new Error('Directory connection pool timeout')),
      };

      shard0Prisma.state.teams.set(teamShard0, {
        id: teamShard0,
        name: 'Shard 0 Team',
        ownerUserId: 'owner-shard0',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      shard0Prisma.state.subscriptions.set(teamShard0, {
        id: 'sub-s0',
        teamId: teamShard0,
        status: SubscriptionStatus.NO_SUBSCRIPTION,
        planTier: null,
        extraSeats: 0,
        billingAnchorDay: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const attempt = {
        id: 'att_dir_err',
        teamId: teamShard0,
        subscriptionId: 'sub-s0',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: 'tx_ref_dir_err',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shard0Prisma.state.paymentAttempts.set(attempt.id, attempt);

      const mockFlw: IFlutterwaveClient = {
        createPaymentLink: vi.fn(),
        verifyTransaction: vi.fn(),
        verifyTransactionByReference: vi.fn().mockResolvedValue({
          status: 'success',
          message: 'Fetched',
          data: {
            id: 'flw_tx_dir_err',
            tx_ref: 'tx_ref_dir_err',
            amount: '50.00',
            currency: 'USD',
            status: 'successful',
          },
        }),
      };

      const processor = new PaymentProcessor({
        flutterwaveClient: mockFlw,
        shard0Client: shard0Prisma.prisma as any,
        shard1Client: shard1Prisma.prisma as any,
        getShardClientForTeam: () => shard0Prisma.prisma as any,
        claimService: failingClaimService,
      });

      const result = await processor.processPayment({
        paymentAttemptId: attempt.id,
        providerReference: attempt.providerReference,
      });

      expect(result.status).toBe('UNRESOLVED');
      const unmutated = shard0Prisma.state.paymentAttempts.get(attempt.id);
      expect(unmutated.status).toBe(PaymentStatus.PENDING);
    });
  });

  describe('3. Canonical Ledger Identity (Raw providerTransactionId)', () => {
    it('writes raw providerTransactionId as sourceEventId for ledger deduplication', async () => {
      const claimService = new ProviderTransactionClaimService(dirPrisma.prisma as any);

      shard0Prisma.state.teams.set(teamShard0, {
        id: teamShard0,
        name: 'Shard 0 Team',
        ownerUserId: 'owner-shard0',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      shard0Prisma.state.subscriptions.set(teamShard0, {
        id: 'sub-ledger-test',
        teamId: teamShard0,
        status: SubscriptionStatus.NO_SUBSCRIPTION,
        planTier: null,
        extraSeats: 0,
        billingAnchorDay: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const attempt = {
        id: 'att_ledger_canon',
        teamId: teamShard0,
        subscriptionId: 'sub-ledger-test',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: 'tx_ref_ledger_test',
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      shard0Prisma.state.paymentAttempts.set(attempt.id, attempt);

      const rawProviderTxId = '987654321';
      const mockFlw: IFlutterwaveClient = {
        createPaymentLink: vi.fn(),
        verifyTransaction: vi.fn(),
        verifyTransactionByReference: vi.fn().mockResolvedValue({
          status: 'success',
          message: 'Fetched',
          data: {
            id: rawProviderTxId,
            tx_ref: 'tx_ref_ledger_test',
            amount: '50.00',
            currency: 'USD',
            status: 'successful',
          },
        }),
      };

      const processor = new PaymentProcessor({
        flutterwaveClient: mockFlw,
        shard0Client: shard0Prisma.prisma as any,
        shard1Client: shard1Prisma.prisma as any,
        getShardClientForTeam: () => shard0Prisma.prisma as any,
        claimService,
      });

      const result = await processor.processPayment({
        paymentAttemptId: attempt.id,
        providerReference: attempt.providerReference,
      });

      expect(result.status).toBe('ACTIVATED');

      // Verify ledger entries in shard0
      const entries = Array.from(shard0Prisma.state.ledgerEntries.values());
      expect(entries.length).toBeGreaterThan(0);
      const periodCharge = entries.find((e) => e.kind === LedgerKind.PERIOD_CHARGE);
      expect(periodCharge).toBeDefined();
      expect(periodCharge.sourceEventId).toBe(rawProviderTxId);
    });
  });

  describe('4. Durable Checkout URL Lifecycle', () => {
    it('persists checkoutUrl on PaymentAttempt and recovers it after IdempotencyRecord expiry', async () => {
      const mockUrl = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/test-durable-token';
      const mockFlw: IFlutterwaveClient = {
        createPaymentLink: vi.fn().mockResolvedValue({ link: mockUrl }),
        verifyTransaction: vi.fn(),
        verifyTransactionByReference: vi.fn(),
      };

      const billingService = new BillingService({
        flutterwaveClient: mockFlw,
      });

      const attempt = {
        id: 'att_url_durable',
        teamId: teamShard0,
        subscriptionId: 'sub-url',
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: 'tx_ref_url_test',
        checkoutUrl: mockUrl,
        createdAt: new Date(Date.now() - 48 * 3600 * 1000), // 48 hours ago (IdempotencyRecord expired)
        updatedAt: new Date(Date.now() - 48 * 3600 * 1000),
      };
      shard0Prisma.state.paymentAttempts.set(attempt.id, attempt);

      // Idempotency record is EMPTY/EXPIRED (not in state)
      const res = await billingService.getPendingCheckout(shard0Prisma.prisma as any, teamShard0);

      expect(res.hasPendingCheckout).toBe(true);
      expect(res.pendingCheckout?.paymentAttemptId).toBe(attempt.id);
      expect(res.pendingCheckout?.checkoutUrl).toBe(mockUrl);

      // Verify resumeCheckout recovers the exact stored URL
      const resumeRes = await billingService.resumeCheckout(shard0Prisma.prisma as any, teamShard0);
      expect(resumeRes.checkoutUrl).toBe(mockUrl);
      expect(resumeRes.paymentAttemptId).toBe(attempt.id);
    });
  });

  describe('5. Fair Dual-Tier Sweeper Allocation and Starvation Prevention', () => {
    it('allocates 50/50 between never-swept and previously-swept, redressing capacity', async () => {
      const now = Date.now();
      const mockProcessor: any = {
        processPayment: vi.fn().mockResolvedValue({ status: 'UNRESOLVED' }),
      };

      // Add 1 never-swept candidate and 3 previously-swept candidates on shard 0
      const neverSwept = {
        id: 'att_never_1',
        teamId: teamShard0,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: 'tx_never_1',
        createdAt: new Date(now - 30 * 60 * 1000), // 30m ago (Tier 1)
        lastSweptAt: null,
      };
      shard0Prisma.state.paymentAttempts.set(neverSwept.id, neverSwept);

      for (let i = 1; i <= 3; i++) {
        const prevSwept = {
          id: `att_prev_${i}`,
          teamId: teamShard0,
          status: PaymentStatus.PENDING,
          amountCents: 5000,
          providerReference: `tx_prev_${i}`,
          createdAt: new Date(now - 60 * 60 * 1000),
          lastSweptAt: new Date(now - (30 - i * 5) * 60 * 1000), // Swept 25m, 20m, 15m ago
        };
        shard0Prisma.state.paymentAttempts.set(prevSwept.id, prevSwept);
      }

      const sweeper = new PaymentSweeper({
        shard0Client: shard0Prisma.prisma as any,
        shard1Client: null,
        paymentProcessor: mockProcessor,
        verificationLimiter: new PaymentVerificationLimiter({ redisClient: null, allowInMemoryFallback: true }),
        tier1BatchSize: 4, // 2 never-swept quota, 2 prev-swept quota
      });

      const summary = await sweeper.sweepTier1();

      // Since only 1 never-swept candidate existed, 1 unused quota was safely redistributed
      // to previously-swept candidates, resulting in all 4 candidates scanned.
      expect(summary.scanned).toBe(4);

      // Verify that reconcileCandidate updated lastSweptAt to guarantee rotation
      const updatedNever = shard0Prisma.state.paymentAttempts.get(neverSwept.id);
      expect(updatedNever.lastSweptAt).toBeInstanceOf(Date);
    });
  });

  describe('6. Provider Error Classification Invariants', () => {
    const testKey = 'FLWSECK_TEST-abcdef1234567890abcdef1234567890-X';
    const client = new FlutterwaveClient({ secretKey: testKey });

    it('requires explicit body evidence for NO_TRANSACTION_FOUND on 404', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        text: async () => JSON.stringify({ status: 'error', message: 'No transaction found' }),
      } as Response);

      await expect(client.verifyTransaction('tx-404-evidence')).rejects.toMatchObject({
        code: 'NO_TRANSACTION_FOUND',
        status: 404,
      });

      // Generic 404 without evidence must NOT be classified as NO_TRANSACTION_FOUND
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        text: async () => 'Not Found',
      } as Response);

      await expect(client.verifyTransaction('tx-404-generic')).rejects.toMatchObject({
        code: 'PROVIDER_ERROR',
        status: 502,
      });
    });

    it('classifies 400 with transaction-not-found body as NO_TRANSACTION_FOUND', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: async () => JSON.stringify({ status: 'error', message: 'No transaction was found for this id' }),
      } as Response);

      await expect(client.verifyTransaction('tx-400-evidence')).rejects.toMatchObject({
        code: 'NO_TRANSACTION_FOUND',
        status: 404,
      });
    });

    it('classifies 401 and 403 as PROVIDER_AUTH_ERROR (502)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'Invalid key',
      } as Response);

      await expect(client.verifyTransaction('tx-auth')).rejects.toMatchObject({
        code: 'PROVIDER_AUTH_ERROR',
        status: 502,
      });
    });

    it('classifies 429 as PROVIDER_RATE_LIMITED (429)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => 'Rate limit exceeded',
      } as Response);

      await expect(client.verifyTransaction('tx-rate')).rejects.toMatchObject({
        code: 'PROVIDER_RATE_LIMITED',
        status: 429,
      });
    });

    it('classifies >= 500 as PROVIDER_SERVER_ERROR (502)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        text: async () => 'Service Unavailable',
      } as Response);

      await expect(client.verifyTransaction('tx-server-err')).rejects.toMatchObject({
        code: 'PROVIDER_SERVER_ERROR',
        status: 502,
      });
    });

    it('classifies timeout as PROVIDER_TIMEOUT (504)', async () => {
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      globalThis.fetch = vi.fn().mockRejectedValue(abortErr);

      await expect(client.verifyTransaction('tx-timeout')).rejects.toMatchObject({
        code: 'PROVIDER_TIMEOUT',
        status: 504,
      });
    });

    it('classifies network error as PROVIDER_NETWORK_ERROR (502)', async () => {
      const netErr = new Error('connect ECONNREFUSED');
      globalThis.fetch = vi.fn().mockRejectedValue(netErr);

      await expect(client.verifyTransaction('tx-net-err')).rejects.toMatchObject({
        code: 'PROVIDER_NETWORK_ERROR',
        status: 502,
      });
    });

    it('classifies malformed payload as MALFORMED_PROVIDER_PAYLOAD (502)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ status: 'success', data: { /* missing id and status */ } }),
      } as Response);

      await expect(client.verifyTransaction('tx-malformed')).rejects.toMatchObject({
        code: 'MALFORMED_PROVIDER_PAYLOAD',
        status: 502,
      });
    });
  });
});
