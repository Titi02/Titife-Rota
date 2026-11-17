/**
 * Notification Atomic Claiming & Fencing Engine (Phase 2.2 / Stage 2.2B / Gate 2.2B Hardened)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy), Section 6.4 (Send decision)
 * - Approved Architecture: Option A (Explicit Processing Leases and Fencing Tokens)
 * - PostgreSQL Schema: NotificationLog with PROCESSING status, claimedBy VARCHAR(64), leaseExpiresAt TIMESTAMPTZ(3)
 *
 * Invariants:
 * 1. Single-statement atomic conditional claim via UPDATE ... WHERE ... RETURNING *.
 * 2. Strict fencing: Every post-claim transition (SENT, SCHEDULED, SKIPPED_*, FAILED, retry) strictly requires:
 *    - Matching id AND teamId.
 *    - Explicit status = 'PROCESSING'::"NotificationStatus".
 *    - Matching claimedBy ownership token.
 *    - Valid, unexpired lease: leaseExpiresAt IS NOT NULL AND leaseExpiresAt > NOW().
 * 3. Enforces shard and team boundary (id AND teamId match).
 * 4. Bounded retries: Enforces attempts < maxAttempts (default: 5).
 * 5. Expired claim recovery: Allows re-claiming rows in PROCESSING if leaseExpiresAt <= NOW() and attempts < maxAttempts.
 * 6. Terminal attempt exhaustion: If attempts >= maxAttempts, terminally dead-letters unleased rows to FAILED
 *    with error 'MAX_ATTEMPTS_EXHAUSTED' without overwriting terminal states or active leases.
 * 7. Database server time: Evaluates leases against PostgreSQL NOW() to prevent multi-node clock skew.
 * 8. Concurrency safety: Zero-row claim is treated as normal concurrency outcome (never throws).
 * 9. Token length bounded: Claim tokens strictly fit within PostgreSQL VARCHAR(64).
 */

import crypto from 'node:crypto';

export const DEFAULT_NOTIFICATION_LEASE_SECONDS = 30;
export const DEFAULT_NOTIFICATION_MAX_ATTEMPTS = 5;

export type NotificationStatusValue =
  | 'PENDING'
  | 'SCHEDULED'
  | 'PROCESSING'
  | 'SENT'
  | 'SKIPPED_PREFERENCE'
  | 'SKIPPED_NO_DEVICE'
  | 'SKIPPED_OBSOLETE'
  | 'FAILED';

export interface ClaimNotificationInput {
  notificationLogId: string;
  teamId: string;
  workerId?: string;
  leaseDurationSeconds?: number;
  maxAttempts?: number;
  now?: Date;
}

