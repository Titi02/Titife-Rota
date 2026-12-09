/**
 * Background Worker Runtime Unit Tests
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy), Section 6.7 (Maintenance)
 * - PRD AR-04, AR-14, NFR-032
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Job, Worker } from 'bullmq';
import {
  createNotificationJobProcessor,
  startWorker,
} from '../../worker.js';
import { QUEUE_NAMES, QUEUE_CONCURRENCY, NotificationJobPayload } from '../../infra/bullmq/bullmq.types.js';
import * as redisClientModule from '../../infra/redis/redis.client.js';

vi.mock('bullmq', () => {
  const MockWorker = vi.fn().mockImplementation((queueName, processor, opts) => {
    return {
      queueName,
      processor,
      opts,
      on: vi.fn(),
      close: vi.fn().mockResolvedValue(undefined),
    };
  });
  return {
    Worker: MockWorker,
  };
});

vi.mock('../../modules/billing/webhook.worker.js', () => {
  const MockWebhookWorker = vi.fn().mockImplementation((opts) => {
    return {
      start: vi.fn(),
      stop: vi.fn().mockResolvedValue(undefined),
      pollIntervalMs: opts?.pollIntervalMs ?? 3000,
      leaseDurationSeconds: opts?.leaseDurationSeconds ?? 30,
    };
  });
  return {
    WebhookWorker: MockWebhookWorker,
  };
});

vi.mock('../../modules/billing/payment.sweeper.js', () => {
  const MockPaymentSweeper = vi.fn().mockImplementation((opts) => {
    return {
      start: vi.fn(),
      stop: vi.fn().mockResolvedValue(undefined),
      sweepTier1: vi.fn().mockResolvedValue({ scanned: 0, processed: 0, activated: 0, retainedPending: 0, skippedCooldownOrLock: 0, errors: 0 }),
      sweepTier2: vi.fn().mockResolvedValue({ scanned: 0, processed: 0, activated: 0, retainedPending: 0, skippedCooldownOrLock: 0, errors: 0 }),
      tier1IntervalMs: opts?.tier1IntervalMs ?? 300000,
      tier2IntervalMs: opts?.tier2IntervalMs ?? 3600000,
    };
  });
  return {
    PaymentSweeper: MockPaymentSweeper,
  };
});

describe('Background Worker Runtime (worker.ts)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env = { ...originalEnv, REDIS_URL: 'redis://127.0.0.1:6379' };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('createNotificationJobProcessor', () => {
    it('delegates job processing to NotificationWorker and returns outcome', async () => {
      const mockOutcome = {
        notificationLogId: 'notif-101',
        teamId: 'team-alpha',
        status: 'SENT' as const,
        ticketIds: ['ticket-1'],
      };

      const mockNotificationWorker: any = {
        processNotification: vi.fn().mockResolvedValue(mockOutcome),
      };

      const processor = createNotificationJobProcessor(mockNotificationWorker);

      const mockJob = {
        id: 'job-101',
        data: {
          notificationLogId: 'notif-101',
          teamId: 'team-alpha',
          recipientUserId: 'user-1',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          urgent: false,
          dedupeKey: 'key-101',
          payload: { shiftId: 'shift-101' },
        } as NotificationJobPayload,
      } as Job<NotificationJobPayload>;

      const result = await processor(mockJob);

      expect(mockNotificationWorker.processNotification).toHaveBeenCalledWith(mockJob.data);
      expect(result).toEqual(mockOutcome);
    });

    it('handles FAILED status outcome cleanly without uncaught throws', async () => {
      const mockOutcome = {
        notificationLogId: 'notif-102',
        teamId: 'team-beta',
        status: 'FAILED' as const,
        reason: 'MAX_ATTEMPTS_EXHAUSTED',
      };

      const mockNotificationWorker: any = {
        processNotification: vi.fn().mockResolvedValue(mockOutcome),
      };

      const processor = createNotificationJobProcessor(mockNotificationWorker);

      const mockJob = {
        id: 'job-102',
        data: {
          notificationLogId: 'notif-102',
          teamId: 'team-beta',
          recipientUserId: 'user-2',
          category: 'SWAPS',
          type: 'SWAP_REQUESTED',
          urgent: true,
          dedupeKey: 'key-102',
          payload: { swapId: 'swap-102' },
        } as NotificationJobPayload,
      } as Job<NotificationJobPayload>;

      const result = await processor(mockJob);
      expect(result.status).toBe('FAILED');
    });
  });

  describe('startWorker', () => {
    it('configures BullMQ Worker with correct queue name, concurrency, and prefix', async () => {
      vi.spyOn(redisClientModule, 'createRedisWorkerClient').mockReturnValue({} as any);
      const closeRedisSpy = vi.spyOn(redisClientModule, 'closeRedisClients').mockResolvedValue(undefined);

      const mockNotificationWorker: any = {
        processNotification: vi.fn().mockResolvedValue({ status: 'SENT' }),
      };

      const mockOutboxRecovery: any = {
        recoverAllShards: vi.fn().mockResolvedValue({
          shards: {
            shard0: { scanned: 0, enqueued: 0, skipped: 0, errors: [] },
            shard1: { scanned: 0, enqueued: 0, skipped: 0, errors: [] },
          },
          totalScanned: 0,
          totalEnqueued: 0,
          totalSkipped: 0,
        }),
      };

      const runtime = await startWorker({
        notificationWorker: mockNotificationWorker,
        outboxRecoveryService: mockOutboxRecovery,
        enableOutboxSweep: false,
      });

      expect(Worker).toHaveBeenCalledWith(
        QUEUE_NAMES.NOTIFICATIONS,
        expect.any(Function),
        expect.objectContaining({
          prefix: 'rota',
          concurrency: QUEUE_CONCURRENCY[QUEUE_NAMES.NOTIFICATIONS],
        })
      );

      // Verify manual outbox sweep execution
      const sweepSummary = await runtime.runOutboxSweep();
      expect(mockOutboxRecovery.recoverAllShards).toHaveBeenCalledTimes(1);
      expect(sweepSummary?.totalScanned).toBe(0);

      // Verify graceful shutdown
      await runtime.stop('TEST');
      expect(runtime.worker.close).toHaveBeenCalledTimes(1);
      expect(runtime.webhookWorker?.stop).toHaveBeenCalledTimes(1);
      expect(runtime.paymentSweeper?.stop).toHaveBeenCalledTimes(1);
      expect(closeRedisSpy).toHaveBeenCalledTimes(1);
    });

    it('initializes and starts WebhookWorker and PaymentSweeper by default', async () => {
      vi.spyOn(redisClientModule, 'createRedisWorkerClient').mockReturnValue({} as any);
      vi.spyOn(redisClientModule, 'closeRedisClients').mockResolvedValue(undefined);

      const runtime = await startWorker({
        enableOutboxSweep: false,
        enableReceiptSweep: false,
      });

      expect(runtime.webhookWorker).not.toBeNull();
      expect(runtime.webhookWorker?.start).toHaveBeenCalledTimes(1);
      expect(runtime.paymentSweeper).not.toBeNull();
      expect(runtime.paymentSweeper?.start).toHaveBeenCalledTimes(1);

      await runtime.stop('TEST');
      expect(runtime.webhookWorker?.stop).toHaveBeenCalledTimes(1);
      expect(runtime.paymentSweeper?.stop).toHaveBeenCalledTimes(1);
    });

    it('bypasses WebhookWorker and PaymentSweeper when disabled in options', async () => {
      vi.spyOn(redisClientModule, 'createRedisWorkerClient').mockReturnValue({} as any);
      vi.spyOn(redisClientModule, 'closeRedisClients').mockResolvedValue(undefined);

      const runtime = await startWorker({
        enableOutboxSweep: false,
        enableReceiptSweep: false,
        enableWebhookWorker: false,
        enablePaymentSweeper: false,
      });

      expect(runtime.webhookWorker).toBeNull();
      expect(runtime.paymentSweeper).toBeNull();
      await runtime.stop('TEST');
    });

    it('uses injected webhookWorker instance if provided', async () => {
      vi.spyOn(redisClientModule, 'createRedisWorkerClient').mockReturnValue({} as any);
      vi.spyOn(redisClientModule, 'closeRedisClients').mockResolvedValue(undefined);

      const customWebhookWorker: any = {
        start: vi.fn(),
        stop: vi.fn().mockResolvedValue(undefined),
        pollIntervalMs: 5000,
        leaseDurationSeconds: 45,
      };

      const runtime = await startWorker({
        enableOutboxSweep: false,
        enableReceiptSweep: false,
        webhookWorker: customWebhookWorker,
      });

      expect(runtime.webhookWorker).toBe(customWebhookWorker);
      expect(customWebhookWorker.start).toHaveBeenCalledTimes(1);

      await runtime.stop('TEST');
      expect(customWebhookWorker.stop).toHaveBeenCalledTimes(1);
    });

    it('runs receipt sweep on schedule with single-flight guard and stops timers on shutdown', async () => {
      vi.useFakeTimers();
      vi.spyOn(redisClientModule, 'createRedisWorkerClient').mockReturnValue({} as any);
      vi.spyOn(redisClientModule, 'closeRedisClients').mockResolvedValue(undefined);

      let resolveSweep: ((value: any) => void) | null = null;
      const receiptWorker: any = {
        processReceiptsJob: vi.fn(
          () =>
            new Promise((resolve) => {
              resolveSweep = resolve;
            })
        ),
      };

      const runtime = await startWorker({
        enableOutboxSweep: false,
        enableReceiptSweep: true,
        receiptWorker,
        receiptSweepIntervalMs: 1000,
        initialSweepDelayMs: 10,
        enableWebhookWorker: false,
        enablePaymentSweeper: false,
        enableBillingLifecycleSweeper: false,
      });

      await vi.advanceTimersByTimeAsync(10);
      expect(receiptWorker.processReceiptsJob).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1000);
      expect(receiptWorker.processReceiptsJob).toHaveBeenCalledTimes(1); // single-flight

      resolveSweep?.({
        processedCount: 0,
        confirmedOkCount: 0,
        invalidatedTokensCount: 0,
        retriedCount: 0,
        expiredCount: 0,
        cleanedCount: 0,
        errors: [],
      });
      await Promise.resolve();

      await vi.advanceTimersByTimeAsync(1000);
      expect(receiptWorker.processReceiptsJob).toHaveBeenCalledTimes(2);

      resolveSweep?.({
        processedCount: 0,
        confirmedOkCount: 0,
        invalidatedTokensCount: 0,
        retriedCount: 0,
        expiredCount: 0,
        cleanedCount: 0,
        errors: [],
      });
      await Promise.resolve();

      await runtime.stop('TEST');
      await vi.advanceTimersByTimeAsync(5000);
      expect(receiptWorker.processReceiptsJob).toHaveBeenCalledTimes(2);

      vi.useRealTimers();
    });

    it('does not schedule receipt sweeps when enableReceiptSweep is false', async () => {
      vi.useFakeTimers();
      vi.spyOn(redisClientModule, 'createRedisWorkerClient').mockReturnValue({} as any);
      vi.spyOn(redisClientModule, 'closeRedisClients').mockResolvedValue(undefined);

      const receiptWorker: any = {
        processReceiptsJob: vi.fn().mockResolvedValue({
          processedCount: 0,
          confirmedOkCount: 0,
          invalidatedTokensCount: 0,
          retriedCount: 0,
          expiredCount: 0,
          cleanedCount: 0,
          errors: [],
        }),
      };

      const runtime = await startWorker({
        enableOutboxSweep: false,
        enableReceiptSweep: false,
        receiptWorker,
        receiptSweepIntervalMs: 1000,
        initialSweepDelayMs: 10,
        enableWebhookWorker: false,
        enablePaymentSweeper: false,
        enableBillingLifecycleSweeper: false,
      });

      await vi.advanceTimersByTimeAsync(5000);
      expect(receiptWorker.processReceiptsJob).not.toHaveBeenCalled();
      await runtime.stop('TEST');
      vi.useRealTimers();
    });

    it('skips BullMQ emails worker on non-TLS redis:// and attaches it on TLS rediss://', async () => {
      vi.spyOn(redisClientModule, 'createRedisWorkerClient').mockReturnValue({} as any);
      vi.spyOn(redisClientModule, 'closeRedisClients').mockResolvedValue(undefined);

      process.env.REDIS_URL = 'redis://default:pass@redis.example.com:12345';
      const nonTlsRuntime = await startWorker({
        enableOutboxSweep: false,
        enableReceiptSweep: false,
        enableWebhookWorker: false,
        enablePaymentSweeper: false,
        enableBillingLifecycleSweeper: false,
      });
      expect(nonTlsRuntime.emailBullWorker).toBeNull();
      await nonTlsRuntime.stop('TEST');

      process.env.REDIS_URL = 'rediss://default:pass@redis.example.com:6379';
      const tlsRuntime = await startWorker({
        enableOutboxSweep: false,
        enableReceiptSweep: false,
        enableWebhookWorker: false,
        enablePaymentSweeper: false,
        enableBillingLifecycleSweeper: false,
      });
      expect(tlsRuntime.emailBullWorker).not.toBeNull();
      expect(Worker).toHaveBeenCalledWith(
        QUEUE_NAMES.EMAILS,
        expect.any(Function),
        expect.objectContaining({
          prefix: 'rota',
          concurrency: QUEUE_CONCURRENCY[QUEUE_NAMES.EMAILS],
        })
      );
      await tlsRuntime.stop('TEST');
    });

    it('throws if REDIS_URL is not configured', async () => {
      process.env.REDIS_URL = '';
      vi.spyOn(redisClientModule, 'resolveRedisUrl').mockReturnValue(null);

      await expect(startWorker({ enableOutboxSweep: false })).rejects.toThrow(
        'REDIS_URL is required to start the background worker process.'
      );
    });
  });
});
