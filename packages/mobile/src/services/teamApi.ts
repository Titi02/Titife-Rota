/**
 * Rota Mobile — Team Management API Client (Stage C & D)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5, 5.6, 8.5, 9.9
 * Connected Backend Contracts: Stage B Team & Invite Endpoints
 */

import { ApiClientResult, StructuredApiError, apiRequest } from './apiClient';
import {
  TeamMemberSummary,
  fetchTeamMembers,
} from './onboardingApi';
import {
  TeamAccessState,
  UserRole,
  formatRoleLabel,
  normalizeRole,
  normalizeTeamAccessState,
} from '../utils/roles';
import { validateEmail } from '../utils/validation';

export type { TeamMemberSummary };
export { fetchTeamMembers };

export type AssignableTeamRole = 'MANAGER' | 'STAFF';
export type TeamInviteChannel = 'EMAIL' | 'LINK';
export type TeamInviteStatus = 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';

export interface TeamDetailsSummary {
  teamId: string;
  teamName: string;
  myRole: UserRole;
  accessState: TeamAccessState;
  status: string;
  planTier: string;
  memberCount: number;
  activeSeats: number;
  pendingInviteCount: number;
  seatsUsed: number;
  seatLimit: number;
  ownerCountsAsSeat: boolean;
  createdAt: string;
}

export interface TeamInviteSummary {
  id: string;
  teamId: string;
  channel: TeamInviteChannel;
  email: string | null;
  role: AssignableTeamRole;
  status: TeamInviteStatus;
  createdByUserId: string;
  acceptedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface CreateEmailInviteInput {
  email: string;
  role: AssignableTeamRole;
}

export interface CreateInviteResult {
  invite: TeamInviteSummary;
  url: string;
}

export interface UpcomingBlockingShift {
  id: string;
  startsAt: string;
  endsAt: string;
  title: string | null;
}

export type RemoveMemberResult = ApiClientResult<void> & {
  upcomingShifts?: UpcomingBlockingShift[];
};

function isAssignableRole(role: string): role is AssignableTeamRole {
  return role === 'MANAGER' || role === 'STAFF';
}

function normalizeInviteChannel(raw: unknown): TeamInviteChannel {
  return String(raw || '').toUpperCase() === 'LINK' ? 'LINK' : 'EMAIL';
}

function normalizeInviteStatus(raw: unknown): TeamInviteStatus {
  const upper = String(raw || 'PENDING').toUpperCase();
  if (upper === 'ACCEPTED') return 'ACCEPTED';
  if (upper === 'REVOKED') return 'REVOKED';
  if (upper === 'EXPIRED') return 'EXPIRED';
  return 'PENDING';
}

function normalizeInviteRole(raw: unknown): AssignableTeamRole {
  const upper = String(raw || '').toUpperCase();
  return upper === 'MANAGER' ? 'MANAGER' : 'STAFF';
}

function normalizeInviteSummary(raw: unknown, fallbackTeamId: string): TeamInviteSummary {
  const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    id: String(obj.id ?? ''),
    teamId: String(obj.teamId ?? fallbackTeamId),
    channel: normalizeInviteChannel(obj.channel),
    email: typeof obj.email === 'string' ? obj.email : null,
    role: normalizeInviteRole(obj.role),
    status: normalizeInviteStatus(obj.status),
    createdByUserId: String(obj.createdByUserId ?? ''),
    acceptedAt: typeof obj.acceptedAt === 'string' ? obj.acceptedAt : null,
    expiresAt: String(obj.expiresAt ?? ''),
    createdAt: String(obj.createdAt ?? ''),
  };
}