export interface ClaimedNotificationRow {
  id: string;
  teamId: string;
  recipientUserId: string;
  category: 'SHIFTS' | 'SWAPS' | 'BILLING';
  type: string;
  urgent: boolean;
  dedupeKey: string;
  status: NotificationStatusValue;
  scheduledFor: Date | null;
  sentAt: Date | null;
  attempts: number;
  claimedBy: string | null;
  leaseExpiresAt: Date | null;
  expoTicketIds: string[] | null;
  payload: any;
  error: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export type ClaimRejectionReason =
  | 'CLAIMED'
  | 'ALREADY_COMPLETED'
  | 'ACTIVE_LEASE_HELD'
  | 'MAX_ATTEMPTS_EXHAUSTED'
  | 'NOT_FOUND'
  | 'SHARD_OR_TEAM_MISMATCH'
  | 'SCHEDULED_IN_FUTURE'
  | 'CONCURRENCY_LOST';

export interface ClaimNotificationResult {
  claimed: boolean;
  claimToken?: string;
  notification?: ClaimedNotificationRow;
  reason: ClaimRejectionReason;
}

export interface FinalizeNotificationParams {
  id: string;
  teamId: string;
  claimToken: string;
  status: NotificationStatusValue;
  sentAt?: Date | null;
  scheduledFor?: Date | null;
  expoTicketIds?: string[] | null;
  error?: string | null;
  now?: Date;
}

export interface RenewNotificationLeaseParams {
  id: string;
  teamId: string;
  claimToken: string;
  leaseDurationSeconds?: number;
  now?: Date;
}

export interface ReleaseClaimForRetryParams {
  id: string;
  teamId: string;
  claimToken: string;
  error?: string | null;
  now?: Date;
}

export interface RecoverStrandedParams {
  maxAttempts?: number;
  now?: Date;
}

/**
 * Generates an opaque, cryptographically random, collision-resistant claim token.
 * Length is guaranteed <= 50 characters, securely fitting into VARCHAR(64).
 */
export function generateNotificationClaimToken(workerId = 'worker'): string {
  const safeWorker = workerId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'w';
  const rand = crypto.randomBytes(12).toString('hex'); // 24 chars
  const ts = Date.now().toString(36); // ~8 chars
  return `${safeWorker}_${rand}_${ts}`;
}

/**
 * Atomically claims a notification row in the tenant shard database.
 *
 * Implements single-statement atomic conditional update:
 * 1. Matches id AND teamId.
 * 2. Checks attempts < maxAttempts.
 * 3. Checks eligibility:
 *    - status = 'PENDING'
 *    - OR status = 'SCHEDULED' and scheduledFor <= now
 *    - OR status = 'PROCESSING' and leaseExpiresAt <= now (lease expired)
 * 4. Atomically sets:
 *    - status = 'PROCESSING'
 *    - claimedBy = claimToken
 *    - leaseExpiresAt = now + leaseDurationSeconds (using PostgreSQL NOW())
 *    - attempts = attempts + 1
 *    - updatedAt = now
 * 5. Returns the claimed row on success, or structured rejection reason on 0 rows affected.
 * 6. If attempts >= maxAttempts, terminally dead-letters unleased rows to FAILED.
 */
export async function claimNotification(
  shardClient: any,
  input: ClaimNotificationInput
): Promise<ClaimNotificationResult> {
  if (!shardClient || typeof shardClient.$queryRaw !== 'function') {
    throw new Error('Valid shard client with $queryRaw capability is required for notification claiming');
  }

  const nowParam = input.now ?? null;
  const leaseDuration = input.leaseDurationSeconds ?? DEFAULT_NOTIFICATION_LEASE_SECONDS;
  const maxAttempts = input.maxAttempts ?? DEFAULT_NOTIFICATION_MAX_ATTEMPTS;
  const claimToken = generateNotificationClaimToken(input.workerId);

  // If a mock test passes input.now, precompute lease expiry date; otherwise rely on PostgreSQL NOW()
  const leaseExpiresAt = input.now ? new Date(input.now.getTime() + leaseDuration * 1000) : null;

  try {
    const rows: ClaimedNotificationRow[] = await shardClient.$queryRaw`
      UPDATE "NotificationLog"
      SET
        "status" = 'PROCESSING'::"NotificationStatus",
        "claimedBy" = ${claimToken},
        "leaseExpiresAt" = COALESCE(${leaseExpiresAt}, NOW() + (${leaseDuration} * INTERVAL '1 second')),
        "attempts" = "attempts" + 1,
        "updatedAt" = COALESCE(${nowParam}, NOW())
      WHERE "id" = ${input.notificationLogId}
        AND "teamId" = ${input.teamId}
        AND "attempts" < ${maxAttempts}
        AND (
          "status" = 'PENDING'::"NotificationStatus"
          OR ("status" = 'SCHEDULED'::"NotificationStatus" AND ("scheduledFor" IS NULL OR "scheduledFor" <= COALESCE(${nowParam}, NOW())))
          OR ("status" = 'PROCESSING'::"NotificationStatus" AND "leaseExpiresAt" IS NOT NULL AND "leaseExpiresAt" <= COALESCE(${nowParam}, NOW()))
        )
      RETURNING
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
        "claimedBy",
        "leaseExpiresAt",
        "expoTicketIds",
        "payload",
        "error",
        "createdAt",
        "updatedAt"
    `;

    if (Array.isArray(rows) && rows.length > 0) {
      return {
        claimed: true,
        claimToken,
        notification: rows[0],
        reason: 'CLAIMED',
      };
    }

    // Zero rows affected: inspect row state for diagnostic reason and dead-letter handling
    if (shardClient.notificationLog && typeof shardClient.notificationLog.findUnique === 'function') {
      try {
        const existing = await shardClient.notificationLog.findUnique({
          where: { id: input.notificationLogId },
          select: {
            teamId: true,
            status: true,
            attempts: true,
            scheduledFor: true,
            leaseExpiresAt: true,
          },
        });

        if (!existing) {
          return { claimed: false, reason: 'NOT_FOUND' };
        }
        if (existing.teamId !== input.teamId) {
          return { claimed: false, reason: 'SHARD_OR_TEAM_MISMATCH' };
        }

        const nowComp = input.now ?? new Date();

        // Finding 2 fix: If attempts >= maxAttempts, check if eligible for terminal FAILED dead-lettering
        if (existing.attempts >= maxAttempts) {
          const terminalStates = ['SENT', 'FAILED', 'SKIPPED_PREFERENCE', 'SKIPPED_NO_DEVICE', 'SKIPPED_OBSOLETE'];
          if (!terminalStates.includes(existing.status)) {
            const isActivelyLeased =
              existing.status === 'PROCESSING' &&
              existing.leaseExpiresAt &&
              new Date(existing.leaseExpiresAt).getTime() > nowComp.getTime();

            // Only mark FAILED if not actively leased by another live worker
            if (!isActivelyLeased && typeof shardClient.$executeRaw === 'function') {
              try {
                await shardClient.$executeRaw`
                  UPDATE "NotificationLog"
                  SET
                    "status" = 'FAILED'::"NotificationStatus",
                    "error" = 'MAX_ATTEMPTS_EXHAUSTED: Reached maximum delivery attempt limit',
                    "claimedBy" = NULL,
                    "leaseExpiresAt" = NULL,
                    "updatedAt" = COALESCE(${nowParam}, NOW())
                  WHERE "id" = ${input.notificationLogId}
                    AND "teamId" = ${input.teamId}
                    AND "attempts" >= ${maxAttempts}
                    AND "status" NOT IN ('SENT'::"NotificationStatus", 'FAILED'::"NotificationStatus", 'SKIPPED_PREFERENCE'::"NotificationStatus", 'SKIPPED_NO_DEVICE'::"NotificationStatus", 'SKIPPED_OBSOLETE'::"NotificationStatus")
                    AND ("status" != 'PROCESSING'::"NotificationStatus" OR "leaseExpiresAt" IS NULL OR "leaseExpiresAt" <= COALESCE(${nowParam}, NOW()))
                `;
              } catch {
                // Non-blocking best-effort cleanup
              }
            }
          }
          return { claimed: false, reason: 'MAX_ATTEMPTS_EXHAUSTED' };
        }

        if (
          existing.status === 'PROCESSING' &&
          existing.leaseExpiresAt &&
          new Date(existing.leaseExpiresAt).getTime() > nowComp.getTime()
        ) {
          return { claimed: false, reason: 'ACTIVE_LEASE_HELD' };
        }
        if (
          existing.status === 'SCHEDULED' &&
          existing.scheduledFor &&
          new Date(existing.scheduledFor).getTime() > nowComp.getTime()
        ) {
          return { claimed: false, reason: 'SCHEDULED_IN_FUTURE' };
        }
        return { claimed: false, reason: 'ALREADY_COMPLETED' };
      } catch {
        // Fallback if diagnostic query encounters error
        return { claimed: false, reason: 'CONCURRENCY_LOST' };
      }
    }

    return { claimed: false, reason: 'CONCURRENCY_LOST' };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to claim notification ${input.notificationLogId}: ${msg}`);
  }
}

/**
 * Fenced notification finalization.
 *
 * Guarantees that only the worker holding the exact claimToken AND an unexpired lease in status PROCESSING
 * can transition the notification out of PROCESSING.
 *
 * Returns true if the state was updated (1 row affected), or false if ownership was lost (0 rows).
 */
export async function finalizeNotification(
  shardClient: any,
  params: FinalizeNotificationParams
): Promise<boolean> {
  if (!shardClient || typeof shardClient.$executeRaw !== 'function') {
    throw new Error('Valid shard client with $executeRaw capability is required for notification finalization');
  }

  const nowParam = params.now ?? null;

  try {
    const affectedCount: number = await shardClient.$executeRaw`
      UPDATE "NotificationLog"
      SET
        "status" = ${params.status}::"NotificationStatus",
        "claimedBy" = NULL,
        "leaseExpiresAt" = NULL,
        "sentAt" = ${params.sentAt ?? null},
        "scheduledFor" = ${params.scheduledFor ?? null},
        "expoTicketIds" = ${params.expoTicketIds ?? null},
        "error" = ${params.error ?? null},
        "updatedAt" = COALESCE(${nowParam}, NOW())
      WHERE "id" = ${params.id}
        AND "teamId" = ${params.teamId}
        AND "status" = 'PROCESSING'::"NotificationStatus"
        AND "claimedBy" = ${params.claimToken}
        AND "leaseExpiresAt" IS NOT NULL
        AND "leaseExpiresAt" > COALESCE(${nowParam}, NOW())
    `;

    return affectedCount === 1;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to finalize notification ${params.id} to ${params.status}: ${msg}`);
  }
}

