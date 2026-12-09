/**
 * Shared seat-capacity evaluation for billing initiation and settlement.
 *
 * Authority: PRD FR-025, FR-026, FR-028, FR-094, FR-094a and OQ-06.
 * All billing paths must use the same committed-seat definition and the same
 * configured Owner seat-counting policy.
 */

import { PlanTier } from '../../db/generated/shard/index.js';
import { BillingError } from './billing.errors.js';
import { calculateSeatLimit } from './proration.engine.js';
import { countCommittedSeats } from '../teams/subscription.policy.js';

export interface SeatCapacityEvaluation {
  allowed: boolean;
  seatsInUse: number;
  seatLimit: number;
  ownerUserId: string | null;
  targetPlanTier: string;
  targetExtraSeats: number;
}

/**
 * Evaluates committed seats against a target plan under an already-acquired Team row lock.
 * Does not mutate state; callers decide whether to reject the request or hold a verified payment.
 */
export async function evaluateSeatCapacity(
  client: any,
  teamId: string,
  targetPlanTier: string,
  targetExtraSeats: number,
  ownerCountsAsSeat: boolean
): Promise<SeatCapacityEvaluation> {
  if (!client?.membership?.findMany) {
    throw new BillingError(
      'DATABASE_UNAVAILABLE',
      'Unable to verify team seat capacity',
      503
    );
  }

  const [memberships, invites] = await Promise.all([
    client.membership.findMany({ where: { teamId } }),
    client.invite?.findMany
      ? client.invite.findMany({ where: { teamId, status: 'PENDING' } })
      : Promise.resolve([]),
  ]);

  const committed = countCommittedSeats({
    memberships,
    invites,
    ownerCountsAsSeat,
  });
  const seatLimit = calculateSeatLimit(targetPlanTier as PlanTier, targetExtraSeats ?? 0);
  const ownerMembership = memberships.find(
    (membership: any) => String(membership.role).toUpperCase() === 'OWNER'
  );

  return {
    allowed: committed.totalSeats <= seatLimit,
    seatsInUse: committed.totalSeats,
    seatLimit,
    ownerUserId: ownerMembership?.userId ?? null,
    targetPlanTier,
    targetExtraSeats,
  };
}

export function assertSeatCapacity(evaluation: SeatCapacityEvaluation): void {
  if (evaluation.allowed) return;

  throw new BillingError(
    'SEAT_LIMIT_EXCEEDED',
    `Current seats in use (${evaluation.seatsInUse}) exceed target plan seat limit (${evaluation.seatLimit})`,
    409,
    {
      seatsInUse: evaluation.seatsInUse,
      seatLimit: evaluation.seatLimit,
      planTier: evaluation.targetPlanTier,
      extraSeats: evaluation.targetExtraSeats,
    }
  );
}
