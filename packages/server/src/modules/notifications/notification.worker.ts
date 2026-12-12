/**
 * Notification Background Worker (Phase 2.2 / Stage 2.2B)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy), Section 6.4 (Send decision)
 * - PRD Section 5.8 (FR-111..FR-127), Section 5.9 (FR-128..FR-139)
 * - PRD FR-120: Obsolete notification drop (shift ended/deleted, swap resolved)
 * - PRD FR-121: Token invalidation on DeviceNotRegistered
 * - PRD AR-04, AR-14, NFR-014
 * - Approved Architecture: Option A (Explicit Processing Leases and Fencing Tokens)
 *
 * INVARIANTS:
 * 1. Multi-Device Acceptance Policy:
 *    If at least ONE Expo push ticket is accepted (status: 'ok'), the notification is finalized as SENT.
 *    IMPORTANT: An accepted Expo ticket acknowledges receipt by the Expo relay server;
 *    it DOES NOT guarantee delivery to the physical device.
 * 2. Zero Unfenced Updates:
 *    Every database state transition (SENT, SCHEDULED, SKIPPED_*, FAILED, retry) is strictly guarded
 *    by the worker's unique claimToken AND an unexpired leaseExpiresAt > NOW().
 * 3. Shard & Team Isolation:
 *    Resolves the team's shard via resolveTeamShard(teamId) and executes all notification mutations
 *    on that shard database only. Zero cross-shard contamination.
 * 4. Bounded Leases & Maximum Attempts:
 *    Enforces bounded lease duration (default: 30s) and max attempts (default: 5).
 *    Transitions permanently failing notifications or attempt-exhausted notifications to FAILED.
 * 5. Safe Concurrency:
 *    Treats 0-row claim rejections (already completed, active lease held, etc.) as normal concurrency
 *    outcomes without throwing.
 * 6. Secret Redaction:
 *    Never logs full push tokens, auth tokens, or private payload contents.
 */

import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import { getShard0Client, getShard1Client, getDirectoryClient } from '../../db/client.js';
import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { NotificationJobPayload } from '../../infra/bullmq/bullmq.types.js';
import { ExpoPushClient, ExpoPushMessage, ExpoSendBatchResult } from '../../infra/expo/expo.client.js';
import { NotificationRecipientResolver, ResolvedRecipientContext } from './recipient.resolver.js';
import { evaluateQuietHours } from './quiet-hours.js';
import { isShiftNoticeUrgentByEarliestDelivery } from './notification.service.js';
import {
  claimNotification,
  finalizeNotification,
  renewNotificationLease,
  releaseClaimForRetry,
  recoverStrandedNotifications,
  DEFAULT_NOTIFICATION_LEASE_SECONDS,
  DEFAULT_NOTIFICATION_MAX_ATTEMPTS,
  NotificationStatusValue,
  ClaimNotificationResult,
} from './notification.claim.js';

export interface NotificationWorkerOutcome {
  notificationLogId: string;
  teamId: string;
  status:
  | 'SENT'
  | 'SCHEDULED'
  | 'SKIPPED_PREFERENCE'
  | 'SKIPPED_NO_DEVICE'
  | 'SKIPPED_OBSOLETE'
  | 'FAILED'
  | 'RETRY_SCHEDULED'
  | 'CLAIM_SKIPPED'
  | 'LOST_OWNERSHIP'
  | 'INVALID_PAYLOAD';
  ticketIds?: string[];
  scheduledFor?: Date;
  reason?: string;
  attempts?: number;
}

export interface NotificationWorkerDependencies {
  workerId?: string;
  getShardClientForTeam?: (teamId: string) => ShardPrismaClient | null;
  directoryPrisma?: DirectoryPrismaClient | (() => DirectoryPrismaClient | null);
  recipientResolver?: NotificationRecipientResolver;
  expoClient?: ExpoPushClient;
  leaseDurationSeconds?: number;
  maxAttempts?: number;
  now?: () => Date;
  heartbeatIntervalMs?: number;
  maxProcessingTimeoutMs?: number;
}

export class NotificationWorker {
  public readonly workerId: string;
  public readonly leaseDurationSeconds: number;
  public readonly maxAttempts: number;
  public readonly heartbeatIntervalMs: number;
  public readonly maxProcessingTimeoutMs: number;

  private readonly getShardClient: (teamId: string) => ShardPrismaClient | null;
  private readonly getDirClient: () => DirectoryPrismaClient | null;
  private readonly recipientResolver: NotificationRecipientResolver;
  private readonly expoClient: ExpoPushClient;
  private readonly nowFn: () => Date;