/**
 * Fenced lease renewal.
 *
 * Extends the lease duration for an actively processing notification in status PROCESSING.
 * Returns true if the lease was renewed, or false if ownership was lost.
 */
export async function renewNotificationLease(
  shardClient: any,
  params: RenewNotificationLeaseParams
): Promise<boolean> {
  if (!shardClient || typeof shardClient.$executeRaw !== 'function') {
    throw new Error('Valid shard client with $executeRaw capability is required for lease renewal');
  }

  const nowParam = params.now ?? null;
  const leaseDuration = params.leaseDurationSeconds ?? DEFAULT_NOTIFICATION_LEASE_SECONDS;
  const newLeaseExpiresAt = params.now ? new Date(params.now.getTime() + leaseDuration * 1000) : null;

  try {
    const affectedCount: number = await shardClient.$executeRaw`
      UPDATE "NotificationLog"
      SET
        "leaseExpiresAt" = COALESCE(${newLeaseExpiresAt}, NOW() + (${leaseDuration} * INTERVAL '1 second')),
        "updatedAt" = COALESCE(${nowParam}, NOW())
      WHERE "id" = ${params.id}
        AND "teamId" = ${params.teamId}
        AND "status" = 'PROCESSING'::"NotificationStatus"
        AND "claimedBy" = ${params.claimToken}
        AND "leaseExpiresAt" IS NOT NULL
        AND "leaseExpiresAt" > COALESCE(${nowParam}, NOW())
    `;

    return affectedCount === 1;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to renew lease for notification ${params.id}: ${msg}`);
  }
}

/**
 * Releases a claim back to PENDING for retry following a transient failure.
 *
 * Clears claimedBy and leaseExpiresAt, records the transient error, but preserves attempts count.
 * Returns true if released, or false if ownership was lost.
 */
export async function releaseClaimForRetry(
  shardClient: any,
  params: ReleaseClaimForRetryParams
): Promise<boolean> {
  if (!shardClient || typeof shardClient.$executeRaw !== 'function') {
    throw new Error('Valid shard client with $executeRaw capability is required for releasing claim');
  }

  const nowParam = params.now ?? null;

  try {
    const affectedCount: number = await shardClient.$executeRaw`
      UPDATE "NotificationLog"
      SET
        "status" = 'PENDING'::"NotificationStatus",
        "claimedBy" = NULL,
        "leaseExpiresAt" = NULL,
        "error" = ${params.error ?? null},
        "updatedAt" = COALESCE(${nowParam}, NOW())
      WHERE "id" = ${params.id}
        AND "teamId" = ${params.teamId}
        AND "status" = 'PROCESSING'::"NotificationStatus"
        AND "claimedBy" = ${params.claimToken}
        AND "leaseExpiresAt" IS NOT NULL
        AND "leaseExpiresAt" > COALESCE(${nowParam}, NOW())
    `;

    return affectedCount === 1;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Failed to release claim for notification ${params.id}: ${msg}`);
  }
}

