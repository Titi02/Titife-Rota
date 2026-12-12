/**
 * Rota Mobile — Authentication API Client
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8, Section 10.4, Section 12 & Section 13
 *
 * Real network calls against backend authentication endpoints.
 * Reconciles client payloads cleanly with packages/server/src/modules/auth/auth.schemas.ts.
 * Never fakes success when backend requests fail or endpoints are unmounted.
 */

import { getApiBaseUrl } from './apiConfig';
import {
  API_MUTATION_TIMEOUT_MS,
  apiRequest,
  parseStructuredErrorResponse,
  normalizeNetworkFailure,
} from './apiClient';
import {
  StoredTeamSummary,
  StoredUserProfile,
} from './sessionStorage';
import {
  normalizeRole,
  normalizeTeamAccessState,
  accessStateToBannerStatus,
} from '../utils/roles';

export interface AuthApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  message?: string;
  error?: string;
  code?: string;
  status?: number;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string>;
  requestId?: string;
  isUnavailable?: boolean;
  isEndpointUnavailable?: boolean;
}

export interface AuthSessionPayload {
  user: StoredUserProfile;
  accessToken: string;
  refreshToken: string;
  teams: StoredTeamSummary[];
}

export function normalizeServerTeams(rawTeams: unknown): StoredTeamSummary[] {
  if (!Array.isArray(rawTeams)) return [];

  const normalized: StoredTeamSummary[] = [];
  for (const raw of rawTeams) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const teamId =
      typeof item.teamId === 'string'
        ? item.teamId
        : typeof item.id === 'string'
          ? item.id
          : '';
    const teamName =
      typeof item.teamName === 'string'
        ? item.teamName
        : typeof item.name === 'string'
          ? item.name
          : 'Workspace';
    const rawRole = item.role ?? item.myRole;
    if (!teamId || typeof rawRole !== 'string') continue;

    const role = normalizeRole(rawRole);
    const accessState = normalizeTeamAccessState(item.accessState, item.status);
    normalized.push({
      teamId,
      teamName,
      role,
      accessState,
      status: accessStateToBannerStatus(accessState),
    });
  }

  return normalized;
}

