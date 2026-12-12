/**
 * Rota Server — Notification Core Service (Phase 1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.3 (Events & Recipients), Section 6.4 (Send Decision)
 * - Section 6.8 (Idempotency Map — dedupeKey unique on NotificationLog)
 * - PRD FR-117: 2-hour urgency rule & earliest-normal-delivery quiet-hours bypass
 * - PRD Section 6.3: "The actor never receives a notification about their own action."
 * - PostgreSQL Transaction Concurrency Review: Single-statement atomic conflict-safe insertion
 *
 * Implements transactional notification intent persistence into the team shard database:
 * 1. Executes inside the SAME database transaction (tx) as the shift or swap mutation.
 * 2. Deterministic recipient resolution adhering strictly to PRD Section 6.3.
 * 3. PostgreSQL-native atomic insertion via parameterized $queryRaw using:
 *      INSERT INTO "NotificationLog" ... ON CONFLICT ("dedupeKey") DO NOTHING RETURNING *;
 *    This completely eliminates duplicate-key exceptions (SQLSTATE 23505 / P2002), preventing
 *    transaction abortion (SQLSTATE 25P02) while leaving existing records untouched.
 * 4. Preserves existing notification records on duplicate attempts without overwriting status,
 *    delivery timestamps, attempts, or payloads.
 * 5. Reconciles PRD Section 6.3 shift creation defaults with FR-117 urgency rules.
 * 6. Zero cross-database dependencies: Does NOT touch Directory DB or external APIs during mutation.
 * 7. Fails safely: Throws if the transaction client lacks required $queryRaw capabilities.
 */

import crypto from 'node:crypto';
import {
  CreateNotificationIntentInput,
  NotificationCategory,
  NotificationEventType,
  BillingNotificationPayload,
} from './notification.types.js';
import { isShiftUrgent, isShiftUpdateUrgent } from './quiet-hours.js';
import { NotificationQueueProducer } from '../../infra/bullmq/producers/notification.producer.js';
import { NotificationJobPayload } from '../../infra/bullmq/bullmq.types.js';

export interface NotificationServiceDependencies {
  now?: () => Date;
  producer?: NotificationQueueProducer | null;
}

/**
 * Pure evaluator for PRD FR-117's extended shift notice urgency rule:
 * "A shift notice is also urgent when shiftStart < earliestNormalDelivery + 2 hours,
 * where earliest normal delivery is now if outside quiet hours, or the end of quiet hours otherwise."
 *
 * Called during background notification processing when recipient timezone and quiet-hours window
 * have been loaded from the Directory DB, determining whether quiet-hours delay should be bypassed.
 */
export function isShiftNoticeUrgentByEarliestDelivery(
  shiftStartsAt: Date | string,
  earliestNormalDelivery: Date,
  thresholdHours = 2
): boolean {
  const startsAtMs = new Date(shiftStartsAt).getTime();
  const thresholdMs = thresholdHours * 60 * 60 * 1000;
  return startsAtMs < earliestNormalDelivery.getTime() + thresholdMs;
}

export class NotificationService {
  private readonly nowFn: () => Date;
  private producer: NotificationQueueProducer | null | undefined;

  constructor(deps?: NotificationServiceDependencies) {
    this.nowFn = deps?.now ?? (() => new Date());
    this.producer = deps?.producer;
  }