/**
 * Recovers crash-exhausted stranded notifications.
 *
 * Dead-letters any rows stuck in PROCESSING whose lease has expired and whose attempts have
 * reached or exceeded maxAttempts.
 * Returns the count of recovered rows.
 */
export async function recoverStrandedNotifications(
  shardClient: any,
  params?: RecoverStrandedParams
): Promise<number> {
  if (!shardClient || typeof shardClient.$executeRaw !== 'function') {
    return 0;
  }

  const nowParam = params?.now ?? null;
  const maxAttempts = params?.maxAttempts ?? DEFAULT_NOTIFICATION_MAX_ATTEMPTS;

  try {
    const affectedCount: number = await shardClient.$executeRaw`
      UPDATE "NotificationLog"
      SET
        "status" = 'FAILED'::"NotificationStatus",
        "error" = 'MAX_ATTEMPTS_EXHAUSTED: Notification processing lease expired with attempts exhausted',
        "claimedBy" = NULL,
        "leaseExpiresAt" = NULL,
        "updatedAt" = COALESCE(${nowParam}, NOW())
      WHERE "status" = 'PROCESSING'::"NotificationStatus"
        AND "leaseExpiresAt" IS NOT NULL
        AND "leaseExpiresAt" <= COALESCE(${nowParam}, NOW())
        AND "attempts" >= ${maxAttempts}
    `;

    return affectedCount;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[NOTIFICATION_CLAIM] Failed to recover stranded notifications: ${msg}`);
    return 0;
  }
}
