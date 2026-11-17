/**
 * Notification Queue Producer — Rota Foundation (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.4 (Send Decision)
 * - Condition 1: Colon-free deterministic job IDs
 * - Condition 2: Safe timeout-bounded execution (never hangs HTTP API requests)
 * - Condition 3: Preserves PostgreSQL transactional outbox as the source of truth
 */

import { Queue } from 'bullmq';
import {
  QUEUE_NAMES,
  NotificationJobPayload,
  createNotificationJobId,
} from '../bullmq.types.js';
import { getQueueRegistry } from '../queue.registry.js';
import { withTimeout } from '../../redis/redis.client.js';

export interface NotificationEnqueueResult {
  enqueued: boolean;
  jobId: string;
  reason?: string;
  intentPreserved: boolean;
  delayMs?: number;
}

export interface NotificationQueueProducerDependencies {
  queue?: Queue<NotificationJobPayload>;
  now?: () => Date;
  enqueueTimeoutMs?: number;
}

export class NotificationQueueProducer {
  private readonly queue: Queue<NotificationJobPayload> | null;
  private readonly nowFn: () => Date;
  private readonly defaultTimeoutMs: number;

  constructor(deps?: NotificationQueueProducerDependencies) {
    this.nowFn = deps?.now ?? (() => new Date());
    this.defaultTimeoutMs = deps?.enqueueTimeoutMs ?? 1500;

    if (deps?.queue) {
      this.queue = deps.queue;
    } else {
      try {
        const registry = getQueueRegistry();
        this.queue = registry.getQueue<NotificationJobPayload>(QUEUE_NAMES.NOTIFICATIONS);
      } catch {
        // Safe null when Redis client is unconfigured or during isolated unit testing
        this.queue = null;
      }
    }
  }

  /**
   * Optimistically triggers immediate or delayed processing of a committed notification intent.
   *
   * Invariants:
   * 1. Uses a strictly colon-free deterministic job ID: createNotificationJobId(dedupeKey).
   * 2. Wraps BullMQ add() in an explicit timeout to ensure API requests never hang.
   * 3. Catches any Redis/BullMQ failure and returns gracefully without throwing.
   *    The committed NotificationLog row remains the authoritative source of truth in PostgreSQL.
   */
  public async enqueueNotification(
    payload: NotificationJobPayload,
    options?: { timeoutMs?: number }
  ): Promise<NotificationEnqueueResult> {
    const attemptCount = payload.attemptCount ?? 0;
    const jobId = createNotificationJobId(payload.dedupeKey, attemptCount);
    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;

    if (!this.queue) {
      return {
        enqueued: false,
        jobId,
        reason: 'REDIS_QUEUE_UNAVAILABLE',
        intentPreserved: true,
      };
    }

    // Calculate delay if scheduledFor is in the future (quiet-hours release)
    let delayMs = 0;
    if (payload.scheduledFor) {
      const scheduledTimeMs = new Date(payload.scheduledFor).getTime();
      const nowMs = this.nowFn().getTime();
      if (scheduledTimeMs > nowMs) {
        delayMs = scheduledTimeMs - nowMs;
      }
    }

    try {
      // Safe deduplication and unblocking check for retained BullMQ jobs (Gate 3E):
      // If a job with this deterministic ID already exists in BullMQ, inspect its state.
      if (typeof this.queue.getJob === 'function') {
        try {
          const existingJob = await this.queue.getJob(jobId);
          if (existingJob && typeof existingJob.getState === 'function') {
            const state = await existingJob.getState();
            if (state === 'failed' || state === 'completed') {
              // A previous execution failed or completed in BullMQ, but the authoritative
              // PostgreSQL outbox determined this notification is still eligible for processing
              // (e.g. failed before PostgreSQL claim, or quiet-hours deferral finished in BullMQ).
              // Safely remove the retained stale job so a fresh execution can be enqueued.
              if (typeof existingJob.remove === 'function') {
                try {
                  await existingJob.remove();
                } catch {
                  // Concurrent sweepers or workers may race on remove; safe to continue
                }
              }
            } else if (state === 'waiting' || state === 'active' || state === 'delayed') {
              // Job is already in queue or currently running: preserve strict concurrent deduplication
              return {
                enqueued: true,
                jobId,
                delayMs,
                intentPreserved: true,
              };
            }
          }
        } catch {
          // If Redis inspection encounters an error, proceed to standard add with timeout
        }
      }

      const addPromise = this.queue.add('send-notification', payload, {
        jobId,
        delay: delayMs,
      });

      await withTimeout(addPromise, timeoutMs, `BullMQ enqueue timed out after ${timeoutMs}ms`);

      return {
        enqueued: true,
        jobId,
        delayMs,
        intentPreserved: true,
      };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(
        `[QUEUE_PRODUCER_WARN] Failed to enqueue notification job '${jobId}': ${message}. ` +
        `Intent remains preserved in PostgreSQL NotificationLog for outbox recovery.`
      );

      return {
        enqueued: false,
        jobId,
        reason: message,
        intentPreserved: true,
        delayMs,
      };
    }
  }
}
