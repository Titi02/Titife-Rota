export type EffectiveSubscriptionState =
  | 'NO_SUBSCRIPTION'
  | 'ACTIVE'
  | 'PAST_DUE'
  | 'RESTRICTED'
  | 'CANCELED';

export interface SubscriptionPolicyInput {
  status: string;
  planTier?: string | null;
  extraSeats?: number | null;
  pendingPlanTier?: string | null;
  pendingExtraSeats?: number | null;
  graceEndsAt?: Date | string | null;
}

const PLAN_BASE_SEATS: Record<string, number> = {
  STARTER: 5,
  TEAM: 15,
  BUSINESS: 40,
};

function toMillis(date: Date | string | null | undefined): number | null {
  if (!date) return null;
  const ts = date instanceof Date ? date.getTime() : Date.parse(date);
  return Number.isFinite(ts) ? ts : null;
}

/**
 * Resolves effective team access state enforcing the 3-day grace deadline and zero free trial.
 */
export function resolveEffectiveAccessState(
  subscription: SubscriptionPolicyInput | null | undefined,
  nowMs: number = Date.now()
): EffectiveSubscriptionState {
  if (!subscription) {
    return 'NO_SUBSCRIPTION';
  }

  const raw = subscription.status;
  if (raw === 'PAST_DUE') {
    const graceMs = toMillis(subscription.graceEndsAt);
    if (graceMs !== null && graceMs <= nowMs) {
      return 'RESTRICTED';
    }
    return 'PAST_DUE';
  }

  if (
    raw === 'ACTIVE' ||
    raw === 'NO_SUBSCRIPTION' ||
    raw === 'RESTRICTED' ||
    raw === 'CANCELED'
  ) {
    return raw;
  }

  return 'NO_SUBSCRIPTION';
}

/**
 * Paid-feature write gating (`NO_SUBSCRIPTION`, `RESTRICTED`, `CANCELED`, or expired `PAST_DUE` -> false).
 */
export function isSubscriptionWriteAllowed(
  subscription: SubscriptionPolicyInput | null | undefined,
  nowMs: number = Date.now()
): boolean {
  const effective = resolveEffectiveAccessState(subscription, nowMs);
  return effective === 'ACTIVE' || effective === 'PAST_DUE';
}

export function getRestrictedSubscriptionMessage(
  subscription: SubscriptionPolicyInput | null | undefined,
  nowMs: number = Date.now()
): string {
  const effective = resolveEffectiveAccessState(subscription, nowMs);

  switch (effective) {
    case 'NO_SUBSCRIPTION':
      return 'An active paid subscription is required before editing schedules or adding members. Please select a plan in Settings > Billing.';
    case 'CANCELED':
      return 'Your team subscription has been canceled. Please renew a plan in Settings > Billing to resume edits.';
    case 'RESTRICTED':
      if (subscription?.status === 'PAST_DUE') {
        return 'Your 3-day payment grace period has expired. Please resolve payment in Settings > Billing.';
      }
      return 'Team write access is restricted due to past-due subscription. Please resolve payment in Settings > Billing.';
    default:
      return 'Team write access is restricted. Please review your subscription in Settings > Billing.';
  }
}

/**
 * Computes active seat limit per PRD Section 9 & FR-019 (0 seats when unpaid/restricted/canceled).
 */
export function getSeatLimitForSubscription(
  subscription: SubscriptionPolicyInput | null | undefined,
  nowMs: number = Date.now()
): number {
  if (!isSubscriptionWriteAllowed(subscription, nowMs) || !subscription?.planTier) {
    return 0;
  }

  const baseSeats = PLAN_BASE_SEATS[subscription.planTier] ?? 0;
  if (baseSeats === 0) {
    return 0;
  }

  const extra = Math.max(0, subscription.extraSeats ?? 0);
  const currentLimit = baseSeats + extra;

  // PRD FR-094a: While a downgrade is scheduled, seat checks use the lower of current and scheduled limit
  if (subscription.pendingPlanTier) {
    const pendingBase = PLAN_BASE_SEATS[subscription.pendingPlanTier] ?? 0;
    if (pendingBase > 0) {
      const pendingExtra = Math.max(0, subscription.pendingExtraSeats ?? 0);
      const pendingLimit = pendingBase + pendingExtra;
      return Math.min(currentLimit, pendingLimit);
    }
  }

  return currentLimit;
}

/**
 * Counts occupied seats with configurable Owner seat inclusion (`[OPEN-Q] OQ-06`).
 */
export function countUsedSeats(
  memberships: Array<{ role: string }>,
  ownerCountsAsSeat: boolean = true
): number {
  if (ownerCountsAsSeat) {
    return memberships.length;
  }
  return memberships.filter((m) => m.role !== 'OWNER').length;
}

export interface InviteSeatReservationInput {
  id?: string;
  status: string;
  expiresAt: Date | string;
}

/**
 * Counts active, non-expired pending invitations reserving seats for a team.
 * Expired, revoked, or accepted invitations do not reserve seats (PRD FR-028).
 */
export function countPendingInviteSeats(
  invites: InviteSeatReservationInput[],
  options?: {
    nowMs?: number;
    excludeInviteId?: string;
  }
): number {
  const nowMs = options?.nowMs ?? Date.now();
  const excludeInviteId = options?.excludeInviteId;

  return invites.filter((invite) => {
    if (excludeInviteId && invite.id === excludeInviteId) {
      return false;
    }
    if (invite.status !== 'PENDING') {
      return false;
    }
    const expiresMs = toMillis(invite.expiresAt);
    return expiresMs !== null && expiresMs > nowMs;
  }).length;
}

/**
 * Counts committed team seats across active memberships and non-expired pending invites
 * per PRD FR-025, FR-026, FR-028, and OQ-06.
 */
export function countCommittedSeats(params: {
  memberships: Array<{ role: string }>;
  invites?: InviteSeatReservationInput[];
  ownerCountsAsSeat?: boolean;
  nowMs?: number;
  excludeInviteId?: string;
}): {
  activeSeats: number;
  pendingInviteSeats: number;
  totalSeats: number;
} {
  const activeSeats = countUsedSeats(
    params.memberships,
    params.ownerCountsAsSeat ?? true
  );
  const pendingInviteSeats = countPendingInviteSeats(params.invites ?? [], {
    nowMs: params.nowMs,
    excludeInviteId: params.excludeInviteId,
  });

  return {
    activeSeats,
    pendingInviteSeats,
    totalSeats: activeSeats + pendingInviteSeats,
  };
}

