/**
 * Durable Email Queue Producer — BullMQ `emails` Queue (PRD Section 6.1)
 *
 * Offloads external email provider HTTP I/O (Gmail API / Resend) from user-facing
 * HTTP handlers whenever Redis and at least one active BullMQ `emails` worker are
 * available. Automatically reports `{ enqueued: false }` when no worker is connected
 * (e.g., single-process free-tier cloud deployment or unit tests) so callers can
 * safely fall back to inline dispatch without ever dropping OTP or invite emails.
 */

import type { Queue } from 'bullmq';
import { QUEUE_NAMES, EmailJobPayload, createEmailJobId } from '../bullmq.types.js';
import { getQueueRegistry } from '../queue.registry.js';
import {
  withTimeout,
  resolveRedisUrl,
  isRedisUrlTlsEnabled,
} from '../../redis/redis.client.js';

export interface EmailEnqueueResult {
  enqueued: boolean;
  jobId: string;
  reason?: string;
}

export interface EmailQueueProducerDependencies {
  queue?: Queue<EmailJobPayload> | null;
  enqueueTimeoutMs?: number;
  workerCheckTtlMs?: number;
  requireActiveWorker?: boolean;
  /** Optional explicit Redis URL override (for TLS policy evaluation/tests). */
  redisUrl?: string | null;
  /**
   * When true (default), refuses to enqueue email jobs (containing verification OTPs)
   * onto unencrypted `redis://` connections so callers fall back to direct HTTPS dispatch.
   */
  requireTls?: boolean;
}

export class EmailQueueProducer {
  private readonly explicitQueue: Queue<EmailJobPayload> | null | undefined;
  private cachedQueue: Queue<EmailJobPayload> | null = null;
  private readonly defaultTimeoutMs: number;
  private readonly workerCheckTtlMs: number;
  private readonly requireActiveWorker: boolean;
  private readonly explicitRedisUrl: string | null | undefined;
  private readonly requireTls: boolean;
  private lastWorkerCheckAtMs = 0;
  private lastHasActiveWorker = false;

  constructor(deps?: EmailQueueProducerDependencies) {
    this.explicitQueue = deps?.queue;
    this.defaultTimeoutMs = deps?.enqueueTimeoutMs ?? 1500;
    this.workerCheckTtlMs = deps?.workerCheckTtlMs ?? 10_000;
    this.requireActiveWorker = deps?.requireActiveWorker ?? true;
    this.explicitRedisUrl = deps?.redisUrl;
    this.requireTls = deps?.requireTls ?? true;
  }

  private resolveQueue(): Queue<EmailJobPayload> | null {
    if (this.explicitQueue !== undefined) {
      return this.explicitQueue;
    }
    if (process.env.NODE_ENV === 'test') {
      return null;
    }
    if (this.cachedQueue) {
      return this.cachedQueue;
    }
    try {
      const registry = getQueueRegistry();
      this.cachedQueue = registry.getQueue<EmailJobPayload>(QUEUE_NAMES.EMAILS);
      return this.cachedQueue;
    } catch {
      return null;
    }
  }

  private async hasActiveEmailWorker(queue: Queue<EmailJobPayload>): Promise<boolean> {
    if (!this.requireActiveWorker) {
      return true;
    }
    const now = Date.now();
    if (now - this.lastWorkerCheckAtMs < this.workerCheckTtlMs) {
      return this.lastHasActiveWorker;
    }
    if (typeof queue.getWorkers !== 'function') {
      return false;
    }
    try {
      const workers = await withTimeout(
        queue.getWorkers(),
        Math.min(this.defaultTimeoutMs, 1000),
        'Email worker discovery timed out'
      );
      this.lastWorkerCheckAtMs = now;
      this.lastHasActiveWorker = Array.isArray(workers) && workers.length > 0;
      return this.lastHasActiveWorker;
    } catch {
      this.lastWorkerCheckAtMs = now;
      this.lastHasActiveWorker = false;
      return false;
    }
  }

  public async enqueueEmail(
    payload: EmailJobPayload,
    options?: { dedupeKey?: string; timeoutMs?: number }
  ): Promise<EmailEnqueueResult> {
    const dedupeKey =
      options?.dedupeKey ??
      payload.dedupeKey ??
      `${payload.template}:${payload.to.toLowerCase()}:${Date.now()}`;
    const jobId = createEmailJobId(dedupeKey);

    // Protect OTP / verification email payloads from traversing unencrypted `redis://` connections.
    // Callers (e.g. AuthService.register) immediately fall back to direct HTTPS Gmail API dispatch,
    // preventing both plaintext OTP exposure and stranded Redis email jobs.
    const shouldCheckTls =
      this.requireTls && (this.explicitQueue === undefined || this.explicitRedisUrl !== undefined);
    if (shouldCheckTls) {
      const effectiveRedisUrl =
        this.explicitRedisUrl !== undefined ? this.explicitRedisUrl : resolveRedisUrl();
      if (!isRedisUrlTlsEnabled(effectiveRedisUrl)) {
        return { enqueued: false, jobId, reason: 'REDIS_TLS_REQUIRED_FOR_EMAIL_QUEUE' };
      }
    }

    const queue = this.resolveQueue();

    if (!queue) {
      return { enqueued: false, jobId, reason: 'REDIS_QUEUE_UNAVAILABLE' };
    }

    const workerReady = await this.hasActiveEmailWorker(queue);
    if (!workerReady) {
      return { enqueued: false, jobId, reason: 'NO_ACTIVE_EMAIL_WORKER' };
    }

    try {
      await withTimeout(
        queue.add(payload.template.toLowerCase(), { ...payload, dedupeKey }, { jobId }),
        options?.timeoutMs ?? this.defaultTimeoutMs,
        'Email queue enqueue timed out'
      );
      return { enqueued: true, jobId };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'ENQUEUE_FAILED';
      return { enqueued: false, jobId, reason: msg };
    }
  }
}

export const defaultEmailQueueProducer = new EmailQueueProducer();
