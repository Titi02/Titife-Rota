import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { isValidDbRole, toApiRole, UserRole } from '@rota/shared';
import { ActivityCache, defaultActivityCache } from '../activity/activity.cache.js';
import { CacheService, getDefaultCacheService } from '../../infra/redis/cache.service.js';
import { runIdempotentInTx } from '../../lib/idempotency.js';
import { SwapError, SwapOverlapError } from './swaps.errors.js';
import { SwapStatusValue } from './swaps.schemas.js';
import {
  NotificationService,
  defaultNotificationService,
} from '../notifications/notification.service.js';

const ACTIVE_SWAP_STATUSES = ['PENDING_COLLEAGUE', 'PENDING_MANAGER'] as const;

export interface FormattedSwap {
  id: string;
  teamId: string;
  shiftId: string;
  requesterUserId: string;
  requesterName: string;
  requesterRole: UserRole | null;
  targetUserId: string;
  targetName: string;
  targetRole: UserRole | null;
  status: SwapStatusValue;
  requesterNote: string | null;
  decisionReason: string | null;
  cancelReason: string | null;
  decidedByUserId: string | null;
  decidedByName: string | null;
  targetRespondedAt: string | null;
  decidedAt: string | null;
  shiftStartsAt: string;
  shiftEndsAt: string;
  shiftTitle: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toNullableIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  return toIsoString(value);
}

function isUniqueActiveSwapError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as any).code;
  const msg = String((err as any).message || '');
  return (
    code === 'P2002' ||
    code === '23505' ||
    msg.includes('swap_one_active_per_shift') ||
    msg.includes('Unique constraint')
  );
}

function isShiftOverlapDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as any).code;
  const msg = String((err as any).message || '');
  return (
    code === '23P01' ||
    code === '40P01' ||
    code === '40001' ||
    msg.includes('23P01') ||
    msg.includes('40P01') ||
    msg.includes('violates exclusion constraint') ||
    msg.includes('shift_no_overlap') ||
    msg.includes('no_overlapping_active_shifts')
  );
}

export interface SwapsServiceDependencies {
  nowFn?: () => Date;
  activityCache?: ActivityCache;
  notificationService?: NotificationService;
  cacheService?: CacheService;
}

export class SwapsService {
  private readonly nowFn: () => Date;
  private readonly activityCache: ActivityCache;
  private readonly notificationService: NotificationService;
  private readonly cacheService: CacheService;

  constructor(deps?: SwapsServiceDependencies) {
    this.nowFn = deps?.nowFn ?? (() => new Date());
    this.activityCache = deps?.activityCache ?? defaultActivityCache;
    this.notificationService = deps?.notificationService ?? defaultNotificationService;
    this.cacheService = deps?.cacheService ?? getDefaultCacheService();
  }

  private async buildMemberLookup(
    client: any,
    teamId: string,
    userIds: string[]
  ): Promise<Map<string, { displayName: string; role: UserRole | null }>> {
    const uniqueIds = Array.from(new Set(userIds.filter(Boolean)));
    const map = new Map<string, { displayName: string; role: UserRole | null }>();
    if (uniqueIds.length === 0) return map;

    const memberships = await client.membership.findMany({
      where: {
        teamId,
        userId: { in: uniqueIds },
      },
    });

    for (const m of memberships) {
      map.set(m.userId, {
        displayName: m.displayName || 'Member',
        role: isValidDbRole(m.role) ? toApiRole(m.role) : null,
      });
    }
    return map;
  }

