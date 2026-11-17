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
import { getApiBaseUrl } from './apiConfig';
import { refreshSessionSingleFlight } from './apiClient';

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
    isUnavailable: status >= 500 || status === 503,
    ...(conflictingShiftId ? { conflictingShiftId } : {}),
    ...(details !== undefined ? { details } : {}),
  };
}

/**
 * Normalizes fetch network failures (e.g. DNS, connection refused, port 3000 unreachable).
 */
function formatNetworkError(err: unknown, baseUrl: string): NonNullable<ApiResult<never>['error']> {
  const isNetworkError =
    err instanceof TypeError || (err instanceof Error && err.message.toLowerCase().includes('fetch'));

  return {
    code: 'NETWORK_ERROR',
    message: isNetworkError
      ? `Unable to connect to Rota backend at ${baseUrl}. Ensure server is running on port 3000.`
      : err instanceof Error
        ? err.message
        : 'Network communication failure.',
    isUnavailable: true,
  };
}

/**
 * Executes fetch with Bearer headers and performs one single-flight token refresh retry
 * on 401 TOKEN_EXPIRED when relying on the contextual activeAuthTokenGetter.
 */
async function fetchWithAuthRetry(
  url: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  token?: string | null,
  customHeaders?: Record<string, string>,
  body?: string
): Promise<{ response: Response; errorBody: any }> {
  let response = await fetch(url, {
    method,
    headers: buildHeaders(token, customHeaders),
    ...(body !== undefined ? { body } : {}),
  });

  if (response.ok) {
    return { response, errorBody: null };
  }

  let errorBody = response.status === 204 ? null : await response.json().catch(() => null);
  const parsed = parseApiError(errorBody, response.status);

  if (response.status === 401 && parsed.code === 'TOKEN_EXPIRED' && token === undefined) {
    const refreshed = await refreshSessionSingleFlight();
    if (refreshed.success && refreshed.accessToken) {
      response = await fetch(url, {
        method,
        headers: buildHeaders(refreshed.accessToken, customHeaders),
        ...(body !== undefined ? { body } : {}),
      });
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

  const baseUrl = getApiBaseUrl();
  const queryParams = new URLSearchParams({
    from: fromDate.toISOString(),
    to: toDate.toISOString(),
    ...(assigneeId ? { assigneeId } : {}),
  });

  const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts?${queryParams.toString()}`;

  try {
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
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/me/shifts/upcoming`;

  try {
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

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts/${encodeURIComponent(shiftId)}`;

  try {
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

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts`;

  try {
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

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts/${encodeURIComponent(shiftId)}`;

  try {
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

  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}/v1/teams/${encodeURIComponent(teamId)}/shifts/${encodeURIComponent(shiftId)}`;

  try {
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
