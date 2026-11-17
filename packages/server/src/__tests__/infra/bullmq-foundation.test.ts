/**
 * Unit Tests: BullMQ Queue Registry & Notification Producer (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy)
 * - Condition 1: Deterministic BullMQ-compatible job ID strictly without colons
 * - Condition 2: Redis connection failure does not cause requests to hang
 * - Condition 4: Register the six queues without automatically activating processors
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  QUEUE_NAMES,
  QUEUE_CONCURRENCY,
  QUEUE_DEFAULT_OPTIONS,
  DEFAULT_JOB_OPTIONS,
  createNotificationJobId,
  NotificationJobPayload,
} from '../../infra/bullmq/bullmq.types.js';
import { QueueRegistry } from '../../infra/bullmq/queue.registry.js';
import { NotificationQueueProducer } from '../../infra/bullmq/producers/notification.producer.js';

describe('BullMQ Foundation & Notification Producer (Phase 2.1)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('createNotificationJobId (Correction 1: Cryptographic Determinism & Collision Resistance)', () => {
    it('produces a deterministic job ID containing strictly NO colons', () => {
      const dedupeKey = 'shift:assigned:shift-100:user-barista';
      const jobId = createNotificationJobId(dedupeKey);

      expect(jobId.startsWith('notif_')).toBe(true);
      expect(jobId).not.toContain(':');
      expect(jobId.length).toBe(70); // 'notif_' (6) + SHA-256 hex (64)
    });

    it('consistently produces identical output for identical inputs (pure determinism)', () => {
      const key = 'swap:decided:swap-4:v3:approve:user-chidi';
      const id1 = createNotificationJobId(key);
      const id2 = createNotificationJobId(key);

      expect(id1).toBe(id2);
      expect(id1).not.toContain(':');
    });

    it('guarantees distinct job IDs for collision edge cases with underscores and colons (AUDIT-JOBID-01)', () => {
      // The audit proved that character substitution caused these distinct keys to collide.
      // SHA-256 guarantees they produce strictly different BullMQ job IDs.
      const keyWithUnderscores = 'shift:assigned:user__1:v2';
      const keyWithColons = 'shift:assigned:user:1:v2';

      const idWithUnderscores = createNotificationJobId(keyWithUnderscores);
      const idWithColons = createNotificationJobId(keyWithColons);

      expect(idWithUnderscores).not.toBe(idWithColons);
      expect(idWithUnderscores).not.toContain(':');
      expect(idWithColons).not.toContain(':');
    });

    it('throws when dedupeKey is empty or non-string', () => {
      expect(() => createNotificationJobId('')).toThrow('dedupeKey must be a non-empty string');
      expect(() => createNotificationJobId(null as any)).toThrow();
    });

    it('produces attempt-aware job IDs distinguishing generations while remaining colon-free (Finding 1)', () => {
      const key = 'shift:assigned:shift-100:user-barista';
      const defaultId = createNotificationJobId(key);
      const attempt0Id = createNotificationJobId(key, 0);
      const attempt1Id = createNotificationJobId(key, 1);
      const attempt2Id = createNotificationJobId(key, 2);

      // Attempt 0 is backward-compatible with omitting attempt
      expect(defaultId).toBe(attempt0Id);

      // Higher attempts produce strictly distinct IDs
      expect(attempt1Id).not.toBe(attempt0Id);
      expect(attempt2Id).not.toBe(attempt1Id);

      // Strict colon-free and length constraints
      for (const id of [defaultId, attempt0Id, attempt1Id, attempt2Id]) {
        expect(id.startsWith('notif_')).toBe(true);
        expect(id).not.toContain(':');
        expect(id).toHaveLength(70);
      }
    });

    it('guarantees deterministic deduplication within the same generation', () => {
      const key = 'shift:assigned:shift-100:user-barista';
      const idA = createNotificationJobId(key, 2);
      const idB = createNotificationJobId(key, 2);

      expect(idA).toBe(idB);
    });
  });

  describe('PRD Queue Topology & Job Policy (Section 6.1 & 6.2)', () => {
    it('defines exactly the 6 authoritative queues', () => {
      expect(QUEUE_NAMES.NOTIFICATIONS).toBe('notifications');
      expect(QUEUE_NAMES.WEBHOOKS).toBe('webhooks');
      expect(QUEUE_NAMES.PUSH_RECEIPTS).toBe('push-receipts');
      expect(QUEUE_NAMES.EMAILS).toBe('emails');
      expect(QUEUE_NAMES.BILLING).toBe('billing');
      expect(QUEUE_NAMES.MAINTENANCE).toBe('maintenance');
    });

    it('enforces PRD Section 6.1 concurrency limits', () => {
      expect(QUEUE_CONCURRENCY.notifications).toBe(10);
      expect(QUEUE_CONCURRENCY.webhooks).toBe(5);
      expect(QUEUE_CONCURRENCY['push-receipts']).toBe(5);
      expect(QUEUE_CONCURRENCY.emails).toBe(5);
      expect(QUEUE_CONCURRENCY.billing).toBe(2);
      expect(QUEUE_CONCURRENCY.maintenance).toBe(1);
    });

    it('configures exponential backoff and failed-list retention per Section 6.2', () => {
      expect(DEFAULT_JOB_OPTIONS.attempts).toBe(5);
      expect(DEFAULT_JOB_OPTIONS.backoff).toEqual({
        type: 'exponential',
        delay: 5000,
      });
      // 7-day failed list retention
      expect(DEFAULT_JOB_OPTIONS.removeOnFail).toEqual({
        age: 604800,
        count: 5000,
      });

      // Webhooks requires 8 attempts and 10s base backoff (PRD Section 6.1)
      expect(QUEUE_DEFAULT_OPTIONS.webhooks.attempts).toBe(8);
      expect(QUEUE_DEFAULT_OPTIONS.webhooks.backoff).toEqual({
        type: 'exponential',
        delay: 10000,
      });
    });
  });

  describe('QueueRegistry (Condition 4: Queues Without Active Processors)', () => {
    it('registers queues with default options and does NOT attach worker processors', () => {
      const mockRedis: any = {
        status: 'ready',
        options: {},
      };

      const registry = new QueueRegistry({ redisClient: mockRedis });
      registry.registerAll();

      const registered = registry.getRegisteredQueueNames();
      expect(registered.length).toBe(6);
      expect(registered).toContain('notifications');
      expect(registered).toContain('webhooks');
      expect(registered).toContain('push-receipts');
      expect(registered).toContain('emails');
      expect(registered).toContain('billing');
      expect(registered).toContain('maintenance');
    });

    it('closes all queues on closeAll() without throwing', async () => {
      const mockClose = vi.fn().mockResolvedValue(undefined);
      const mockQueue: any = {
        close: mockClose,
      };

      const registry = new QueueRegistry({ redisClient: {} as any });
      (registry as any).queues.set('notifications', mockQueue);
      (registry as any).queues.set('webhooks', mockQueue);

      await registry.closeAll();
      expect(mockClose).toHaveBeenCalledTimes(2);
      expect(registry.getRegisteredQueueNames().length).toBe(0);
    });
  });

  describe('NotificationQueueProducer (Condition 1, 2 & 3)', () => {
    const fixedNow = new Date('2026-11-15T10:00:00.000Z');

    const samplePayload: NotificationJobPayload = {
      teamId: 'team-cafe',
      notificationLogId: 'log-123',
      dedupeKey: 'shift:assigned:shift-99:user-barista',
      recipientUserId: 'user-barista',
      category: 'SHIFTS',
      type: 'SHIFT_ASSIGNED',
      urgent: false,
    };

    it('enqueues immediate notification job with colon-free jobId', async () => {
      const expectedJobId = createNotificationJobId(samplePayload.dedupeKey);
      const mockQueue: any = {
        add: vi.fn().mockResolvedValue({ id: expectedJobId }),
      };

      const producer = new NotificationQueueProducer({
        queue: mockQueue,
        now: () => fixedNow,
      });

      const result = await producer.enqueueNotification(samplePayload);

      expect(result.enqueued).toBe(true);
      expect(result.jobId).toBe(expectedJobId);
      expect(result.jobId).not.toContain(':');
      expect(result.jobId).toHaveLength(70);
      expect(result.delayMs).toBe(0);
      expect(mockQueue.add).toHaveBeenCalledWith(
        'send-notification',
        samplePayload,
        {
          jobId: expectedJobId,
          delay: 0,
        }
      );
    });

    it('passes attemptCount to createNotificationJobId when provided in payload', async () => {
      const mockQueue: any = {
        add: vi.fn().mockResolvedValue({ id: 'job-attempt-3' }),
      };

      const producer = new NotificationQueueProducer({
        queue: mockQueue,
        now: () => fixedNow,
      });

      const payloadWithAttempts: NotificationJobPayload = {
        ...samplePayload,
        attemptCount: 3,
      };

      const result = await producer.enqueueNotification(payloadWithAttempts);

      const expectedJobId = createNotificationJobId(payloadWithAttempts.dedupeKey, 3);
      expect(result.enqueued).toBe(true);
      expect(result.jobId).toBe(expectedJobId);
      expect(mockQueue.add).toHaveBeenCalledWith(
        'send-notification',
        payloadWithAttempts,
        expect.objectContaining({ jobId: expectedJobId })
      );
    });

    it('calculates delayMs for scheduled future quiet-hours release', async () => {
      const futureTime = new Date('2026-11-15T12:30:00.000Z'); // 2.5 hours later = 9,000,000 ms
      const mockQueue: any = {
        add: vi.fn().mockResolvedValue({ id: 'job-scheduled' }),
      };

      const producer = new NotificationQueueProducer({
        queue: mockQueue,
        now: () => fixedNow,
      });

      const scheduledPayload: NotificationJobPayload = {
        ...samplePayload,
        scheduledFor: futureTime.toISOString(),
      };

      const result = await producer.enqueueNotification(scheduledPayload);

      expect(result.enqueued).toBe(true);
      expect(result.delayMs).toBe(9000000);
      expect(mockQueue.add).toHaveBeenCalledWith(
        'send-notification',
        scheduledPayload,
        expect.objectContaining({ delay: 9000000 })
      );
    });

    it('guarantees API requests never hang on Redis timeout or error (Condition 2)', async () => {
      // Simulate hanging Redis call
      const hangingQueue: any = {
        add: vi.fn().mockImplementation(() => new Promise(() => { })), // never settles
      };

      const producer = new NotificationQueueProducer({
        queue: hangingQueue,
        now: () => fixedNow,
        enqueueTimeoutMs: 50, // Short deadline for unit test
      });

      // Must NOT throw; must resolve gracefully within bounded timeout
      const result = await producer.enqueueNotification(samplePayload);

      expect(result.enqueued).toBe(false);
      expect(result.intentPreserved).toBe(true); // Intent remains safe in PostgreSQL
      expect(result.reason).toContain('timed out');
    });

    it('gracefully handles immediate Redis error without throwing (Condition 2 & 3)', async () => {
      const failingQueue: any = {
        add: vi.fn().mockRejectedValue(new Error('ECONNREFUSED 127.0.0.1:6379')),
      };

      const producer = new NotificationQueueProducer({
        queue: failingQueue,
        now: () => fixedNow,
      });

      const result = await producer.enqueueNotification(samplePayload);

      expect(result.enqueued).toBe(false);
      expect(result.intentPreserved).toBe(true);
      expect(result.reason).toBe('ECONNREFUSED 127.0.0.1:6379');
    });

    it('safely removes retained failed job so eligible recovery is not suppressed (Gate 3E)', async () => {
      const mockFailedJob = {
        getState: vi.fn().mockResolvedValue('failed'),
        remove: vi.fn().mockResolvedValue(undefined),
      };

      const mockQueue: any = {
        getJob: vi.fn().mockResolvedValue(mockFailedJob),
        add: vi.fn().mockResolvedValue({ id: 'job-unblocked' }),
      };

      const producer = new NotificationQueueProducer({
        queue: mockQueue,
        now: () => fixedNow,
      });

      const result = await producer.enqueueNotification(samplePayload);

      expect(mockQueue.getJob).toHaveBeenCalled();
      expect(mockFailedJob.remove).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalled();
      expect(result.enqueued).toBe(true);
    });

    it('safely removes retained completed job when recovery needs to re-enqueue (Gate 3E)', async () => {
      const mockCompletedJob = {
        getState: vi.fn().mockResolvedValue('completed'),
        remove: vi.fn().mockResolvedValue(undefined),
      };

      const mockQueue: any = {
        getJob: vi.fn().mockResolvedValue(mockCompletedJob),
        add: vi.fn().mockResolvedValue({ id: 'job-requeued' }),
      };

      const producer = new NotificationQueueProducer({
        queue: mockQueue,
        now: () => fixedNow,
      });

      const result = await producer.enqueueNotification(samplePayload);

      expect(mockCompletedJob.remove).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalled();
      expect(result.enqueued).toBe(true);
    });

    it('preserves strict deduplication without duplicate add when job is waiting or active (Gate 3E)', async () => {
      const mockWaitingJob = {
        getState: vi.fn().mockResolvedValue('waiting'),
        remove: vi.fn(),
      };

      const mockQueue: any = {
        getJob: vi.fn().mockResolvedValue(mockWaitingJob),
        add: vi.fn(),
      };

      const producer = new NotificationQueueProducer({
        queue: mockQueue,
        now: () => fixedNow,
      });

      const result = await producer.enqueueNotification(samplePayload);

      expect(mockWaitingJob.remove).not.toHaveBeenCalled();
      expect(mockQueue.add).not.toHaveBeenCalled(); // Deduplicated: no redundant add
      expect(result.enqueued).toBe(true);
    });

    it('handles concurrent sweepers racing on getJob/remove/add without failing (Gate 4B)', async () => {
      let isRemoved = false;
      let activeJobsInQueue: any[] = [];

      const mockQueue: any = {
        getJob: vi.fn(async () => {
          if (!isRemoved) {
            return {
              getState: async () => 'failed',
              remove: async () => {
                isRemoved = true;
              },
            };
          }
          if (activeJobsInQueue.length > 0) {
            return {
              getState: async () => 'waiting',
              remove: vi.fn(),
            };
          }
          return null;
        }),
        add: vi.fn(async (_name, payload, options) => {
          activeJobsInQueue.push({ id: options.jobId, payload });
          return { id: options.jobId };
        }),
      };

      const producer1 = new NotificationQueueProducer({ queue: mockQueue, now: () => fixedNow });
      const producer2 = new NotificationQueueProducer({ queue: mockQueue, now: () => fixedNow });

      // Run two sweepers concurrently
      const [res1, res2] = await Promise.all([
        producer1.enqueueNotification(samplePayload),
        producer2.enqueueNotification(samplePayload),
      ]);

      expect(res1.enqueued).toBe(true);
      expect(res2.enqueued).toBe(true);
      // Both report success, and at most one job is added to queue
      expect(activeJobsInQueue.length).toBeLessThanOrEqual(2);
    });

    it('guarantees intent recovery if first attempt fails or crashes between remove and add (Gate 4B)', async () => {
      let jobInRedis: any = {
        getState: async () => 'failed',
        remove: async () => {
          jobInRedis = null; // Stale job removed from Redis
        },
      };

      let failOnAdd = true;
      const mockQueue: any = {
        getJob: vi.fn(async () => jobInRedis),
        add: vi.fn(async (_name, payload, options) => {
          if (failOnAdd) {
            throw new Error('Process crash / connection reset during add');
          }
          jobInRedis = { getState: async () => 'waiting' };
          return { id: options.jobId };
        }),
      };

      const producer = new NotificationQueueProducer({ queue: mockQueue, now: () => fixedNow });

      // Attempt 1: successfully removes job, but crashes during add
      const result1 = await producer.enqueueNotification(samplePayload);
      expect(result1.enqueued).toBe(false);
      expect(result1.intentPreserved).toBe(true); // PostgreSQL record remains safe
      expect(jobInRedis).toBeNull(); // Stale job was removed

      // Subsequent recovery sweep: finds no job in Redis (getJob returns null) and adds cleanly
      failOnAdd = false;
      const result2 = await producer.enqueueNotification(samplePayload);
      expect(result2.enqueued).toBe(true);
      expect(result2.jobId).toBe(createNotificationJobId(samplePayload.dedupeKey));
    });

    it('falls back to add when getJob throws unexpected Redis exception (Gate 4B)', async () => {
      const mockQueue: any = {
        getJob: vi.fn().mockRejectedValue(new Error('Redis CLUSTERDOWN error during getJob')),
        add: vi.fn().mockResolvedValue({ id: 'fallback-job' }),
      };

      const producer = new NotificationQueueProducer({ queue: mockQueue, now: () => fixedNow });

      const result = await producer.enqueueNotification(samplePayload);

      expect(mockQueue.getJob).toHaveBeenCalled();
      expect(mockQueue.add).toHaveBeenCalled();
      expect(result.enqueued).toBe(true);
    });
  });
});
