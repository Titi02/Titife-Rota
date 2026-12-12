/**
 * Rota Mobile — Shift & Schedule API Client
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4, Section 10.1 & Section 12
 * Architecture: Mobile service layer; uses existing token mechanism; strictly mirrors PRD contracts.
 * Rule: Honestly reports backend responses and failures; never simulates false success.
 */

import {
  Shift,
  Role,
  CreateShiftInput,
  UpdateShiftInput,
  ApiResult,
  ScheduleApiResponse,
} from '../types/schedule';
import { validateCalendarWindow } from '../utils/dateUtils';
import { tryNormalizeRole } from '../utils/roles';
import {
  validateCreateShiftInput,
  validateUpdateShiftInput,
} from '../utils/validation';
import { ApiConfigurationError, getApiBaseUrl, getSanitizedApiConfigDiagnostic } from './apiConfig';
import {
  API_REQUEST_TIMEOUT_MS,
  API_MUTATION_TIMEOUT_MS,
  COLD_START_MAX_GET_RETRIES,
  COLD_START_RETRY_DELAYS_MS,
  isColdStartRetryableStatus,
  isColdStartTransientError,
  isIdempotentRetryableMethod,
  isTimeoutError,
  refreshSessionSingleFlight,
  setServerWakeupState,
} from './apiClient';

export { getApiBaseUrl };

/**
 * Global token getter hook for contextual token resolution.
 * Allows AuthContext to register its active session token getter without modifying storage.
 */
let activeAuthTokenGetter: (() => string | null) | null = null;

export function setAuthTokenGetter(getter: (() => string | null) | null): void {
  activeAuthTokenGetter = getter;
}

export function getAuthTokenGetter(): (() => string | null) | null {
  return activeAuthTokenGetter;
}

/**
 * Constructs request headers including Content-Type and Bearer authorization.
 * Priority: explicit `token` argument > `activeAuthTokenGetter()` > none.
 */
export function buildHeaders(
  token?: string | null,
  customHeaders?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...customHeaders,
  };

  const effectiveToken = token !== undefined ? token : activeAuthTokenGetter?.();
  if (effectiveToken && effectiveToken.trim().length > 0) {
    headers['Authorization'] = `Bearer ${effectiveToken.trim()}`;
  }

  return headers;
}

/**
 * Normalizes HTTP error responses from the backend into a strongly typed ApiResult error.
 * Handles both { error: "CODE", message: "..." } and { error: { code: "...", message: "..." } }.
 */
export function parseApiError(errorBody: any, status: number): NonNullable<ApiResult<never>['error']> {
  const code =
    (typeof errorBody?.error === 'string' ? errorBody.error : errorBody?.error?.code) ||
    errorBody?.code ||
    (status === 404
      ? 'NOT_FOUND'
      : status === 401
        ? 'UNAUTHORIZED'
        : status === 403
          ? 'FORBIDDEN'
          : status === 402
            ? 'TEAM_RESTRICTED'
            : status === 409
              ? 'CONFLICT'
              : `HTTP_${status}`);

  const message =
    errorBody?.message ||
    (typeof errorBody?.error === 'string' ? undefined : errorBody?.error?.message) ||
    (status === 404
      ? 'Resource not found'
      : status === 402
        ? 'Team write access is restricted due to past-due subscription'
        : `Request failed with status ${status}`);

  const conflictingShiftId = errorBody?.conflictingShiftId;
  const details = errorBody?.details;

  return {
    code,
    message,
    status,
    isUnavailable: status >= 500 || status === 503,
    ...(conflictingShiftId ? { conflictingShiftId } : {}),
    ...(details !== undefined ? { details } : {}),
  };
}

/**
 * Normalizes fetch network failures (e.g. DNS, connection refused, port 3000 unreachable).
 */
function formatNetworkError(err: unknown, baseUrl?: string): NonNullable<ApiResult<never>['error']> {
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

  const isNetworkError =
    err instanceof TypeError || (err instanceof Error && err.message.toLowerCase().includes('fetch'));

  return {
    code: 'NETWORK_ERROR',
    message: isNetworkError
      ? `Unable to connect to Rota backend${baseUrl ? ` at ${baseUrl}` : ''}. Please check your connection and try again.`
      : err instanceof Error
        ? err.message
        : 'Network communication failure.',
    isUnavailable: true,
  };
}

