import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { toApiRole } from '@rota/shared';
import { ActivityCache, defaultActivityCache } from '../activity/activity.cache.js';
import { CacheService, getDefaultCacheService } from '../../infra/redis/cache.service.js';
import {
  ShiftError,
  ShiftNotFoundError,
  ShiftOverlapError,
  ShiftStaleVersionError,
  ShiftValidationError,
  ShiftWindowTooLargeError,
} from './shift.errors.js';
import { CreateShiftInput, UpdateShiftInput } from './shift.schemas.js';
import {
  NotificationService,
  defaultNotificationService,
} from '../notifications/notification.service.js';

export interface FormattedShift {
  id: string;
  teamId: string;
  assigneeUserId: string;
  assigneeName: string;
  role?: string;
  startsAt: string;
  endsAt: string;
  title: string | null;
  notes: string | null;
  version: number;
  activeSwapStatus?: string | null;
  createdAt: string;
  updatedAt: string;
}

const ACTIVE_SWAP_STATUSES = ['PENDING_COLLEAGUE', 'PENDING_MANAGER'] as const;

export interface ShiftServiceDependencies {
  activityCache?: ActivityCache;
  notificationService?: NotificationService;
  cacheService?: CacheService;
}

export class ShiftService {
  private readonly activityCache: ActivityCache;
  private readonly notificationService: NotificationService;
  private readonly cacheService: CacheService;

  constructor(deps?: ShiftServiceDependencies) {
    this.activityCache = deps?.activityCache ?? defaultActivityCache;
    this.notificationService = deps?.notificationService ?? defaultNotificationService;
    this.cacheService = deps?.cacheService ?? getDefaultCacheService();
  }

  private formatShiftRecord(
    shift: any,
    assigneeName: string,
    assigneeRole?: string | null,
    activeSwapStatus?: string | null
  ): FormattedShift {
    return {
      id: shift.id,
      teamId: shift.teamId,
      assigneeUserId: shift.assigneeUserId,
      assigneeName,
      ...(assigneeRole ? { role: toApiRole(assigneeRole as any) } : {}),
      startsAt: shift.startsAt.toISOString(),
      endsAt: shift.endsAt.toISOString(),
      title: shift.title,
      notes: shift.notes,
      version: shift.version,
      activeSwapStatus: activeSwapStatus ?? null,
      createdAt: shift.createdAt.toISOString(),
      updatedAt: shift.updatedAt.toISOString(),
    };
  }

  private async fetchActiveSwapStatusMap(
    shardClient: ShardPrismaClient,
    teamId: string,
    shiftIds: string[]
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (
      shiftIds.length === 0 ||
      typeof (shardClient as any).swapRequest?.findMany !== 'function'
    ) {
      return map;
    }

    const swaps = await (shardClient as any).swapRequest.findMany({
      where: {
        teamId,
        shiftId: { in: shiftIds },
        status: { in: [...ACTIVE_SWAP_STATUSES] },
      },
      orderBy: { createdAt: 'desc' },
    });

    for (const swap of swaps) {
      if (!map.has(swap.shiftId)) {
        map.set(swap.shiftId, swap.status);
      }
    }

    return map;
  }
  /**
   * Fetches shifts within a calendar window for a team (PRD FR-049, Section 7.7, Section 10.1).
   * Excludes soft-deleted shifts.
   * Employs Redis cache-aside (cal:{teamId}:{calver}:{from}:{to}:{assigneeId-or-all}, TTL 120s)
   * for windows <= 14 days. Wider windows bypass cache per PRD Section 7.7.
   */
  async getCalendarShifts(
    shardClient: ShardPrismaClient,
    teamId: string,
    params: { from: string; to: string; assigneeId?: string }
  ): Promise<{ shifts: FormattedShift[]; serverTime: string }> {
    const { data: cached, version, cacheable } = await this.cacheService.getCalendarWithVersion(
      teamId,
      params
    );
    if (cached) {
      return cached;
    }
    const fromDate = new Date(params.from);
    const toDate = new Date(params.to);

    const shifts = await shardClient.shift.findMany({
      where: {
        teamId,
        deletedAt: null,
        startsAt: { lt: toDate },
        endsAt: { gt: fromDate },
        ...(params.assigneeId ? { assigneeUserId: params.assigneeId } : {}),
      },
      orderBy: { startsAt: 'asc' },
    });

    // Populate assignee display names, roles, and active swap statuses
    const shiftIds = shifts.map((s) => s.id);
    const [memberships, activeSwapsMap] = await Promise.all([
      shardClient.membership.findMany({
        where: {
          teamId,
          userId: { in: Array.from(new Set(shifts.map((s) => s.assigneeUserId))) },
        },
      }),
      this.fetchActiveSwapStatusMap(shardClient, teamId, shiftIds),
    ]);

    const memberMap = new Map(memberships.map((m) => [m.userId, m]));

    const formattedShifts: FormattedShift[] = shifts.map((shift) => {
      const member = memberMap.get(shift.assigneeUserId);
      return this.formatShiftRecord(
        shift,
        member?.displayName || 'Team Member',
        member?.role ?? null,
        activeSwapsMap.get(shift.id) ?? null
      );
    });

    const result = {
      shifts: formattedShifts,
      serverTime: new Date().toISOString(),
    };

    if (cacheable) {
      try {
        await this.cacheService.setCalendar(teamId, params, version, result);
      } catch {
        // Cache failures do not block responses
      }
    }

    return result;
  }

