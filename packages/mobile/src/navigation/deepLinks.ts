/**
 * Rota Mobile — Deep Link Parser & Route Resolver
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8.5 & Section 12.3
 *
 * Supported schemes:
 * - http(s)://<configured-host>/i#<token> | http(s)://.../i#<token> | https://.../i/<token> | rota://invite/<token>
 * - rota://verify-email/<token> | https://.../verify-email/<token>
 * - rota://reset-password/<token> | https://.../r/<token>
 * - rota://magic/<token> | https://.../m/<token> (decommissioned and safely rejected as unknown)
 * - rota://billing/return?ref=<reference>
 * - rota://teams/<teamId>/shifts/<shiftId>
 * - rota://teams/<teamId>/swaps/<swapId>
 * - rota://teams/<teamId>/billing
 */

import type { ScreenName } from './navigationState';
import type { NotFoundReason } from '../state/appStore';
import { isOwnerRole, type UserRole } from '../utils/roles';

declare const __DEV__: boolean;

// Temporary diagnostic helpers for BUG-040 (strictly guarded by __DEV__)
const DIAG_KNOWN_DESTINATIONS = new Set([
  'invite',
  'i',
  'verify-email',
  'reset-password',
  'r',
  'billing',
  'teams',
  'magic',
  'm',
  'open',
  'expo-development-client',
]);

const DIAG_KNOWN_QUERY_PARAMS = new Set([
  'ref',
  'tx_ref',
  '__expo_disable_fab',
  '__expo_url',
  'url',
]);

const COMPOSITE_TOKEN_FORMAT_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/i;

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

export interface InviteTokenExtractionResult {
  valid: boolean;
  token?: string;
  source?: 'url' | 'raw_token';
  error?: string;
}

export const DUPLICATE_DEEP_LINK_WINDOW_MS = 1500;

export interface DeepLinkReadiness {
  isSessionRestoring: boolean;
  isNavigationReady: boolean;
}

export type DeepLinkReceiveDecision =
  | { action: 'deliver'; url: string }
  | { action: 'queue'; url: string }
  | { action: 'ignore_duplicate' }
  | { action: 'ignore_empty' };

export interface DeepLinkDeliveryGuard {
  receive: (
    rawUrl: string | null | undefined,
    source: 'initial' | 'event',
    readiness: DeepLinkReadiness,
    nowMs?: number
  ) => DeepLinkReceiveDecision;
  flush: (readiness: DeepLinkReadiness, nowMs?: number) => string | null;
  getPendingUrl: () => string | null;
  markInitialHandled: (rawUrl: string | null | undefined, nowMs?: number) => void;
  requeue: (rawUrl: string | null | undefined) => void;
}

/**
 * Privacy-safe deep-link diagnostic logger.
 * Strips all invitation tokens, fragments, credentials, and sensitive query values via
 * `sanitizeUrlForLogs` before emitting structured metadata.
 */
export function logSafeDeepLinkEvent(
  event: string,
  meta?: {
    url?: string | null;
    source?: string;
    action?: string;
    screen?: string;
    reason?: string;
  }
): void {
  const parts: string[] = [`event=${event}`];
  if (meta?.source) parts.push(`source=${meta.source}`);
  if (meta?.action) parts.push(`action=${meta.action}`);
  if (meta?.screen) parts.push(`screen=${meta.screen}`);
  if (meta?.reason) parts.push(`reason=${meta.reason}`);
  if (meta?.url) parts.push(`url=${sanitizeUrlForLogs(meta.url)}`);
  console.info(`[ROTA_LINK] ${parts.join(' ')}`);
}

/**
 * Pure cold-start & warm-start deep-link delivery guard (BUG-040 regression).
 *
 * Guarantees:
 * 1. Cold-start initial URLs are accepted at most once per app launch.
 * 2. Deep links arriving while session restore is in flight OR before React Navigation's
 *    NavigationContainer fires onReady are queued instead of silently dropped.
 * 3. Rapid duplicate delivery of the exact same URL (e.g. initial URL + runtime event
 *    for the same launch intent) is suppressed within DUPLICATE_DEEP_LINK_WINDOW_MS,
 *    while still allowing a user to intentionally reopen the same link later.
 */
