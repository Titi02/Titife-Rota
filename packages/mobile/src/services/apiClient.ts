/**
 * Rota Mobile — Structured API Client & Single-Flight Refresh Mutex
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-008, FR-009, Section 10.1, Section 13.1-13.3
 */

import { ApiConfigurationError, getApiBaseUrl, getSanitizedApiConfigDiagnostic } from './apiConfig';

export const API_REQUEST_TIMEOUT_MS = 15000;
export const API_MUTATION_TIMEOUT_MS = 35000;
export const COLD_START_MAX_GET_RETRIES = 2;
export const COLD_START_RETRY_DELAYS_MS = [1500, 3000] as const;
const COLD_START_RETRY_STATUSES = new Set([502, 503, 504]);
const COLD_START_BANNER_MESSAGE =
  'Waking up server... This can take up to a minute on the first request.';

export interface ServerWakeupState {
  isWaking: boolean;
  message: string | null;
}

type WakeupListener = (state: ServerWakeupState) => void;
const wakeupListeners = new Set<WakeupListener>();
let currentWakeupState: ServerWakeupState = { isWaking: false, message: null };
let inFlightWarmUp: Promise<boolean> | null = null;

export function getServerWakeupState(): ServerWakeupState {
  return currentWakeupState;
}

export function setServerWakeupState(isWaking: boolean, message?: string | null): void {
  const nextMessage = isWaking ? (message ?? COLD_START_BANNER_MESSAGE) : null;
  if (currentWakeupState.isWaking === isWaking && currentWakeupState.message === nextMessage) {
    return;
  }
  currentWakeupState = { isWaking, message: nextMessage };
  for (const listener of wakeupListeners) {
    try {
      listener(currentWakeupState);
    } catch {
      // Never allow UI subscriber failures to disrupt API calls
    }
  }
}

export function subscribeServerWakeupState(listener: WakeupListener): () => void {
  wakeupListeners.add(listener);
  listener(currentWakeupState);
  return () => {
    wakeupListeners.delete(listener);
  };
}

export function isIdempotentRetryableMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD';
}

export function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return err.name === 'AbortError' || msg.includes('timed out') || msg.includes('timeout');
}

export function isColdStartTransientError(err: unknown): boolean {
  if (err instanceof ApiConfigurationError) {
    return false;
  }
  if (isTimeoutError(err)) {
    return true;
  }
  if (err instanceof TypeError) {
    return true;
  }
  if (err instanceof Error && err.message.toLowerCase().includes('network request failed')) {
    return true;
  }
  return false;
}

