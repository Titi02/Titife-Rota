import { addCents, multiplyCentsByInteger } from '@rota/shared';
import { PlanTier } from '../../db/generated/shard/index.js';
import { BILLING_PLANS, PLAN_TIER_RANK } from './billing.constants.js';
import { BillingError } from './billing.errors.js';

export interface ProrationInput {
  currentPlanTier: PlanTier;
  currentExtraSeats: number;
  targetPlanTier: PlanTier;
  targetExtraSeats: number;
  periodStart: Date | string;
  periodEnd: Date | string;
  changeDate?: Date | string;
  seatsInUse?: number;
}

export type QuoteKind =
  | 'UPGRADE'
  | 'SEAT_ADDITION'
  | 'SEAT_REDUCTION'
  | 'PLAN_DOWNGRADE'
  | 'NO_CHANGE';

export interface ProrationQuoteResult {
  kind: QuoteKind;
  effective: 'NOW' | 'PERIOD_END';
  fromPlanTier: PlanTier;
  fromExtraSeats: number;
  toPlanTier: PlanTier;
  toExtraSeats: number;
  periodDays: number;
  daysRemaining: number;
  elapsedDays: number;
  oldTotalCents: number;
  newTotalCents: number;
  chargeForNewCents: number;
  creditForOldCents: number;
  netCents: number;
  chargeNowCents: number;
  creditCents: number;
  nextRenewalCents: number;
}

/**
 * Normalizes a date to UTC midnight timestamp (ms).
 */
export function toUtcMidnight(date: Date | string): number {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) {
    throw new BillingError('INVALID_DATE', `Invalid date provided: ${date}`, 422);
  }
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/**
 * Calculates total whole days in a billing period (D).
 * Period runs from periodStart (inclusive) to periodEnd (exclusive).
 */
export function calculatePeriodDays(periodStart: Date | string, periodEnd: Date | string): number {
  const startMs = toUtcMidnight(periodStart);
  const endMs = toUtcMidnight(periodEnd);
  const days = Math.round((endMs - startMs) / 86400000);
  if (days <= 0) {
    throw new BillingError(
      'INVALID_BILLING_PERIOD',
      `periodEnd (${new Date(endMs).toISOString()}) must be strictly after periodStart (${new Date(startMs).toISOString()})`,
      422
    );
  }
  return days;
}

/**
 * Calculates days remaining in the billing period (R).
 * PRD Section 9.6:
 * elapsed = whole UTC days from periodStart date to change date
 * R = D - elapsed (the day of change counts as remaining)
 * Change on day 1 -> R = D
 * Change on last day -> R = 1
 */
export function calculateDaysRemaining(
  periodStart: Date | string,
  periodEnd: Date | string,
  changeDate: Date | string = new Date()
): { periodDays: number; elapsedDays: number; daysRemaining: number } {
  const periodDays = calculatePeriodDays(periodStart, periodEnd);
  const startMs = toUtcMidnight(periodStart);
  const changeMs = toUtcMidnight(changeDate);

  const elapsedDays = Math.round((changeMs - startMs) / 86400000);
  if (elapsedDays < 0) {
    throw new BillingError(
      'INVALID_BILLING_PERIOD',
      'Change date cannot precede current billing period start date',
      422
    );
  }
  if (elapsedDays >= periodDays) {
    throw new BillingError(
      'INVALID_BILLING_PERIOD',
      'Billing period has already ended; proration cannot be calculated',
      422
    );
  }

  const daysRemaining = periodDays - elapsedDays;
  return { periodDays, elapsedDays, daysRemaining };
}

/**
 * Calculates the monthly total in integer USD cents for a given plan tier and extra seats.
 * Floating-point arithmetic is strictly prohibited (NFR-011).
 */
