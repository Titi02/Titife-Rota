/**
 * Notification Atomic Claiming & Fencing Unit Tests (Phase 2.2 / Stage 2.2B)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1, Section 6.2, Section 6.4
 * - Approved Architecture: Option A (Explicit Processing Leases and Fencing Tokens)
 *
 * Tests:
 * 1. Successful atomic claim.
 * 2. Duplicate / concurrent claims.
 * 3. Active lease rejection.
 * 4. Expired lease reclaim.
 * 5. Lease ownership mismatch.
 * 6. Expired lease finalization rejection.
 * 7. Maximum-attempt exhaustion.
 * 8. Shard and team boundary enforcement.
 * 9. Fenced lease renewal and release for retry.
 * 10. Crash-exhausted stranded notification recovery.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  claimNotification,
  finalizeNotification,
  renewNotificationLease,
  releaseClaimForRetry,
  recoverStrandedNotifications,
  generateNotificationClaimToken,
  ClaimedNotificationRow,
} from '../../modules/notifications/notification.claim.js';

describe('Notification Atomic Claiming & Fencing Engine (Phase 2.2B)', () => {
  const teamId = 'team-claim-001';
  const notificationId = 'notif-claim-abc-123';
  const baseTime = new Date('2026-11-15T12:00:00.000Z');

  let mockDbRow: ClaimedNotificationRow;

  beforeEach(() => {
    mockDbRow = {
      id: notificationId,
      teamId,
      recipientUserId: 'user-recipient-1',
      category: 'SHIFTS',
      type: 'SHIFT_ASSIGNED',
      urgent: false,
      dedupeKey: 'shift_assigned:team-claim-001:shift-1:user-1',
      status: 'PENDING',
      scheduledFor: null,
      sentAt: null,
      attempts: 0,
      claimedBy: null,
      leaseExpiresAt: null,
      expoTicketIds: null,
      payload: { shiftId: 'shift-1' },
      error: null,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
  });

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

          // Check ID, teamId, attempts
          if (mockDbRow.id !== targetId || mockDbRow.teamId !== targetTeamId) {
            return [];
          }
          if (mockDbRow.attempts >= maxAttempts) {
            return [];
          }

          // Check eligibility condition:
          // PENDING or (SCHEDULED and scheduledFor <= now) or (PROCESSING and leaseExpiresAt <= now)
          const isPending = mockDbRow.status === 'PENDING';
          const isDueScheduled =
            mockDbRow.status === 'SCHEDULED' &&
            (!mockDbRow.scheduledFor || mockDbRow.scheduledFor.getTime() <= now.getTime());
          const isExpiredProcessing =
            mockDbRow.status === 'PROCESSING' &&
            mockDbRow.leaseExpiresAt !== null &&
            mockDbRow.leaseExpiresAt.getTime() <= now.getTime();

          if (!isPending && !isDueScheduled && !isExpiredProcessing) {
            return []; // Active lease held, already sent, or scheduled in future
          }

          // Perform atomic update in mock DB
          mockDbRow.status = 'PROCESSING';
          mockDbRow.claimedBy = claimToken;
          mockDbRow.leaseExpiresAt = effectiveLease;
          mockDbRow.attempts += 1;
          mockDbRow.updatedAt = now;

          return [{ ...mockDbRow }];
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
            if (
              mockDbRow.status === 'PROCESSING' &&
              mockDbRow.leaseExpiresAt !== null &&
              mockDbRow.leaseExpiresAt.getTime() <= now.getTime() &&
              mockDbRow.attempts >= maxAttempts
            ) {
              mockDbRow.status = 'FAILED';
              mockDbRow.error = 'MAX_ATTEMPTS_EXHAUSTED';
              mockDbRow.claimedBy = null;
              mockDbRow.leaseExpiresAt = null;
              mockDbRow.updatedAt = now;
              return 1;
            }
            return 0;
          }

          // Unleased max-attempts dead-letter
          if (queryText.includes('Maximum delivery attempts reached')) {
            mockDbRow.status = 'FAILED';
            mockDbRow.error = 'MAX_ATTEMPTS_EXHAUSTED: Maximum delivery attempts reached';
            mockDbRow.claimedBy = null;
            mockDbRow.leaseExpiresAt = null;
            return 1;
          }

          // Release claim for retry query (SET "status" = 'PENDING')
          if (queryText.includes('"status" = \'PENDING\'')) {
            const error = values[0];
            const nowSet = values[1];
            const id = values[2];
            const tId = values[3];
            const token = values[4];
            const nowWhere = values[5];
            const now = (nowWhere ?? nowSet) ?? new Date();

            if (
              mockDbRow.id === id &&
              mockDbRow.teamId === tId &&
              mockDbRow.status === 'PROCESSING' &&
              mockDbRow.claimedBy === token &&
              mockDbRow.leaseExpiresAt !== null &&
              mockDbRow.leaseExpiresAt.getTime() > now.getTime()
            ) {
              mockDbRow.status = 'PENDING';
              mockDbRow.claimedBy = null;
              mockDbRow.leaseExpiresAt = null;
              mockDbRow.error = error;
              mockDbRow.updatedAt = now;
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

            if (
              mockDbRow.id === id &&
              mockDbRow.teamId === tId &&
              mockDbRow.status === 'PROCESSING' &&
              mockDbRow.claimedBy === token &&
              mockDbRow.leaseExpiresAt !== null &&
              mockDbRow.leaseExpiresAt.getTime() > now.getTime()
            ) {
              mockDbRow.leaseExpiresAt = effectiveLease;
              mockDbRow.updatedAt = now;
              return 1;
            }
            return 0;
          }

          // Finalize query (SET "status" = ?)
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

            if (
              mockDbRow.id === id &&
              mockDbRow.teamId === tId &&
              mockDbRow.status === 'PROCESSING' &&
              mockDbRow.claimedBy === token &&
              mockDbRow.leaseExpiresAt !== null &&
              mockDbRow.leaseExpiresAt.getTime() > now.getTime()
            ) {
              mockDbRow.status = newStatus;
              mockDbRow.claimedBy = null;
              mockDbRow.leaseExpiresAt = null;
              mockDbRow.sentAt = sentAt;
              mockDbRow.scheduledFor = scheduledFor;
              mockDbRow.expoTicketIds = expoTicketIds;
              mockDbRow.error = error;
              mockDbRow.updatedAt = now;
              return 1;
            }
            return 0;
          }
        }

        return 0;
      }),

      notificationLog: {
        findUnique: vi.fn(async () => {
          return {
            teamId: mockDbRow.teamId,
            status: mockDbRow.status,
            attempts: mockDbRow.attempts,
            scheduledFor: mockDbRow.scheduledFor,
            leaseExpiresAt: mockDbRow.leaseExpiresAt,
          };
        }),
      },
    };
  }

  describe('Claim Token Generation', () => {
    it('generates unique tokens bounded within VARCHAR(64)', () => {
      const token1 = generateNotificationClaimToken('worker-1');
      const token2 = generateNotificationClaimToken('worker-2');

      expect(token1).not.toBe(token2);
      expect(token1.length).toBeLessThanOrEqual(64);
      expect(token2.length).toBeLessThanOrEqual(64);
      expect(token1).toMatch(/^worker-1_[0-9a-f]{24}_[0-9a-z]+$/);
    });
  });

  describe('Atomic Claiming', () => {
    it('successfully claims a PENDING notification', async () => {
      const client = createMockShardClient();

      const result = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-a',
        leaseDurationSeconds: 30,
        now: baseTime,
      });

      expect(result.claimed).toBe(true);
      expect(result.claimToken).toBeDefined();
      expect(result.notification?.status).toBe('PROCESSING');
      expect(result.notification?.attempts).toBe(1);
      expect(result.notification?.claimedBy).toBe(result.claimToken);
      expect(result.notification?.leaseExpiresAt).toEqual(new Date(baseTime.getTime() + 30000));
    });

    it('rejects concurrent claim when an active lease is held', async () => {
      const client = createMockShardClient();

      // First worker claims
      const firstClaim = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        leaseDurationSeconds: 30,
        now: baseTime,
      });
      expect(firstClaim.claimed).toBe(true);

      // Second worker attempts claim 10 seconds later while lease is active
      const secondTime = new Date(baseTime.getTime() + 10000);
      const secondClaim = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-2',
        leaseDurationSeconds: 30,
        now: secondTime,
      });

      expect(secondClaim.claimed).toBe(false);
      expect(secondClaim.reason).toBe('ACTIVE_LEASE_HELD');
      expect(mockDbRow.claimedBy).toBe(firstClaim.claimToken);
      expect(mockDbRow.attempts).toBe(1);
    });

    it('allows reclaim of an expired lease by another worker', async () => {
      const client = createMockShardClient();

      // Worker 1 claims with 30s lease
      const claim1 = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        leaseDurationSeconds: 30,
        now: baseTime,
      });
      expect(claim1.claimed).toBe(true);
      expect(claim1.notification?.attempts).toBe(1);

      // Time advances by 35s (lease expired)
      const expiredTime = new Date(baseTime.getTime() + 35000);
      const claim2 = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-2',
        leaseDurationSeconds: 30,
        now: expiredTime,
      });

      expect(claim2.claimed).toBe(true);
      expect(claim2.claimToken).not.toBe(claim1.claimToken);
      expect(claim2.notification?.claimedBy).toBe(claim2.claimToken);
      expect(claim2.notification?.attempts).toBe(2);
    });

    it('rejects claim when max attempts are exhausted', async () => {
      const client = createMockShardClient();
      mockDbRow.attempts = 5;

      const result = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        maxAttempts: 5,
        now: baseTime,
      });

      expect(result.claimed).toBe(false);
      expect(result.reason).toBe('MAX_ATTEMPTS_EXHAUSTED');
    });

    it('enforces shard and team boundary (rejects mismatched teamId)', async () => {
      const client = createMockShardClient();

      const result = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId: 'wrong-team-999',
        workerId: 'worker-1',
        now: baseTime,
      });

      expect(result.claimed).toBe(false);
      expect(result.reason).toBe('SHARD_OR_TEAM_MISMATCH');
    });

    it('rejects claim for SCHEDULED notification before scheduled release time', async () => {
      const client = createMockShardClient();
      mockDbRow.status = 'SCHEDULED';
      mockDbRow.scheduledFor = new Date(baseTime.getTime() + 60000); // 1 minute in future

      const result = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        now: baseTime,
      });

      expect(result.claimed).toBe(false);
      expect(result.reason).toBe('SCHEDULED_IN_FUTURE');
    });

    it('claims a SCHEDULED notification whose release time has passed', async () => {
      const client = createMockShardClient();
      mockDbRow.status = 'SCHEDULED';
      mockDbRow.scheduledFor = new Date(baseTime.getTime() - 5000); // 5 seconds in past

      const result = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        now: baseTime,
      });

      expect(result.claimed).toBe(true);
      expect(result.notification?.status).toBe('PROCESSING');
      expect(result.notification?.attempts).toBe(1);
    });
  });

  describe('Fenced Finalization & Lease Management', () => {
    it('successfully finalizes to SENT with matching token and unexpired lease', async () => {
      const client = createMockShardClient();

      const claim = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        leaseDurationSeconds: 30,
        now: baseTime,
      });

      const finalizeSuccess = await finalizeNotification(client, {
        id: notificationId,
        teamId,
        claimToken: claim.claimToken!,
        status: 'SENT',
        sentAt: new Date(baseTime.getTime() + 5000),
        expoTicketIds: ['ticket-123', 'ticket-456'],
        now: new Date(baseTime.getTime() + 5000),
      });

      expect(finalizeSuccess).toBe(true);
      expect(mockDbRow.status).toBe('SENT');
      expect(mockDbRow.claimedBy).toBeNull();
      expect(mockDbRow.leaseExpiresAt).toBeNull();
      expect(mockDbRow.expoTicketIds).toEqual(['ticket-123', 'ticket-456']);
    });

    it('rejects finalization when claim token does not match (ownership mismatch)', async () => {
      const client = createMockShardClient();

      await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        leaseDurationSeconds: 30,
        now: baseTime,
      });

      const finalizeResult = await finalizeNotification(client, {
        id: notificationId,
        teamId,
        claimToken: 'wrong-worker-token-xyz',
        status: 'SENT',
        now: new Date(baseTime.getTime() + 5000),
      });

      expect(finalizeResult).toBe(false);
      expect(mockDbRow.status).toBe('PROCESSING'); // Status unchanged
    });

    it('rejects finalization when lease has expired', async () => {
      const client = createMockShardClient();

      const claim = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        leaseDurationSeconds: 30,
        now: baseTime,
      });

      // Attempt to finalize after 35 seconds (lease expired)
      const finalizeResult = await finalizeNotification(client, {
        id: notificationId,
        teamId,
        claimToken: claim.claimToken!,
        status: 'SENT',
        now: new Date(baseTime.getTime() + 35000),
      });

      expect(finalizeResult).toBe(false);
      expect(mockDbRow.status).toBe('PROCESSING');
    });

    it('renews lease when held by current worker before expiry', async () => {
      const client = createMockShardClient();

      const claim = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        leaseDurationSeconds: 30,
        now: baseTime,
      });

      const renewed = await renewNotificationLease(client, {
        id: notificationId,
        teamId,
        claimToken: claim.claimToken!,
        leaseDurationSeconds: 30,
        now: new Date(baseTime.getTime() + 15000),
      });

      expect(renewed).toBe(true);
      expect(mockDbRow.leaseExpiresAt).toEqual(new Date(baseTime.getTime() + 45000));
    });

    it('releases claim back to PENDING for retry on transient failure', async () => {
      const client = createMockShardClient();

      const claim = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-1',
        leaseDurationSeconds: 30,
        now: baseTime,
      });

      const released = await releaseClaimForRetry(client, {
        id: notificationId,
        teamId,
        claimToken: claim.claimToken!,
        error: 'HTTP 429 Rate limited',
        now: new Date(baseTime.getTime() + 5000),
      });

      expect(released).toBe(true);
      expect(mockDbRow.status).toBe('PENDING');
      expect(mockDbRow.claimedBy).toBeNull();
      expect(mockDbRow.leaseExpiresAt).toBeNull();
      expect(mockDbRow.attempts).toBe(1); // Attempts preserved
      expect(mockDbRow.error).toBe('HTTP 429 Rate limited');
    });

    it('dead-letters crash-exhausted notifications stuck in PROCESSING', async () => {
      const client = createMockShardClient();

      // Set row in PROCESSING with expired lease and max attempts
      mockDbRow.status = 'PROCESSING';
      mockDbRow.claimedBy = 'crashed-worker-token';
      mockDbRow.leaseExpiresAt = new Date(baseTime.getTime() - 10000);
      mockDbRow.attempts = 5;

      const recovered = await recoverStrandedNotifications(client, {
        maxAttempts: 5,
        now: baseTime,
      });

      expect(recovered).toBe(1);
      expect(mockDbRow.status).toBe('FAILED');
      expect(mockDbRow.claimedBy).toBeNull();
      expect(mockDbRow.leaseExpiresAt).toBeNull();
    });

    it('rejects finalization when row status is not PROCESSING (Finding 4)', async () => {
      const client = createMockShardClient();
      mockDbRow.status = 'SENT';
      mockDbRow.claimedBy = 'worker-token';
      mockDbRow.leaseExpiresAt = new Date(baseTime.getTime() + 30000);

      const success = await finalizeNotification(client, {
        id: notificationId,
        teamId,
        claimToken: 'worker-token',
        status: 'SENT',
        now: baseTime,
      });

      expect(success).toBe(false);
      expect(mockDbRow.status).toBe('SENT');
    });

    it('rejects lease renewal when row status is not PROCESSING (Finding 4)', async () => {
      const client = createMockShardClient();
      mockDbRow.status = 'PENDING';
      mockDbRow.claimedBy = 'worker-token';
      mockDbRow.leaseExpiresAt = new Date(baseTime.getTime() + 30000);

      const renewed = await renewNotificationLease(client, {
        id: notificationId,
        teamId,
        claimToken: 'worker-token',
        now: baseTime,
      });

      expect(renewed).toBe(false);
    });

    it('rejects release for retry when row status is not PROCESSING (Finding 4)', async () => {
      const client = createMockShardClient();
      mockDbRow.status = 'FAILED';
      mockDbRow.claimedBy = 'worker-token';
      mockDbRow.leaseExpiresAt = new Date(baseTime.getTime() + 30000);

      const released = await releaseClaimForRetry(client, {
        id: notificationId,
        teamId,
        claimToken: 'worker-token',
        error: 'retry error',
        now: baseTime,
      });

      expect(released).toBe(false);
    });

    it('supports PostgreSQL NOW() fallback when now parameter is omitted (Finding 5)', async () => {
      const client = createMockShardClient();

      const claim = await claimNotification(client, {
        notificationLogId: notificationId,
        teamId,
        workerId: 'worker-prod',
        // now is intentionally omitted
      });

      expect(claim.claimed).toBe(true);
      expect(claim.claimToken).toBeDefined();

      const renewed = await renewNotificationLease(client, {
        id: notificationId,
        teamId,
        claimToken: claim.claimToken!,
        // now is intentionally omitted
      });
      expect(renewed).toBe(true);

      const finalized = await finalizeNotification(client, {
        id: notificationId,
        teamId,
        claimToken: claim.claimToken!,
        status: 'SENT',
        // now is intentionally omitted
      });
      expect(finalized).toBe(true);
    });
  });
});
