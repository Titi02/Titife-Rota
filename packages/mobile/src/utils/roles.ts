/**
 * Rota Mobile — Role Normalization & Permission Helpers
 * Authority: packages/shared/src/roles.ts & PRD Section 5.2 (FR-020, AR-19)
 */

import {
  UserRole,
  DbRole,
  USER_ROLES,
  DB_ROLES,
  isValidRole,
  isValidDbRole,
  toApiRole,
  toDbRole,
} from '@rota/shared';

export type { UserRole, DbRole };
export { USER_ROLES, DB_ROLES, isValidRole, isValidDbRole, toApiRole, toDbRole };

export type TeamAccessState =
  | 'ACTIVE'
  | 'GRACE'
  | 'RESTRICTED'
  | 'NO_SUBSCRIPTION'
  | 'UNKNOWN';

/**
 * Normalizes any recognized role representation ('Owner' | 'OWNER' | 'owner', etc.)
 * into the authoritative application UserRole ('Owner' | 'Manager' | 'Staff').
 * Fails closed by throwing on unknown role strings rather than silently defaulting.
 */
export function normalizeRole(role: string): UserRole {
  const trimmed = role.trim();
  if (isValidRole(trimmed)) {
    return trimmed;
  }

  const upper = trimmed.toUpperCase();
  if (isValidDbRole(upper)) {
    return toApiRole(upper);
  }

  throw new Error(`[SECURITY] Unknown or invalid role: '${role}'`);
}

/**
 * Safe wrapper around normalizeRole returning null for missing or unrecognized values.
 */
export function tryNormalizeRole(role: unknown): UserRole | null {
  if (typeof role !== 'string' || role.trim().length === 0) {
    return null;
  }
  try {
    return normalizeRole(role);
  } catch {
    return null;
  }
}

export function isOwnerRole(role: string | null | undefined): boolean {
  return tryNormalizeRole(role) === 'Owner';
}

export function isManagerOrOwnerRole(role: string | null | undefined): boolean {
  const normalized = tryNormalizeRole(role);
  return normalized === 'Owner' || normalized === 'Manager';
}

export function isStaffRole(role: string | null | undefined): boolean {
  return tryNormalizeRole(role) === 'Staff';
}

export function formatRoleLabel(role: string | null | undefined): string {
  return tryNormalizeRole(role) ?? 'Member';
}

/**
 * Normalizes backend team access states (PRD Section 10.2 & existing UI status values).
 */
export function normalizeTeamAccessState(
  accessState: unknown,
  legacyStatus?: unknown
): TeamAccessState {
  if (typeof accessState === 'string') {
    const upper = accessState.trim().toUpperCase();
    if (upper === 'PAST_DUE') return 'GRACE';
    if (upper === 'CANCELED') return 'RESTRICTED';
    if (
      upper === 'ACTIVE' ||
      upper === 'GRACE' ||
      upper === 'RESTRICTED' ||
      upper === 'NO_SUBSCRIPTION'
    ) {
      return upper;
    }
  }

  if (typeof legacyStatus === 'string') {
    const lower = legacyStatus.trim().toLowerCase();
    if (lower === 'active') return 'ACTIVE';
    if (lower === 'grace' || lower === 'past_due') return 'GRACE';
    if (lower === 'restricted' || lower === 'canceled') return 'RESTRICTED';
    if (lower === 'no_subscription') return 'NO_SUBSCRIPTION';
  }

  return 'UNKNOWN';
}

export function accessStateToBannerStatus(
  accessState: unknown,
  legacyStatus?: unknown
): 'active' | 'grace' | 'restricted' | 'no_subscription' {
  const normalized = normalizeTeamAccessState(accessState, legacyStatus);
  if (normalized === 'ACTIVE') return 'active';
  if (normalized === 'GRACE') return 'grace';
  if (normalized === 'NO_SUBSCRIPTION') return 'no_subscription';
  return 'restricted';
}

/**
 * Determines whether mutating workspace actions must be locked on the client UI
 * until backend-verified ACTIVE or GRACE subscription status is confirmed.
 */
export function isTeamWriteRestricted(
  accessState: TeamAccessState | null | undefined
): boolean {
  return accessState !== 'ACTIVE' && accessState !== 'GRACE';
}

export interface TeamWriteAccessDetails {
  teamId?: string | null;
  accessState?: TeamAccessState | null;
}

export const TEAM_ACCESS_MAX_FRESHNESS_MS = 5 * 60 * 1000;

export interface TeamWriteAccessInput {
  sessionTeamId?: string | null;
  teamDetails?: TeamWriteAccessDetails | null;
  isLoading?: boolean;
  isPending?: boolean;
  isFetching?: boolean;
  isStale?: boolean;
  isError?: boolean;
  /** Timestamp (ms) of the last successful server response for teamDetails. */
  dataUpdatedAt?: number;
  /** Optional clock override for deterministic tests (defaults to Date.now()). */
  nowMs?: number;
}