function toSafeNumber(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

function normalizeTeamDetails(raw: unknown): TeamDetailsSummary {
  const obj = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const accessState = normalizeTeamAccessState(
    typeof obj.accessState === 'string' ? obj.accessState : undefined,
    typeof obj.status === 'string' ? obj.status : undefined
  );

  return {
    teamId: String(obj.teamId ?? ''),
    teamName: String(obj.teamName ?? 'Workspace'),
    myRole: normalizeRole(String(obj.myRole ?? 'staff')),
    accessState,
    status: String(obj.status ?? accessState),
    planTier: String(obj.planTier ?? 'STARTER'),
    memberCount: toSafeNumber(obj.memberCount, 0),
    activeSeats: toSafeNumber(obj.activeSeats, 0),
    pendingInviteCount: toSafeNumber(obj.pendingInviteCount, 0),
    seatsUsed: toSafeNumber(obj.seatsUsed, 0),
    seatLimit: toSafeNumber(obj.seatLimit, 0),
    ownerCountsAsSeat: Boolean(obj.ownerCountsAsSeat),
    createdAt: String(obj.createdAt ?? ''),
  };
}

/**
 * Extracts structured blocking upcoming shifts returned on 409 MEMBER_HAS_UPCOMING_SHIFTS.
 */
export function extractUpcomingShiftsFromError(
  error?: StructuredApiError
): UpcomingBlockingShift[] {
  if (!error || error.code !== 'MEMBER_HAS_UPCOMING_SHIFTS') {
    return [];
  }

  const detailsObj =
    typeof error.details === 'object' && error.details !== null
      ? (error.details as Record<string, unknown>)
      : null;
  const rawList = detailsObj?.upcomingShifts;
  if (!Array.isArray(rawList)) {
    return [];
  }

  const normalized: UpcomingBlockingShift[] = [];
  for (const item of rawList) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id : '';
    const startsAt = typeof rec.startsAt === 'string' ? rec.startsAt : '';
    const endsAt = typeof rec.endsAt === 'string' ? rec.endsAt : '';
    if (!id || !startsAt || !endsAt) continue;
    normalized.push({
      id,
      startsAt,
      endsAt,
      title: typeof rec.title === 'string' && rec.title.trim().length > 0 ? rec.title.trim() : null,
    });
  }

  return normalized;
}

/**
 * Maps Stage B team/invite API errors into actionable user-facing copy while preserving
 * rate-limit Retry-After countdown context.
 */
export function formatTeamApiErrorMessage(error?: StructuredApiError): string {
  if (!error) {
    return 'An unexpected error occurred while updating team data.';
  }

  switch (error.code) {
    case 'TEAM_RESTRICTED':
      return error.message || 'Workspace subscription is restricted. Update billing to make changes.';
    case 'SEAT_LIMIT_REACHED':
      return (
        error.message ||
        'All team seats are currently occupied or reserved by pending invitations.'
      );
    case 'DUPLICATE_INVITE':
      return error.message || 'A pending invitation has already been sent to this email address.';
    case 'ALREADY_MEMBER':
      return error.message || 'A member with this email is already part of the team.';
    case 'INVITE_ALREADY_ACCEPTED':
      return error.message || 'This invitation has already been accepted and cannot be revoked.';
    case 'INVITE_NOT_FOUND':
      return error.message || 'This invitation could not be found.';
    case 'CANNOT_CHANGE_OWNER':
      return error.message || 'The workspace Owner role cannot be changed.';
    case 'CANNOT_REMOVE_OWNER':
      return error.message || 'The workspace Owner cannot be removed from the team.';
    case 'MEMBER_HAS_UPCOMING_SHIFTS':
      return (
        error.message ||
        'This member still has upcoming scheduled shifts that must be reassigned first.'
      );
    case 'FORBIDDEN':
      return error.message || 'Only the workspace Owner can perform this action.';
    case 'TOO_MANY_REQUESTS':
      if (typeof error.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0) {
        return `Too many requests. Try again in ${error.retryAfterSeconds} seconds.`;
      }
      return error.message || 'Too many requests. Please wait a moment and try again.';
    default:
      return error.message || 'Unable to complete team operation.';
  }
}

/**
 * Pure client-side member filter matching display name or normalized role label.
 */
export function filterTeamMembers(
  members: TeamMemberSummary[],
  query: string
): TeamMemberSummary[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return members;
  }

  return members.filter(
    (member) =>
      member.displayName.toLowerCase().includes(trimmed) ||
      member.role.toLowerCase().includes(trimmed)
  );
}

/**
 * Computes seat utilization metrics from team details safely without negatives.
 */
export function computeSeatUtilization(details?: TeamDetailsSummary | null): {
  seatsUsed: number;
  seatLimit: number;
  availableSeats: number;
  isFull: boolean;
} {
  if (!details) {
    return {
      seatsUsed: 0,
      seatLimit: 0,
      availableSeats: 0,
      isFull: false,
    };
  }
  const seatsUsed = Math.max(0, details.seatsUsed);
  const seatLimit = Math.max(0, details.seatLimit);
  const availableSeats = Math.max(0, seatLimit - seatsUsed);
  return {
    seatsUsed,
    seatLimit,
    availableSeats,
    isFull: seatLimit > 0 && availableSeats === 0,
  };
}