  constructor(deps?: NotificationWorkerDependencies) {
    this.workerId = deps?.workerId ?? `worker-${Math.random().toString(36).substring(2, 10)}`;
    this.leaseDurationSeconds = deps?.leaseDurationSeconds ?? DEFAULT_NOTIFICATION_LEASE_SECONDS;
    this.maxAttempts = deps?.maxAttempts ?? DEFAULT_NOTIFICATION_MAX_ATTEMPTS;
    this.heartbeatIntervalMs =
      deps?.heartbeatIntervalMs ?? Math.max(1000, Math.floor((this.leaseDurationSeconds * 1000) / 3));
    this.maxProcessingTimeoutMs = deps?.maxProcessingTimeoutMs ?? 60_000;
    this.nowFn = deps?.now ?? (() => new Date());

    if (deps?.getShardClientForTeam) {
      this.getShardClient = deps.getShardClientForTeam;
    } else {
      this.getShardClient = (teamId: string) => {
        const shardIdx = resolveTeamShard(teamId);
        return shardIdx === 0 ? getShard0Client() : getShard1Client();
      };
    }

    if (typeof deps?.directoryPrisma === 'function') {
      this.getDirClient = deps.directoryPrisma;
    } else if (deps?.directoryPrisma) {
      this.getDirClient = () => deps.directoryPrisma as DirectoryPrismaClient;
    } else {
      this.getDirClient = () => getDirectoryClient();
    }

    this.recipientResolver = deps?.recipientResolver ?? new NotificationRecipientResolver({
      directoryPrisma: this.getDirClient,
    });

    this.expoClient = deps?.expoClient ?? new ExpoPushClient();
  }

