/**
 * Push Notification Receipt Worker & Device Hygiene Processor (Phase 2.2 / Stage 2.2C)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.1 (Queues), Section 6.2 (Job policy), Section 6.4 (Send decision)
 * - PRD FR-121: Token invalidation on DeviceNotRegistered
 * - Final Baseline Invariants:
 *   1. Database Authoritative: PushTicket table in Directory DB is the single source of truth for pending receipt work.
 *   2. Claim-Generation Fencing: Monotonically increasing claimGeneration protects against stale worker completions.
 *   3. Structural & Temporal Lease Enforcement: Checked in atomic queries without dynamic CHECK constraints.
 *   4. Exact Token Matching: Invalidates device token strictly matching (userId, deviceId, expoPushToken, sessionId).
 *   5. 2-Hour Hard Ceiling: Unchecked tickets older than 2 hours transition to EXPIRED_UNCHECKED.
 *   6. Zero Resend Trigger: Missing receipts NEVER trigger re-sending notification intents.
 *   7. 7-Day Terminal Retention: Cleans up only terminal records (OK, ERROR, EXPIRED_UNCHECKED).
 */

import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { getDirectoryClient } from '../../db/client.js';
import { ExpoPushClient } from '../../infra/expo/expo.client.js';
import { PushReceiptJobPayload } from '../../infra/bullmq/bullmq.types.js';

export interface ReceiptWorkerOutcome {
  processedCount: number;
  confirmedOkCount: number;
  invalidatedTokensCount: number;
  retriedCount: number;
  expiredCount: number;
  cleanedCount: number;
  errors: string[];
}

export interface ReceiptWorkerDependencies {
  workerId?: string;
  directoryPrisma?: DirectoryPrismaClient | (() => DirectoryPrismaClient | null);
  expoClient?: ExpoPushClient;
  now?: () => Date;
  leaseDurationSeconds?: number;
  maxAttempts?: number;
}

export class PushReceiptWorker {
  public readonly workerId: string;
  public readonly leaseDurationSeconds: number;
  public readonly maxAttempts: number;

  private readonly getDirClient: () => DirectoryPrismaClient | null;
  private readonly expoClient: ExpoPushClient;
  private readonly nowFn: () => Date;

  constructor(deps?: ReceiptWorkerDependencies) {
    this.workerId = deps?.workerId ?? `receipt-worker-${Math.random().toString(36).substring(2, 10)}`;
    this.leaseDurationSeconds = deps?.leaseDurationSeconds ?? 30;
    this.maxAttempts = deps?.maxAttempts ?? 3;
    this.nowFn = deps?.now ?? (() => new Date());

    if (typeof deps?.directoryPrisma === 'function') {
      this.getDirClient = deps.directoryPrisma;
    } else if (deps?.directoryPrisma) {
      this.getDirClient = () => deps.directoryPrisma as DirectoryPrismaClient;
    } else {
      this.getDirClient = () => getDirectoryClient();
    }

    this.expoClient = deps?.expoClient ?? new ExpoPushClient();
  }

  /**
   * Main worker handler for processing receipt check jobs.
   *
   * 4-Stage Execution:
   * 1. Atomically claim due PushTicket rows using FOR UPDATE SKIP LOCKED.
   * 2. Batch-request receipts from Expo Push API (chunked up to 1,000 per request).
   * 3. Evaluate receipts:
   *    - status: 'ok' -> Mark PushTicket OK, clear lease.
   *    - status: 'error' -> Mark PushTicket ERROR; if DeviceNotRegistered AND exact sessionId matches, invalidate token.
   *    - not ready -> If attempts >= 3 or ticket > 2h old -> mark EXPIRED_UNCHECKED; else backoff retry (30m / 60m).
   * 4. Perform bounded cleanup of terminal tickets older than 7 days.
   */
  public async processReceiptsJob(jobData?: PushReceiptJobPayload): Promise<ReceiptWorkerOutcome> {
    const prisma = this.getDirClient();
    if (!prisma) {
      throw new Error('Directory database client is unavailable for push receipt worker');
    }

    const now = this.nowFn();
    const outcome: ReceiptWorkerOutcome = {
      processedCount: 0,
      confirmedOkCount: 0,
      invalidatedTokensCount: 0,
      retriedCount: 0,
      expiredCount: 0,
      cleanedCount: 0,
      errors: [],
    };

    // 1. Atomically claim eligible tickets (due PENDING or expired PROCESSING)
    const claimedTickets = await this.claimEligibleTickets(prisma, jobData?.ticketIds, now);
    if (claimedTickets.length === 0) {
      return outcome;
    }

    outcome.processedCount = claimedTickets.length;

    // 2. Fetch receipts from Expo Push Relay
    const ticketIds = claimedTickets.map((t) => t.ticketId);
    let receiptBatch;
    try {
      receiptBatch = await this.expoClient.getPushNotificationReceipts(ticketIds);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : String(err);
      outcome.errors.push(`Expo API receipt request failed: ${errMsg}`);
      // Release tickets back to PENDING for subsequent retry
      await this.releaseTicketsForRetry(prisma, claimedTickets, now);
      return outcome;
    }

    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);

