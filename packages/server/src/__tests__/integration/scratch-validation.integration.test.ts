/**
 * INT-5 Scratch Database Validation Suite
 *
 * Authorities:
 * - docs/integration-reports/INT-5-Scratch-Validation-Runbook.md
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 14 (T-AUTH, T-BILL, T-SHIFT, T-SWAP, T-NOTIF)
 * - .agents/rules/financial-integrity.md, security-and-access.md, testing-and-quality.md
 *
 * Scope and isolation:
 * - Runs ONLY when INT5_SCRATCH_TESTS='true'.
 * - Requires INT5_SCRATCH_DIRECTORY_URL, INT5_SCRATCH_SHARD0_URL, INT5_SCRATCH_SHARD1_URL.
 * - Every target must be one of the exact INT-5 scratch database names, must not equal the
 *   configured live database, and is re-verified through `current_database()` before tests.
 * - External providers are mocked. No Redis, BullMQ queue, HTTP server, or app worker is used.
 * - All mutations are confined to the scratch databases.
 */

import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { PrismaClient as ShardPrismaClient } from '../../db/generated/shard/index.js';
import {
  InviteChannel,
  PaymentPurpose,
  PaymentStatus,
  PlanTier,
  Role,
  SubscriptionStatus,
  SwapStatus,
} from '../../db/generated/shard/index.js';
import { UserRole } from '@rota/shared';
import { AuthService, AuthError } from '../../modules/auth/auth.service.js';
import { computeOtpHash, OTP_CONFIG } from '../../modules/auth/otp.service.js';
import { PushReceiptWorker } from '../../modules/notifications/receipt.worker.js';
import { ShiftService } from '../../modules/shifts/shift.service.js';
import { SwapsService } from '../../modules/swaps/swaps.service.js';
import { evaluateSeatCapacity } from '../../modules/billing/seat-capacity.js';
import { BillingError } from '../../modules/billing/billing.errors.js';
import { InMemoryActivityCache } from '../../modules/activity/activity.cache.js';
import { defaultInMemoryCache } from '../../infra/redis/cache.service.js';

const enabled = process.env.INT5_SCRATCH_TESTS === 'true';

const EXPECTED_DIRECTORY_DB = 'rota_scratch_20261201_int5_directory';
const EXPECTED_SHARD0_DB = 'rota_scratch_20261201_int5_shard0';
const EXPECTED_SHARD1_DB = 'rota_scratch_20261201_int5_shard1';

const OTP_PEPPER = 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19';
const JWT_SECRET = 'int5-scratch-jwt-secret-0123456789abcdef';