export function calculateMonthlyTotal(planTier: PlanTier, extraSeats: number = 0): number {
  const plan = BILLING_PLANS[planTier];
  if (!plan) {
    throw new BillingError('INVALID_PLAN_TIER', `Unknown plan tier: ${planTier}`, 422);
  }

  if (!Number.isSafeInteger(extraSeats) || extraSeats < 0) {
    throw new BillingError(
      'INVALID_SEAT_COUNT',
      `Extra seats must be a non-negative safe integer. Received: ${extraSeats}`,
      422
    );
  }

  if (planTier === 'STARTER' && extraSeats > 0) {
    throw new BillingError(
      'EXTRA_SEATS_NOT_AVAILABLE',
      'Starter plan cannot purchase extra seats',
      422
    );
  }

  if (extraSeats === 0 || plan.extraSeatPriceCents === null) {
    return plan.monthlyBaseCents;
  }

  const extraCostCents = multiplyCentsByInteger(extraSeats, plan.extraSeatPriceCents);
  return addCents(plan.monthlyBaseCents, extraCostCents);
}

/**
 * Calculates the maximum seats allowed for a plan tier and extra seats.
 */
export function calculateSeatLimit(planTier: PlanTier, extraSeats: number = 0): number {
  const plan = BILLING_PLANS[planTier];
  if (!plan) {
    throw new BillingError('INVALID_PLAN_TIER', `Unknown plan tier: ${planTier}`, 422);
  }
  if (!Number.isSafeInteger(extraSeats) || extraSeats < 0) {
    throw new BillingError('INVALID_SEAT_COUNT', `Invalid extra seat count: ${extraSeats}`, 422);
  }
  if (planTier === 'STARTER' && extraSeats > 0) {
    throw new BillingError(
      'EXTRA_SEATS_NOT_AVAILABLE',
      'Starter plan cannot purchase extra seats',
      422
    );
  }
  return plan.includedSeats + extraSeats;
}

/**
 * Pure Proration Calculation Engine.
 * Implements PRD Section 9.6 formula:
 * chargeForNew = floor(newTotal * R / D)
 * creditForOld = floor(oldTotal * R / D)
 * net = chargeForNew - creditForOld
 *
 * Integer-only arithmetic using BigInt floor division prevents floating-point drift (T-PRO-18).
 */
