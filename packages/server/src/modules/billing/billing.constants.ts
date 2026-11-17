import { PlanTier } from '../../db/generated/shard/index.js';

export interface PlanConfig {
  tier: PlanTier;
  name: string;
  monthlyBaseCents: number;
  includedSeats: number;
  extraSeatPriceCents: number | null;
}

/**
 * Authoritative Plan Catalogue per PRD Section 9.2 & AR-57.
 * Prices and seat counts are fixed catalogue integers.
 * Starter does not allow extra seats.
 */
export const BILLING_PLANS: Record<PlanTier, PlanConfig> = {
  STARTER: {
    tier: 'STARTER',
    name: 'Starter',
    monthlyBaseCents: 2000,
    includedSeats: 5,
    extraSeatPriceCents: null,
  },
  TEAM: {
    tier: 'TEAM',
    name: 'Team',
    monthlyBaseCents: 5000,
    includedSeats: 15,
    extraSeatPriceCents: 300,
  },
  BUSINESS: {
    tier: 'BUSINESS',
    name: 'Business',
    monthlyBaseCents: 12000,
    includedSeats: 40,
    extraSeatPriceCents: 200,
  },
} as const;

export const PLAN_TIER_RANK: Record<PlanTier, number> = {
  STARTER: 1,
  TEAM: 2,
  BUSINESS: 3,
};

export const QUOTE_TTL_MS = 15 * 60 * 1000; // 15 minutes quote validity (PRD Section 9.7)
export const DEFAULT_GRACE_PERIOD_DAYS = 3; // 3-day grace period (PRD Section 9.8, BR-01)

