/**
 * Notification Background Worker Unit Tests (Phase 2.2 / Stage 2.2B)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1, Section 6.2, Section 6.4 (Send Decision)
 * - PRD Section 5.8 (FR-111..FR-127), Section 5.9 (FR-128..FR-139)
 * - PRD FR-120: Obsolete notification drop
 * - PRD FR-121: Token invalidation on DeviceNotRegistered
 * - Approved Architecture: Option A (Explicit Processing Leases and Fencing Tokens)
 *
 * Tests:
 * 1. Multi-device delivery policy: >= 1 ticket ok -> SENT.
 * 2. No-device suppression -> SKIPPED_NO_DEVICE.
 * 3. Category preference suppression -> SKIPPED_PREFERENCE.
 * 4. Quiet-hours scheduling -> SCHEDULED with nextDeliveryUtc.
 * 5. Urgent shift bypass of quiet hours -> SENT.
 * 6. Obsolete notification: deleted or ended shift -> SKIPPED_OBSOLETE.
 * 7. Obsolete notification: resolved swap -> SKIPPED_OBSOLETE.
 * 8. DeviceNotRegistered token invalidation in Directory DB.
 * 9. Transient failure handling: releases claim and rethrows for BullMQ retry.
 * 10. Maximum-attempt exhaustion: transitions to FAILED when attempts reach max.
 * 11. Shard routing and isolation across team IDs.
 * 12. Recovery job ID collision assessment.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NotificationWorker } from '../../modules/notifications/notification.worker.js';
import { NotificationJobPayload, createNotificationJobId } from '../../infra/bullmq/bullmq.types.js';
import { ExpoPushClient } from '../../infra/expo/expo.client.js';
import { NotificationRecipientResolver } from '../../modules/notifications/recipient.resolver.js';
import { ClaimedNotificationRow } from '../../modules/notifications/notification.claim.js';

describe('NotificationWorker (Phase 2.2B / Stage 2.2B)', () => {
  const teamIdShard0 = 'team-shard0-000'; // MD5 % 2 === 0
  const teamIdShard1 = 'team-shard1-001'; // MD5 % 2 === 1
  const notificationId = 'notif-work-1234';
  const recipientUserId = 'user-recipient-42';
  const baseTime = new Date('2026-11-15T14:00:00.000Z'); // 14:00 UTC (outside 22:00-07:00 quiet hours)

  let mockShardRows: Map<string, ClaimedNotificationRow>;
  let mockShifts: Map<string, any>;
  let mockSwaps: Map<string, any>;
  let mockDirectoryDevices: Array<{ expoPushToken: string | null }>;
  let mockDirectorySettings: any;

  beforeEach(() => {
    mockShardRows = new Map();
    mockShifts = new Map();
    mockSwaps = new Map();
    mockDirectoryDevices = [
      {
        userId: recipientUserId,
        deviceId: 'device-alpha',
        sessionId: 'session-alpha',
        expoPushToken: 'ExponentPushToken[device-token-alpha]',
      },
      {
        userId: recipientUserId,
        deviceId: 'device-beta',
        sessionId: 'session-beta',
        expoPushToken: 'ExponentPushToken[device-token-beta]',
      },
    ];
    mockDirectorySettings = {
      timeZone: 'UTC',
      language: 'en',
      theme: 'SYSTEM',
      quietHours: { enabled: false, start: '22:00', end: '07:00' },
      notify: { shifts: true, swaps: true, billing: true },
    };
  });

  function setupNotification(partial: Partial<ClaimedNotificationRow> = {}): ClaimedNotificationRow {
    const row: ClaimedNotificationRow = {
      id: notificationId,
      teamId: partial.teamId || teamIdShard0,
      recipientUserId,
      category: partial.category || 'SHIFTS',
      type: partial.type || 'SHIFT_ASSIGNED',
      urgent: partial.urgent ?? false,
      dedupeKey: `shift_assigned:${partial.teamId || teamIdShard0}:${notificationId}`,
      status: partial.status || 'PENDING',
      scheduledFor: partial.scheduledFor || null,
      sentAt: null,
      attempts: partial.attempts || 0,
      claimedBy: null,
      leaseExpiresAt: null,
      expoTicketIds: null,
      payload: partial.payload || { shiftId: 'shift-100' },
      error: null,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    mockShardRows.set(row.id, row);
    return row;
  }

  function createMockShardClient() {
    return {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
        const queryText = strings.join('?');
        if (queryText.includes('UPDATE "NotificationLog"')) {
          const claimToken = values[0];
          const leaseExpiresAt = values[1];
          const leaseDuration = values[2];
          const nowParam = values[3];
          const targetId = values[4];
          const targetTeamId = values[5];
          const maxAttempts = values[6];
          const now = nowParam ?? new Date();
          const effectiveLease = leaseExpiresAt ?? new Date(now.getTime() + leaseDuration * 1000);

          const row = mockShardRows.get(targetId);
          if (!row || row.teamId !== targetTeamId || row.attempts >= maxAttempts) {
            return [];
          }

          const isPending = row.status === 'PENDING';
          const isDueScheduled =
            row.status === 'SCHEDULED' && (!row.scheduledFor || row.scheduledFor.getTime() <= now.getTime());
          const isExpiredProcessing =
            row.status === 'PROCESSING' && row.leaseExpiresAt !== null && row.leaseExpiresAt.getTime() <= now.getTime();

          if (!isPending && !isDueScheduled && !isExpiredProcessing) {
            return [];
          }

          row.status = 'PROCESSING';
          row.claimedBy = claimToken;
          row.leaseExpiresAt = effectiveLease;
          row.attempts += 1;
          row.updatedAt = now;
          return [{ ...row }];
        }
        return [];
      }),

      $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
        const queryText = strings.join('?');
        if (queryText.includes('UPDATE "NotificationLog"')) {
          // Crash recovery query
          if (queryText.includes('MAX_ATTEMPTS_EXHAUSTED') || queryText.includes('attempts exhausted')) {
            const now = (values[1] ?? values[0]) ?? new Date();
            const maxAttempts = values[2] ?? 5;
            let count = 0;
            for (const row of mockShardRows.values()) {
              if (
                row.status === 'PROCESSING' &&
                row.leaseExpiresAt !== null &&
                row.leaseExpiresAt.getTime() <= now.getTime() &&
                row.attempts >= maxAttempts
              ) {
                row.status = 'FAILED';
                row.error = 'MAX_ATTEMPTS_EXHAUSTED';
                row.claimedBy = null;
                row.leaseExpiresAt = null;
                row.updatedAt = now;
                count++;
              }
            }
            return count;
          }

          // Unleased max-attempts dead-letter
          if (queryText.includes('Maximum delivery attempts reached')) {
            const id = values[1];
            const row = mockShardRows.get(id);
            if (row) {
              row.status = 'FAILED';
              row.error = 'MAX_ATTEMPTS_EXHAUSTED: Maximum delivery attempts reached';
              row.claimedBy = null;
              row.leaseExpiresAt = null;
            }
            return 1;
          }

          // Release claim for retry query
          if (queryText.includes('"status" = \'PENDING\'')) {
            const error = values[0];
            const nowSet = values[1];
            const id = values[2];
            const tId = values[3];
            const token = values[4];
            const nowWhere = values[5];
            const now = (nowWhere ?? nowSet) ?? new Date();

            const row = mockShardRows.get(id);
            if (
              row &&
              row.id === id &&
              row.teamId === tId &&
              row.status === 'PROCESSING' &&
              row.claimedBy === token &&
              row.leaseExpiresAt !== null &&
              row.leaseExpiresAt.getTime() > now.getTime()
            ) {
              row.status = 'PENDING';
              row.claimedBy = null;
              row.leaseExpiresAt = null;
              row.error = error;
              row.updatedAt = now;
              return 1;
            }
            return 0;
          }

          // Lease renewal query (SET "leaseExpiresAt" = COALESCE)
          if (queryText.includes('SET') && queryText.includes('"leaseExpiresAt" = COALESCE')) {
            const newLease = values[0];
            const leaseDuration = values[1];
            const nowSet = values[2];
            const id = values[3];
            const tId = values[4];
            const token = values[5];
            const nowWhere = values[6];
            const now = (nowWhere ?? nowSet) ?? new Date();
            const effectiveLease = newLease ?? new Date(now.getTime() + leaseDuration * 1000);

            const row = mockShardRows.get(id);
            if (
              row &&
              row.id === id &&
              row.teamId === tId &&
              row.status === 'PROCESSING' &&
              row.claimedBy === token &&
              row.leaseExpiresAt !== null &&
              row.leaseExpiresAt.getTime() > now.getTime()
            ) {
              row.leaseExpiresAt = effectiveLease;
              row.updatedAt = now;
              return 1;
            }
            return 0;
          }

          // Finalize query
          if (queryText.includes('SET') && queryText.includes('"status" = ?')) {
            const newStatus = values[0];
            const sentAt = values[1];
            const scheduledFor = values[2];
            const expoTicketIds = values[3];
            const error = values[4];
            const nowSet = values[5];
            const id = values[6];
            const tId = values[7];
            const token = values[8];
            const nowWhere = values[9];
            const now = (nowWhere ?? nowSet) ?? new Date();

            const row = mockShardRows.get(id);
            if (
              row &&
              row.id === id &&
              row.teamId === tId &&
              row.status === 'PROCESSING' &&
              row.claimedBy === token &&
              row.leaseExpiresAt !== null &&
              row.leaseExpiresAt.getTime() > now.getTime()
            ) {
              row.status = newStatus;
              row.claimedBy = null;
              row.leaseExpiresAt = null;
              row.sentAt = sentAt;
              row.scheduledFor = scheduledFor;
              row.expoTicketIds = expoTicketIds;
              row.error = error;
              row.updatedAt = now;
              return 1;
            }
            return 0;
          }
        }
        return 0;
      }),

      notificationLog: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          const row = mockShardRows.get(where.id);
          if (!row) return null;
          return {
            teamId: row.teamId,
            status: row.status,
            attempts: row.attempts,
            scheduledFor: row.scheduledFor,
            leaseExpiresAt: row.leaseExpiresAt,
          };
        }),
      },

      shift: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          return mockShifts.get(where.id) || null;
        }),
      },

      swapRequest: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          return mockSwaps.get(where.id) || null;
        }),
      },
    };
  }

  function createMockDirectoryPrisma() {
    return {
      userSettings: {
        findUnique: vi.fn(async () => {
          return {
            userId: recipientUserId,
            timeZone: mockDirectorySettings.timeZone,
            language: mockDirectorySettings.language,
            theme: mockDirectorySettings.theme,
            quietHoursEnabled: mockDirectorySettings.quietHours.enabled,
            quietHoursStart: mockDirectorySettings.quietHours.start,
            quietHoursEnd: mockDirectorySettings.quietHours.end,
            notifyShifts: mockDirectorySettings.notify.shifts,
            notifySwaps: mockDirectorySettings.notify.swaps,
            notifyBilling: mockDirectorySettings.notify.billing,
          };
        }),
      },
      device: {
        findMany: vi.fn(async () => {
          return mockDirectoryDevices
            .filter((d) => d.expoPushToken !== null)
            .map((d, i) => ({
              id: `device-${i}`,
              userId: d.userId ?? recipientUserId,
              deviceId: d.deviceId ?? `dev-uuid-${i}`,
              sessionId: d.sessionId ?? `session-${i}`,
              platform: 'android',
              appVersion: '1.0.0',
              expoPushToken: d.expoPushToken,
              lastSeenAt: baseTime,
            }));
        }),
        updateMany: vi.fn(async ({ where, data }: { where: any; data: any }) => {
          let count = 0;
          for (const d of mockDirectoryDevices) {
            const tokenMatches = Array.isArray(where?.expoPushToken?.in)
              ? d.expoPushToken && where.expoPushToken.in.includes(d.expoPushToken)
              : d.expoPushToken === where?.expoPushToken;
            const userMatches = where?.userId ? d.userId === where.userId : true;
            const deviceMatches = where?.deviceId ? d.deviceId === where.deviceId : true;
            const sessionMatches = where?.sessionId ? d.sessionId === where.sessionId : true;
            if (tokenMatches && userMatches && deviceMatches && sessionMatches) {
              d.expoPushToken = data.expoPushToken;
              count++;
            }
          }
          return { count };
        }),
      },
    };
  }

  describe('Multi-Device Delivery Policy (Acceptance Rule)', () => {
    it('finalizes notification as SENT when at least one Expo ticket is accepted', async () => {
      setupNotification();
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const mockExpo = new ExpoPushClient();
      vi.spyOn(mockExpo, 'sendPushNotifications').mockResolvedValueOnce({
        totalMessages: 1,
        successfulTickets: ['ticket-ok-123'],
        deviceNotRegisteredTokens: [],
        ticketResults: [
          {
            recipientToken: 'ExponentPushToken[device-token-alpha]',
            status: 'ok',
            ticketId: 'ticket-ok-123',
            isDeviceNotRegistered: false,
            isTransient: false,
          },
        ],
        hasTransientFailures: false,
        transientErrors: [],
        permanentErrors: [],
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        expoClient: mockExpo,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: `shift_assigned:${teamIdShard0}:${notificationId}`,
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SENT');
      expect(outcome.ticketIds).toEqual(['ticket-ok-123']);
      expect(mockShardRows.get(notificationId)?.status).toBe('SENT');
      expect(mockShardRows.get(notificationId)?.expoTicketIds).toEqual(['ticket-ok-123']);
    });
  });

  describe('Suppression & Preference Filters', () => {
    it('suppresses notification with SKIPPED_NO_DEVICE when recipient has no registered tokens', async () => {
      setupNotification();
      mockDirectoryDevices = []; // Zero active devices
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-1',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SKIPPED_NO_DEVICE');
      expect(mockShardRows.get(notificationId)?.status).toBe('SKIPPED_NO_DEVICE');
    });

    it('suppresses notification with SKIPPED_PREFERENCE when recipient category is disabled', async () => {
      setupNotification({ category: 'SWAPS', payload: { swapId: 'swap-1' } });
      mockDirectorySettings.notify.swaps = false; // Swaps notifications disabled
      mockSwaps.set('swap-1', { id: 'swap-1', status: 'PENDING_COLLEAGUE' });

      const shardClient = createMockShardClient();
      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-2',
        recipientUserId,
        category: 'SWAPS',
        type: 'SWAP_REQUESTED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SKIPPED_PREFERENCE');
      expect(mockShardRows.get(notificationId)?.status).toBe('SKIPPED_PREFERENCE');
    });
  });

  describe('Quiet-Hours Scheduling & Urgency Bypass', () => {
    it('schedules notification for quiet-hours conclusion when inside window and non-urgent', async () => {
      setupNotification({ category: 'SHIFTS', urgent: false });
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      // Recipient in UTC with quiet hours 22:00 - 07:00
      mockDirectorySettings.quietHours = { enabled: true, start: '22:00', end: '07:00' };

      // Current time is 23:30 (inside quiet hours)
      const lateTime = new Date('2026-11-15T23:30:00.000Z');

      const shardClient = createMockShardClient();
      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => lateTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-qh',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SCHEDULED');
      expect(outcome.scheduledFor).toEqual(new Date('2026-11-16T07:00:00.000Z'));
      expect(mockShardRows.get(notificationId)?.status).toBe('SCHEDULED');
      expect(mockShardRows.get(notificationId)?.scheduledFor).toEqual(new Date('2026-11-16T07:00:00.000Z'));
    });

    it('bypasses quiet hours when notification is marked urgent (PRD FR-117)', async () => {
      setupNotification({ category: 'SHIFTS', urgent: true });
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T00:30:00.000Z'),
        endsAt: new Date('2026-11-16T08:00:00.000Z'),
      });

      mockDirectorySettings.quietHours = { enabled: true, start: '22:00', end: '07:00' };
      const lateTime = new Date('2026-11-15T23:30:00.000Z');

      const shardClient = createMockShardClient();
      const mockExpo = new ExpoPushClient();
      vi.spyOn(mockExpo, 'sendPushNotifications').mockResolvedValueOnce({
        totalMessages: 1,
        successfulTickets: ['ticket-urgent-ok'],
        deviceNotRegisteredTokens: [],
        ticketResults: [{ recipientToken: 'tok', status: 'ok', ticketId: 'ticket-urgent-ok', isDeviceNotRegistered: false, isTransient: false }],
        hasTransientFailures: false,
        transientErrors: [],
        permanentErrors: [],
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        expoClient: mockExpo,
        now: () => lateTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-urgent',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_UPDATED',
        urgent: true,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SENT');
      expect(mockShardRows.get(notificationId)?.status).toBe('SENT');
    });
  });

  describe('Obsolete Entity Verification (PRD Step 70 & FR-120)', () => {
    it('drops notification with SKIPPED_OBSOLETE if shift was deleted', async () => {
      setupNotification({ payload: { shiftId: 'deleted-shift-999' } });
      // mockShifts does not contain 'deleted-shift-999'

      const shardClient = createMockShardClient();
      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-obsolete-shift',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SKIPPED_OBSOLETE');
      expect(mockShardRows.get(notificationId)?.status).toBe('SKIPPED_OBSOLETE');
    });

    it('drops notification with SKIPPED_OBSOLETE if shift has already ended', async () => {
      setupNotification({ payload: { shiftId: 'ended-shift-10' } });
      mockShifts.set('ended-shift-10', {
        id: 'ended-shift-10',
        startsAt: new Date('2026-11-15T06:00:00.000Z'),
        endsAt: new Date('2026-11-15T12:00:00.000Z'), // Ended at 12:00; baseTime is 14:00
      });

      const shardClient = createMockShardClient();
      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-ended-shift',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SKIPPED_OBSOLETE');
      expect(mockShardRows.get(notificationId)?.status).toBe('SKIPPED_OBSOLETE');
    });

    it('drops swap notification with SKIPPED_OBSOLETE if swap is in terminal APPROVED state', async () => {
      setupNotification({ category: 'SWAPS', payload: { swapId: 'swap-resolved-1' } });
      mockSwaps.set('swap-resolved-1', {
        id: 'swap-resolved-1',
        status: 'APPROVED', // No longer pending colleague or manager
      });

      const shardClient = createMockShardClient();
      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-swap-resolved',
        recipientUserId,
        category: 'SWAPS',
        type: 'SWAP_REQUESTED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SKIPPED_OBSOLETE');
      expect(mockShardRows.get(notificationId)?.status).toBe('SKIPPED_OBSOLETE');
    });
  });

  describe('Device Not Registered & Token Invalidation (FR-121)', () => {
    it('invalidates tokens in Directory DB when Expo reports DeviceNotRegistered', async () => {
      setupNotification();
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const dirClient = createMockDirectoryPrisma();
      const mockExpo = new ExpoPushClient();

      vi.spyOn(mockExpo, 'sendPushNotifications').mockResolvedValueOnce({
        totalMessages: 2,
        successfulTickets: ['ticket-valid-999'],
        deviceNotRegisteredTokens: ['ExponentPushToken[device-token-beta]'],
        ticketResults: [
          {
            recipientToken: 'ExponentPushToken[device-token-alpha]',
            status: 'ok',
            ticketId: 'ticket-valid-999',
            isDeviceNotRegistered: false,
            isTransient: false,
          },
          {
            recipientToken: 'ExponentPushToken[device-token-beta]',
            status: 'error',
            isDeviceNotRegistered: true,
            isTransient: false,
            message: 'DeviceNotRegistered',
          },
        ],
        hasTransientFailures: false,
        transientErrors: [],
        permanentErrors: [],
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: dirClient as any,
        expoClient: mockExpo,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-dev-unreg',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SENT');
      expect(outcome.ticketIds).toEqual(['ticket-valid-999']);
      expect(dirClient.device.updateMany).toHaveBeenCalledWith({
        where: {
          userId: recipientUserId,
          deviceId: 'device-beta',
          expoPushToken: 'ExponentPushToken[device-token-beta]',
          sessionId: 'session-beta',
        },
        data: { expoPushToken: null },
      });
      // beta device token was nulled out in mock
      expect(mockDirectoryDevices[1].expoPushToken).toBeNull();
    });
  });

  describe('Transient Failures & Max Attempts', () => {
    it('releases claim and throws transient error for BullMQ retry when attempts < maxAttempts', async () => {
      setupNotification({ attempts: 2 });
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const mockExpo = new ExpoPushClient();

      vi.spyOn(mockExpo, 'sendPushNotifications').mockResolvedValueOnce({
        totalMessages: 1,
        successfulTickets: [],
        deviceNotRegisteredTokens: [],
        ticketResults: [],
        hasTransientFailures: true,
        transientErrors: ['HTTP 429: Too Many Requests'],
        permanentErrors: [],
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        expoClient: mockExpo,
        maxAttempts: 5,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-transient',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      await expect(worker.processNotification(payload)).rejects.toThrow('Transient Expo push failure');

      // Row was released back to PENDING for retry
      const dbRow = mockShardRows.get(notificationId);
      expect(dbRow?.status).toBe('PENDING');
      expect(dbRow?.claimedBy).toBeNull();
      expect(dbRow?.leaseExpiresAt).toBeNull();
      expect(dbRow?.attempts).toBe(3); // Incremented from 2 to 3
    });

    it('transitions to FAILED when transient errors reach max attempts', async () => {
      setupNotification({ attempts: 4 }); // 4th attempt will become 5th attempt during claim
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const mockExpo = new ExpoPushClient();

      vi.spyOn(mockExpo, 'sendPushNotifications').mockResolvedValueOnce({
        totalMessages: 1,
        successfulTickets: [],
        deviceNotRegisteredTokens: [],
        ticketResults: [],
        hasTransientFailures: true,
        transientErrors: ['HTTP 503: Service Unavailable'],
        permanentErrors: [],
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        expoClient: mockExpo,
        maxAttempts: 5,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-key-exhausted',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('FAILED');
      expect(mockShardRows.get(notificationId)?.status).toBe('FAILED');
      expect(mockShardRows.get(notificationId)?.attempts).toBe(5);
    });
  });

  describe('Shard Routing & Concurrency Safety', () => {
    it('routes notification mutations to the correct tenant shard', async () => {
      const shard0Client = createMockShardClient();
      const shard1Client = createMockShardClient();

      const worker = new NotificationWorker({
        getShardClientForTeam: (tId: string) => (tId === teamIdShard0 ? (shard0Client as any) : (shard1Client as any)),
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => baseTime,
      });

      setupNotification({ teamId: teamIdShard1 });
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });
      mockDirectoryDevices = [];

      const payload: NotificationJobPayload = {
        teamId: teamIdShard1,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-shard-1',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SKIPPED_NO_DEVICE');
      expect(shard1Client.$queryRaw).toHaveBeenCalled();
      expect(shard0Client.$queryRaw).not.toHaveBeenCalled();
    });

    it('treats 0-row claim rejection as normal concurrency outcome without throwing', async () => {
      setupNotification({ status: 'SENT' }); // Already processed

      const shardClient = createMockShardClient();
      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-already-sent',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('CLAIM_SKIPPED');
      expect(outcome.reason).toBe('ALREADY_COMPLETED');
    });
  });

  describe('Recovery Job ID Collision Assessment', () => {
    it('produces deterministic colon-free job IDs that match the PRD contract', () => {
      const dedupeKey1 = 'shift:assigned:team-1:shift-99:user-44';
      const jobId1 = createNotificationJobId(dedupeKey1);
      const jobId2 = createNotificationJobId(dedupeKey1);

      expect(jobId1).toBe(jobId2);
      expect(jobId1).not.toContain(':');
      expect(jobId1).toMatch(/^notif_[0-9a-f]{64}$/);
    });

    it('distinguishes distinct deduplication keys cryptographically', () => {
      const idA = createNotificationJobId('team_1:shift_1');
      const idB = createNotificationJobId('team_1:shift_2');
      expect(idA).not.toBe(idB);
    });

    it('generates generation-aware job IDs that prevent collision with retained jobs (Finding 1)', () => {
      const key = 'shift:assigned:team-1:shift-99:user-44';
      const initialJobId = createNotificationJobId(key, 0);
      const retryJobId = createNotificationJobId(key, 1);
      const secondRetryJobId = createNotificationJobId(key, 2);

      expect(initialJobId).not.toBe(retryJobId);
      expect(retryJobId).not.toBe(secondRetryJobId);
      expect(initialJobId).toMatch(/^notif_[0-9a-f]{64}$/);
      expect(retryJobId).toMatch(/^notif_[0-9a-f]{64}$/);
    });
  });

  describe('Heartbeat Lease Renewal & Lost Ownership (Finding 3)', () => {
    it('renews lease via background heartbeat during long-running Expo HTTP dispatch', async () => {
      setupNotification();
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const mockExpo = new ExpoPushClient();

      // Simulate slow HTTP call (60ms) with heartbeat firing every 15ms
      vi.spyOn(mockExpo, 'sendPushNotifications').mockImplementation(async () => {
        await new Promise((r) => setTimeout(r, 60));
        return {
          totalMessages: 1,
          successfulTickets: ['ticket-heartbeat-1'],
          deviceNotRegisteredTokens: [],
          ticketResults: [{ token: 'ExponentPushToken[mock-device-1]', status: 'ok', id: 'ticket-heartbeat-1' }],
          hasTransientFailures: false,
          transientErrors: [],
          permanentErrors: [],
        };
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        expoClient: mockExpo,
        leaseDurationSeconds: 30,
        heartbeatIntervalMs: 15,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-heartbeat',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('SENT');
      expect(outcome.ticketIds).toEqual(['ticket-heartbeat-1']);

      // Verify that lease renewal was called at least once
      const executeCalls = (shardClient.$executeRaw as any).mock.calls;
      const renewalCalls = executeCalls.filter((c: any) => c[0].join('?').includes('"leaseExpiresAt" = COALESCE'));
      expect(renewalCalls.length).toBeGreaterThanOrEqual(1);
    });

    it('aborts finalization and returns LOST_OWNERSHIP when lease ownership is lost during Expo dispatch', async () => {
      setupNotification();
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const mockExpo = new ExpoPushClient();

      // Simulate slow HTTP call where the lease renewal reports false (lost ownership)
      vi.spyOn(mockExpo, 'sendPushNotifications').mockImplementation(async () => {
        // While HTTP dispatch was in flight, simulate external worker stealing the lease
        const row = mockShardRows.get(notificationId);
        if (row) {
          row.claimedBy = 'rival-worker-stole-lease';
        }
        await new Promise((r) => setTimeout(r, 40));
        return {
          totalMessages: 1,
          successfulTickets: ['ticket-orphaned-1'],
          deviceNotRegisteredTokens: [],
          ticketResults: [{ token: 'ExponentPushToken[mock-device-1]', status: 'ok', id: 'ticket-orphaned-1' }],
          hasTransientFailures: false,
          transientErrors: [],
          permanentErrors: [],
        };
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        expoClient: mockExpo,
        leaseDurationSeconds: 30,
        heartbeatIntervalMs: 10,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-lost-ownership',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('LOST_OWNERSHIP');
      expect(outcome.reason).toContain('Lease expired or stolen');

      // Crucially, status must NOT have been updated to SENT by this worker
      const row = mockShardRows.get(notificationId);
      expect(row?.status).not.toBe('SENT');
      expect(row?.claimedBy).toBe('rival-worker-stole-lease');
    });

    it('returns LOST_OWNERSHIP and logs alert if tickets were accepted but finalization failed', async () => {
      setupNotification();
      mockShifts.set('shift-100', {
        id: 'shift-100',
        startsAt: new Date('2026-11-16T09:00:00.000Z'),
        endsAt: new Date('2026-11-16T17:00:00.000Z'),
      });

      const shardClient = createMockShardClient();
      const mockExpo = new ExpoPushClient();

      vi.spyOn(mockExpo, 'sendPushNotifications').mockResolvedValueOnce({
        totalMessages: 1,
        successfulTickets: ['ticket-accepted-but-unfinalized'],
        deviceNotRegisteredTokens: [],
        ticketResults: [{ token: 'ExponentPushToken[mock-device-1]', status: 'ok', id: 'ticket-accepted-but-unfinalized' }],
        hasTransientFailures: false,
        transientErrors: [],
        permanentErrors: [],
      });

      // Shard client finalization returns 0 (e.g. database partition right at finalization)
      const origExecute = shardClient.$executeRaw;
      shardClient.$executeRaw = vi.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
        const queryText = strings.join('?');
        if (queryText.includes('SET') && queryText.includes('"status" = ?')) {
          return 0; // Finalization 0 rows affected
        }
        return (origExecute as any)(strings, ...values);
      });

      const worker = new NotificationWorker({
        getShardClientForTeam: () => shardClient as any,
        directoryPrisma: createMockDirectoryPrisma() as any,
        expoClient: mockExpo,
        now: () => baseTime,
      });

      const payload: NotificationJobPayload = {
        teamId: teamIdShard0,
        notificationLogId: notificationId,
        dedupeKey: 'dedupe-finalization-failed',
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
      };

      const outcome = await worker.processNotification(payload);

      expect(outcome.status).toBe('LOST_OWNERSHIP');
      expect(outcome.ticketIds).toEqual(['ticket-accepted-but-unfinalized']);
      expect(outcome.reason).toContain('PostgreSQL lease expired before finalization');
    });
  });
});