export type TeamWriteGateStatus =
  | 'ALLOWED'
  | 'VERIFYING'
  | 'VERIFICATION_ERROR'
  | 'NO_SUBSCRIPTION'
  | 'RESTRICTED';

export interface TeamWriteAccessResolution {
  status: TeamWriteGateStatus;
  canWrite: boolean;
  isRestricted: boolean;
  isVerifying: boolean;
  isBackgroundRefreshing: boolean;
  isVerificationError: boolean;
  isConfirmedRestricted: boolean;
  effectiveAccessState: TeamAccessState;
}

/**
 * Determines whether a subscription status banner should be shown.
 * Suppresses misleading "Workspace Restricted" banners for ACTIVE or unresolved UNKNOWN states
 * (transient loading/verifying or network verification errors are surfaced separately).
 */
export function shouldShowSubscriptionBanner(
  accessState: TeamAccessState | null | undefined
): boolean {
  return (
    accessState === 'NO_SUBSCRIPTION' ||
    accessState === 'GRACE' ||
    accessState === 'RESTRICTED'
  );
}

/**
 * BUG-036: resolves both the fail-closed write gate (`canWrite`) and the user-facing
 * distinction between transient verification (`VERIFYING`), network/server failure
 * (`VERIFICATION_ERROR`), and confirmed subscription restrictions (`NO_SUBSCRIPTION` / `RESTRICTED`).
 *
 * Keeps action controls stable during routine background refreshes when the last
 * confirmed team-matched entitlement permits writes (`ACTIVE` or `GRACE`) and remains
 * within `TEAM_ACCESS_MAX_FRESHNESS_MS`, while still failing closed on unknown/loading
 * state, errors, team mismatch, confirmed restriction, or freshness-window expiry.
 */
export function resolveTeamWriteAccessState(
  input: TeamWriteAccessInput
): TeamWriteAccessResolution {
  if (!input.sessionTeamId) {
    return {
      status: 'VERIFYING',
      canWrite: false,
      isRestricted: true,
      isVerifying: true,
      isBackgroundRefreshing: false,
      isVerificationError: false,
      isConfirmedRestricted: false,
      effectiveAccessState: 'UNKNOWN',
    };
  }

  if (input.isError) {
    return {
      status: 'VERIFICATION_ERROR',
      canWrite: false,
      isRestricted: true,
      isVerifying: false,
      isBackgroundRefreshing: false,
      isVerificationError: true,
      isConfirmedRestricted: false,
      effectiveAccessState: 'UNKNOWN',
    };
  }

  const matchedDetails =
    input.teamDetails && input.teamDetails.teamId === input.sessionTeamId
      ? input.teamDetails
      : null;

  if (input.isLoading || input.isPending || !matchedDetails) {
    return {
      status: 'VERIFYING',
      canWrite: false,
      isRestricted: true,
      isVerifying: true,
      isBackgroundRefreshing: false,
      isVerificationError: false,
      isConfirmedRestricted: false,
      effectiveAccessState: 'UNKNOWN',
    };
  }

  const accessState = matchedDetails.accessState ?? 'UNKNOWN';
  const isRefreshingOrStale = Boolean(input.isFetching || input.isStale);

  if (isTeamWriteRestricted(accessState)) {
    if (accessState === 'UNKNOWN' && isRefreshingOrStale) {
      return {
        status: 'VERIFYING',
        canWrite: false,
        isRestricted: true,
        isVerifying: true,
        isBackgroundRefreshing: Boolean(input.isFetching),
        isVerificationError: false,
        isConfirmedRestricted: false,
        effectiveAccessState: 'UNKNOWN',
      };
    }

    if (accessState === 'NO_SUBSCRIPTION') {
      return {
        status: 'NO_SUBSCRIPTION',
        canWrite: false,
        isRestricted: true,
        isVerifying: false,
        isBackgroundRefreshing: Boolean(input.isFetching),
        isVerificationError: false,
        isConfirmedRestricted: true,
        effectiveAccessState: 'NO_SUBSCRIPTION',
      };
    }

    return {
      status: 'RESTRICTED',
      canWrite: false,
      isRestricted: true,
      isVerifying: false,
      isBackgroundRefreshing: Boolean(input.isFetching),
      isVerificationError: false,
      isConfirmedRestricted: true,
      effectiveAccessState: accessState,
    };
  }

  // Last confirmed team-matched entitlement permits writes (ACTIVE or GRACE).
  const nowMs = input.nowMs ?? Date.now();
  const hasTimestamp =
    typeof input.dataUpdatedAt === 'number' && Number.isFinite(input.dataUpdatedAt) && input.dataUpdatedAt > 0;
  const ageMs = hasTimestamp ? nowMs - input.dataUpdatedAt! : Number.POSITIVE_INFINITY;
  const isWithinFreshnessWindow =
    hasTimestamp && ageMs >= -60_000 && ageMs <= TEAM_ACCESS_MAX_FRESHNESS_MS;

  if (isRefreshingOrStale) {
    if (isWithinFreshnessWindow) {
      return {
        status: 'ALLOWED',
        canWrite: true,
        isRestricted: false,
        isVerifying: false,
        isBackgroundRefreshing: true,
        isVerificationError: false,
        isConfirmedRestricted: false,
        effectiveAccessState: accessState,
      };
    }

    return {
      status: 'VERIFYING',
      canWrite: false,
      isRestricted: true,
      isVerifying: true,
      isBackgroundRefreshing: Boolean(input.isFetching),
      isVerificationError: false,
      isConfirmedRestricted: false,
      effectiveAccessState: accessState,
    };
  }

  if (hasTimestamp && !isWithinFreshnessWindow) {
    return {
      status: 'VERIFYING',
      canWrite: false,
      isRestricted: true,
      isVerifying: true,
      isBackgroundRefreshing: false,
      isVerificationError: false,
      isConfirmedRestricted: false,
      effectiveAccessState: accessState,
    };
  }

  return {
    status: 'ALLOWED',
    canWrite: true,
    isRestricted: false,
    isVerifying: false,
    isBackgroundRefreshing: false,
    isVerificationError: false,
    isConfirmedRestricted: false,
    effectiveAccessState: accessState,
  };
}

