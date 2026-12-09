import { addCents } from '@rota/shared';
import {
  LedgerEntry,
  LedgerKind,
  PlanTier,
  Prisma,
} from '../../db/generated/shard/index.js';
import { BillingError } from './billing.errors.js';

export interface LedgerDatabaseClient {
  ledgerEntry: {
    create: (args: any) => Promise<LedgerEntry>;
    findUnique?: (args: any) => Promise<LedgerEntry | null>;
    findMany: (args: any) => Promise<LedgerEntry[]>;
    aggregate?: (args: any) => Promise<{ _sum?: { creditDeltaCents?: number | null } }>;
  };
}

export interface AppendLedgerResult {
  entry: LedgerEntry;
  duplicate: boolean;
}

export interface BaseLedgerParams {
  teamId: string;
  subscriptionId: string;
  sourceEventId?: string;
  idempotencyKey?: string;
  note?: string;
}

export interface PeriodChargeParams extends BaseLedgerParams {
  cashChargedCents: number;
  appliedCreditCents?: number;
  grossCents?: number;
  planTier: PlanTier;
  extraSeats: number;
  periodStart: Date | string;
  periodEnd: Date | string;
  paymentAttemptId?: string;
}

export interface ProrationChargeParams extends BaseLedgerParams {
  netCents: number;
  planTier: PlanTier;
  extraSeats: number;
  periodStart: Date | string;
  periodEnd: Date | string;
  effectiveAt?: Date | string;
  paymentAttemptId?: string;
}

export interface ProrationCreditParams extends BaseLedgerParams {
  creditCents: number;
  planTier: PlanTier;
  extraSeats: number;
  periodStart: Date | string;
  periodEnd: Date | string;
  effectiveAt?: Date | string;
}

export interface PlanChangeScheduledParams extends BaseLedgerParams {
  pendingPlanTier: PlanTier;
  pendingExtraSeats: number;
  effectiveAt: Date | string;
}

export interface CancelRequestedParams extends BaseLedgerParams {
  effectiveAt: Date | string;
}

export interface PaymentFailedParams extends BaseLedgerParams {
  failedAt?: Date | string;
}

export interface AdjustmentParams extends BaseLedgerParams {
  amountCents: number;
  creditDeltaCents?: number;
  planTier?: PlanTier;
  extraSeats?: number;
  reversesEntryId: string;
  effectiveAt?: Date | string;
}

/**
 * Immutable Billing Ledger Service.
 *
 * ARCHITECTURAL DETERMINATION:
 * The Rota database schema and PRD define LedgerEntry as an append-only financial event ledger,
 * NOT a double-entry bookkeeping ledger (which requires dual debit/credit entries across
 * chart-of-accounts). Every financial transition (charges, credits, reversals, lifecycle markers)
 * is recorded as an immutable row protected by PostgreSQL trigger ledger_block_mutation().
 */
export class LedgerService {
  /**
   * Helper to ensure idempotency on [sourceEventId, kind] when sourceEventId is provided.
   */
  private static async appendWithIdempotency(
    client: LedgerDatabaseClient,
    data: Prisma.LedgerEntryUncheckedCreateInput
  ): Promise<AppendLedgerResult> {
    if (data.sourceEventId && client.ledgerEntry.findUnique) {
      try {
        const existing = await client.ledgerEntry.findUnique({
          where: {
            sourceEventId_kind: {
              sourceEventId: data.sourceEventId,
              kind: data.kind,
            },
          },
        });
        if (existing) {
          return { entry: existing, duplicate: true };
        }
      } catch {
        // If findUnique fails or unsupported in mock, proceed to create
      }
    }

    try {
      const entry = await client.ledgerEntry.create({ data });
      return { entry, duplicate: false };
    } catch (error: any) {
      // Prisma P2002: Unique constraint failed on the fields: (`sourceEventId`,`kind`)
      if (error?.code === 'P2002' && data.sourceEventId && client.ledgerEntry.findUnique) {
        const existing = await client.ledgerEntry.findUnique({
          where: {
            sourceEventId_kind: {
              sourceEventId: data.sourceEventId,
              kind: data.kind,
            },
          },
        });
        if (existing) {
          return { entry: existing, duplicate: true };
        }
      }
      throw error;
    }
  }

