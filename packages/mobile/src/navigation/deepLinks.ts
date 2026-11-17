/**
 * Rota Mobile — Deep Link Parser & Route Resolver
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8.5 & Section 12.3
 *
 * Supported schemes:
 * - https://rota.app/i#<token> | http(s)://.../i#<token> | https://.../i/<token> | rota://invite/<token>
 * - rota://verify-email/<token> | https://.../verify-email/<token>
 * - rota://reset-password/<token> | https://.../r/<token>
 * - rota://magic/<token> | https://.../m/<token> (explicitly disabled pending OQ decision)
 * - rota://billing/return?ref=<reference>
 * - rota://teams/<teamId>/shifts/<shiftId>
 * - rota://teams/<teamId>/swaps/<swapId>
 * - rota://teams/<teamId>/billing
 */

import type { ScreenName } from './navigationState';
import type { NotFoundReason } from '../state/appStore';
import { isOwnerRole, type UserRole } from '../utils/roles';

const ALLOWED_PROTOCOLS = new Set(['rota:', 'https:', 'http:', 'exp:']);
const SAFE_INVITE_TOKEN_REGEX = /^[A-Za-z0-9._-]{6,256}$/;
const SAFE_GENERIC_TOKEN_REGEX = /^[^\s?#<>'"\\]{6,512}$/;
const TOKEN_PATH_PREFIXES = new Set([
  'invite',
  'i',
  'verify-email',
  'reset-password',
  'r',
  'magic',
  'm',
]);
const SENSITIVE_QUERY_KEYS = new Set([
  'token',
  'invite',
  'code',
  'secret',
  'key',
  'ref',
  'tx_ref',
  'sig',
  'signature',
  'hash',
]);

export type ParsedDeepLink =
  | { kind: 'invite'; token: string }
  | { kind: 'verify_email'; token: string }
  | { kind: 'reset_password'; token: string }
  | { kind: 'magic_link' } // token never stored or logged per PRD Section 12.3
  | { kind: 'checkout_return'; reference?: string }
  | { kind: 'shift_detail'; teamId: string; shiftId: string }
  | { kind: 'swap_detail'; teamId: string; swapId: string }
  | { kind: 'billing'; teamId: string }
  | { kind: 'unknown'; path: string };

export interface ResolvedDeepLinkTarget {
  screen: ScreenName;
  token?: string;
  teamId?: string;
  shiftId?: string;
  swapId?: string;
  reference?: string;
  notFoundReason?: NotFoundReason;
  notFoundContext?: string;
  requiresAuth?: boolean;
  persistPendingInvite?: string;
}

function safeDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function extractFragmentInviteToken(rawHash: string): string | null {
  if (!rawHash || !rawHash.startsWith('#')) return null;
  const withoutHash = rawHash.slice(1);
  if (!withoutHash) return null;

  const decoded = safeDecodeUriComponent(withoutHash);
  if (decoded === null) return null;

  const candidate = decoded.startsWith('token=') ? decoded.slice(6) : decoded;
  if (!SAFE_INVITE_TOKEN_REGEX.test(candidate)) {
    return null;
  }
  return candidate;
}

function buildSafeUnknownPath(effective: string[]): string {
  const sanitized = effective.map((seg, idx) => {
    const prev = idx > 0 ? effective[idx - 1]?.toLowerCase() : undefined;
    if (prev && TOKEN_PATH_PREFIXES.has(prev)) {
      return '[REDACTED]';
    }
    return SAFE_INVITE_TOKEN_REGEX.test(seg) ? seg : 'invalid';
  });
  return sanitized.join('/');
}

/**
 * Strips raw token secrets from deep link paths, query parameters, and URL fragments
 * before diagnostic display or telemetry (PRD Section 12.3).
 */
export function sanitizeUrlForLogs(rawUrl: string): string {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return '[invalid-url]';
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return '[invalid-url]';
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return '[invalid-url]';
  }

  const isRotaScheme = parsed.protocol === 'rota:';
  const pathParts = parsed.pathname.split('/').filter(Boolean);
  const allSegments =
    isRotaScheme && parsed.host ? [parsed.host, ...pathParts] : pathParts;

  let redactRemainingSegments = false;
  const redacted = allSegments.map((seg) => {
    if (redactRemainingSegments) {
      return '[REDACTED]';
    }
    if (TOKEN_PATH_PREFIXES.has(seg.toLowerCase())) {
      redactRemainingSegments = true;
    }
    return seg;
  });

  const redactedQueryParts: string[] = [];
  parsed.searchParams.forEach((value, key) => {
    const lowerKey = key.toLowerCase();
    const shouldRedact =
      SENSITIVE_QUERY_KEYS.has(lowerKey) ||
      lowerKey.includes('token') ||
      lowerKey.includes('secret') ||
      lowerKey.includes('ref') ||
      value.length >= 6;
    redactedQueryParts.push(
      `${encodeURIComponent(key)}=${shouldRedact ? '[REDACTED]' : encodeURIComponent(value)}`
    );
  });

  const querySuffix =
    redactedQueryParts.length > 0 ? `?${redactedQueryParts.join('&')}` : '';
  const hashSuffix =
    parsed.hash && parsed.hash.length > 1
      ? '#[REDACTED]'
      : parsed.hash === '#'
      ? '#'
      : '';

  if (isRotaScheme) {
    return `${parsed.protocol}//${redacted.join('/')}${querySuffix}${hashSuffix}`;
  }
  const pathJoined = redacted.length > 0 ? `/${redacted.join('/')}` : '/';
  return `${parsed.protocol}//${parsed.host}${pathJoined}${querySuffix}${hashSuffix}`;
}

