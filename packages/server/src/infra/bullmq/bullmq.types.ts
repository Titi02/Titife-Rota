/**
 * BullMQ Queue & Job Types — Rota Infrastructure Foundation (Phase 2.1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy)
 * - PRD Section 6.8 (Idempotency Map & Deterministic IDs)
 * - PRD AR-04, AR-14, NFR-014
 * - Condition 1: Deterministic BullMQ-compatible job IDs strictly without colons
 */

import crypto from 'node:crypto';
import type { JobsOptions } from 'bullmq';

/**
 * Authoritative 6 named queues defined in PRD Section 6.1.
 */
export const QUEUE_NAMES = {
  NOTIFICATIONS: 'notifications',
  WEBHOOKS: 'webhooks',
  PUSH_RECEIPTS: 'push-receipts',
  EMAILS: 'emails',
  BILLING: 'billing',
  MAINTENANCE: 'maintenance',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

/**
 * Concurrency limits per queue (PRD Section 6.1).
 */
export const QUEUE_CONCURRENCY: Record<QueueName, number> = {
  [QUEUE_NAMES.NOTIFICATIONS]: 10,
  [QUEUE_NAMES.WEBHOOKS]: 5,
  [QUEUE_NAMES.PUSH_RECEIPTS]: 5,
  [QUEUE_NAMES.EMAILS]: 5,
  [QUEUE_NAMES.BILLING]: 2,
  [QUEUE_NAMES.MAINTENANCE]: 1,
};

/**
 * Default BullMQ job options adhering to PRD Section 6.2:
 * - Exponential backoff with 5s base delay
 * - Failed set retention: 7 days / 5000 count (removeOnFail)
 * - Completed retention: 1 hour / 1000 count (removeOnComplete)
 */
export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 5000,
  },
  removeOnComplete: {
    age: 3600, // 1 hour in seconds
    count: 1000,
  },
  removeOnFail: {
    age: 604800, // 7 days in seconds (failed list retention per PRD Section 6.2)
    count: 5000,
  },
};

/**
 * Queue-specific job options matching PRD Section 6.1 matrix.
 */
export const QUEUE_DEFAULT_OPTIONS: Record<QueueName, JobsOptions> = {
  [QUEUE_NAMES.NOTIFICATIONS]: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 5,
    backoff: { type: 'exponential', delay: 5000 },
  },
  [QUEUE_NAMES.WEBHOOKS]: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 8,
    backoff: { type: 'exponential', delay: 10000 },
  },
  [QUEUE_NAMES.PUSH_RECEIPTS]: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 5,
    backoff: { type: 'exponential', delay: 30000 },
  },
  [QUEUE_NAMES.EMAILS]: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 5,
    backoff: { type: 'exponential', delay: 10000 },
  },
  [QUEUE_NAMES.BILLING]: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 5,
    backoff: { type: 'exponential', delay: 30000 },
  },
  [QUEUE_NAMES.MAINTENANCE]: {
    ...DEFAULT_JOB_OPTIONS,
    attempts: 3,
    backoff: { type: 'fixed', delay: 60000 },
  },
};

/**
 * Compact BullMQ job retention profile for 30 MB free-tier Redis Cloud instances.
 * Enabled explicitly via `BULLMQ_COMPACT_RETENTION=true` to keep memory safely below 30 MB
 * without weakening retries, exponential backoff, or deterministic deduplication.
 */
export const COMPACT_JOB_RETENTION = {
  removeOnComplete: {
    age: 1800, // 30 minutes
    count: 50,
  },
  removeOnFail: {
    age: 86400, // 24 hours
    count: 100,
  },
} as const;