  /**
   * Retrieves single shift details by ID (PRD Section 10.1).
   */
  async getShiftById(
    shardClient: ShardPrismaClient,
    teamId: string,
    shiftId: string
  ): Promise<FormattedShift> {
    const shift = await shardClient.shift.findFirst({
      where: {
        id: shiftId,
        teamId,
        deletedAt: null,
      },
    });

    if (!shift) {
      throw new ShiftNotFoundError();
    }

    const [membership, activeSwapsMap] = await Promise.all([
      shardClient.membership.findUnique({
        where: {
          teamId_userId: {
            teamId,
            userId: shift.assigneeUserId,
          },
        },
      }),
      this.fetchActiveSwapStatusMap(shardClient, teamId, [shift.id]),
    ]);

    return this.formatShiftRecord(
      shift,
      membership?.displayName || 'Team Member',
      membership?.role ?? null,
      activeSwapsMap.get(shift.id) ?? null
    );
  }

  /**
   * Fetches upcoming shifts assigned to the authenticated user (PRD FR-053).
   * Up to 100 shifts over the next 60 days where endsAt >= now.
   */
  async getUpcomingShifts(
    shardClient: ShardPrismaClient,
    teamId: string,
    userId: string
  ): Promise<{ shifts: FormattedShift[]; serverTime: string }> {
    const now = new Date();
    const maxDate = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);

    const shifts = await shardClient.shift.findMany({
      where: {
        teamId,
        assigneeUserId: userId,
        deletedAt: null,
        endsAt: { gte: now },
        startsAt: { lte: maxDate },
      },
      orderBy: { startsAt: 'asc' },
      take: 100,
    });

    const [membership, activeSwapsMap] = await Promise.all([
      shardClient.membership.findUnique({
        where: {
          teamId_userId: {
            teamId,
            userId,
          },
        },
      }),
      this.fetchActiveSwapStatusMap(
        shardClient,
        teamId,
        shifts.map((s) => s.id)
      ),
    ]);

    const assigneeName = membership?.displayName || 'You';

    const formattedShifts: FormattedShift[] = shifts.map((shift) =>
      this.formatShiftRecord(
        shift,
        assigneeName,
        membership?.role ?? null,
        activeSwapsMap.get(shift.id) ?? null
      )
    );

