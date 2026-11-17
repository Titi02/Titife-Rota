/**
 * Live PostgreSQL & Redis Notification Integration Test Suite (Phase 2.2B / Gate 4C)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md AR-02, AR-03, AR-04, AR-14, AR-69, Section 6
 * - Gate 4C Safety Standards: Dedicated test database enforcement, exact ID tracking,
 *   strict isolated Redis namespace cleanup, and zero external Expo network dispatch.
 *
 * INVARIANTS ENFORCED:
 * 1. Opt-In Execution Gate:
 *    Automatically skipped unless RUN_LIVE_NOTIFICATION_TESTS='true' or ENABLE_LIVE_NOTIFICATION_TESTS='true'.
 * 2. Dedicated Disposable Database Enforcement:
 *    Refuses execution unless database names are explicitly 'rota_test_shard_0' and 'rota_test_shard_1'.
 * 3. Exact Record Tracking & Surgical Cleanup:
 *    Tracks every created Team and NotificationLog ID in memory; deletes strictly tracked records in afterAll.
 * 4. Dedicated Redis Queue Prefix & Key Cleanup:
 *    Uses isolated prefix 'rota_test_isolated_gate4' and purges only test-owned keys in afterAll.
 * 5. Zero External Network Requests:
 *    Mocks ExpoPushClient.sendPushNotifications; zero HTTP calls to Expo push relay.
 */

import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { resolveTeamShard } from '@rota/shared/router';
import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { resolveAndLoadEnv } from '../../config/env.js';
import { resolveRedisUrl } from '../../infra/redis/redis.client.js';
import { ExpoPushClient } from '../../infra/expo/expo.client.js';
import {
  claimNotification,
  finalizeNotification,
  renewNotificationLease,
  recoverStrandedNotifications,
} from '../../modules/notifications/notification.claim.js';
import { NotificationQueueProducer } from '../../infra/bullmq/producers/notification.producer.js';
import { NotificationJobPayload, createNotificationJobId } from '../../infra/bullmq/bullmq.types.js';

const isLiveTestEnabled =
  process.env.RUN_LIVE_NOTIFICATION_TESTS === 'true' ||
  process.env.ENABLE_LIVE_NOTIFICATION_TESTS === 'true';

if (isLiveTestEnabled) {
  resolveAndLoadEnv();
}

/**
 * Dynamically resolves a valid UUID guaranteed to route to the target shard index.
 */
function generateTeamIdForShard(targetShard: 0 | 1): string {
  while (true) {
    const candidate = crypto.randomUUID();
    if (resolveTeamShard(candidate) === targetShard) {
      return candidate;
    }
  }
}