export function resolveQueueJobOptions(
  name: QueueName,
  options?: { compactRetention?: boolean }
): JobsOptions {
  const base = QUEUE_DEFAULT_OPTIONS[name];
  const useCompact =
    options?.compactRetention ?? process.env.BULLMQ_COMPACT_RETENTION === 'true';
  if (!useCompact) {
    return base;
  }
  return {
    ...base,
    removeOnComplete: { ...COMPACT_JOB_RETENTION.removeOnComplete },
    removeOnFail: { ...COMPACT_JOB_RETENTION.removeOnFail },
  };
}

/**
 * Creates a deterministic, collision-resistant, BullMQ-compatible job ID that is strictly colon-free.
 * Computes a SHA-256 hex digest of the deduplication key and generation attempt, prefixing it with 'notif_'.
 *
 * Invariants:
 * 1. Strictly colon-free: Hex output [0-9a-f] prevents Redis key namespace collisions.
 * 2. Injective & collision-resistant: Distinct deduplication keys produce cryptographically distinct job IDs.
 * 3. Generation-aware: When attemptCount > 0, incorporates attempt index (#1, #2) to prevent retained
 *    completed or failed BullMQ jobs from suppressing eligible recovery sweeps.
 * 4. Concurrent deduplication: Concurrent recovery sweeps for the same attempt count produce the exact
 *    same job ID, ensuring BullMQ deduplicates identical jobs across parallel workers.
 * 5. Bounded length: Fixed 70 characters ('notif_' + 64 hex characters) prevents memory bloat in Redis.
 * 6. Backward-compatible: If attemptCount is omitted or 0, maps to pure dedupeKey hash.
 */
export function createNotificationJobId(dedupeKey: string, attemptCount = 0): string {
  if (!dedupeKey || typeof dedupeKey !== 'string') {
    throw new Error('dedupeKey must be a non-empty string');
  }
  const normalizedKey = attemptCount > 0 ? `${dedupeKey}#${Math.floor(attemptCount)}` : dedupeKey;
  const hash = crypto.createHash('sha256').update(normalizedKey, 'utf8').digest('hex');
  return `notif_${hash}`;
}

/**
 * Creates a deterministic, colon-free BullMQ job ID for durable email delivery jobs.
 */
export function createEmailJobId(dedupeKey: string): string {
  if (!dedupeKey || typeof dedupeKey !== 'string') {
    throw new Error('dedupeKey must be a non-empty string');
  }
  const hash = crypto.createHash('sha256').update(dedupeKey, 'utf8').digest('hex');
  return `email_${hash}`;
}

// ============================================================================
// JOB PAYLOAD INTERFACES
// ============================================================================

export interface NotificationJobPayload {
  teamId: string;
  notificationLogId: string;
  dedupeKey: string;
  recipientUserId: string;
  category: 'SHIFTS' | 'SWAPS' | 'BILLING';
  type: string;
  urgent: boolean;
  scheduledFor?: string | null;
  payload?: Record<string, unknown>;
  enqueuedAt?: string;
  attemptCount?: number;
}

export interface WebhookJobPayload {
  eventId: string;
  provider: string;
  providerEventId: string;
  eventType: string;
  receivedAt: string;
}

export interface PushReceiptJobPayload {
  ticketIds: string[];
  teamId?: string;
  sentAt: string;
  attemptCount?: number;
}

export interface EmailJobPayload {
  to: string;
  template: 'VERIFICATION' | 'INVITE' | 'PASSWORD_RESET' | 'GOOGLE_NOTICE';
  dedupeKey?: string;
  data: Record<string, unknown>;
}

export interface BillingJobPayload {
  teamId: string;
  action: 'RENEW_SUBSCRIPTION' | 'GRACE_STEP' | 'APPLY_SCHEDULED_CHANGE';
  periodEnd?: string;
  graceStepDay?: number;
}

export interface MaintenanceJobPayload {
  task: 'EXPIRE_INVITES' | 'EXPIRE_SWAPS' | 'ABANDON_PAYMENTS' | 'RE_ENQUEUE_NOTIFICATIONS' | 'RENEWAL_SWEEPER';
  scheduledTimestamp: string;
}