    // 3. Process individual ticket results with claim-generation fencing
    for (const ticket of claimedTickets) {
      const receipt = receiptBatch.receipts[ticket.ticketId];

      if (receipt) {
        if (receipt.status === 'ok') {
          // Terminal Success
          const updated = await this.finalizeTicketOk(prisma, ticket, now);
          if (updated) outcome.confirmedOkCount++;
        } else {
          // Terminal Error from Expo Relay
          const errorType = receipt.details?.error || 'UNKNOWN_RECEIPT_ERROR';

          if (errorType === 'DeviceNotRegistered' && ticket.sessionId) {
            // Atomic ticket error finalization and exact-session token invalidation in single transaction
            const txResult = await this.finalizeTicketErrorAndInvalidateToken(
              prisma,
              ticket,
              errorType,
              now
            );
            if (txResult.ticketUpdated && txResult.tokenInvalidated) {
              outcome.invalidatedTokensCount++;
            }
          } else {
            const updated = await this.finalizeTicketError(prisma, ticket, errorType, now);
            // Invariant: Legacy tickets lacking reliable sessionId never invalidate device tokens
          }
        }
      } else {
        // Receipt not ready or missing: check attempt count and 2-hour hard deadline
        const nextAttempt = ticket.attempts + 1;
        const isExpired = nextAttempt >= this.maxAttempts || ticket.createdAt < twoHoursAgo;

        if (isExpired) {
          const expired = await this.finalizeTicketExpired(prisma, ticket, now);
          if (expired) outcome.expiredCount++;
        } else {
          // Reschedule with backoff: Attempt 1 -> 30m, Attempt 2 -> 60m
          const backoffMinutes = nextAttempt === 1 ? 30 : 60;
          const nextCheckAt = new Date(now.getTime() + backoffMinutes * 60 * 1000);
          const retried = await this.rescheduleTicketRetry(
            prisma,
            ticket,
            nextAttempt,
            nextCheckAt,
            now
          );
          if (retried) outcome.retriedCount++;
        }
      }
    }

    // 4. Clean up terminal tickets older than 7 days (FR-121 / 7-day retention invariant)
    try {
      const cleaned = await this.cleanupTerminalTickets(prisma, now);
      outcome.cleanedCount = cleaned;
    } catch (err: unknown) {
      outcome.errors.push(`Cleanup error: ${err instanceof Error ? err.message : String(err)}`);
    }