  private formatSwap(
    raw: any,
    memberLookup: Map<string, { displayName: string; role: UserRole | null }>
  ): FormattedSwap {
    const requester = memberLookup.get(raw.requesterUserId);
    const target = memberLookup.get(raw.targetUserId);
    const decider = raw.decidedByUserId ? memberLookup.get(raw.decidedByUserId) : undefined;

    return {
      id: raw.id,
      teamId: raw.teamId,
      shiftId: raw.shiftId,
      requesterUserId: raw.requesterUserId,
      requesterName: requester?.displayName ?? 'Former Member',
      requesterRole: requester?.role ?? null,
      targetUserId: raw.targetUserId,
      targetName: target?.displayName ?? 'Former Member',
      targetRole: target?.role ?? null,
      status: raw.status as SwapStatusValue,
      requesterNote: raw.requesterNote ?? null,
      decisionReason: raw.decisionReason ?? null,
      cancelReason: raw.cancelReason ?? null,
      decidedByUserId: raw.decidedByUserId ?? null,
      decidedByName: raw.decidedByUserId ? (decider?.displayName ?? 'Former Member') : null,
      targetRespondedAt: toNullableIsoString(raw.targetRespondedAt),
      decidedAt: toNullableIsoString(raw.decidedAt),
      shiftStartsAt: toIsoString(raw.shiftStartsAt),
      shiftEndsAt: toIsoString(raw.shiftEndsAt),
      shiftTitle: raw.shiftTitle ?? null,
      version: raw.version,
      createdAt: toIsoString(raw.createdAt),
      updatedAt: toIsoString(raw.updatedAt),
    };
  }

  private async lockSwapRow(tx: any, swapId: string): Promise<void> {
    if (typeof tx.$queryRaw === 'function') {
      await tx.$queryRaw`
        SELECT "id" FROM "SwapRequest" WHERE "id" = ${swapId} FOR UPDATE
      `;
    }
  }

  private assertShiftActiveAndFuture(shift: any, now: Date): void {
    if (!shift || shift.deletedAt !== null) {
      throw new SwapError(
        'INVALID_STATE',
        'The shift associated with this swap request is no longer active',
        409
      );
    }
    if (new Date(shift.startsAt).getTime() <= now.getTime()) {
      throw new SwapError(
        'INVALID_STATE',
        'Swap actions are not allowed once the shift start time has passed',
        409
      );
    }
  }

  private async countEligibleApprovers(
    tx: any,
    teamId: string,
    requesterUserId: string,
    targetUserId: string
  ): Promise<number> {
    const memberships = await tx.membership.findMany({
      where: { teamId },
    });
    return memberships.filter(
      (m: any) =>
        (m.role === 'OWNER' || m.role === 'MANAGER') &&
        m.userId !== requesterUserId &&
        m.userId !== targetUserId
    ).length;
  }

