/**
 * Rota Mobile — Structured API Client & Single-Flight Refresh Mutex
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-008, FR-009, Section 10.1, Section 13.1-13.3
 */

import { getApiBaseUrl } from './apiConfig';

export const API_REQUEST_TIMEOUT_MS = 8000;

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), API_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new Error(`Request timed out after ${API_REQUEST_TIMEOUT_MS}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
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

export interface SessionRefreshDelegate {
  getAccessToken: () => string | null;
  getRefreshToken: () => string | null;
  getDeviceId: () => Promise<string>;
  onTokensRefreshed: (tokens: { accessToken: string; refreshToken: string }) => Promise<void> | void;
  onSessionInvalidated: (reason: 'REFRESH_REUSED' | 'REFRESH_INVALID' | 'SESSION_EXPIRED') => Promise<void> | void;
}

let sessionDelegate: SessionRefreshDelegate | null = null;
let inFlightRefreshPromise: Promise<{
  success: boolean;
  accessToken?: string;
  refreshToken?: string;
  error?: StructuredApiError;
}> | null = null;

export function registerSessionRefreshDelegate(delegate: SessionRefreshDelegate | null): void {
  sessionDelegate = delegate;
}

export function resetRefreshMutexForTests(): void {
  inFlightRefreshPromise = null;
  sessionDelegate = null;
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

export function normalizeNetworkFailure(err: unknown, baseUrl: string): StructuredApiError {
  const isNetwork =
    err instanceof TypeError ||
    (err instanceof Error && err.message.toLowerCase().includes('fetch'));

  return {
    code: 'NETWORK_ERROR',
    message: isNetwork
      ? `Unable to connect to Rota backend at ${baseUrl}. Ensure the server is running.`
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
export async function refreshSessionSingleFlight(): Promise<{
  success: boolean;
  accessToken?: string;
  refreshToken?: string;
  error?: StructuredApiError;
}> {
  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  inFlightRefreshPromise = (async () => {
    if (!sessionDelegate) {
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

    const currentRefreshToken = sessionDelegate.getRefreshToken();
    if (!currentRefreshToken || currentRefreshToken.trim().length === 0) {
      await sessionDelegate.onSessionInvalidated('REFRESH_INVALID');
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

    const baseUrl = getApiBaseUrl();
    try {
      const deviceId = await sessionDelegate.getDeviceId();
      const response = await fetchWithTimeout(`${baseUrl}/v1/auth/refresh`, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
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
          await sessionDelegate.onSessionInvalidated(
            parsedError.code === 'REFRESH_REUSED' ? 'REFRESH_REUSED' : 'REFRESH_INVALID'
          );
        }

        return {
          success: false,
          error: parsedError,
        };
      }

      const payload = body as { accessToken?: string; refreshToken?: string };
      if (!payload?.accessToken || !payload?.refreshToken) {
        await sessionDelegate.onSessionInvalidated('REFRESH_INVALID');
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

      await sessionDelegate.onTokensRefreshed({
        accessToken: payload.accessToken,
        refreshToken: payload.refreshToken,
      });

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

  try {
    return await inFlightRefreshPromise;
  } finally {
    inFlightRefreshPromise = null;
  }
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
  auth?: boolean;
  explicitToken?: string | null;
}

/**
 * Executes an HTTP request against the Rota API with structured error parsing,
 * automatic Bearer injection, single-flight refresh on 401 TOKEN_EXPIRED, and
 * clean single retry.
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
  } = options;

  const baseUrl = getApiBaseUrl();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;

  const execute = async (tokenOverride?: string | null): Promise<Response> => {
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

    return fetchWithTimeout(url, {
      method,
      headers: reqHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  };

  try {
    let response = await execute();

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

    if (!response.ok) {
      let structuredError = parseStructuredErrorResponse(parsedBody, response.status, {
        headers: response.headers,
        wasJson,
      });

      // Single-flight refresh + single retry on 401 TOKEN_EXPIRED (PRD Rule 117)
      if (
        auth &&
        response.status === 401 &&
        structuredError.code === 'TOKEN_EXPIRED' &&
        sessionDelegate &&
        !explicitToken
      ) {
        const refreshResult = await refreshSessionSingleFlight();
        if (refreshResult.success && refreshResult.accessToken) {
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
            await sessionDelegate.onSessionInvalidated('SESSION_EXPIRED');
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
    return {
      success: false,
      error: normalizeNetworkFailure(err, baseUrl),
    };
  }
}

