/**
 * Background Payment Sweeper & Dual-Tier Reconciliation Engine
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5, Section 6.7, Section 9.10
 * - .agents/rules/financial-integrity.md
 * - Phase 2 Requirements 4, 5, 7, 8, 10
 *
 * Implements:
 * 1. Tier 1 Active Sweep: Reconciles PENDING attempts aged between 5 minutes and 24 hours.
 * 2. Tier 2 Bounded Aging Recovery: Reconciles PENDING attempts older than 24 hours at lower frequency.
 *    Older attempts are NEVER permanently dropped or silently abandoned.
 * 3. Shared Concurrency & Rate Limiting: Respects per-reference lock, 10s cooldown, and global limits.
 * 4. Safe Fail-Closed State Preservation: Unresolved transactions retain PENDING status safely.
 */

import { PrismaClient as ShardPrismaClient, PaymentStatus } from '../../db/generated/shard/index.js';
import { getShard0Client, getShard1Client } from '../../db/client.js';
import { PaymentProcessor, ProcessPaymentResult } from './payment.processor.js';
import { PaymentVerificationLimiter } from './payment-verification.limiter.js';

export interface PaymentSweeperDependencies {
  shard0Client?: ShardPrismaClient | null;
  shard1Client?: ShardPrismaClient | null;
  paymentProcessor?: PaymentProcessor;
  verificationLimiter?: PaymentVerificationLimiter;
  tier1IntervalMs?: number;
  tier2IntervalMs?: number;
  batchSizeTier1?: number;
  batchSizeTier2?: number;
  tier1BatchSize?: number;
  tier2BatchSize?: number;
}

export interface SweepSummary {
  scanned: number;
  processed: number;
  activated: number;
  retainedPending: number;
  skippedCooldownOrLock: number;
  errors: number;
}

export class PaymentSweeper {
  private readonly shard0: ShardPrismaClient | null;
  private readonly shard1: ShardPrismaClient | null;
  private readonly paymentProcessor: PaymentProcessor;
  private readonly verificationLimiter: PaymentVerificationLimiter;
  public readonly tier1IntervalMs: number;
  public readonly tier2IntervalMs: number;
  public readonly batchSizeTier1: number;
  public readonly batchSizeTier2: number;

  private tier1Timer: NodeJS.Timeout | null = null;
  private tier2Timer: NodeJS.Timeout | null = null;
  private isSweepingTier1 = false;
  private isSweepingTier2 = false;
  private isRunning = false;

  constructor(deps?: PaymentSweeperDependencies) {
    this.shard0 = deps?.shard0Client !== undefined ? deps.shard0Client : getShard0Client();
    this.shard1 = deps?.shard1Client !== undefined ? deps.shard1Client : getShard1Client();
    this.paymentProcessor = deps?.paymentProcessor ?? new PaymentProcessor();
    this.verificationLimiter = deps?.verificationLimiter ?? new PaymentVerificationLimiter();
    this.tier1IntervalMs = deps?.tier1IntervalMs ?? 300_000; // 5 minutes default
    this.tier2IntervalMs = deps?.tier2IntervalMs ?? 3_600_000; // 1 hour default
    this.batchSizeTier1 = deps?.batchSizeTier1 ?? deps?.tier1BatchSize ?? 40;
    this.batchSizeTier2 = deps?.batchSizeTier2 ?? deps?.tier2BatchSize ?? 20;
  }

  /**
   * Starts background reconciliation timers.
   */
  start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    this.tier1Timer = setInterval(() => {
      void this.sweepTier1();
    }, this.tier1IntervalMs);
    if (typeof this.tier1Timer.unref === 'function') {
      this.tier1Timer.unref();
    }

    this.tier2Timer = setInterval(() => {
      void this.sweepTier2();
    }, this.tier2IntervalMs);
    if (typeof this.tier2Timer.unref === 'function') {
      this.tier2Timer.unref();
    }

