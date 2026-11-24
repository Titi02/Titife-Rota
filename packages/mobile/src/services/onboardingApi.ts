/**
 * Rota Mobile — Team Onboarding & Invitation API Client
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.2 & Section 10.4
 *
 * Contracts:
 * - GET /v1/invites/:token/preview (public)
 * - POST /v1/invites/accept (authenticated)
 * - POST /v1/teams (authenticated)
 * - GET /v1/teams (authenticated)
 *
 * Honestly surfaces ENDPOINT_UNAVAILABLE when the backend does not mount these routes yet.
 * Never fakes backend success or creates synthetic local teams.
 */

import { apiRequest, ApiClientResult } from './apiClient';
import { StoredTeamSummary } from './sessionStorage';
import {
  UserRole,
  normalizeRole,
  normalizeTeamAccessState,
  accessStateToBannerStatus,
} from '../utils/roles';
import { validateInviteToken, validateTeamCreation } from '../utils/validation';

export interface InvitePreview {
  teamName: string;
  role: UserRole;
  expiresAt: string;
}

export const TERMINAL_INVITE_ERROR_CODES = new Set([
  'INVITE_UNAVAILABLE',
  'INVITE_NOT_FOUND',
  'INVITE_EXPIRED',
  'INVITE_REVOKED',
  'INVITE_NOT_PENDING',
  'INVITE_ALREADY_ACCEPTED',
  'INVITE_ALREADY_USED',
  'VALIDATION_ERROR',
]);

export function isTerminalInviteError(status?: number, code?: string | null): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  if (code && TERMINAL_INVITE_ERROR_CODES.has(code)) {
    return true;
  }
  return false;
}

export interface OnboardingTeamResult {
  team: StoredTeamSummary;
  membership: {
    userId?: string;
    role: UserRole;
    displayName?: string;
  };
}

function normalizeTeamFromResponse(
  rawTeam: unknown,
  fallbackRole?: string
): StoredTeamSummary {
  const obj = (rawTeam && typeof rawTeam === 'object' ? rawTeam : {}) as Record<
    string,
    unknown
  >;
  const teamId =
    typeof obj.teamId === 'string'
      ? obj.teamId
      : typeof obj.id === 'string'
      ? obj.id
      : '';
  const teamName =
    typeof obj.teamName === 'string'
      ? obj.teamName
      : typeof obj.name === 'string'
      ? obj.name
      : '';
  const rawRole = obj.myRole ?? obj.role ?? fallbackRole;

  if (!teamId || !teamName || typeof rawRole !== 'string') {
    throw new Error('Malformed team response returned from server.');
  }

  const role = normalizeRole(rawRole);
  const accessState = normalizeTeamAccessState(obj.accessState, obj.status);

  return {
    teamId,
    teamName,
    role,
    accessState,
    status: accessStateToBannerStatus(accessState),
  };
}

function propagateFailure<T>(
  res: ApiClientResult<unknown>,
  unavailableMessage: string
): ApiClientResult<T> {
  if (res.error?.isEndpointUnavailable) {
    return {
      success: false,
      status: res.status,
      error: {
        ...res.error,
        message: unavailableMessage,
      },
    };
  }
  return {
    success: false,
    status: res.status,
    error: res.error,
  };
}

/**
 * Fetches invitation metadata for public or signed-in landing (`GET /v1/invites/:token/preview`).
 */
export async function previewInvite(
  token: string
): Promise<ApiClientResult<InvitePreview>> {
  const validation = validateInviteToken(token);
  if (!validation.valid) {
    return {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: validation.error || 'Invalid invitation token',
        isUnavailable: false,
      },
    };
  }

  const res = await apiRequest<{
    teamName: string;
    role: string;
    expiresAt: string;
  }>(`/v1/invites/${encodeURIComponent(token.trim())}/preview`, {
    method: 'GET',
    auth: false,
  });

  if (!res.success || !res.data) {
    return propagateFailure<InvitePreview>(
      res,
      'Invitation preview endpoint (GET /v1/invites/:token/preview) is not yet available on the backend.'
    );
  }

  try {
    return {
      success: true,
      status: res.status,
      data: {
        teamName: res.data.teamName,
        role: normalizeRole(res.data.role),
        expiresAt: res.data.expiresAt,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: {
        code: 'INVALID_ROLE',
        message:
          err instanceof Error ? err.message : 'Unrecognized role in invitation preview',
        isUnavailable: false,
      },
    };
  }
}

/**
 * Accepts an invitation on behalf of the currently authenticated user (`POST /v1/invites/accept`).
 */
