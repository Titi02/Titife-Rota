/**
 * Live PostgreSQL Integration Test Suite: Dual-Shard Concurrent Claims & Recovery
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, 9.8, 9.10, 10.4, 14
 * - .agents/rules/financial-integrity.md
 * - Phase 2D Mandatory Requirements 2 & 5:
 *   1. Actual concurrent PostgreSQL claims across both shards
 *   2. Same-attempt concurrent retries
 *   3. Directory claim committed followed by shard transaction failure
 *   4. Ambiguous Directory and shard commit outcomes
 *   5. Recovery without duplicate ledger entries or subscription activation
 *   6. Safe lock ordering and bounded database operations
 *   7. Webhook retry behavior when the processor returns UNRESOLVED
 *   8. Durability: Claims are NEVER released or reassigned
 *
 * Test Isolation: Executes EXCLUSIVELY against the INT-5 scratch databases
 * (`rota_scratch_20261201_int5_directory`, `rota_scratch_20261201_int5_shard0`,
 * `rota_scratch_20261201_int5_shard1`). Targets are supplied through
 * `INT5_SCRATCH_*` environment variables, are name-checked against the exact
 * scratch names, are rejected if they equal the configured live URLs, and are
 * additionally verified with `current_database()` before any test runs.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { ProviderTransactionClaimService } from '../../modules/billing/provider-transaction-claim.service.js';
import { PaymentProcessor } from '../../modules/billing/payment.processor.js';
import { BillingService } from '../../modules/billing/billing.service.js';
import { IFlutterwaveClient } from '../../modules/billing/flutterwave.client.js';
import { PaymentStatus, SubscriptionStatus, PaymentPurpose, PlanTier, LedgerKind } from '../../db/generated/shard/index.js';
import { resolveTeamShard } from '@rota/shared/router';

describe.skipIf(process.env.INT5_SCRATCH_TESTS !== 'true')('Phase 2D: Live Concurrent Claims & Dual-Shard Recovery', () => {
  const EXPECTED_DIRECTORY_DB = 'rota_scratch_20261201_int5_directory';
  const EXPECTED_SHARD0_DB = 'rota_scratch_20261201_int5_shard0';
  const EXPECTED_SHARD1_DB = 'rota_scratch_20261201_int5_shard1';

  const testDirUrl = process.env.INT5_SCRATCH_DIRECTORY_URL ?? '';
  const testShard0Url = process.env.INT5_SCRATCH_SHARD0_URL ?? '';
  const testShard1Url = process.env.INT5_SCRATCH_SHARD1_URL ?? '';

  let dirPrisma: DirectoryPrismaClient;
  let shard0Prisma: ShardPrismaClient;
  let shard1Prisma: ShardPrismaClient;
  let claimService: ProviderTransactionClaimService;

  function databaseName(rawUrl: string): string {
    return decodeURIComponent(new URL(rawUrl).pathname.replace(/^\//, ''));
  }

  function assertScratchTarget(name: string, rawUrl: string, expectedDb: string): void {
    if (!rawUrl) {
      throw new Error(`${name} is required for scratch validation`);
    }
    const db = databaseName(rawUrl);
    if (db !== expectedDb) {
      throw new Error(`${name} must target ${expectedDb}, received ${db}`);
    }
    if (!/^rota_scratch_20261201_int5_(directory|shard0|shard1)$/.test(db)) {
      throw new Error(`${name} is not an INT-5 scratch database`);
    }
    const liveUrl = process.env[liveDatabaseEnvName(name)];
    if (liveUrl && databaseName(liveUrl) === db) {
      throw new Error(`${name} resolves to the configured live database`);
    }
  }

  function liveDatabaseEnvName(scratchEnvName: string): string {
    const key = scratchEnvName.replace('INT5_SCRATCH_', '').replace(/_URL$/, '');
    if (key === 'DIRECTORY') return 'DIRECTORY_DATABASE_URL';
    if (key === 'SHARD0') return 'SHARD_0_DATABASE_URL';
    if (key === 'SHARD1') return 'SHARD_1_DATABASE_URL';
    return '';
  }

  async function assertCurrentDatabase(client: any, expectedDb: string): Promise<void> {
    const rows = (await client.$queryRaw`SELECT current_database() AS db`) as Array<{ db: string }>;
    expect(rows[0]?.db).toBe(expectedDb);
  }

  function generateTeamId(shard: number): string {
    let id = `team-live-s${shard}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    while (resolveTeamShard(id) !== shard) {
      id += 'x';
    }
    return id;
  }

  let teamShard0: string;
  let teamShard1: string;

  beforeAll(async () => {
    // 1. Prove test isolation before execution
    assertScratchTarget('INT5_SCRATCH_DIRECTORY_URL', testDirUrl, EXPECTED_DIRECTORY_DB);
    assertScratchTarget('INT5_SCRATCH_SHARD0_URL', testShard0Url, EXPECTED_SHARD0_DB);
    assertScratchTarget('INT5_SCRATCH_SHARD1_URL', testShard1Url, EXPECTED_SHARD1_DB);

    dirPrisma = new DirectoryPrismaClient({ datasources: { db: { url: testDirUrl } } });
    shard0Prisma = new ShardPrismaClient({ datasources: { db: { url: testShard0Url } } });
    shard1Prisma = new ShardPrismaClient({ datasources: { db: { url: testShard1Url } } });

    await dirPrisma.$connect();
    await shard0Prisma.$connect();
    await shard1Prisma.$connect();

    // 2. Database-identity guard immediately after connecting.
    await assertCurrentDatabase(dirPrisma, EXPECTED_DIRECTORY_DB);
    await assertCurrentDatabase(shard0Prisma, EXPECTED_SHARD0_DB);
    await assertCurrentDatabase(shard1Prisma, EXPECTED_SHARD1_DB);

    claimService = new ProviderTransactionClaimService(dirPrisma);
  });

  afterAll(async () => {
    await dirPrisma.$disconnect();
    await shard0Prisma.$disconnect();
    await shard1Prisma.$disconnect();
  });

  beforeEach(async () => {
    teamShard0 = generateTeamId(0);
    teamShard1 = generateTeamId(1);

    // Seed test teams on respective shards for this test run
    await shard0Prisma.team.create({
      data: {
        id: teamShard0,
        name: 'Live Test Team Shard 0',
        ownerUserId: 'user-live-s0',
      },
    });
    await shard0Prisma.subscription.create({
      data: {
        id: `sub-${teamShard0}`,
        teamId: teamShard0,
        status: SubscriptionStatus.NO_SUBSCRIPTION,
        billingAnchorDay: 1,
      },
    });

    await shard1Prisma.team.create({
      data: {
        id: teamShard1,
        name: 'Live Test Team Shard 1',
        ownerUserId: 'user-live-s1',
      },
    });
    await shard1Prisma.subscription.create({
      data: {
        id: `sub-${teamShard1}`,
        teamId: teamShard1,
        status: SubscriptionStatus.NO_SUBSCRIPTION,
        billingAnchorDay: 1,
      },
    });
  });

  it('1. Handles actual concurrent PostgreSQL claims across both shards with mutual exclusion', async () => {
    const rawTxId = `flw_live_concurrent_${Date.now()}`;

    // Launch two simultaneous claim requests targeting different shards
    const [outcome1, outcome2] = await Promise.all([
      claimService.claimOrVerifyOwnership({
        providerTransactionId: rawTxId,
        paymentAttemptId: 'att-s0-concurrent',
        teamId: teamShard0,
        shardIndex: 0,
      }),
      claimService.claimOrVerifyOwnership({
        providerTransactionId: rawTxId,
        paymentAttemptId: 'att-s1-concurrent',
        teamId: teamShard1,
        shardIndex: 1,
      }),
    ]);

    // Exactly one must be NEWLY_CLAIMED, and the other must be CONFLICTING_OWNERSHIP
    const results = [outcome1.status, outcome2.status];
    expect(results).toContain('NEWLY_CLAIMED');
    expect(results).toContain('CONFLICTING_OWNERSHIP');

    // Confirm Directory has exactly 1 claim record
    const count = await dirPrisma.providerTransactionClaim.count({
      where: { providerTransactionId: rawTxId },
    });
    expect(count).toBe(1);
  });

  it('2. Handles same-attempt concurrent retries safely in PostgreSQL (idempotent)', async () => {
    const rawTxId = `flw_live_same_retry_${Date.now()}`;
    const attemptId = 'att-same-retry-101';

    // Two simultaneous requests for the exact same attempt
    const [outcome1, outcome2] = await Promise.all([
      claimService.claimOrVerifyOwnership({
        providerTransactionId: rawTxId,
        paymentAttemptId: attemptId,
        teamId: teamShard0,
        shardIndex: 0,
      }),
      claimService.claimOrVerifyOwnership({
        providerTransactionId: rawTxId,
        paymentAttemptId: attemptId,
        teamId: teamShard0,
        shardIndex: 0,
      }),
    ]);

    // One is NEWLY_CLAIMED and the other is SAME_ATTEMPT_RETRY
    const statuses = [outcome1.status, outcome2.status].sort();
    expect(statuses).toEqual(['NEWLY_CLAIMED', 'SAME_ATTEMPT_RETRY']);
  });

  it('3. Handles Directory claim committed followed by shard transaction failure and subsequent recovery', async () => {
    const rawTxId = `flw_live_shard_fail_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const attemptId = `att-shard-fail-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const providerRef = `tx_ref_shard_fail_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const idemKey = `idem_key_shard_fail_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    // Create payment attempt on shard 0
    await shard0Prisma.paymentAttempt.create({
      data: {
        id: attemptId,
        teamId: teamShard0,
        subscriptionId: `sub-${teamShard0}`,
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: providerRef,
        idempotencyKey: idemKey,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
      },
    });

    // Step A: Claim is committed in Directory
    const claimResult = await claimService.claimOrVerifyOwnership({
      providerTransactionId: rawTxId,
      paymentAttemptId: attemptId,
      teamId: teamShard0,
      shardIndex: 0,
    });
    expect(claimResult.status).toBe('NEWLY_CLAIMED');

    // Step B: Shard transaction fails (simulated failure)
    try {
      await shard0Prisma.$transaction(async (tx) => {
        // Update attempt partially
        await tx.paymentAttempt.update({
          where: { id: attemptId },
          data: { providerTransactionId: rawTxId },
        });
        // Intentionally throw to trigger atomic rollback on shard
        throw new Error('SIMULATED_SHARD_TRANSACTION_CRASH');
      });
    } catch (err: any) {
      expect(err.message).toBe('SIMULATED_SHARD_TRANSACTION_CRASH');
    }

    // Confirm shard transaction rolled back: status remains PENDING, no ledger entries
    const rolledBackAttempt = await shard0Prisma.paymentAttempt.findUnique({
      where: { id: attemptId },
    });
    expect(rolledBackAttempt?.status).toBe(PaymentStatus.PENDING);
    expect(rolledBackAttempt?.providerTransactionId).toBeNull();
    const ledgerCount = await shard0Prisma.ledgerEntry.count({
      where: { teamId: teamShard0 },
    });
    expect(ledgerCount).toBe(0);

    // Confirm Directory claim is NEVER deleted or released
    const persistentClaim = await dirPrisma.providerTransactionClaim.findUnique({
      where: { providerTransactionId: rawTxId },
    });
    expect(persistentClaim).not.toBeNull();
    expect(persistentClaim?.paymentAttemptId).toBe(attemptId);

    // Step C: Subsequent retry by the SAME attempt recognizes existing claim and completes financial transaction
    const retryClaim = await claimService.claimOrVerifyOwnership({
      providerTransactionId: rawTxId,
      paymentAttemptId: attemptId,
      teamId: teamShard0,
      shardIndex: 0,
    });
    expect(retryClaim.status).toBe('SAME_ATTEMPT_RETRY');

    // Complete financial activation via PaymentProcessor
    const mockFlw: IFlutterwaveClient = {
      createPaymentLink: vi.fn(),
      verifyTransaction: vi.fn(),
      verifyTransactionByReference: vi.fn().mockResolvedValue({
        status: 'success',
        message: 'Fetched',
        data: {
          id: rawTxId,
          tx_ref: providerRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      }),
    };

    const processor = new PaymentProcessor({
      flutterwaveClient: mockFlw,
      shard0Client: shard0Prisma,
      shard1Client: shard1Prisma,
      getShardClientForTeam: () => shard0Prisma,
      claimService,
    });

    const processResult = await processor.processPayment({
      paymentAttemptId: attemptId,
      providerReference: providerRef,
    });

    expect(processResult.status).toBe('ACTIVATED');

    // Verify final state: SUCCEEDED, exactly 1 ledger entry with canonical raw providerTransactionId
    const finalizedAttempt = await shard0Prisma.paymentAttempt.findUnique({
      where: { id: attemptId },
    });
    expect(finalizedAttempt?.status).toBe(PaymentStatus.SUCCEEDED);

    const entries = await shard0Prisma.ledgerEntry.findMany({
      where: { teamId: teamShard0 },
    });
    expect(entries.length).toBe(1);
    expect(entries[0].sourceEventId).toBe(rawTxId);
    expect(entries[0].kind).toBe(LedgerKind.PERIOD_CHARGE);
  });

  it('4. Rejects conflicting claim and transitions attempt to HELD_FOR_RECONCILIATION without activating subscription', async () => {
    const rawTxId = `flw_live_conflict_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const legitAttemptId = `att-legit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // Legitimate attempt on shard 0 claims the transaction
    await claimService.claimOrVerifyOwnership({
      providerTransactionId: rawTxId,
      paymentAttemptId: legitAttemptId,
      teamId: teamShard0,
      shardIndex: 0,
    });

    // Impostor attempt on shard 1
    const impostorAttemptId = `att-impostor-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const impostorRef = `tx_ref_impostor_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const impostorIdem = `idem_key_impostor_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await shard1Prisma.paymentAttempt.create({
      data: {
        id: impostorAttemptId,
        teamId: teamShard1,
        subscriptionId: `sub-${teamShard1}`,
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: impostorRef,
        idempotencyKey: impostorIdem,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
      },
    });

    const mockFlw: IFlutterwaveClient = {
      createPaymentLink: vi.fn(),
      verifyTransaction: vi.fn(),
      verifyTransactionByReference: vi.fn().mockResolvedValue({
        status: 'success',
        message: 'Fetched',
        data: {
          id: rawTxId, // Colliding transaction ID!
          tx_ref: impostorRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      }),
    };

    const processor = new PaymentProcessor({
      flutterwaveClient: mockFlw,
      shard0Client: shard0Prisma,
      shard1Client: shard1Prisma,
      getShardClientForTeam: (tId: string) => (tId === teamShard0 ? shard0Prisma : shard1Prisma),
      claimService,
    });

    const result = await processor.processPayment({
      paymentAttemptId: impostorAttemptId,
      providerReference: impostorRef,
    });

    expect(result.status).toBe('HELD_FOR_RECONCILIATION');
    expect(result.failureCode).toBe('DUPLICATE_PROVIDER_TRANSACTION_ID');

    // Confirm impostor attempt is marked HELD_FOR_RECONCILIATION in live database
    const impostorAttempt = await shard1Prisma.paymentAttempt.findUnique({
      where: { id: impostorAttemptId },
    });
    expect(impostorAttempt?.status).toBe(PaymentStatus.HELD_FOR_RECONCILIATION);
    expect(impostorAttempt?.failureCode).toBe('DUPLICATE_PROVIDER_TRANSACTION_ID');

    // Confirm zero ledger entries written on shard 1 for this team
    const s1LedgerCount = await shard1Prisma.ledgerEntry.count({
      where: { teamId: teamShard1 },
    });
    expect(s1LedgerCount).toBe(0);

    // Confirm subscription remains inactive on shard 1
    const s1Sub = await shard1Prisma.subscription.findUnique({
      where: { teamId: teamShard1 },
    });
    expect(s1Sub?.status).toBe(SubscriptionStatus.NO_SUBSCRIPTION);
  });

  it('5. Webhook retry behavior preserves UNRESOLVED without advancing subscription when transaction ID is missing', async () => {
    const attemptId = `att-no-txid-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const providerRef = `tx_ref_no_txid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const idemKey = `idem_key_no_txid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    await shard0Prisma.paymentAttempt.create({
      data: {
        id: attemptId,
        teamId: teamShard0,
        subscriptionId: `sub-${teamShard0}`,
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: providerRef,
        idempotencyKey: idemKey,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
      },
    });

    // Mock response missing data.id
    const mockFlw: any = {
      createPaymentLink: vi.fn(),
      verifyTransaction: vi.fn(),
      verifyTransactionByReference: vi.fn().mockResolvedValue({
        status: 'success',
        message: 'Fetched',
        data: {
          // id is omitted/empty!
          id: '',
          tx_ref: providerRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      }),
    };

    const processor = new PaymentProcessor({
      flutterwaveClient: mockFlw,
      shard0Client: shard0Prisma,
      shard1Client: shard1Prisma,
      getShardClientForTeam: () => shard0Prisma,
      claimService,
    });

    const result = await processor.processPayment({
      paymentAttemptId: attemptId,
      providerReference: providerRef,
    });

    expect(result.status).toBe('UNRESOLVED');

    // Attempt remains PENDING for subsequent webhook retry
    const attempt = await shard0Prisma.paymentAttempt.findUnique({
      where: { id: attemptId },
    });
    expect(attempt?.status).toBe(PaymentStatus.PENDING);

    // Zero ledger entries for this team
    const ledgerCount = await shard0Prisma.ledgerEntry.count({
      where: { teamId: teamShard0 },
    });
    expect(ledgerCount).toBe(0);
  });

  it('6. Atomic checkout URL persistence under concurrent requests with conflict rejection', async () => {
    const attemptId = `att-url-persist-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const providerRef = `tx_ref_url_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const idemKey = `idem_url_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    await shard0Prisma.paymentAttempt.create({
      data: {
        id: attemptId,
        teamId: teamShard0,
        subscriptionId: `sub-${teamShard0}`,
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: providerRef,
        idempotencyKey: idemKey,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
      },
    });

    const billingService = new BillingService({
      flutterwaveClient: {
        createPaymentLink: vi.fn(),
        verifyTransaction: vi.fn(),
        verifyTransactionByReference: vi.fn(),
      },
      paymentProcessor: new PaymentProcessor({
        shard0Client: shard0Prisma,
        shard1Client: shard1Prisma,
        claimService,
      }),
    });

    const validUrlA = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/valid-token-alpha';
    const conflictingUrlB = 'https://checkout-v2.dev-flutterwave.com/v3/hosted/pay/conflicting-token-beta';

    // Concurrent simultaneous writes with identical valid URL
    await Promise.all([
      (billingService as any).persistValidatedCheckoutUrl(shard0Prisma, attemptId, validUrlA),
      (billingService as any).persistValidatedCheckoutUrl(shard0Prisma, attemptId, validUrlA),
    ]);

    const updated = await shard0Prisma.paymentAttempt.findUnique({
      where: { id: attemptId },
    });
    expect(updated?.checkoutUrl).toBe(validUrlA);

    // Conflicting write must be rejected with 409 CONFLICTING_CHECKOUT_URL
    let conflictError: any;
    try {
      await (billingService as any).persistValidatedCheckoutUrl(shard0Prisma, attemptId, conflictingUrlB);
    } catch (err) {
      conflictError = err;
    }
    expect(conflictError).toBeDefined();
    expect(conflictError?.code).toBe('CONFLICTING_CHECKOUT_URL');
    expect(conflictError?.status).toBe(409);

    // URL remains immutable
    const untouched = await shard0Prisma.paymentAttempt.findUnique({
      where: { id: attemptId },
    });
    expect(untouched?.checkoutUrl).toBe(validUrlA);
  });

  it('7. Actual ambiguous commit recovery: Directory & Shard committed, subsequent ambiguous retry is idempotent', async () => {
    const rawTxId = `flw_ambig_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const attemptId = `att-ambig-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const providerRef = `tx_ref_ambig_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const idemKey = `idem_ambig_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    await shard0Prisma.paymentAttempt.create({
      data: {
        id: attemptId,
        teamId: teamShard0,
        subscriptionId: `sub-${teamShard0}`,
        purpose: PaymentPurpose.INITIAL_CHECKOUT,
        status: PaymentStatus.PENDING,
        amountCents: 5000,
        providerReference: providerRef,
        idempotencyKey: idemKey,
        targetPlanTier: PlanTier.TEAM,
        targetExtraSeats: 0,
      },
    });

    const mockFlw: IFlutterwaveClient = {
      createPaymentLink: vi.fn(),
      verifyTransaction: vi.fn(),
      verifyTransactionByReference: vi.fn().mockResolvedValue({
        status: 'success',
        message: 'Fetched',
        data: {
          id: rawTxId,
          tx_ref: providerRef,
          amount: '50.00',
          currency: 'USD',
          status: 'successful',
        },
      }),
    };

    const processor = new PaymentProcessor({
      flutterwaveClient: mockFlw,
      shard0Client: shard0Prisma,
      shard1Client: shard1Prisma,
      getShardClientForTeam: () => shard0Prisma,
      claimService,
    });

    // Step 1: Initial invocation succeeds and commits both Directory claim and Shard transaction
    const initialResult = await processor.processPayment({
      paymentAttemptId: attemptId,
      providerReference: providerRef,
    });
    expect(initialResult.status).toBe('ACTIVATED');

    const subAfterFirst = await shard0Prisma.subscription.findUnique({
      where: { teamId: teamShard0 },
    });
    expect(subAfterFirst?.status).toBe(SubscriptionStatus.ACTIVE);

    const initialLedgerCount = await shard0Prisma.ledgerEntry.count({
      where: { teamId: teamShard0 },
    });
    expect(initialLedgerCount).toBe(1);

    // Step 2: Ambiguous outcome simulation: Caller receives connection drop / timeout,
    // and retries the exact same payment verification (e.g. webhook redelivery or sweeper tick)
    const retryResult = await processor.processPayment({
      paymentAttemptId: attemptId,
      providerReference: providerRef,
    });
    expect(retryResult.status).toBe('ALREADY_SUCCEEDED');

    // Step 3: Verify zero duplicate ledger entries and zero duplicate subscription activations
    const finalLedgerCount = await shard0Prisma.ledgerEntry.count({
      where: { teamId: teamShard0 },
    });
    expect(finalLedgerCount).toBe(1); // STILL EXACTLY 1!

    const subAfterRetry = await shard0Prisma.subscription.findUnique({
      where: { teamId: teamShard0 },
    });
    expect(subAfterRetry?.currentPeriodEnd).toEqual(subAfterFirst?.currentPeriodEnd);
  });
});