/**
 * Fetches team overview and seat counters (`GET /v1/teams/:teamId`).
 */
export async function getTeamDetails(
  teamId: string
): Promise<ApiClientResult<TeamDetailsSummary>> {
  const res = await apiRequest<{ team?: unknown }>(
    `/v1/teams/${encodeURIComponent(teamId)}`,
    {
      method: 'GET',
      auth: true,
    }
  );

  if (!res.success || !res.data?.team) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'TEAM_NOT_FOUND',
        message: 'Team workspace details could not be loaded.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeTeamDetails(res.data.team),
  };
}

/**
 * Fetches Owner-only team invitations (`GET /v1/teams/:teamId/invites`).
 */
export async function fetchTeamInvites(
  teamId: string,
  status?: TeamInviteStatus
): Promise<ApiClientResult<TeamInviteSummary[]>> {
  const query = status ? `?status=${encodeURIComponent(status)}` : '';
  const res = await apiRequest<{ invites?: unknown[] }>(
    `/v1/teams/${encodeURIComponent(teamId)}/invites${query}`,
    {
      method: 'GET',
      auth: true,
    }
  );

  if (!res.success || !res.data) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'INVITES_LOAD_FAILED',
        message: 'Unable to load team invitations.',
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  const rawInvites = Array.isArray(res.data.invites) ? res.data.invites : [];
  return {
    success: true,
    status: res.status,
    data: rawInvites.map((item) => normalizeInviteSummary(item, teamId)),
  };
}

export interface ShareInviteContent {
  title: string;
  message: string;
  url?: string;
}

export interface ShareInviteOptions {
  dialogTitle?: string;
  subject?: string;
}

export interface NativeShareResult {
  action: string;
  activityType?: string | null;
}

export type ShareInviteFn = (
  content: ShareInviteContent,
  options?: ShareInviteOptions
) => Promise<NativeShareResult>;

export interface ShareInviteOutcome {
  shared: boolean;
  dismissed: boolean;
  error?: string;
}

function invalidRoleError(): ApiClientResult<CreateInviteResult> {
  return {
    success: false,
    status: 400,
    error: {
      code: 'VALIDATION_ERROR',
      message: 'Invited role must be Manager or Staff.',
      status: 400,
      fieldErrors: {
        role: 'Invited role must be Manager or Staff.',
      },
      isUnavailable: false,
    },
  };
}