async function fetchScheduleWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = API_REQUEST_TIMEOUT_MS
): Promise<Response> {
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
 * Executes fetch with Bearer headers, bounded cold-start retries strictly for idempotent GETs,
 * and one single-flight token refresh retry on 401 TOKEN_EXPIRED.
 * Non-idempotent mutations (POST, PATCH, DELETE) are NEVER automatically retried.
 */
async function fetchWithAuthRetry(
  url: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  token?: string | null,
  customHeaders?: Record<string, string>,
  body?: string
): Promise<{ response: Response; errorBody: any }> {
  const isGet = isIdempotentRetryableMethod(method);
  const timeoutMs = isGet ? API_REQUEST_TIMEOUT_MS : API_MUTATION_TIMEOUT_MS;
  const maxRetries = isGet ? COLD_START_MAX_GET_RETRIES : 0;

  const executeWithColdStartRetry = async (authToken?: string | null): Promise<Response> => {
    let attempt = 0;
    let showedWakeup = false;
    try {
      while (true) {
        try {
          const res = await fetchScheduleWithTimeout(
            url,
            {
              method,
              headers: buildHeaders(authToken, customHeaders),
              ...(body !== undefined ? { body } : {}),
            },
            timeoutMs
          );
          if (attempt < maxRetries && isColdStartRetryableStatus(res.status)) {
            showedWakeup = true;
            setServerWakeupState(true);
            const delayMs = COLD_START_RETRY_DELAYS_MS[attempt] ?? 1500;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            attempt += 1;
            continue;
          }
          if (showedWakeup || res.ok) {
            setServerWakeupState(false);
          }
          return res;
        } catch (err) {
          if (attempt < maxRetries && isColdStartTransientError(err)) {
            showedWakeup = true;
            setServerWakeupState(true);
            const delayMs = COLD_START_RETRY_DELAYS_MS[attempt] ?? 1500;
            await new Promise((resolve) => setTimeout(resolve, delayMs));
            attempt += 1;
            continue;
          }
          throw err;
        }
      }
    } catch (err) {
      if (showedWakeup) {
        setServerWakeupState(false);
      }
      throw err;
    }
  };

  let response = await executeWithColdStartRetry(token);

  if (response.ok) {
    return { response, errorBody: null };
  }

  let errorBody = response.status === 204 ? null : await response.json().catch(() => null);
  const parsed = parseApiError(errorBody, response.status);

  if (response.status === 401 && parsed.code === 'TOKEN_EXPIRED' && token === undefined) {
    const refreshed = await refreshSessionSingleFlight();
    if (refreshed.success && refreshed.accessToken) {
      response = await fetchScheduleWithTimeout(
        url,
        {
          method,
          headers: buildHeaders(refreshed.accessToken, customHeaders),
          ...(body !== undefined ? { body } : {}),
        },
        timeoutMs
      );
      if (response.ok) {
        return { response, errorBody: null };
      }
      errorBody = response.status === 204 ? null : await response.json().catch(() => null);
    }
  }

  return { response, errorBody };
}

/**
 * Normalizes backend shift response objects into the client Shift model.
 * Preserves role defaults while normalizing null title/notes to undefined.
 */
function normalizeShiftRole(rawRole: unknown): Role {
  const normalized = tryNormalizeRole(rawRole);
  if (normalized === 'Owner') return 'OWNER';
  if (normalized === 'Manager') return 'MANAGER';
  return 'STAFF';
}

export function normalizeShift(raw: any): Shift {
  return {
    ...raw,
    role: normalizeShiftRole(raw?.role),
    title: raw.title ?? undefined,
    notes: raw.notes ?? undefined,
  };
}


/**
 * Fetches all shifts for a team within a given date window (PRD FR-049, Section 10.1).
 * Enforces PRD 42-day window constraint locally and authorizes via Bearer token.
 */
export async function fetchTeamShifts(
  teamId: string,
  fromDate: Date,
  toDate: Date,
  assigneeId?: string,
  token?: string | null
): Promise<ApiResult<Shift[]>> {
  // Validate window constraint locally before network dispatch
  const windowCheck = validateCalendarWindow(fromDate, toDate);
  if (!windowCheck.isValid) {
    return {
      success: false,
      error: {
        code: 'WINDOW_TOO_LARGE',
        message: windowCheck.error || 'Requested window exceeds 42 days.',
        isUnavailable: false,
      },
    };
  }

  let baseUrl: string | undefined;
  try {
    baseUrl = getApiBaseUrl();
    const queryParams = new URLSearchParams({
      from: fromDate.toISOString(),
      to: toDate.toISOString(),
      ...(assigneeId ? { assigneeId } : {}),
    });

    const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts?${queryParams.toString()}`;
    const { response, errorBody } = await fetchWithAuthRetry(url, 'GET', token);

    if (!response.ok) {
      return {
        success: false,
        error: parseApiError(errorBody, response.status),
      };
    }

    const payload: ScheduleApiResponse = await response.json();
    return {
      success: true,
      data: (payload.shifts || []).map(normalizeShift),
      serverTime: payload.serverTime,
    };
  } catch (err) {
    return {
      success: false,
      error: formatNetworkError(err, baseUrl),
    };
  }
}

/**
 * Fetches upcoming shifts assigned to the authenticated caller (PRD FR-053, Section 10.1).
 */
export async function fetchUpcomingShifts(
  teamId: string,
  token?: string | null
): Promise<ApiResult<Shift[]>> {
  let baseUrl: string | undefined;
  try {
    baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/me/shifts/upcoming`;
    const { response, errorBody } = await fetchWithAuthRetry(url, 'GET', token);

    if (!response.ok) {
      return {
        success: false,
        error: parseApiError(errorBody, response.status),
      };
    }

    const payload: ScheduleApiResponse = await response.json();
    return {
      success: true,
      data: (payload.shifts || []).map(normalizeShift),
      serverTime: payload.serverTime,
    };
  } catch (err) {
    return {
      success: false,
      error: formatNetworkError(err, baseUrl),
    };
  }
}

/**
 * Fetches single shift details by ID (PRD Section 10.1).
 */
export async function fetchShiftDetail(
  teamId: string,
  shiftId: string,
  token?: string | null
): Promise<ApiResult<Shift>> {
  if (!teamId || teamId.trim().length === 0) {
    return {
      success: false,
      error: { code: 'INVALID_TEAM_ID', message: 'teamId is required', isUnavailable: false },
    };
  }
  if (!shiftId || shiftId.trim().length === 0) {
    return {
      success: false,
      error: { code: 'INVALID_SHIFT_ID', message: 'shiftId is required', isUnavailable: false },
    };
  }

  let baseUrl: string | undefined;
  try {
    baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts/${encodeURIComponent(shiftId)}`;
    const { response, errorBody } = await fetchWithAuthRetry(url, 'GET', token);

    if (!response.ok) {
      return {
        success: false,
        error: parseApiError(errorBody, response.status),
      };
    }

    const rawShift = await response.json();
    return {
      success: true,
      data: normalizeShift(rawShift),
    };
  } catch (err) {
    return {
      success: false,
      error: formatNetworkError(err, baseUrl),
    };
  }
}

/**
 * Creates and publishes a shift (PRD FR-041, FR-042, FR-043, FR-044, Section 10.1).
 * Validates fields client-side before network dispatch. Server validation remains authoritative.
 */
export async function createShift(
  teamId: string,
  input: CreateShiftInput,
  token?: string | null,
  options?: { skipClientValidation?: boolean; checkNotInPast?: boolean }
): Promise<ApiResult<Shift>> {
  if (!teamId || teamId.trim().length === 0) {
    return {
      success: false,
      error: { code: 'INVALID_TEAM_ID', message: 'teamId is required', isUnavailable: false },
    };
  }

  // Client validation
  if (!options?.skipClientValidation) {
    const validation = validateCreateShiftInput(input, {
      checkNotInPast: options?.checkNotInPast,
    });
    if (!validation.valid) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: validation.error || 'Shift validation failed',
          isUnavailable: false,
          details: validation.errors,
        },
      };
    }
  }

  let baseUrl: string | undefined;
  try {
    baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts`;
    const { response, errorBody } = await fetchWithAuthRetry(
      url,
      'POST',
      token,
      { 'Content-Type': 'application/json' },
      JSON.stringify({
        assigneeUserId: input.assigneeUserId,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      })
    );

    if (!response.ok) {
      return {
        success: false,
        error: parseApiError(errorBody, response.status),
      };
    }

    const createdRaw = await response.json();
    return {
      success: true,
      data: normalizeShift(createdRaw),
    };
  } catch (err) {
    return {
      success: false,
      error: formatNetworkError(err, baseUrl),
    };
  }
}

/**
 * Updates an existing shift with optimistic concurrency locking (PRD FR-045, Section 10.1).
 * Requires `version` in input. Server validation remains authoritative.
 */
export async function updateShift(
  teamId: string,
  shiftId: string,
  input: UpdateShiftInput,
  token?: string | null,
  options?: { skipClientValidation?: boolean }
): Promise<ApiResult<Shift>> {
  if (!teamId || teamId.trim().length === 0) {
    return {
      success: false,
      error: { code: 'INVALID_TEAM_ID', message: 'teamId is required', isUnavailable: false },
    };
  }
  if (!shiftId || shiftId.trim().length === 0) {
    return {
      success: false,
      error: { code: 'INVALID_SHIFT_ID', message: 'shiftId is required', isUnavailable: false },
    };
  }

  // Client validation
  if (!options?.skipClientValidation) {
    const validation = validateUpdateShiftInput(input);
    if (!validation.valid) {
      return {
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: validation.error || 'Shift update validation failed',
          isUnavailable: false,
          details: validation.errors,
        },
      };
    }
  }

  let baseUrl: string | undefined;
  try {
    baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts/${encodeURIComponent(shiftId)}`;
    const { response, errorBody } = await fetchWithAuthRetry(
      url,
      'PATCH',
      token,
      { 'Content-Type': 'application/json' },
      JSON.stringify({
        version: input.version,
        ...(input.assigneeUserId !== undefined ? { assigneeUserId: input.assigneeUserId } : {}),
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt } : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
      })
    );

    if (!response.ok) {
      return {
        success: false,
        error: parseApiError(errorBody, response.status),
      };
    }

    const updatedRaw = await response.json();
    return {
      success: true,
      data: normalizeShift(updatedRaw),
    };
  } catch (err) {
    return {
      success: false,
      error: formatNetworkError(err, baseUrl),
    };
  }
}


/**
 * Soft deletes a shift (PRD FR-046, Section 10.1).
 * Server returns HTTP 204 No Content upon successful deletion.
 */
export async function deleteShift(
  teamId: string,
  shiftId: string,
  token?: string | null
): Promise<ApiResult<{ success: boolean }>> {
  if (!teamId || teamId.trim().length === 0) {
    return {
      success: false,
      error: { code: 'INVALID_TEAM_ID', message: 'teamId is required', isUnavailable: false },
    };
  }
  if (!shiftId || shiftId.trim().length === 0) {
    return {
      success: false,
      error: { code: 'INVALID_SHIFT_ID', message: 'shiftId is required', isUnavailable: false },
    };
  }

  let baseUrl: string | undefined;
  try {
    baseUrl = getApiBaseUrl();
    const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts/${encodeURIComponent(shiftId)}`;
    const { response, errorBody } = await fetchWithAuthRetry(url, 'DELETE', token);

    if (!response.ok) {
      return {
        success: false,
        error: parseApiError(errorBody, response.status),
      };
    }

    // 204 No Content indicates success with an empty body
    return {
      success: true,
      data: { success: true },
    };
  } catch (err) {
    return {
      success: false,
      error: formatNetworkError(err, baseUrl),
    };
  }
}