  /**
   * POST /v1/teams/:teamId/swaps
   * Creates a one-way takeover swap request with Idempotency-Key deduplication (FR-069..FR-074).
   */
  async createSwapRequest(
    shardClient: ShardPrismaClient,
    params: {
      teamId: string;
      shiftId: string;
      requesterUserId: string;
      actorName: string;
      targetUserId: string;
      note?: string | null;
      idempotencyKey: string;
    }
  ): Promise<{ status: number; body: { swap: FormattedSwap }; replayed: boolean }> {
    const now = this.nowFn();
    const normalizedNote =
      typeof params.note === 'string' && params.note.trim().length > 0
        ? params.note.trim()
        : null;

    const pendingSwapIntents: unknown[] = [];

    const result = await runIdempotentInTx<{ swap: FormattedSwap }>({
      shardClient,
      teamId: params.teamId,
      userId: params.requesterUserId,
      key: params.idempotencyKey,
      method: 'POST',
      path: '/swaps',
      body: {
        shiftId: params.shiftId,
        targetUserId: params.targetUserId,
        note: normalizedNote,
      },
      now,
      executeInTx: async (tx) => {
        const shift = await tx.shift.findFirst({
          where: {
            id: params.shiftId,
            teamId: params.teamId,
            deletedAt: null,
          },
        });

        if (!shift) {
          throw new SwapError('NOT_FOUND', 'Shift not found in this team', 404);
        }

        if (shift.assigneeUserId !== params.requesterUserId) {
          throw new SwapError(
            'NOT_YOUR_SHIFT',
            'You can only request a swap for a shift assigned to you',
            422
          );
        }

        if (new Date(shift.startsAt).getTime() <= now.getTime()) {
          throw new SwapError(
            'SHIFT_IN_PAST',
            'Cannot request a swap for a shift that has already started',
            422
          );
        }

        if (params.targetUserId === params.requesterUserId) {
          throw new SwapError(
            'INVALID_TARGET',
            'Target colleague must be another member of your team',
            422
          );
        }

        const targetMembership = await tx.membership.findUnique({
          where: {
            teamId_userId: {
              teamId: params.teamId,
              userId: params.targetUserId,
            },
          },
        });

        if (!targetMembership) {
          throw new SwapError(
            'INVALID_TARGET',
            'Target colleague is not an active member of this team',
            422
          );
        }

        const existingActive = await tx.swapRequest.findFirst({
          where: {
            teamId: params.teamId,
            shiftId: params.shiftId,
            status: { in: [...ACTIVE_SWAP_STATUSES] },
          },
        });

        if (existingActive) {
          throw new SwapError(
            'SWAP_ALREADY_PENDING',
            'An active swap request already exists for this shift',
            409,
            { existingSwapId: existingActive.id }
          );
        }

        const eligibleApproverCount = await this.countEligibleApprovers(
          tx,
          params.teamId,
          params.requesterUserId,
          params.targetUserId
        );

        if (eligibleApproverCount === 0) {
          throw new SwapError(
            'NO_ELIGIBLE_APPROVER',
            'No eligible Owner or Manager is available to approve this swap request',
            409
          );
        }

        const overlappingShift = await tx.shift.findFirst({
          where: {
            teamId: params.teamId,
            assigneeUserId: params.targetUserId,
            deletedAt: null,
            startsAt: { lt: shift.endsAt },
            endsAt: { gt: shift.startsAt },
          },
        });

        if (overlappingShift) {
          throw new SwapOverlapError(
            overlappingShift.id,
            'Target colleague already has an overlapping shift during this time'
          );
        }

        let created: any;
        try {
          created = await tx.swapRequest.create({
            data: {
              teamId: params.teamId,
              shiftId: shift.id,
              requesterUserId: params.requesterUserId,
              targetUserId: params.targetUserId,
              status: 'PENDING_COLLEAGUE',
              requesterNote: normalizedNote,
              shiftStartsAt: shift.startsAt,
              shiftEndsAt: shift.endsAt,
              shiftTitle: shift.title ?? null,
              version: 1,
            },
          });
        } catch (err) {
          if (isUniqueActiveSwapError(err)) {
            throw new SwapError(
              'SWAP_ALREADY_PENDING',
              'An active swap request already exists for this shift',
              409
            );
          }
          throw err;
        }

        await tx.activityRecord.create({
          data: {
            teamId: params.teamId,
            type: 'SWAP_REQUESTED',
            actorUserId: params.requesterUserId,
            actorName: params.actorName,
            shiftId: shift.id,
            swapRequestId: created.id,
            summary: {
              swapRequestId: created.id,
              shiftId: shift.id,
              targetUserId: params.targetUserId,
              targetName: targetMembership.displayName,
              startsAt: toIsoString(shift.startsAt),
              endsAt: toIsoString(shift.endsAt),
              title: shift.title ?? null,
            },
          },
        });

        // Record NotificationLog intent for swap request in the SAME transaction (PRD Section 6.3)
        pendingSwapIntents.push(
          await this.notificationService.recordSwapRequested(tx, {
            teamId: params.teamId,
            swap: created,
            shift,
            actorUserId: params.requesterUserId,
            actorName: params.actorName,
          })
        );

        const memberLookup = await this.buildMemberLookup(tx, params.teamId, [
          params.requesterUserId,
          params.targetUserId,
        ]);

        return {
          status: 201,
          body: {
            swap: this.formatSwap(created, memberLookup),
          },
        };
      },
    });

    if (pendingSwapIntents.length > 0 && !result.replayed) {
      void this.notificationService.dispatchCommittedIntents(pendingSwapIntents);
    }

    try {
      await this.activityCache.invalidate(params.teamId);
      await this.cacheService.invalidateCalendar(params.teamId);
    } catch {
      // Invalidation failures do not fail the transaction
    }

    return result;
  }