export function calculateProrationQuote(input: ProrationInput): ProrationQuoteResult {
  const {
    currentPlanTier,
    currentExtraSeats,
    targetPlanTier,
    targetExtraSeats,
    periodStart,
    periodEnd,
    changeDate = new Date(),
    seatsInUse,
  } = input;

  // 1. Validate extra seat counts and plan tier constraints
  if (!Number.isSafeInteger(currentExtraSeats) || currentExtraSeats < 0) {
    throw new BillingError('INVALID_SEAT_COUNT', `Invalid current extra seats: ${currentExtraSeats}`, 422);
  }
  if (!Number.isSafeInteger(targetExtraSeats) || targetExtraSeats < 0) {
    throw new BillingError('INVALID_SEAT_COUNT', `Invalid target extra seats: ${targetExtraSeats}`, 422);
  }
  if (currentPlanTier === 'STARTER' && currentExtraSeats > 0) {
    throw new BillingError('EXTRA_SEATS_NOT_AVAILABLE', 'Starter plan cannot have extra seats', 422);
  }
  if (targetPlanTier === 'STARTER' && targetExtraSeats > 0) {
    throw new BillingError('EXTRA_SEATS_NOT_AVAILABLE', 'Starter plan cannot purchase extra seats', 422);
  }

  // 2. Reject no-op changes (T-PRO-16)
  if (currentPlanTier === targetPlanTier && currentExtraSeats === targetExtraSeats) {
    throw new BillingError('NO_CHANGE', 'Target plan and seats are identical to current subscription', 409);
  }

  // 3. Validate seat limit against active seats in use (T-PRO-15)
  const targetSeatLimit = calculateSeatLimit(targetPlanTier, targetExtraSeats);
  if (seatsInUse !== undefined && seatsInUse > targetSeatLimit) {
    throw new BillingError(
      'SEAT_LIMIT_EXCEEDED',
      `Current seats in use (${seatsInUse}) exceed target seat limit (${targetSeatLimit})`,
      409,
      { seatsInUse, targetSeatLimit }
    );
  }

  // 4. Calculate period days and remaining days
  const { periodDays, elapsedDays, daysRemaining } = calculateDaysRemaining(
    periodStart,
    periodEnd,
    changeDate
  );

  const oldTotalCents = calculateMonthlyTotal(currentPlanTier, currentExtraSeats);
  const newTotalCents = calculateMonthlyTotal(targetPlanTier, targetExtraSeats);

  // 5. Handle Plan Downgrade (PRD Section 9.6 / 9.7 / T-PRO-09)
  // Plan downgrades do not charge or credit mid-cycle; they are scheduled for period end.
  const isPlanDowngrade = PLAN_TIER_RANK[targetPlanTier] < PLAN_TIER_RANK[currentPlanTier];
  if (isPlanDowngrade) {
    return {
      kind: 'PLAN_DOWNGRADE',
      effective: 'PERIOD_END',
      fromPlanTier: currentPlanTier,
      fromExtraSeats: currentExtraSeats,
      toPlanTier: targetPlanTier,
      toExtraSeats: targetExtraSeats,
      periodDays,
      daysRemaining,
      elapsedDays,
      oldTotalCents,
      newTotalCents,
      chargeForNewCents: 0,
      creditForOldCents: 0,
      netCents: 0,
      chargeNowCents: 0,
      creditCents: 0,
      nextRenewalCents: newTotalCents,
    };
  }

  // 6. Upgrades, seat additions, and seat reductions
  // Math: floor(total * R / D) using BigInt integer division
  const chargeForNewCents = Number(
    (BigInt(newTotalCents) * BigInt(daysRemaining)) / BigInt(periodDays)
  );
  const creditForOldCents = Number(
    (BigInt(oldTotalCents) * BigInt(daysRemaining)) / BigInt(periodDays)
  );
  const netCents = chargeForNewCents - creditForOldCents;

  let kind: QuoteKind;
  if (PLAN_TIER_RANK[targetPlanTier] > PLAN_TIER_RANK[currentPlanTier]) {
    kind = 'UPGRADE';
  } else if (targetExtraSeats > currentExtraSeats) {
    kind = 'SEAT_ADDITION';
  } else {
    kind = 'SEAT_REDUCTION';
  }

  let chargeNowCents = 0;
  let creditCents = 0;

  if (netCents > 0) {
    chargeNowCents = netCents;
  } else if (netCents < 0) {
    creditCents = Math.abs(netCents);
  }

  return {
    kind,
    effective: 'NOW',
    fromPlanTier: currentPlanTier,
    fromExtraSeats: currentExtraSeats,
    toPlanTier: targetPlanTier,
    toExtraSeats: targetExtraSeats,
    periodDays,
    daysRemaining,
    elapsedDays,
    oldTotalCents,
    newTotalCents,
    chargeForNewCents,
    creditForOldCents,
    netCents,
    chargeNowCents,
    creditCents,
    nextRenewalCents: newTotalCents,
  };
}

/**
 * Computes next billing period dates anchored to a fixed calendar day (1-31).
 * Clamps days exceeding month length (e.g. 31 Jan -> 28 Feb) without drifting anchorDay (T-PRO-20).
 */
export function computeNextBillingPeriod(
  currentPeriodStart: Date | string,
  anchorDay: number
): { periodStart: Date; periodEnd: Date } {
  if (!Number.isInteger(anchorDay) || anchorDay < 1 || anchorDay > 31) {
    throw new BillingError('INVALID_ANCHOR_DAY', `Anchor day must be between 1 and 31. Received: ${anchorDay}`, 422);
  }

  const start = currentPeriodStart instanceof Date ? currentPeriodStart : new Date(currentPeriodStart);
  if (Number.isNaN(start.getTime())) {
    throw new BillingError('INVALID_DATE', `Invalid period start date: ${currentPeriodStart}`, 422);
  }

  const startYear = start.getUTCFullYear();
  const startMonth = start.getUTCMonth();

  let nextYear = startYear;
  let nextMonth = startMonth + 1;
  if (nextMonth > 11) {
    nextMonth = 0;
    nextYear += 1;
  }

  // Last day of nextMonth: day 0 of (nextMonth + 1)
  const daysInNextMonth = new Date(Date.UTC(nextYear, nextMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(anchorDay, daysInNextMonth);

  const periodEnd = new Date(
    Date.UTC(
      nextYear,
      nextMonth,
      clampedDay,
      start.getUTCHours(),
      start.getUTCMinutes(),
      start.getUTCSeconds(),
      start.getUTCMilliseconds()
    )
  );

  return {
    periodStart: start,
    periodEnd,
  };
}

