/**
 * Notification Outbox Recovery Service — Rota Foundation (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.7 (Maintenance Jobs: Re-enqueue stuck notifications)
 * - Condition 3: Preserve the PostgreSQL transactional outbox and provide a recovery mechanism
 *   that can resume after Redis outages.
 * - Correction 2 (AUDIT-OUTBOX-02): Multi-shard coordination across Shard 0 and Shard 1.
 *
 * Scans team shard databases for committed NotificationLog intents that were either:
 * 1. PENDING and older than the stuck threshold (default 2 minutes per PRD Section 6.7), or
 * 2. SCHEDULED whose scheduledFor quiet-hours release time has passed.
 *
 * Re-enqueues each intent into BullMQ using deterministic colon-free job IDs.
 * BullMQ automatically deduplicates jobs that are already queued.
 */

import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { getShard0Client, getShard1Client } from '../../db/client.js';
import { NotificationQueueProducer } from '../../infra/bullmq/producers/notification.producer.js';
import { NotificationJobPayload } from '../../infra/bullmq/bullmq.types.js';
import { recoverStrandedNotifications } from './notification.claim.js';

export interface OutboxRecoveryOptions {
  stuckThresholdMs?: number; // Default: 2 minutes (PRD Section 6.7)
  batchSize?: number;        // Default: 50 records per shard sweep
  maxAttempts?: number;      // Default: 5 maximum delivery attempts
}

export interface OutboxRecoveryResult {
  scanned: number;
  enqueued: number;
  skipped: number;
  errors: string[];
}

/**
 * Structural type for Prisma Shard clients exposing NotificationLog delegate.
 * Strongly typed without resorting to any[].
 */
export type ShardOutboxClient = Pick<ShardPrismaClient, 'notificationLog'> & {
  $executeRaw?: ShardPrismaClient['$executeRaw'];
};

export interface ShardRecoveryTarget {
  shardKey: 'shard0' | 'shard1';
  client: ShardOutboxClient;
}

export interface MultiShardRecoverySummary {
  shards: {
    shard0: OutboxRecoveryResult;
    shard1: OutboxRecoveryResult;
  };
  totalScanned: number;
  totalEnqueued: number;
  totalSkipped: number;
}

export interface NotificationOutboxRecoveryDependencies {
  producer?: NotificationQueueProducer;
  now?: () => Date;
}

export class NotificationOutboxRecoveryService {
  private readonly producer: NotificationQueueProducer;
  private readonly nowFn: () => Date;

  constructor(deps?: NotificationOutboxRecoveryDependencies) {
    this.producer = deps?.producer ?? new NotificationQueueProducer();
    this.nowFn = deps?.now ?? (() => new Date());
  }