  /**
   * GET /v1/teams/:teamId/swaps
   * Lists swaps for "My swaps" (all members) or "To review" (Owner/Manager only).
   */
  async listSwaps(
    shardClient: ShardPrismaClient,
    params: {
      teamId: string;
      actorUserId: string;
      actorRole: UserRole;
      scope: 'mine' | 'review';
      status?: SwapStatusValue;
    }
  ): Promise<{ swaps: FormattedSwap[] }> {
    if (params.scope === 'review' && params.actorRole === 'Staff') {
      throw new SwapError(
        'FORBIDDEN',
        'Only workspace Owners and Managers can access the swap review queue',
        403
      );
    }

    const where: Record<string, unknown> =
      params.scope === 'mine'
        ? {
          teamId: params.teamId,
          OR: [
            { requesterUserId: params.actorUserId },
            { targetUserId: params.actorUserId },
          ],
          ...(params.status ? { status: params.status } : {}),
        }
        : {
          teamId: params.teamId,
          status: params.status ?? 'PENDING_MANAGER',
          requesterUserId: { not: params.actorUserId },
          targetUserId: { not: params.actorUserId },
        };

    const rawSwaps = await shardClient.swapRequest.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    const userIds: string[] = [];
    for (const swap of rawSwaps) {
      userIds.push(swap.requesterUserId, swap.targetUserId);
      if (swap.decidedByUserId) userIds.push(swap.decidedByUserId);
    }
    const memberLookup = await this.buildMemberLookup(shardClient, params.teamId, userIds);

    return {
      swaps: rawSwaps.map((raw) => this.formatSwap(raw, memberLookup)),
    };
  }

  /**
   * GET /v1/teams/:teamId/swaps/:swapId
   * Accessible to requester, target colleague, Owner, or Manager. Others get 404 (PRD §10.1).
   */
  async getSwapDetail(
    shardClient: ShardPrismaClient,
    params: {
      teamId: string;
      swapId: string;
      actorUserId: string;
      actorRole: UserRole;
    }
  ): Promise<{ swap: FormattedSwap }> {
    const swap = await shardClient.swapRequest.findFirst({
      where: {
        id: params.swapId,
        teamId: params.teamId,
      },
    });

    if (!swap) {
      throw new SwapError('NOT_FOUND', 'Swap request not found', 404);
    }

    const isParty =
      swap.requesterUserId === params.actorUserId || swap.targetUserId === params.actorUserId;
    if (params.actorRole === 'Staff' && !isParty) {
      throw new SwapError('NOT_FOUND', 'Swap request not found', 404);
    }

    const userIds = [swap.requesterUserId, swap.targetUserId];
    if (swap.decidedByUserId) userIds.push(swap.decidedByUserId);
    const memberLookup = await this.buildMemberLookup(shardClient, params.teamId, userIds);

    return {
      swap: this.formatSwap(swap, memberLookup),
    };
  }