/**
 * BUG-036: a write is enabled only after a fresh, successful, team-matched
 * server response says ACTIVE or GRACE. Loading, stale data, background
 * refetches, errors, mismatched teams, and session-cache-only states all fail
 * closed. The session cache remains suitable for display, never authorization.
 */
export function resolveTeamWriteAccess(input: TeamWriteAccessInput): boolean {
  return resolveTeamWriteAccessState(input).canWrite;
}

export const TEAM_ACCESS_REFRESH_COOLDOWN_MS = 5_000;

export interface TeamAccessAutoRefreshInput {
  teamId: string;
  isFocused: boolean;
  wasFocused: boolean;
  isOffline: boolean;
  isFetching: boolean;
  isStale: boolean;
  isError: boolean;
  hasData: boolean;
  dataUpdatedAt: number;
  nowMs: number;
  lastAttemptAtMs: number;
  lastStaleCycleKey: string | null;
}

export interface TeamAccessAutoRefreshDecision {
  shouldRefetch: boolean;
  cycleKey: string;
}

/**
 * Pure, loop-free decision function for refreshing stale team entitlement queries (BUG-036).
 * - Only focused, online screens with an active team may auto-refresh.
 * - Never auto-refreshes while already fetching or within the cooldown window.
 * - On focus transition (false -> true): recovers stale, errored, or missing data once.
 * - While continuously focused: triggers at most once per `dataUpdatedAt` cycle when `isStale`
 *   flips true, and NEVER retries automatically after an error (preventing infinite loops).
 */
export function decideTeamAccessAutoRefresh(
  input: TeamAccessAutoRefreshInput
): TeamAccessAutoRefreshDecision {
  const cycleKey = `${input.teamId}:${input.dataUpdatedAt}`;

  if (!input.teamId || !input.isFocused || input.isOffline || input.isFetching) {
    return { shouldRefetch: false, cycleKey };
  }

  const withinCooldown =
    input.lastAttemptAtMs > 0 &&
    input.nowMs - input.lastAttemptAtMs < TEAM_ACCESS_REFRESH_COOLDOWN_MS;
  if (withinCooldown) {
    return { shouldRefetch: false, cycleKey };
  }

  const justFocused = !input.wasFocused && input.isFocused;
  if (justFocused) {
    const needsRecovery = input.isStale || input.isError || !input.hasData;
    return { shouldRefetch: needsRecovery, cycleKey };
  }

  // While staying focused: never loop on errors; refresh at most once per stale dataUpdatedAt cycle.
  if (input.isError) {
    return { shouldRefetch: false, cycleKey };
  }

  if (input.isStale && input.lastStaleCycleKey !== cycleKey) {
    return { shouldRefetch: true, cycleKey };
  }

  return { shouldRefetch: false, cycleKey };
}

export interface TeamAccessRefreshTracker {
  lastAttemptAtMs: number;
  lastStaleCycleKey: string | null;
}

const teamAccessRefreshTrackers = new Map<string, TeamAccessRefreshTracker>();

export function getTeamAccessRefreshTracker(teamId: string): TeamAccessRefreshTracker {
  let tracker = teamAccessRefreshTrackers.get(teamId);
  if (!tracker) {
    tracker = { lastAttemptAtMs: 0, lastStaleCycleKey: null };
    teamAccessRefreshTrackers.set(teamId, tracker);
  }
  return tracker;
}

export function resetTeamAccessRefreshTracker(teamId?: string): void {
  if (teamId) {
    teamAccessRefreshTrackers.delete(teamId);
  } else {
    teamAccessRefreshTrackers.clear();
  }
}

