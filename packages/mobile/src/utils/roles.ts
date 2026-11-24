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