  /**
   * POST /v1/teams/:teamId/swaps/:swapId/respond
   * Target colleague accepts or declines a PENDING_COLLEAGUE swap request.
   */
  async respondToSwap(
    shardClient: ShardPrismaClient,
    params: {
      teamId: string;
      swapId: string;
      actorUserId: string;
      actorName: string;
      decision: 'ACCEPT' | 'DECLINE';
    }
  ): Promise<{ swap: FormattedSwap }> {
    const now = this.nowFn();

    const result = await shardClient.$transaction(
      async (tx: any) => {
        await this.lockSwapRow(tx, params.swapId);

        const swap = await tx.swapRequest.findFirst({
          where: {
            id: params.swapId,
            teamId: params.teamId,
          },
        });

        if (!swap) {
          throw new SwapError('NOT_FOUND', 'Swap request not found', 404);
        }

        if (swap.targetUserId !== params.actorUserId) {
          throw new SwapError(
            'FORBIDDEN',
            'Only the invited colleague can respond to this swap request',
            403
          );
        }

        if (swap.status !== 'PENDING_COLLEAGUE') {
          throw new SwapError(
            'INVALID_STATE',
            `Cannot respond when swap is in status ${swap.status}`,
            409
          );
        }

        const shift = await tx.shift.findFirst({
          where: {
            id: swap.shiftId,
            teamId: params.teamId,
            deletedAt: null,
          },
        });
        this.assertShiftActiveAndFuture(shift, now);

        if (params.decision === 'ACCEPT') {
          const eligibleApproverCount = await this.countEligibleApprovers(
            tx,
            params.teamId,
            swap.requesterUserId,
            swap.targetUserId
          );
          if (eligibleApproverCount === 0) {
            throw new SwapError(
              'NO_ELIGIBLE_APPROVER',
              'No eligible Owner or Manager is available to approve this swap request',
              409
            );
          }
        }

        const nextStatus: SwapStatusValue =
          params.decision === 'ACCEPT' ? 'PENDING_MANAGER' : 'DECLINED';

        const updatedCount = await tx.swapRequest.updateMany({
          where: {
            id: swap.id,
            teamId: params.teamId,
            status: 'PENDING_COLLEAGUE',
            version: swap.version,
          },
          data: {
            status: nextStatus,
            targetRespondedAt: now,
            version: swap.version + 1,
          },
        });

        if (updatedCount.count !== 1) {
          throw new SwapError(
            'INVALID_STATE',
            'Swap request state changed concurrently; please refresh',
            409
          );
        }

        await tx.activityRecord.create({
          data: {
            teamId: params.teamId,
            type: params.decision === 'ACCEPT' ? 'SWAP_ACCEPTED' : 'SWAP_DECLINED',
            actorUserId: params.actorUserId,
            actorName: params.actorName,
            shiftId: swap.shiftId,
            swapRequestId: swap.id,
            summary: {
              swapRequestId: swap.id,
              shiftId: swap.shiftId,
              decision: params.decision,
              requesterUserId: swap.requesterUserId,
              targetUserId: swap.targetUserId,
            },
          },
        });

        const freshSwap = await tx.swapRequest.findFirst({
          where: { id: swap.id, teamId: params.teamId },
        });

        // Record NotificationLog intent for colleague response in the SAME transaction (PRD Section 6.3)
        const responseIntents = await this.notificationService.recordSwapColleagueResponse(tx, {
          teamId: params.teamId,
          swap: freshSwap,
          decision: params.decision,
          actorUserId: params.actorUserId,
          actorName: params.actorName,
        });

        const memberLookup = await this.buildMemberLookup(tx, params.teamId, [
          freshSwap.requesterUserId,
          freshSwap.targetUserId,
          ...(freshSwap.decidedByUserId ? [freshSwap.decidedByUserId] : []),
        ]);

        return { swap: this.formatSwap(freshSwap, memberLookup), intents: responseIntents };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    void this.notificationService.dispatchCommittedIntents(result.intents);

    try {
      await this.activityCache.invalidate(params.teamId);
      await this.cacheService.invalidateCalendar(params.teamId);
    } catch {
      // Invalidation failures do not fail the transaction
    }

    return { swap: result.swap };
  }

  /**
   * POST /v1/teams/:teamId/swaps/:swapId/cancel
   * Requester cancels their own PENDING_COLLEAGUE or PENDING_MANAGER swap request.
   */
  async cancelSwap(
    shardClient: ShardPrismaClient,
    params: {
      teamId: string;
      swapId: string;
      actorUserId: string;
      actorName: string;
    }
  ): Promise<{ swap: FormattedSwap }> {
    const now = this.nowFn();

    const result = await shardClient.$transaction(
      async (tx: any) => {
        await this.lockSwapRow(tx, params.swapId);

        const swap = await tx.swapRequest.findFirst({
          where: {
            id: params.swapId,
            teamId: params.teamId,
          },
        });

        if (!swap) {
          throw new SwapError('NOT_FOUND', 'Swap request not found', 404);
        }

        if (swap.requesterUserId !== params.actorUserId) {
          throw new SwapError(
            'FORBIDDEN',
            'Only the requester can cancel this swap request',
            403
          );
        }

        if (swap.status !== 'PENDING_COLLEAGUE' && swap.status !== 'PENDING_MANAGER') {
          throw new SwapError(
            'INVALID_STATE',
            `Cannot cancel when swap is in status ${swap.status}`,
            409
          );
        }

        const shift = await tx.shift.findFirst({
          where: {
            id: swap.shiftId,
            teamId: params.teamId,
            deletedAt: null,
          },
        });
        this.assertShiftActiveAndFuture(shift, now);

        const updatedCount = await tx.swapRequest.updateMany({
          where: {
            id: swap.id,
            teamId: params.teamId,
            status: swap.status,
            version: swap.version,
          },
          data: {
            status: 'CANCELLED',
            cancelReason: 'Cancelled by requester',
            version: swap.version + 1,
          },
        });

        if (updatedCount.count !== 1) {
          throw new SwapError(
            'INVALID_STATE',
            'Swap request state changed concurrently; please refresh',
            409
          );
        }

        await tx.activityRecord.create({
          data: {
            teamId: params.teamId,
            type: 'SWAP_CANCELLED',
            actorUserId: params.actorUserId,
            actorName: params.actorName,
            shiftId: swap.shiftId,
            swapRequestId: swap.id,
            summary: {
              swapRequestId: swap.id,
              shiftId: swap.shiftId,
              cancelReason: 'Cancelled by requester',
              requesterUserId: swap.requesterUserId,
              targetUserId: swap.targetUserId,
            },
          },
        });

        const freshSwap = await tx.swapRequest.findFirst({
          where: { id: swap.id, teamId: params.teamId },
        });

        // Record NotificationLog intent for cancelled swap in the SAME transaction (PRD Section 6.3)
        const cancelIntents = await this.notificationService.recordSwapCancelled(tx, {
          teamId: params.teamId,
          swap: freshSwap,
          shiftStartsAt: shift.startsAt,
          actorUserId: params.actorUserId,
          actorName: params.actorName,
          reason: 'Cancelled by requester',
        });

        const memberLookup = await this.buildMemberLookup(tx, params.teamId, [
          freshSwap.requesterUserId,
          freshSwap.targetUserId,
          ...(freshSwap.decidedByUserId ? [freshSwap.decidedByUserId] : []),
        ]);

        return { swap: this.formatSwap(freshSwap, memberLookup), intents: cancelIntents };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    void this.notificationService.dispatchCommittedIntents(result.intents);

    try {
      await this.activityCache.invalidate(params.teamId);
      await this.cacheService.invalidateCalendar(params.teamId);
    } catch {
      // Invalidation failures do not fail the transaction
    }

    return { swap: result.swap };
  }

  /**
   * POST /v1/teams/:teamId/swaps/:swapId/decision
   * Owner or Manager (neither requester nor target) approves or rejects PENDING_MANAGER swap.
   * Approval reassigns the shift and increments shift version in the same transaction.
   */
  async decideSwap(
    shardClient: ShardPrismaClient,
    params: {
      teamId: string;
      swapId: string;
      actorUserId: string;
      actorName: string;
      actorRole: UserRole;
      decision: 'APPROVE' | 'REJECT';
      reason?: string | null;
    }
  ): Promise<{ swap: FormattedSwap }> {
    if (params.actorRole !== 'Owner' && params.actorRole !== 'Manager') {
      throw new SwapError(
        'FORBIDDEN',
        'Only workspace Owners and Managers can approve or reject swap requests',
        403
      );
    }

    const now = this.nowFn();
    const normalizedReason =
      typeof params.reason === 'string' && params.reason.trim().length > 0
        ? params.reason.trim()
        : null;

    const result = await shardClient.$transaction(
      async (tx: any) => {
        await this.lockSwapRow(tx, params.swapId);

        const swap = await tx.swapRequest.findFirst({
          where: {
            id: params.swapId,
            teamId: params.teamId,
          },
        });

        if (!swap) {
          throw new SwapError('NOT_FOUND', 'Swap request not found', 404);
        }

        if (
          swap.requesterUserId === params.actorUserId ||
          swap.targetUserId === params.actorUserId
        ) {
          throw new SwapError(
            'FORBIDDEN',
            'You cannot approve or reject a swap request in which you are the requester or target',
            403
          );
        }

        if (swap.status !== 'PENDING_MANAGER') {
          throw new SwapError(
            'INVALID_STATE',
            `Cannot decide swap when status is ${swap.status}`,
            409
          );
        }

        const shift = await tx.shift.findFirst({
          where: {
            id: swap.shiftId,
            teamId: params.teamId,
            deletedAt: null,
          },
        });
        this.assertShiftActiveAndFuture(shift, now);

        if (shift.assigneeUserId !== swap.requesterUserId) {
          throw new SwapError(
            'INVALID_STATE',
            'Shift assignee changed before approval',
            409
          );
        }

        if (params.decision === 'APPROVE') {
          const targetMembership = await tx.membership.findUnique({
            where: {
              teamId_userId: {
                teamId: params.teamId,
                userId: swap.targetUserId,
              },
            },
          });
          if (!targetMembership) {
            throw new SwapError(
              'INVALID_TARGET',
              'Target colleague is no longer an active member of this team',
              422
            );
          }

          const overlappingShift = await tx.shift.findFirst({
            where: {
              teamId: params.teamId,
              assigneeUserId: swap.targetUserId,
              deletedAt: null,
              id: { not: shift.id },
              startsAt: { lt: shift.endsAt },
              endsAt: { gt: shift.startsAt },
            },
          });

          if (overlappingShift) {
            throw new SwapOverlapError(
              overlappingShift.id,
              'Target colleague now has an overlapping shift; approval blocked'
            );
          }

          try {
            const shiftUpdated = await tx.shift.updateMany({
              where: {
                id: shift.id,
                teamId: params.teamId,
                deletedAt: null,
                version: shift.version,
              },
              data: {
                assigneeUserId: swap.targetUserId,
                version: shift.version + 1,
                updatedByUserId: params.actorUserId,
              },
            });

            if (shiftUpdated.count !== 1) {
              throw new SwapError(
                'INVALID_STATE',
                'Shift was modified concurrently; please refresh and retry',
                409
              );
            }
          } catch (err) {
            if (isShiftOverlapDbError(err)) {
              throw new SwapOverlapError(
                undefined,
                'Target colleague now has an overlapping shift; approval blocked'
              );
            }
            throw err;
          }
        }

        const nextStatus: SwapStatusValue =
          params.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';

        const swapUpdated = await tx.swapRequest.updateMany({
          where: {
            id: swap.id,
            teamId: params.teamId,
            status: 'PENDING_MANAGER',
            version: swap.version,
          },
          data: {
            status: nextStatus,
            decidedByUserId: params.actorUserId,
            decidedAt: now,
            decisionReason: normalizedReason,
            version: swap.version + 1,
          },
        });

        if (swapUpdated.count !== 1) {
          throw new SwapError(
            'INVALID_STATE',
            'Swap request state changed concurrently; please refresh',
            409
          );
        }

        await tx.activityRecord.create({
          data: {
            teamId: params.teamId,
            type: params.decision === 'APPROVE' ? 'SWAP_APPROVED' : 'SWAP_REJECTED',
            actorUserId: params.actorUserId,
            actorName: params.actorName,
            shiftId: shift.id,
            swapRequestId: swap.id,
            summary: {
              swapRequestId: swap.id,
              shiftId: shift.id,
              decision: params.decision,
              reason: normalizedReason,
              previousAssigneeUserId: swap.requesterUserId,
              newAssigneeUserId:
                params.decision === 'APPROVE' ? swap.targetUserId : swap.requesterUserId,
            },
          },
        });

        const freshSwap = await tx.swapRequest.findFirst({
          where: { id: swap.id, teamId: params.teamId },
        });

        // Record NotificationLog intent for manager decision in the SAME transaction (PRD Section 6.3)
        const decisionIntents = await this.notificationService.recordSwapManagerDecision(tx, {
          teamId: params.teamId,
          swap: freshSwap,
          decision: params.decision,
          actorUserId: params.actorUserId,
          actorName: params.actorName,
          reason: normalizedReason,
        });

        const memberLookup = await this.buildMemberLookup(tx, params.teamId, [
          freshSwap.requesterUserId,
          freshSwap.targetUserId,
          ...(freshSwap.decidedByUserId ? [freshSwap.decidedByUserId] : []),
        ]);

        return { swap: this.formatSwap(freshSwap, memberLookup), intents: decisionIntents };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    void this.notificationService.dispatchCommittedIntents(result.intents);

    try {
      await this.activityCache.invalidate(params.teamId);
      await this.cacheService.invalidateCalendar(params.teamId);
    } catch {
      // Invalidation failures do not fail the transaction
    }

    return { swap: result.swap };
  }

  /**
   * Maintenance helper (PRD FR-078, T-SWAP-13): expires pending swaps whose shift start time has passed.
   * Pure DB transaction suitable for scheduled maintenance workers once queues are enabled.
   */
  async expireElapsedSwaps(
    shardClient: ShardPrismaClient,
    options?: { teamId?: string; now?: Date }
  ): Promise<{ expiredCount: number; expiredSwapIds: string[] }> {
    const now = options?.now ?? this.nowFn();

    const result = await shardClient.$transaction(
      async (tx: any) => {
        const candidates = await tx.swapRequest.findMany({
          where: {
            ...(options?.teamId ? { teamId: options.teamId } : {}),
            status: { in: [...ACTIVE_SWAP_STATUSES] },
          },
        });

        const expiredSwapIds: string[] = [];
        for (const swap of candidates) {
          if (new Date(swap.shiftStartsAt).getTime() > now.getTime()) {
            continue;
          }

          const updated = await tx.swapRequest.updateMany({
            where: {
              id: swap.id,
              teamId: swap.teamId,
              status: swap.status,
              version: swap.version,
            },
            data: {
              status: 'EXPIRED',
              version: swap.version + 1,
            },
          });

          if (updated.count === 1) {
            expiredSwapIds.push(swap.id);
            await tx.activityRecord.create({
              data: {
                teamId: swap.teamId,
                type: 'SWAP_EXPIRED',
                actorUserId: swap.requesterUserId,
                actorName: 'System',
                shiftId: swap.shiftId,
                swapRequestId: swap.id,
                summary: {
                  swapRequestId: swap.id,
                  shiftId: swap.shiftId,
                  expiredAt: now.toISOString(),
                },
              },
            });
          }
        }

        return {
          expiredCount: expiredSwapIds.length,
          expiredSwapIds,
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    if (result.expiredCount > 0 && options?.teamId) {
      try {
        await this.activityCache.invalidate(options.teamId);
        await this.cacheService.invalidateCalendar(options.teamId);
      } catch {
        // Invalidation failures do not fail the transaction
      }
    }

    return result;
  }
}

export const defaultSwapsService = new SwapsService();

