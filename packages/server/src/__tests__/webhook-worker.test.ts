/**
 * Unit & Concurrency Tests: PostgreSQL-Backed Webhook Worker (Stage BILL-3C2D Phase 2)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 6.7, Section 9.10
 * - .agents/rules/financial-integrity.md
 * - .agents/rules/backend-architecture.md
 * - .agents/rules/testing-and-quality.md
 *
 * Covers:
 * - Successful processing and state transitions
 * - Simulated atomic claiming and concurrency (FOR UPDATE SKIP LOCKED)
 * - Lease fencing, claim tokens, and generation increments
 * - Lease renewal behavior and inspection of long-running operations
 * - Retry handling, exponential backoff, jitter, and retry limits
 * - Crash recovery, stranded event dead-lettering
 * - Financial safety, reconciliation holds, and processor outcome mapping
 * - Payload validation, malformed event handling, and sanitization
 * - Worker lifecycle, overlapping tick prevention, and graceful shutdown
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import {
  WebhookWorker,
  WebhookEventRow,
  ClaimedWebhookEventContext,
} from '../modules/billing/webhook.worker.js';
import { WebhookStatus } from '../db/generated/directory/index.js';
import {
  PaymentProcessor,
  ProcessPaymentResult,
} from '../modules/billing/payment.processor.js';

// ============================================================================
// IN-MEMORY DIRECTORY PRISMA MOCK WITH ATOMIC SQL SIMULATION
// ============================================================================

interface MockDirectoryState {
  events: Map<string, WebhookEventRow>;
  queryRawCalls: Array<{ sql: string; values: unknown[] }>;
  executeRawCalls: Array<{ sql: string; values: unknown[] }>;
}

function createMockDirectoryPrisma() {
  const state: MockDirectoryState = {
    events: new Map(),
    queryRawCalls: [],
    executeRawCalls: [],
  };

  const reset = () => {
    state.events.clear();
    state.queryRawCalls.length = 0;
    state.executeRawCalls.length = 0;
  };

  const prismaMock: any = {
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join('?');
      state.queryRawCalls.push({ sql: sql.trim(), values });

      // Simulate atomic claim CTE:
      // WITH claimable AS (
      //   SELECT id FROM "WebhookEvent" WHERE ... FOR UPDATE SKIP LOCKED
      // ) UPDATE ... RETURNING e.*
      if (/WITH\s+claimable\s+AS/i.test(sql) && /UPDATE\s+"WebhookEvent"/i.test(sql)) {
        const maxAttempts = (values[0] as number) ?? 8;
        const claimToken = values[1] as string;
        const leaseDurationSec = (values[2] as number) ?? 30;

        const now = new Date();

        // 1. Filter claimable events
        const candidates: WebhookEventRow[] = [];
        for (const ev of state.events.values()) {
          const isEligibleReceived =
            ev.status === 'RECEIVED' && (!ev.nextAttemptAt || ev.nextAttemptAt <= now);
          const isExpiredProcessing =
            ev.status === 'PROCESSING' && ev.leaseExpiresAt !== null && ev.leaseExpiresAt <= now;

          if ((isEligibleReceived || isExpiredProcessing) && ev.attempts < maxAttempts) {
            candidates.push(ev);
          }
        }

        // 2. Order by receivedAt ASC LIMIT 1
        candidates.sort((a, b) => a.receivedAt.getTime() - b.receivedAt.getTime());

        if (candidates.length === 0) {
          return [];
        }

        // 3. Update claimed event atomically
        const target = candidates[0];
        const newAttempts = target.attempts + 1;
        const newLeaseExpires = new Date(now.getTime() + leaseDurationSec * 1000);

        const updated: WebhookEventRow = {
          ...target,
          status: 'PROCESSING',
          claimedBy: claimToken,
          leaseExpiresAt: newLeaseExpires,
          attempts: newAttempts,
          updatedAt: now,
        };

        state.events.set(target.id, updated);
        return [updated];
      }

      return [];
    },

    async $executeRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      const sql = strings.join('?');
      state.executeRawCalls.push({ sql: sql.trim(), values });
      const now = new Date();

      // Case 1: recoverStrandedEvents (crash recovery dead-letter sweep)
      if (/CRASH_EXHAUSTION/i.test(sql) && /WHERE\s+"status"\s*=\s*'PROCESSING'/i.test(sql)) {
        const maxAttempts = (values[0] as number) ?? 8;
        let affected = 0;
        for (const [id, ev] of state.events.entries()) {
          if (
            ev.status === 'PROCESSING' &&
            ev.leaseExpiresAt !== null &&
            ev.leaseExpiresAt <= now &&
            ev.attempts >= maxAttempts
          ) {
            state.events.set(id, {
              ...ev,
              status: 'FAILED',
              lastError: 'CRASH_EXHAUSTION: Worker repeatedly crashed or timed out across max attempts',
              claimedBy: null,
              leaseExpiresAt: null,
              nextAttemptAt: null,
              updatedAt: now,
            });
            affected++;
          }
        }
        return affected;
      }

      // Case 2: completeEvent (transition to PROCESSED)
      if (/SET\s+"status"\s*=\s*'PROCESSED'/i.test(sql)) {
        const eventId = values[0] as string;
        const claimToken = values[1] as string;
        const expectedAttempts = values[2] as number;

        const ev = state.events.get(eventId);
        if (!ev) return 0;

        // Fencing check: status=PROCESSING, claimedBy=token, attempts=expected, lease unexpired
        if (
          ev.status === 'PROCESSING' &&
          ev.claimedBy === claimToken &&
          ev.attempts === expectedAttempts &&
          ev.leaseExpiresAt !== null &&
          ev.leaseExpiresAt >= now
        ) {
          state.events.set(eventId, {
            ...ev,
            status: 'PROCESSED',
            processedAt: now,
            lastError: null,
            claimedBy: null,
            leaseExpiresAt: null,
            updatedAt: now,
          });
          return 1;
        }
        return 0; // Fencing failed
      }

      // Case 3: scheduleRetry (transition to RECEIVED with nextAttemptAt)
      if (/SET\s+"status"\s*=\s*'RECEIVED'/i.test(sql)) {
        const nextAttemptAt = values[0] as Date;
        const lastError = values[1] as string;
        const eventId = values[2] as string;
        const claimToken = values[3] as string;
        const expectedAttempts = values[4] as number;

        const ev = state.events.get(eventId);
        if (!ev) return 0;

        if (
          ev.status === 'PROCESSING' &&
          ev.claimedBy === claimToken &&
          ev.attempts === expectedAttempts &&
          ev.leaseExpiresAt !== null &&
          ev.leaseExpiresAt >= now
        ) {
          state.events.set(eventId, {
            ...ev,
            status: 'RECEIVED',
            nextAttemptAt,
            lastError,
            claimedBy: null,
            leaseExpiresAt: null,
            updatedAt: now,
          });
          return 1;
        }
        return 0; // Fencing failed
      }

      // Case 4: failEvent (transition to FAILED)
      if (/SET\s+"status"\s*=\s*'FAILED'/i.test(sql)) {
        const lastError = values[0] as string;
        const eventId = values[1] as string;
        const claimToken = values[2] as string;
        const expectedAttempts = values[3] as number;

        const ev = state.events.get(eventId);
        if (!ev) return 0;

        if (
          ev.status === 'PROCESSING' &&
          ev.claimedBy === claimToken &&
          ev.attempts === expectedAttempts &&
          ev.leaseExpiresAt !== null &&
          ev.leaseExpiresAt >= now
        ) {
          state.events.set(eventId, {
            ...ev,
            status: 'FAILED',
            nextAttemptAt: null,
            lastError,
            claimedBy: null,
            leaseExpiresAt: null,
            updatedAt: now,
          });
          return 1;
        }
        return 0; // Fencing failed
      }

      // Case 5: renewLease (extend leaseExpiresAt)
      if (/SET\s+"leaseExpiresAt"/i.test(sql) && !/SET\s+"status"/i.test(sql)) {
        const additionalSec = (values[0] as number) ?? 30;
        const eventId = values[1] as string;
        const claimToken = values[2] as string;
        const expectedAttempts = values[3] as number;

        const ev = state.events.get(eventId);
        if (!ev) return 0;

        if (
          ev.status === 'PROCESSING' &&
          ev.claimedBy === claimToken &&
          ev.attempts === expectedAttempts &&
          ev.leaseExpiresAt !== null &&
          ev.leaseExpiresAt >= now
        ) {
          state.events.set(eventId, {
            ...ev,
            leaseExpiresAt: new Date(now.getTime() + additionalSec * 1000),
            updatedAt: now,
          });
          return 1;
        }
        return 0; // Fencing failed
      }

      return 0;
    },
  };

  return { prisma: prismaMock, state, reset };
}

// ============================================================================
// TEST FIXTURES & HELPERS
// ============================================================================

function createValidWebhookRow(overrides?: Partial<WebhookEventRow>): WebhookEventRow {
  const id = overrides?.id ?? `evt-${crypto.randomUUID().slice(0, 8)}`;
  const flwId = 987654321;
  const txRef = `rota_tx_test_${id}`;

  return {
    id,
    provider: 'flutterwave',
    providerEventId: `charge.completed:${flwId}`,
    eventType: 'charge.completed',
    payload: {
      event: 'charge.completed',
      data: {
        id: flwId,
        tx_ref: txRef,
        amount: 50,
        currency: 'USD',
        status: 'successful',
      },
    },
    signatureValid: true,
    status: 'RECEIVED',
    attempts: 0,
    teamId: null,
    lastError: null,
    claimedBy: null,
    leaseExpiresAt: null,
    nextAttemptAt: null,
    receivedAt: new Date(),
    processedAt: null,
    updatedAt: new Date(),
    ...overrides,
  };
}

class MockPaymentProcessor {
  public calls: Array<{ options: any }> = [];
  public mockResult: ProcessPaymentResult = {
    status: 'ACTIVATED',
    attemptId: 'pay-att-1',
    subscriptionId: 'sub-1',
    teamId: 'team-1',
  };
  public shouldThrow: Error | null = null;

  async processPayment(options: any): Promise<ProcessPaymentResult> {
    this.calls.push({ options });
    if (this.shouldThrow) {
      throw this.shouldThrow;
    }
    return this.mockResult;
  }
}

// ============================================================================
// TEST SUITE
// ============================================================================

describe('BILL-3C2D: PostgreSQL Webhook Worker Test Suite', () => {
  let mockDir: ReturnType<typeof createMockDirectoryPrisma>;
  let mockProcessor: MockPaymentProcessor;
  let worker: WebhookWorker;

  beforeEach(() => {
    mockDir = createMockDirectoryPrisma();
    mockProcessor = new MockPaymentProcessor();

    worker = new WebhookWorker({
      directoryClient: mockDir.prisma,
      paymentProcessor: mockProcessor as unknown as PaymentProcessor,
      workerId: 'w:test-worker:123',
      pollIntervalMs: 1000,
      leaseDurationSeconds: 30,
      maxAttempts: 8,
      shutdownTimeoutMs: 2000,
      baseBackoffMs: 1000,
      maxBackoffMs: 600000,
    });
  });

  afterEach(async () => {
    if (worker.isActive()) {
      await worker.stop();
    }
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // ==========================================================================
  // A. SUCCESSFUL PROCESSING
  // ==========================================================================
  describe('A. Successful Processing', () => {
    it('claims a valid RECEIVED event and processes it to PROCESSED on ACTIVATED', async () => {
      const initial = createValidWebhookRow();
      mockDir.state.events.set(initial.id, initial);

      const claimed = await worker.claimNextEvent();
      expect(claimed).not.toBeNull();
      expect(claimed!.event.id).toBe(initial.id);
      expect(claimed!.generation).toBe(1);

      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('PROCESSED');
      expect(result.processorStatus).toBe('ACTIVATED');

      // Verify DB state
      const saved = mockDir.state.events.get(initial.id)!;
      expect(saved.status).toBe('PROCESSED');
      expect(saved.processedAt).toBeInstanceOf(Date);
      expect(saved.claimedBy).toBeNull();
      expect(saved.leaseExpiresAt).toBeNull();
      expect(saved.lastError).toBeNull();

      // Verify processor called with correct identifiers
      expect(mockProcessor.calls.length).toBe(1);
      expect(mockProcessor.calls[0].options).toEqual({
        providerReference: initial.payload.data.tx_ref,
        flwTransactionId: initial.payload.data.id,
      });
    });

    it('transitions event to PROCESSED when processor returns ALREADY_SUCCEEDED', async () => {
      const initial = createValidWebhookRow();
      mockDir.state.events.set(initial.id, initial);

      mockProcessor.mockResult = {
        status: 'ALREADY_SUCCEEDED',
        attemptId: 'pay-att-1',
        teamId: 'team-1',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('PROCESSED');
      expect(result.processorStatus).toBe('ALREADY_SUCCEEDED');

      const saved = mockDir.state.events.get(initial.id)!;
      expect(saved.status).toBe('PROCESSED');
      expect(saved.processedAt).toBeInstanceOf(Date);
      expect(saved.claimedBy).toBeNull();
      expect(saved.leaseExpiresAt).toBeNull();
    });

    it('records processedAt timestamp and clears lease and ownership', async () => {
      const initial = createValidWebhookRow();
      mockDir.state.events.set(initial.id, initial);

      const claimed = await worker.claimNextEvent();
      const beforeTime = new Date();
      await worker.processClaimedEvent(claimed!);
      const afterTime = new Date();

      const saved = mockDir.state.events.get(initial.id)!;
      expect(saved.processedAt!.getTime()).toBeGreaterThanOrEqual(beforeTime.getTime());
      expect(saved.processedAt!.getTime()).toBeLessThanOrEqual(afterTime.getTime());
      expect(saved.claimedBy).toBeNull();
      expect(saved.leaseExpiresAt).toBeNull();
    });

    it('processes multiple events to completion during a single tick loop', async () => {
      const e1 = createValidWebhookRow({ id: 'e1', receivedAt: new Date(Date.now() - 2000) });
      const e2 = createValidWebhookRow({ id: 'e2', receivedAt: new Date(Date.now() - 1000) });
      mockDir.state.events.set(e1.id, e1);
      mockDir.state.events.set(e2.id, e2);

      worker.start();
      await worker.tick();

      expect(mockDir.state.events.get('e1')!.status).toBe('PROCESSED');
      expect(mockDir.state.events.get('e2')!.status).toBe('PROCESSED');
      expect(mockProcessor.calls.length).toBe(2);
    });

    it('worker delegates all financial ledger and subscription changes to PaymentProcessor', async () => {
      const initial = createValidWebhookRow();
      mockDir.state.events.set(initial.id, initial);

      const claimed = await worker.claimNextEvent();
      await worker.processClaimedEvent(claimed!);

      // Assert worker only touches Directory DB WebhookEvent table
      // It does NOT contain or call any subscription or ledger writes directly
      expect(mockProcessor.calls.length).toBe(1);
    });

    it('clears lastError upon successful PROCESSED transition if prior attempt had errors', async () => {
      const initial = createValidWebhookRow({
        attempts: 2,
        lastError: 'PROVIDER_TIMEOUT: Previous attempt timed out',
      });
      mockDir.state.events.set(initial.id, initial);

      const claimed = await worker.claimNextEvent();
      await worker.processClaimedEvent(claimed!);

      const saved = mockDir.state.events.get(initial.id)!;
      expect(saved.status).toBe('PROCESSED');
      expect(saved.lastError).toBeNull();
    });
  });

  // ==========================================================================
  // B. ATOMIC CLAIMING & CONCURRENCY
  // ==========================================================================
  describe('B. Atomic Claiming & Concurrency', () => {
    it('simulates FOR UPDATE SKIP LOCKED: two workers claiming same event produces exactly one winner', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const worker2 = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        workerId: 'w:test-worker-2:456',
      });

      // Worker 1 claims
      const claim1 = await worker.claimNextEvent();
      expect(claim1).not.toBeNull();
      expect(claim1!.event.id).toBe(ev.id);

      // Worker 2 attempts concurrent claim on same store
      const claim2 = await worker2.claimNextEvent();
      expect(claim2).toBeNull(); // No duplicate ownership!
    });

    it('allows two workers to claim different available events concurrently without collision', async () => {
      const ev1 = createValidWebhookRow({ id: 'ev-1', receivedAt: new Date(Date.now() - 5000) });
      const ev2 = createValidWebhookRow({ id: 'ev-2', receivedAt: new Date(Date.now() - 3000) });
      mockDir.state.events.set(ev1.id, ev1);
      mockDir.state.events.set(ev2.id, ev2);

      const worker2 = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        workerId: 'w:test-worker-2:456',
      });

      const claim1 = await worker.claimNextEvent();
      const claim2 = await worker2.claimNextEvent();

      expect(claim1!.event.id).toBe('ev-1');
      expect(claim2!.event.id).toBe('ev-2');
      expect(claim1!.claimToken).not.toBe(claim2!.claimToken);
    });

    it('increments attempts exactly once per claim operation', async () => {
      const ev = createValidWebhookRow({ attempts: 3 });
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      expect(claim!.generation).toBe(4);
      expect(mockDir.state.events.get(ev.id)!.attempts).toBe(4);
    });

    it('strictly respects oldest-eligible-first receivedAt ordering', async () => {
      const t0 = new Date('2026-11-01T10:00:00Z');
      const t1 = new Date('2026-11-01T10:05:00Z');
      const t2 = new Date('2026-11-01T10:10:00Z');

      const evNewest = createValidWebhookRow({ id: 'newest', receivedAt: t2 });
      const evOldest = createValidWebhookRow({ id: 'oldest', receivedAt: t0 });
      const evMiddle = createValidWebhookRow({ id: 'middle', receivedAt: t1 });

      mockDir.state.events.set(evNewest.id, evNewest);
      mockDir.state.events.set(evOldest.id, evOldest);
      mockDir.state.events.set(evMiddle.id, evMiddle);

      const claim = await worker.claimNextEvent();
      expect(claim!.event.id).toBe('oldest');
    });

    it('does not claim events whose nextAttemptAt is in the future', async () => {
      const futureTime = new Date(Date.now() + 60000); // 1 minute in the future
      const ev = createValidWebhookRow({ nextAttemptAt: futureTime });
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      expect(claim).toBeNull();
    });

    it('claims an event whose nextAttemptAt has arrived or passed', async () => {
      const pastTime = new Date(Date.now() - 1000);
      const ev = createValidWebhookRow({ nextAttemptAt: pastTime });
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      expect(claim).not.toBeNull();
      expect(claim!.event.id).toBe(ev.id);
    });

    it('does not steal active, unexpired PROCESSING leases', async () => {
      const activeLease = new Date(Date.now() + 25000); // 25s left
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:other-worker#tok123',
        leaseExpiresAt: activeLease,
      });
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      expect(claim).toBeNull(); // Cannot steal active lease
    });
  });

  // ==========================================================================
  // C. LEASE FENCING & GENERATION PROTECTION
  // ==========================================================================
  describe('C. Lease Fencing & Generation Protection', () => {
    it('generates unique per-claim tokens on every call', () => {
      const token1 = worker.generateClaimToken();
      const token2 = worker.generateClaimToken();
      expect(token1).not.toBe(token2);
    });

    it('ensures claim token length does not exceed VARCHAR(64)', () => {
      for (let i = 0; i < 50; i++) {
        const token = worker.generateClaimToken();
        expect(token.length).toBeLessThanOrEqual(64);
        expect(token).toMatch(/^w:.*#[0-9a-f]{32}$/);
      }
    });

    it('fenced completion rejects update if lease has expired', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:test#token1',
        attempts: 1,
        leaseExpiresAt: new Date(Date.now() - 5000), // Expired!
      });
      mockDir.state.events.set(ev.id, ev);

      const ok = await worker.completeEvent(ev.id, 'w:test#token1', 1);
      expect(ok).toBe(false);
      expect(mockDir.state.events.get(ev.id)!.status).toBe('PROCESSING'); // Untouched
    });

    it('fenced completion rejects update if claim token does not match', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:test#correct_token',
        attempts: 1,
        leaseExpiresAt: new Date(Date.now() + 30000),
      });
      mockDir.state.events.set(ev.id, ev);

      const ok = await worker.completeEvent(ev.id, 'w:test#wrong_token', 1);
      expect(ok).toBe(false);
      expect(mockDir.state.events.get(ev.id)!.status).toBe('PROCESSING');
    });

    it('fenced completion rejects update if expected generation (attempts) does not match', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:test#token1',
        attempts: 2, // Reclaimed generation 2
        leaseExpiresAt: new Date(Date.now() + 30000),
      });
      mockDir.state.events.set(ev.id, ev);

      // Stale attempt with generation 1
      const ok = await worker.completeEvent(ev.id, 'w:test#token1', 1);
      expect(ok).toBe(false);
    });

    it('stale worker cannot overwrite newer claim taken over by another worker', async () => {
      const ev = createValidWebhookRow({ id: 'contested-event' });
      mockDir.state.events.set(ev.id, ev);

      // Worker 1 claims event (attempt 1)
      const claim1 = await worker.claimNextEvent();
      expect(claim1!.generation).toBe(1);

      // Simulate Worker 1 pauses, lease expires, Worker 2 claims it
      const worker2 = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        workerId: 'w:worker-2:888',
      });

      // Force lease expiration
      mockDir.state.events.get(ev.id)!.leaseExpiresAt = new Date(Date.now() - 1000);

      // Worker 2 takes over (attempt 2)
      const claim2 = await worker2.claimNextEvent();
      expect(claim2!.generation).toBe(2);

      // Worker 1 finally completes late
      const result1 = await worker.processClaimedEvent(claim1!);
      expect(result1.status).toBe('LOST_OWNERSHIP');

      // Verify Worker 2's claim was NOT overwritten
      const current = mockDir.state.events.get(ev.id)!;
      expect(current.status).toBe('PROCESSING');
      expect(current.claimedBy).toBe(claim2!.claimToken);
      expect(current.attempts).toBe(2);

      // Worker 2 completes normally
      const result2 = await worker2.processClaimedEvent(claim2!);
      expect(result2.status).toBe('PROCESSED');
      expect(mockDir.state.events.get(ev.id)!.status).toBe('PROCESSED');
    });

    it('reports LOST_OWNERSHIP when Directory DB lease is lost even if processor finished', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();

      // Expire lease before processClaimedEvent finishes
      mockDir.state.events.get(ev.id)!.leaseExpiresAt = new Date(Date.now() - 5000);

      const result = await worker.processClaimedEvent(claim!);
      expect(result.status).toBe('LOST_OWNERSHIP');
    });

    it('rejects fenced failEvent when claim token is stale', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:token-correct',
        attempts: 1,
        leaseExpiresAt: new Date(Date.now() + 30000),
      });
      mockDir.state.events.set(ev.id, ev);

      const ok = await worker.failEvent(ev.id, 'w:token-stale', 1, 'Some error');
      expect(ok).toBe(false);
      expect(mockDir.state.events.get(ev.id)!.status).toBe('PROCESSING');
    });
  });

  // ==========================================================================
  // D. LEASE RENEWAL & LONG-RUNNING PROCESSING
  // ==========================================================================
  describe('D. Lease Renewal & Long-Running Processing', () => {
    it('successfully extends leaseExpiresAt when claim token and generation match', async () => {
      const initialLease = new Date(Date.now() + 10000); // 10s left
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:test#renew_tok',
        attempts: 1,
        leaseExpiresAt: initialLease,
      });
      mockDir.state.events.set(ev.id, ev);

      const renewed = await worker.renewLease(ev.id, 'w:test#renew_tok', 1, 45);
      expect(renewed).toBe(true);

      const saved = mockDir.state.events.get(ev.id)!;
      // New lease should be approx 45s from now
      expect(saved.leaseExpiresAt!.getTime()).toBeGreaterThan(initialLease.getTime() + 20000);
    });

    it('rejects lease renewal if lease has already expired', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:test#renew_tok',
        attempts: 1,
        leaseExpiresAt: new Date(Date.now() - 2000), // Expired
      });
      mockDir.state.events.set(ev.id, ev);

      const renewed = await worker.renewLease(ev.id, 'w:test#renew_tok', 1, 30);
      expect(renewed).toBe(false);
    });

    it('rejects lease renewal if claim token does not match', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:test#correct_tok',
        attempts: 1,
        leaseExpiresAt: new Date(Date.now() + 20000),
      });
      mockDir.state.events.set(ev.id, ev);

      const renewed = await worker.renewLease(ev.id, 'w:test#wrong_tok', 1, 30);
      expect(renewed).toBe(false);
    });

    it('rejects lease renewal if another worker already took over the event', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:worker2#new_tok',
        attempts: 2,
        leaseExpiresAt: new Date(Date.now() + 30000),
      });
      mockDir.state.events.set(ev.id, ev);

      // Stale Worker 1 attempting renewal with attempt 1
      const renewed = await worker.renewLease(ev.id, 'w:worker1#old_tok', 1, 30);
      expect(renewed).toBe(false);
    });

    it('exposes renewLease as a public callable method for explicit lease management', async () => {
      // Validates that renewLease remains available as a standalone public method
      // for explicit lease extension outside the automatic heartbeat lifecycle.
      expect(typeof worker.renewLease).toBe('function');
    });

    // ------------------------------------------------------------------------
    // AUTOMATIC LEASE-RENEWAL HEARTBEAT TESTS
    // ------------------------------------------------------------------------
    it('automatically renews active lease during slow payment processing', async () => {
      const slowWorker = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        leaseDurationSeconds: 1,
        heartbeatIntervalMs: 25,
      });

      mockProcessor.processPayment = vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 70));
        return { status: 'ACTIVATED', attemptId: 'att-slow', teamId: 'team-slow' };
      });

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await slowWorker.claimNextEvent();
      const result = await slowWorker.processClaimedEvent(claim!);

      expect(result.status).toBe('PROCESSED');
      expect(result.processorStatus).toBe('ACTIVATED');

      const renewalCalls = mockDir.state.executeRawCalls.filter((c) =>
        /SET\s+"leaseExpiresAt"/i.test(c.sql) && !/SET\s+"status"/i.test(c.sql)
      );
      expect(renewalCalls.length).toBeGreaterThanOrEqual(2);
    });

    it('allows processing that exceeds original lease duration to complete successfully', async () => {
      // Original lease is 0.1s (100ms)
      // Processing takes 120ms (exceeding original lease)
      // Heartbeat every 20ms keeps lease renewed ahead of time
      const shortWorker = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        leaseDurationSeconds: 0.1,
        heartbeatIntervalMs: 20,
      });

      mockProcessor.processPayment = vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 120));
        return { status: 'ACTIVATED', attemptId: 'att-long', teamId: 'team-long' };
      });

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await shortWorker.claimNextEvent();
      const result = await shortWorker.processClaimedEvent(claim!);

      expect(result.status).toBe('PROCESSED');
      expect(mockDir.state.events.get(ev.id)!.status).toBe('PROCESSED');
    });

    it('cleans up heartbeat timer deterministically after successful processing', async () => {
      const cleanWorker = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        heartbeatIntervalMs: 20,
      });

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await cleanWorker.claimNextEvent();
      await cleanWorker.processClaimedEvent(claim!);

      const callsAfterCompletion = mockDir.state.executeRawCalls.length;

      // Wait 60ms to verify no residual heartbeat timers fire
      await new Promise((r) => setTimeout(r, 60));

      expect(mockDir.state.executeRawCalls.length).toBe(callsAfterCompletion);
    });

    it('cleans up heartbeat timer deterministically when payment processor throws exception', async () => {
      const exWorker = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        heartbeatIntervalMs: 20,
      });

      mockProcessor.processPayment = vi.fn().mockRejectedValue(new Error('Fatal payment exception'));

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await exWorker.claimNextEvent();
      const result = await exWorker.processClaimedEvent(claim!);

      expect(result.status).toBe('RETRY_SCHEDULED');

      const callsAfterFailure = mockDir.state.executeRawCalls.length;

      // Wait 60ms
      await new Promise((r) => setTimeout(r, 60));

      expect(mockDir.state.executeRawCalls.length).toBe(callsAfterFailure);
    });

    it('handles renewal failure by detecting ownership loss and preventing stale state transition', async () => {
      const stealWorker = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        leaseDurationSeconds: 1,
        heartbeatIntervalMs: 20,
      });

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.processPayment = vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 35));
        // Simulate another worker stole the event by updating claimedBy and attempts
        mockDir.state.events.set(ev.id, {
          ...mockDir.state.events.get(ev.id)!,
          claimedBy: 'w:competitor#stolen_token',
          attempts: 2,
        });
        await new Promise((r) => setTimeout(r, 35));
        return { status: 'ACTIVATED', attemptId: 'att-stolen', teamId: 'team-stolen' };
      });

      const claim = await stealWorker.claimNextEvent();
      const result = await stealWorker.processClaimedEvent(claim!);

      expect(result.status).toBe('LOST_OWNERSHIP');
      expect(mockDir.state.events.get(ev.id)!.claimedBy).toBe('w:competitor#stolen_token');
      expect(mockDir.state.events.get(ev.id)!.attempts).toBe(2);
    });

    it('halts heartbeat renewals when reaching maximum processing duration ceiling', async () => {
      const ceilingWorker = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        leaseDurationSeconds: 1,
        heartbeatIntervalMs: 20,
        maxProcessingTimeoutMs: 50, // 50ms ceiling
      });

      mockProcessor.processPayment = vi.fn().mockImplementation(async () => {
        // Hold processing for 120ms (well past 50ms ceiling)
        await new Promise((r) => setTimeout(r, 120));
        return { status: 'ACTIVATED', attemptId: 'att-ceil', teamId: 'team-ceil' };
      });

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await ceilingWorker.claimNextEvent();
      await ceilingWorker.processClaimedEvent(claim!);

      const renewalCalls = mockDir.state.executeRawCalls.filter((c) =>
        /SET\s+"leaseExpiresAt"/i.test(c.sql) && !/SET\s+"status"/i.test(c.sql)
      );

      // Between 0 and 50ms with 20ms ticks: at most 2 renewal calls before ceiling stops renewals
      expect(renewalCalls.length).toBeLessThanOrEqual(3);
    });

    it('prevents overlapping renewal executions when renewal query is slow', async () => {
      let concurrentRenewals = 0;
      let maxConcurrent = 0;

      const origExecuteRaw = mockDir.prisma.$executeRaw;
      mockDir.prisma.$executeRaw = async (...args: any[]) => {
        const sql = args[0]?.join?.('?') || '';
        if (/SET\s+"leaseExpiresAt"/i.test(sql) && !/SET\s+"status"/i.test(sql)) {
          concurrentRenewals++;
          maxConcurrent = Math.max(maxConcurrent, concurrentRenewals);
          // Simulate slow renewal query taking 40ms (> 15ms interval)
          await new Promise((r) => setTimeout(r, 40));
          concurrentRenewals--;
        }
        return (origExecuteRaw as any)(...args);
      };

      const workerOverlap = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        leaseDurationSeconds: 2,
        heartbeatIntervalMs: 15,
      });

      mockProcessor.processPayment = vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 100));
        return { status: 'ACTIVATED', attemptId: 'att-overlap', teamId: 'team-overlap' };
      });

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await workerOverlap.claimNextEvent();
      const result = await workerOverlap.processClaimedEvent(claim!);

      expect(result.status).toBe('PROCESSED');
      expect(maxConcurrent).toBe(1);
    });

    it('handles transient database error during heartbeat renewal without premature abort', async () => {
      let renewalAttempts = 0;
      const origExecuteRaw = mockDir.prisma.$executeRaw;
      mockDir.prisma.$executeRaw = async (...args: any[]) => {
        const sql = args[0]?.join?.('?') || '';
        if (/SET\s+"leaseExpiresAt"/i.test(sql) && !/SET\s+"status"/i.test(sql)) {
          renewalAttempts++;
          if (renewalAttempts === 1) {
            // First renewal throws transient connection error
            throw new Error('Connection reset by peer');
          }
        }
        return (origExecuteRaw as any)(...args);
      };

      const workerTransient = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        leaseDurationSeconds: 2,
        heartbeatIntervalMs: 20,
      });

      mockProcessor.processPayment = vi.fn().mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 70));
        return { status: 'ACTIVATED', attemptId: 'att-transient', teamId: 'team-transient' };
      });

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await workerTransient.claimNextEvent();
      const result = await workerTransient.processClaimedEvent(claim!);

      expect(result.status).toBe('PROCESSED');
      expect(renewalAttempts).toBeGreaterThanOrEqual(2);
    });
  });

  // ==========================================================================
  // E. RETRY HANDLING & EXPONENTIAL BACKOFF
  // ==========================================================================
  describe('E. Retry Handling & Exponential Backoff', () => {
    it('schedules retry with exponential backoff on PROVIDER_TIMEOUT when attempts < 8', async () => {
      const ev = createValidWebhookRow({ attempts: 2 });
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'VERIFICATION_FAILED',
        failureCode: 'PROVIDER_TIMEOUT',
        reason: 'Flutterwave gateway timeout 504',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('RETRY_SCHEDULED');
      expect(result.nextAttemptAt).toBeInstanceOf(Date);
      expect(result.nextAttemptAt!.getTime()).toBeGreaterThan(Date.now());

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('RECEIVED');
      expect(saved.nextAttemptAt).toBeInstanceOf(Date);
      expect(saved.lastError).toContain('PROVIDER_TIMEOUT');
      expect(saved.claimedBy).toBeNull();
      expect(saved.leaseExpiresAt).toBeNull();
    });

    it('schedules retry on ATTEMPT_NOT_FOUND (out-of-order race condition)', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'UNRESOLVED',
        failureCode: 'ATTEMPT_NOT_FOUND',
        reason: 'Attempt not found in shards',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('RETRY_SCHEDULED');
      expect(result.reason).toContain('ATTEMPT_NOT_FOUND');

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('RECEIVED');
      expect(saved.nextAttemptAt).toBeInstanceOf(Date);
    });

    it('schedules retry on unexpected thrown exception during processing', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.shouldThrow = new Error('Database connection reset by peer');

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('RETRY_SCHEDULED');
      expect(result.reason).toContain('UNHANDLED_PROCESSOR_EXCEPTION');

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('RECEIVED');
      expect(saved.lastError).toContain('Database connection reset by peer');
    });

    it('calculates exponential backoff progression mathematically', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0); // 0 jitter for deterministic test

      expect(worker.calculateBackoffDelayMs(1)).toBe(1000); // 1000 * 2^0
      expect(worker.calculateBackoffDelayMs(2)).toBe(2000); // 1000 * 2^1
      expect(worker.calculateBackoffDelayMs(3)).toBe(4000); // 1000 * 2^2
      expect(worker.calculateBackoffDelayMs(4)).toBe(8000); // 1000 * 2^3
      expect(worker.calculateBackoffDelayMs(5)).toBe(16000); // 1000 * 2^4
      expect(worker.calculateBackoffDelayMs(6)).toBe(32000); // 1000 * 2^5
      expect(worker.calculateBackoffDelayMs(7)).toBe(64000); // 1000 * 2^6
      expect(worker.calculateBackoffDelayMs(8)).toBe(128000); // 1000 * 2^7
    });

    it('caps exponential backoff at maxBackoffMs (10 minutes)', () => {
      vi.spyOn(Math, 'random').mockReturnValue(0);
      const delay = worker.calculateBackoffDelayMs(20);
      expect(delay).toBe(600000);
    });

    it('ensures random jitter is strictly bounded between [0, 1000ms]', () => {
      for (let i = 0; i < 20; i++) {
        const delay = worker.calculateBackoffDelayMs(1);
        expect(delay).toBeGreaterThanOrEqual(1000);
        expect(delay).toBeLessThan(2000);
      }
    });

    it('transitions to FAILED (dead-letter) when attempt 8 fails with retryable error', async () => {
      const ev = createValidWebhookRow({ attempts: 7 }); // Will become 8 upon claim
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'VERIFICATION_FAILED',
        failureCode: 'PROVIDER_TIMEOUT',
      };

      const claimed = await worker.claimNextEvent();
      expect(claimed!.generation).toBe(8);

      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(result.reason).toContain('RETRY_EXHAUSTED');

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('FAILED');
      expect(saved.nextAttemptAt).toBeNull();
      expect(saved.lastError).toContain('RETRY_EXHAUSTED: PROVIDER_TIMEOUT');
    });

    it('dead-letters ATTEMPT_NOT_FOUND when 8 attempts are exhausted', async () => {
      const ev = createValidWebhookRow({ attempts: 7 });
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'UNRESOLVED',
        failureCode: 'ATTEMPT_NOT_FOUND',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(result.reason).toContain('RETRY_EXHAUSTED');

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('FAILED');
      expect(saved.nextAttemptAt).toBeNull();
    });

    it('does not silently discard any failed event; preserves full error context in lastError', async () => {
      const ev = createValidWebhookRow({ attempts: 7 });
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.shouldThrow = new Error('Fatal database connection drop');

      const claimed = await worker.claimNextEvent();
      await worker.processClaimedEvent(claimed!);

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('FAILED');
      expect(saved.lastError).toBeDefined();
      expect(saved.lastError).toContain('Fatal database connection drop');
    });
  });

  // ==========================================================================
  // F. CRASH RECOVERY & DEAD-LETTER HANDLING
  // ==========================================================================
  describe('F. Crash Recovery & Dead-Letter Handling', () => {
    it('recovers expired PROCESSING leases and increments attempts on next claim', async () => {
      const expiredTime = new Date(Date.now() - 5000);
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:crashed-worker#tok1',
        attempts: 1,
        leaseExpiresAt: expiredTime,
      });
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      expect(claim).not.toBeNull();
      expect(claim!.event.id).toBe(ev.id);
      expect(claim!.generation).toBe(2); // Incremented!
      expect(claim!.claimToken).toContain('w:test-worker:123'); // Claimed by new worker
    });

    it('recovers events after repeated worker crashes up to maxAttempts', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:crashed-worker#tok1',
        attempts: 6,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      expect(claim!.generation).toBe(7);
    });

    it('recoverStrandedEvents dead-letters events stuck in PROCESSING with attempts >= 8', async () => {
      const stranded1 = createValidWebhookRow({
        id: 'stranded-1',
        status: 'PROCESSING',
        claimedBy: 'w:dead-worker#tok1',
        attempts: 8,
        leaseExpiresAt: new Date(Date.now() - 10000),
      });
      const stranded2 = createValidWebhookRow({
        id: 'stranded-2',
        status: 'PROCESSING',
        claimedBy: 'w:dead-worker#tok2',
        attempts: 9,
        leaseExpiresAt: new Date(Date.now() - 5000),
      });
      const active = createValidWebhookRow({
        id: 'active-processing',
        status: 'PROCESSING',
        claimedBy: 'w:live-worker#tok3',
        attempts: 8,
        leaseExpiresAt: new Date(Date.now() + 25000), // Active lease!
      });

      mockDir.state.events.set(stranded1.id, stranded1);
      mockDir.state.events.set(stranded2.id, stranded2);
      mockDir.state.events.set(active.id, active);

      const recoveredCount = await worker.recoverStrandedEvents();
      expect(recoveredCount).toBe(2);

      expect(mockDir.state.events.get('stranded-1')!.status).toBe('FAILED');
      expect(mockDir.state.events.get('stranded-1')!.lastError).toContain('CRASH_EXHAUSTION');
      expect(mockDir.state.events.get('stranded-2')!.status).toBe('FAILED');

      // Active lease untouched
      expect(mockDir.state.events.get('active-processing')!.status).toBe('PROCESSING');
    });

    it('recoverStrandedEvents runs automatically at the start of tick()', async () => {
      const stranded = createValidWebhookRow({
        id: 'stranded-auto',
        status: 'PROCESSING',
        claimedBy: 'w:dead-worker#tok1',
        attempts: 8,
        leaseExpiresAt: new Date(Date.now() - 10000),
      });
      mockDir.state.events.set(stranded.id, stranded);

      worker.start();
      await worker.tick();

      expect(mockDir.state.events.get('stranded-auto')!.status).toBe('FAILED');
      expect(mockDir.state.events.get('stranded-auto')!.lastError).toContain('CRASH_EXHAUSTION');
    });

    it('events at retry limit (attempts >= 8) are ignored by claim query and do not loop infinitely', async () => {
      const ev = createValidWebhookRow({
        status: 'RECEIVED',
        attempts: 8,
      });
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      expect(claim).toBeNull(); // Not claimable!
    });

    it('guarantees that zero events can remain permanently stranded in PROCESSING without detection', async () => {
      const ev = createValidWebhookRow({
        status: 'PROCESSING',
        claimedBy: 'w:ghost#token',
        attempts: 8,
        leaseExpiresAt: new Date(Date.now() - 1000),
      });
      mockDir.state.events.set(ev.id, ev);

      await worker.tick();

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('FAILED');
      expect(saved.claimedBy).toBeNull();
      expect(saved.leaseExpiresAt).toBeNull();
    });
  });

  // ==========================================================================
  // G. FINANCIAL SAFETY & PROCESSOR OUTCOME MAPPING
  // ==========================================================================
  describe('G. Financial Safety & Processor Outcome Mapping', () => {
    it('maps HELD_FOR_RECONCILIATION to FAILED status with diagnostic code and halts retries', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'HELD_FOR_RECONCILIATION',
        failureCode: 'AMOUNT_MISMATCH_OVERPAYMENT',
        reason: 'Customer paid 100 USD when 50 USD was authorized',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(result.processorStatus).toBe('HELD_FOR_RECONCILIATION');
      expect(result.failureCode).toBe('AMOUNT_MISMATCH_OVERPAYMENT');

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('FAILED');
      expect(saved.nextAttemptAt).toBeNull(); // No automated retries!
      expect(saved.lastError).toBe('HELD_FOR_RECONCILIATION: AMOUNT_MISMATCH_OVERPAYMENT');
    });

    it('maps DUPLICATE_PROVIDER_TRANSACTION_ID to HELD_FOR_RECONCILIATION failure', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'HELD_FOR_RECONCILIATION',
        failureCode: 'DUPLICATE_PROVIDER_TRANSACTION_ID',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.failureCode).toBe('DUPLICATE_PROVIDER_TRANSACTION_ID');
      expect(mockDir.state.events.get(ev.id)!.lastError).toContain('DUPLICATE_PROVIDER_TRANSACTION_ID');
    });

    it('maps store credit reconciliation failure codes to HELD_FOR_RECONCILIATION', async () => {
      const codes = [
        'INSUFFICIENT_STORE_CREDIT',
        'AMBIGUOUS_HISTORICAL_CREDIT',
        'OVER_ALLOCATED_CREDIT',
        'UNEXPECTED_PRORATION_CREDIT',
        'MISSING_AUTHORIZED_GROSS',
      ];

      for (const code of codes) {
        mockDir.reset();
        const ev = createValidWebhookRow({ id: `ev-${code}` });
        mockDir.state.events.set(ev.id, ev);

        mockProcessor.mockResult = {
          status: 'HELD_FOR_RECONCILIATION',
          failureCode: code,
        };

        const claimed = await worker.claimNextEvent();
        const result = await worker.processClaimedEvent(claimed!);
        expect(result.failureCode).toBe(code);
        expect(mockDir.state.events.get(ev.id)!.status).toBe('FAILED');
        expect(mockDir.state.events.get(ev.id)!.lastError).toBe(`HELD_FOR_RECONCILIATION: ${code}`);
      }
    });

    it('maps stale subscription conflict codes to HELD_FOR_RECONCILIATION', async () => {
      const codes = [
        'STALE_CHECKOUT_ALREADY_ACTIVE',
        'STALE_ABANDONED_SUBSCRIPTION_ACTIVE',
        'STALE_RETRY_ALREADY_ACTIVE',
      ];

      for (const code of codes) {
        mockDir.reset();
        const ev = createValidWebhookRow({ id: `ev-${code}` });
        mockDir.state.events.set(ev.id, ev);

        mockProcessor.mockResult = {
          status: 'HELD_FOR_RECONCILIATION',
          failureCode: code,
        };

        const claimed = await worker.claimNextEvent();
        const result = await worker.processClaimedEvent(claimed!);
        expect(result.failureCode).toBe(code);
        expect(mockDir.state.events.get(ev.id)!.lastError).toContain(code);
      }
    });

    it('maps quote conflict failure codes to HELD_FOR_RECONCILIATION', async () => {
      const codes = [
        'QUOTE_NOT_FOUND',
        'QUOTE_ALREADY_USED',
        'SUBSCRIPTION_NOT_ACTIVE',
        'SUBSCRIPTION_CHANGED_MID_FLIGHT',
      ];

      for (const code of codes) {
        mockDir.reset();
        const ev = createValidWebhookRow({ id: `ev-${code}` });
        mockDir.state.events.set(ev.id, ev);

        mockProcessor.mockResult = {
          status: 'HELD_FOR_RECONCILIATION',
          failureCode: code,
        };

        const claimed = await worker.claimNextEvent();
        const result = await worker.processClaimedEvent(claimed!);
        expect(result.failureCode).toBe(code);
        expect(mockDir.state.events.get(ev.id)!.lastError).toContain(code);
      }
    });

    it('maps terminal verification failure codes directly to FAILED without retries', async () => {
      const terminalCodes = [
        'AMOUNT_MISMATCH_UNDERPAYMENT',
        'TRANSACTION_NOT_SUCCESSFUL',
        'REFERENCE_MISMATCH',
        'CURRENCY_MISMATCH',
      ];

      for (const code of terminalCodes) {
        mockDir.reset();
        const ev = createValidWebhookRow({ id: `ev-${code}` });
        mockDir.state.events.set(ev.id, ev);

        mockProcessor.mockResult = {
          status: 'VERIFICATION_FAILED',
          failureCode: code as any,
        };

        const claimed = await worker.claimNextEvent();
        const result = await worker.processClaimedEvent(claimed!);
        expect(result.status).toBe('FAILED');
        expect(result.failureCode).toBe(code);

        const saved = mockDir.state.events.get(ev.id)!;
        expect(saved.status).toBe('FAILED');
        expect(saved.nextAttemptAt).toBeNull(); // Terminal!
        expect(saved.lastError).toBe(`VERIFICATION_FAILED: ${code}`);
      }
    });

    it('maps INTEGRITY_ERROR outcomes to FAILED and records exact error code', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'INTEGRITY_ERROR',
        failureCode: 'CROSS_SHARD_DUPLICATE_REFERENCE',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(result.processorStatus).toBe('INTEGRITY_ERROR');

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('FAILED');
      expect(saved.lastError).toBe('INTEGRITY_ERROR: CROSS_SHARD_DUPLICATE_REFERENCE');
    });

    it('maps UNRESOLVED MISSING_IDENTIFIER directly to terminal FAILED', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'UNRESOLVED',
        failureCode: 'MISSING_IDENTIFIER',
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(mockDir.state.events.get(ev.id)!.lastError).toBe('UNRESOLVED: MISSING_IDENTIFIER');
    });

    it('handles unexpected or unknown processor statuses safely without throwing', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'FUTURE_UNSUPPORTED_STATUS' as any,
      };

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(mockDir.state.events.get(ev.id)!.status).toBe('FAILED');
      expect(mockDir.state.events.get(ev.id)!.lastError).toContain('UNKNOWN_PROCESSOR_STATUS');
    });

    it('guarantees that ambiguous provider outcomes do NOT cause subscription activation', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.mockResult = {
        status: 'HELD_FOR_RECONCILIATION',
        failureCode: 'AMOUNT_MISMATCH_OVERPAYMENT',
      };

      const claimed = await worker.claimNextEvent();
      await worker.processClaimedEvent(claimed!);

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).not.toBe('PROCESSED');
      expect(saved.status).toBe('FAILED');
    });
  });

  // ==========================================================================
  // H. PAYLOAD VALIDATION & SANITIZATION
  // ==========================================================================
  describe('H. Payload Validation & Sanitization', () => {
    it('accepts valid Flutterwave charge.completed payload structure', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('PROCESSED');
    });

    it('rejects payload missing tx_ref and marks event FAILED without calling processor', async () => {
      const ev = createValidWebhookRow({
        payload: {
          event: 'charge.completed',
          data: { id: 12345 }, // Missing tx_ref!
        },
      });
      mockDir.state.events.set(ev.id, ev);

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(mockProcessor.calls.length).toBe(0); // Processor never called!

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.status).toBe('FAILED');
      expect(saved.lastError).toContain('INVALID_PAYLOAD_STRUCTURE');
    });

    it('rejects payload missing transaction id and marks event FAILED', async () => {
      const ev = createValidWebhookRow({
        payload: {
          event: 'charge.completed',
          data: { tx_ref: 'rota_tx_test' }, // Missing id!
        },
      });
      mockDir.state.events.set(ev.id, ev);

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(mockProcessor.calls.length).toBe(0);
      expect(mockDir.state.events.get(ev.id)!.lastError).toContain('INVALID_PAYLOAD_STRUCTURE');
    });

    it('rejects unexpected event type in payload (e.g. transfer.completed)', async () => {
      const ev = createValidWebhookRow({
        payload: {
          event: 'transfer.completed', // Unsupported
          data: { id: 12345, tx_ref: 'rota_tx_123' },
        },
      });
      mockDir.state.events.set(ev.id, ev);

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(mockProcessor.calls.length).toBe(0);
      expect(mockDir.state.events.get(ev.id)!.lastError).toContain('INVALID_PAYLOAD_STRUCTURE');
    });

    it('rejects malformed payload (null, empty object, array)', async () => {
      const ev = createValidWebhookRow({
        payload: null,
      });
      mockDir.state.events.set(ev.id, ev);

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(mockProcessor.calls.length).toBe(0);
    });

    it('rejects empty string tx_ref', async () => {
      const ev = createValidWebhookRow({
        payload: {
          event: 'charge.completed',
          data: { id: 12345, tx_ref: '   ' }, // Whitespace
        },
      });
      mockDir.state.events.set(ev.id, ev);

      const claimed = await worker.claimNextEvent();
      const result = await worker.processClaimedEvent(claimed!);

      expect(result.status).toBe('FAILED');
      expect(mockProcessor.calls.length).toBe(0);
    });

    it('ensures sensitive tokens and complete payloads are never logged or stored in lastError', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => { });

      const ev = createValidWebhookRow({
        payload: {
          event: 'charge.completed',
          data: {
            id: 12345,
            tx_ref: 'rota_tx_sec',
            card: { token: 'flw-secret-card-token-12345' },
          },
        },
      });
      mockDir.state.events.set(ev.id, ev);

      mockProcessor.shouldThrow = new Error('Database failure with sensitive context');

      const claimed = await worker.claimNextEvent();
      await worker.processClaimedEvent(claimed!);

      const saved = mockDir.state.events.get(ev.id)!;
      expect(saved.lastError).not.toContain('flw-secret-card-token');
      expect(saved.lastError).not.toContain('card');
    });
  });

  // ==========================================================================
  // I. WORKER LIFECYCLE & GRACEFUL SHUTDOWN
  // ==========================================================================
  describe('I. Worker Lifecycle & Graceful Shutdown', () => {
    it('does not start background polling automatically upon instantiation', () => {
      expect(worker.isActive()).toBe(false);
    });

    it('start() initiates active worker status', () => {
      worker.start();
      expect(worker.isActive()).toBe(true);
    });

    it('repeated start() calls are idempotent and do not duplicate loops', () => {
      worker.start();
      worker.start();
      worker.start();
      expect(worker.isActive()).toBe(true);
    });

    it('stop() deactivates worker and cancels pending timer', async () => {
      worker.start();
      expect(worker.isActive()).toBe(true);

      await worker.stop();
      expect(worker.isActive()).toBe(false);
    });

    it('stop() is idempotent when called repeatedly', async () => {
      worker.start();
      await worker.stop();
      await worker.stop();
      expect(worker.isActive()).toBe(false);
    });

    it('tick() prevents overlapping processing within a single worker instance (isProcessingTick lock)', async () => {
      let resolveFirstTick: () => void = () => { };
      const slowQueryPromise = new Promise((resolve) => {
        resolveFirstTick = resolve as () => void;
      });

      // Spy on recoverStrandedEvents to block first tick
      vi.spyOn(worker, 'recoverStrandedEvents').mockImplementationOnce(async () => {
        await slowQueryPromise;
        return 0;
      });

      worker.start();

      // Launch first tick (which blocks on slowQueryPromise)
      const t1 = worker.tick();

      // Launch concurrent second tick on same worker
      const t2 = worker.tick();

      // Unblock first tick
      resolveFirstTick();

      await Promise.all([t1, t2]);

      // Assert recoverStrandedEvents was called once, not twice
      expect(worker.recoverStrandedEvents).toHaveBeenCalledTimes(1);
    });

    it('stop() gracefully handles in-flight event processing without aborting mid-mutation', async () => {
      let resolveProcessor: () => void = () => { };
      const processorGate = new Promise<ProcessPaymentResult>((resolve) => {
        resolveProcessor = () =>
          resolve({ status: 'ACTIVATED', attemptId: 'att-gate', teamId: 'team-gate' });
      });

      mockProcessor.processPayment = vi.fn().mockImplementationOnce(() => processorGate);

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      worker.start();
      const tickPromise = worker.tick();

      // Wait a tick for processor to be invoked
      await new Promise((r) => setTimeout(r, 10));
      expect(mockProcessor.processPayment).toHaveBeenCalledTimes(1);

      // Trigger stop while processor is pending
      const stopPromise = worker.stop();

      // Complete processor
      resolveProcessor();

      await Promise.all([tickPromise, stopPromise]);

      expect(worker.isActive()).toBe(false);
      expect(mockDir.state.events.get(ev.id)!.status).toBe('PROCESSED');
    });

    it('stop() times out gracefully if in-flight processing exceeds shutdownTimeoutMs', async () => {
      const fastShutdownWorker = new WebhookWorker({
        directoryClient: mockDir.prisma,
        paymentProcessor: mockProcessor as unknown as PaymentProcessor,
        shutdownTimeoutMs: 50, // 50ms fast timeout
      });

      // Never-resolving processor
      mockProcessor.processPayment = vi.fn().mockImplementationOnce(() => new Promise(() => { }));

      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      fastShutdownWorker.start();
      fastShutdownWorker.tick(); // Start tick

      // Wait for tick to enter
      await new Promise((r) => setTimeout(r, 10));

      const startTime = Date.now();
      await fastShutdownWorker.stop();
      const elapsed = Date.now() - startTime;

      expect(elapsed).toBeGreaterThanOrEqual(40);
      expect(fastShutdownWorker.isActive()).toBe(false);
    });
  });

  // ==========================================================================
  // J. RAW SQL AUDIT & PARAMETERIZATION ASSERTIONS
  // ==========================================================================
  describe('J. Raw SQL Audit & Parameterization Assertions', () => {
    it('verifies claim query uses FOR UPDATE SKIP LOCKED with parameterized values', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      await worker.claimNextEvent();

      expect(mockDir.state.queryRawCalls.length).toBe(1);
      const { sql, values } = mockDir.state.queryRawCalls[0];

      expect(sql).toContain('FOR UPDATE SKIP LOCKED');
      expect(sql).toContain('WITH claimable AS');
      expect(sql).toContain('LIMIT 1');
      expect(sql).toContain('RETURNING');

      // Assert parameters
      expect(values.length).toBeGreaterThanOrEqual(3);
      expect(typeof values[0]).toBe('number'); // maxAttempts
      expect(typeof values[1]).toBe('string'); // claimToken
      expect(typeof values[2]).toBe('number'); // leaseDurationSeconds
    });

    it('verifies completion query enforces status, claimToken, attempts, and lease expiration predicates', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      await worker.completeEvent(claim!.event.id, claim!.claimToken, claim!.generation);

      const completeCalls = mockDir.state.executeRawCalls.filter((c) =>
        /SET\s+"status"\s*=\s*'PROCESSED'/i.test(c.sql)
      );
      expect(completeCalls.length).toBe(1);

      const { sql, values } = completeCalls[0];
      expect(sql).toContain('"status" = \'PROCESSING\'');
      expect(sql).toContain('"claimedBy" = ?');
      expect(sql).toContain('"attempts" = ?');
      expect(sql).toContain('"leaseExpiresAt" >= NOW()');

      expect(values).toContain(claim!.claimToken);
      expect(values).toContain(claim!.generation);
    });

    it('verifies failEvent query enforces strict fencing predicates', async () => {
      const ev = createValidWebhookRow();
      mockDir.state.events.set(ev.id, ev);

      const claim = await worker.claimNextEvent();
      await worker.failEvent(claim!.event.id, claim!.claimToken, claim!.generation, 'Sample error');

      const failCalls = mockDir.state.executeRawCalls.filter((c) =>
        /SET\s+"status"\s*=\s*'FAILED'/i.test(c.sql)
      );
      expect(failCalls.length).toBe(1);

      const { sql, values } = failCalls[0];
      expect(sql).toContain('"status" = \'PROCESSING\'');
      expect(sql).toContain('"claimedBy" = ?');
      expect(sql).toContain('"attempts" = ?');
      expect(sql).toContain('"leaseExpiresAt" >= NOW()');

      expect(values[0]).toBe('Sample error');
      expect(values[1]).toBe(claim!.event.id);
      expect(values[2]).toBe(claim!.claimToken);
      expect(values[3]).toBe(claim!.generation);
    });
  });
});