    return {
      shifts: formattedShifts,
      serverTime: new Date().toISOString(),
    };
  }

  /**
   * Creates and publishes a shift (PRD FR-041, FR-042, FR-044, FR-048).
   * Enforces assignee team membership, overlap validation, and atomic ActivityRecord creation.
   */
  async createShift(
    shardClient: ShardPrismaClient,
    teamId: string,
    actorUserId: string,
    actorName: string,
    input: CreateShiftInput
  ): Promise<FormattedShift> {
    // 1. Verify assignee is an active member of this team (PRD FR-041)
    const assigneeMembership = await shardClient.membership.findUnique({
      where: {
        teamId_userId: {
          teamId,
          userId: input.assigneeUserId,
        },
      },
    });

    if (!assigneeMembership) {
      throw new ShiftValidationError(
        'ASSIGNEE_NOT_MEMBER',
        'Assignee is not an active member of this team (PRD Section 5.4 failure table)',
        422
      );
    }

    const startsAtDate = new Date(input.startsAt);
    const endsAtDate = new Date(input.endsAt);

    // 2. Transactional shift creation and activity logging
    const result = await shardClient.$transaction(
      async (tx: any) => {
        // Overlap check (PRD FR-044)
        const conflictingShift = await tx.shift.findFirst({
          where: {
            teamId,
            assigneeUserId: input.assigneeUserId,
            deletedAt: null,
            startsAt: { lt: endsAtDate },
            endsAt: { gt: startsAtDate },
          },
        });

        if (conflictingShift) {
          throw new ShiftOverlapError(conflictingShift.id);
        }

        // Create Shift record
        const shift = await tx.shift.create({
          data: {
            teamId,
            assigneeUserId: input.assigneeUserId,
            startsAt: startsAtDate,
            endsAt: endsAtDate,
            title: input.title ?? null,
            notes: input.notes ?? null,
            version: 1,
            createdByUserId: actorUserId,
            updatedByUserId: actorUserId,
          },
        });

        // Write ActivityRecord in the SAME database transaction (PRD FR-048, AC-SHIFT-3)
        await tx.activityRecord.create({
          data: {
            teamId,
            type: 'SHIFT_CREATED',
            actorUserId,
            actorName,
            shiftId: shift.id,
            summary: {
              shiftId: shift.id,
              assigneeUserId: shift.assigneeUserId,
              assigneeName: assigneeMembership.displayName,
              startsAt: shift.startsAt.toISOString(),
              endsAt: shift.endsAt.toISOString(),
              title: shift.title,
            },
          },
        });

        // Record NotificationLog intent in the SAME transaction (PRD Section 6.3)
        const createdIntent = await this.notificationService.recordShiftCreated(tx, {
          teamId,
          shift,
          actorUserId,
          actorName,
        });

        return {
          formatted: this.formatShiftRecord(
            shift,
            assigneeMembership.displayName,
            assigneeMembership.role,
            null
          ),
          intents: [createdIntent],
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    void this.notificationService.dispatchCommittedIntents(result.intents);

    try {
      await this.activityCache.invalidate(teamId);
      await this.cacheService.invalidateCalendar(teamId);
    } catch {
      // Invalidation failures do not fail the transaction
    }

    return result.formatted;
  }

  /**
   * Updates an existing shift with optimistic concurrency locking (PRD FR-045, FR-048).
   * Automatically cancels pending swaps on modified shift (PRD Section 5.4 Line 450).
   */
  async updateShift(
    shardClient: ShardPrismaClient,
    teamId: string,
    shiftId: string,
    actorUserId: string,
    actorName: string,
    input: UpdateShiftInput
  ): Promise<FormattedShift> {
    const result = await shardClient.$transaction(async (tx: any) => {
      const existing = await tx.shift.findFirst({
        where: {
          id: shiftId,
          teamId,
          deletedAt: null,
        },
      });

      if (!existing) {
        throw new ShiftNotFoundError();
      }

      // Optimistic concurrency version check (PRD FR-045, T-SHIFT-03)
      if (existing.version !== input.version) {
        throw new ShiftStaleVersionError();
      }

      const targetAssignee = input.assigneeUserId ?? existing.assigneeUserId;
      const targetStartsAt = input.startsAt ? new Date(input.startsAt) : existing.startsAt;
      const targetEndsAt = input.endsAt ? new Date(input.endsAt) : existing.endsAt;

      // Ensure valid time bounds
      if (targetEndsAt.getTime() <= targetStartsAt.getTime()) {
        throw new ShiftValidationError('VALIDATION_ERROR', 'endsAt must be strictly after startsAt', 400);
      }
      if (targetEndsAt.getTime() - targetStartsAt.getTime() > 24 * 60 * 60 * 1000) {
        throw new ShiftValidationError('VALIDATION_ERROR', 'Shift length cannot exceed 24 hours', 400);
      }

      // Verify assignee is an active member if assignee is changed
      let assigneeDisplayName = '';
      const membership = await tx.membership.findUnique({
        where: {
          teamId_userId: {
            teamId,
            userId: targetAssignee,
          },
        },
      });

      if (!membership) {
        throw new ShiftValidationError('ASSIGNEE_NOT_MEMBER', 'Assignee is not an active member of this team', 422);
      }
      assigneeDisplayName = membership.displayName;

      // Overlap check (excluding this shift itself)
      const conflictingShift = await tx.shift.findFirst({
        where: {
          teamId,
          assigneeUserId: targetAssignee,
          deletedAt: null,
          id: { not: shiftId },
          startsAt: { lt: targetEndsAt },
          endsAt: { gt: targetStartsAt },
        },
      });

      if (conflictingShift) {
        throw new ShiftOverlapError(conflictingShift.id);
      }

      // Perform update with bumped version
      const updated = await tx.shift.update({
        where: { id: shiftId },
        data: {
          assigneeUserId: targetAssignee,
          startsAt: targetStartsAt,
          endsAt: targetEndsAt,
          title: input.title !== undefined ? input.title : existing.title,
          notes: input.notes !== undefined ? input.notes : existing.notes,
          version: existing.version + 1,
          updatedByUserId: actorUserId,
        },
      });

      // Cancel pending swaps on this modified shift (PRD Section 5.4 Line 450, FR-077, FR-080)
      const activeSwapsToCancel =
        typeof tx.swapRequest?.findMany === 'function'
          ? await tx.swapRequest.findMany({
            where: {
              shiftId,
              status: { in: ['PENDING_COLLEAGUE', 'PENDING_MANAGER'] },
            },
          })
          : [];

      await tx.swapRequest.updateMany({
        where: {
          shiftId,
          status: { in: ['PENDING_COLLEAGUE', 'PENDING_MANAGER'] },
        },
        data: {
          status: 'CANCELLED',
          cancelReason: 'Shift modified by manager',
        },
      });

      const pendingIntents: unknown[] = [];

      for (const swap of activeSwapsToCancel) {
        await tx.activityRecord.create({
          data: {
            teamId,
            type: 'SWAP_CANCELLED',
            actorUserId,
            actorName,
            shiftId,
            swapRequestId: swap.id,
            summary: {
              swapRequestId: swap.id,
              shiftId,
              reason: 'SHIFT_CHANGED',
              cancelReason: 'Shift modified by manager',
            },
          },
        });

        // Record NotificationLog intent for cancelled swap in the SAME transaction (PRD Section 6.3)
        pendingIntents.push(
          await this.notificationService.recordSwapCancelled(tx, {
            teamId,
            swap,
            shiftStartsAt: targetStartsAt,
            actorUserId,
            actorName,
            reason: 'Shift modified by manager',
          })
        );
      }

      // Write ActivityRecord in the SAME database transaction (PRD FR-048)
      await tx.activityRecord.create({
        data: {
          teamId,
          type: 'SHIFT_UPDATED',
          actorUserId,
          actorName,
          shiftId,
          summary: {
            shiftId,
            actorName,
            previousVersion: existing.version,
            newVersion: updated.version,
            startsAt: targetStartsAt.toISOString(),
            endsAt: targetEndsAt.toISOString(),
          },
        },
      });

      // Record NotificationLog intent for updated/reassigned shift in the SAME transaction (PRD Section 6.3)
      pendingIntents.push(
        await this.notificationService.recordShiftUpdated(tx, {
          teamId,
          shift: updated,
          previousAssigneeUserId: existing.assigneeUserId,
          previousStartsAt: existing.startsAt,
          actorUserId,
          actorName,
        })
      );

      return {
        formatted: this.formatShiftRecord(
          updated,
          assigneeDisplayName,
          membership.role,
          null
        ),
        intents: pendingIntents,
      };
    });

    void this.notificationService.dispatchCommittedIntents(result.intents);

    try {
      await this.activityCache.invalidate(teamId);
      await this.cacheService.invalidateCalendar(teamId);
    } catch {
      // Invalidation failures do not fail the transaction
    }

    return result.formatted;
  }

  /**
   * Soft deletes a shift (PRD FR-046, Section 10.1).
   * Repeating delete on already deleted shift returns 404.
   */
  async deleteShift(
    shardClient: ShardPrismaClient,
    teamId: string,
    shiftId: string,
    actorUserId: string,
    actorName: string
  ): Promise<void> {
    const pendingDeleteIntents = await shardClient.$transaction(async (tx: any) => {
      const existing = await tx.shift.findFirst({
        where: {
          id: shiftId,
          teamId,
          deletedAt: null,
        },
      });

      if (!existing) {
        throw new ShiftNotFoundError('Shift not found or already deleted');
      }

      // Soft delete: sets deletedAt timestamp, bumps version
      await tx.shift.update({
        where: { id: shiftId },
        data: {
          deletedAt: new Date(),
          version: existing.version + 1,
          updatedByUserId: actorUserId,
        },
      });

      // Cancel any pending swaps on this deleted shift (PRD Section 5.4 Line 450, FR-077, FR-080)
      const activeSwapsToCancel =
        typeof tx.swapRequest?.findMany === 'function'
          ? await tx.swapRequest.findMany({
            where: {
              shiftId,
              status: { in: ['PENDING_COLLEAGUE', 'PENDING_MANAGER'] },
            },
          })
          : [];

      await tx.swapRequest.updateMany({
        where: {
          shiftId,
          status: { in: ['PENDING_COLLEAGUE', 'PENDING_MANAGER'] },
        },
        data: {
          status: 'CANCELLED',
          cancelReason: 'Shift deleted by manager',
        },
      });

      const pendingIntents: unknown[] = [];

      for (const swap of activeSwapsToCancel) {
        await tx.activityRecord.create({
          data: {
            teamId,
            type: 'SWAP_CANCELLED',
            actorUserId,
            actorName,
            shiftId,
            swapRequestId: swap.id,
            summary: {
              swapRequestId: swap.id,
              shiftId,
              reason: 'SHIFT_CHANGED',
              cancelReason: 'Shift deleted by manager',
            },
          },
        });

        // Record NotificationLog intent for cancelled swap in the SAME transaction (PRD Section 6.3)
        pendingIntents.push(
          await this.notificationService.recordSwapCancelled(tx, {
            teamId,
            swap,
            shiftStartsAt: existing.startsAt,
            actorUserId,
            actorName,
            reason: 'Shift deleted by manager',
          })
        );
      }

      // Write ActivityRecord in the SAME database transaction (PRD FR-048)
      await tx.activityRecord.create({
        data: {
          teamId,
          type: 'SHIFT_DELETED',
          actorUserId,
          actorName,
          shiftId,
          summary: {
            shiftId,
            deletedBy: actorName,
          },
        },
      });

      // Record NotificationLog intent for deleted shift in the SAME transaction (PRD Section 6.3)
      pendingIntents.push(
        await this.notificationService.recordShiftDeleted(tx, {
          teamId,
          shift: existing,
          actorUserId,
          actorName,
        })
      );

      return pendingIntents;
    });

    void this.notificationService.dispatchCommittedIntents(pendingDeleteIntents);

    try {
      await this.activityCache.invalidate(teamId);
      await this.cacheService.invalidateCalendar(teamId);
    } catch {
      // Invalidation failures do not fail the transaction
    }
  }
}

export const defaultShiftService = new ShiftService();
