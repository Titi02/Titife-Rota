/**
 * Unit Tests: Notification Core Service, Recipient Resolution & Transaction Safety (Phase 1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.3 (Events & Recipients), Section 6.8 (Idempotency Map)
 * - PRD FR-117: 2-hour urgency rule & earliest-normal-delivery quiet-hours bypass
 * - PRD Section 6.3: "The actor never receives a notification about their own action."
 * - Phase 1 Correctness Audit: AUDIT-01 (PostgreSQL Transaction Safety) & AUDIT-02 (Shift Creation Urgency)
 *
 * Note: Written according to Phase 1 authorization; not executed.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  NotificationService,
  isShiftNoticeUrgentByEarliestDelivery,
} from '../../modules/notifications/notification.service.js';

describe('NotificationService Core & Recipient Resolution (Phase 1)', () => {
  let service: NotificationService;
  let mockTx: any;
  let createdLogs: any[];

  // Base fixed time: 2026-11-15 10:00:00 UTC
  const fixedNow = new Date('2026-11-15T10:00:00.000Z');

  beforeEach(() => {
    createdLogs = [];
    mockTx = {
      $queryRaw: vi.fn(async (strings: TemplateStringsArray | string[], ...values: any[]) => {
        // Tagged template string handling: reconstruct SQL command
        const rawSql = typeof strings === 'string' ? strings : strings.join('?');

        if (rawSql.includes('INSERT INTO "NotificationLog"')) {
          // Values passed: [id, teamId, recipientUserId, category, type, urgent, dedupeKey, scheduledFor, payloadJson]
          const [id, teamId, recipientUserId, category, type, urgent, dedupeKey, scheduledFor, payloadJson] = values;
          const existing = createdLogs.find((r) => r.dedupeKey === dedupeKey);
          if (existing) {
            // PostgreSQL ON CONFLICT ("dedupeKey") DO NOTHING: 0 rows returned
            return [];
          }
          const record = {
            id: id || `log-${createdLogs.length + 1}`,
            teamId,
            recipientUserId,
            category,
            type,
            urgent,
            dedupeKey,
            status: 'PENDING',
            scheduledFor: scheduledFor ?? null,
            sentAt: null,
            attempts: 0,
            expoTicketIds: [],
            payload: typeof payloadJson === 'string' ? JSON.parse(payloadJson) : payloadJson,
            error: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          createdLogs.push(record);
          return [record]; // RETURNING *
        }

        if (rawSql.includes('SELECT * FROM "NotificationLog"')) {
          const dedupeKey = values[0];
          const found = createdLogs.find((r) => r.dedupeKey === dedupeKey);
          return found ? [found] : [];
        }

        return [];
      }),
      notificationLog: {
        findUnique: vi.fn(async ({ where }: any) => {
          return createdLogs.find((r) => r.dedupeKey === where.dedupeKey) || null;
        }),
      },
      membership: {
        findMany: vi.fn(async () => [
          { userId: 'manager-1' },
          { userId: 'manager-2' },
          { userId: 'owner-1' },
        ]),
      },
    };

    service = new NotificationService({
      now: () => fixedNow,
    });
  });

  describe('Shift Creation Notifications (PRD Section 6.3 & FR-117 Reconciliation)', () => {
    it('creates non-urgent SHIFT_ASSIGNED intent when shift starts outside 2-hour window (AUDIT-02)', async () => {
      // Shift starts at 15:00 UTC (5 hours away from 10:00 UTC -> Non-urgent baseline)
      const shift = {
        id: 'shift-100',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T15:00:00.000Z'),
        endsAt: new Date('2026-11-15T23:00:00.000Z'),
        title: 'Closing Barista Shift',
        version: 1,
      };

      const result = await service.recordShiftCreated(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      expect(result).not.toBeNull();
      expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);

      const created = createdLogs[0];
      expect(created.teamId).toBe('team-cafe');
      expect(created.recipientUserId).toBe('user-barista');
      expect(created.category).toBe('SHIFTS');
      expect(created.type).toBe('SHIFT_ASSIGNED');
      expect(created.urgent).toBe(false); // Outside 2-hour threshold
      expect(created.dedupeKey).toBe('shift:assigned:shift-100:user-barista');
      expect(created.status).toBe('PENDING');
      expect(created.payload.shiftId).toBe('shift-100');
      expect(created.payload.actorName).toBe('Tunde Manager');
    });

    it('creates URGENT SHIFT_ASSIGNED intent when shift starts within 2 hours (FR-117 / AUDIT-02)', async () => {
      // Emergency shift starting in 45 minutes (10:45 UTC vs 10:00 UTC)
      const shift = {
        id: 'shift-emergency',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T10:45:00.000Z'),
        endsAt: new Date('2026-11-15T16:00:00.000Z'),
        title: 'Immediate Barista Coverage',
        version: 1,
      };

      const result = await service.recordShiftCreated(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      expect(result).not.toBeNull();
      const created = createdLogs[0];
      expect(created.recipientUserId).toBe('user-barista');
      expect(created.type).toBe('SHIFT_ASSIGNED');
      expect(created.urgent).toBe(true); // Must be urgent under FR-117
      expect(created.payload.urgent).toBe(true);
      expect(created.dedupeKey).toBe('shift:assigned:shift-emergency:user-barista');
    });

    it('suppresses notification when actor assigns shift to THEMSELVES (Self-Action Rule)', async () => {
      const shift = {
        id: 'shift-self',
        assigneeUserId: 'user-manager', // Self-assigned
        startsAt: new Date('2026-11-15T15:00:00.000Z'),
        endsAt: new Date('2026-11-15T23:00:00.000Z'),
        title: 'Manager Coverage',
      };

      const result = await service.recordShiftCreated(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      expect(result).toBeNull();
      expect(mockTx.$queryRaw).not.toHaveBeenCalled();
      expect(createdLogs.length).toBe(0);
    });
  });

  describe('PRD FR-117 Earliest-Normal-Delivery Evaluation Helper', () => {
    it('identifies shift notice as urgent when shiftStart < earliestNormalDelivery + 2h', () => {
      // Quiet hours end at 07:00 AM (earliest normal delivery).
      // A shift starting at 08:30 AM is less than 07:00 + 2h (09:00 AM).
      // Delaying delivery past quiet hours would leave the recipient with only 90 minutes notice.
      const earliestDelivery = new Date('2026-11-16T07:00:00.000Z');
      const shiftStartsAt = new Date('2026-11-16T08:30:00.000Z');

      expect(isShiftNoticeUrgentByEarliestDelivery(shiftStartsAt, earliestDelivery)).toBe(true);
    });

    it('identifies shift notice as non-urgent when shiftStart >= earliestNormalDelivery + 2h', () => {
      // Quiet hours end at 07:00 AM. Shift starts at 10:00 AM (3 hours notice after quiet hours).
      const earliestDelivery = new Date('2026-11-16T07:00:00.000Z');
      const shiftStartsAt = new Date('2026-11-16T10:00:00.000Z');

      expect(isShiftNoticeUrgentByEarliestDelivery(shiftStartsAt, earliestDelivery)).toBe(false);
    });
  });

  describe('PostgreSQL Concurrency, Deduplication & Transaction Safety (AUDIT-01)', () => {
    it('creates notification intent via atomic PostgreSQL ON CONFLICT DO NOTHING insert ($queryRaw)', async () => {
      const shift = {
        id: 'shift-queryraw',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T15:00:00.000Z'),
        endsAt: new Date('2026-11-15T23:00:00.000Z'),
        title: 'QueryRaw Shift',
        version: 1,
      };

      const result = await service.recordShiftCreated(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      expect(result).not.toBeNull();
      expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(createdLogs.length).toBe(1);
      expect(createdLogs[0].dedupeKey).toBe('shift:assigned:shift-queryraw:user-barista');
      expect(createdLogs[0].status).toBe('PENDING');
    });

    it('resolves duplicate collision via ON CONFLICT DO NOTHING and returns existing intent via findUnique without duplicate row', async () => {
      const shift = {
        id: 'shift-retry',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T15:00:00.000Z'),
        endsAt: new Date('2026-11-15T23:00:00.000Z'),
        title: 'Regular Shift',
        version: 1,
      };

      // First execution creates the intent
      const firstResult = await service.recordShiftCreated(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });
      expect(firstResult).not.toBeNull();
      expect(createdLogs.length).toBe(1);

      // Reset mock call counts to observe second execution
      mockTx.$queryRaw.mockClear();

      // Second identical execution (simulating network retry or concurrent replay of the same mutation)
      const secondResult = await service.recordShiftCreated(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      // Second execution calls $queryRaw (which does ON CONFLICT DO NOTHING -> 0 rows), then resolves via findUnique
      expect(mockTx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(secondResult.id).toBe(firstResult.id);
      expect(mockTx.notificationLog.findUnique).toHaveBeenCalledWith({
        where: { dedupeKey: 'shift:assigned:shift-retry:user-barista' },
      });
      // No duplicate record added to database
      expect(createdLogs.length).toBe(1);
    });

    it('preserves existing notification status, timestamps, attempts, expoTicketIds, and payload on duplicate conflict', async () => {
      const dedupeKey = 'shift:assigned:shift-processed:user-barista';
      const sentTimestamp = new Date('2026-11-15T10:05:00.000Z');
      const existingSentLog = {
        id: 'log-sent-123',
        teamId: 'team-cafe',
        recipientUserId: 'user-barista',
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: false,
        dedupeKey,
        status: 'SENT',
        scheduledFor: null,
        sentAt: sentTimestamp,
        attempts: 1,
        expoTicketIds: ['ticket-xyz'],
        payload: { original: 'payload', shiftId: 'shift-processed' },
        error: null,
        createdAt: new Date('2026-11-15T10:00:00.000Z'),
        updatedAt: sentTimestamp,
      };
      createdLogs.push(existingSentLog);

      const result = await service.createIntentInTx(mockTx, {
        teamId: 'team-cafe',
        recipientUserId: 'user-barista',
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        urgent: true, // Attempting to alter urgency
        dedupeKey,
        payload: { attempted: 'overwrite', shiftId: 'shift-processed' },
      });

      // Status, delivery timestamps, attempts, ticket IDs, and payload must remain 100% untouched
      expect(result.id).toBe('log-sent-123');
      expect(result.status).toBe('SENT');
      expect(result.sentAt).toEqual(sentTimestamp);
      expect(result.attempts).toBe(1);
      expect(result.expoTicketIds).toEqual(['ticket-xyz']);
      expect(result.payload).toEqual({ original: 'payload', shiftId: 'shift-processed' });
      expect(result.urgent).toBe(false); // Unaltered

      // Ensure createdLogs table on shard has exactly 1 entry and was not mutated
      expect(createdLogs.length).toBe(1);
      expect(createdLogs[0].status).toBe('SENT');
    });

    it('preserves parent transaction health: no 23505/P2002 error thrown in transaction block, avoiding 25P02 abort', async () => {
      const shift = {
        id: 'shift-atomic',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T15:00:00.000Z'),
        endsAt: new Date('2026-11-15T23:00:00.000Z'),
      };

      // Execute duplicate within simulated interactive transaction
      await service.recordShiftCreated(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      // Second attempt inside same transaction must succeed without throwing 23505 / P2002
      await expect(
        service.recordShiftCreated(mockTx, {
          teamId: 'team-cafe',
          shift,
          actorUserId: 'user-manager',
          actorName: 'Tunde Manager',
        })
      ).resolves.not.toThrow();
    });

    it('fails explicitly if transaction client lacks required $queryRaw capability', async () => {
      const invalidTx = {
        notificationLog: {
          findUnique: vi.fn(),
        },
      };

      await expect(
        service.createIntentInTx(invalidTx, {
          teamId: 'team-cafe',
          recipientUserId: 'user-barista',
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          dedupeKey: 'shift:assigned:shift-test:user-barista',
          payload: {},
        })
      ).rejects.toThrow(
        'Transaction client lacks required $queryRaw capability for atomic notification intent creation'
      );
    });

    it('propagates unrelated database exceptions to ensure full transactional rollback', async () => {
      // Simulate real fatal database error (e.g. connection lost or table lock timeout)
      mockTx.$queryRaw = vi.fn().mockRejectedValue(new Error('Connection terminated unexpectedly'));

      await expect(
        service.recordShiftCreated(mockTx, {
          teamId: 'team-cafe',
          shift: {
            id: 'shift-fail',
            assigneeUserId: 'user-barista',
            startsAt: new Date('2026-11-15T15:00:00.000Z'),
            endsAt: new Date('2026-11-15T23:00:00.000Z'),
          },
          actorUserId: 'user-manager',
          actorName: 'Tunde Manager',
        })
      ).rejects.toThrow('Connection terminated unexpectedly');
    });
  });

  describe('Shift Update Notifications (PRD Section 6.3, FR-117)', () => {
    it('notifies assignee of updated shift and marks non-urgent when > 2 hours away', async () => {
      const shift = {
        id: 'shift-101',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T16:00:00.000Z'), // 6h away from 10:00
        endsAt: new Date('2026-11-15T22:00:00.000Z'),
        title: 'Updated Shift Time',
        version: 2,
      };

      const intents = await service.recordShiftUpdated(mockTx, {
        teamId: 'team-cafe',
        shift,
        previousAssigneeUserId: 'user-barista',
        previousStartsAt: new Date('2026-11-15T15:00:00.000Z'), // 5h away
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      expect(intents.length).toBe(1);
      const created = createdLogs[0];
      expect(created.recipientUserId).toBe('user-barista');
      expect(created.type).toBe('SHIFT_UPDATED');
      expect(created.urgent).toBe(false);
      expect(created.dedupeKey).toBe('shift:updated:shift-101:v2:user-barista');
    });

    it('marks updated shift notification as URGENT when shift starts within 2 hours (FR-117)', async () => {
      const shift = {
        id: 'shift-urgent',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T11:30:00.000Z'), // 90 min away (< 2h)
        endsAt: new Date('2026-11-15T17:00:00.000Z'),
        version: 3,
      };

      const intents = await service.recordShiftUpdated(mockTx, {
        teamId: 'team-cafe',
        shift,
        previousAssigneeUserId: 'user-barista',
        previousStartsAt: new Date('2026-11-15T14:00:00.000Z'), // previously 4h away
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      expect(intents.length).toBe(1);
      const created = createdLogs[0];
      expect(created.urgent).toBe(true);
      expect(created.payload.urgent).toBe(true);
      expect(created.dedupeKey).toBe('shift:updated:shift-urgent:v3:user-barista');
    });

    it('notifies BOTH previous and new assignee when shift is reassigned', async () => {
      const shift = {
        id: 'shift-reassign',
        assigneeUserId: 'user-kemi-new',
        startsAt: new Date('2026-11-15T18:00:00.000Z'),
        endsAt: new Date('2026-11-15T23:00:00.000Z'),
        version: 4,
      };

      const intents = await service.recordShiftUpdated(mockTx, {
        teamId: 'team-cafe',
        shift,
        previousAssigneeUserId: 'user-tunde-old',
        previousStartsAt: new Date('2026-11-15T18:00:00.000Z'),
        actorUserId: 'user-manager',
        actorName: 'Ngozi Owner',
      });

      expect(intents.length).toBe(2);
      const recipients = intents.map((i) => i.recipientUserId);
      expect(recipients).toContain('user-tunde-old');
      expect(recipients).toContain('user-kemi-new');

      expect(intents[0].dedupeKey).toBe('shift:updated:shift-reassign:v4:user-tunde-old');
      expect(intents[1].dedupeKey).toBe('shift:updated:shift-reassign:v4:user-kemi-new');
      expect(intents[0].payload.isReassigned).toBe(true);
    });

    it('excludes actor when actor is one of the parties in a reassigned shift', async () => {
      const shift = {
        id: 'shift-reassign-actor',
        assigneeUserId: 'user-manager', // Manager assigned to themselves
        startsAt: new Date('2026-11-15T18:00:00.000Z'),
        endsAt: new Date('2026-11-15T23:00:00.000Z'),
        version: 5,
      };

      const intents = await service.recordShiftUpdated(mockTx, {
        teamId: 'team-cafe',
        shift,
        previousAssigneeUserId: 'user-barista',
        previousStartsAt: new Date('2026-11-15T18:00:00.000Z'),
        actorUserId: 'user-manager', // Actor is new assignee
        actorName: 'Tunde Manager',
      });

      // Only previous assignee should be notified; actor is excluded
      expect(intents.length).toBe(1);
      expect(intents[0].recipientUserId).toBe('user-barista');
    });
  });

  describe('Shift Deletion Notifications (PRD Section 6.3)', () => {
    it('notifies assignee of deleted shift with urgency evaluation', async () => {
      const shift = {
        id: 'shift-deleted-soon',
        assigneeUserId: 'user-barista',
        startsAt: new Date('2026-11-15T11:00:00.000Z'), // starts in 1 hour (<2h -> urgent)
        endsAt: new Date('2026-11-15T17:00:00.000Z'),
        version: 2,
      };

      const result = await service.recordShiftDeleted(mockTx, {
        teamId: 'team-cafe',
        shift,
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
      });

      expect(result).not.toBeNull();
      const created = createdLogs[0];
      expect(created.recipientUserId).toBe('user-barista');
      expect(created.type).toBe('SHIFT_DELETED');
      expect(created.urgent).toBe(true);
      expect(created.dedupeKey).toBe('shift:deleted:shift-deleted-soon:v2:user-barista');
    });
  });

  describe('Swap Request & Approval Workflow Notifications (PRD Section 6.3)', () => {
    it('notifies target colleague when swap is requested', async () => {
      const swap = {
        id: 'swap-1',
        shiftId: 'shift-55',
        requesterUserId: 'user-kemi',
        targetUserId: 'user-chidi',
        shiftStartsAt: new Date('2026-11-16T10:00:00.000Z'),
        shiftEndsAt: new Date('2026-11-16T18:00:00.000Z'),
        version: 1,
      };

      const result = await service.recordSwapRequested(mockTx, {
        teamId: 'team-cafe',
        swap,
        actorUserId: 'user-kemi',
        actorName: 'Kemi Requester',
      });

      expect(result).not.toBeNull();
      const created = createdLogs[0];
      expect(created.recipientUserId).toBe('user-chidi');
      expect(created.category).toBe('SWAPS');
      expect(created.type).toBe('SWAP_REQUESTED');
      expect(created.urgent).toBe(false);
      expect(created.dedupeKey).toBe('swap:requested:swap-1:user-chidi');
    });

    it('notifies eligible approvers (excluding requester & target) when colleague ACCEPTS', async () => {
      const swap = {
        id: 'swap-2',
        shiftId: 'shift-55',
        requesterUserId: 'user-kemi',
        targetUserId: 'user-chidi',
        version: 2,
      };

      const intents = await service.recordSwapColleagueResponse(mockTx, {
        teamId: 'team-cafe',
        swap,
        decision: 'ACCEPT',
        actorUserId: 'user-chidi', // Colleague who accepted
        actorName: 'Chidi Colleague',
        eligibleApproverUserIds: ['user-manager-1', 'user-owner'],
      });

      expect(intents.length).toBe(2);
      expect(createdLogs.map((l) => l.recipientUserId)).toEqual(['user-manager-1', 'user-owner']);
      expect(createdLogs[0].type).toBe('SWAP_ACCEPTED');
      expect(createdLogs[0].dedupeKey).toBe('swap:accepted:swap-2:v2:user-manager-1');
    });

    it('notifies requester when target colleague DECLINES swap request', async () => {
      const swap = {
        id: 'swap-3',
        shiftId: 'shift-55',
        requesterUserId: 'user-kemi',
        targetUserId: 'user-chidi',
        version: 2,
      };

      const intents = await service.recordSwapColleagueResponse(mockTx, {
        teamId: 'team-cafe',
        swap,
        decision: 'DECLINE',
        actorUserId: 'user-chidi',
        actorName: 'Chidi Colleague',
      });

      expect(intents.length).toBe(1);
      const created = createdLogs[0];
      expect(created.recipientUserId).toBe('user-kemi');
      expect(created.type).toBe('SWAP_DECLINED');
      expect(created.dedupeKey).toBe('swap:declined:swap-3:v2:user-kemi');
    });

    it('notifies BOTH requester and target when manager APPROVES swap', async () => {
      const swap = {
        id: 'swap-4',
        shiftId: 'shift-55',
        requesterUserId: 'user-kemi',
        targetUserId: 'user-chidi',
        version: 3,
      };

      const intents = await service.recordSwapManagerDecision(mockTx, {
        teamId: 'team-cafe',
        swap,
        decision: 'APPROVE',
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
        reason: 'Shift swap approved for scheduling balance',
      });

      expect(intents.length).toBe(2);
      const recipients = createdLogs.map((l) => l.recipientUserId);
      expect(recipients).toContain('user-kemi');
      expect(recipients).toContain('user-chidi');
      expect(createdLogs[0].type).toBe('SWAP_APPROVED');
      expect(createdLogs[0].dedupeKey).toBe('swap:decided:swap-4:v3:approve:user-kemi');
      expect(createdLogs[1].dedupeKey).toBe('swap:decided:swap-4:v3:approve:user-chidi');
    });

    it('notifies BOTH requester and target when manager REJECTS swap', async () => {
      const swap = {
        id: 'swap-5',
        shiftId: 'shift-55',
        requesterUserId: 'user-kemi',
        targetUserId: 'user-chidi',
        version: 3,
      };

      const intents = await service.recordSwapManagerDecision(mockTx, {
        teamId: 'team-cafe',
        swap,
        decision: 'REJECT',
        actorUserId: 'user-manager',
        actorName: 'Tunde Manager',
        reason: 'Overtime limits exceeded',
      });

      expect(intents.length).toBe(2);
      expect(createdLogs[0].type).toBe('SWAP_REJECTED');
      expect(createdLogs[0].dedupeKey).toBe('swap:decided:swap-5:v3:reject:user-kemi');
      expect(createdLogs[1].dedupeKey).toBe('swap:decided:swap-5:v3:reject:user-chidi');
    });

    it('notifies parties when swap is CANCELLED and marks urgent if shift starts < 2h', async () => {
      const swap = {
        id: 'swap-6',
        shiftId: 'shift-imminent',
        requesterUserId: 'user-kemi',
        targetUserId: 'user-chidi',
        version: 2,
      };

      // Shift starts in 45 minutes (<2h)
      const shiftStartsAt = new Date('2026-11-15T10:45:00.000Z');

      const intents = await service.recordSwapCancelled(mockTx, {
        teamId: 'team-cafe',
        swap,
        shiftStartsAt,
        actorUserId: 'user-kemi', // Requester cancelled
        actorName: 'Kemi Requester',
        reason: 'Cancelled by requester',
      });

      // Actor (kemi) is excluded; target colleague (chidi) is notified
      expect(intents.length).toBe(1);
      const created = createdLogs[0];
      expect(created.recipientUserId).toBe('user-chidi');
      expect(created.type).toBe('SWAP_CANCELLED');
      expect(created.urgent).toBe(true);
      expect(created.dedupeKey).toBe('swap:cancelled:swap-6:v2:user-chidi');
    });
  });
});