  private getProducer(): NotificationQueueProducer | null {
    if (this.producer !== undefined) {
      return this.producer;
    }
    // Never touch Redis during isolated unit tests unless a producer was explicitly injected.
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) {
      this.producer = null;
      return null;
    }
    try {
      this.producer = new NotificationQueueProducer({ now: this.nowFn });
    } catch {
      this.producer = null;
    }
    return this.producer;
  }

  /**
   * Immediately enqueues committed NotificationLog intents into BullMQ after the
   * shard database transaction commits so push delivery does not wait 2-3 minutes
   * for the outbox recovery sweeper. Fails silently if Redis is unavailable; the
   * PostgreSQL outbox remains the durable source of truth.
   */
  async dispatchCommittedIntents(intents: unknown): Promise<void> {
    const flat: any[] = [];
    const collect = (item: unknown): void => {
      if (!item) return;
      if (Array.isArray(item)) {
        item.forEach(collect);
      } else if (typeof item === 'object' && 'id' in (item as Record<string, unknown>)) {
        flat.push(item);
      }
    };
    collect(intents);
    if (flat.length === 0) return;

    const producer = this.getProducer();
    if (!producer) return;

    for (const log of flat) {
      try {
        if (!log?.id || !log?.teamId || !log?.dedupeKey || !log?.recipientUserId) {
          continue;
        }
        const jobPayload: NotificationJobPayload = {
          teamId: log.teamId,
          notificationLogId: log.id,
          dedupeKey: log.dedupeKey,
          recipientUserId: log.recipientUserId,
          category: log.category,
          type: log.type,
          urgent: Boolean(log.urgent),
          scheduledFor: log.scheduledFor ? new Date(log.scheduledFor).toISOString() : null,
          payload:
            typeof log.payload === 'object' && log.payload !== null
              ? (log.payload as Record<string, unknown>)
              : {},
          attemptCount: typeof log.attempts === 'number' ? log.attempts : 0,
        };

        const startedAtMs = Date.now();
        const enqueueRes = await producer.enqueueNotification(jobPayload);
        const createdMs = log.createdAt ? new Date(log.createdAt).getTime() : startedAtMs;
        const sinceCreateMs = Math.max(0, Date.now() - createdMs);
        console.info(
          `[NOTIFICATION_ENQUEUE] id=${log.id} type=${log.type} enqueued=${enqueueRes.enqueued} sinceCreateMs=${sinceCreateMs}ms`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `[NOTIFICATION_ENQUEUE_WARN] Immediate enqueue failed for log=${log?.id ?? 'unknown'}: ${msg}`
        );
      }
    }
  }

  /**
   * Persists a notification intent atomically into the shard database within caller's transaction.
   *
   * PostgreSQL Concurrency & Transaction Safety:
   * 1. Uses a parameterized native PostgreSQL SQL query:
   *      INSERT INTO "NotificationLog" (...) VALUES (...) ON CONFLICT ("dedupeKey") DO NOTHING RETURNING *;
   * 2. When insertion succeeds: RETURNING * yields the newly created row.
   * 3. When a conflict occurs on dedupeKey: PostgreSQL executes DO NOTHING. Zero errors are raised,
   *    leaving the PostgreSQL transaction completely healthy and un-aborted. RETURNING * yields 0 rows.
   * 4. If 0 rows were returned (conflict detected), the existing un-mutated record is retrieved
   *    through the same healthy transaction. Status, delivery timestamps, payload, and updatedAt
   *    are 100% preserved.
   * 5. Fails explicitly if the transaction client lacks $queryRaw capabilities.
   * 6. Propagates all unrelated database exceptions (connection loss, lock timeouts, constraint violations).
   */
  async createIntentInTx(
    tx: any,
    input: CreateNotificationIntentInput
  ): Promise<any> {
    if (!tx || typeof tx.$queryRaw !== 'function') {
      throw new Error(
        'Transaction client lacks required $queryRaw capability for atomic notification intent creation'
      );
    }

    const id = crypto.randomUUID();
    const payloadJson = JSON.stringify(input.payload);
    const scheduledFor = input.scheduledFor ?? null;
    const urgent = input.urgent ?? false;

    // 1. PostgreSQL-native atomic insertion with ON CONFLICT DO NOTHING
    const rows: any = await tx.$queryRaw`
      INSERT INTO "NotificationLog" (
        "id",
        "teamId",
        "recipientUserId",
        "category",
        "type",
        "urgent",
        "dedupeKey",
        "status",
        "scheduledFor",
        "sentAt",
        "attempts",
        "expoTicketIds",
        "payload",
        "error",
        "createdAt",
        "updatedAt"
      )
      VALUES (
        ${id},
        ${input.teamId},
        ${input.recipientUserId},
        ${input.category}::"NotificationCategory",
        ${input.type},
        ${urgent},
        ${input.dedupeKey},
        'PENDING'::"NotificationStatus",
        ${scheduledFor},
        NULL,
        0,
        ARRAY[]::text[],
        ${payloadJson}::jsonb,
        NULL,
        NOW(),
        NOW()
      )
      ON CONFLICT ("dedupeKey") DO NOTHING
      RETURNING *;
    `;

    // 2. If newly inserted, return the projected row
    if (Array.isArray(rows) && rows.length > 0) {
      return rows[0];
    }

    // 3. Conflict occurred: fetch the existing unmodified record inside the SAME healthy transaction
    if (typeof tx.notificationLog?.findUnique === 'function') {
      const existing = await tx.notificationLog.findUnique({
        where: { dedupeKey: input.dedupeKey },
      });
      if (existing) {
        return existing;
      }
    }

    // Fallback query if notificationLog model delegate is absent
    const existingRows: any = await tx.$queryRaw`
      SELECT * FROM "NotificationLog" WHERE "dedupeKey" = ${input.dedupeKey} LIMIT 1;
    `;
    return Array.isArray(existingRows) && existingRows.length > 0 ? existingRows[0] : null;
  }

  // ============================================================================
  // SHIFT NOTIFICATION INTENT RECORDERS (PRD Section 6.3 & FR-117)
  // ============================================================================

  /**
   * Records notification intent for a freshly created and assigned shift.
   *
   * Recipient: Assignee (excluding the actor).
   *
   * Urgency Reconciliation (PRD Section 6.3 vs FR-117):
   * - Baseline: Shift creation is non-urgent by default (PRD Section 6.3 notification matrix).
   * - Immediate 2-hour rule (FR-117): "A shift cancellation or change affecting a shift
   *   starting within the next 2 hours is urgent and may bypass quiet hours."
   *   If an emergency shift is scheduled to start within the next 2 hours, it is marked
   *   urgent at creation time so quiet hours do not delay the notification past shift start.
   * - Extended earliest-normal-delivery rule (FR-117): "A shift notice is also urgent when
   *   shiftStart < earliestNormalDelivery + 2 hours..."
   *   Evaluated during background processing when recipient timezone and quiet-hours window
   *   are read from the Directory DB, preserving zero Directory DB reads in this shard transaction.
   */
  async recordShiftCreated(
    tx: any,
    params: {
      teamId: string;
      shift: {
        id: string;
        assigneeUserId: string;
        startsAt: Date | string;
        endsAt: Date | string;
        title?: string | null;
        version?: number;
      };
      actorUserId: string;
      actorName: string;
    }
  ): Promise<any> {
    const { teamId, shift, actorUserId, actorName } = params;

    // Invariant: The actor never receives a notification about their own action
    if (shift.assigneeUserId === actorUserId) {
      return null;
    }

    const now = this.nowFn();
    const urgent = isShiftUrgent(shift.startsAt, now);
    const dedupeKey = `shift:assigned:${shift.id}:${shift.assigneeUserId}`;

    return await this.createIntentInTx(tx, {
      teamId,
      recipientUserId: shift.assigneeUserId,
      category: 'SHIFTS',
      type: 'SHIFT_ASSIGNED',
      urgent,
      dedupeKey,
      payload: {
        shiftId: shift.id,
        assigneeUserId: shift.assigneeUserId,
        startsAt: new Date(shift.startsAt).toISOString(),
        endsAt: new Date(shift.endsAt).toISOString(),
        title: shift.title ?? null,
        actorUserId,
        actorName,
        version: shift.version ?? 1,
        urgent,
      },
    });
  }

  /**
   * Records notification intent for an updated shift.
   * Recipients: Old and new assignee (PRD Section 6.3), excluding the actor.
   * Urgency: True if either old or new startsAt is within 2 hours (PRD Section 6.3, FR-117).
   */
  async recordShiftUpdated(
    tx: any,
    params: {
      teamId: string;
      shift: {
        id: string;
        assigneeUserId: string;
        startsAt: Date | string;
        endsAt: Date | string;
        title?: string | null;
        version: number;
      };
      previousAssigneeUserId: string;
      previousStartsAt: Date | string;
      actorUserId: string;
      actorName: string;
    }
  ): Promise<any[]> {
    const {
      teamId,
      shift,
      previousAssigneeUserId,
      previousStartsAt,
      actorUserId,
      actorName,
    } = params;

    const now = this.nowFn();
    const urgent = isShiftUpdateUrgent(previousStartsAt, shift.startsAt, now);

    // Collect distinct recipients, excluding actor
    const recipientUserIds = Array.from(
      new Set([previousAssigneeUserId, shift.assigneeUserId])
    ).filter((uid) => uid !== actorUserId);

    const intents: any[] = [];
    const isReassigned = previousAssigneeUserId !== shift.assigneeUserId;

    for (const recipientUserId of recipientUserIds) {
      const dedupeKey = `shift:updated:${shift.id}:v${shift.version}:${recipientUserId}`;
      const intent = await this.createIntentInTx(tx, {
        teamId,
        recipientUserId,
        category: 'SHIFTS',
        type: 'SHIFT_UPDATED',
        urgent,
        dedupeKey,
        payload: {
          shiftId: shift.id,
          version: shift.version,
          previousAssigneeUserId,
          newAssigneeUserId: shift.assigneeUserId,
          isReassigned,
          startsAt: new Date(shift.startsAt).toISOString(),
          endsAt: new Date(shift.endsAt).toISOString(),
          previousStartsAt: new Date(previousStartsAt).toISOString(),
          title: shift.title ?? null,
          actorUserId,
          actorName,
          urgent,
        },
      });
      if (intent) intents.push(intent);
    }

    return intents;
  }

  /**
   * Records notification intent for a soft-deleted shift.
   * Recipient: Assignee (excluding the actor).
   * Urgency: True if startsAt is within 2 hours (PRD Section 6.3, FR-117).
   */
  async recordShiftDeleted(
    tx: any,
    params: {
      teamId: string;
      shift: {
        id: string;
        assigneeUserId: string;
        startsAt: Date | string;
        endsAt: Date | string;
        title?: string | null;
        version?: number;
      };
      actorUserId: string;
      actorName: string;
    }
  ): Promise<any> {
    const { teamId, shift, actorUserId, actorName } = params;

    if (shift.assigneeUserId === actorUserId) {
      return null;
    }

    const now = this.nowFn();
    const urgent = isShiftUrgent(shift.startsAt, now);
    const version = shift.version ?? 1;
    const dedupeKey = `shift:deleted:${shift.id}:v${version}:${shift.assigneeUserId}`;

    return await this.createIntentInTx(tx, {
      teamId,
      recipientUserId: shift.assigneeUserId,
      category: 'SHIFTS',
      type: 'SHIFT_DELETED',
      urgent,
      dedupeKey,
      payload: {
        shiftId: shift.id,
        startsAt: new Date(shift.startsAt).toISOString(),
        endsAt: new Date(shift.endsAt).toISOString(),
        title: shift.title ?? null,
        actorUserId,
        actorName,
        version,
        urgent,
      },
    });
  }

  // ============================================================================
  // SWAP NOTIFICATION INTENT RECORDERS (PRD Section 6.3)
  // ============================================================================

  /**
   * Records notification intent when a shift swap is initiated.
   * Recipient: Target colleague (PRD Section 6.3).
   * Urgency: False.
   */
  async recordSwapRequested(
    tx: any,
    params: {
      teamId: string;
      swap: {
        id: string;
        shiftId: string;
        requesterUserId: string;
        targetUserId: string;
        shiftStartsAt?: Date | string | null;
        shiftEndsAt?: Date | string | null;
        shiftTitle?: string | null;
        version?: number;
      };
      shift?: {
        startsAt: Date | string;
        endsAt: Date | string;
        title?: string | null;
      } | null;
      actorUserId: string;
      actorName: string;
    }
  ): Promise<any> {
    const { teamId, swap, shift, actorUserId, actorName } = params;

    if (swap.targetUserId === actorUserId) {
      return null;
    }

    const startsAt = swap.shiftStartsAt ?? shift?.startsAt ?? new Date();
    const endsAt = swap.shiftEndsAt ?? shift?.endsAt ?? new Date();
    const dedupeKey = `swap:requested:${swap.id}:${swap.targetUserId}`;

    return await this.createIntentInTx(tx, {
      teamId,
      recipientUserId: swap.targetUserId,
      category: 'SWAPS',
      type: 'SWAP_REQUESTED',
      urgent: false,
      dedupeKey,
      payload: {
        swapRequestId: swap.id,
        shiftId: swap.shiftId,
        requesterUserId: swap.requesterUserId,
        targetUserId: swap.targetUserId,
        actorUserId,
        actorName,
        shiftStartsAt: new Date(startsAt).toISOString(),
        shiftEndsAt: new Date(endsAt).toISOString(),
        shiftTitle: swap.shiftTitle ?? shift?.title ?? null,
        version: swap.version ?? 1,
      },
    });
  }

  /**
   * Records notification intent when target colleague responds to swap request.
   * - If ACCEPT: Eligible approvers (Owner & Managers, minus requester & target).
   * - If DECLINE: Requester (PRD Section 6.3).
   * Urgency: False.
   */
  async recordSwapColleagueResponse(
    tx: any,
    params: {
      teamId: string;
      swap: {
        id: string;
        shiftId: string;
        requesterUserId: string;
        targetUserId: string;
        shiftStartsAt?: Date | string | null;
        shiftEndsAt?: Date | string | null;
        shiftTitle?: string | null;
        version?: number;
      };
      decision: 'ACCEPT' | 'DECLINE';
      actorUserId: string;
      actorName: string;
      eligibleApproverUserIds?: string[];
    }
  ): Promise<any[]> {
    const { teamId, swap, decision, actorUserId, actorName } = params;
    const version = swap.version ?? 1;
    const intents: any[] = [];

    if (decision === 'DECLINE') {
      // Recipient: Requester (excluding actor)
      if (swap.requesterUserId !== actorUserId) {
        const dedupeKey = `swap:declined:${swap.id}:v${version}:${swap.requesterUserId}`;
        const intent = await this.createIntentInTx(tx, {
          teamId,
          recipientUserId: swap.requesterUserId,
          category: 'SWAPS',
          type: 'SWAP_DECLINED',
          urgent: false,
          dedupeKey,
          payload: {
            swapRequestId: swap.id,
            shiftId: swap.shiftId,
            requesterUserId: swap.requesterUserId,
            targetUserId: swap.targetUserId,
            actorUserId,
            actorName,
            version,
          },
        });
        if (intent) intents.push(intent);
      }
      return intents;
    }

    // decision === 'ACCEPT' -> Notify eligible approvers
    let approverIds = params.eligibleApproverUserIds;

    // If not provided explicitly, query shard memberships for OWNER and MANAGER
    if (!approverIds && typeof tx.membership?.findMany === 'function') {
      const memberships = await tx.membership.findMany({
        where: {
          teamId,
          role: { in: ['OWNER', 'MANAGER'] },
          userId: { notIn: [swap.requesterUserId, swap.targetUserId] },
        },
        select: { userId: true },
      });
      approverIds = memberships.map((m: any) => m.userId);
    }

    if (!approverIds || approverIds.length === 0) {
      return intents;
    }

    for (const approverUserId of approverIds) {
      if (approverUserId === actorUserId) continue;

      const dedupeKey = `swap:accepted:${swap.id}:v${version}:${approverUserId}`;
      const intent = await this.createIntentInTx(tx, {
        teamId,
        recipientUserId: approverUserId,
        category: 'SWAPS',
        type: 'SWAP_ACCEPTED',
        urgent: false,
        dedupeKey,
        payload: {
          swapRequestId: swap.id,
          shiftId: swap.shiftId,
          requesterUserId: swap.requesterUserId,
          targetUserId: swap.targetUserId,
          actorUserId,
          actorName,
          version,
        },
      });
      if (intent) intents.push(intent);
    }

    return intents;
  }

  /**
   * Records notification intent when an Owner or Manager approves or rejects a swap.
   * Recipients: Both requester and target colleague (PRD Section 6.3), excluding the actor.
   * Urgency: False.
   */
  async recordSwapManagerDecision(
    tx: any,
    params: {
      teamId: string;
      swap: {
        id: string;
        shiftId: string;
        requesterUserId: string;
        targetUserId: string;
        version?: number;
      };
      decision: 'APPROVE' | 'REJECT';
      actorUserId: string;
      actorName: string;
      reason?: string | null;
    }
  ): Promise<any[]> {
    const { teamId, swap, decision, actorUserId, actorName, reason } = params;
    const version = swap.version ?? 1;
    const type: NotificationEventType =
      decision === 'APPROVE' ? 'SWAP_APPROVED' : 'SWAP_REJECTED';

    const recipientUserIds = [swap.requesterUserId, swap.targetUserId].filter(
      (uid) => uid !== actorUserId
    );

    const intents: any[] = [];

    for (const recipientUserId of recipientUserIds) {
      const dedupeKey = `swap:decided:${swap.id}:v${version}:${decision.toLowerCase()}:${recipientUserId}`;
      const intent = await this.createIntentInTx(tx, {
        teamId,
        recipientUserId,
        category: 'SWAPS',
        type,
        urgent: false,
        dedupeKey,
        payload: {
          swapRequestId: swap.id,
          shiftId: swap.shiftId,
          decision,
          reason: reason ?? null,
          actorUserId,
          actorName,
          version,
        },
      });
      if (intent) intents.push(intent);
    }

    return intents;
  }

  /**
   * Records notification intent when a swap is cancelled (by requester or by system when shift modified).
   * Recipients: Requester and target (PRD Section 6.3), excluding the actor.
   * Urgency: True if shift starts within 2 hours (PRD Section 6.3).
   */
  async recordSwapCancelled(
    tx: any,
    params: {
      teamId: string;
      swap: {
        id: string;
        shiftId: string;
        requesterUserId: string;
        targetUserId: string;
        version?: number;
      };
      shiftStartsAt?: Date | string | null;
      actorUserId?: string;
      actorName?: string;
      reason?: string;
    }
  ): Promise<any[]> {
    const { teamId, swap, shiftStartsAt, actorUserId, actorName, reason } = params;
    const version = swap.version ?? 1;

    let urgent = false;
    if (shiftStartsAt) {
      urgent = isShiftUrgent(shiftStartsAt, this.nowFn());
    }

    const recipientUserIds = [swap.requesterUserId, swap.targetUserId].filter(
      (uid) => uid !== actorUserId
    );

    const intents: any[] = [];

    for (const recipientUserId of recipientUserIds) {
      const dedupeKey = `swap:cancelled:${swap.id}:v${version}:${recipientUserId}`;
      const intent = await this.createIntentInTx(tx, {
        teamId,
        recipientUserId,
        category: 'SWAPS',
        type: 'SWAP_CANCELLED',
        urgent,
        dedupeKey,
        payload: {
          swapRequestId: swap.id,
          shiftId: swap.shiftId,
          cancelReason: reason ?? 'Cancelled',
          actorUserId: actorUserId ?? null,
          actorName: actorName ?? null,
          version,
          urgent,
        },
      });
      if (intent) intents.push(intent);
    }

    return intents;
  }

  /**
   * Records a billing notification intent transactionally into the team shard database (PRD Section 6.3).
   *
   * Invariants:
   * 1. Recipient is strictly the Team Owner (Subscription.team.ownerUserId).
   * 2. Urgency is strictly false per PRD Section 6.3 & [OPEN-Q] OQ-03.
   * 3. Deterministic deduplication key prevents duplicate intents across webhook/polling retries.
   * 4. Transient provider timeouts/retries NEVER emit terminal failure notifications.
   */
  async recordBillingNotification(
    tx: any,
    params: {
      teamId: string;
      ownerUserId: string;
      eventType:
        | 'BILLING_PAYMENT_SUCCESS'
        | 'BILLING_RENEWAL_FAILED'
        | 'BILLING_GRACE_REMINDER'
        | 'BILLING_FINAL_WARNING'
        | 'BILLING_RESTRICTED';
      payload: BillingNotificationPayload;
    }
  ): Promise<any> {
    const { teamId, ownerUserId, eventType, payload } = params;

    let dedupeKey: string;
    let title: string;
    let body: string;

    switch (eventType) {
      case 'BILLING_PAYMENT_SUCCESS':
        dedupeKey = `billing:success:${teamId}:${payload.paymentAttemptId ?? 'direct'}`;
        title = payload.title ?? 'Payment Successful';
        body =
          payload.body ??
          `Your payment of $${((payload.amountCents ?? 0) / 100).toFixed(2)} was successfully processed.`;
        break;
      case 'BILLING_RENEWAL_FAILED':
        dedupeKey = `billing:failed:${teamId}:${payload.subscriptionId ?? 'sub'}:${payload.periodStart ?? 'renewal'}`;
        title = payload.title ?? 'Subscription Renewal Failed';
        body =
          payload.body ??
          'We were unable to renew your subscription. Please update your payment method to avoid disruption.';
        break;
      case 'BILLING_GRACE_REMINDER':
        // 36 hours into the approved 3-day grace period (midpoint reminder)
        dedupeKey = `billing:grace:${teamId}:${payload.subscriptionId ?? 'sub'}:${payload.graceEndsAt ?? 'reminder'}`;
        title = payload.title ?? 'Payment Reminder: Grace Period Active (36h Remaining)';
        body =
          payload.body ??
          `Your subscription is currently in a 3-day grace period ending on ${payload.graceEndsAt ?? 'soon'}. 36 hours remain to settle payment before team features are restricted.`;
        break;
      case 'BILLING_FINAL_WARNING':
        // 24 hours remaining before restriction (48 hours into grace period)
        dedupeKey = `billing:warning:${teamId}:${payload.subscriptionId ?? 'sub'}:${payload.graceEndsAt ?? 'warning'}`;
        title = payload.title ?? 'Final Warning: Team Restriction in 24 Hours';
        body =
          payload.body ??
          'Your team will be restricted in 24 hours unless an outstanding subscription payment is settled.';
        break;
      case 'BILLING_RESTRICTED':
        dedupeKey = `billing:restricted:${teamId}:${payload.subscriptionId ?? 'sub'}:${payload.restrictedAt ?? 'now'}`;
        title = payload.title ?? 'Team Access Restricted';
        body =
          payload.body ??
          'Your team subscription has expired. Shift scheduling features are restricted until payment is resolved.';
        break;
    }

    const fullPayload: BillingNotificationPayload = {
      ...payload,
      title,
      body,
    };

    return this.createIntentInTx(tx, {
      teamId,
      recipientUserId: ownerUserId,
      category: 'BILLING',
      type: eventType,
      urgent: false, // Invariant [OPEN-Q] OQ-03: all billing notifications are non-urgent
      dedupeKey,
      payload: fullPayload,
    });
  }
}

export const defaultNotificationService = new NotificationService();