export async function acceptInvite(
  token: string
): Promise<ApiClientResult<OnboardingTeamResult>> {
  const validation = validateInviteToken(token);
  if (!validation.valid) {
    return {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: validation.error || 'Invalid invitation token',
        isUnavailable: false,
      },
    };
  }

  const res = await apiRequest<{
    team: Record<string, unknown>;
    membership?: { userId?: string; role?: string; displayName?: string };
  }>('/v1/invites/accept', {
    method: 'POST',
    auth: true,
    body: { token: token.trim() },
  });

  if (!res.success || !res.data) {
    return propagateFailure<OnboardingTeamResult>(
      res,
      'Invitation acceptance endpoint (POST /v1/invites/accept) is not yet available on the backend.'
    );
  }

  try {
    const team = normalizeTeamFromResponse(
      res.data.team,
      res.data.membership?.role
    );
    const membershipRole = res.data.membership?.role
      ? normalizeRole(res.data.membership.role)
      : team.role;

    return {
      success: true,
      status: res.status,
      data: {
        team,
        membership: {
          userId: res.data.membership?.userId,
          role: membershipRole,
          displayName: res.data.membership?.displayName,
        },
      },
    };
  } catch (err) {
    return {
      success: false,
      error: {
        code: 'INVALID_RESPONSE',
        message:
          err instanceof Error ? err.message : 'Invalid team response from server',
        isUnavailable: false,
      },
    };
  }
}

/**
 * Creates a new team workspace (`POST /v1/teams`, PRD FR-018: { name } 2..60 chars).
 */
export async function createTeam(
  name: string
): Promise<ApiClientResult<OnboardingTeamResult>> {
  const validation = validateTeamCreation(name);
  if (!validation.valid) {
    return {
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: validation.error || 'Invalid team name',
        fieldErrors: { name: validation.error || 'Invalid team name' },
        isUnavailable: false,
      },
    };
  }

  const res = await apiRequest<{
    team: Record<string, unknown>;
    membership?: { userId?: string; role?: string; displayName?: string };
  }>('/v1/teams', {
    method: 'POST',
    auth: true,
    body: { name: name.trim() },
  });

  if (!res.success || !res.data) {
    return propagateFailure<OnboardingTeamResult>(
      res,
      'Team creation endpoint (POST /v1/teams) is not yet available on the backend.'
    );
  }

  try {
    const team = normalizeTeamFromResponse(
      res.data.team,
      res.data.membership?.role ?? 'Owner'
    );
    const membershipRole = res.data.membership?.role
      ? normalizeRole(res.data.membership.role)
      : team.role;

    return {
      success: true,
      status: res.status,
      data: {
        team,
        membership: {
          userId: res.data.membership?.userId,
          role: membershipRole,
          displayName: res.data.membership?.displayName,
        },
      },
    };
  } catch (err) {
    return {
      success: false,
      error: {
        code: 'INVALID_RESPONSE',
        message:
          err instanceof Error ? err.message : 'Invalid team creation response from server',
        isUnavailable: false,
      },
    };
  }
}

/**
 * Fetches authenticated user's team list (`GET /v1/teams`).
 */
export async function fetchUserTeams(): Promise<ApiClientResult<StoredTeamSummary[]>> {
  const res = await apiRequest<{ teams: unknown[] }>('/v1/teams', {
    method: 'GET',
    auth: true,
  });

  if (!res.success || !res.data) {
    return propagateFailure<StoredTeamSummary[]>(
      res,
      'Teams listing endpoint (GET /v1/teams) is not yet available on the backend.'
    );
  }

  try {
    const rawList = Array.isArray(res.data.teams) ? res.data.teams : [];
    const teams = rawList.map((entry) => normalizeTeamFromResponse(entry));
    return {
      success: true,
      status: res.status,
      data: teams,
    };
  } catch (err) {
    return {
      success: false,
      error: {
        code: 'INVALID_ROLE',
        message:
          err instanceof Error ? err.message : 'Unrecognized role in teams response',
        isUnavailable: false,
      },
    };
  }
}

export interface TeamMemberSummary {
  userId: string;
  displayName: string;
  role: UserRole;
  joinedAt: string;
}

/**
 * Fetches active members for a team workspace (`GET /v1/teams/:teamId/members`).
 */
export async function fetchTeamMembers(
  teamId: string
): Promise<ApiClientResult<TeamMemberSummary[]>> {
  const res = await apiRequest<{ members?: unknown[] }>(
    `/v1/teams/${encodeURIComponent(teamId)}/members`,
    {
      method: 'GET',
      auth: true,
    }
  );

  if (!res.success || !res.data) {
    return propagateFailure<TeamMemberSummary[]>(
      res,
      'Team members endpoint (GET /v1/teams/:teamId/members) is unavailable.'
    );
  }

  try {
    const rawList = Array.isArray(res.data.members) ? res.data.members : [];
    const members: TeamMemberSummary[] = [];

    for (const entry of rawList) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      const userId = typeof obj.userId === 'string' ? obj.userId : '';
      const displayName =
        typeof obj.displayName === 'string' ? obj.displayName : 'Team Member';
      const rawRole = typeof obj.role === 'string' ? obj.role : '';
      if (!userId || !rawRole) continue;

      members.push({
        userId,
        displayName,
        role: normalizeRole(rawRole),
        joinedAt: typeof obj.joinedAt === 'string' ? obj.joinedAt : '',
      });
    }

    return {
      success: true,
      status: res.status,
      data: members,
    };
  } catch (err) {
    return {
      success: false,
      error: {
        code: 'INVALID_ROLE',
        message:
          err instanceof Error ? err.message : 'Unrecognized role in team members response',
        isUnavailable: false,
      },
    };
  }
}

