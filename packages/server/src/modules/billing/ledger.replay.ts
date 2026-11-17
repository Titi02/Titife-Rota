import { addCents } from '@rota/shared';
import { LedgerKind, PlanTier, SubscriptionStatus } from '../../db/generated/shard/index.js';
import { BillingError } from './billing.errors.js';

export interface LedgerRowLike {
  id?: string;
  seq?: bigint | number;
  teamId?: string;
  subscriptionId?: string;
  kind: LedgerKind;
  amountCents: number;
  creditDeltaCents?: number | null;
  planTier?: PlanTier | null;
  extraSeats?: number | null;
  periodStart?: Date | string | null;
  periodEnd?: Date | string | null;
  effectiveAt?: Date | string | null;
  pendingPlanTier?: PlanTier | null;
  pendingExtraSeats?: number | null;
  reversesEntryId?: string | null;
  createdAt?: Date | string | null;
}

export interface RebuiltPendingChange {
  planTier: PlanTier | null;
  extraSeats: number | null;
  effectiveAt: Date | null;
}

export interface RebuiltSubscription {
  status: SubscriptionStatus;
  planTier: PlanTier | null;
  extraSeats: number;
  periodStart: Date | null;
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  pendingChange: RebuiltPendingChange | null;
  graceStartedAt: Date | null;
  creditBalanceCents: number;
}

export interface ReplayOptions {
  strict?: boolean;
}

function parseDateOrNull(date: Date | string | null | undefined): Date | null {
  if (!date) return null;
  const d = date instanceof Date ? date : new Date(date);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Pure Deterministic Subscription State Replay Engine (PRD Section 9.9, T-LEDGER-04).
 *
 * Reconstructs current subscription state by deterministically replaying all ledger events
 * in chronological sequence order (seq ASC, createdAt ASC, id ASC).
 *
 * LIMITATIONS & BOUNDARIES:
 * - Reconstructs all financial and lifecycle state fields supported by LedgerEntry.
 * - Non-financial operational metadata (such as billingAnchorDay, encrypted payment tokens,
 *   or external customer codes) are not stored on LedgerEntry and thus cannot be inferred
 *   exclusively from the ledger stream.
 */
export function rebuildSubscription(
  ledgerRows: readonly LedgerRowLike[],
  options?: ReplayOptions
): RebuiltSubscription {
  if (!ledgerRows || ledgerRows.length === 0) {
    return {
      status: SubscriptionStatus.NO_SUBSCRIPTION,
      planTier: null,
      extraSeats: 0,
      periodStart: null,
      periodEnd: null,
      cancelAtPeriodEnd: false,
      pendingChange: null,
      graceStartedAt: null,
      creditBalanceCents: 0,
    };
  }

  // 1. Sort rows deterministically: seq ASC -> createdAt ASC -> id ASC
  const sorted = [...ledgerRows].sort((a, b) => {
    if (a.seq !== undefined && b.seq !== undefined) {
      const diff = BigInt(a.seq) - BigInt(b.seq);
      if (diff < 0n) return -1;
      if (diff > 0n) return 1;
    }
    const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (aTime !== bTime) {
      return aTime - bTime;
    }
    const aId = a.id ?? '';
    const bId = b.id ?? '';
    return aId.localeCompare(bId);
  });

  // 2. Initialize baseline state
  let status: SubscriptionStatus = SubscriptionStatus.NO_SUBSCRIPTION;
  let planTier: PlanTier | null = null;
  let extraSeats = 0;
  let periodStart: Date | null = null;
  let periodEnd: Date | null = null;
  let cancelAtPeriodEnd = false;
  let pendingChange: RebuiltPendingChange | null = null;
  let graceStartedAt: Date | null = null;
  let creditBalanceCents = 0;

  // Track if initial period charge occurred
  let hasPeriodCharge = false;

  for (const entry of sorted) {
    // Accumulate running credit delta
    const creditDelta = entry.creditDeltaCents ?? 0;
    creditBalanceCents = addCents(creditBalanceCents, creditDelta);

    if (options?.strict && creditBalanceCents < 0) {
      throw new BillingError(
        'CORRUPT_LEDGER_SEQUENCE',
        `Ledger sequence produced negative credit balance (${creditBalanceCents} cents)`,
        500
      );
    }

    switch (entry.kind) {
      case LedgerKind.PERIOD_CHARGE: {
        hasPeriodCharge = true;
        status = SubscriptionStatus.ACTIVE;
        if (entry.planTier) {
          planTier = entry.planTier;
        }
        if (entry.extraSeats !== null && entry.extraSeats !== undefined) {
          extraSeats = entry.extraSeats;
        }
        if (entry.periodStart) {
          periodStart = parseDateOrNull(entry.periodStart);
        }
        if (entry.periodEnd) {
          periodEnd = parseDateOrNull(entry.periodEnd);
        }
        // Renewal applies or clears pending change, clears grace, resets cancellation flag
        pendingChange = null;
        graceStartedAt = null;
        cancelAtPeriodEnd = false;
        break;
      }

      case LedgerKind.PRORATION_CHARGE: {
        if (options?.strict && !hasPeriodCharge) {
          throw new BillingError(
            'CORRUPT_LEDGER_SEQUENCE',
            'Proration charge encountered before any period charge',
            500
          );
        }
        status = SubscriptionStatus.ACTIVE;
        if (entry.planTier) {
          planTier = entry.planTier;
        }
        if (entry.extraSeats !== null && entry.extraSeats !== undefined) {
          extraSeats = entry.extraSeats;
        }
        graceStartedAt = null;
        break;
      }

      case LedgerKind.PRORATION_CREDIT: {
        if (options?.strict && !hasPeriodCharge) {
          throw new BillingError(
            'CORRUPT_LEDGER_SEQUENCE',
            'Proration credit encountered before any period charge',
            500
          );
        }
        status = SubscriptionStatus.ACTIVE;
        if (entry.planTier) {
          planTier = entry.planTier;
        }
        if (entry.extraSeats !== null && entry.extraSeats !== undefined) {
          extraSeats = entry.extraSeats;
        }
        break;
      }

      case LedgerKind.PLAN_CHANGE_SCHEDULED: {
        pendingChange = {
          planTier: entry.pendingPlanTier ?? null,
          extraSeats: entry.pendingExtraSeats ?? null,
          effectiveAt: parseDateOrNull(entry.effectiveAt) ?? periodEnd,
        };
        break;
      }

      case LedgerKind.CANCEL_REQUESTED: {
        cancelAtPeriodEnd = true;
        break;
      }

      case LedgerKind.PAYMENT_FAILED: {
        status = SubscriptionStatus.PAST_DUE;
        graceStartedAt = parseDateOrNull(entry.effectiveAt) ?? parseDateOrNull(entry.createdAt);
        break;
      }

      case LedgerKind.ADJUSTMENT: {
        if (entry.planTier) {
          planTier = entry.planTier;
        }
        if (entry.extraSeats !== null && entry.extraSeats !== undefined) {
          extraSeats = entry.extraSeats;
        }
        break;
      }

      case LedgerKind.REFUND: {
        // Cash refund alone does not alter plan/seat limits unless accompanying adjustment exists
        break;
      }

      default:
        break;
    }
  }

  return {
    status,
    planTier,
    extraSeats,
    periodStart,
    periodEnd,
    cancelAtPeriodEnd,
    pendingChange,
    graceStartedAt,
    creditBalanceCents: Math.max(0, creditBalanceCents),
  };
}

