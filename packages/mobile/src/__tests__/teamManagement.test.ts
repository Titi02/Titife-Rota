/**
 * Rota Mobile, Team Management, Invitations & Deep-Link Tests (Stages C, D & E)
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerSessionRefreshDelegate } from '../services/apiClient';
import {
  AssignableTeamRole,
  buildInviteShareRequest,
  computeSeatUtilization,
  createTeamEmailInvite,
  createTeamLinkInvite,
  extractUpcomingShiftsFromError,
  fetchTeamInvites,
  fetchTeamMembers,
  filterTeamMembers,
  formatTeamApiErrorMessage,
  getTeamDetails,
  removeTeamMember,
  revokeTeamInvite,
  shareCreatedInviteLink,
  updateTeamMemberRole,
} from '../services/teamApi';
import { queryKeys } from '../state/queryClient';
import {
  parseDeepLink,
  resolveDeepLinkForSession,
  sanitizeUrlForLogs,
} from '../navigation/deepLinks';
import { computeGoBack, computeNavigateTo } from '../navigation/navigationState';
import { isOwnerRole, isTeamWriteRestricted } from '../utils/roles';

function createJsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  const normalizedHeaders = new Headers({
    'content-type': 'application/json',
    ...headers,
  });
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: normalizedHeaders,
  });
}

describe('Team Management: teamApi HTTP contracts', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    registerSessionRefreshDelegate({
      getAccessToken: () => 'test-access-token',
      getRefreshToken: () => 'test-refresh-token',
      getDeviceId: async () => 'device-1',
      onTokensRefreshed: async () => {},
      onSessionInvalidated: async () => {},
    });
  });

  afterEach(() => {
    registerSessionRefreshDelegate(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('fetches team overview and seat counters from GET /v1/teams/:teamId', async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        team: {
          teamId: 'team-1',
          teamName: 'Bistro Nine',
          myRole: 'OWNER',
          accessState: 'ACTIVE',
          status: 'ACTIVE',
          planTier: 'TEAM',
          memberCount: 5,
          activeSeats: 5,
          pendingInviteCount: 2,
          seatsUsed: 7,
          seatLimit: 15,
          ownerCountsAsSeat: true,
          createdAt: '2026-10-01T10:00:00.000Z',
        },
      })
    );

    const res = await getTeamDetails('team-1');
    expect(res.success).toBe(true);
    expect(res.data).toEqual({
      teamId: 'team-1',
      teamName: 'Bistro Nine',
      myRole: 'Owner',
      accessState: 'ACTIVE',
      status: 'ACTIVE',
      planTier: 'TEAM',
      memberCount: 5,
      activeSeats: 5,
      pendingInviteCount: 2,
      seatsUsed: 7,
      seatLimit: 15,
      ownerCountsAsSeat: true,
      createdAt: '2026-10-01T10:00:00.000Z',
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/v1\/teams\/team-1$/);
    expect(init.method).toBe('GET');
    expect((init.headers as Record<string, string>)['Authorization']).toBe(
      'Bearer test-access-token'
    );
  });

  it('fetches normalized members from GET /v1/teams/:teamId/members', async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        members: [
          {
            userId: 'u-1',
            displayName: 'Ada Owner',
            role: 'OWNER',
            joinedAt: '2026-10-01T10:00:00.000Z',
          },
          {
            userId: 'u-2',
            displayName: 'Sam Staff',
            role: 'STAFF',
            joinedAt: '2026-10-02T10:00:00.000Z',
          },
        ],
      })
    );

    const res = await fetchTeamMembers('team-1');
    expect(res.success).toBe(true);
    expect(res.data).toHaveLength(2);
    expect(res.data?.[0]).toEqual({
      userId: 'u-1',
      displayName: 'Ada Owner',
      role: 'Owner',
      joinedAt: '2026-10-01T10:00:00.000Z',
    });
    expect(res.data?.[1].role).toBe('Staff');
  });

  it('fetches Owner invites with optional status filter', async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        invites: [
          {
            id: 'inv-1',
            teamId: 'team-1',
            channel: 'EMAIL',
            email: 'chef@bistro.test',
            role: 'MANAGER',
            status: 'PENDING',
            createdByUserId: 'u-1',
            acceptedAt: null,
            expiresAt: '2026-11-20T12:00:00.000Z',
            createdAt: '2026-11-10T12:00:00.000Z',
          },
        ],
      })
    );

    const res = await fetchTeamInvites('team-1', 'PENDING');
    expect(res.success).toBe(true);
    expect(res.data?.[0]).toMatchObject({
      id: 'inv-1',
      channel: 'EMAIL',
      email: 'chef@bistro.test',
      role: 'MANAGER',
      status: 'PENDING',
    });

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toMatch(/\/v1\/teams\/team-1\/invites\?status=PENDING$/);
  });

  it('validates email and role client-side before sending EMAIL invites', async () => {
    const invalidEmail = await createTeamEmailInvite('team-1', {
      email: 'not-an-email',
      role: 'STAFF',
    });
    expect(invalidEmail.success).toBe(false);
    expect(invalidEmail.error?.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();

    const invalidRole = await createTeamEmailInvite('team-1', {
      email: 'chef@bistro.test',
      role: 'OWNER' as unknown as AssignableTeamRole,
    });
    expect(invalidRole.success).toBe(false);
    expect(invalidRole.error?.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('creates an EMAIL invite via POST /v1/teams/:teamId/invites and handles conflicts + 429', async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(201, {
        invite: {
          id: 'inv-2',
          teamId: 'team-1',
          channel: 'EMAIL',
          email: 'host@bistro.test',
          role: 'STAFF',
          status: 'PENDING',
          createdByUserId: 'u-1',
          acceptedAt: null,
          expiresAt: '2026-11-20T12:00:00.000Z',
          createdAt: '2026-11-10T12:00:00.000Z',
        },
        url: 'https://rota.app/i#tok123.secret',
      })
    );

    const created = await createTeamEmailInvite('team-1', {
      email: '  Host@Bistro.test ',
      role: 'STAFF',
    });
    expect(created.success).toBe(true);
    expect(created.data?.invite.email).toBe('host@bistro.test');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      channel: 'EMAIL',
      email: 'host@bistro.test',
      role: 'STAFF',
    });

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(409, {
        error: {
          code: 'SEAT_LIMIT_REACHED',
          message: 'Seat capacity full',
        },
      })
    );
    const fullErr = await createTeamEmailInvite('team-1', {
      email: 'a@bistro.test',
      role: 'STAFF',
    });
    expect(fullErr.success).toBe(false);
    expect(fullErr.error?.code).toBe('SEAT_LIMIT_REACHED');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(
        429,
        {
          error: {
            code: 'TOO_MANY_REQUESTS',
            message: 'Rate limit exceeded',
          },
        },
        { 'Retry-After': '45' }
      )
    );
    const rateLimited = await createTeamEmailInvite('team-1', {
      email: 'b@bistro.test',
      role: 'MANAGER',
    });
    expect(rateLimited.success).toBe(false);
    expect(rateLimited.error?.code).toBe('TOO_MANY_REQUESTS');
    expect(rateLimited.error?.retryAfterSeconds).toBe(45);
    expect(rateLimited.error?.message).toContain('45 seconds');
  });

  it('revokes pending invite with DELETE /v1/teams/:teamId/invites/:inviteId', async () => {
    fetchMock.mockResolvedValueOnce(createJsonResponse(204, null));

    const revoked = await revokeTeamInvite('team-1', 'inv-1');
    expect(revoked.success).toBe(true);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/v1\/teams\/team-1\/invites\/inv-1$/);
    expect(init.method).toBe('DELETE');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(409, {
        error: {
          code: 'INVITE_ALREADY_ACCEPTED',
          message: 'Already accepted',
        },
      })
    );
    const conflict = await revokeTeamInvite('team-1', 'inv-1');
    expect(conflict.success).toBe(false);
    expect(conflict.error?.code).toBe('INVITE_ALREADY_ACCEPTED');
  });

  it('updates member role via PATCH /v1/teams/:teamId/members/:userId and guards OWNER', async () => {
    const blocked = await updateTeamMemberRole(
      'team-1',
      'u-2',
      'OWNER' as unknown as AssignableTeamRole
    );
    expect(blocked.success).toBe(false);
    expect(blocked.error?.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        member: {
          userId: 'u-2',
          displayName: 'Sam Staff',
          role: 'MANAGER',
          joinedAt: '2026-10-02T10:00:00.000Z',
        },
      })
    );

    const updated = await updateTeamMemberRole('team-1', 'u-2', 'MANAGER');
    expect(updated.success).toBe(true);
    expect(updated.data?.role).toBe('Manager');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/v1\/teams\/team-1\/members\/u-2$/);
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(String(init.body))).toEqual({ role: 'MANAGER' });
  });

  it('removes member via DELETE and extracts structured blocking upcomingShifts on 409', async () => {
    fetchMock.mockResolvedValueOnce(createJsonResponse(204, null));
    const removed = await removeTeamMember('team-1', 'u-2');
    expect(removed.success).toBe(true);

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(409, {
        error: {
          code: 'MEMBER_HAS_UPCOMING_SHIFTS',
          message: 'Member has 2 upcoming shifts',
          details: {
            upcomingShifts: [
              {
                id: 'shift-101',
                startsAt: '2026-11-15T09:00:00.000Z',
                endsAt: '2026-11-15T17:00:00.000Z',
                title: 'Opening Barista',
              },
              {
                id: 'shift-102',
                startsAt: '2026-11-16T09:00:00.000Z',
                endsAt: '2026-11-16T17:00:00.000Z',
                title: null,
              },
            ],
          },
        },
      })
    );

    const conflict = await removeTeamMember('team-1', 'u-3');
    expect(conflict.success).toBe(false);
    expect(conflict.error?.code).toBe('MEMBER_HAS_UPCOMING_SHIFTS');
    expect(conflict.upcomingShifts).toEqual([
      {
        id: 'shift-101',
        startsAt: '2026-11-15T09:00:00.000Z',
        endsAt: '2026-11-15T17:00:00.000Z',
        title: 'Opening Barista',
      },
      {
        id: 'shift-102',
        startsAt: '2026-11-16T09:00:00.000Z',
        endsAt: '2026-11-16T17:00:00.000Z',
        title: null,
      },
    ]);
  });

  it('creates a single-use LINK invite, guards OWNER, requires URL, and surfaces billing/quota/offline errors', async () => {
    const blockedOwner = await createTeamLinkInvite(
      'team-1',
      'OWNER' as unknown as AssignableTeamRole
    );
    expect(blockedOwner.success).toBe(false);
    expect(blockedOwner.error?.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(201, {
        invite: {
          id: 'inv-link-1',
          teamId: 'team-1',
          channel: 'LINK',
          email: null,
          role: 'MANAGER',
          status: 'PENDING',
          createdByUserId: 'u-1',
          acceptedAt: null,
          expiresAt: '2026-11-20T12:00:00.000Z',
          createdAt: '2026-11-12T00:00:00.000Z',
        },
        url: 'https://rota.app/i#tok_link.secret123',
      })
    );

    const created = await createTeamLinkInvite('team-1', 'MANAGER');
    expect(created.success).toBe(true);
    expect(created.data?.invite.channel).toBe('LINK');
    expect(created.data?.invite.role).toBe('MANAGER');
    expect(created.data?.url).toBe('https://rota.app/i#tok_link.secret123');

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      channel: 'LINK',
      role: 'MANAGER',
    });

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(201, {
        invite: {
          id: 'inv-link-missing-url',
          teamId: 'team-1',
          channel: 'LINK',
          email: null,
          role: 'STAFF',
          status: 'PENDING',
          createdByUserId: 'u-1',
          acceptedAt: null,
          expiresAt: '2026-11-20T12:00:00.000Z',
          createdAt: '2026-11-12T00:00:00.000Z',
        },
        url: '   ',
      })
    );
    const missingUrlRes = await createTeamLinkInvite('team-1', 'STAFF');
    expect(missingUrlRes.success).toBe(false);
    expect(missingUrlRes.status).toBe(502);
    expect(missingUrlRes.error?.code).toBe('INVITE_URL_MISSING');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(409, {
        error: { code: 'SEAT_LIMIT_REACHED', message: 'Seat capacity reached' },
      })
    );
    const seatErr = await createTeamLinkInvite('team-1', 'STAFF');
    expect(seatErr.success).toBe(false);
    expect(seatErr.error?.code).toBe('SEAT_LIMIT_REACHED');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(402, {
        error: { code: 'TEAM_RESTRICTED', message: 'Billing overdue' },
      })
    );
    const billingErr = await createTeamLinkInvite('team-1', 'STAFF');
    expect(billingErr.success).toBe(false);
    expect(billingErr.error?.code).toBe('TEAM_RESTRICTED');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(403, {
        error: { code: 'FORBIDDEN', message: 'Owner role required' },
      })
    );
    const forbiddenErr = await createTeamLinkInvite('team-1', 'STAFF');
    expect(forbiddenErr.success).toBe(false);
    expect(forbiddenErr.error?.code).toBe('FORBIDDEN');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(
        429,
        { error: { code: 'TOO_MANY_REQUESTS', message: 'Rate limited' } },
        { 'Retry-After': '30' }
      )
    );
    const rateErr = await createTeamLinkInvite('team-1', 'STAFF');
    expect(rateErr.success).toBe(false);
    expect(rateErr.error?.code).toBe('TOO_MANY_REQUESTS');
    expect(rateErr.error?.retryAfterSeconds).toBe(30);

    fetchMock.mockRejectedValueOnce(new Error('Network request failed'));
    const offlineErr = await createTeamLinkInvite('team-1', 'STAFF');
    expect(offlineErr.success).toBe(false);
    expect(offlineErr.error?.isUnavailable).toBe(true);
  });

  it('builds platform-specific native Share payloads and handles shared/dismissed/error outcomes safely', async () => {
    const inviteUrl = 'https://rota.app/i#tok_share.secret_should_not_leak';

    const androidReq = buildInviteShareRequest({
      teamName: 'Bistro Nine',
      role: 'MANAGER',
      url: inviteUrl,
      platformOS: 'android',
    });
    expect(androidReq.content.title).toBe('Join Bistro Nine on Rota');
    expect(androidReq.content.message).toContain(inviteUrl);
    expect(androidReq.content.url).toBeUndefined();
    expect(androidReq.options.dialogTitle).toBe('Join Bistro Nine on Rota');

    const iosReq = buildInviteShareRequest({
      teamName: 'Bistro Nine',
      role: 'STAFF',
      url: inviteUrl,
      platformOS: 'ios',
    });
    expect(iosReq.content.url).toBe(inviteUrl);
    expect(iosReq.content.message).not.toContain(inviteUrl);
    expect(iosReq.options.subject).toBe('Join Bistro Nine on Rota');

    const shareShared = vi.fn().mockResolvedValue({ action: 'sharedAction' });
    const sharedOutcome = await shareCreatedInviteLink(
      { teamName: 'Bistro Nine', role: 'MANAGER', url: inviteUrl, platformOS: 'android' },
      shareShared
    );
    expect(sharedOutcome).toEqual({ shared: true, dismissed: false });
    expect(shareShared).toHaveBeenCalledTimes(1);

    const shareDismissed = vi.fn().mockResolvedValue({ action: 'dismissedAction' });
    const dismissedOutcome = await shareCreatedInviteLink(
      { teamName: 'Bistro Nine', role: 'STAFF', url: inviteUrl, platformOS: 'android' },
      shareDismissed
    );
    expect(dismissedOutcome).toEqual({ shared: false, dismissed: true });

    const shareEmptyFn = vi.fn();
    const emptyOutcome = await shareCreatedInviteLink(
      { teamName: 'Bistro Nine', role: 'STAFF', url: '   ', platformOS: 'android' },
      shareEmptyFn
    );
    expect(emptyOutcome.shared).toBe(false);
    expect(emptyOutcome.error).toBeTruthy();
    expect(shareEmptyFn).not.toHaveBeenCalled();

    const shareThrowingFn = vi
      .fn()
      .mockRejectedValue(new Error(`Share failed for ${inviteUrl}`));
    const errorOutcome = await shareCreatedInviteLink(
      { teamName: 'Bistro Nine', role: 'STAFF', url: inviteUrl, platformOS: 'android' },
      shareThrowingFn
    );
    expect(errorOutcome.shared).toBe(false);
    expect(errorOutcome.dismissed).toBe(false);
    expect(errorOutcome.error).toBeTruthy();
    expect(errorOutcome.error).not.toContain('secret_should_not_leak');
    expect(errorOutcome.error).not.toContain('tok_share');
  });
});

describe('Team Management: Helpers, Query Keys & Roles', () => {
  it('filters members by displayName or role and computes seat availability', () => {
    const members = [
      {
        userId: 'u-1',
        displayName: 'Ada Owner',
        role: 'Owner' as const,
        joinedAt: '2026-10-01T10:00:00.000Z',
      },
      {
        userId: 'u-2',
        displayName: 'Maya Chen',
        role: 'Manager' as const,
        joinedAt: '2026-10-02T10:00:00.000Z',
      },
      {
        userId: 'u-3',
        displayName: 'Leo Perez',
        role: 'Staff' as const,
        joinedAt: '2026-10-03T10:00:00.000Z',
      },
    ];

    expect(filterTeamMembers(members, '')).toHaveLength(3);
    expect(filterTeamMembers(members, 'maya')).toHaveLength(1);
    expect(filterTeamMembers(members, 'MANAGER')).toHaveLength(1);

    expect(
      computeSeatUtilization({
        teamId: 'team-1',
        teamName: 'Bistro',
        myRole: 'Owner',
        accessState: 'ACTIVE',
        status: 'ACTIVE',
        planTier: 'TEAM',
        memberCount: 15,
        activeSeats: 14,
        pendingInviteCount: 1,
        seatsUsed: 15,
        seatLimit: 15,
        ownerCountsAsSeat: true,
        createdAt: '2026-10-01T10:00:00.000Z',
      })
    ).toEqual({
      seatsUsed: 15,
      seatLimit: 15,
      availableSeats: 0,
      isFull: true,
    });
  });

  it('aligns query keys with CreateEditShiftScreen and invite status filters', () => {
    expect(queryKeys.teamMembers('t1')).toEqual(['teamMembers', 't1']);
    expect(queryKeys.teamDetails('t1')).toEqual(['teamDetails', 't1']);
    expect(queryKeys.teamInvites('t1')).toEqual(['teamInvites', 't1']);
    expect(queryKeys.teamInvites('t1', 'PENDING')).toEqual([
      'teamInvites',
      't1',
      'PENDING',
    ]);
  });

  it('enforces Owner vs Manager vs Staff permissions and Grace/Restricted write gates', () => {
    expect(isOwnerRole('Owner')).toBe(true);
    expect(isOwnerRole('OWNER')).toBe(true);
    expect(isOwnerRole('Manager')).toBe(false);
    expect(isOwnerRole('Staff')).toBe(false);

    expect(isTeamWriteRestricted('ACTIVE')).toBe(false);
    expect(isTeamWriteRestricted('GRACE')).toBe(false);
    expect(isTeamWriteRestricted('RESTRICTED')).toBe(true);

    expect(extractUpcomingShiftsFromError(undefined)).toEqual([]);
    expect(
      formatTeamApiErrorMessage({
        code: 'TEAM_RESTRICTED',
        message: 'Team billing restricted',
        isUnavailable: false,
      })
    ).toBe('Team billing restricted');
  });

  it('navigates cleanly between Team Roster, Invite Staff, and Member Detail', () => {
    const start = {
      currentScreen: 'team' as const,
      activeTab: 'team' as const,
      history: [] as ('team' | 'invite_staff' | 'member_detail')[],
      isAuthenticated: true,
    };

    const toInvite = computeNavigateTo(start, 'invite_staff');
    expect(toInvite.currentScreen).toBe('invite_staff');
    expect(toInvite.activeTab).toBe('team');
    expect(computeGoBack(toInvite).currentScreen).toBe('team');

    const toMember = computeNavigateTo(start, 'member_detail');
    expect(toMember.currentScreen).toBe('member_detail');
    expect(toMember.activeTab).toBe('team');
    expect(computeGoBack(toMember).currentScreen).toBe('team');
  });
});

describe('Team Management: Deep-Link Compatibility, Native Share & Architecture Audits (Stage E)', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');

  it('parses Stage B /i#<rawToken> fragment links cleanly and resolves to invite_landing', () => {
    const stageBUrl = 'https://rota.app/i#tok123.secretXYZ';
    const parsed = parseDeepLink(stageBUrl);
    expect(parsed).toEqual({
      kind: 'invite',
      token: 'tok123.secretXYZ',
    });
    expect(parseDeepLink('rota://invite/tok123.secretXYZ')).toEqual({
      kind: 'invite',
      token: 'tok123.secretXYZ',
    });

    const resolvedUnauth = resolveDeepLinkForSession(parsed!, {
      isAuthenticated: false,
      activeTeamId: null,
      activeRole: null,
    });
    expect(resolvedUnauth.screen).toBe('invite_landing');
    expect(resolvedUnauth.token).toBe('tok123.secretXYZ');
    expect(resolvedUnauth.persistPendingInvite).toBe('tok123.secretXYZ');

    const resolvedAuthed = resolveDeepLinkForSession(parsed!, {
      isAuthenticated: true,
      activeTeamId: 'team-1',
      activeRole: 'Staff',
    });
    expect(resolvedAuthed.screen).toBe('invite_landing');
    expect(resolvedAuthed.token).toBe('tok123.secretXYZ');
    expect(resolvedAuthed.persistPendingInvite).toBe('tok123.secretXYZ');

    const sanitized = sanitizeUrlForLogs(stageBUrl);
    expect(sanitized).toBe('https://rota.app/i#[REDACTED]');
    expect(sanitized).not.toContain('tok123');
    expect(sanitized).not.toContain('secretXYZ');

    const malformedFrag = parseDeepLink('https://rota.app/i#bad<script>tok_secret');
    expect(malformedFrag).toEqual({ kind: 'unknown', path: 'i' });
    expect(JSON.stringify(malformedFrag)).not.toContain('tok_secret');
  });

  it('verifies AppNavigator enforces Owner-only guard on invite_staff while keeping roster accessible', () => {
    const navSource = fs.readFileSync(
      path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'),
      'utf8'
    );

    expect(navSource).not.toContain('TeamPlaceholderTab');
    expect(navSource).toContain('<WorkspaceTab.Screen name="team" component={TeamRosterScreen}');
    expect(navSource).toContain('<WorkspaceStack.Screen name="member_detail" component={MemberDetailScreen}');
    expect(navSource).toMatch(
      /<WorkspaceStack\.Screen name="invite_staff">[\s\S]*?<OwnerOnlyGuard[\s\S]*?<InviteStaffScreen \/>[\s\S]*?<\/OwnerOnlyGuard>/
    );

    expect(isOwnerRole('Owner')).toBe(true);
    expect(isOwnerRole('Manager')).toBe(false);
    expect(isOwnerRole('Staff')).toBe(false);
  });

  it('verifies Stage E LINK sharing, zero insecure token persistence, no token recovery, and design contracts', () => {
    const screenFiles = [
      path.join(mobileSrcDir, 'screens', 'TeamRosterScreen.tsx'),
      path.join(mobileSrcDir, 'screens', 'InviteStaffScreen.tsx'),
      path.join(mobileSrcDir, 'screens', 'MemberDetailScreen.tsx'),
    ];
    const teamApiSource = fs.readFileSync(
      path.join(mobileSrcDir, 'services', 'teamApi.ts'),
      'utf8'
    );

    expect(teamApiSource).toContain("channel: 'LINK'");
    expect(teamApiSource).toContain("channel: 'EMAIL'");
    expect(teamApiSource).not.toContain('AsyncStorage');
    expect(teamApiSource).not.toContain('localStorage');

    for (const file of screenFiles) {
      const src = fs.readFileSync(file, 'utf8');
      expect(src).toContain('useTheme');
      expect(src).toContain('OfflineBanner');
      expect(src).toContain('RestrictedBanner');
      expect(src).toContain('tabular-nums');
      expect(src).toContain('MAX_CONTENT_WIDTH');
      expect(src).not.toContain('AsyncStorage');
      expect(src).not.toContain('localStorage');
    }

    const rosterSource = fs.readFileSync(screenFiles[0], 'utf8');
    expect(rosterSource).toContain('FlashList');
    expect(rosterSource).toContain('ListSkeleton');
    expect(rosterSource).toContain('ConfirmModal');
    expect(rosterSource).toContain('inviteHistoryNoticeTitle');
    expect(rosterSource).not.toContain('pausedShareBannerTitle');
    expect(rosterSource).not.toContain('Share.share');
    expect(rosterSource).not.toContain('tokenHash');
    expect(rosterSource).not.toContain('rota://invite/');

    const inviteSource = fs.readFileSync(screenFiles[1], 'utf8');
    expect(inviteSource).toContain('Share.share');
    expect(inviteSource).toContain('createTeamLinkInvite');
    expect(inviteSource).toContain('createTeamEmailInvite');
    expect(inviteSource).toContain('shareCreatedInviteLink');
    expect(inviteSource).toContain('lastCreatedLinkInvite');
    expect(inviteSource).toContain('SegmentedControl');
    // Redesign Phase 9: role choices are shared RadioCard items, which carry the radio role.
    expect(inviteSource).toContain('<RadioCard');
    const radioCardSource = fs.readFileSync(
      path.join(mobileSrcDir, 'components', 'ui', 'RadioCard.tsx'),
      'utf8'
    );
    expect(radioCardSource).toContain('accessibilityRole="radio"');
    expect(inviteSource).not.toContain('pausedShareBannerTitle');
    expect(inviteSource).not.toContain('AsyncStorage');
    expect(inviteSource).not.toContain('localStorage');
    expect(inviteSource).not.toContain('SecureStore');

    const memberDetailSource = fs.readFileSync(screenFiles[2], 'utf8');
    expect(memberDetailSource).toContain('ConfirmModal');
    expect(memberDetailSource).toContain('blockingShifts');
    // Redesign Phase 8: the role picker is a SegmentedControl with radio semantics.
    expect(memberDetailSource).toContain('semantics="radio"');
    const segmentedSource = fs.readFileSync(
      path.join(mobileSrcDir, 'components', 'ui', 'SegmentedControl.tsx'),
      'utf8'
    );
    expect(segmentedSource).toContain("isRadio ? 'radio' : 'tab'");
  });
});