  /**
   * Appends a PERIOD_CHARGE ledger row (initial subscription checkout or period renewal).
   * Cash actually charged is positive amountCents.
   * Applied credit reduces credit balance (creditDeltaCents is negative).
   */
  static async recordPeriodCharge(
    client: LedgerDatabaseClient,
    params: PeriodChargeParams
  ): Promise<AppendLedgerResult> {
    const appliedCredit = Math.abs(params.appliedCreditCents ?? 0);
    const creditDeltaCents = appliedCredit > 0 ? -appliedCredit : 0;
    const grossCents = params.grossCents ?? addCents(params.cashChargedCents, appliedCredit);

    const start = new Date(params.periodStart);
    const end = new Date(params.periodEnd);

    return this.appendWithIdempotency(client, {
      teamId: params.teamId,
      subscriptionId: params.subscriptionId,
      kind: LedgerKind.PERIOD_CHARGE,
      amountCents: params.cashChargedCents,
      creditDeltaCents,
      grossCents,
      planTier: params.planTier,
      extraSeats: params.extraSeats,
      periodStart: start,
      periodEnd: end,
      effectiveAt: start,
      paymentAttemptId: params.paymentAttemptId ?? null,
      sourceEventId: params.sourceEventId ?? (params.paymentAttemptId ? `attempt:${params.paymentAttemptId}` : null),
      idempotencyKey: params.idempotencyKey ?? null,
      note: params.note ?? null,
    });
  }

  /**
   * Appends a PRORATION_CHARGE ledger row (immediate upgrade or extra seat addition with net > 0).
   */
  static async recordProrationCharge(
    client: LedgerDatabaseClient,
    params: ProrationChargeParams
  ): Promise<AppendLedgerResult> {
    if (params.netCents <= 0) {
      throw new BillingError(
        'INVALID_PRORATION_CHARGE',
        `Proration charge requires positive net cents. Received: ${params.netCents}`,
        422
      );
    }

    const start = new Date(params.periodStart);
    const end = new Date(params.periodEnd);
    const effectiveAt = params.effectiveAt ? new Date(params.effectiveAt) : new Date();

    return this.appendWithIdempotency(client, {
      teamId: params.teamId,
      subscriptionId: params.subscriptionId,
      kind: LedgerKind.PRORATION_CHARGE,
      amountCents: params.netCents,
      creditDeltaCents: 0,
      grossCents: params.netCents,
      planTier: params.planTier,
      extraSeats: params.extraSeats,
      periodStart: start,
      periodEnd: end,
      effectiveAt,
      paymentAttemptId: params.paymentAttemptId ?? null,
      sourceEventId: params.sourceEventId ?? (params.paymentAttemptId ? `attempt:${params.paymentAttemptId}` : null),
      idempotencyKey: params.idempotencyKey ?? null,
      note: params.note ?? null,
    });
  }

  /**
   * Appends a PRORATION_CREDIT ledger row (seat reduction with net < 0).
   * Non-cash store credit: amountCents is 0, creditDeltaCents is positive.
   */
  static async recordProrationCredit(
    client: LedgerDatabaseClient,
    params: ProrationCreditParams
  ): Promise<AppendLedgerResult> {
    const absCredit = Math.abs(params.creditCents);
    if (absCredit <= 0) {
      throw new BillingError(
        'INVALID_PRORATION_CREDIT',
        `Proration credit requires positive credit cents. Received: ${params.creditCents}`,
        422
      );
    }

    const start = new Date(params.periodStart);
    const end = new Date(params.periodEnd);
    const effectiveAt = params.effectiveAt ? new Date(params.effectiveAt) : new Date();

    return this.appendWithIdempotency(client, {
      teamId: params.teamId,
      subscriptionId: params.subscriptionId,
      kind: LedgerKind.PRORATION_CREDIT,
      amountCents: 0,
      creditDeltaCents: absCredit,
      grossCents: absCredit,
      planTier: params.planTier,
      extraSeats: params.extraSeats,
      periodStart: start,
      periodEnd: end,
      effectiveAt,
      sourceEventId: params.sourceEventId ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      note: params.note ?? null,
    });
  }