export function isColdStartRetryableStatus(status: number): boolean {
  return COLD_START_RETRY_STATUSES.has(status);
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = API_REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Best-effort, non-blocking startup warm-up ping (`GET /healthz`) for hosted HTTPS
 * backends (e.g., Render Free 15m idle spin-down). Single-flighted and never throws.
 */
export async function warmUpBackendServer(options?: {
  force?: boolean;
  timeoutMs?: number;
}): Promise<boolean> {
  if (inFlightWarmUp) {
    return inFlightWarmUp;
  }

  let baseUrl: string;
  try {
    baseUrl = getApiBaseUrl();
  } catch {
    return false;
  }

  if (!options?.force && !baseUrl.startsWith('https://')) {
    return false;
  }

  const timeoutMs = options?.timeoutMs ?? 45000;
  inFlightWarmUp = (async () => {
    try {
      const res = await fetchWithTimeout(`${baseUrl}/healthz`, { method: 'GET' }, timeoutMs);
      if (res.ok) {
        setServerWakeupState(false);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      inFlightWarmUp = null;
    }
  })();

  return inFlightWarmUp;
}

export interface StructuredApiError {
  code: string;
  message: string;
  status?: number;
  requestId?: string;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string>;
  details?: unknown;
  isUnavailable: boolean;
  isEndpointUnavailable?: boolean;
}

export interface ApiClientResult<T> {
  success: boolean;
  status?: number;
  data?: T;
  error?: StructuredApiError;
}

/**
 * Server-issued session identity used to fence asynchronous auth work.
 * `generation` must change on every session transition (login, logout, expiry,
 * account switch). INT-2/INT-3 callers should use this interface rather than
 * creating independent session counters.
 */
export interface SessionIdentitySnapshot {
  /** Monotonic session generation. Must advance on login, logout, expiry, or account switch. */
  generation: number;
  /** Stable provider/session pointer when available; token values rotate and are not identity. */
  sessionId?: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  userId?: string | null;
}

export interface SessionRefreshDelegate {
  /** Preferred identity source. Legacy delegates without this hook are not session-fenced. */
  getSessionIdentity?: () => SessionIdentitySnapshot;
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  getDeviceId: () => Promise<string>;
  onTokensRefreshed: (
    tokens: { accessToken: string; refreshToken: string },
    identity?: SessionIdentitySnapshot
  ) => Promise<void> | void;
  onSessionInvalidated: (
    reason: 'REFRESH_REUSED' | 'REFRESH_INVALID' | 'SESSION_EXPIRED',
    identity?: SessionIdentitySnapshot
  ) => Promise<void> | void;
}

interface RefreshResult {
  success: boolean;
  accessToken?: string;
  refreshToken?: string;
  error?: StructuredApiError;
}

let sessionDelegate: SessionRefreshDelegate | null = null;
let inFlightRefresh: { identity: SessionIdentitySnapshot; promise: Promise<RefreshResult> } | null = null;

export function registerSessionRefreshDelegate(delegate: SessionRefreshDelegate | null): void {
  sessionDelegate = delegate;
}

export function resetRefreshMutexForTests(): void {
  inFlightRefresh = null;
  sessionDelegate = null;
}

function captureSessionIdentity(delegate: SessionRefreshDelegate): SessionIdentitySnapshot {
  if (delegate.getSessionIdentity) {
    return delegate.getSessionIdentity();
  }
  // Legacy compatibility: no stable identity is available, so callers keep the
  // previous unfenced behaviour rather than treating token rotation as a switch.
  return {
    generation: 0,
    sessionId: null,
    accessToken: delegate.getAccessToken(),
    refreshToken: delegate.getRefreshToken(),
    userId: null,
  };
}

function isSameSession(a: SessionIdentitySnapshot, b: SessionIdentitySnapshot): boolean {
  return (
    a.generation === b.generation &&
    (a.sessionId ?? null) === (b.sessionId ?? null) &&
    (a.userId ?? null) === (b.userId ?? null)
  );
}

function isCurrentSession(identity: SessionIdentitySnapshot): boolean {
  return !!sessionDelegate && isSameSession(captureSessionIdentity(sessionDelegate), identity);
}

function sessionChangedError(): StructuredApiError {
  return {
    code: 'SESSION_CHANGED',
    message: 'Session changed while the request was in flight.',
    status: 401,
    isUnavailable: false,
  };
}

/**
 * Extracts Retry-After delay in seconds from HTTP headers or error JSON body.
 */
export function parseRetryAfterSeconds(
  headers?: { get(name: string): string | null } | null,
  body?: Record<string, unknown> | null
): number | undefined {
  const rawHeader = headers?.get?.('Retry-After') ?? headers?.get?.('retry-after');
  if (rawHeader) {
    const asNumber = Number(rawHeader.trim());
    if (Number.isFinite(asNumber) && asNumber > 0) {
      return Math.ceil(asNumber);
    }
    const asDate = Date.parse(rawHeader);
    if (!Number.isNaN(asDate)) {
      const diffSec = Math.ceil((asDate - Date.now()) / 1000);
      if (diffSec > 0) return diffSec;
    }
  }

  if (body && typeof body.retryAfter === 'number' && body.retryAfter > 0) {
    return Math.ceil(body.retryAfter);
  }

  return undefined;
}

/**
 * Converts Zod validation issue arrays (`error.details`) into field -> error message maps.
 */
export function extractFieldErrors(details: unknown): Record<string, string> | undefined {
  if (!Array.isArray(details) || details.length === 0) {
    return undefined;
  }

  const mapped: Record<string, string> = {};
  for (const item of details) {
    if (item && typeof item === 'object') {
      const path = (item as { path?: unknown }).path;
      const message = (item as { message?: unknown }).message;
      if (Array.isArray(path) && path.length > 0 && typeof message === 'string') {
        const key = String(path[0]);
        if (!mapped[key]) {
          mapped[key] = message;
        }
      }
    }
  }

  return Object.keys(mapped).length > 0 ? mapped : undefined;
}

/**
 * Normalizes backend error responses:
 * - Express flat format: { error: "CODE", message: "...", details?: [...] }
 * - PRD 13.1 nested format: { error: { code: "CODE", message: "...", requestId, details } }
 * - Unmounted Express route fallback (HTTP 404 HTML / non-JSON Cannot POST|GET)
 */
export function parseStructuredErrorResponse(
  body: unknown,
  status: number,
  options?: {
    headers?: { get(name: string): string | null } | null;
    wasJson?: boolean;
  }
): StructuredApiError {
  const obj = body && typeof body === 'object' ? (body as Record<string, unknown>) : null;
  const nestedError =
    obj && typeof obj.error === 'object' && obj.error !== null
      ? (obj.error as Record<string, unknown>)
      : null;

  const requestId =
    (nestedError && typeof nestedError.requestId === 'string' ? nestedError.requestId : undefined) ??
    options?.headers?.get?.('X-Request-Id') ??
    options?.headers?.get?.('x-request-id') ??
    undefined;

  const retryAfterSeconds = parseRetryAfterSeconds(options?.headers, obj);

  // Express default 404 HTML response indicates route is not mounted yet on backend
  const isUnmountedRoute = status === 404 && !obj && options?.wasJson === false;
  const topLevelStringError =
    obj && typeof obj.error === 'string' && obj.error.trim().length > 0
      ? obj.error.trim()
      : undefined;
  const topLevelErrorIsCode = Boolean(
    topLevelStringError && /^[A-Z][A-Z0-9_]+$/.test(topLevelStringError)
  );

  const rawCode =
    (nestedError && typeof nestedError.code === 'string' ? nestedError.code : undefined) ??
    (topLevelErrorIsCode ? topLevelStringError : undefined) ??
    (obj && typeof obj.code === 'string' ? obj.code : undefined) ??
    (isUnmountedRoute
      ? 'ENDPOINT_UNAVAILABLE'
      : status === 404
        ? 'NOT_FOUND'
        : status === 401
          ? 'UNAUTHORIZED'
          : status === 403
            ? 'FORBIDDEN'
            : status === 402
              ? 'TEAM_RESTRICTED'
              : status === 409
                ? 'CONFLICT'
                : status === 410
                  ? 'INVITE_UNAVAILABLE'
                  : status === 429
                    ? 'RATE_LIMITED'
                    : `HTTP_${status}`);

  const rawMessage =
    (nestedError && typeof nestedError.message === 'string' ? nestedError.message : undefined) ??
    (obj && typeof obj.message === 'string' ? obj.message : undefined) ??
    (topLevelStringError && !topLevelErrorIsCode ? topLevelStringError : undefined) ??
    (isUnmountedRoute
      ? 'This backend endpoint is not mounted or available on the connected server yet.'
      : status === 429
        ? 'Too many requests. Please wait before trying again.'
        : status === 404
          ? 'Requested resource was not found.'
          : `Request failed (HTTP ${status})`);

  const details = nestedError?.details ?? obj?.details;
  const fieldErrors = extractFieldErrors(details);

  return {
    code: rawCode,
    message: rawMessage,
    status,
    ...(requestId ? { requestId } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    ...(fieldErrors ? { fieldErrors } : {}),
    ...(details !== undefined ? { details } : {}),
    isUnavailable: status >= 500 || status === 503 || isUnmountedRoute,
    ...(isUnmountedRoute ? { isEndpointUnavailable: true } : {}),
  };
}

export function normalizeNetworkFailure(err: unknown, baseUrl?: string): StructuredApiError {
  if (err instanceof ApiConfigurationError) {
    const diag = getSanitizedApiConfigDiagnostic();
    console.warn(
      `[API_CONFIG_ERROR] mode=${diag.mode} protocol=${diag.protocol} reason=${err.reason}`
    );
    return {
      code: 'CONFIG_ERROR',
      message:
        'App server connection is misconfigured for this build. Please install an updated build or contact support.',
      isUnavailable: true,
    };
  }

  if (isTimeoutError(err)) {
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    return {
      code: 'NETWORK_ERROR',
      message: `The server is waking up or temporarily slow${detail}. Please try again in a moment.`,
      isUnavailable: true,
    };
  }

  const isNetwork =
    err instanceof TypeError ||
    (err instanceof Error && err.message.toLowerCase().includes('fetch'));

  return {
    code: 'NETWORK_ERROR',
    message: isNetwork
      ? `Unable to connect to Rota backend${baseUrl ? ` at ${baseUrl}` : ''}. Ensure the server is running and try again.`
      : err instanceof Error
        ? err.message
        : 'Network connection error',
    isUnavailable: true,
  };
}

/**
 * Single-flight refresh mutex (PRD FR-009, Section 13.3 Rule 117):
 * Concurrent expired-token callers share one POST /v1/auth/refresh flight
 * to prevent concurrent token rotation from triggering REFRESH_REUSED family revocation.
 */
export async function refreshSessionSingleFlight(
  originOverride?: SessionIdentitySnapshot
): Promise<RefreshResult> {
  const delegate = sessionDelegate;
  if (!delegate) {
    return {
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: 'No active session manager registered',
        status: 401,
        isUnavailable: false,
      },
    };
  }

  const origin = originOverride ?? captureSessionIdentity(delegate);

  // Single-flight is scoped to one session identity. A different session gets
  // its own flight; the older flight remains fenced by origin identity checks.
  if (inFlightRefresh && isSameSession(inFlightRefresh.identity, origin)) {
    return inFlightRefresh.promise;
  }

  const promise = (async (): Promise<RefreshResult> => {
    const currentRefreshToken = origin.refreshToken;
    if (!currentRefreshToken || currentRefreshToken.trim().length === 0) {
      if (isCurrentSession(origin)) {
        await delegate.onSessionInvalidated('REFRESH_INVALID', origin);
      }
      return {
        success: false,
        error: {
          code: 'REFRESH_INVALID',
          message: 'Missing refresh token',
          status: 401,
          isUnavailable: false,
        },
      };
    }

    let baseUrl: string | undefined;
    try {
      baseUrl = getApiBaseUrl();
      const deviceId = await delegate.getDeviceId();

      // The server uses this server-issued access token as same-session proof
      // for the narrowly constrained 10-second refresh retry allowance.
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      };
      if (origin.accessToken && origin.accessToken.trim().length > 0) {
        headers['Authorization'] = `Bearer ${origin.accessToken.trim()}`;
      }

      const response = await fetchWithTimeout(`${baseUrl}/v1/auth/refresh`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          refreshToken: currentRefreshToken,
          deviceId,
        }),
      });

      let body: unknown = null;
      let wasJson = false;
      try {
        body = await response.json();
        wasJson = true;
      } catch {
        body = null;
      }

      // No state mutation is allowed once a newer session has taken over.
      if (!isCurrentSession(origin)) {
        return { success: false, error: sessionChangedError() };
      }

      if (!response.ok) {
        const parsedError = parseStructuredErrorResponse(body, response.status, {
          headers: response.headers,
          wasJson,
        });

        if (
          parsedError.code === 'REFRESH_REUSED' ||
          parsedError.code === 'REFRESH_INVALID' ||
          response.status === 401
        ) {
          await delegate.onSessionInvalidated(
            parsedError.code === 'REFRESH_REUSED' ? 'REFRESH_REUSED' : 'REFRESH_INVALID',
            origin
          );
        }

        return {
          success: false,
          error: parsedError,
        };
      }

      const payload = body as { accessToken?: string; refreshToken?: string };
      if (!payload?.accessToken || !payload?.refreshToken) {
        await delegate.onSessionInvalidated('REFRESH_INVALID', origin);
        return {
          success: false,
          error: {
            code: 'REFRESH_INVALID',
            message: 'Malformed refresh response from server',
            status: 500,
            isUnavailable: true,
          },
        };
      }

      await delegate.onTokensRefreshed(
        { accessToken: payload.accessToken, refreshToken: payload.refreshToken },
        origin
      );

      return {
        success: true,
        accessToken: payload.accessToken,
        refreshToken: payload.refreshToken,
      };
    } catch (err) {
      return {
        success: false,
        error: normalizeNetworkFailure(err, baseUrl),
      };
    }
  })();

  inFlightRefresh = { identity: origin, promise };
  try {
    return await promise;
  } finally {
    if (inFlightRefresh?.promise === promise) {
      inFlightRefresh = null;
    }
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  auth?: boolean;
  explicitToken?: string | null;
  timeoutMs?: number;
  /** Disables bounded cold-start retries even for GET requests. */
  disableColdStartRetry?: boolean;
  /** Override retry delays (primarily for deterministic fast unit tests). */
  retryDelaysMs?: readonly number[];
}