  /**
   * Recovers stuck or scheduled notification intents from a single team shard database client.
   */
  public async recoverShardIntents(
    shardClient: ShardOutboxClient,
    options?: OutboxRecoveryOptions
  ): Promise<OutboxRecoveryResult> {
    if (!shardClient || typeof shardClient.notificationLog?.findMany !== 'function') {
      throw new Error('Valid shard Prisma client is required for outbox recovery');
    }

    const now = this.nowFn();
    const stuckThresholdMs = options?.stuckThresholdMs ?? 2 * 60 * 1000; // 2 minutes
    const stuckCutoff = new Date(now.getTime() - stuckThresholdMs);
    const batchSize = options?.batchSize ?? 50;
    const maxAttempts = options?.maxAttempts ?? 5;

    const result: OutboxRecoveryResult = {
      scanned: 0,
      enqueued: 0,
      skipped: 0,
      errors: [],
    };

    try {
      // 1. Dead-letter un-leased exhausted intents (attempts >= maxAttempts) to avoid recovery clutter
      // Handles unleased PENDING, SCHEDULED records
      if (typeof shardClient.notificationLog.updateMany === 'function') {
        try {
          await shardClient.notificationLog.updateMany({
            where: {
              attempts: { gte: maxAttempts },
              status: { in: ['PENDING', 'SCHEDULED'] },
            },
            data: {
              status: 'FAILED',
              error: 'MAX_ATTEMPTS_EXHAUSTED: Reached maximum delivery attempt limit',
            },
          });
        } catch {
          // Non-blocking cleanup
        }
      }

      // Also dead-letter crash-exhausted stranded PROCESSING records whose lease has expired
      if (typeof shardClient.$executeRaw === 'function') {
        try {
          await recoverStrandedNotifications(shardClient, {
            maxAttempts,
            now,
          });
        } catch {
          // Non-blocking cleanup
        }
      }

      // 2. Find eligible candidate stuck, due, or expired intents strictly with attempts < maxAttempts
      // Invariants:
      // - Stale PENDING (older than stuckThresholdMs, default 2 min)
      // - Due SCHEDULED (scheduledFor <= now)
      // - Expired PROCESSING (leaseExpiresAt <= now, strictly unleased; active leases with leaseExpiresAt > now are excluded)
      const candidates = await shardClient.notificationLog.findMany({
        where: {
          attempts: { lt: maxAttempts },
          OR: [
            {
              status: 'PENDING',
              createdAt: { lte: stuckCutoff },
            },
            {
              status: 'SCHEDULED',
              scheduledFor: { lte: now },
            },
            {
              status: 'PROCESSING',
              leaseExpiresAt: { lte: now },
            },
          ],
        },
        orderBy: { createdAt: 'asc' },
        take: batchSize,
      });

      result.scanned = candidates.length;

      for (const log of candidates) {
        try {
          const payload: NotificationJobPayload = {
            teamId: log.teamId,
            notificationLogId: log.id,
            dedupeKey: log.dedupeKey,
            recipientUserId: log.recipientUserId,
            category: log.category,
            type: log.type,
            urgent: log.urgent,
            scheduledFor: log.scheduledFor ? new Date(log.scheduledFor).toISOString() : null,
            payload: typeof log.payload === 'object' && log.payload !== null ? (log.payload as Record<string, unknown>) : {},
            attemptCount: log.attempts,
          };

          const enqueueResult = await this.producer.enqueueNotification(payload);

          if (enqueueResult.enqueued) {
            result.enqueued++;
          } else {
            result.skipped++;
            if (enqueueResult.reason) {
              result.errors.push(`log-${log.id}: ${enqueueResult.reason}`);
            }
          }
        } catch (itemErr: unknown) {
          result.skipped++;
          const msg = itemErr instanceof Error ? itemErr.message : String(itemErr);
          result.errors.push(`log-${log.id}: ${msg}`);
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      result.errors.push(`Query failed: ${msg}`);
    }

    return result;
  }

  /**
   * Coordinates outbox recovery across both Shard 0 and Shard 1 (Correction 2 / AUDIT-OUTBOX-02).
   *
   * Invariants:
   * 1. Reuses recoverShardIntents() for each shard.
   * 2. Coordinates both Shard 0 and Shard 1 without creating new connections.
   * 3. Fully typed without any[].
   * 4. Isolates shard errors: failure on one shard does not prevent the other from recovering.
   * 5. Returns structured summary with results and errors per shard.
   */
  public async recoverAllShards(
    shardTargets?: ShardRecoveryTarget[],
    options?: OutboxRecoveryOptions
  ): Promise<MultiShardRecoverySummary> {
    const targets: ShardRecoveryTarget[] = shardTargets ?? [
      { shardKey: 'shard0', client: getShard0Client() as ShardOutboxClient },
      { shardKey: 'shard1', client: getShard1Client() as ShardOutboxClient },
    ];

    const summary: MultiShardRecoverySummary = {
      shards: {
        shard0: { scanned: 0, enqueued: 0, skipped: 0, errors: [] },
        shard1: { scanned: 0, enqueued: 0, skipped: 0, errors: [] },
      },
      totalScanned: 0,
      totalEnqueued: 0,
      totalSkipped: 0,
    };

    for (const target of targets) {
      const key = target.shardKey;
      if (!target.client) {
        summary.shards[key].errors.push(`Shard ${key} client is not configured or unavailable`);
        continue;
      }

      try {
        const shardResult = await this.recoverShardIntents(target.client, options);
        summary.shards[key] = shardResult;
        summary.totalScanned += shardResult.scanned;
        summary.totalEnqueued += shardResult.enqueued;
        summary.totalSkipped += shardResult.skipped;
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        summary.shards[key].errors.push(`Recovery failed on ${key}: ${msg}`);
      }
    }

    return summary;
  }
}