  /**
   * Appends a PLAN_CHANGE_SCHEDULED marker row (plan downgrade scheduled for period end).
   */
  static async recordPlanChangeScheduled(
    client: LedgerDatabaseClient,
    params: PlanChangeScheduledParams
  ): Promise<AppendLedgerResult> {
    const effectiveAt = new Date(params.effectiveAt);

    return this.appendWithIdempotency(client, {
      teamId: params.teamId,
      subscriptionId: params.subscriptionId,
      kind: LedgerKind.PLAN_CHANGE_SCHEDULED,
      amountCents: 0,
      creditDeltaCents: 0,
      pendingPlanTier: params.pendingPlanTier,
      pendingExtraSeats: params.pendingExtraSeats,
      effectiveAt,
      sourceEventId: params.sourceEventId ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      note: params.note ?? null,
    });
  }

  /**
   * Appends a CANCEL_REQUESTED marker row (subscription cancellation at period end).
   */
  static async recordCancelRequested(
    client: LedgerDatabaseClient,
    params: CancelRequestedParams
  ): Promise<AppendLedgerResult> {
    const effectiveAt = new Date(params.effectiveAt);

    return this.appendWithIdempotency(client, {
      teamId: params.teamId,
      subscriptionId: params.subscriptionId,
      kind: LedgerKind.CANCEL_REQUESTED,
      amountCents: 0,
      creditDeltaCents: 0,
      effectiveAt,
      sourceEventId: params.sourceEventId ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      note: params.note ?? null,
    });
  }

  /**
   * Appends a PAYMENT_FAILED marker row (failed renewal, marks grace period start).
   */
  static async recordPaymentFailed(
    client: LedgerDatabaseClient,
    params: PaymentFailedParams
  ): Promise<AppendLedgerResult> {
    const failedAt = params.failedAt ? new Date(params.failedAt) : new Date();

    return this.appendWithIdempotency(client, {
      teamId: params.teamId,
      subscriptionId: params.subscriptionId,
      kind: LedgerKind.PAYMENT_FAILED,
      amountCents: 0,
      creditDeltaCents: 0,
      effectiveAt: failedAt,
      sourceEventId: params.sourceEventId ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      note: params.note ?? null,
    });
  }

  /**
   * Appends an ADJUSTMENT row (correction referencing a previous entry).
   */
  static async recordAdjustment(
    client: LedgerDatabaseClient,
    params: AdjustmentParams
  ): Promise<AppendLedgerResult> {
    if (!params.reversesEntryId) {
      throw new BillingError('INVALID_ADJUSTMENT', 'Adjustments must reference reversesEntryId', 422);
    }

    const effectiveAt = params.effectiveAt ? new Date(params.effectiveAt) : new Date();

    return this.appendWithIdempotency(client, {
      teamId: params.teamId,
      subscriptionId: params.subscriptionId,
      kind: LedgerKind.ADJUSTMENT,
      amountCents: params.amountCents,
      creditDeltaCents: params.creditDeltaCents ?? 0,
      planTier: params.planTier ?? null,
      extraSeats: params.extraSeats ?? null,
      reversesEntryId: params.reversesEntryId,
      effectiveAt,
      sourceEventId: params.sourceEventId ?? null,
      idempotencyKey: params.idempotencyKey ?? null,
      note: params.note ?? null,
    });
  }

  /**
   * Deterministically calculates current credit balance by summing creditDeltaCents from the ledger.
   * Never cached in Redis or in-memory (PRD Section 9.8 / AR-12).
   */
  static async calculateCreditBalance(
    client: LedgerDatabaseClient,
    teamId: string
  ): Promise<number> {
    if (typeof client.ledgerEntry.aggregate === 'function') {
      const agg = await client.ledgerEntry.aggregate({
        where: { teamId },
        _sum: { creditDeltaCents: true },
      });
      const summed = agg?._sum?.creditDeltaCents ?? 0;
      return Math.max(0, Number.isFinite(summed) ? Math.trunc(summed) : 0);
    }

    const rows = await client.ledgerEntry.findMany({
      where: { teamId },
      select: { creditDeltaCents: true },
    });

    let balanceCents = 0;
    for (const row of rows) {
      balanceCents = addCents(balanceCents, row.creditDeltaCents ?? 0);
    }

    return Math.max(0, balanceCents);
  }

  /**
   * Queries chronological ledger history for a team.
   */
  static async getLedgerHistory(
    client: LedgerDatabaseClient,
    teamId: string
  ): Promise<LedgerEntry[]> {
    return client.ledgerEntry.findMany({
      where: { teamId },
      orderBy: [{ seq: 'asc' }, { createdAt: 'asc' }],
    });
  }
}