/**
 * Executes an HTTP request against the Rota API with structured error parsing,
 * automatic Bearer injection, single-flight refresh on 401 TOKEN_EXPIRED,
 * clean single auth retry, and bounded cold-start retries strictly for idempotent GETs.
 * Non-idempotent operations (POST, PATCH, PUT, DELETE) are NEVER automatically retried.
 */
export async function apiRequest<T = unknown>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<ApiClientResult<T>> {
  const {
    method = 'GET',
    body,
    headers: extraHeaders,
    auth = true,
    explicitToken,
    timeoutMs,
    disableColdStartRetry = false,
    retryDelaysMs = COLD_START_RETRY_DELAYS_MS,
  } = options;

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const requestIdentity = sessionDelegate ? captureSessionIdentity(sessionDelegate) : null;
  const canRetryColdStart = !disableColdStartRetry && isIdempotentRetryableMethod(method);
  const maxColdStartRetries = canRetryColdStart
    ? Math.min(COLD_START_MAX_GET_RETRIES, retryDelaysMs.length)
    : 0;
  const effectiveTimeoutMs =
    timeoutMs ?? (isIdempotentRetryableMethod(method) ? API_REQUEST_TIMEOUT_MS : API_MUTATION_TIMEOUT_MS);

  let baseUrl: string | undefined;
  let showedWakeupBanner = false;

  try {
    baseUrl = getApiBaseUrl();
    const url = `${baseUrl}${normalizedPath}`;

    const executeOnce = async (tokenOverride?: string | null): Promise<Response> => {
      const reqHeaders: Record<string, string> = {
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...extraHeaders,
      };

      if (auth) {
        const token =
          tokenOverride !== undefined
            ? tokenOverride
            : explicitToken !== undefined
              ? explicitToken
              : sessionDelegate?.getAccessToken() ?? null;
        if (token && token.trim().length > 0) {
          reqHeaders['Authorization'] = `Bearer ${token.trim()}`;
        }
      }

      return fetchWithTimeout(
        url,
        {
          method,
          headers: reqHeaders,
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        },
        effectiveTimeoutMs
      );
    };

    const execute = async (tokenOverride?: string | null): Promise<Response> => {
      let attempt = 0;
      while (true) {
        try {
          const res = await executeOnce(tokenOverride);
          if (
            attempt < maxColdStartRetries &&
            isColdStartRetryableStatus(res.status) &&
            (!requestIdentity || isCurrentSession(requestIdentity))
          ) {
            showedWakeupBanner = true;
            setServerWakeupState(true);
            await sleep(retryDelaysMs[attempt] ?? 1500);
            attempt += 1;
            continue;
          }
          return res;
        } catch (err) {
          if (
            attempt < maxColdStartRetries &&
            isColdStartTransientError(err) &&
            (!requestIdentity || isCurrentSession(requestIdentity))
          ) {
            showedWakeupBanner = true;
            setServerWakeupState(true);
            await sleep(retryDelaysMs[attempt] ?? 1500);
            attempt += 1;
            continue;
          }
          throw err;
        }
      }
    };

    let response = await execute();
    if (showedWakeupBanner || response.ok) {
      setServerWakeupState(false);
    }

    let parsedBody: unknown = null;
    let wasJson = false;
    if (response.status !== 204) {
      try {
        parsedBody = await response.json();
        wasJson = true;
      } catch {
        parsedBody = null;
      }
    }

    // A delayed response from a session that has since been replaced must not
    // drive refresh, invalidation, or cache-mutating success handling.
    if (requestIdentity && !isCurrentSession(requestIdentity)) {
      return { success: false, status: response.status, error: sessionChangedError() };
    }

    if (!response.ok) {
      let structuredError = parseStructuredErrorResponse(parsedBody, response.status, {
        headers: response.headers,
        wasJson,
      });

      // Single-flight refresh + single retry on 401 TOKEN_EXPIRED or TOKEN_INVALID (PRD Rule 117)
      if (
        auth &&
        response.status === 401 &&
        (structuredError.code === 'TOKEN_EXPIRED' || structuredError.code === 'TOKEN_INVALID') &&
        sessionDelegate &&
        !explicitToken
      ) {
        const refreshResult = await refreshSessionSingleFlight(requestIdentity ?? undefined);
        if (refreshResult.success && refreshResult.accessToken) {
          if (requestIdentity && !isCurrentSession(requestIdentity)) {
            return { success: false, status: response.status, error: sessionChangedError() };
          }

          response = await execute(refreshResult.accessToken);
          parsedBody = null;
          wasJson = false;
          if (response.status !== 204) {
            try {
              parsedBody = await response.json();
              wasJson = true;
            } catch {
              parsedBody = null;
            }
          }

          if (requestIdentity && !isCurrentSession(requestIdentity)) {
            return { success: false, status: response.status, error: sessionChangedError() };
          }

          if (response.ok) {
            return {
              success: true,
              status: response.status,
              data: parsedBody as T,
            };
          }

          structuredError = parseStructuredErrorResponse(parsedBody, response.status, {
            headers: response.headers,
            wasJson,
          });
          if (response.status === 401) {
            await sessionDelegate.onSessionInvalidated('SESSION_EXPIRED', requestIdentity ?? undefined);
          }
        } else if (refreshResult.error) {
          return {
            success: false,
            status: response.status,
            error: refreshResult.error,
          };
        }
      }

      return {
        success: false,
        status: response.status,
        error: structuredError,
      };
    }

    return {
      success: true,
      status: response.status,
      data: parsedBody as T,
    };
  } catch (err) {
    if (showedWakeupBanner) {
      setServerWakeupState(false);
    }
    return {
      success: false,
      error: normalizeNetworkFailure(err, baseUrl),
    };
  }
}