/**
 * Parses an incoming `rota://` or HTTPS link into a strongly-typed target descriptor.
 */
export function parseDeepLink(rawUrl: string): ParsedDeepLink | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { kind: 'unknown', path: 'invalid-url' };
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    return { kind: 'unknown', path: 'unsupported-scheme' };
  }

  const isRotaScheme = parsed.protocol === 'rota:';
  const hostSegment = isRotaScheme && parsed.host ? safeDecodeUriComponent(parsed.host) : '';
  if (hostSegment === null) {
    return { kind: 'unknown', path: 'malformed' };
  }

  const decodedParts: string[] = [];
  for (const rawSeg of parsed.pathname.split('/')) {
    if (!rawSeg) continue;
    const decoded = safeDecodeUriComponent(rawSeg.trim());
    if (decoded === null) {
      return { kind: 'unknown', path: 'malformed' };
    }
    const cleanSeg = decoded.trim();
    if (cleanSeg) {
      decodedParts.push(cleanSeg);
    }
  }

  // Combine host + path for custom scheme URLs like `rota://invite/tok_123`
  // where URL parses `invite` as host and `tok_123` as path[0].
  const segments = hostSegment ? [hostSegment, ...decodedParts] : decodedParts;

  // Handle Expo Go dev prefixes (`exp://host:port/--/invite/tok`) cleanly
  const separatorIdx = segments.indexOf('--');
  if (parsed.protocol === 'exp:' && separatorIdx < 0) {
    return { kind: 'unknown', path: 'invalid-expo-link' };
  }
  const effective = separatorIdx >= 0 ? segments.slice(separatorIdx + 1) : segments;

  if (effective.length === 0) {
    return null;
  }

  const head = effective[0]?.toLowerCase();

  // https://rota.app/i#<rawToken> | http(s)://host/i#<rawToken> | exp://.../--/i#<rawToken>
  if (head === 'i' && effective.length === 1) {
    if (parsed.search && parsed.search.length > 0) {
      return { kind: 'unknown', path: 'i' };
    }
    const fragmentToken = extractFragmentInviteToken(parsed.hash);
    if (fragmentToken) {
      return { kind: 'invite', token: fragmentToken };
    }
    return { kind: 'unknown', path: 'i' };
  }

  // rota://invite/<token> or https://host/i/<token>
  if (head === 'invite' || head === 'i') {
    const candidate = effective[1];
    const hasUnexpectedHash = Boolean(parsed.hash && parsed.hash.length > 1);
    if (
      effective.length === 2 &&
      candidate &&
      SAFE_INVITE_TOKEN_REGEX.test(candidate) &&
      !parsed.search &&
      !hasUnexpectedHash
    ) {
      return { kind: 'invite', token: candidate };
    }
    return { kind: 'unknown', path: head };
  }

  // rota://verify-email/<token> or https://host/verify-email/<token>
  if (head === 'verify-email') {
    const candidate = effective[1];
    if (effective.length === 2 && candidate && SAFE_GENERIC_TOKEN_REGEX.test(candidate)) {
      return { kind: 'verify_email', token: candidate };
    }
    return { kind: 'unknown', path: 'verify-email' };
  }

  // rota://reset-password/<token> or https://host/r/<token>
  if (head === 'reset-password' || head === 'r') {
    const candidate = effective[1];
    if (effective.length === 2 && candidate && SAFE_GENERIC_TOKEN_REGEX.test(candidate)) {
      return { kind: 'reset_password', token: candidate };
    }
    return { kind: 'unknown', path: head };
  }

  // rota://magic/<token> or https://host/m/<token>
  if (head === 'magic' || head === 'm') {
    return { kind: 'magic_link' };
  }

  // rota://billing/return?ref=<reference>
  if (head === 'billing' && effective[1]?.toLowerCase() === 'return') {
    const reference =
      parsed.searchParams.get('ref') ||
      parsed.searchParams.get('tx_ref') ||
      undefined;
    return { kind: 'checkout_return', reference };
  }

  // rota://teams/<teamId>/shifts/<shiftId>
  // rota://teams/<teamId>/swaps/<swapId>
  // rota://teams/<teamId>/billing
  if (head === 'teams' && effective[1]) {
    const teamId = effective[1];
    const resource = effective[2]?.toLowerCase();
    const resourceId = effective[3];

    if (resource === 'shifts' && resourceId) {
      return { kind: 'shift_detail', teamId, shiftId: resourceId };
    }
    if (resource === 'swaps' && resourceId) {
      return { kind: 'swap_detail', teamId, swapId: resourceId };
    }
    if (resource === 'billing') {
      return { kind: 'billing', teamId };
    }
  }

  return { kind: 'unknown', path: buildSafeUnknownPath(effective) };
}