describe.skipIf(!isLiveTestEnabled)('Live PostgreSQL & Redis Notification Integration (Gate 4C)', () => {
  let shard0Client: ShardPrismaClient | null = null;
  let shard1Client: ShardPrismaClient | null = null;
  let testRedisClient: Redis | null = null;
  let testQueue: Queue<NotificationJobPayload> | null = null;
  let testProducer: NotificationQueueProducer;

  const testQueuePrefix = 'rota_test_isolated_gate4';
  const testQueueName = 'notifications-integ-test';

  // Exact ID trackers for surgical cleanup
  const createdTeamIdsShard0 = new Set<string>();
  const createdTeamIdsShard1 = new Set<string>();
  const createdNotifIdsShard0 = new Set<string>();
  const createdNotifIdsShard1 = new Set<string>();

  let teamIdShard0: string;
  let teamIdShard1: string;
  const testUserId = crypto.randomUUID();

  beforeAll(async () => {
    if (!isLiveTestEnabled) {
      return;
    }

    // Safety Guard 1: Refuse execution if running in production
    if (process.env.NODE_ENV === 'production') {
      throw new Error('REFUSAL: Cannot execute live integration tests in production environment!');
    }

    // Safety Guard 2: Require explicit dedicated-test database URLs and verify database names
    const shard0Url = process.env.TEST_SHARD_0_DATABASE_URL || process.env.SHARD_0_DATABASE_URL;
    const shard1Url = process.env.TEST_SHARD_1_DATABASE_URL || process.env.SHARD_1_DATABASE_URL;
    if (!shard0Url || !shard1Url) {
      throw new Error(
        'REFUSAL: TEST_SHARD_0_DATABASE_URL and TEST_SHARD_1_DATABASE_URL must be defined for live integration testing.'
      );
    }

    const dbName0 = new URL(shard0Url).pathname.replace(/^\//, '');
    const dbName1 = new URL(shard1Url).pathname.replace(/^\//, '');

    if (dbName0 !== 'rota_test_shard_0' || dbName1 !== 'rota_test_shard_1') {
      throw new Error(
        `REFUSAL: Dedicated test databases required! Expected 'rota_test_shard_0' and 'rota_test_shard_1', but received '${dbName0}' and '${dbName1}'. Refusing to execute live integration tests against non-test databases.`
      );
    }

    shard0Client = new ShardPrismaClient({
      datasources: { db: { url: shard0Url } },
    });
    shard1Client = new ShardPrismaClient({
      datasources: { db: { url: shard1Url } },
    });

    // Safety Guard 3: Verify Redis is configured and reachable
    const redisUrl = resolveRedisUrl(process.env.REDIS_URL);
    if (!redisUrl) {
      throw new Error('REFUSAL: REDIS_URL is required for live integration testing');
    }

    testRedisClient = new Redis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
    await testRedisClient.connect();

    // Initialize isolated BullMQ test queue
    testQueue = new Queue<NotificationJobPayload>(testQueueName, {
      connection: testRedisClient,
      prefix: testQueuePrefix,
    });

    testProducer = new NotificationQueueProducer({
      queue: testQueue,
    });

    // Mock ExpoPushClient to ensure zero external HTTP calls
    vi.spyOn(ExpoPushClient.prototype, 'sendPushNotifications').mockResolvedValue({
      totalMessages: 1,
      successfulTickets: ['ticket_live_integ_mock_ok'],
      deviceNotRegisteredTokens: [],
      ticketResults: [{ token: 'ExponentPushToken[mock-integ-device]', status: 'ok', id: 'ticket_live_integ_mock_ok' }],
      hasTransientFailures: false,
      transientErrors: [],
      permanentErrors: [],
    });

    // Resolve verified shard assignments
    teamIdShard0 = generateTeamIdForShard(0);
    teamIdShard1 = generateTeamIdForShard(1);

    expect(resolveTeamShard(teamIdShard0)).toBe(0);
    expect(resolveTeamShard(teamIdShard1)).toBe(1);

    // Track test teams
    createdTeamIdsShard0.add(teamIdShard0);
    createdTeamIdsShard1.add(teamIdShard1);

    // Seed test Team records required by foreign key constraints
    await shard0Client.team.upsert({
      where: { id: teamIdShard0 },
      update: {},
      create: {
        id: teamIdShard0,
        name: 'Live Gate 4C Test Team Shard 0',
        ownerUserId: testUserId,
      },
    });

    await shard1Client.team.upsert({
      where: { id: teamIdShard1 },
      update: {},
      create: {
        id: teamIdShard1,
        name: 'Live Gate 4C Test Team Shard 1',
        ownerUserId: testUserId,
      },
    });
  }, 30000);

  afterAll(async () => {
    if (!isLiveTestEnabled) {
      return;
    }

    try {
      // Surgical cleanup of strictly tracked test records
      if (shard0Client) {
        if (createdNotifIdsShard0.size > 0) {
          await shard0Client.notificationLog.deleteMany({
            where: { id: { in: Array.from(createdNotifIdsShard0) } },
          });
        }
        if (createdTeamIdsShard0.size > 0) {
          await shard0Client.team.deleteMany({
            where: { id: { in: Array.from(createdTeamIdsShard0) } },
          });
        }
        await shard0Client.$disconnect();
      }

      if (shard1Client) {
        if (createdNotifIdsShard1.size > 0) {
          await shard1Client.notificationLog.deleteMany({
            where: { id: { in: Array.from(createdNotifIdsShard1) } },
          });
        }
        if (createdTeamIdsShard1.size > 0) {
          await shard1Client.team.deleteMany({
            where: { id: { in: Array.from(createdTeamIdsShard1) } },
          });
        }
        await shard1Client.$disconnect();
      }

      if (testQueue) {
        await testQueue.drain();
        await testQueue.clean(0, 1000, 'failed');
        await testQueue.clean(0, 1000, 'completed');
        await testQueue.close();
      }

      if (testRedisClient) {
        const testKeys = await testRedisClient.keys(`${testQueuePrefix}:*`);
        if (testKeys.length > 0) {
          await testRedisClient.del(...testKeys);
        }
        await testRedisClient.quit();
      }
    } catch (cleanupErr) {
      console.warn('[GATE_4C_CLEANUP_WARN] Teardown warning:', cleanupErr);
    }
  }, 30000);

  it('verifies concurrent PostgreSQL atomic claims on real shard database (FOR UPDATE SKIP LOCKED)', async () => {
    // Insert 5 test records in Shard 0
    const insertedIds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const notifId = `test_gate4_${crypto.randomUUID()}`;
      insertedIds.push(notifId);
      createdNotifIdsShard0.add(notifId);

      await shard0Client!.notificationLog.create({
        data: {
          id: notifId,
          teamId: teamIdShard0,
          recipientUserId: testUserId,
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          dedupeKey: `test:gate4:concurrent:${notifId}`,
          status: 'PENDING',
          attempts: 0,
          payload: { testIndex: i },
        },
      });
    }

    // 5 concurrent workers attempt to claim all 5 records simultaneously
    const claimPromises: Promise<any>[] = [];
    for (let i = 0; i < 5; i++) {
      const workerId = `worker_sim_${i}`;
      for (const notifId of insertedIds) {
        claimPromises.push(
          claimNotification(shard0Client!, {
            notificationLogId: notifId,
            teamId: teamIdShard0,
            workerId,
            leaseDurationSeconds: 30,
          })
        );
      }
    }

    const claimResults = await Promise.all(claimPromises);

    // Assert: Exactly 5 claims succeeded (1 per record) and 20 were rejected by concurrency fencing
    const successfulClaims = claimResults.filter((r) => r.claimed);
    expect(successfulClaims).toHaveLength(5);

    const claimedTokens = new Set(successfulClaims.map((r) => r.claimToken));
    expect(claimedTokens.size).toBe(5);

    // Verify database state: All 5 rows are PROCESSING with attempts = 1
    const dbRows = await shard0Client!.notificationLog.findMany({
      where: { id: { in: insertedIds } },
    });
    expect(dbRows).toHaveLength(5);
    for (const row of dbRows) {
      expect(row.status).toBe('PROCESSING');
      expect(row.attempts).toBe(1);
      expect(row.claimedBy).toBeTruthy();
      expect(row.leaseExpiresAt).toBeTruthy();
    }
  });

  it('enforces active lease protection and allows expired lease reclaim in real PostgreSQL', async () => {
    const activeRowId = `test_gate4_${crypto.randomUUID()}`;
    const expiredRowId = `test_gate4_${crypto.randomUUID()}`;
    createdNotifIdsShard0.add(activeRowId);
    createdNotifIdsShard0.add(expiredRowId);

    // Create an actively leased row (leaseExpiresAt in future)
    await shard0Client!.notificationLog.create({
      data: {
        id: activeRowId,
        teamId: teamIdShard0,
        recipientUserId: testUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        dedupeKey: `test:gate4:active:${activeRowId}`,
        status: 'PROCESSING',
        claimedBy: 'live_worker_active_token',
        leaseExpiresAt: new Date(Date.now() + 60000), // 1 min in future
        attempts: 1,
        payload: {},
      },
    });

    // Create an expired processing row (leaseExpiresAt in past)
    await shard0Client!.notificationLog.create({
      data: {
        id: expiredRowId,
        teamId: teamIdShard0,
        recipientUserId: testUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        dedupeKey: `test:gate4:expired:${expiredRowId}`,
        status: 'PROCESSING',
        claimedBy: 'dead_worker_token',
        leaseExpiresAt: new Date(Date.now() - 10000), // 10s in past
        attempts: 1,
        payload: {},
      },
    });

    // Attempt to claim active row: Must be rejected
    const activeClaim = await claimNotification(shard0Client!, {
      notificationLogId: activeRowId,
      teamId: teamIdShard0,
      workerId: 'worker_thief',
      leaseDurationSeconds: 30,
    });
    expect(activeClaim.claimed).toBe(false);
    expect(activeClaim.reason).toBe('ACTIVE_LEASE_HELD');

    // Attempt to claim expired row: Must succeed
    const expiredClaim = await claimNotification(shard0Client!, {
      notificationLogId: expiredRowId,
      teamId: teamIdShard0,
      workerId: 'worker_rescuer',
      leaseDurationSeconds: 30,
    });
    expect(expiredClaim.claimed).toBe(true);
    expect(expiredClaim.notification?.status).toBe('PROCESSING');
    expect(expiredClaim.notification?.attempts).toBe(2);
  });

  it('renews lease via heartbeat during delayed processing on real PostgreSQL', async () => {
    const notifId = `test_gate4_${crypto.randomUUID()}`;
    createdNotifIdsShard0.add(notifId);

    await shard0Client!.notificationLog.create({
      data: {
        id: notifId,
        teamId: teamIdShard0,
        recipientUserId: testUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        dedupeKey: `test:gate4:heartbeat:${notifId}`,
        status: 'PENDING',
        attempts: 0,
        payload: {},
      },
    });

    // Claim with a short 3-second lease
    const claim = await claimNotification(shard0Client!, {
      notificationLogId: notifId,
      teamId: teamIdShard0,
      workerId: 'worker_heartbeat_live',
      leaseDurationSeconds: 3,
    });
    expect(claim.claimed).toBe(true);

    // Execute renewal after 1.5 seconds
    await new Promise((r) => setTimeout(r, 1500));
    const renewed = await renewNotificationLease(shard0Client!, {
      id: notifId,
      teamId: teamIdShard0,
      claimToken: claim.claimToken!,
      leaseDurationSeconds: 5,
    });
    expect(renewed).toBe(true);

    // Sleep past initial 3s expiration: lease should still be valid due to renewal
    await new Promise((r) => setTimeout(r, 2000));
    const finalized = await finalizeNotification(shard0Client!, {
      id: notifId,
      teamId: teamIdShard0,
      claimToken: claim.claimToken!,
      status: 'SENT',
      sentAt: new Date(),
    });
    expect(finalized).toBe(true);
  });

  it('recovers and unblocks retained failed jobs in real Redis BullMQ queue (Gate 3E/4B)', async () => {
    const dedupeKey = `test:gate4:retained:${crypto.randomUUID()}`;
    const jobId = createNotificationJobId(dedupeKey, 0);

    const payload: NotificationJobPayload = {
      teamId: teamIdShard0,
      notificationLogId: `test_gate4_${crypto.randomUUID()}`,
      dedupeKey,
      recipientUserId: testUserId,
      category: 'SHIFTS',
      type: 'SHIFT_ASSIGNED',
      urgent: false,
      attemptCount: 0,
    };

    // 1. Manually add a job to real Redis queue and transition it to failed
    await testQueue!.add('send-notification', payload, { jobId });
    const failWorker = new Worker(
      testQueueName,
      async () => {
        throw new Error('Simulated pre-claim Redis failure');
      },
      {
        connection: testRedisClient!,
        prefix: testQueuePrefix,
      }
    );
    await new Promise<void>((resolve) => {
      failWorker.on('failed', () => resolve());
    });
    await failWorker.close();

    const initialJob = await testQueue!.getJob(jobId);
    expect(initialJob).toBeTruthy();
    const stateBefore = await initialJob!.getState();
    expect(stateBefore).toBe('failed');

    // 2. Call enqueueNotification on testProducer: Must detect failed job, remove it, and re-enqueue fresh job
    const enqueueResult = await testProducer.enqueueNotification(payload);
    expect(enqueueResult.enqueued).toBe(true);
    expect(enqueueResult.jobId).toBe(jobId);

    // 3. Inspect Redis: Fresh job must be in 'waiting' or 'delayed', not 'failed'
    const freshJob = await testQueue!.getJob(jobId);
    expect(freshJob).toBeTruthy();
    const stateAfter = await freshJob!.getState();
    expect(['waiting', 'delayed']).toContain(stateAfter);
  });

  it('dead-letters crash-exhausted PROCESSING notifications at max attempts on real PostgreSQL', async () => {
    const exhaustedId = `test_gate4_${crypto.randomUUID()}`;
    createdNotifIdsShard0.add(exhaustedId);

    await shard0Client!.notificationLog.create({
      data: {
        id: exhaustedId,
        teamId: teamIdShard0,
        recipientUserId: testUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        dedupeKey: `test:gate4:exhausted:${exhaustedId}`,
        status: 'PROCESSING',
        claimedBy: 'crashed_token',
        leaseExpiresAt: new Date(Date.now() - 5000), // Expired
        attempts: 5,
        payload: {},
      },
    });

    const affected = await recoverStrandedNotifications(shard0Client!, {
      maxAttempts: 5,
    });
    expect(affected).toBeGreaterThanOrEqual(1);

    const row = await shard0Client!.notificationLog.findUnique({
      where: { id: exhaustedId },
    });
    expect(row?.status).toBe('FAILED');
    expect(row?.error).toContain('MAX_ATTEMPTS_EXHAUSTED');
    expect(row?.claimedBy).toBeNull();
    expect(row?.leaseExpiresAt).toBeNull();
  });

  it('strictly enforces shard and tenant isolation barriers on real PostgreSQL databases', async () => {
    const shard1Id = `test_gate4_${crypto.randomUUID()}`;
    createdNotifIdsShard1.add(shard1Id);

    // Insert notification on Shard 1 under teamIdShard1
    await shard1Client!.notificationLog.create({
      data: {
        id: shard1Id,
        teamId: teamIdShard1,
        recipientUserId: testUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        dedupeKey: `test:gate4:shard1:${shard1Id}`,
        status: 'PENDING',
        attempts: 0,
        payload: {},
      },
    });

    // Attempt to claim Shard 1 record using Shard 0 database client
    const crossClaim = await claimNotification(shard0Client!, {
      notificationLogId: shard1Id,
      teamId: teamIdShard1,
      workerId: 'worker_cross_shard_intruder',
    });
    expect(crossClaim.claimed).toBe(false);
    expect(crossClaim.reason).toBe('NOT_FOUND');

    // Attempt to claim with mismatched teamId on Shard 1
    const mismatchClaim = await claimNotification(shard1Client!, {
      notificationLogId: shard1Id,
      teamId: teamIdShard0, // Wrong team
      workerId: 'worker_team_mismatch',
    });
    expect(mismatchClaim.claimed).toBe(false);
    expect(mismatchClaim.reason).toBe('SHARD_OR_TEAM_MISMATCH');
  });
});