    return outcome;
  }

  /**
   * Atomically claims due tickets using FOR UPDATE SKIP LOCKED and claimGeneration fencing.
   */
  private async claimEligibleTickets(
    prisma: DirectoryPrismaClient,
    specificTicketIds: string[] | undefined,
    now: Date
  ): Promise<any[]> {
    const leaseExpiresAt = new Date(now.getTime() + this.leaseDurationSeconds * 1000);

    try {
      if (specificTicketIds && specificTicketIds.length > 0) {
        return (await prisma.$queryRaw`
          UPDATE "PushTicket"
          SET
            "status" = 'PROCESSING',
            "claimedBy" = ${this.workerId},
            "leaseExpiresAt" = ${leaseExpiresAt},
            "claimGeneration" = "claimGeneration" + 1,
            "updatedAt" = ${now}
          WHERE "id" IN (
            SELECT "id" FROM "PushTicket"
            WHERE "ticketId" = ANY(${specificTicketIds})
              AND (
                "status" = 'PENDING'
                OR ("status" = 'PROCESSING' AND "leaseExpiresAt" < ${now})
              )
            ORDER BY "nextCheckAt" ASC
            LIMIT 100
            FOR UPDATE SKIP LOCKED
          )
          RETURNING *;
        `) as any[];
      }

      return (await prisma.$queryRaw`
        UPDATE "PushTicket"
        SET
          "status" = 'PROCESSING',
          "claimedBy" = ${this.workerId},
          "leaseExpiresAt" = ${leaseExpiresAt},
          "claimGeneration" = "claimGeneration" + 1,
          "updatedAt" = ${now}
        WHERE "id" IN (
          SELECT "id" FROM "PushTicket"
          WHERE (
            ("status" = 'PENDING' AND "nextCheckAt" <= ${now})
            OR ("status" = 'PROCESSING' AND "leaseExpiresAt" < ${now})
          )
          ORDER BY "nextCheckAt" ASC
          LIMIT 100
          FOR UPDATE SKIP LOCKED
        )
        RETURNING *;
      `) as any[];
    } catch {
      return [];
    }
  }

  /**
   * Finalizes ticket as OK, clearing lease and validating claimGeneration fencing.
   */
  private async finalizeTicketOk(
    prisma: DirectoryPrismaClient,
    ticket: any,
    now: Date
  ): Promise<boolean> {
    try {
      const rows: any = await prisma.$executeRaw`
        UPDATE "PushTicket"
        SET
          "status" = 'OK',
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = ${now}
        WHERE "id" = ${ticket.id}
          AND "claimedBy" = ${this.workerId}
          AND "claimGeneration" = ${ticket.claimGeneration}
          AND "leaseExpiresAt" >= ${now};
      `;
      return rows > 0;
    } catch {
      return false;
    }
  }

  /**
   * Finalizes ticket as ERROR, recording sanitized error code and clearing lease.
   */
  private async finalizeTicketError(
    prisma: DirectoryPrismaClient,
    ticket: any,
    error: string,
    now: Date
  ): Promise<boolean> {
    try {
      const rows: any = await prisma.$executeRaw`
        UPDATE "PushTicket"
        SET
          "status" = 'ERROR',
          "error" = ${error},
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = ${now}
        WHERE "id" = ${ticket.id}
          AND "claimedBy" = ${this.workerId}
          AND "claimGeneration" = ${ticket.claimGeneration}
          AND "leaseExpiresAt" >= ${now};
      `;
      return rows > 0;
    } catch {
      return false;
    }
  }

  /**
   * Finalizes ticket as ERROR and invalidates matching device token within the same database transaction.
   * Atomically rolls back both mutations if either fails.
   */
  private async finalizeTicketErrorAndInvalidateToken(
    prisma: DirectoryPrismaClient,
    ticket: any,
    error: string,
    now: Date
  ): Promise<{ ticketUpdated: boolean; tokenInvalidated: boolean }> {
    const executeInTx = async (tx: any) => {
      const rows: any = await tx.$executeRaw`
        UPDATE "PushTicket"
        SET
          "status" = 'ERROR',
          "error" = ${error},
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = ${now}
        WHERE "id" = ${ticket.id}
          AND "claimedBy" = ${this.workerId}
          AND "claimGeneration" = ${ticket.claimGeneration}
          AND "leaseExpiresAt" >= ${now};
      `;
      const ticketUpdated = rows > 0;
      let tokenInvalidated = false;

      if (ticketUpdated && ticket.sessionId) {
        const devRows: any = await tx.$executeRaw`
          UPDATE "Device"
          SET
            "expoPushToken" = NULL,
            "updatedAt" = ${now}
          WHERE "userId" = ${ticket.userId}
            AND "deviceId" = ${ticket.deviceId}
            AND "expoPushToken" = ${ticket.expoPushToken}
            AND "sessionId" = ${ticket.sessionId};
        `;
        tokenInvalidated = devRows > 0;
      }

      return { ticketUpdated, tokenInvalidated };
    };

    try {
      if (typeof (prisma as any).$transaction === 'function') {
        return await (prisma as any).$transaction(executeInTx);
      } else {
        return await executeInTx(prisma);
      }
    } catch {
      return { ticketUpdated: false, tokenInvalidated: false };
    }
  }

  /**
   * Finalizes ticket as EXPIRED_UNCHECKED after bounded 3 attempts or 2 hours.
   */
  private async finalizeTicketExpired(
    prisma: DirectoryPrismaClient,
    ticket: any,
    now: Date
  ): Promise<boolean> {
    try {
      const rows: any = await prisma.$executeRaw`
        UPDATE "PushTicket"
        SET
          "status" = 'EXPIRED_UNCHECKED',
          "error" = 'RECEIPT_CHECK_WINDOW_EXPIRED',
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = ${now}
        WHERE "id" = ${ticket.id}
          AND "claimedBy" = ${this.workerId}
          AND "claimGeneration" = ${ticket.claimGeneration}
          AND "leaseExpiresAt" >= ${now};
      `;
      return rows > 0;
    } catch {
      return false;
    }
  }

  /**
   * Reschedules ticket for another check with exponential backoff.
   */
  private async rescheduleTicketRetry(
    prisma: DirectoryPrismaClient,
    ticket: any,
    attempts: number,
    nextCheckAt: Date,
    now: Date
  ): Promise<boolean> {
    try {
      const rows: any = await prisma.$executeRaw`
        UPDATE "PushTicket"
        SET
          "status" = 'PENDING',
          "attempts" = ${attempts},
          "nextCheckAt" = ${nextCheckAt},
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = ${now}
        WHERE "id" = ${ticket.id}
          AND "claimedBy" = ${this.workerId}
          AND "claimGeneration" = ${ticket.claimGeneration}
          AND "leaseExpiresAt" >= ${now};
      `;
      return rows > 0;
    } catch {
      return false;
    }
  }

  /**
   * Releases tickets back to PENDING on external failure without advancing attempt count.
   */
  private async releaseTicketsForRetry(
    prisma: DirectoryPrismaClient,
    tickets: any[],
    now: Date
  ): Promise<void> {
    const ids = tickets.map((t) => t.id);
    try {
      await prisma.$executeRaw`
        UPDATE "PushTicket"
        SET
          "status" = 'PENDING',
          "claimedBy" = NULL,
          "leaseExpiresAt" = NULL,
          "updatedAt" = ${now}
        WHERE "id" = ANY(${ids})
          AND "claimedBy" = ${this.workerId};
      `;
    } catch {
      // Non-blocking
    }
  }

  /**
   * Invalidates device token strictly matching (userId, deviceId, expoPushToken, sessionId).
   * Invariant: Never invalidates without verified session identity; legacy tickets without sessionId never invalidate.
   */
  private async invalidateMatchingDeviceToken(
    prisma: DirectoryPrismaClient,
    userId: string,
    deviceId: string,
    tokenToInvalidate: string,
    sessionId: string | null | undefined,
    now: Date
  ): Promise<boolean> {
    if (!sessionId) {
      // Legacy ticket without reliable session identity: MUST NOT invalidate newer registrations
      return false;
    }
    try {
      const rows: any = await prisma.$executeRaw`
        UPDATE "Device"
        SET
          "expoPushToken" = NULL,
          "updatedAt" = ${now}
        WHERE "userId" = ${userId}
          AND "deviceId" = ${deviceId}
          AND "expoPushToken" = ${tokenToInvalidate}
          AND "sessionId" = ${sessionId};
      `;
      return rows > 0;
    } catch {
      return false;
    }
  }

  /**
   * Purges terminal tickets older than 7 days.
   * Invariant: Never touches PENDING or PROCESSING tickets.
   */
  private async cleanupTerminalTickets(
    prisma: DirectoryPrismaClient,
    now: Date
  ): Promise<number> {
    const cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    try {
      const rows: any = await prisma.$executeRaw`
        DELETE FROM "PushTicket"
        WHERE "status" IN ('OK', 'ERROR', 'EXPIRED_UNCHECKED')
          AND "createdAt" < ${cutoff};
      `;
      return Number(rows) || 0;
    } catch {
      return 0;
    }
  }
}