async function authenticateSessionEndpoint(
  endpoint: string,
  body: Record<string, unknown>,
  fallbackError: string,
  options?: { timeoutMs?: number }
): Promise<AuthApiResponse<AuthSessionPayload>> {
  const result = await apiRequest<{
    user: StoredUserProfile;
    accessToken: string;
    refreshToken: string;
    teams?: unknown[];
  }>(endpoint, {
    method: 'POST',
    auth: false,
    body,
    ...(options?.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
  });

  if (!result.success || !result.data) {
    return {
      success: false,
      error: result.error?.message || fallbackError,
      code: result.error?.code,
      status: result.error?.status,
      retryAfterSeconds: result.error?.retryAfterSeconds,
      fieldErrors: result.error?.fieldErrors,
      requestId: result.error?.requestId,
      isUnavailable: result.error?.isUnavailable,
      isEndpointUnavailable: result.error?.isEndpointUnavailable,
    };
  }

  try {
    const teams = normalizeServerTeams(result.data.teams ?? []);
    return {
      success: true,
      data: {
        user: {
          id: result.data.user.id,
          email: result.data.user.email,
          displayName: result.data.user.displayName,
          emailVerified: Boolean(result.data.user.emailVerified),
          profileComplete: Boolean(result.data.user.profileComplete),
        },
        accessToken: result.data.accessToken,
        refreshToken: result.data.refreshToken,
        teams,
      },
    };
  } catch (err) {
    return {
      success: false,
      code: 'INVALID_ROLE',
      error:
        err instanceof Error
          ? err.message
          : 'Received unrecognized team role from authentication server.',
    };
  }
}

/**
 * Login with email, password, and persistent deviceId UUID (`POST /v1/auth/login`).
 */
export async function loginWithPassword(input: {
  email: string;
  password: string;
  deviceId: string;
}): Promise<AuthApiResponse<AuthSessionPayload>> {
  return authenticateSessionEndpoint(
    '/v1/auth/login',
    {
      email: input.email.trim().toLowerCase(),
      password: input.password,
      deviceId: input.deviceId,
    },
    'Login failed'
  );
}

/**
 * Login or register via verified Google OIDC ID token (`POST /v1/auth/google`).
 */
export async function loginWithGoogleToken(input: {
  idToken: string;
  deviceId: string;
}): Promise<AuthApiResponse<AuthSessionPayload>> {
  return authenticateSessionEndpoint(
    '/v1/auth/google',
    {
      idToken: input.idToken,
      deviceId: input.deviceId,
    },
    'Google sign-in failed',
    { timeoutMs: 35000 }
  );
}

/**
 * Register a new account (`POST /v1/auth/register`).
 * Payload strictly mirrors server Zod registerSchema:
 * { displayName, email, password, confirmPassword }.
 */
export async function registerWithPassword(input: {
  displayName: string;
  email: string;
  password: string;
  confirmPassword: string;
}): Promise<AuthApiResponse<AuthSessionPayload>> {
  return authenticateSessionEndpoint(
    '/v1/auth/register',
    {
      displayName: input.displayName.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password,
      confirmPassword: input.confirmPassword,
    },
    'Registration failed'
  );
}

/**
 * Revoke current device refresh token family (`POST /v1/auth/logout`).
 */
export async function logoutSession(
  accessToken: string,
  refreshToken?: string | null
): Promise<AuthApiResponse<void>> {
  const result = await apiRequest<void>('/v1/auth/logout', {
    method: 'POST',
    explicitToken: accessToken,
    body: refreshToken ? { refreshToken } : {},
  });

  if (!result.success) {
    return {
      success: false,
      error: result.error?.message || 'Logout failed',
      code: result.error?.code,
      status: result.error?.status,
      isUnavailable: result.error?.isUnavailable,
    };
  }

  return { success: true };
}

/**
 * Revoke all refresh token families and bump authEpoch across all devices (`POST /v1/auth/logout-all`).
 */
export async function logoutAllSessions(accessToken: string): Promise<AuthApiResponse<void>> {
  const result = await apiRequest<void>('/v1/auth/logout-all', {
    method: 'POST',
    explicitToken: accessToken,
    body: {},
  });

  if (!result.success) {
    return {
      success: false,
      error: result.error?.message || 'Logout all devices failed',
      code: result.error?.code,
      status: result.error?.status,
      isUnavailable: result.error?.isUnavailable,
    };
  }

  return { success: true };
}

/**
 * Fetches current user profile and teams (`GET /v1/me`) when mounted on backend.
 * Honestly reports ENDPOINT_UNAVAILABLE when the route is not yet mounted.
 */
export async function fetchCurrentUserMe(): Promise<
  AuthApiResponse<{ user: StoredUserProfile; teams: StoredTeamSummary[]; timeZone: string }>
> {
  const result = await apiRequest<{
    user: StoredUserProfile;
    settings?: { timeZone?: string };
    teams?: unknown[];
  }>('/v1/me', {
    method: 'GET',
    auth: true,
  });

  if (!result.success || !result.data) {
    return {
      success: false,
      error: result.error?.message || 'Unable to load current user profile',
      code: result.error?.code,
      status: result.error?.status,
      requestId: result.error?.requestId,
      isUnavailable: result.error?.isUnavailable,
      isEndpointUnavailable: result.error?.isEndpointUnavailable,
    };
  }

  try {
    const rawTz = result.data.settings?.timeZone;
    const timeZone =
      typeof rawTz === 'string' && rawTz.trim().length > 0 ? rawTz.trim() : 'UTC';
    return {
      success: true,
      data: {
        user: {
          id: result.data.user.id,
          email: result.data.user.email,
          displayName: result.data.user.displayName,
          emailVerified: Boolean(result.data.user.emailVerified),
          profileComplete: Boolean(result.data.user.profileComplete),
        },
        teams: normalizeServerTeams(result.data.teams ?? []),
        timeZone,
      },
    };
  } catch (err) {
    return {
      success: false,
      code: 'INVALID_ROLE',
      error:
        err instanceof Error
          ? err.message
          : 'Unrecognized role returned in /v1/me response.',
    };
  }
}

/**
 * Completes a Google-authenticated user's profile (`PATCH /v1/me/profile`).
 * Idempotent on the server: repeat submissions return the confirmed name unchanged.
 */
export async function completeProfile(input: {
  firstName: string;
  lastName: string;
}): Promise<AuthApiResponse<{ user: StoredUserProfile }>> {
  const result = await apiRequest<{
    user: StoredUserProfile;
  }>('/v1/me/profile', {
    method: 'PATCH',
    auth: true,
    body: {
      firstName: input.firstName.trim(),
      lastName: input.lastName.trim(),
    },
  });

  if (!result.success || !result.data) {
    return {
      success: false,
      error: result.error?.message || 'Unable to save your profile',
      code: result.error?.code,
      status: result.error?.status,
      fieldErrors: result.error?.fieldErrors,
      requestId: result.error?.requestId,
      isUnavailable: result.error?.isUnavailable,
      isEndpointUnavailable: result.error?.isEndpointUnavailable,
    };
  }

  return {
    success: true,
    data: {
      user: {
        id: result.data.user.id,
        email: result.data.user.email,
        displayName: result.data.user.displayName,
        emailVerified: Boolean(result.data.user.emailVerified),
        profileComplete: Boolean(result.data.user.profileComplete),
      },
    },
  };
}

/**
 * Request password reset instructions (FR-012, FR-013).
 * Always returns 202 anti-enumeration response from backend.
 */
export async function requestPasswordReset(email: string): Promise<AuthApiResponse> {
  let baseUrl: string | undefined;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), API_MUTATION_TIMEOUT_MS);
  try {
    baseUrl = getApiBaseUrl();
    const response = await fetch(`${baseUrl}/v1/auth/password-reset/request`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
      }),
      signal: controller.signal,
    });

    let data: Record<string, unknown> | null = null;
    let wasJson = false;
    try {
      data = await response.json();
      wasJson = true;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const parsed = parseStructuredErrorResponse(data, response.status, {
        headers: response.headers,
        wasJson,
      });
      return {
        success: false,
        error: parsed.message,
        code: parsed.code,
        status: parsed.status,
        retryAfterSeconds: parsed.retryAfterSeconds,
        fieldErrors: parsed.fieldErrors,
        isUnavailable: parsed.isUnavailable,
      };
    }

    return {
      success: true,
      message:
        (typeof data?.message === 'string' && data.message) ||
        'If that email is registered, password reset instructions have been sent.',
    };
  } catch (err) {
    const normalizedErr = controller.signal.aborted
      ? new Error(`Request timed out after ${API_MUTATION_TIMEOUT_MS}ms`)
      : err;
    const netErr = normalizeNetworkFailure(normalizedErr, baseUrl);
    return {
      success: false,
      error: netErr.message,
      code: netErr.code,
      isUnavailable: true,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Verify 6-digit password reset OTP and obtain single-use reset grant (FR-012, FR-013).
 */
export async function verifyPasswordResetOtp(
  email: string,
  otp: string
): Promise<AuthApiResponse<{ resetAuthToken: string; expiresAt?: string }>> {
  const result = await apiRequest<{ resetAuthToken: string; expiresAt?: string }>(
    '/v1/auth/password-reset/verify-otp',
    {
      method: 'POST',
      auth: false,
      body: {
        email: email.trim().toLowerCase(),
        otp: otp.trim(),
      },
    }
  );

  if (!result.success || !result.data) {
    return {
      success: false,
      error: result.error?.message || 'Invalid or expired reset code.',
      code: result.error?.code,
      status: result.error?.status,
      retryAfterSeconds: result.error?.retryAfterSeconds,
      fieldErrors: result.error?.fieldErrors,
      isUnavailable: result.error?.isUnavailable,
    };
  }

  return {
    success: true,
    data: result.data,
  };
}

/**
 * Redeem password reset grant token with new password (FR-014).
 */
export async function confirmPasswordReset(input: {
  token?: string;
  resetAuthToken?: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<AuthApiResponse> {
  const grantToken = (input.resetAuthToken || input.token || '').trim();
  const result = await apiRequest<void>('/v1/auth/password-reset/confirm', {
    method: 'POST',
    auth: false,
    body: {
      resetAuthToken: grantToken,
      token: grantToken,
      newPassword: input.newPassword,
      confirmPassword: input.confirmPassword,
    },
  });

  if (!result.success) {
    return {
      success: false,
      error: result.error?.message || 'Password update failed',
      code: result.error?.code,
      status: result.error?.status,
      retryAfterSeconds: result.error?.retryAfterSeconds,
      fieldErrors: result.error?.fieldErrors,
      isUnavailable: result.error?.isUnavailable,
    };
  }

  return {
    success: true,
    message: 'Password has been successfully updated.',
  };
}

/**
 * Request email verification OTP resend (FR-005a).
 * Authenticated endpoint bound to active session.
 */
export async function requestEmailVerification(email?: string): Promise<AuthApiResponse> {
  const result = await apiRequest<{ message?: string; verified?: boolean }>(
    '/v1/auth/verify-email/request',
    {
      method: 'POST',
      auth: true,
      body: email ? { email: email.trim().toLowerCase() } : {},
    }
  );

  if (!result.success) {
    return {
      success: false,
      error: result.error?.message || 'Unable to send verification code',
      code: result.error?.code,
      status: result.error?.status,
      retryAfterSeconds: result.error?.retryAfterSeconds,
      fieldErrors: result.error?.fieldErrors,
      isUnavailable: result.error?.isUnavailable,
    };
  }

  return {
    success: true,
    message:
      result.data?.message ||
      'A new 6-digit verification code has been sent to your email address.',
  };
}

/**
 * Confirm email address using 6-digit numeric OTP (FR-005a).
 * Authenticated endpoint bound to active session.
 */
export async function confirmEmailVerification(
  otpOrToken: string
): Promise<AuthApiResponse<{ verified: boolean }>> {
  const result = await apiRequest<{ verified: boolean }>(
    '/v1/auth/verify-email/confirm',
    {
      method: 'POST',
      auth: true,
      body: {
        otp: otpOrToken.trim(),
      },
    }
  );

  if (!result.success) {
    return {
      success: false,
      error: result.error?.message || 'Email verification failed',
      code: result.error?.code,
      status: result.error?.status,
      retryAfterSeconds: result.error?.retryAfterSeconds,
      fieldErrors: result.error?.fieldErrors,
      isUnavailable: result.error?.isUnavailable,
    };
  }

  return {
    success: true,
    data: { verified: Boolean(result.data?.verified) },
    message: 'Email address successfully verified.',
  };
}
