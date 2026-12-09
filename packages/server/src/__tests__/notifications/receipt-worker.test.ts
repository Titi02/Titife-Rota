import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PushReceiptWorker } from '../../modules/notifications/receipt.worker.js';
import { ExpoPushClient } from '../../infra/expo/expo.client.js';

describe('PushReceiptWorker (Stage 2.2C)', () => {
  let mockPrisma: any;
  let mockExpo: any;
  let fixedNow: Date;

  beforeEach(() => {
    fixedNow = new Date('2026-11-27T12:00:00.000Z');

    mockPrisma = {
      $queryRaw: vi.fn(),
      $executeRaw: vi.fn().mockResolvedValue(1),
      $transaction: vi.fn(async (cb: any) => cb(mockPrisma)),
      device: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };

    mockExpo = {
      getPushNotificationReceipts: vi.fn().mockResolvedValue({
        receipts: {},
        hasTransientFailures: false,
        transientErrors: [],
        permanentErrors: [],
      }),
    };
  });

  it('claims eligible PENDING and expired PROCESSING tickets atomically', async () => {
    const worker = new PushReceiptWorker({
      workerId: 'test-worker-1',
      directoryPrisma: () => mockPrisma,
      expoClient: mockExpo,
      now: () => fixedNow,
    });

    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 'ticket-1',
        ticketId: 'exp-ticket-1',
        notificationLogId: 'notif-1',
        teamId: 'team-1',
        userId: 'user-1',
        deviceId: 'device-1',
        expoPushToken: 'ExponentPushToken[aaa]',
        status: 'PROCESSING',
        attempts: 0,
        claimGeneration: 1,
        createdAt: new Date('2026-11-27T11:45:00.000Z'),
      },
    ]);

    mockExpo.getPushNotificationReceipts.mockResolvedValueOnce({
      receipts: {
        'exp-ticket-1': { status: 'ok' },
      },
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    });

    const outcome = await worker.processReceiptsJob();

    expect(outcome.processedCount).toBe(1);
    expect(outcome.confirmedOkCount).toBe(1);
    expect(mockPrisma.$executeRaw).toHaveBeenCalled();
  });

  it('invalidates device token matching exact (userId, deviceId, expoPushToken, sessionId) on DeviceNotRegistered', async () => {
    const worker = new PushReceiptWorker({
      workerId: 'test-worker-1',
      directoryPrisma: () => mockPrisma,
      expoClient: mockExpo,
      now: () => fixedNow,
    });

    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 'ticket-1',
        ticketId: 'exp-ticket-1',
        notificationLogId: 'notif-1',
        teamId: 'team-1',
        userId: 'user-1',
        deviceId: 'device-1',
        expoPushToken: 'ExponentPushToken[old-token]',
        sessionId: 'session-1',
        status: 'PROCESSING',
        attempts: 0,
        claimGeneration: 1,
        createdAt: new Date('2026-11-27T11:45:00.000Z'),
      },
    ]);

    mockExpo.getPushNotificationReceipts.mockResolvedValueOnce({
      receipts: {
        'exp-ticket-1': {
          status: 'error',
          details: { error: 'DeviceNotRegistered' },
        },
      },
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    });

    const outcome = await worker.processReceiptsJob();

    expect(outcome.processedCount).toBe(1);
    expect(outcome.invalidatedTokensCount).toBe(1);
    expect(mockPrisma.$transaction).toHaveBeenCalled();
    expect(mockPrisma.$executeRaw).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('UPDATE "Device"')]),
      expect.anything(),
      'user-1',
      'device-1',
      'ExponentPushToken[old-token]',
      'session-1'
    );
  });

  it('suppresses device token invalidation when ticket lacks reliable sessionId (legacy tickets)', async () => {
    const worker = new PushReceiptWorker({
      workerId: 'test-worker-1',
      directoryPrisma: () => mockPrisma,
      expoClient: mockExpo,
      now: () => fixedNow,
    });

    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 'ticket-legacy',
        ticketId: 'exp-ticket-legacy',
        notificationLogId: 'notif-leg',
        teamId: 'team-1',
        userId: 'user-1',
        deviceId: 'device-1',
        expoPushToken: 'ExponentPushToken[old-token]',
        sessionId: null, // Legacy ticket without session identity
        status: 'PROCESSING',
        attempts: 0,
        claimGeneration: 1,
        createdAt: new Date('2026-11-27T11:45:00.000Z'),
      },
    ]);

    mockExpo.getPushNotificationReceipts.mockResolvedValueOnce({
      receipts: {
        'exp-ticket-legacy': {
          status: 'error',
          details: { error: 'DeviceNotRegistered' },
        },
      },
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    });

    const outcome = await worker.processReceiptsJob();

    expect(outcome.processedCount).toBe(1);
    expect(outcome.invalidatedTokensCount).toBe(0);
  });

  it('reschedules tickets with exponential backoff when receipt is not yet ready', async () => {
    const worker = new PushReceiptWorker({
      workerId: 'test-worker-1',
      directoryPrisma: () => mockPrisma,
      expoClient: mockExpo,
      now: () => fixedNow,
      maxAttempts: 3,
    });

    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 'ticket-1',
        ticketId: 'exp-ticket-pending',
        notificationLogId: 'notif-1',
        teamId: 'team-1',
        userId: 'user-1',
        deviceId: 'device-1',
        expoPushToken: 'ExponentPushToken[aaa]',
        status: 'PROCESSING',
        attempts: 0,
        claimGeneration: 1,
        createdAt: new Date('2026-11-27T11:45:00.000Z'),
      },
    ]);

    // Empty receipts map simulates pending receipts from Expo
    mockExpo.getPushNotificationReceipts.mockResolvedValueOnce({
      receipts: {},
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    });

    const outcome = await worker.processReceiptsJob();

    expect(outcome.processedCount).toBe(1);
    expect(outcome.retriedCount).toBe(1);
    expect(mockPrisma.$executeRaw).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('"status" = \'PENDING\'')]),
      1, // nextAttempt = 1
      new Date('2026-11-27T12:30:00.000Z'), // 30m backoff
      expect.anything(),
      'ticket-1',
      'test-worker-1',
      1,
      fixedNow
    );
  });

  it('enforces 2-hour hard ceiling even if attempts < maxAttempts', async () => {
    const worker = new PushReceiptWorker({
      workerId: 'test-worker-1',
      directoryPrisma: () => mockPrisma,
      expoClient: mockExpo,
      now: () => fixedNow,
      maxAttempts: 5,
    });

    // Created 3 hours ago (older than 2-hour limit)
    const threeHoursAgo = new Date('2026-11-27T09:00:00.000Z');

    mockPrisma.$queryRaw.mockResolvedValueOnce([
      {
        id: 'ticket-1',
        ticketId: 'exp-ticket-ancient',
        notificationLogId: 'notif-1',
        teamId: 'team-1',
        userId: 'user-1',
        deviceId: 'device-1',
        expoPushToken: 'ExponentPushToken[aaa]',
        status: 'PROCESSING',
        attempts: 1,
        claimGeneration: 1,
        createdAt: threeHoursAgo,
      },
    ]);

    mockExpo.getPushNotificationReceipts.mockResolvedValueOnce({
      receipts: {},
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    });

    const outcome = await worker.processReceiptsJob();

    expect(outcome.processedCount).toBe(1);
    expect(outcome.expiredCount).toBe(1);
    expect(outcome.retriedCount).toBe(0);
    expect(mockPrisma.$executeRaw).toHaveBeenCalledWith(
      expect.arrayContaining([expect.stringContaining('EXPIRED_UNCHECKED')]),
      fixedNow,
      'ticket-1',
      'test-worker-1',
      1,
      fixedNow
    );
  });
});