  /**
   * Processes a notification job from the BullMQ queue or recovery pipeline.
   *
   * Complete 10-step pipeline:
   * 1. Validate payload.
   * 2. Resolve target team shard client.
   * 3. Atomically claim notification in PostgreSQL with unique claim token and lease.
   * 4. Check whether target entity has become obsolete (shift ended/deleted, swap resolved).
   * 5. Resolve recipient settings and active devices from Directory DB.
   * 6. Check user notification category preference (SHIFTS, SWAPS, BILLING).
   * 7. Check active push token availability.
   * 8. Check quiet-hours window against recipient timezone (bypass if urgent).
   * 9. Dispatch to Expo Push HTTP relay service and handle DeviceNotRegistered token invalidation.
   * 10. Finalize state transition using fenced update (SENT if >=1 ticket ok, FAILED/retry otherwise).
   */
  public async processNotification(payload: NotificationJobPayload): Promise<NotificationWorkerOutcome> {
    const { notificationLogId, teamId, recipientUserId, category, type, urgent } = payload;

    // 1. Validate payload
    if (!notificationLogId || !teamId || !recipientUserId) {
      return {
        notificationLogId: notificationLogId || 'unknown',
        teamId: teamId || 'unknown',
        status: 'INVALID_PAYLOAD',
        reason: 'Missing required fields in NotificationJobPayload',
      };
    }

    // 2. Resolve shard client
    const shardClient = this.getShardClient(teamId);
    if (!shardClient) {
      const err = `Shard database connection unavailable for team ${teamId}`;
      console.error(`[NOTIFICATION_WORKER] ${err}`);
      throw new Error(err); // Transient database connection failure: let BullMQ retry
    }

    const now = this.nowFn();

    // 3. Atomically claim notification
    let claimResult: ClaimNotificationResult;
    try {
      claimResult = await claimNotification(shardClient, {
        notificationLogId,
        teamId,
        workerId: this.workerId,
        leaseDurationSeconds: this.leaseDurationSeconds,
        maxAttempts: this.maxAttempts,
        now,
      });
    } catch (claimErr: unknown) {
      const msg = claimErr instanceof Error ? claimErr.message : String(claimErr);
      console.error(`[NOTIFICATION_WORKER] Database error claiming notification ${notificationLogId}: ${msg}`);
      throw claimErr; // Propagate database error for BullMQ exponential backoff
    }

    if (!claimResult.claimed || !claimResult.claimToken || !claimResult.notification) {
      // Normal concurrency outcome (already sent, active lease held by peer, or max attempts reached)
      return {
        notificationLogId,
        teamId,
        status: 'CLAIM_SKIPPED',
        reason: claimResult.reason,
      };
    }

    const notification = claimResult.notification;
    const claimToken = claimResult.claimToken;
    const attempts = notification.attempts;

    try {
      // 4. Check Obsolete Notification Conditions (PRD Section 6.4 Step 70, FR-120)
      const isObsolete = await this.checkIsObsolete(shardClient, notification, now);
      if (isObsolete.obsolete) {
        const finalized = await finalizeNotification(shardClient, {
          id: notification.id,
          teamId: notification.teamId,
          claimToken,
          status: 'SKIPPED_OBSOLETE',
          error: isObsolete.reason,
          now: this.nowFn(),
        });
        if (!finalized) {
          return { notificationLogId, teamId, status: 'LOST_OWNERSHIP', reason: 'Lease expired during obsolete check' };
        }
        return {
          notificationLogId,
          teamId,
          status: 'SKIPPED_OBSOLETE',
          reason: isObsolete.reason,
          attempts,
        };
      }

      // 5. Resolve recipient settings and active devices from Directory DB
      let recipientContext: ResolvedRecipientContext;
      try {
        recipientContext = await this.recipientResolver.resolveRecipient(recipientUserId);
      } catch (dirErr: unknown) {
        // Directory DB failure is transient: release claim and throw for BullMQ retry
        const msg = dirErr instanceof Error ? dirErr.message : String(dirErr);
        console.error(`[NOTIFICATION_WORKER] Directory resolver error for user ${recipientUserId}: ${msg}`);
        await releaseClaimForRetry(shardClient, {
          id: notification.id,
          teamId: notification.teamId,
          claimToken,
          error: `DIRECTORY_LOOKUP_ERROR: ${msg}`,
          now: this.nowFn(),
        });
        throw dirErr;
      }

      const { settings, activePushTokens, hasActiveDevices } = recipientContext;

      // 6. Check user notification category preference (PRD Step 72)
      let preferenceAllowed = true;
      if (category === 'SHIFTS') {
        preferenceAllowed = settings.notify.shifts;
      } else if (category === 'SWAPS') {
        preferenceAllowed = settings.notify.swaps;
      } else if (category === 'BILLING') {
        preferenceAllowed = settings.notify.billing;
      }

      if (!preferenceAllowed) {
        const finalized = await finalizeNotification(shardClient, {
          id: notification.id,
          teamId: notification.teamId,
          claimToken,
          status: 'SKIPPED_PREFERENCE',
          now: this.nowFn(),
        });
        if (!finalized) {
          return { notificationLogId, teamId, status: 'LOST_OWNERSHIP', reason: 'Lease expired during preference check' };
        }
        return {
          notificationLogId,
          teamId,
          status: 'SKIPPED_PREFERENCE',
          reason: `User disabled notifications for category ${category}`,
          attempts,
        };
      }

      // 7. Check device availability (PRD Step 73)
      if (!hasActiveDevices || activePushTokens.length === 0) {
        const finalized = await finalizeNotification(shardClient, {
          id: notification.id,
          teamId: notification.teamId,
          claimToken,
          status: 'SKIPPED_NO_DEVICE',
          now: this.nowFn(),
        });
        if (!finalized) {
          return { notificationLogId, teamId, status: 'LOST_OWNERSHIP', reason: 'Lease expired during device check' };
        }
        return {
          notificationLogId,
          teamId,
          status: 'SKIPPED_NO_DEVICE',
          reason: 'No active push tokens registered for recipient',
          attempts,
        };
      }

      // 8. Check quiet-hours window (PRD Step 75, FR-117, FR-118)
      const qhEvaluation = evaluateQuietHours({
        now: this.nowFn(),
        quietHours: {
          enabled: settings.quietHours.enabled,
          start: settings.quietHours.start,
          end: settings.quietHours.end,
          timeZone: settings.timeZone,
        },
        urgent: notification.urgent,
      });

      // PRD FR-117 extended urgency rule: a shift notice is also urgent when
      // shiftStart < earliestNormalDelivery + 2 hours (bypassing quiet hours).
      let bypassQuietHoursForImminentShift = false;
      if (
        qhEvaluation.shouldDelay &&
        qhEvaluation.scheduledFor &&
        notification.category === 'SHIFTS' &&
        typeof notification.payload === 'object' &&
        notification.payload !== null
      ) {
        const shiftStartsAt = (notification.payload as Record<string, unknown>).startsAt;
        if (typeof shiftStartsAt === 'string' && shiftStartsAt.trim() !== '') {
          bypassQuietHoursForImminentShift = isShiftNoticeUrgentByEarliestDelivery(
            shiftStartsAt,
            qhEvaluation.scheduledFor
          );
        }
      }

      if (qhEvaluation.shouldDelay && qhEvaluation.scheduledFor && !bypassQuietHoursForImminentShift) {
        const scheduledTime = qhEvaluation.scheduledFor;
        const finalized = await finalizeNotification(shardClient, {
          id: notification.id,
          teamId: notification.teamId,
          claimToken,
          status: 'SCHEDULED',
          scheduledFor: scheduledTime,
          now: this.nowFn(),
        });
        if (!finalized) {
          return { notificationLogId, teamId, status: 'LOST_OWNERSHIP', reason: 'Lease expired during quiet-hours scheduling' };
        }
        return {
          notificationLogId,
          teamId,
          status: 'SCHEDULED',
          scheduledFor: scheduledTime,
          reason: `Quiet hours active in ${settings.timeZone} until ${scheduledTime.toISOString()}`,
          attempts,
        };
      }

      // 9. Dispatch to Expo Push HTTP relay service with heartbeat lease renewal
      const title = this.resolveTitle(notification);
      const body = this.resolveBody(notification);
      const dispatchStartedAt = this.nowFn();
      const channelId =
        notification.category === 'SHIFTS'
          ? 'shifts'
          : notification.category === 'SWAPS'
            ? 'swaps'
            : notification.category === 'BILLING'
              ? 'billing'
              : 'default';

      const pushMessage: ExpoPushMessage = {
        to: activePushTokens,
        title,
        body,
        channelId,
        data: {
          notificationLogId: notification.id,
          teamId: notification.teamId,
          recipientUserId: notification.recipientUserId,
          sentAt: dispatchStartedAt.toISOString(),
          category: notification.category,
          type: notification.type,
          ...(typeof notification.payload === 'object' && notification.payload !== null
            ? (notification.payload as Record<string, unknown>)
            : {}),
        },
        sound: 'default',
        priority:
          notification.urgent ||
            notification.category === 'SHIFTS' ||
            notification.category === 'SWAPS'
            ? 'high'
            : 'default',
      };

      const createdAtMs = notification.createdAt
        ? new Date(notification.createdAt).getTime()
        : dispatchStartedAt.getTime();
      const createdToDispatchMs = Math.max(0, dispatchStartedAt.getTime() - createdAtMs);

      const heartbeat = this.startHeartbeat(shardClient, notification.id, notification.teamId, claimToken);
      let sendResult: ExpoSendBatchResult;
      const relayStartWallMs = Date.now();
      try {
        sendResult = await this.expoClient.sendPushNotifications([pushMessage]);
        const expoRelayMs = Math.max(0, Date.now() - relayStartWallMs);
        console.info(
          `[NOTIFICATION_DISPATCH_TIMING] id=${notification.id} type=${notification.type} channel=${channelId} devices=${activePushTokens.length} createdToDispatchMs=${createdToDispatchMs}ms expoRelayMs=${expoRelayMs}ms`
        );
      } catch (expoErr: unknown) {
        await heartbeat.stop();
        if (heartbeat.hasLostOwnership()) {
          console.warn(
            `[NOTIFICATION_WORKER] Notification ${notification.id} lost ownership during failed Expo dispatch`
          );
          return {
            notificationLogId,
            teamId,
            status: 'LOST_OWNERSHIP',
            reason: 'Lease expired or stolen during Expo HTTP call',
            attempts,
          };
        }

        // Network or client exception during HTTP dispatch
        const msg = expoErr instanceof Error ? expoErr.message : String(expoErr);
        console.error(`[NOTIFICATION_WORKER] HTTP error dispatching to Expo relay: ${msg}`);

        if (attempts < this.maxAttempts) {
          await releaseClaimForRetry(shardClient, {
            id: notification.id,
            teamId: notification.teamId,
            claimToken,
            error: `EXPO_HTTP_ERROR: ${msg}`,
            now: this.nowFn(),
          });
          throw expoErr; // Let BullMQ retry with exponential backoff
        } else {
          await finalizeNotification(shardClient, {
            id: notification.id,
            teamId: notification.teamId,
            claimToken,
            status: 'FAILED',
            error: `MAX_ATTEMPTS_EXHAUSTED: ${msg}`,
            now: this.nowFn(),
          });
          return {
            notificationLogId,
            teamId,
            status: 'FAILED',
            reason: `Max attempts (${this.maxAttempts}) reached. Last error: ${msg}`,
            attempts,
          };
        }
      }

      await heartbeat.stop();

      // Check if ownership was lost while dispatch was in flight
      if (heartbeat.hasLostOwnership()) {
        console.warn(
          `[NOTIFICATION_WORKER] Ownership lost for notification ${notification.id} during Expo dispatch; aborting finalization to prevent race`
        );
        // Note: Push message was already sent to Expo relay (at-least-once delivery)
        return {
          notificationLogId,
          teamId,
          status: 'LOST_OWNERSHIP',
          ticketIds: sendResult.successfulTickets.length > 0 ? sendResult.successfulTickets : undefined,
          reason: 'Lease expired or stolen during external HTTP dispatch; notification was relayed to Expo (at-least-once semantics)',
          attempts,
        };
      }

      // Invalidate DeviceNotRegistered tokens immediately in Directory DB (FR-121)
      if (sendResult.deviceNotRegisteredTokens.length > 0) {
        await this.invalidateUnregisteredTokens(
          notification.recipientUserId,
          recipientContext.devices,
          sendResult.deviceNotRegisteredTokens
        );
      }

      // 10. Multi-Device Finalization Policy
      // INVARIANT: If >= 1 Expo ticket was accepted, record SENT.
      // (Note: Expo ticket acceptance confirms receipt by relay, not guaranteed device delivery).
      if (sendResult.successfulTickets.length > 0) {
        await this.persistPushTickets(
          notification,
          recipientContext.devices,
          sendResult.ticketResults
        );

        const finalized = await finalizeNotification(shardClient, {
          id: notification.id,
          teamId: notification.teamId,
          claimToken,
          status: 'SENT',
          sentAt: this.nowFn(),
          expoTicketIds: sendResult.successfulTickets,
          error: null,
          now: this.nowFn(),
        });

        if (!finalized) {
          console.error(
            `[NOTIFICATION_WORKER] CRITICAL: Tickets accepted by Expo relay (${sendResult.successfulTickets.join(
              ', '
            )}), but PostgreSQL finalization failed due to lost lease for notification ${notification.id}. Push was already delivered to Expo (at-least-once).`
          );
          return {
            notificationLogId,
            teamId,
            status: 'LOST_OWNERSHIP',
            ticketIds: sendResult.successfulTickets,
            reason: 'Tickets accepted by Expo relay, but PostgreSQL lease expired before finalization',
            attempts,
          };
        }

        return {
          notificationLogId,
          teamId,
          status: 'SENT',
          ticketIds: sendResult.successfulTickets,
          attempts,
        };
      }

      // All tickets failed
      if (sendResult.hasTransientFailures) {
        const transientMsg = sendResult.transientErrors.join('; ');
        if (attempts < this.maxAttempts) {
          const released = await releaseClaimForRetry(shardClient, {
            id: notification.id,
            teamId: notification.teamId,
            claimToken,
            error: `TRANSIENT_EXPO_FAILURE: ${transientMsg}`,
            now: this.nowFn(),
          });
          if (!released) {
            return {
              notificationLogId,
              teamId,
              status: 'LOST_OWNERSHIP',
              reason: 'Lease lost before transient failure retry could be recorded',
              attempts,
            };
          }
          throw new Error(`Transient Expo push failure: ${transientMsg}`);
        } else {
          const finalized = await finalizeNotification(shardClient, {
            id: notification.id,
            teamId: notification.teamId,
            claimToken,
            status: 'FAILED',
            error: `MAX_ATTEMPTS_EXHAUSTED: ${transientMsg}`,
            now: this.nowFn(),
          });
          if (!finalized) {
            return {
              notificationLogId,
              teamId,
              status: 'LOST_OWNERSHIP',
              reason: 'Lease lost before terminal failure could be recorded',
              attempts,
            };
          }
          return {
            notificationLogId,
            teamId,
            status: 'FAILED',
            reason: `Max attempts reached after transient failures: ${transientMsg}`,
            attempts,
          };
        }
      }

      // Permanent ticket failures (e.g. all tokens unregistered, invalid credentials)
      const permanentMsg = sendResult.permanentErrors.join('; ') || 'Permanent ticket error from Expo relay';
      const finalized = await finalizeNotification(shardClient, {
        id: notification.id,
        teamId: notification.teamId,
        claimToken,
        status: 'FAILED',
        error: permanentMsg,
        now: this.nowFn(),
      });
      if (!finalized) {
        return {
          notificationLogId,
          teamId,
          status: 'LOST_OWNERSHIP',
          reason: 'Lease lost before permanent ticket failure could be recorded',
          attempts,
        };
      }

      return {
        notificationLogId,
        teamId,
        status: 'FAILED',
        reason: permanentMsg,
        attempts,
      };
    } catch (pipelineErr: unknown) {
      // Re-throw transient errors intended for BullMQ retry
      throw pipelineErr;
    }
  }