async function submitTeamInviteRequest(
  teamId: string,
  body:
    | { channel: 'EMAIL'; email: string; role: AssignableTeamRole }
    | { channel: 'LINK'; role: AssignableTeamRole }
): Promise<ApiClientResult<CreateInviteResult>> {
  const res = await apiRequest<{ invite?: unknown; url?: string }>(
    `/v1/teams/${encodeURIComponent(teamId)}/invites`,
    {
      method: 'POST',
      auth: true,
      body,
    }
  );

  if (!res.success || !res.data?.invite) {
    return {
      success: false,
      status: res.status,
      error: res.error
        ? {
          ...res.error,
          message: formatTeamApiErrorMessage(res.error),
        }
        : {
          code: 'INVITE_CREATE_FAILED',
          message: 'Unable to send invitation.',
          status: res.status,
          isUnavailable: false,
        },
    };
  }

  const normalizedUrl = typeof res.data.url === 'string' ? res.data.url.trim() : '';
  if (body.channel === 'LINK' && !normalizedUrl) {
    return {
      success: false,
      status: 502,
      error: {
        code: 'INVITE_URL_MISSING',
        message: 'Invitation created, but the server did not return a shareable URL.',
        status: 502,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: {
      invite: normalizeInviteSummary(res.data.invite, teamId),
      url: normalizedUrl,
    },
  };
}

/**
 * Creates a single-use EMAIL invitation (`POST /v1/teams/:teamId/invites`).
 */
export async function createTeamEmailInvite(
  teamId: string,
  input: CreateEmailInviteInput
): Promise<ApiClientResult<CreateInviteResult>> {
  const emailValidation = validateEmail(input.email);
  if (!emailValidation.valid) {
    return {
      success: false,
      status: 400,
      error: {
        code: 'VALIDATION_ERROR',
        message: emailValidation.error || 'Enter a valid email address.',
        status: 400,
        fieldErrors: {
          email: emailValidation.error || 'Enter a valid email address.',
        },
        isUnavailable: false,
      },
    };
  }

  if (!isAssignableRole(input.role)) {
    return invalidRoleError();
  }

  return submitTeamInviteRequest(teamId, {
    channel: 'EMAIL',
    email: input.email.trim().toLowerCase(),
    role: input.role,
  });
}

/**
 * Creates a single-use shareable LINK invitation (`POST /v1/teams/:teamId/invites`).
 * The returned URL embeds `#<rawToken>` only transiently in memory; callers must
 * never persist the URL or token to insecure storage.
 */
export async function createTeamLinkInvite(
  teamId: string,
  role: AssignableTeamRole
): Promise<ApiClientResult<CreateInviteResult>> {
  if (!isAssignableRole(role)) {
    return invalidRoleError();
  }

  return submitTeamInviteRequest(teamId, {
    channel: 'LINK',
    role,
  });
}

/**
 * Builds platform-idiomatic Share.share parameters for a freshly created invitation URL.
 * Includes the URL in `message` on Android (where `url` is ignored) and as `url` on iOS.
 */
export function buildInviteShareRequest(params: {
  teamName: string;
  role: AssignableTeamRole | string;
  url: string;
  platformOS?: string;
}): { content: ShareInviteContent; options: ShareInviteOptions } {
  const cleanTeam = params.teamName.trim() || 'our workspace';
  const roleLabel = formatRoleLabel(params.role);
  const title = `Join ${cleanTeam} on Rota`;
  const intro = `You have been invited to join ${cleanTeam} on Rota as ${roleLabel}. Open this single-use link to accept your invite:`;
  const cleanUrl = params.url.trim();

  if (params.platformOS === 'ios') {
    return {
      content: {
        title,
        message: intro,
        url: cleanUrl,
      },
      options: {
        subject: title,
      },
    };
  }

  return {
    content: {
      title,
      message: `${intro}\n\n${cleanUrl}`,
    },
    options: {
      dialogTitle: title,
    },
  };
}

/**
 * Invokes the provided native Share API implementation for an in-memory invite URL.
 * Ensures share failures return sanitized messages that never leak the invite token.
 */
export async function shareCreatedInviteLink(
  params: {
    teamName: string;
    role: AssignableTeamRole | string;
    url: string;
    platformOS?: string;
  },
  shareFn: ShareInviteFn
): Promise<ShareInviteOutcome> {
  const cleanUrl = params.url.trim();
  if (!cleanUrl) {
    return {
      shared: false,
      dismissed: false,
      error: 'Invitation link is unavailable. Create a new link to share.',
    };
  }

  const { content, options } = buildInviteShareRequest({
    ...params,
    url: cleanUrl,
  });

  try {
    const result = await shareFn(content, options);
    const dismissed = result?.action === 'dismissedAction';
    return {
      shared: !dismissed,
      dismissed,
    };
  } catch {
    return {
      shared: false,
      dismissed: false,
      error: 'Unable to open the share dialog on this device. You can try sharing again.',
    };
  }
}

/**
 * Revokes a pending team invitation (`DELETE /v1/teams/:teamId/invites/:inviteId`).
 * Permitted even when workspace access is RESTRICTED so Owners can free seats.
 */
export async function revokeTeamInvite(
  teamId: string,
  inviteId: string
): Promise<ApiClientResult<void>> {
  const res = await apiRequest<void>(
    `/v1/teams/${encodeURIComponent(teamId)}/invites/${encodeURIComponent(inviteId)}`,
    {
      method: 'DELETE',
      auth: true,
    }
  );

  if (!res.success) {
    return {
      success: false,
      status: res.status,
      error: res.error
        ? {
          ...res.error,
          message: formatTeamApiErrorMessage(res.error),
        }
        : {
          code: 'INVITE_REVOKE_FAILED',
          message: 'Unable to revoke invitation.',
          status: res.status,
          isUnavailable: false,
        },
    };
  }

  return {
    success: true,
    status: res.status ?? 204,
  };
}

/**
 * Updates a Manager/Staff member's workspace role (`PATCH /v1/teams/:teamId/members/:userId`).
 */
export async function updateTeamMemberRole(
  teamId: string,
  userId: string,
  role: AssignableTeamRole
): Promise<ApiClientResult<TeamMemberSummary>> {
  if (!isAssignableRole(role)) {
    return {
      success: false,
      status: 400,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Member role can only be updated to Manager or Staff.',
        status: 400,
        fieldErrors: {
          role: 'Role must be Manager or Staff.',
        },
        isUnavailable: false,
      },
    };
  }

  const res = await apiRequest<{ member?: unknown }>(
    `/v1/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      auth: true,
      body: { role },
    }
  );

  if (!res.success || !res.data?.member) {
    return {
      success: false,
      status: res.status,
      error: res.error
        ? {
          ...res.error,
          message: formatTeamApiErrorMessage(res.error),
        }
        : {
          code: 'MEMBER_UPDATE_FAILED',
          message: 'Unable to update member role.',
          status: res.status,
          isUnavailable: false,
        },
    };
  }

  const rawMember = res.data.member as Record<string, unknown>;
  return {
    success: true,
    status: res.status,
    data: {
      userId: String(rawMember.userId ?? userId),
      displayName: String(rawMember.displayName ?? ''),
      role: normalizeRole(String(rawMember.role ?? role)),
      joinedAt: String(rawMember.joinedAt ?? ''),
    },
  };
}

/**
 * Removes a Manager/Staff member (`DELETE /v1/teams/:teamId/members/:userId`).
 * Preserves structured `upcomingShifts` array on `409 MEMBER_HAS_UPCOMING_SHIFTS`.
 */
export async function removeTeamMember(
  teamId: string,
  userId: string
): Promise<RemoveMemberResult> {
  const res = await apiRequest<void>(
    `/v1/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
    {
      method: 'DELETE',
      auth: true,
    }
  );

  if (!res.success) {
    const upcomingShifts = extractUpcomingShiftsFromError(res.error);
    return {
      success: false,
      status: res.status,
      upcomingShifts,
      error: res.error
        ? {
          ...res.error,
          message: formatTeamApiErrorMessage(res.error),
        }
        : {
          code: 'MEMBER_REMOVE_FAILED',
          message: 'Unable to remove team member.',
          status: res.status,
          isUnavailable: false,
        },
    };
  }

  return {
    success: true,
    status: res.status ?? 204,
  };
}

export interface ResolveRosterLastUpdatedParams {
  activeSection: 'members' | 'invites';
  hasMembersData: boolean;
  membersDataUpdatedAt: number;
  membersIsError: boolean;
  hasInvitesData: boolean;
  invitesDataUpdatedAt: number;
  invitesIsError: boolean;
  hasTeamDetailsData: boolean;
  teamDetailsDataUpdatedAt: number;
}

/**
 * Resolves the truthful "last updated" ISO timestamp for TeamRosterScreen's OfflineBanner.
 *
 * 1. When the active roster section ('members' or 'invites') has cached data, strictly
 *    return that section's timestamp so a newer teamDetails entitlement refresh or an
 *    inactive tab's refresh never misrepresents stale roster data as freshly updated.
 * 2. When the active roster section failed with no cached data, return null so the banner
 *    does not claim the failed roster list was freshly updated.
 * 3. Only when the active section has neither cached data nor an error (e.g. initial load
 *    while teamDetails seat summary is cached), fall back to teamDetailsDataUpdatedAt.
 */
export function resolveRosterLastUpdatedIso(
  params: ResolveRosterLastUpdatedParams
): string | null {
  const isMembers = params.activeSection === 'members';
  const hasActiveListData = isMembers ? params.hasMembersData : params.hasInvitesData;
  const activeListUpdatedAt = isMembers
    ? params.membersDataUpdatedAt
    : params.invitesDataUpdatedAt;
  const activeListIsError = isMembers ? params.membersIsError : params.invitesIsError;

  if (hasActiveListData && Number.isFinite(activeListUpdatedAt) && activeListUpdatedAt > 0) {
    return new Date(activeListUpdatedAt).toISOString();
  }

  if (activeListIsError) {
    return null;
  }

  if (
    params.hasTeamDetailsData &&
    Number.isFinite(params.teamDetailsDataUpdatedAt) &&
    params.teamDetailsDataUpdatedAt > 0
  ) {
    return new Date(params.teamDetailsDataUpdatedAt).toISOString();
  }

  return null;
}