    console.log(
      `[PAYMENT_SWEEPER] Initialized background payment reconciliation (Tier 1 every ${Math.round(this.tier1IntervalMs / 1000)}s, Tier 2 every ${Math.round(this.tier2IntervalMs / 1000)}s).`
    );
  }

  /**
   * Stops background reconciliation timers gracefully.
   */
  async stop(): Promise<void> {
    this.isRunning = false;
    if (this.tier1Timer) {
      clearInterval(this.tier1Timer);
      this.tier1Timer = null;
    }
    if (this.tier2Timer) {
      clearInterval(this.tier2Timer);
      this.tier2Timer = null;
    }
  }

  private getShards(): Array<{ index: number; client: ShardPrismaClient | null }> {
    return [
      { index: 0, client: this.shard0 },
      { index: 1, client: this.shard1 },
    ];
  }

  /**
   * Fetches candidates ensuring fair capacity distribution across:
   * 1. Never-swept candidates (lastSweptAt: null, ordered FIFO by createdAt)
   * 2. Previously-swept candidates (lastSweptAt: not null, ordered FIFO by lastSweptAt to eliminate starvation)
   * Unused capacity in the never-swept quota is safely redistributed to previously-swept candidates.
   */
  private async fetchFairCandidates(
    client: ShardPrismaClient,
    ageWhere: any,
    shardCapacity: number,
    sweepCutoff: Date
  ): Promise<any[]> {
    const neverSweptQuota = Math.floor(shardCapacity / 2);

    // 1. Fetch never-swept candidates (FIFO by createdAt)
    const neverSwept = await client.paymentAttempt.findMany({
      where: {
        status: PaymentStatus.PENDING,
        createdAt: ageWhere,
        lastSweptAt: null,
      },
      orderBy: { createdAt: 'asc' },
      take: neverSweptQuota,
    });

    // 2. Unused never-swept capacity is safely redistributed to previously-swept candidates
    const unusedNeverSweptQuota = neverSweptQuota - neverSwept.length;
    const previouslySweptQuota = (shardCapacity - neverSweptQuota) + Math.max(0, unusedNeverSweptQuota);

    // 3. Fetch previously-swept candidates (FIFO by lastSweptAt to guarantee rotation)
    const previouslySwept = await client.paymentAttempt.findMany({
      where: {
        status: PaymentStatus.PENDING,
        createdAt: ageWhere,
        lastSweptAt: { not: null, lte: sweepCutoff },
      },
      orderBy: { lastSweptAt: 'asc' },
      take: previouslySweptQuota,
    });

    const seenIds = new Set<string>();
    const candidates: any[] = [];
    for (const c of [...neverSwept, ...previouslySwept]) {
      if (!seenIds.has(c.id)) {
        seenIds.add(c.id);
        candidates.push(c);
      }
    }
    return candidates;
  }

  /**
   * Tier 1: Sweeps active PENDING attempts aged between 5 minutes and 24 hours.
   * Batch capacity: 40 total (20 per shard with 10 never-swept / 10 previously-swept reserved).
   */
  async sweepTier1(): Promise<SweepSummary> {
    if (this.isSweepingTier1) {
      return { scanned: 0, processed: 0, activated: 0, retainedPending: 0, skippedCooldownOrLock: 0, errors: 0 };
    }
    this.isSweepingTier1 = true;

    const summary: SweepSummary = {
      scanned: 0,
      processed: 0,
      activated: 0,
      retainedPending: 0,
      skippedCooldownOrLock: 0,
      errors: 0,
    };

    try {
      const now = new Date();
      const minAge = new Date(now.getTime() - 5 * 60 * 1000); // at least 5m old
      const maxAge = new Date(now.getTime() - 24 * 60 * 60 * 1000); // up to 24h old
      const ageWhere = { gte: maxAge, lte: minAge };
      const sweepCutoff = new Date(now.getTime() - 5 * 60 * 1000); // at least 5m since last sweep

      const activeShards = this.getShards().filter((s) => s.client !== null);
      let remainingTierCapacity = this.batchSizeTier1;
      const targetShardCapacity = Math.floor(this.batchSizeTier1 / Math.max(1, activeShards.length));

      for (let i = 0; i < activeShards.length; i++) {
        const shard = activeShards[i];

        // Remaining capacity allows safe cross-shard redistribution if an earlier shard had fewer candidates
        const shardsLeft = activeShards.length - i;
        const currentShardCap = Math.min(
          remainingTierCapacity,
          shardsLeft === 1 ? remainingTierCapacity : targetShardCapacity
        );

        const candidates = await this.fetchFairCandidates(shard.client!, ageWhere, currentShardCap, sweepCutoff);
        remainingTierCapacity -= candidates.length;
        summary.scanned += candidates.length;

        for (const candidate of candidates) {
          await this.reconcileCandidate(candidate, shard.client!, summary, 'Tier 1');
        }
      }
    } catch (err) {
      console.warn('[PAYMENT_SWEEPER_WARN] Error during Tier 1 payment sweep:', (err as Error).message);
      summary.errors++;
    } finally {
      this.isSweepingTier1 = false;
    }

    return summary;
  }

  /**
   * Tier 2: Bounded sweep for older unresolved PENDING attempts (>24 hours).
   * Batch capacity: 20 total (10 per shard with 5 never-swept / 5 previously-swept reserved).
   * Ensures attempts are never permanently abandoned or dropped without verification.
   */
  async sweepTier2(): Promise<SweepSummary> {
    if (this.isSweepingTier2) {
      return { scanned: 0, processed: 0, activated: 0, retainedPending: 0, skippedCooldownOrLock: 0, errors: 0 };
    }
    this.isSweepingTier2 = true;

    const summary: SweepSummary = {
      scanned: 0,
      processed: 0,
      activated: 0,
      retainedPending: 0,
      skippedCooldownOrLock: 0,
      errors: 0,
    };

    try {
      const now = new Date();
      const maxAge = new Date(now.getTime() - 24 * 60 * 60 * 1000); // older than 24 hours
      const ageWhere = { lt: maxAge };
      const sweepCutoff = new Date(now.getTime() - 60 * 60 * 1000); // at least 1h since last sweep

      const activeShards = this.getShards().filter((s) => s.client !== null);
      let remainingTierCapacity = this.batchSizeTier2;
      const targetShardCapacity = Math.floor(this.batchSizeTier2 / Math.max(1, activeShards.length));

      for (let i = 0; i < activeShards.length; i++) {
        const shard = activeShards[i];

        const shardsLeft = activeShards.length - i;
        const currentShardCap = Math.min(
          remainingTierCapacity,
          shardsLeft === 1 ? remainingTierCapacity : targetShardCapacity
        );

        const candidates = await this.fetchFairCandidates(shard.client!, ageWhere, currentShardCap, sweepCutoff);
        remainingTierCapacity -= candidates.length;
        summary.scanned += candidates.length;

        for (const candidate of candidates) {
          const ageHours = Math.round((now.getTime() - candidate.createdAt.getTime()) / (1000 * 60 * 60));
          await this.reconcileCandidate(candidate, shard.client!, summary, `Tier 2 (${ageHours}h old)`);
        }
      }
    } catch (err) {
      console.warn('[PAYMENT_SWEEPER_WARN] Error during Tier 2 payment sweep:', (err as Error).message);
      summary.errors++;
    } finally {
      this.isSweepingTier2 = false;
    }

    return summary;
  }

  private async reconcileCandidate(
    candidate: any,
    shardClient: ShardPrismaClient,
    summary: SweepSummary,
    tierLabel: string
  ): Promise<void> {
    const ref = candidate.providerReference;

    // Check global provider limit (yield batch if provider limit approached)
    const globalLimit = await this.verificationLimiter.checkGlobalLimit();
    if (!globalLimit.allowed) {
      console.warn(`[PAYMENT_SWEEPER] Global provider rate limit reached. Halting sweep batch.`);
      summary.skippedCooldownOrLock++;
      return;
    }

    // Check cooldown
    const onCooldown = await this.verificationLimiter.isCooldownActive(ref);
    if (onCooldown) {
      summary.skippedCooldownOrLock++;
      return;
    }

    // Acquire concurrency lock
    const verificationLockToken = 'sweeper';
    const acquired = await this.verificationLimiter.acquireLock(ref, verificationLockToken);
    if (!acquired) {
      summary.skippedCooldownOrLock++;
      return;
    }

    try {
      await this.verificationLimiter.recordProviderCall(ref);
      const result: ProcessPaymentResult = await this.paymentProcessor.processPayment({
        paymentAttemptId: candidate.id,
        providerReference: ref,
      });

      // Always update lastSweptAt to guarantee rotation and eliminate starvation
      try {
        await shardClient.paymentAttempt.update({
          where: { id: candidate.id },
          data: { lastSweptAt: new Date() },
        });
      } catch (err: any) {
        console.warn(`[PAYMENT_SWEEPER_WARN] Failed to update lastSweptAt for attempt ${candidate.id}:`, err?.message);
      }

      summary.processed++;

      if (result.status === 'ACTIVATED' || result.status === 'ALREADY_SUCCEEDED') {
        summary.activated++;
        console.log(`[PAYMENT_SWEEPER] ${tierLabel}: Successfully reconciled payment for team ${candidate.teamId} (ref: ${ref}).`);
      } else {
        summary.retainedPending++;
        if (tierLabel.startsWith('Tier 2')) {
          console.log(
            `[PAYMENT_SWEEPER_AUDIT] Attempt ${candidate.id} (team: ${candidate.teamId}, ref: ${ref}) remains unresolved (${result.failureCode || result.status}). Retained as PENDING for administrative review.`
          );
        }
      }
    } catch (err) {
      summary.errors++;
      console.warn(`[PAYMENT_SWEEPER_WARN] ${tierLabel}: Error reconciling attempt ${candidate.id}:`, (err as Error).message);
    } finally {
      await this.verificationLimiter.releaseLock(ref, verificationLockToken);
    }
  }
}
