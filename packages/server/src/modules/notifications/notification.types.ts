/**
 * Rota Server — Notification Core Types & Contracts (Phase 1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.3 (Events & Recipients), Section 6.4 (Send Decision)
 * - packages/server/prisma/shard/schema.prisma (NotificationLog model)
 * - packages/server/prisma/directory/schema.prisma (UserSettings & Device models)
 */

export type NotificationCategory = 'SHIFTS' | 'SWAPS' | 'BILLING';

export type NotificationStatus =
  | 'PENDING'
  | 'SCHEDULED'
  | 'SENT'
  | 'SKIPPED_PREFERENCE'
  | 'SKIPPED_NO_DEVICE'
  | 'SKIPPED_OBSOLETE'
  | 'FAILED';

export type NotificationEventType =
  | 'SHIFT_ASSIGNED'
  | 'SHIFT_UPDATED'
  | 'SHIFT_DELETED'
  | 'SWAP_REQUESTED'
  | 'SWAP_ACCEPTED'
  | 'SWAP_DECLINED'
  | 'SWAP_APPROVED'
  | 'SWAP_REJECTED'
  | 'SWAP_CANCELLED'
  | 'BILLING_PAYMENT_SUCCESS'
  | 'BILLING_RENEWAL_FAILED'
  | 'BILLING_GRACE_REMINDER'
  | 'BILLING_FINAL_WARNING'
  | 'BILLING_RESTRICTED'
  | 'BILLING_DOWNGRADE_REJECTED';

/**
 * Common payload fields across billing notification intents (PRD Section 6.3).
 */
export interface BillingNotificationPayload {
  teamId: string;
  subscriptionId?: string;
  paymentAttemptId?: string;
  planTier?: string;
  amountCents?: number;
  currency?: string;
  periodStart?: string;
  periodEnd?: string;
  graceEndsAt?: string;
  restrictedAt?: string;
  reason?: string;
  title?: string;
  body?: string;
  [key: string]: any;
}

/**
 * Common payload fields across shift notification intents.
 */
export interface ShiftNotificationPayload {
  shiftId: string;
  assigneeUserId: string;
  startsAt: string;
  endsAt: string;
  title: string | null;
  actorUserId: string;
  actorName: string;
  previousAssigneeUserId?: string;
  previousStartsAt?: string;
  previousEndsAt?: string;
  newAssigneeUserId?: string;
  version?: number;
  reason?: string;
  [key: string]: any;
}

/**
 * Common payload fields across swap notification intents.
 */
export interface SwapNotificationPayload {
  swapRequestId: string;
  shiftId: string;
  requesterUserId: string;
  targetUserId: string;
  shiftStartsAt: string;
  shiftEndsAt: string;
  shiftTitle?: string | null;
  actorUserId: string;
  actorName: string;
  decision?: 'ACCEPT' | 'DECLINE' | 'APPROVE' | 'REJECT';
  reason?: string | null;
  cancelReason?: string | null;
  version?: number;
  [key: string]: any;
}

/**
 * Generic notification intent insertion input.
 */
export interface CreateNotificationIntentInput {
  teamId: string;
  recipientUserId: string;
  category: NotificationCategory;
  type: NotificationEventType | string;
  urgent: boolean;
  dedupeKey: string;
  payload: Record<string, any>;
  scheduledFor?: Date | null;
}

/**
 * User quiet-hours configuration input for calculation.
 */
export interface QuietHoursConfig {
  enabled: boolean;
  start: string; // "HH:mm" (24-hour format)
  end: string;   // "HH:mm" (24-hour format)
  timeZone: string; // IANA string (e.g. "Africa/Lagos", "America/New_York", "UTC")
}

/**
 * Outcome of evaluating quiet hours for a notification event.
 */
export interface QuietHoursEvaluation {
  isInsideQuietHours: boolean;
  isUrgentBypassed: boolean;
  shouldDelay: boolean;
  scheduledFor: Date | null;
}