export function createDeepLinkDeliveryGuard(
  duplicateWindowMs: number = DUPLICATE_DEEP_LINK_WINDOW_MS
): DeepLinkDeliveryGuard {
  let initialUrlHandled = false;
  let pendingUrl: string | null = null;
  let lastDeliveredUrl: string | null = null;
  let lastDeliveredAtMs = -Infinity;

  const isRecentDuplicate = (url: string, nowMs: number): boolean =>
    lastDeliveredUrl === url && nowMs - lastDeliveredAtMs < duplicateWindowMs;

  return {
    receive(rawUrl, source, readiness, nowMs = Date.now()) {
      const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
      if (!trimmed) {
        return { action: 'ignore_empty' };
      }

      if (source === 'initial') {
        if (initialUrlHandled) {
          return { action: 'ignore_duplicate' };
        }
        initialUrlHandled = true;
      }

      if (pendingUrl === trimmed || isRecentDuplicate(trimmed, nowMs)) {
        return { action: 'ignore_duplicate' };
      }

      if (readiness.isSessionRestoring || !readiness.isNavigationReady) {
        pendingUrl = trimmed;
        return { action: 'queue', url: trimmed };
      }

      pendingUrl = null;
      lastDeliveredUrl = trimmed;
      lastDeliveredAtMs = nowMs;
      return { action: 'deliver', url: trimmed };
    },

    flush(readiness, nowMs = Date.now()) {
      if (readiness.isSessionRestoring || !readiness.isNavigationReady || !pendingUrl) {
        return null;
      }

      const queued = pendingUrl;
      pendingUrl = null;

      if (isRecentDuplicate(queued, nowMs)) {
        return null;
      }

      lastDeliveredUrl = queued;
      lastDeliveredAtMs = nowMs;
      return queued;
    },

    getPendingUrl() {
      return pendingUrl;
    },

    markInitialHandled(rawUrl, nowMs = Date.now()) {
      const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
      if (!trimmed) return;
      initialUrlHandled = true;
      if (pendingUrl === trimmed) {
        pendingUrl = null;
      }
      lastDeliveredUrl = trimmed;
      lastDeliveredAtMs = nowMs;
    },

    requeue(rawUrl) {
      const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
      if (!trimmed) return;
      pendingUrl = trimmed;
      if (lastDeliveredUrl === trimmed) {
        lastDeliveredUrl = null;
        lastDeliveredAtMs = -Infinity;
      }
    },
  };
}