  /**
   * BullMQ-compatible job handler interface.
   */
  public async processJob(job: { data: NotificationJobPayload }): Promise<NotificationWorkerOutcome> {
    return this.processNotification(job.data);
  }

  /**
   * Dead-letters stranded notifications in PROCESSING state whose lease has expired across max attempts.
   */
  public async recoverStranded(shardClient: any): Promise<number> {
    return recoverStrandedNotifications(shardClient, {
      maxAttempts: this.maxAttempts,
      now: this.nowFn(),
    });
  }

  /**
   * Encapsulated heartbeat controller for an in-flight claimed notification.
   * Periodically renews leaseExpiresAt in the shard database to prevent premature
   * lease expiration during slow external Expo HTTP push relay requests.
   *
   * Invariants:
   * 1. Mutual exclusion: Recursive setTimeout guarantees no two renewals overlap.
   * 2. Strict fencing: Re-uses renewNotificationLease with id, teamId, claimToken, and leaseExpiresAt > NOW().
   * 3. Settle on stop: stop() awaits any in-flight renewal so no query races against final state transitions.
   * 4. Bounded duration: Halts after maxProcessingTimeoutMs to prevent zombie locks on hung operations.
   */
  private startHeartbeat(
    shardClient: any,
    notificationId: string,
    teamId: string,
    claimToken: string
  ): {
    stop: () => Promise<void>;
    hasLostOwnership: () => boolean;
    getRenewalCount: () => number;
  } {
    let stopped = false;
    let ownershipLost = false;
    let renewalCount = 0;
    let activeRenewalPromise: Promise<void> | null = null;
    let timer: NodeJS.Timeout | null = null;
    const startTime = Date.now();

    const intervalMs = this.heartbeatIntervalMs;
    const maxDurationMs = this.maxProcessingTimeoutMs;

    const scheduleNext = () => {
      if (stopped || ownershipLost) {
        return;
      }

      const elapsed = Date.now() - startTime;
      if (elapsed >= maxDurationMs) {
        console.warn(
          `[NOTIFICATION_WORKER] Notification ${notificationId} reached maximum renewal ceiling (${maxDurationMs}ms); halting heartbeat`
        );
        return;
      }

      timer = setTimeout(async () => {
        timer = null;
        if (stopped || ownershipLost) {
          return;
        }

        // Mutual exclusion: Execute renewal and retain promise to prevent overlapping
        activeRenewalPromise = (async () => {
          try {
            const renewed = await renewNotificationLease(shardClient, {
              id: notificationId,
              teamId,
              claimToken,
              leaseDurationSeconds: this.leaseDurationSeconds,
              now: this.nowFn(),
            });

            if (!renewed) {
              ownershipLost = true;
              console.warn(
                `[NOTIFICATION_WORKER] Heartbeat renewal reported lost ownership for notification ${notificationId} (token: ${claimToken})`
              );
            } else {
              renewalCount++;
            }
          } catch (err: unknown) {
            // Transient database error during renewal query
            const msg = err instanceof Error ? err.message : String(err);
            console.error(
              `[NOTIFICATION_WORKER] Heartbeat lease renewal threw error for notification ${notificationId}: ${msg}`
            );
          } finally {
            activeRenewalPromise = null;
          }
        })();

        await activeRenewalPromise;

        // Recursively schedule next renewal tick only after previous renewal has completed
        if (!stopped && !ownershipLost) {
          scheduleNext();
        }
      }, intervalMs);

      if (timer && typeof timer.unref === 'function') {
        timer.unref();
      }
    };

    scheduleNext();

    const stop = async (): Promise<void> => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (activeRenewalPromise) {
        await activeRenewalPromise;
      }
    };