function databaseName(rawUrl: string): string {
  return decodeURIComponent(new URL(rawUrl).pathname.replace(/^\//, ''));
}

function assertScratchTarget(name: string, rawUrl: string, expectedDb: string): void {
  if (!rawUrl) {
    throw new Error(`${name} is required for scratch validation`);
  }
  const db = databaseName(rawUrl);
  if (db !== expectedDb) {
    throw new Error(`${name} must target ${expectedDb}, received ${db}`);
  }
  if (!/^rota_scratch_20261201_int5_(directory|shard0|shard1)$/.test(db)) {
    throw new Error(`${name} is not an INT-5 scratch database`);
  }
  const liveUrl = process.env[liveDatabaseEnvName(name)];
  if (liveUrl && databaseName(liveUrl) === db) {
    throw new Error(`${name} resolves to the configured live database`);
  }
}

function liveDatabaseEnvName(scratchEnvName: string): string {
  const key = scratchEnvName.replace('INT5_SCRATCH_', '').replace(/_URL$/, '');
  if (key === 'DIRECTORY') return 'DIRECTORY_DATABASE_URL';
  if (key === 'SHARD0') return 'SHARD_0_DATABASE_URL';
  if (key === 'SHARD1') return 'SHARD_1_DATABASE_URL';
  return '';
}

async function assertCurrentDatabase(client: any, expectedDb: string): Promise<void> {
  const rows = (await client.$queryRaw`SELECT current_database() AS db`) as Array<{ db: string }>;
  expect(rows[0]?.db).toBe(expectedDb);
}

const unique = (tag: string) => `${tag}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;

async function directoryUser(dir: DirectoryPrismaClient, tag: string, passwordHash: string | null = 'placeholder-hash') {
  return dir.user.create({
    data: {
      email: `${unique(tag)}@int5-scratch.test`,
      displayName: `INT5 ${tag}`,
      passwordHash,
    },
  });
}

async function seedToken(
  dir: DirectoryPrismaClient,
  params: {
    kind: 'reset' | 'email';
    userId: string;
    email: string;
    otp: string;
    purpose: 'PASSWORD_RESET' | 'EMAIL_VERIFICATION';
  }
) {
  const id = crypto.randomUUID();
  const tokenHash = computeOtpHash(OTP_PEPPER, params.userId, params.purpose, id, params.otp);
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  if (params.kind === 'reset') {
    await dir.passwordResetToken.create({
      data: {
        id,
        userId: params.userId,
        tokenHash,
        purpose: 'OTP_CHALLENGE',
        expiresAt,
      },
    });
  } else {
    await dir.emailVerificationToken.create({
      data: { id, email: params.email, tokenHash, expiresAt },
    });
  }
  return { id, tokenHash };
}

describe.skipIf(!enabled)('INT-5 scratch database validation', () => {
  let dirPrisma: DirectoryPrismaClient;
  let shard0Prisma: ShardPrismaClient;
  let shard1Prisma: ShardPrismaClient;

  beforeAll(async () => {
    const dirUrl = process.env.INT5_SCRATCH_DIRECTORY_URL ?? '';
    const shard0Url = process.env.INT5_SCRATCH_SHARD0_URL ?? '';
    const shard1Url = process.env.INT5_SCRATCH_SHARD1_URL ?? '';

    assertScratchTarget('INT5_SCRATCH_DIRECTORY_URL', dirUrl, EXPECTED_DIRECTORY_DB);
    assertScratchTarget('INT5_SCRATCH_SHARD0_URL', shard0Url, EXPECTED_SHARD0_DB);
    assertScratchTarget('INT5_SCRATCH_SHARD1_URL', shard1Url, EXPECTED_SHARD1_DB);

    dirPrisma = new DirectoryPrismaClient({ datasources: { db: { url: dirUrl } } });
    shard0Prisma = new ShardPrismaClient({ datasources: { db: { url: shard0Url } } });
    shard1Prisma = new ShardPrismaClient({ datasources: { db: { url: shard1Url } } });

    await dirPrisma.$connect();
    await shard0Prisma.$connect();
    await shard1Prisma.$connect();

    await assertCurrentDatabase(dirPrisma, EXPECTED_DIRECTORY_DB);
    await assertCurrentDatabase(shard0Prisma, EXPECTED_SHARD0_DB);
    await assertCurrentDatabase(shard1Prisma, EXPECTED_SHARD1_DB);
  });

  afterAll(async () => {
    await dirPrisma?.$disconnect();
    await shard0Prisma?.$disconnect();
    await shard1Prisma?.$disconnect();
  });

  // ---------------------------------------------------------------------------
  // Authentication: OTP atomicity and single-use consumption
  // ---------------------------------------------------------------------------

  it('OTP: concurrent correct password-reset submissions consume the challenge exactly once', async () => {
    const user = await directoryUser(dirPrisma, 'otp-reset');
    const otp = '424242';
    const token = await seedToken(dirPrisma, {
      kind: 'reset',
      userId: user.id,
      email: user.email,
      otp,
      purpose: 'PASSWORD_RESET',
    });

    const auth = new AuthService({
      prisma: dirPrisma,
      getShardClientForTeam: () => null,
      emailDispatcher: vi.fn(async () => undefined),
      jwtSecret: JWT_SECRET,
      otpPepper: OTP_PEPPER,
    });

    const results = await Promise.allSettled([
      auth.passwordResetVerifyOtp({ email: user.email, otp }),
      auth.passwordResetVerifyOtp({ email: user.email, otp }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(AuthError);
    expect((rejected[0].reason as AuthError).code).toBe('TOKEN_INVALID');

    const challenge = await dirPrisma.passwordResetToken.findUnique({ where: { id: token.id } });
    expect(challenge?.usedAt).not.toBeNull();

    const grants = await dirPrisma.passwordResetToken.count({
      where: { userId: user.id, purpose: 'RESET_GRANT', usedAt: null },
    });
    expect(grants).toBe(1);
  });

  it('OTP: concurrent wrong password-reset submissions serialize and cap attempts at the DB limit', async () => {
    const user = await directoryUser(dirPrisma, 'otp-attempts');
    const token = await seedToken(dirPrisma, {
      kind: 'reset',
      userId: user.id,
      email: user.email,
      otp: '111111',
      purpose: 'PASSWORD_RESET',
    });

    const auth = new AuthService({
      prisma: dirPrisma,
      getShardClientForTeam: () => null,
      emailDispatcher: vi.fn(async () => undefined),
      jwtSecret: JWT_SECRET,
      otpPepper: OTP_PEPPER,
    });

    const wrong = '999999';
    const results = await Promise.allSettled(
      Array.from({ length: OTP_CONFIG.MAX_ATTEMPTS + 1 }, () =>
        auth.passwordResetVerifyOtp({ email: user.email, otp: wrong })
      )
    );

    expect(results.every((r) => r.status === 'rejected')).toBe(true);
    const stored = await dirPrisma.passwordResetToken.findUnique({ where: { id: token.id } });
    expect(stored?.attempts).toBe(OTP_CONFIG.MAX_ATTEMPTS);
    expect(stored?.usedAt).not.toBeNull();

    const grants = await dirPrisma.passwordResetToken.count({
      where: { userId: user.id, purpose: 'RESET_GRANT' },
    });
    expect(grants).toBe(0);
  });

  it('OTP: a verified email challenge cannot be replayed', async () => {
    const user = await directoryUser(dirPrisma, 'otp-email', null);
    const otp = '654321';
    const token = await seedToken(dirPrisma, {
      kind: 'email',
      userId: user.id,
      email: user.email,
      otp,
      purpose: 'EMAIL_VERIFICATION',
    });

    const auth = new AuthService({
      prisma: dirPrisma,
      getShardClientForTeam: () => null,
      emailDispatcher: vi.fn(async () => undefined),
      jwtSecret: JWT_SECRET,
      otpPepper: OTP_PEPPER,
    });

    const first = await auth.verifyEmailConfirm(user.id, { otp });
    expect(first).toMatchObject({ verified: true });

    await expect(auth.verifyEmailConfirm(user.id, { otp })).rejects.toMatchObject({
      code: 'TOKEN_INVALID',
    });

    const storedToken = await dirPrisma.emailVerificationToken.findUnique({ where: { id: token.id } });
    expect(storedToken?.usedAt).not.toBeNull();
    const storedUser = await dirPrisma.user.findUnique({ where: { id: user.id } });
    expect(storedUser?.emailVerifiedAt).not.toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Push receipts: atomic claim + exact device/session isolation
  // ---------------------------------------------------------------------------

  it('receipts: concurrent workers claim each ticket once and invalidate only the exact device session', async () => {
    const now = new Date('2026-01-15T00:00:00.000Z');
    const user = await directoryUser(dirPrisma, 'receipts');

    async function device(tag: string, sessionId: string | null) {
      return dirPrisma.device.create({
        data: {
          userId: user.id,
          deviceId: unique(`device-${tag}`),
          platform: 'android',
          appVersion: '1.0.0',
          expoPushToken: `ExponentPushToken[${unique(`token-${tag}`)}]`,
          sessionId,
        },
      });
    }

    const deviceExact = await device('exact', 'session-exact');
    const deviceMismatch = await device('mismatch', 'session-real');
    const deviceLegacy = await device('legacy', null);

    async function ticket(dev: { deviceId: string; expoPushToken: string | null; sessionId: string | null }, tag: string) {
      return dirPrisma.pushTicket.create({
        data: {
          ticketId: unique(`ticket-${tag}`),
          notificationLogId: unique(`log-${tag}`),
          teamId: crypto.randomUUID(),
          shardIndex: 0,
          userId: user.id,
          deviceId: dev.deviceId,
          expoPushToken: dev.expoPushToken as string,
          sessionId: dev.sessionId,
          status: 'PENDING',
          nextCheckAt: new Date('2025-12-01T00:00:00.000Z'),
        },
      });
    }

    const ticketExact = await ticket(deviceExact, 'exact');
    // Same user/device token but a stale session identity in the ticket.
    const deviceMismatchRow = await dirPrisma.device.findUnique({ where: { id: deviceMismatch.id } });
    const ticketMismatch = await dirPrisma.pushTicket.create({
      data: {
        ticketId: unique('ticket-mismatch'),
        notificationLogId: unique('log-mismatch'),
        teamId: crypto.randomUUID(),
        shardIndex: 0,
        userId: user.id,
        deviceId: deviceMismatchRow!.deviceId,
        expoPushToken: deviceMismatchRow!.expoPushToken as string,
        sessionId: 'session-stale',
        status: 'PENDING',
        nextCheckAt: new Date('2025-12-01T00:00:00.000Z'),
      },
    });
    const ticketLegacy = await ticket(deviceLegacy, 'legacy');

    const errorReceipt = { status: 'error' as const, details: { error: 'DeviceNotRegistered' } };
    const receipts: Record<string, { status: 'error'; details: { error: string } }> = {
      [ticketExact.ticketId]: errorReceipt,
      [ticketMismatch.ticketId]: errorReceipt,
      [ticketLegacy.ticketId]: errorReceipt,
    };
    const expoClient = {
      getPushNotificationReceipts: vi.fn(async () => ({
        receipts,
        hasTransientFailures: false,
        transientErrors: [],
        permanentErrors: [],
      })),
    };

    const ticketIds = [ticketExact.ticketId, ticketMismatch.ticketId, ticketLegacy.ticketId];
    const workerA = new PushReceiptWorker({
      directoryPrisma: dirPrisma,
      expoClient: expoClient as any,
      workerId: 'int5-worker-a',
      leaseDurationSeconds: 60,
      now: () => now,
    });
    const workerB = new PushReceiptWorker({
      directoryPrisma: dirPrisma,
      expoClient: expoClient as any,
      workerId: 'int5-worker-b',
      leaseDurationSeconds: 60,
      now: () => now,
    });

    const [outcomeA, outcomeB] = await Promise.all([
      workerA.processReceiptsJob({ ticketIds }),
      workerB.processReceiptsJob({ ticketIds }),
    ]);

    expect(outcomeA.processedCount + outcomeB.processedCount).toBe(3);
    expect(outcomeA.invalidatedTokensCount + outcomeB.invalidatedTokensCount).toBe(1);
    expect(expoClient.getPushNotificationReceipts).toHaveBeenCalledTimes(1);

    const storedTickets = await dirPrisma.pushTicket.findMany({ where: { ticketId: { in: ticketIds } } });
    expect(storedTickets).toHaveLength(3);
    for (const row of storedTickets) {
      expect(row.status).toBe('ERROR');
      expect(row.claimGeneration).toBe(1);
    }

    const devices = await dirPrisma.device.findMany({ where: { id: { in: [deviceExact.id, deviceMismatch.id, deviceLegacy.id] } } });
    const byId = new Map(devices.map((d) => [d.id, d]));
    expect(byId.get(deviceExact.id)?.expoPushToken).toBeNull();
    expect(byId.get(deviceMismatch.id)?.expoPushToken).not.toBeNull();
    expect(byId.get(deviceLegacy.id)?.expoPushToken).not.toBeNull();
  });

  // ---------------------------------------------------------------------------
  // Seat capacity under Team row lock
  // ---------------------------------------------------------------------------

  it('seats: concurrent additions serialize on the Team lock and only one can consume the last seat', async () => {
    const teamId = crypto.randomUUID();
    const subscriptionId = crypto.randomUUID();
    await shard0Prisma.team.create({
      data: { id: teamId, name: 'INT5 Seat Team', ownerUserId: crypto.randomUUID() },
    });
    await shard0Prisma.subscription.create({
      data: {
        id: subscriptionId,
        teamId,
        status: SubscriptionStatus.ACTIVE,
        planTier: PlanTier.STARTER,
        extraSeats: 0,
        billingAnchorDay: 1,
      },
    });

    // STARTER base limit is 5 seats; seed 4 committed members so exactly one concurrent
    // addition can consume the final seat.
    for (let i = 0; i < 4; i++) {
      await shard0Prisma.membership.create({
        data: {
          teamId,
          userId: crypto.randomUUID(),
          role: i === 0 ? Role.OWNER : Role.STAFF,
          displayName: `INT5 Seat ${i}`,
        },
      });
    }

    async function consumeSeat(tag: string): Promise<string> {
      return shard0Prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT 1 FROM "Team" WHERE "id" = ${teamId} FOR UPDATE`;
        const capacity = await evaluateSeatCapacity(tx, teamId, PlanTier.STARTER, 0, true);
        // Mirrors teams.service.acceptInvite: reject when the next committed seat reaches the limit.
        if (capacity.seatsInUse + 1 > capacity.seatLimit) {
          throw new BillingError('SEAT_LIMIT_EXCEEDED', 'Seat limit reached', 409, {
            seatsInUse: capacity.seatsInUse,
            seatLimit: capacity.seatLimit,
          });
        }
        const membership = await tx.membership.create({
          data: {
            teamId,
            userId: crypto.randomUUID(),
            role: Role.STAFF,
            displayName: `INT5 Added ${tag}`,
          },
        });
        return membership.id;
      });
    }

    const results = await Promise.allSettled([consumeSeat('a'), consumeSeat('b')]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0].reason as BillingError).code).toBe('SEAT_LIMIT_EXCEEDED');

    const seats = await shard0Prisma.membership.count({ where: { teamId } });
    expect(seats).toBe(5);

    const evaluation = await evaluateSeatCapacity(shard0Prisma, teamId, PlanTier.STARTER, 0, true);
    expect(evaluation.allowed).toBe(true);
    expect(evaluation.seatsInUse).toBe(5);

    await shard0Prisma.membership.create({
      data: {
        teamId,
        userId: crypto.randomUUID(),
        role: Role.STAFF,
        displayName: 'INT5 Overflow',
      },
    });
    const over = await evaluateSeatCapacity(shard0Prisma, teamId, PlanTier.STARTER, 0, true);
    expect(over.allowed).toBe(false);
  });

  // ---------------------------------------------------------------------------
  // Shift overlap exclusion constraint
  // ---------------------------------------------------------------------------

  it('shifts: concurrent overlapping creates yield exactly one shift and the DB rejects direct overlap', async () => {
    const teamId = crypto.randomUUID();
    const staffUserId = crypto.randomUUID();
    const managerUserId = crypto.randomUUID();
    await shard0Prisma.team.create({
      data: { id: teamId, name: 'INT5 Shift Team', ownerUserId: managerUserId },
    });
    await shard0Prisma.membership.create({
      data: { teamId, userId: staffUserId, role: Role.STAFF, displayName: 'INT5 Staff' },
    });

    const service = new ShiftService({
      activityCache: new InMemoryActivityCache(),
      cacheService: defaultInMemoryCache,
    });

    const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const end = new Date(start.getTime() + 4 * 60 * 60 * 1000);
    const overlappingStart = new Date(start.getTime() + 60 * 60 * 1000);
    const overlappingEnd = new Date(overlappingStart.getTime() + 4 * 60 * 60 * 1000);

    const create = (startsAt: Date, endsAt: Date, title: string) =>
      service.createShift(shard0Prisma, teamId, managerUserId, 'INT5 Manager', {
        assigneeUserId: staffUserId,
        startsAt: startsAt.toISOString(),
        endsAt: endsAt.toISOString(),
        title,
      });

    const results = await Promise.allSettled([
      create(start, end, 'INT5 Overlap A'),
      create(overlappingStart, overlappingEnd, 'INT5 Overlap B'),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);

    const stored = await shard0Prisma.shift.count({
      where: { teamId, assigneeUserId: staffUserId, deletedAt: null },
    });
    expect(stored).toBe(1);

    // The database exclusion constraint independently rejects an overlapping row even if
    // the service-level pre-check is bypassed.
    const existing = await shard0Prisma.shift.findFirst({
      where: { teamId, assigneeUserId: staffUserId, deletedAt: null },
    });
    let dbError: any;
    try {
      await shard0Prisma.shift.create({
        data: {
          id: crypto.randomUUID(),
          teamId,
          assigneeUserId: staffUserId,
          startsAt: existing!.startsAt,
          endsAt: existing!.endsAt,
          createdByUserId: managerUserId,
          updatedByUserId: managerUserId,
        },
      });
    } catch (err) {
      dbError = err;
    }
    expect(dbError).toBeDefined();
    expect(String(dbError?.message ?? dbError)).toMatch(/no_overlapping_active_shifts|exclusion/i);
  });

  // ---------------------------------------------------------------------------
  // Swap approval under row lock
  // ---------------------------------------------------------------------------

  it('swaps: concurrent manager approvals serialize and apply exactly once', async () => {
    const teamId = crypto.randomUUID();
    const ownerUserId = crypto.randomUUID();
    const requesterUserId = crypto.randomUUID();
    const targetUserId = crypto.randomUUID();
    await shard0Prisma.team.create({
      data: { id: teamId, name: 'INT5 Swap Team', ownerUserId },
    });
    for (const [userId, role, displayName] of [
      [ownerUserId, Role.OWNER, 'INT5 Owner'],
      [requesterUserId, Role.STAFF, 'INT5 Requester'],
      [targetUserId, Role.STAFF, 'INT5 Target'],
    ] as const) {
      await shard0Prisma.membership.create({
        data: { teamId, userId, role, displayName },
      });
    }

    const startsAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const endsAt = new Date(startsAt.getTime() + 4 * 60 * 60 * 1000);
    const shift = await shard0Prisma.shift.create({
      data: {
        teamId,
        assigneeUserId: requesterUserId,
        startsAt,
        endsAt,
        title: 'INT5 Swap Shift',
        createdByUserId: ownerUserId,
        updatedByUserId: ownerUserId,
      },
    });
    const swap = await shard0Prisma.swapRequest.create({
      data: {
        teamId,
        shiftId: shift.id,
        requesterUserId,
        targetUserId,
        status: SwapStatus.PENDING_MANAGER,
        shiftStartsAt: startsAt,
        shiftEndsAt: endsAt,
        shiftTitle: shift.title,
      },
    });

    const service = new SwapsService({
      activityCache: new InMemoryActivityCache(),
      cacheService: defaultInMemoryCache,
    });

    const approve = () =>
      service.decideSwap(shard0Prisma, {
        teamId,
        swapId: swap.id,
        actorUserId: ownerUserId,
        actorName: 'INT5 Owner',
        actorRole: 'Owner' as UserRole,
        decision: 'APPROVE',
      });

    const results = await Promise.allSettled([approve(), approve()]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(rejected).toHaveLength(1);
    expect((rejected[0].reason as any).code).toBe('INVALID_STATE');

    const storedSwap = await shard0Prisma.swapRequest.findUnique({ where: { id: swap.id } });
    expect(storedSwap?.status).toBe(SwapStatus.APPROVED);
    expect(storedSwap?.version).toBe(2);
    expect(storedSwap?.decidedByUserId).toBe(ownerUserId);

    const storedShift = await shard0Prisma.shift.findUnique({ where: { id: shift.id } });
    expect(storedShift?.assigneeUserId).toBe(targetUserId);
    expect(storedShift?.version).toBe(2);

    const approvals = await shard0Prisma.activityRecord.count({
      where: { teamId, type: 'SWAP_APPROVED' },
    });
    expect(approvals).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // Payment deduplication / claim durability smoke check
  // ---------------------------------------------------------------------------

  it('payments: the claim registry enforces durable cross-shard uniqueness on scratch databases', async () => {
    const { ProviderTransactionClaimService } = await import(
      '../../modules/billing/provider-transaction-claim.service.js'
    );
    const claims = new ProviderTransactionClaimService(dirPrisma);
    const providerTransactionId = `flw_int5_scratch_${crypto.randomUUID()}`;
    const teamId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();

    const first = await claims.claimOrVerifyOwnership({
      providerTransactionId,
      paymentAttemptId: attemptId,
      teamId,
      shardIndex: 0,
    });
    expect(first.status).toBe('NEWLY_CLAIMED');

    const identical = await claims.claimOrVerifyOwnership({
      providerTransactionId,
      paymentAttemptId: attemptId,
      teamId,
      shardIndex: 0,
    });
    expect(identical.status).toBe('SAME_ATTEMPT_RETRY');

    const conflicting = await claims.claimOrVerifyOwnership({
      providerTransactionId,
      paymentAttemptId: crypto.randomUUID(),
      teamId: crypto.randomUUID(),
      shardIndex: 1,
    });
    expect(conflicting.status).toBe('CONFLICTING_OWNERSHIP');

    const persisted = await dirPrisma.providerTransactionClaim.findUnique({
      where: { providerTransactionId },
    });
    expect(persisted?.paymentAttemptId).toBe(attemptId);

    // A plan/payment enum sanity check that does not mutate data; ensures the generated
    // shard client matches the applied baseline schema.
    expect(PaymentStatus.PENDING).toBe('PENDING');
    expect(PaymentPurpose.INITIAL_CHECKOUT).toBe('INITIAL_CHECKOUT');
    expect(InviteChannel.EMAIL).toBe('EMAIL');
  });
});
