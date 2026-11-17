/**
 * Unit Tests: Notification Outbox Recovery Service (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.7 (Maintenance Sweeper: Re-enqueue stuck notifications)
 * - Condition 3: Preserve the PostgreSQL transactional outbox and provide a recovery mechanism
 *   that can resume after Redis outages.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationOutboxRecoveryService } from '../../modules/notifications/outbox.recovery.js';

describe('Notification Outbox Recovery Service (Phase 2.1 / Condition 3)', () => {
  const fixedNow = new Date('2026-11-15T10:00:00.000Z');

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('scans stuck PENDING (> 2 min) and due SCHEDULED records and re-enqueues them', async () => {
    const mockLogs = [
      {
        id: 'log-stuck-1',
        teamId: 'team-cafe',
        recipientUserId: 'user-barista',
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
        dedupeKey: 'shift:assigned:shift-1:user-barista',
        status: 'PENDING',
        createdAt: new Date('2026-11-15T09:55:00.000Z'), // 5 min old (> 2 min)
        scheduledFor: null,
        payload: { shiftId: 'shift-1' },
      },
      {
        id: 'log-scheduled-due',
        teamId: 'team-cafe',
        recipientUserId: 'user-cook',
        category: 'SWAPS',
        type: 'SWAP_REQUESTED',
        urgent: false,
        dedupeKey: 'swap:requested:swap-2:user-cook',
        status: 'SCHEDULED',
        createdAt: new Date('2026-11-15T07:00:00.000Z'),
        scheduledFor: new Date('2026-11-15T09:59:00.000Z'), // due 1 minute ago
        payload: { swapId: 'swap-2' },
      },
    ];

    const mockShardClient: any = {
      notificationLog: {
        findMany: vi.fn().mockResolvedValue(mockLogs),
      },
    };

    const mockProducer: any = {
      enqueueNotification: vi.fn().mockResolvedValue({
        enqueued: true,
        jobId: 'notif__test',
        intentPreserved: true,
      }),
    };

    const recoveryService = new NotificationOutboxRecoveryService({
      producer: mockProducer,
      now: () => fixedNow,
    });

    const result = await recoveryService.recoverShardIntents(mockShardClient);

    expect(result.scanned).toBe(2);
    expect(result.enqueued).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.errors.length).toBe(0);

    expect(mockShardClient.notificationLog.findMany).toHaveBeenCalledWith({
      where: {
        OR: [
          {
            status: 'PENDING',
            createdAt: { lte: new Date('2026-11-15T09:58:00.000Z') }, // 2 min before 10:00
          },
          {
            status: 'SCHEDULED',
            scheduledFor: { lte: fixedNow },
          },
          {
            status: 'PROCESSING',
            leaseExpiresAt: { lte: fixedNow },
          },
        ],
        attempts: {
          lt: 5,
        },
      },
      orderBy: { createdAt: 'asc' },
      take: 50,
    });

    expect(mockProducer.enqueueNotification).toHaveBeenCalledTimes(2);
  });

  it('records skipped items when producer enqueue reports failure without throwing', async () => {
    const mockLogs = [
      {
        id: 'log-fail',
        teamId: 'team-cafe',
        recipientUserId: 'user-barista',
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
        dedupeKey: 'shift:assigned:shift-fail:user-barista',
        status: 'PENDING',
        createdAt: new Date('2026-11-15T09:50:00.000Z'),
        scheduledFor: null,
        payload: {},
      },
    ];

    const mockShardClient: any = {
      notificationLog: {
        findMany: vi.fn().mockResolvedValue(mockLogs),
      },
    };

    const mockProducer: any = {
      enqueueNotification: vi.fn().mockResolvedValue({
        enqueued: false,
        jobId: 'notif__shift__assigned__shift-fail__user-barista',
        reason: 'Redis connection unavailable',
        intentPreserved: true,
      }),
    };

    const recoveryService = new NotificationOutboxRecoveryService({
      producer: mockProducer,
      now: () => fixedNow,
    });

    const result = await recoveryService.recoverShardIntents(mockShardClient);

    expect(result.scanned).toBe(1);
    expect(result.enqueued).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]).toContain('Redis connection unavailable');
  });

  it('rejects when shardClient is missing or invalid', async () => {
    const recoveryService = new NotificationOutboxRecoveryService();
    await expect(recoveryService.recoverShardIntents(null as any)).rejects.toThrow(
      'Valid shard Prisma client is required'
    );
  });

  describe('recoverAllShards (AUDIT-OUTBOX-02)', () => {
    it('coordinates recovery across both Shard 0 and Shard 1', async () => {
      const mockShard0Logs = [
        {
          id: 'log-s0-1',
          teamId: 'team-s0',
          recipientUserId: 'user-1',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          urgent: false,
          dedupeKey: 'shift:assigned:s0-1:user-1',
          status: 'PENDING',
          createdAt: new Date('2026-11-15T09:50:00.000Z'),
          scheduledFor: null,
          payload: {},
        },
      ];

      const mockShard1Logs = [
        {
          id: 'log-s1-1',
          teamId: 'team-s1',
          recipientUserId: 'user-2',
          category: 'SWAPS',
          type: 'SWAP_REQUESTED',
          urgent: false,
          dedupeKey: 'swap:requested:s1-1:user-2',
          status: 'PENDING',
          createdAt: new Date('2026-11-15T09:52:00.000Z'),
          scheduledFor: null,
          payload: {},
        },
      ];

      const mockShard0Client: any = {
        notificationLog: {
          findMany: vi.fn().mockResolvedValue(mockShard0Logs),
        },
      };

      const mockShard1Client: any = {
        notificationLog: {
          findMany: vi.fn().mockResolvedValue(mockShard1Logs),
        },
      };

      const mockProducer: any = {
        enqueueNotification: vi.fn().mockResolvedValue({
          enqueued: true,
          jobId: 'notif__test',
          intentPreserved: true,
        }),
      };

      const recoveryService = new NotificationOutboxRecoveryService({
        producer: mockProducer,
        now: () => fixedNow,
      });

      const targets = [
        { shardKey: 'shard0' as const, client: mockShard0Client },
        { shardKey: 'shard1' as const, client: mockShard1Client },
      ];

      const summary = await recoveryService.recoverAllShards(targets);

      expect(summary.totalScanned).toBe(2);
      expect(summary.totalEnqueued).toBe(2);
      expect(summary.totalSkipped).toBe(0);

      expect(summary.shards.shard0.scanned).toBe(1);
      expect(summary.shards.shard0.enqueued).toBe(1);
      expect(summary.shards.shard0.errors).toHaveLength(0);

      expect(summary.shards.shard1.scanned).toBe(1);
      expect(summary.shards.shard1.enqueued).toBe(1);
      expect(summary.shards.shard1.errors).toHaveLength(0);

      expect(mockProducer.enqueueNotification).toHaveBeenCalledTimes(2);
    });

    it('isolates failure when one shard throws, allowing the other shard to succeed', async () => {
      const mockShard0Logs = [
        {
          id: 'log-s0-1',
          teamId: 'team-s0',
          recipientUserId: 'user-1',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          urgent: false,
          dedupeKey: 'shift:assigned:s0-1:user-1',
          status: 'PENDING',
          createdAt: new Date('2026-11-15T09:50:00.000Z'),
          scheduledFor: null,
          payload: {},
        },
      ];

      const mockShard0Client: any = {
        notificationLog: {
          findMany: vi.fn().mockResolvedValue(mockShard0Logs),
        },
      };

      const mockShard1Client: any = {
        notificationLog: {
          findMany: vi.fn().mockRejectedValue(new Error('PostgreSQL shard1 connection lost')),
        },
      };

      const mockProducer: any = {
        enqueueNotification: vi.fn().mockResolvedValue({
          enqueued: true,
          jobId: 'notif__test',
          intentPreserved: true,
        }),
      };

      const recoveryService = new NotificationOutboxRecoveryService({
        producer: mockProducer,
        now: () => fixedNow,
      });

      const targets = [
        { shardKey: 'shard0' as const, client: mockShard0Client },
        { shardKey: 'shard1' as const, client: mockShard1Client },
      ];

      const summary = await recoveryService.recoverAllShards(targets);

      // Shard 0 succeeded
      expect(summary.shards.shard0.scanned).toBe(1);
      expect(summary.shards.shard0.enqueued).toBe(1);
      expect(summary.shards.shard0.errors).toHaveLength(0);

      // Shard 1 failed safely without throwing
      expect(summary.shards.shard1.scanned).toBe(0);
      expect(summary.shards.shard1.enqueued).toBe(0);
      expect(summary.shards.shard1.errors).toHaveLength(1);
      expect(summary.shards.shard1.errors[0]).toContain('PostgreSQL shard1 connection lost');

      // Totals reflect partial success
      expect(summary.totalScanned).toBe(1);
      expect(summary.totalEnqueued).toBe(1);
    });

    it('dead-letters unleased rows with attempts >= maxAttempts before recovery scan (Finding 2)', async () => {
      const mockShardClient: any = {
        notificationLog: {
          updateMany: vi.fn().mockResolvedValue({ count: 2 }),
          findMany: vi.fn().mockResolvedValue([]),
        },
      };

      const mockProducer: any = {
        enqueueNotification: vi.fn(),
      };

      const recoveryService = new NotificationOutboxRecoveryService({
        producer: mockProducer,
        now: () => fixedNow,
      });

      const result = await recoveryService.recoverShardIntents(mockShardClient, { maxAttempts: 5 });

      expect(mockShardClient.notificationLog.updateMany).toHaveBeenCalledWith({
        where: {
          attempts: { gte: 5 },
          status: { in: ['PENDING', 'SCHEDULED'] },
        },
        data: {
          status: 'FAILED',
          error: expect.stringContaining('MAX_ATTEMPTS_EXHAUSTED'),
        },
      });
      expect(result.scanned).toBe(0);
      expect(mockProducer.enqueueNotification).not.toHaveBeenCalled();
    });

    it('passes attemptCount from log.attempts to producer for generation-aware job IDs (Finding 1)', async () => {
      const mockLogs = [
        {
          id: 'log-gen-2',
          teamId: 'team-gen',
          recipientUserId: 'user-gen',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          urgent: false,
          dedupeKey: 'shift:assigned:gen:user',
          status: 'PENDING',
          attempts: 2,
          createdAt: new Date('2026-11-15T09:50:00.000Z'),
          scheduledFor: null,
          payload: { shiftId: 'shift-gen' },
        },
      ];

      const mockShardClient: any = {
        notificationLog: {
          findMany: vi.fn().mockResolvedValue(mockLogs),
        },
      };

      const mockProducer: any = {
        enqueueNotification: vi.fn().mockResolvedValue({
          enqueued: true,
          jobId: 'notif_attempt_2',
          intentPreserved: true,
        }),
      };

      const recoveryService = new NotificationOutboxRecoveryService({
        producer: mockProducer,
        now: () => fixedNow,
      });

      await recoveryService.recoverShardIntents(mockShardClient);

      expect(mockProducer.enqueueNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          notificationLogId: 'log-gen-2',
          attemptCount: 2,
        })
      );
    });

    it('recovers expired PROCESSING notifications below maximum attempts (Gate 3E)', async () => {
      const expiredProcessingLogs = [
        {
          id: 'log-proc-1',
          teamId: 'team-exp',
          recipientUserId: 'user-exp',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          urgent: false,
          dedupeKey: 'shift:assigned:exp:user',
          status: 'PROCESSING',
          attempts: 2,
          leaseExpiresAt: new Date('2026-11-15T09:59:00.000Z'), // 1 min in past
          createdAt: new Date('2026-11-15T09:50:00.000Z'),
          scheduledFor: null,
          payload: { shiftId: 'shift-exp' },
        },
      ];

      const mockShardClient: any = {
        notificationLog: {
          findMany: vi.fn().mockResolvedValue(expiredProcessingLogs),
        },
      };

      const mockProducer: any = {
        enqueueNotification: vi.fn().mockResolvedValue({
          enqueued: true,
          jobId: 'notif_exp_proc',
          intentPreserved: true,
        }),
      };

      const recoveryService = new NotificationOutboxRecoveryService({
        producer: mockProducer,
        now: () => fixedNow,
      });

      const result = await recoveryService.recoverShardIntents(mockShardClient, { maxAttempts: 5 });

      expect(result.scanned).toBe(1);
      expect(result.enqueued).toBe(1);
      expect(mockProducer.enqueueNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          notificationLogId: 'log-proc-1',
          attemptCount: 2,
        })
      );
    });

    it('cleans up stranded expired PROCESSING notifications at max attempts via recoverStrandedNotifications (Gate 3E)', async () => {
      const mockShardClient: any = {
        $executeRaw: vi.fn().mockResolvedValue(3),
        notificationLog: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          findMany: vi.fn().mockResolvedValue([]),
        },
      };

      const mockProducer: any = {
        enqueueNotification: vi.fn(),
      };

      const recoveryService = new NotificationOutboxRecoveryService({
        producer: mockProducer,
        now: () => fixedNow,
      });

      const result = await recoveryService.recoverShardIntents(mockShardClient, { maxAttempts: 5 });

      expect(mockShardClient.$executeRaw).toHaveBeenCalled();
      expect(result.scanned).toBe(0);
    });
  });
});