    return {
      stop,
      hasLostOwnership: () => ownershipLost,
      getRenewalCount: () => renewalCount,
    };
  }

  /**
   * Evaluates whether a notification is obsolete prior to recipient lookup.
   *
   * PRD Section 6.4 Step 70 & FR-120:
   * - Shift notice: Obsolete if shift was deleted or has ended (endsAt <= now).
   *   If scheduled notice: also obsolete if shift has already started (startsAt <= now).
   * - Swap notice: Obsolete if swap is no longer pending (status not in PENDING_COLLEAGUE, PENDING_MANAGER).
   */
  private async checkIsObsolete(
    shardClient: any,
    notification: any,
    now: Date
  ): Promise<{ obsolete: boolean; reason?: string }> {
    const payload = typeof notification.payload === 'object' && notification.payload !== null
      ? (notification.payload as Record<string, unknown>)
      : {};

    // Check shift notices
    if (payload.shiftId && typeof payload.shiftId === 'string' && shardClient.shift?.findUnique) {
      try {
        const shift = await shardClient.shift.findUnique({
          where: { id: payload.shiftId },
          select: { id: true, startsAt: true, endsAt: true, deletedAt: true },
        });

        const isDeletionOrCancelNotice =
          notification.type === 'SHIFT_DELETED' || notification.type === 'SWAP_CANCELLED';

        if (!shift) {
          return { obsolete: true, reason: `OBSOLETE: Target shift ${payload.shiftId} was deleted` };
        }

        if (shift.deletedAt && !isDeletionOrCancelNotice) {
          return { obsolete: true, reason: `OBSOLETE: Target shift ${payload.shiftId} was soft-deleted` };
        }

        const endsAtMs = new Date(shift.endsAt).getTime();
        if (endsAtMs <= now.getTime()) {
          return { obsolete: true, reason: `OBSOLETE: Target shift ${payload.shiftId} has already ended` };
        }

        // PRD T-NOTIF-11: Delayed notifications dropped if shift has started
        if (notification.scheduledFor && shift.startsAt) {
          const startsAtMs = new Date(shift.startsAt).getTime();
          if (startsAtMs <= now.getTime()) {
            return { obsolete: true, reason: `OBSOLETE: Scheduled notification dropped because shift ${payload.shiftId} has already started` };
          }
        }
      } catch (err: unknown) {
        console.warn(`[NOTIFICATION_WORKER] Failed shift obsolete check for ${payload.shiftId}:`, err);
      }
    }

    // Check swap notices (read both swapRequestId written by NotificationService and legacy swapId)
    const targetSwapId =
      typeof payload.swapRequestId === 'string'
        ? payload.swapRequestId
        : typeof payload.swapId === 'string'
          ? payload.swapId
          : null;
    if (targetSwapId && shardClient.swapRequest?.findUnique) {
      try {
        const swap = await shardClient.swapRequest.findUnique({
          where: { id: targetSwapId },
          select: { id: true, status: true },
        });

        if (!swap) {
          return { obsolete: true, reason: `OBSOLETE: Target swap ${targetSwapId} was deleted` };
        }

        // Only non-outcome swap notifications become obsolete once the swap reaches a terminal state.
        // Outcome notices (SWAP_APPROVED, SWAP_REJECTED, SWAP_DECLINED, SWAP_CANCELLED) MUST still deliver.
        const isOutcomeNotice =
          notification.type === 'SWAP_APPROVED' ||
          notification.type === 'SWAP_REJECTED' ||
          notification.type === 'SWAP_DECLINED' ||
          notification.type === 'SWAP_CANCELLED';
        const activeStatuses = ['PENDING_COLLEAGUE', 'PENDING_MANAGER'];
        if (!isOutcomeNotice && !activeStatuses.includes(swap.status)) {
          return { obsolete: true, reason: `OBSOLETE: Swap ${targetSwapId} is in terminal status ${swap.status}` };
        }
      } catch (err: unknown) {
        console.warn(`[NOTIFICATION_WORKER] Failed swap obsolete check for ${targetSwapId}:`, err);
      }
    }

    return { obsolete: false };
  }

  /**
   * Invalidates unregistered push tokens in Directory DB (FR-121).
   *
   * Security invariant: only invalidate exact device records known to belong to the
   * resolved recipient context (userId + deviceId + expoPushToken + sessionId).
   * Legacy device rows without sessionId are not invalidated by send-response alone;
   * receipt processing handles DeviceNotRegistered with its own session-aware rules.
   */
  private async invalidateUnregisteredTokens(
    recipientUserId: string,
    devices: any[],
    tokens: string[]
  ): Promise<void> {
    const dirClient = this.getDirClient();
    if (!dirClient || !dirClient.device?.updateMany) {
      return;
    }

    const tokenSet = new Set(tokens.filter((t): t is string => typeof t === 'string' && t.length > 0));
    if (tokenSet.size === 0) return;

    const targets = devices.filter(
      (d) =>
        d &&
        typeof d.deviceId === 'string' &&
        d.deviceId.length > 0 &&
        typeof d.expoPushToken === 'string' &&
        tokenSet.has(d.expoPushToken) &&
        typeof d.sessionId === 'string' &&
        d.sessionId.length > 0
    );

    if (targets.length === 0) return;

    try {
      await Promise.all(
        targets.map((d) =>
          dirClient.device.updateMany({
            where: {
              userId: recipientUserId,
              deviceId: d.deviceId,
              expoPushToken: d.expoPushToken,
              sessionId: d.sessionId,
            },
            data: { expoPushToken: null },
          })
        )
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[NOTIFICATION_WORKER] Failed to clear invalid tokens in Directory DB: ${msg}`);
    }
  }

  private async persistPushTickets(
    notification: any,
    devices: any[],
    ticketResults: any[]
  ): Promise<void> {
    const dirClient = this.getDirClient();
    if (!dirClient || !(dirClient as any).pushTicket) return;

    const shardIndex = resolveTeamShard(notification.teamId);
    const now = this.nowFn();
    const nextCheckAt = new Date(now.getTime() + 15 * 60 * 1000); // 15-minute delay

    const acceptedResults = ticketResults.filter((r) => r.status === 'ok' && r.ticketId);
    if (acceptedResults.length === 0) return;

    const ticketsToCreate = [];
    for (const res of acceptedResults) {
      const matchedDevice = devices.find((d) => d.expoPushToken === res.recipientToken);
      const deviceId = matchedDevice?.deviceId ?? 'unknown';
      const sessionId = matchedDevice?.sessionId ?? null;

      ticketsToCreate.push({
        ticketId: res.ticketId,
        notificationLogId: notification.id,
        teamId: notification.teamId,
        shardIndex,
        userId: notification.recipientUserId,
        deviceId,
        expoPushToken: res.recipientToken,
        sessionId,
        status: 'PENDING',
        attempts: 0,
        claimGeneration: 0,
        nextCheckAt,
      });
    }

    if (ticketsToCreate.length > 0) {
      try {
        await (dirClient as any).pushTicket.createMany({
          data: ticketsToCreate,
          skipDuplicates: true,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[NOTIFICATION_WORKER] Failed to persist PushTicket rows: ${msg}`);
      }
    }
  }

  private resolveTitle(notification: any): string {
    const payload =
      notification.payload && typeof notification.payload === 'object'
        ? (notification.payload as Record<string, unknown>)
        : {};
    if (notification.category === 'BILLING' && payload.title) {
      return String(payload.title);
    }
    switch (notification.type) {
      case 'SHIFT_ASSIGNED':
        return 'New Shift Assigned';
      case 'SHIFT_UPDATED':
        return 'Shift Updated';
      case 'SHIFT_DELETED':
        return 'Shift Removed';
      case 'SWAP_REQUESTED':
        return 'Shift Swap Request';
      case 'SWAP_ACCEPTED':
      case 'SWAP_COLLEAGUE_ACCEPTED':
        return 'Swap Ready for Approval';
      case 'SWAP_DECLINED':
        return 'Swap Request Declined';
      case 'SWAP_APPROVED':
        return 'Shift Swap Approved';
      case 'SWAP_REJECTED':
        return 'Shift Swap Rejected';
      case 'SWAP_CANCELLED':
        return 'Shift Swap Cancelled';
      default:
        break;
    }
    if (payload.title) {
      return String(payload.title);
    }
    switch (notification.category) {
      case 'SHIFTS':
        return 'Shift Update';
      case 'SWAPS':
        return 'Shift Swap Request';
      case 'BILLING':
        return 'Rota Billing Update';
      default:
        return 'Rota Notification';
    }
  }

  private resolveBody(notification: any): string {
    const payload =
      notification.payload && typeof notification.payload === 'object'
        ? (notification.payload as Record<string, unknown>)
        : {};
    if (payload.body) {
      return String(payload.body);
    }
    const actorName = typeof payload.actorName === 'string' && payload.actorName.trim()
      ? payload.actorName.trim()
      : null;
    const shiftTitle = typeof payload.title === 'string' && payload.title.trim()
      ? payload.title.trim()
      : null;

    switch (notification.type) {
      case 'SHIFT_ASSIGNED':
        return shiftTitle
          ? `You have been assigned to "${shiftTitle}". Open Rota to view shift details.`
          : 'You have been assigned a new shift. Open Rota to view your schedule.';
      case 'SHIFT_UPDATED':
        return shiftTitle
          ? `Your shift "${shiftTitle}" has been updated. Open Rota to review the changes.`
          : 'One of your scheduled shifts has been updated.';
      case 'SHIFT_DELETED':
        return 'A scheduled shift assigned to you has been removed from the schedule.';
      case 'SWAP_REQUESTED':
        return actorName
          ? `${actorName} requested a shift swap with you. Tap to review and respond.`
          : 'A colleague requested a shift swap with you. Tap to review and respond.';
      case 'SWAP_ACCEPTED':
      case 'SWAP_COLLEAGUE_ACCEPTED':
        return actorName
          ? `${actorName} accepted a shift swap. Manager approval is now required.`
          : 'A shift swap was accepted and is ready for Manager approval.';
      case 'SWAP_DECLINED':
        return actorName
          ? `${actorName} declined your shift swap request.`
          : 'Your shift swap request was declined.';
      case 'SWAP_APPROVED':
        return 'Your shift swap request has been approved and the schedule is updated.';
      case 'SWAP_REJECTED':
        return 'Your shift swap request was rejected by a manager.';
      case 'SWAP_CANCELLED':
        return 'A shift swap request involving you has been cancelled.';
      default:
        break;
    }
    switch (notification.category) {
      case 'SHIFTS':
        return 'You have an update to your assigned shift schedule.';
      case 'SWAPS':
        return 'You have a pending shift swap request requiring your attention.';
      case 'BILLING':
        return 'An important update regarding your team subscription requires attention.';
      default:
        return 'You have a new update in Rota.';
    }
  }
}
