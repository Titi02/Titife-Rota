/**
 * PostgreSQL-Backed Webhook Worker Core: Stage BILL-3C2D (Phase 1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 6.7, Section 9.10, FR-089, FR-090, AR-05, AR-51, AR-54
 * - .agents/rules/financial-integrity.md
 * - .agents/rules/backend-architecture.md
 * - .agents/rules/security-and-access.md
 *
 * Implements durable, concurrent background webhook event processing:
 * 1. Single-statement atomic claiming via PostgreSQL FOR UPDATE SKIP LOCKED.
 * 2. Strict dual-token fencing using per-claim tokens and generation counters.
 * 3. 30-second bounded leases with fenced renewal and crash recovery.
 * 4. Exhaustive, conservative delegation to BILL-3C2C PaymentProcessor.
 * 5. Exponential backoff with jitter up to 8 max attempts, with terminal dead-lettering.
 * 6. Guarded recovery of crash-exhausted events.
 */

import crypto from 'node:crypto';
import os from 'node:os';
import {
  PrismaClient as DirectoryPrismaClient,
  WebhookStatus,
} from '../../db/generated/directory/index.js';
import { getDirectoryClient } from '../../db/client.js';
import { PaymentProcessor, ProcessPaymentResult } from './payment.processor.js';
import {
  chargeCompletedPayloadSchema,
  ChargeCompletedPayload,
} from './webhook.schemas.js';

/**
 * Raw WebhookEvent row representation as returned by Directory DB queries.
 */
export interface WebhookEventRow {
  id: string;
  provider: string;
  providerEventId: string;
  eventType: string;
  payload: any;
  signatureValid: boolean;
  status: WebhookStatus;
  attempts: number;
  teamId: string | null;
  lastError: string | null;
  claimedBy: string | null;
  leaseExpiresAt: Date | null;
  nextAttemptAt: Date | null;
  receivedAt: Date;
  processedAt: Date | null;
  updatedAt: Date;
}

/**
 * Context of a successfully claimed webhook event.
 */
export interface ClaimedWebhookEventContext {
  event: WebhookEventRow;
  claimToken: string;
  generation: number;
}

/**
 * Result of worker processing an event.
 */
export interface WorkerProcessingResult {
  eventId: string;
  status: 'PROCESSED' | 'RETRY_SCHEDULED' | 'FAILED' | 'LOST_OWNERSHIP';
  processorStatus?: string;
  failureCode?: string;
  attempts?: number;
  nextAttemptAt?: Date;
  reason?: string;
}

/**
 * Dependency injection options for WebhookWorker.
 */
export const WEBHOOK_WAKEUP_CHANNEL = 'rota:webhooks:wakeup';

export interface WebhookWorkerDependencies {
  directoryClient?: DirectoryPrismaClient | null;
  paymentProcessor?: PaymentProcessor;
  workerId?: string;
  pollIntervalMs?: number;
  maxIdlePollIntervalMs?: number;
  leaseDurationSeconds?: number;
  maxAttempts?: number;
  shutdownTimeoutMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  heartbeatIntervalMs?: number;
  maxProcessingTimeoutMs?: number;
}

export class WebhookWorker {
  private readonly directoryClient: DirectoryPrismaClient | null;
  private readonly paymentProcessor: PaymentProcessor;
  public readonly workerId: string;
  public readonly pollIntervalMs: number;
  public readonly maxIdlePollIntervalMs: number;
  public readonly leaseDurationSeconds: number;
  public readonly maxAttempts: number;
  public readonly shutdownTimeoutMs: number;
  public readonly baseBackoffMs: number;
  public readonly maxBackoffMs: number;
  public readonly heartbeatIntervalMs: number;
  public readonly maxProcessingTimeoutMs: number;

  private isRunning = false;
  private isProcessingTick = false;
  private consecutiveIdleTicks = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopPromiseResolver: (() => void) | null = null;

