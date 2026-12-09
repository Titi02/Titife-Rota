/**
 * Rota Mobile, Authoritative Seat Usage Presentation Logic (BUG-015, BUG-041)
 * Pure helper shared by SeatUsageIndicator and unit tests.
 * Never hardcodes plan seat limits; derives all figures from authoritative server values.
 */

import { strings } from '../strings/en';

export interface SeatUsageCalculationInput {
  seatsUsed: number;
  seatLimit: number;
  planTier?: string | null;
  activeSeats?: number;
  pendingInvites?: number;
  availableSeats?: number;
  summary?: 'committed' | 'inUse';
}

export interface SeatUsagePresentation {
  isUnsubscribed: boolean;
  active: number;
  pending: number;
  available: number;
  isFull: boolean;
  isOverCapacity: boolean;
  activePct: number;
  pendingPct: number;
  summaryText: string;
  a11yLabel: string;
}

export function resolveSeatUsagePresentation(
  input: SeatUsageCalculationInput
): SeatUsagePresentation {
  const seatsUsed = Math.max(0, input.seatsUsed);
  const seatLimit = Math.max(0, input.seatLimit);
  const { planTier, summary = 'committed' } = input;

  const isUnsubscribed =
    seatLimit <= 0 ||
    planTier === null ||
    planTier === 'NO_SUBSCRIPTION' ||
    (typeof planTier === 'string' && planTier.trim().length === 0);

  const safeLimit = Math.max(1, seatLimit);
  const pending = Math.max(0, input.pendingInvites ?? 0);
  const active = Math.max(0, input.activeSeats ?? seatsUsed - pending);
  const available = isUnsubscribed
    ? 0
    : Math.max(0, input.availableSeats ?? seatLimit - seatsUsed);

  const isFull = !isUnsubscribed && seatLimit > 0 && seatsUsed >= seatLimit;
  const isOverCapacity = !isUnsubscribed && seatLimit > 0 && seatsUsed > seatLimit;

  const activePct = isUnsubscribed ? 0 : Math.min(100, (active / safeLimit) * 100);
  const pendingPct = isUnsubscribed ? 0 : Math.min(100 - activePct, (pending / safeLimit) * 100);

  const summaryText = isUnsubscribed
    ? strings.ui.seatsNoPlan(seatsUsed)
    : summary === 'inUse'
    ? `${seatsUsed}${strings.ui.seatsInUse(seatLimit)}`
    : `${seatsUsed}${strings.ui.seatsCommittedSuffix(seatLimit)}`;

  const a11yLabel = isUnsubscribed
    ? strings.ui.seatsNoPlan(seatsUsed)
    : strings.ui.seatsA11y(active, pending, available);

  return {
    isUnsubscribed,
    active,
    pending,
    available,
    isFull,
    isOverCapacity,
    activePct,
    pendingPct,
    summaryText,
    a11yLabel,
  };
}