/**
 * Resolves a parsed deep link against current authentication, active team, and role.
 * Enforces signed-in access to invite_landing and email_verification while blocking
 * unauthorized team or billing access cleanly to NoAccessNotFoundScreen.
 */
export function resolveDeepLinkForSession(
  parsed: ParsedDeepLink,
  session: {
    isAuthenticated: boolean;
    activeTeamId: string | null;
    activeRole: UserRole | null;
    memberTeamIds?: string[];
  }
): ResolvedDeepLinkTarget {
  switch (parsed.kind) {
    case 'invite':
      return {
        screen: 'invite_landing',
        token: parsed.token,
        persistPendingInvite: parsed.token,
      };

    case 'verify_email':
      return {
        screen: 'email_verification',
        token: parsed.token,
      };

    case 'reset_password':
      return {
        screen: 'reset_password',
        token: parsed.token,
      };

    case 'magic_link':
      return {
        screen: 'not_found',
        notFoundReason: 'magic_link_disabled',
        notFoundContext:
          'Magic link sign-in is disabled until provider authentication rules are finalized. Please sign in with email and password.',
      };

    case 'checkout_return':
      if (!session.isAuthenticated) {
        return { screen: 'signin', requiresAuth: true };
      }
      if (!session.activeTeamId) {
        return { screen: 'onboarding' };
      }
      if (!isOwnerRole(session.activeRole)) {
        return {
          screen: 'not_found',
          notFoundReason: 'forbidden',
          notFoundContext: 'Only team Owners can access billing and checkout confirmation.',
        };
      }
      return {
        screen: 'checkout_return',
        teamId: session.activeTeamId,
        reference: parsed.reference,
      };

    case 'shift_detail':
    case 'swap_detail':
    case 'billing': {
      if (!session.isAuthenticated) {
        return {
          screen: 'signin',
          requiresAuth: true,
        };
      }
      const allowedTeams = new Set(
        session.memberTeamIds && session.memberTeamIds.length > 0
          ? session.memberTeamIds
          : session.activeTeamId
          ? [session.activeTeamId]
          : []
      );
      if (!allowedTeams.has(parsed.teamId)) {
        return {
          screen: 'not_found',
          notFoundReason: 'no_access',
          notFoundContext: 'You do not have access to this team workspace resource.',
        };
      }
      if (parsed.kind === 'billing' && !isOwnerRole(session.activeRole)) {
        return {
          screen: 'not_found',
          notFoundReason: 'forbidden',
          notFoundContext: 'Billing management is restricted to team Owners.',
        };
      }
      if (parsed.kind === 'shift_detail') {
        return {
          screen: 'shift_detail',
          teamId: parsed.teamId,
          shiftId: parsed.shiftId,
        };
      }
      if (parsed.kind === 'swap_detail') {
        return {
          screen: 'swap_detail',
          teamId: parsed.teamId,
          swapId: parsed.swapId,
        };
      }
      return {
        screen: 'billing',
        teamId: parsed.teamId,
      };
    }

    case 'unknown':
    default:
      return {
        screen: 'not_found',
        notFoundReason: 'invalid_link',
        notFoundContext: 'This Rota link is unrecognized or no longer valid.',
      };
  }
}