  constructor(deps?: WebhookWorkerDependencies) {
    this.directoryClient = deps?.directoryClient !== undefined ? deps.directoryClient : getDirectoryClient();
    this.paymentProcessor = deps?.paymentProcessor ?? new PaymentProcessor();

    const host = os.hostname().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12) || 'host';
    const rand = crypto.randomBytes(3).toString('hex');
    this.workerId = deps?.workerId ?? `w:${host}:${process.pid}:${rand}`.slice(0, 24);

    this.pollIntervalMs = deps?.pollIntervalMs ?? 3000;
    this.maxIdlePollIntervalMs = Math.max(
      this.pollIntervalMs,
      deps?.maxIdlePollIntervalMs ?? 30000
    );
    this.leaseDurationSeconds = deps?.leaseDurationSeconds ?? 30;
    this.maxAttempts = deps?.maxAttempts ?? 8;
    this.shutdownTimeoutMs = deps?.shutdownTimeoutMs ?? 10000;
    this.baseBackoffMs = deps?.baseBackoffMs ?? 1000;
    this.maxBackoffMs = deps?.maxBackoffMs ?? 600000; // 10 minutes max
    this.heartbeatIntervalMs =
      deps?.heartbeatIntervalMs !== undefined
        ? Math.max(10, deps.heartbeatIntervalMs)
        : Math.max(100, Math.floor((this.leaseDurationSeconds * 1000) / 3));
    this.maxProcessingTimeoutMs = deps?.maxProcessingTimeoutMs ?? 300000; // 5 minutes max
  }

  /**
   * Safe getter for Directory Prisma client.
   */
  private getDirClient(): DirectoryPrismaClient | null {
    return this.directoryClient !== undefined ? this.directoryClient : getDirectoryClient();
  }

  /**
   * Generates a cryptographically secure, per-claim fencing token.
   * Format: `${workerId}#${randomHex16}` (max 24 + 1 + 32 = 57 chars <= VARCHAR(64)).
   */
  public generateClaimToken(): string {
    const randomHex = crypto.randomBytes(16).toString('hex');
    return `${this.workerId}#${randomHex}`;
  }

  /**
   * Calculates exponential backoff with full random jitter.
   * delay = min(maxBackoff, baseBackoff * 2^(attempts - 1)) + jitter(0..1000ms)
   */
  public calculateBackoffDelayMs(attempts: number): number {
    const exponent = Math.max(0, attempts - 1);
    const base = Math.min(this.maxBackoffMs, this.baseBackoffMs * Math.pow(2, exponent));
    const jitter = Math.floor(Math.random() * 1000);
    return Math.min(this.maxBackoffMs, base + jitter);
  }

  /**
   * Starts the worker background polling loop.
   * Does NOT auto-start in constructor or upon import.
   */
  public start(): void {
    if (this.isRunning) {
      return;
    }
    this.isRunning = true;
    this.scheduleNextTick(0);
  }

  /**
   * Gracefully stops the worker, bounded by shutdownTimeoutMs.
   */
  public async stop(): Promise<void> {
    if (!this.isRunning) {
      return;
    }
    this.isRunning = false;

    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    if (!this.isProcessingTick) {
      return;
    }

    // Await active in-flight tick completion up to timeout
    await new Promise<void>((resolve) => {
      this.stopPromiseResolver = resolve;
      const timeoutTimer = setTimeout(() => {
        if (this.stopPromiseResolver) {
          this.stopPromiseResolver = null;
          resolve();
        }
      }, this.shutdownTimeoutMs);

      // Prevent timer from keeping process open if already unref'd
      if (typeof timeoutTimer.unref === 'function') {
        timeoutTimer.unref();
      }
    });
  }

  /**
   * Returns current running status of the worker.
   */
  public isActive(): boolean {
    return this.isRunning;
  }

  /**
   * Schedules next tick with randomized jitter (±20%) to avoid lock convoying.
   */
  private scheduleNextTick(delayMs: number): void {
    if (!this.isRunning) {
      return;
    }
    this.timer = setTimeout(async () => {
      this.timer = null;
      await this.tick();
    }, delayMs);

    if (this.timer && typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  /**
   * Computes adaptive next poll interval: stays at `pollIntervalMs` (default 3s) while active
   * and backs off exponentially up to `maxIdlePollIntervalMs` (default 30s) when idle to cut
   * idle DB queries by ~90% and preserve cloud PostgreSQL compute/autosuspend budgets.
   */
  public computeNextPollDelayMs(hadWork: boolean, randomUnit = Math.random()): number {
    if (hadWork) {
      this.consecutiveIdleTicks = 0;
    } else {
      this.consecutiveIdleTicks += 1;
    }

    const baseInterval = hadWork
      ? this.pollIntervalMs
      : Math.min(
          this.maxIdlePollIntervalMs,
          this.pollIntervalMs * Math.pow(2, Math.max(0, this.consecutiveIdleTicks - 1))
        );
    const jitter = Math.floor(randomUnit * (baseInterval * 0.4)) - baseInterval * 0.2;
    return Math.max(500, Math.floor(baseInterval + jitter));
  }

  /**
   * Immediately wakes the worker from idle backoff when a new webhook is ingested.
   */
  public wakeUp(): void {
    this.consecutiveIdleTicks = 0;
    if (!this.isRunning || this.isProcessingTick) {
      return;
    }
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.scheduleNextTick(0);
  }

  /**
   * Single worker iteration:
   * 1. Recovers crash-exhausted stranded events.
   * 2. Loops and processes available claimable events until the queue is drained.
   * 3. Reschedules next tick using adaptive idle backoff.
   */
  public async tick(): Promise<void> {
    if (this.isProcessingTick) {
      return;
    }
    this.isProcessingTick = true;
    let hadWork = false;

    try {
      // Step A: Recover any crash-exhausted events stranded in PROCESSING
      const recovered = await this.recoverStrandedEvents();
      if (recovered > 0) {
        hadWork = true;
      }

      // Step B: Drain available eligible events in a bounded loop
      let continueDraining = true;
      while (continueDraining && this.isRunning) {
        const claimed = await this.claimNextEvent();
        if (!claimed) {
          continueDraining = false;
          break;
        }

        hadWork = true;
        await this.processClaimedEvent(claimed);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[WEBHOOK_WORKER_ERROR] Tick execution failed: ${msg}`);
    } finally {
      this.isProcessingTick = false;
      if (this.stopPromiseResolver) {
        const resolver = this.stopPromiseResolver;
        this.stopPromiseResolver = null;
        resolver();
      } else if (this.isRunning) {
        const nextDelay = this.computeNextPollDelayMs(hadWork);
        this.scheduleNextTick(nextDelay);
      }
    }
  }

  /**
   * Guards against poison messages or repeated crashes:
   * Transitions events stuck in PROCESSING with expired leases and attempts >= maxAttempts to FAILED.
   */
  public async recoverStrandedEvents(): Promise<number> {
    const client = this.getDirClient();
    if (!client || typeof client.$executeRaw !== 'function') {
      return 0;
    }

    try {
      const affected = await client.$executeRaw`
        UPDATE "WebhookEvent"
        SET
          "status" = 'FAILED',
          "lastError" = 'CRASH_EXHAUSTION: Worker repeatedly crashed or timed out across max attempts',
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "nextAttemptAt" = NULL,
          "updatedAt" = NOW()
        WHERE "status" = 'PROCESSING'
          AND "leaseExpiresAt" IS NOT NULL
          AND "leaseExpiresAt" <= NOW()
          AND "attempts" >= ${this.maxAttempts}
      `;
      if (affected > 0) {
        console.warn(`[WEBHOOK_WORKER] Recovered and dead-lettered ${affected} crash-exhausted event(s)`);
      }
      return affected;
    } catch (err: unknown) {
      console.error('[WEBHOOK_WORKER] Failed to recover stranded events:', err);
      return 0;
    }
  }

  /**
   * Atomically claims an eligible webhook event using PostgreSQL FOR UPDATE SKIP LOCKED.
   * Generates a unique claimToken and atomically increments attempts.
   */
  public async claimNextEvent(): Promise<ClaimedWebhookEventContext | null> {
    const client = this.getDirClient();
    if (!client || typeof client.$queryRaw !== 'function') {
      return null;
    }

    const claimToken = this.generateClaimToken();

    try {
      const rows = await client.$queryRaw<WebhookEventRow[]>`
        WITH claimable AS (
          SELECT "id"
          FROM "WebhookEvent"
          WHERE
            (
              ("status" = 'RECEIVED' AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= NOW()))
              OR
              ("status" = 'PROCESSING' AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" <= NOW())
            )
            AND "attempts" < ${this.maxAttempts}
          ORDER BY "receivedAt" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE "WebhookEvent" e
        SET
          "status" = 'PROCESSING',
          "claimedBy" = ${claimToken},
          "leaseExpiresAt" = NOW() + (${this.leaseDurationSeconds} * INTERVAL '1 second'),
          "attempts" = e."attempts" + 1,
          "updatedAt" = NOW()
        FROM claimable
        WHERE e."id" = claimable."id"
        RETURNING
          e."id",
          e."provider",
          e."providerEventId",
          e."eventType",
          e."payload",
          e."signatureValid",
          e."status",
          e."attempts",
          e."teamId",
          e."lastError",
          e."claimedBy",
          e."leaseExpiresAt",
          e."nextAttemptAt",
          e."receivedAt",
          e."processedAt",
          e."updatedAt"
      `;

      if (!Array.isArray(rows) || rows.length === 0) {
        return null;
      }

      const row = rows[0];
      return {
        event: row,
        claimToken,
        generation: row.attempts,
      };
    } catch (err: unknown) {
      console.error('[WEBHOOK_WORKER] Atomic claim query failed:', err);
      return null;
    }
  }

  /**
   * Fenced lease renewal: Extends leaseExpiresAt for long-running operations.
   * Verifies current event ID, claimToken, generation, status=PROCESSING, and unexpired lease.
   */
  public async renewLease(
    eventId: string,
    claimToken: string,
    expectedAttempts: number,
    additionalSeconds: number = this.leaseDurationSeconds
  ): Promise<boolean> {
    const client = this.getDirClient();
    if (!client || typeof client.$executeRaw !== 'function') {
      return false;
    }

    const affected = await client.$executeRaw`
      UPDATE "WebhookEvent"
      SET
        "leaseExpiresAt" = NOW() + (${additionalSeconds} * INTERVAL '1 second'),
        "updatedAt" = NOW()
      WHERE "id" = ${eventId}
        AND "status" = 'PROCESSING'
        AND "claimedBy" = ${claimToken}
        AND "attempts" = ${expectedAttempts}
        AND "leaseExpiresAt" >= NOW()
    `;
    return affected > 0;
  }

  /**
   * Fenced event completion: Transitions event to PROCESSED.
   * Verifies current event ID, claimToken, generation, status=PROCESSING, and unexpired lease.
   */
  public async completeEvent(
    eventId: string,
    claimToken: string,
    expectedAttempts: number
  ): Promise<boolean> {
    const client = this.getDirClient();
    if (!client || typeof client.$executeRaw !== 'function') {
      return false;
    }

    try {
      const affected = await client.$executeRaw`
        UPDATE "WebhookEvent"
        SET
          "status" = 'PROCESSED',
          "processedAt" = NOW(),
          "lastError" = NULL,
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = NOW()
        WHERE "id" = ${eventId}
          AND "status" = 'PROCESSING'
          AND "claimedBy" = ${claimToken}
          AND "attempts" = ${expectedAttempts}
          AND "leaseExpiresAt" >= NOW()
      `;
      return affected > 0;
    } catch (err: unknown) {
      console.error(`[WEBHOOK_WORKER] completeEvent failed for ${eventId}:`, err);
      return false;
    }
  }

  /**
   * Fenced retry scheduling: Transitions event to RECEIVED with exponential backoff.
   * Verifies current event ID, claimToken, generation, status=PROCESSING, and unexpired lease.
   */
  public async scheduleRetry(
    eventId: string,
    claimToken: string,
    expectedAttempts: number,
    nextAttemptAt: Date,
    lastError: string
  ): Promise<boolean> {
    const client = this.getDirClient();
    if (!client || typeof client.$executeRaw !== 'function') {
      return false;
    }

    try {
      const affected = await client.$executeRaw`
        UPDATE "WebhookEvent"
        SET
          "status" = 'RECEIVED',
          "nextAttemptAt" = ${nextAttemptAt},
          "lastError" = ${lastError},
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = NOW()
        WHERE "id" = ${eventId}
          AND "status" = 'PROCESSING'
          AND "claimedBy" = ${claimToken}
          AND "attempts" = ${expectedAttempts}
          AND "leaseExpiresAt" >= NOW()
      `;
      return affected > 0;
    } catch (err: unknown) {
      console.error(`[WEBHOOK_WORKER] scheduleRetry failed for ${eventId}:`, err);
      return false;
    }
  }

  /**
   * Fenced dead-letter / terminal failure: Transitions event to FAILED.
   * Verifies current event ID, claimToken, generation, status=PROCESSING, and unexpired lease.
   */
  public async failEvent(
    eventId: string,
    claimToken: string,
    expectedAttempts: number,
    lastError: string
  ): Promise<boolean> {
    const client = this.getDirClient();
    if (!client || typeof client.$executeRaw !== 'function') {
      return false;
    }

    try {
      const affected = await client.$executeRaw`
        UPDATE "WebhookEvent"
        SET
          "status" = 'FAILED',
          "nextAttemptAt" = NULL,
          "lastError" = ${lastError},
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = NOW()
        WHERE "id" = ${eventId}
          AND "status" = 'PROCESSING'
          AND "claimedBy" = ${claimToken}
          AND "attempts" = ${expectedAttempts}
          AND "leaseExpiresAt" >= NOW()
      `;
      return affected > 0;
    } catch (err: unknown) {
      console.error(`[WEBHOOK_WORKER] failEvent failed for ${eventId}:`, err);
      return false;
    }
  }

  /**
   * Helper that either schedules a retry (if attempts < maxAttempts) or dead-letters the event.
   */
  private async handleRetryOrExhaust(
    eventId: string,
    claimToken: string,
    currentAttempts: number,
    errorSummary: string
  ): Promise<WorkerProcessingResult> {
    if (currentAttempts < this.maxAttempts) {
      const delayMs = this.calculateBackoffDelayMs(currentAttempts);
      const nextAttemptAt = new Date(Date.now() + delayMs);
      const updated = await this.scheduleRetry(eventId, claimToken, currentAttempts, nextAttemptAt, errorSummary);
      if (!updated) {
        return { eventId, status: 'LOST_OWNERSHIP', reason: 'Claim expired or stolen before retry could be scheduled' };
      }
      return { eventId, status: 'RETRY_SCHEDULED', attempts: currentAttempts, nextAttemptAt, reason: errorSummary };
    }

    // Attempts exhausted: terminal dead-letter
    const deadLetterReason = `RETRY_EXHAUSTED: ${errorSummary}`;
    const updated = await this.failEvent(eventId, claimToken, currentAttempts, deadLetterReason);
    if (!updated) {
      return { eventId, status: 'LOST_OWNERSHIP', reason: 'Claim expired or stolen before dead-letter could be recorded' };
    }
    return { eventId, status: 'FAILED', attempts: currentAttempts, reason: deadLetterReason };
  }

  /**
   * Encapsulated heartbeat controller for an in-flight claimed event.
   * Periodically renews leaseExpiresAt in Directory DB to prevent premature
   * lease expiration during slow external payment processing.
   *
   * Invariants:
   * 1. Mutual exclusion: Recursive setTimeout guarantees no two renewals overlap.
   * 2. Strict fencing: Re-uses renewLease with eventId, claimToken, generation, and leaseExpiresAt >= NOW().
   * 3. Settle on stop: stop() awaits any in-flight renewal so no query races against final state transitions.
   * 4. Bounded duration: Halts after maxProcessingTimeoutMs to prevent zombie locks on hung operations.
   */
  private startHeartbeat(
    eventId: string,
    claimToken: string,
    generation: number
  ): {
    stop: () => Promise<void>;
    hasLostOwnership: () => boolean;
    getRenewalCount: () => number;
  } {
    let stopped = false;
    let ownershipLost = false;
    let renewalCount = 0;
    let activeRenewalPromise: Promise<void> | null = null;
    let timer: NodeJS.Timeout | null = null;
    const startTime = Date.now();

    const intervalMs = this.heartbeatIntervalMs;
    const maxDurationMs = this.maxProcessingTimeoutMs;

    const scheduleNext = () => {
      if (stopped || ownershipLost) {
        return;
      }

      const elapsed = Date.now() - startTime;
      if (elapsed >= maxDurationMs) {
        console.warn(
          `[WEBHOOK_WORKER] Event ${eventId} reached maximum renewal ceiling (${maxDurationMs}ms); halting heartbeat`
        );
        return;
      }

      timer = setTimeout(async () => {
        timer = null;
        if (stopped || ownershipLost) {
          return;
        }

        // Mutual exclusion: Execute renewal and retain promise to prevent overlapping
        activeRenewalPromise = (async () => {
          try {
            const renewed = await this.renewLease(
              eventId,
              claimToken,
              generation,
              this.leaseDurationSeconds
            );

            if (!renewed) {
              ownershipLost = true;
              console.warn(
                `[WEBHOOK_WORKER] Heartbeat renewal reported lost ownership for event ${eventId} (token: ${claimToken}, gen: ${generation})`
              );
            } else {
              renewalCount++;
            }
          } catch (err: unknown) {
            // Transient database error during renewal query
            const msg = err instanceof Error ? err.message : String(err);
            console.error(
              `[WEBHOOK_WORKER] Heartbeat lease renewal threw error for event ${eventId}: ${msg}`
            );
          } finally {
            activeRenewalPromise = null;
          }
        })();

        await activeRenewalPromise;

        // Recursively schedule next renewal tick only after previous renewal has completed
        if (!stopped && !ownershipLost) {
          scheduleNext();
        }
      }, intervalMs);

      if (timer && typeof timer.unref === 'function') {
        timer.unref();
      }
    };

    scheduleNext();

    const stop = async (): Promise<void> => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      // Await in-flight renewal so no query races against final state transition
      if (activeRenewalPromise) {
        await activeRenewalPromise;
      }
    };

    return {
      stop,
      hasLostOwnership: () => ownershipLost,
      getRenewalCount: () => renewalCount,
    };
  }

  /**
   * Processes a single claimed webhook event end-to-end:
   * 1. Validates Flutterwave charge.completed payload and extracts tx_ref/id.
   * 2. Calls PaymentProcessor.processPayment().
   * 3. Maps processor status exhaustively to WebhookEvent state transitions.
   * 4. Enforces fencing and detects lost ownership.
   */
  public async processClaimedEvent(claimed: ClaimedWebhookEventContext): Promise<WorkerProcessingResult> {
    const { event, claimToken, generation } = claimed;

    const chargeResult = chargeCompletedPayloadSchema.safeParse(event.payload);
    if (!chargeResult.success) {
      const issueSummary = chargeResult.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      const err = `INVALID_PAYLOAD_STRUCTURE: ${issueSummary}`.slice(0, 500);
      const updated = await this.failEvent(event.id, claimToken, generation, err);
      if (!updated) {
        return { eventId: event.id, status: 'LOST_OWNERSHIP', reason: 'Lease expired during payload validation' };
      }
      return { eventId: event.id, status: 'FAILED', reason: err };
    }

    const { data } = chargeResult.data;
    const providerReference = data.tx_ref;
    const flwTransactionId = data.id;

    if (!providerReference || providerReference.trim() === '') {
      const err = 'MISSING_TX_REF: Webhook data lacks tx_ref';
      const updated = await this.failEvent(event.id, claimToken, generation, err);
      if (!updated) {
        return { eventId: event.id, status: 'LOST_OWNERSHIP', reason: 'Lease expired' };
      }
      return { eventId: event.id, status: 'FAILED', reason: err };
    }

    // Step 2: Start lease renewal heartbeat before potentially long-running processing
    const heartbeat = this.startHeartbeat(event.id, claimToken, generation);

    let processResult: ProcessPaymentResult;
    try {
      try {
        processResult = await this.paymentProcessor.processPayment({
          providerReference,
          flwTransactionId,
        });
      } catch (err: unknown) {
        // Stop heartbeat before retry/dead-letter finalization
        await heartbeat.stop();
        const msg = err instanceof Error ? err.message : String(err);
        return await this.handleRetryOrExhaust(event.id, claimToken, generation, `UNHANDLED_PROCESSOR_EXCEPTION: ${msg}`);
      }

      // Step 3: Stop heartbeat and await any in-flight renewal query so it does not race against final state transitions
      await heartbeat.stop();

      // If heartbeat detected that ownership was confirmed lost (e.g. renewal returned false), short-circuit to LOST_OWNERSHIP
      if (heartbeat.hasLostOwnership()) {
        console.warn(`[WEBHOOK_WORKER] Confirmed ownership loss during processing for event ${event.id}`);
        return {
          eventId: event.id,
          status: 'LOST_OWNERSHIP',
          processorStatus: processResult.status,
          reason: 'Directory event lease was lost or reclaimed during payment processing',
        };
      }

      // Step 4: Exhaustive outcome mapping
      switch (processResult.status) {
      // Category A: Success
      case 'ACTIVATED':
      case 'ALREADY_SUCCEEDED': {
        const completed = await this.completeEvent(event.id, claimToken, generation);
        if (!completed) {
          console.warn(`[WEBHOOK_WORKER] Completed payment ${providerReference} on shard, but Directory lease was lost for event ${event.id}`);
          return {
            eventId: event.id,
            status: 'LOST_OWNERSHIP',
            processorStatus: processResult.status,
            reason: 'Shard payment succeeded, but Directory event lease expired or was reclaimed',
          };
        }
        return {
          eventId: event.id,
          status: 'PROCESSED',
          processorStatus: processResult.status,
        };
      }

      // Category B: Financial Reconciliation Holds
      case 'HELD_FOR_RECONCILIATION': {
        const failureCode = processResult.failureCode || 'RECONCILIATION_REQUIRED';
        const holdReason = `HELD_FOR_RECONCILIATION: ${failureCode}`;
        // Terminal hold: Stop automatic retries, record diagnostic code for operator review
        const updated = await this.failEvent(event.id, claimToken, generation, holdReason);
        if (!updated) {
          return { eventId: event.id, status: 'LOST_OWNERSHIP', failureCode, reason: 'Lease lost on reconciliation hold' };
        }
        console.warn(`[WEBHOOK_WORKER] Event ${event.id} held for operational reconciliation: ${failureCode}`);
        return {
          eventId: event.id,
          status: 'FAILED',
          processorStatus: 'HELD_FOR_RECONCILIATION',
          failureCode,
          reason: holdReason,
        };
      }

      // Category C: Verification Failures
      case 'VERIFICATION_FAILED': {
        const failureCode = processResult.failureCode || 'TRANSACTION_NOT_SUCCESSFUL';

        // C.1: Transient Provider Timeout / Network Error -> Retryable
        if (failureCode === 'PROVIDER_TIMEOUT') {
          return await this.handleRetryOrExhaust(
            event.id,
            claimToken,
            generation,
            `PROVIDER_TIMEOUT: ${processResult.reason || 'Flutterwave API verification timed out'}`
          );
        }

        // C.2: Invariant Verification Failures (Underpayment, Failed Status, Mismatch) -> Terminal
        const termReason = `VERIFICATION_FAILED: ${failureCode}`;
        const updated = await this.failEvent(event.id, claimToken, generation, termReason);
        if (!updated) {
          return { eventId: event.id, status: 'LOST_OWNERSHIP', failureCode, reason: 'Lease lost on verification failure' };
        }
        return {
          eventId: event.id,
          status: 'FAILED',
          processorStatus: 'VERIFICATION_FAILED',
          failureCode,
          reason: termReason,
        };
      }

      // Category D: Unresolved (Attempt Not Found / Out of Order)
      case 'UNRESOLVED': {
        const failureCode = processResult.failureCode || 'ATTEMPT_NOT_FOUND';

        // D.1: Race condition where webhook arrived before client checkout finished DB commit
        if (failureCode === 'ATTEMPT_NOT_FOUND') {
          return await this.handleRetryOrExhaust(
            event.id,
            claimToken,
            generation,
            'ATTEMPT_NOT_FOUND: Webhook arrived before payment attempt was committed on shard'
          );
        }

        // D.2: Missing identifier -> Terminal
        const termReason = `UNRESOLVED: ${failureCode}`;
        const updated = await this.failEvent(event.id, claimToken, generation, termReason);
        if (!updated) {
          return { eventId: event.id, status: 'LOST_OWNERSHIP', failureCode, reason: 'Lease lost' };
        }
        return {
          eventId: event.id,
          status: 'FAILED',
          processorStatus: 'UNRESOLVED',
          failureCode,
          reason: termReason,
        };
      }

      // Category E: Integrity Errors
      case 'INTEGRITY_ERROR': {
        const failureCode = processResult.failureCode || 'INTEGRITY_VIOLATION';
        const intReason = `INTEGRITY_ERROR: ${failureCode}`;
        const updated = await this.failEvent(event.id, claimToken, generation, intReason);
        if (!updated) {
          return { eventId: event.id, status: 'LOST_OWNERSHIP', failureCode, reason: 'Lease lost on integrity error' };
        }
        console.error(`[WEBHOOK_WORKER_CRITICAL] Event ${event.id} flagged integrity error: ${failureCode}`);
        return {
          eventId: event.id,
          status: 'FAILED',
          processorStatus: 'INTEGRITY_ERROR',
          failureCode,
          reason: intReason,
        };
      }

      // Category F: Safe Fallback for Any Unknown Outcome
      default: {
        const unknownStatus = String((processResult as any)?.status || 'UNKNOWN');
        const fallbackReason = `UNKNOWN_PROCESSOR_STATUS: ${unknownStatus}`;
        const updated = await this.failEvent(event.id, claimToken, generation, fallbackReason);
        if (!updated) {
          return { eventId: event.id, status: 'LOST_OWNERSHIP', reason: 'Lease lost on fallback' };
        }
        return {
          eventId: event.id,
          status: 'FAILED',
          processorStatus: unknownStatus,
          reason: fallbackReason,
        };
      }
    }
  } finally {
    await heartbeat.stop();
  }
}
}