function safeDecodeUriComponent(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Returns true if the URL contains any query parameter other than Expo's reserved
 * dev-launcher command parameters (`__expo_*`). Matches `ExpoLauncherUrl.kt` so
 * dev-client launch commands never break invite parsing while all other unexpected
 * query params remain strictly rejected.
 */
function hasNonExpoSearchParams(parsed: URL): boolean {
  if (!parsed.search || parsed.search.length <= 1) {
    return false;
  }
  const rawPairs = parsed.search.slice(1).split('&');
  for (const pair of rawPairs) {
    if (!pair) continue;
    const eqIdx = pair.indexOf('=');
    const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
    const decodedKey = safeDecodeUriComponent(rawKey);
    if (decodedKey === null || !decodedKey.startsWith('__expo_')) {
      return true;
    }
  }
  return false;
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
function parseDeepLinkInternal(rawUrl: string): ParsedDeepLink | null {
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

  // http(s)://<configured-host>/i#<rawToken> | http(s)://host/i#<rawToken> | exp://.../--/i#<rawToken>
  if (head === 'i' && effective.length === 1) {
    if (hasNonExpoSearchParams(parsed)) {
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
      !hasNonExpoSearchParams(parsed) &&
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

  // Decommissioned: rota://magic/<token> or https://host/m/<token> rejected as unknown/invalid link
  if (head === 'magic' || head === 'm') {
    return { kind: 'unknown', path: head };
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

let lastParserInvocationId = 0;
let activeDiagnosticContext: { id: number; text: string } | null = null;

function consumeLastDiagnosticContext(): string | null {
  if (!activeDiagnosticContext) return null;
  const text = activeDiagnosticContext.text;
  activeDiagnosticContext = null;
  return text;
}

function buildDiagnosticSummary(rawUrl: string, result: ParsedDeepLink | null): string {
  try {
    if (!rawUrl || typeof rawUrl !== 'string' || !rawUrl.trim()) {
      return '[DIAG] scheme:UNKNOWN | dest:UNKNOWN | segs:0 | tokLen:0 | compValid:false | qParams:none | unkParams:0 | frag:false | res:null | rej:EMPTY_OR_NON_STRING';
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return `[DIAG] scheme:UNKNOWN | dest:UNKNOWN | segs:0 | tokLen:0 | compValid:false | qParams:none | unkParams:0 | frag:false | res:${result ? result.kind : 'null'} | rej:INVALID_URL_SYNTAX`;
    }

    const approvedScheme = ALLOWED_PROTOCOLS.has(parsed.protocol) ? parsed.protocol : 'UNKNOWN';

    const isRotaScheme = parsed.protocol === 'rota:';
    const hostSegment = isRotaScheme && parsed.host ? safeDecodeUriComponent(parsed.host) : '';
    const decodedParts: string[] = [];
    let isPathMalformed = false;
    for (const rawSeg of parsed.pathname.split('/')) {
      if (!rawSeg) continue;
      const decoded = safeDecodeUriComponent(rawSeg.trim());
      if (decoded === null) {
        isPathMalformed = true;
        break;
      }
      const cleanSeg = decoded.trim();
      if (cleanSeg) decodedParts.push(cleanSeg);
    }

    const segments = hostSegment ? [hostSegment, ...decodedParts] : decodedParts;
    const separatorIdx = segments.indexOf('--');
    const effective = separatorIdx >= 0 ? segments.slice(separatorIdx + 1) : segments;
    const head = effective[0]?.toLowerCase() || '';

    const recognizedDestination = DIAG_KNOWN_DESTINATIONS.has(head) ? head : 'UNKNOWN';
    const pathSegmentCount = effective.length;

    const candidate = (head === 'invite' || head === 'i') ? effective[1] || null : null;
    const invitationTokenLength = candidate ? candidate.length : 0;
    const isCompositeTokenValid = candidate ? COMPOSITE_TOKEN_FORMAT_REGEX.test(candidate) : false;

    // Safe query parameter parsing without URLSearchParams iterator methods
    const recognizedQueryParamNames: string[] = [];
    let unknownOrDuplicateParamCount = 0;
    const seenParams = new Set<string>();

    if (parsed.search && parsed.search.length > 1) {
      const searchClean = parsed.search.startsWith('?') ? parsed.search.slice(1) : parsed.search;
      const rawPairs = searchClean.split('&');
      for (const pair of rawPairs) {
        if (!pair) continue;
        const eqIdx = pair.indexOf('=');
        const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
        const decodedKey = safeDecodeUriComponent(rawKey) || 'malformed';
        if (DIAG_KNOWN_QUERY_PARAMS.has(decodedKey)) {
          if (seenParams.has(decodedKey)) {
            unknownOrDuplicateParamCount++;
          } else {
            seenParams.add(decodedKey);
            recognizedQueryParamNames.push(decodedKey);
          }
        } else {
          unknownOrDuplicateParamCount++;
        }
      }
    }

    const fragmentPresence = Boolean(parsed.hash && parsed.hash.length > 1);
    const parserResult = result ? result.kind : 'null';

    let exactRejectionReason = 'NONE';
    if (!result || result.kind === 'unknown') {
      if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
        exactRejectionReason = 'UNSUPPORTED_SCHEME';
      } else if (hostSegment === null) {
        exactRejectionReason = 'MALFORMED_HOST';
      } else if (isPathMalformed) {
        exactRejectionReason = 'MALFORMED_PATH';
      } else if (parsed.protocol === 'exp:' && separatorIdx < 0) {
        exactRejectionReason = 'INVALID_EXPO_LINK';
      } else if (effective.length === 0) {
        exactRejectionReason = 'EMPTY_PATH_SEGMENTS';
      } else if (head === 'i' && effective.length === 1) {
        if (hasNonExpoSearchParams(parsed)) {
          exactRejectionReason = 'I_SEARCH_PARAMS_PRESENT';
        } else {
          exactRejectionReason = 'I_MISSING_OR_INVALID_FRAGMENT';
        }
      } else if (head === 'invite' || head === 'i') {
        if (effective.length !== 2) {
          exactRejectionReason = 'INVITE_PATH_LENGTH_MISMATCH';
        } else if (!candidate) {
          exactRejectionReason = 'INVITE_MISSING_TOKEN';
        } else if (!SAFE_INVITE_TOKEN_REGEX.test(candidate)) {
          exactRejectionReason = 'INVITE_TOKEN_REGEX_MISMATCH';
        } else if (hasNonExpoSearchParams(parsed)) {
          exactRejectionReason = 'INVITE_SEARCH_PARAMS_PRESENT';
        } else if (parsed.hash && parsed.hash.length > 1) {
          exactRejectionReason = 'INVITE_UNEXPECTED_HASH';
        } else {
          exactRejectionReason = 'INVITE_UNKNOWN_REJECTION';
        }
      } else if (head === 'open') {
        exactRejectionReason = 'DESTINATION_OPEN_UNHANDLED';
      } else if (head === 'expo-development-client') {
        exactRejectionReason = 'EXPO_DEV_CLIENT_WRAPPER_UNHANDLED';
      } else {
        exactRejectionReason = 'UNRECOGNIZED_DESTINATION';
      }
    }

    const qParamsStr = recognizedQueryParamNames.length > 0
      ? recognizedQueryParamNames.join(',')
      : 'none';

    return `[DIAG] scheme:${approvedScheme} | dest:${recognizedDestination} | segs:${pathSegmentCount} | tokLen:${invitationTokenLength} | compValid:${isCompositeTokenValid} | qParams:${qParamsStr} | unkParams:${unknownOrDuplicateParamCount} | frag:${fragmentPresence} | res:${parserResult} | rej:${exactRejectionReason}`;
  } catch (_err) {
    return '[DIAG] DIAGNOSTIC_ERROR';
  }
}

/**
 * Parses an incoming `rota://` or HTTPS link into a strongly-typed target descriptor.
 */
export function parseDeepLink(rawUrl: string): ParsedDeepLink | null {
  const invocationId = ++lastParserInvocationId;
  const result = parseDeepLinkInternal(rawUrl);

  if (typeof __DEV__ !== 'undefined' && __DEV__) {
    try {
      const diagText = buildDiagnosticSummary(rawUrl, result);
      activeDiagnosticContext = { id: invocationId, text: diagText };
      console.log('[BUG040_DIAGNOSTIC]', diagText);
    } catch {
      activeDiagnosticContext = { id: invocationId, text: '[DIAG] DIAGNOSTIC_ERROR' };
    }
  }

  return result;
}

const SCHEMELESS_INVITE_URL_REGEX =
  /^(?:[a-z0-9.-]+(?::\d+)?)\/(?:i|invite)(?:[#/].*)?$/i;

function isCompositeInviteTokenFormat(candidate: string): boolean {
  if (!SAFE_INVITE_TOKEN_REGEX.test(candidate)) {
    return false;
  }
  const dotIdx = candidate.indexOf('.');
  return (
    dotIdx > 0 &&
    dotIdx === candidate.lastIndexOf('.') &&
    dotIdx < candidate.length - 1
  );
}

/**
 * Extracts a canonical `<teamId>.<secret>` invitation token from either:
 * - A full Rota invitation URL (`http(s)://.../i#<token>`, `http(s)://.../i/<token>`,
 *   `rota://invite/<token>`, `exp://.../--/i#<token>`, or schemeless `<host>/i#<token>`), OR
 * - A raw composite invitation token (`<teamId>.<secret>`).
 *
 * Rejects empty input, whitespace, malformed links, and non-invitation URLs cleanly
 * client-side so screens display accurate validation errors instead of falsely reporting
 * the invitation as expired.
 */
export function extractInviteToken(rawInput: string): InviteTokenExtractionResult {
  if (!rawInput || typeof rawInput !== 'string' || rawInput.trim().length === 0) {
    return {
      valid: false,
      error: 'Paste an invitation link or token to continue.',
    };
  }

  let candidate = rawInput.trim();
  if (
    (candidate.startsWith('<') && candidate.endsWith('>')) ||
    (candidate.startsWith('"') && candidate.endsWith('"')) ||
    (candidate.startsWith("'") && candidate.endsWith("'"))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  if (!candidate) {
    return {
      valid: false,
      error: 'Paste an invitation link or token to continue.',
    };
  }

  if (/\s/.test(candidate)) {
    return {
      valid: false,
      error: 'Invitation links and tokens cannot contain spaces. Copy only the link or token and try again.',
    };
  }

  const looksLikeUrl =
    candidate.includes('://') ||
    /^[a-z][a-z0-9+.-]*:/i.test(candidate) ||
    candidate.includes('/') ||
    candidate.includes('#') ||
    candidate.includes('?');

  if (looksLikeUrl) {
    const normalizedUrl =
      !candidate.includes('://') && SCHEMELESS_INVITE_URL_REGEX.test(candidate)
        ? `https://${candidate}`
        : candidate;

    const parsed = parseDeepLinkInternal(normalizedUrl);
    if (parsed && parsed.kind === 'invite' && isCompositeInviteTokenFormat(parsed.token)) {
      return {
        valid: true,
        token: parsed.token,
        source: 'url',
      };
    }

    return {
      valid: false,
      error: 'That link does not contain a valid Rota invitation. Copy the full invitation link from your email and try again.',
    };
  }

  if (candidate.length < 6) {
    return {
      valid: false,
      error: 'Invitation token appears incomplete. Paste the full invitation link or token.',
    };
  }

  if (!isCompositeInviteTokenFormat(candidate)) {
    return {
      valid: false,
      error: 'Enter a valid invitation link or token (teamId.secret).',
    };
  }

  return {
    valid: true,
    token: candidate,
    source: 'raw_token',
  };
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
    default: {
      let notFoundContext = 'This Rota link is unrecognized or no longer valid.';
      if (typeof __DEV__ !== 'undefined' && __DEV__) {
        notFoundContext = consumeLastDiagnosticContext() ?? notFoundContext;
      }
      return {
        screen: 'not_found',
        notFoundReason: 'invalid_link',
        notFoundContext,
      };
    }
  }
}
