/**
 * Billing Lifecycle Sweeper - INT-2B
 *
 * Minimal maintenance worker for renewal/grace lifecycle.
 * - Scans both shards for ACTIVE subscriptions past currentPeriodEnd.
 * - Applies cancel-at-period-end or marks unpaid-at-deadline (PAST_DUE + grace).
 * - Applies grace progression (reminder, final warning, restriction) for PAST_DUE subscriptions.
 *
 * Uses existing worker infrastructure pattern (timer-based, like PaymentSweeper).
 * No Flutterwave calls, no tokenized charges.
 */

import { PrismaClient as ShardPrismaClient, SubscriptionStatus } from '../../db/generated/shard/index.js';
import { getShard0Client, getShard1Client } from '../../db/client.js';
import { BillingLifecycleService } from './billing.lifecycle.service.js';
import { NotificationService, defaultNotificationService } from '../notifications/notification.service.js';

export interface BillingLifecycleSweeperDeps {
  shard0?: ShardPrismaClient | null;
  shard1?: ShardPrismaClient | null;
  notificationService?: NotificationService;
  ownerCountsAsSeat?: boolean;
  intervalMs?: number;
  batchSize?: number;
  now?: () => Date;
}

export class BillingLifecycleSweeper {
  private readonly shard0: ShardPrismaClient | null;
  private readonly shard1: ShardPrismaClient | null;
  private readonly lifecycle: BillingLifecycleService;
  private readonly intervalMs: number;
  private readonly batchSize: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  constructor(deps?: BillingLifecycleSweeperDeps) {
    this.shard0 = deps?.shard0 !== undefined ? deps.shard0 : getShard0Client();
    this.shard1 = deps?.shard1 !== undefined ? deps.shard1 : getShard1Client();
    this.lifecycle = new BillingLifecycleService({
      notificationService: deps?.notificationService ?? defaultNotificationService,
      ownerCountsAsSeat: deps?.ownerCountsAsSeat ?? true,
      now: deps?.now,
    });
    this.intervalMs = deps?.intervalMs ?? 60_000;
    this.batchSize = deps?.batchSize ?? 50;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runOnce().catch((err) => console.error('[BILLING_LIFECYCLE_SWEEPER] run failed', err));
    }, this.intervalMs);
    if (typeof (this.timer as any).unref === 'function') (this.timer as any).unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await Promise.all([this.sweepShard(this.shard0), this.sweepShard(this.shard1)]);
    } finally {
      this.running = false;
    }
  }

  private async sweepShard(shard: ShardPrismaClient | null): Promise<void> {
    if (!shard) return;
    const now = this.lifecycle.getNow();

    // 1. Due renewals/cancellations: ACTIVE subscriptions at/past period end
    const due = await (shard as any).subscription.findMany({
      where: {
        status: SubscriptionStatus.ACTIVE,
        currentPeriodEnd: { lte: now },
      },
      take: this.batchSize,
      orderBy: { currentPeriodEnd: 'asc' },
    });

    for (const sub of due) {
      try {
        await shard.$transaction(async (tx: any) => {
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${sub.teamId} FOR UPDATE`;
          }
          await this.lifecycle.processDueActiveSubscriptionTx(tx, sub.teamId);
        });
      } catch (err) {
        console.warn('[BILLING_LIFECYCLE_SWEEPER] due subscription processing failed', { teamId: sub.teamId, err });
      }
    }

    // 2. Grace progression: PAST_DUE or RESTRICTED candidates with graceEndsAt
    const graceCandidates = await (shard as any).subscription.findMany({
      where: {
        status: { in: [SubscriptionStatus.PAST_DUE, SubscriptionStatus.RESTRICTED] },
        graceEndsAt: { not: null },
      },
      take: this.batchSize,
      orderBy: { graceEndsAt: 'asc' },
    });

    for (const sub of graceCandidates) {
      try {
        await shard.$transaction(async (tx: any) => {
          if (typeof tx.$queryRaw === 'function') {
            await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${sub.teamId} FOR UPDATE`;
          }
          await this.lifecycle.applyGraceProgressionTx(tx, sub.teamId);
        });
      } catch (err) {
        console.warn('[BILLING_LIFECYCLE_SWEEPER] grace progression failed', { teamId: sub.teamId, err });
      }
    }
  }
}
