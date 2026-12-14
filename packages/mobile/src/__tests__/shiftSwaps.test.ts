/**
 * Rota Mobile, Shift Swaps & Approvals Tests (Stages S2 & S3)
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerSessionRefreshDelegate } from '../services/apiClient';
import {
  SwapRequest,
  applyOptimisticSwapCreateToCache,
  applyOptimisticSwapMutationToCache,
  canUserCancelSwap,
  canUserDecideSwap,
  canUserInitiateSwapForShift,
  canUserRespondToSwap,
  cancelSwap,
  createSwapRequest,
  decideSwap,
  fetchSwapDetail,
  filterEligibleSwapColleagues,
  filterSwapsByUiFilter,
  formatSwapApiErrorMessage,
  generateSwapIdempotencyKey,
  hasNoEligibleApproverRisk,
  invalidateSwapRelatedQueries,
  listSwaps,
  reconcileOptimisticSwapInCache,
  respondToSwap,
  rollbackSwapCacheSnapshot,
} from '../services/swapApi';
import type { TeamMemberSummary } from '../services/onboardingApi';
import type { Shift } from '../types/schedule';
import { createAppQueryClient, queryKeys } from '../state/queryClient';
import { parseDeepLink, resolveDeepLinkForSession } from '../navigation/deepLinks';
import {
  computeGoBack,
  computeNavigateTo,
  resolveWorkspaceResetRoutes,
} from '../navigation/navigationState';
import { typography } from '../theme/typography';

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

function makeRawSwap(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'swap-1',
    teamId: 'team-1',
    shiftId: 'shift-1',
    requesterUserId: 'user-staff-1',
    requesterName: 'Ada Lovelace',
    requesterRole: 'Staff',
    targetUserId: 'user-staff-2',
    targetName: 'Grace Hopper',
    targetRole: 'Staff',
    status: 'PENDING_COLLEAGUE',
    requesterNote: 'Doctor appointment',
    decisionReason: null,
    cancelReason: null,
    decidedByUserId: null,
    decidedByName: null,
    targetRespondedAt: null,
    decidedAt: null,
    shiftStartsAt: '2099-06-15T09:00:00.000Z',
    shiftEndsAt: '2099-06-15T17:00:00.000Z',
    shiftTitle: 'Morning Floor',
    version: 1,
    createdAt: '2099-06-01T10:00:00.000Z',
    updatedAt: '2099-06-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeSwap(overrides: Partial<SwapRequest> = {}): SwapRequest {
  return {
    id: 'swap-1',
    teamId: 'team-1',
    shiftId: 'shift-1',
    requesterUserId: 'user-staff-1',
    requesterName: 'Ada Lovelace',
    requesterRole: 'Staff',
    targetUserId: 'user-staff-2',
    targetName: 'Grace Hopper',
    targetRole: 'Staff',
    status: 'PENDING_COLLEAGUE',
    requesterNote: 'Doctor appointment',
    decisionReason: null,
    cancelReason: null,
    decidedByUserId: null,
    decidedByName: null,
    targetRespondedAt: null,
    decidedAt: null,
    shiftStartsAt: '2099-06-15T09:00:00.000Z',
    shiftEndsAt: '2099-06-15T17:00:00.000Z',
    shiftTitle: 'Morning Floor',
    version: 1,
    createdAt: '2099-06-01T10:00:00.000Z',
    updatedAt: '2099-06-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeShift(overrides: Partial<Shift> = {}): Shift {
  return {
    id: 'shift-1',
    teamId: 'team-1',
    assigneeUserId: 'user-staff-1',
    assigneeName: 'Ada Lovelace',
    role: 'STAFF',
    title: 'Morning Floor',
    startsAt: '2099-06-15T09:00:00.000Z',
    endsAt: '2099-06-15T17:00:00.000Z',
    notes: undefined,
    activeSwapStatus: null,
    version: 1,
    createdAt: '2099-06-01T09:00:00.000Z',
    updatedAt: '2099-06-01T09:00:00.000Z',
    ...overrides,
  };
}

const sampleMembers: TeamMemberSummary[] = [
  {
    userId: 'user-owner-1',
    displayName: 'Ngozi Okafor',
    role: 'Owner',
    joinedAt: '2026-01-01T00:00:00.000Z',
  },
  {
    userId: 'user-manager-1',
    displayName: 'Tunde Bakare',
    role: 'Manager',
    joinedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    userId: 'user-staff-1',
    displayName: 'Ada Lovelace',
    role: 'Staff',
    joinedAt: '2026-01-03T00:00:00.000Z',
  },
  {
    userId: 'user-staff-2',
    displayName: 'Grace Hopper',
    role: 'Staff',
    joinedAt: '2026-01-04T00:00:00.000Z',
  },
];

describe('Shift Swaps: swapApi HTTP contracts (Stage S1)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    registerSessionRefreshDelegate({
      getAccessToken: () => 'test-access-token',
      getRefreshToken: () => 'test-refresh-token',
      getDeviceId: async () => 'device-swap-1',
      onTokensRefreshed: async () => { },
      onSessionInvalidated: async () => { },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('calls GET /v1/teams/:teamId/swaps with scope & optional status filters', async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        swaps: [makeRawSwap({ id: 'swap-mine-1', status: 'PENDING_COLLEAGUE' })],
      })
    );

    const mineRes = await listSwaps('team-1', { scope: 'mine', status: 'PENDING_COLLEAGUE' });
    expect(mineRes.success).toBe(true);
    expect(mineRes.data).toHaveLength(1);
    expect(mineRes.data?.[0]?.id).toBe('swap-mine-1');
    expect(mineRes.data?.[0]?.status).toBe('PENDING_COLLEAGUE');

    const [mineUrl, mineInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(mineUrl).toMatch(/\/v1\/teams\/team-1\/swaps\?scope=mine&status=PENDING_COLLEAGUE$/);
    expect(mineInit.method).toBe('GET');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        swaps: [makeRawSwap({ id: 'swap-rev-1', status: 'PENDING_MANAGER' })],
      })
    );

    const reviewRes = await listSwaps('team-1', { scope: 'review' });
    expect(reviewRes.success).toBe(true);
    expect(reviewRes.data?.[0]?.status).toBe('PENDING_MANAGER');
    const [reviewUrl] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(reviewUrl).toMatch(/\/v1\/teams\/team-1\/swaps\?scope=review$/);
  });

  it('calls GET /v1/teams/:teamId/swaps/:swapId and normalizes the returned swap', async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        swap: makeRawSwap({
          id: 'swap-42',
          status: 'PENDING_MANAGER',
          targetRespondedAt: '2099-06-02T11:00:00.000Z',
          version: 2,
        }),
      })
    );

    const res = await fetchSwapDetail('team-1', 'swap-42');
    expect(res.success).toBe(true);
    expect(res.data?.id).toBe('swap-42');
    expect(res.data?.status).toBe('PENDING_MANAGER');
    expect(res.data?.version).toBe(2);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/v1\/teams\/team-1\/swaps\/swap-42$/);
    expect(init.method).toBe('GET');
  });

  it('calls POST /v1/teams/:teamId/swaps with Idempotency-Key header and enforces 500-char note limit', async () => {
    const overLimitRes = await createSwapRequest('team-1', {
      shiftId: 'shift-1',
      targetUserId: 'user-staff-2',
      note: 'x'.repeat(501),
    });
    expect(overLimitRes.success).toBe(false);
    expect(overLimitRes.error?.code).toBe('VALIDATION_ERROR');
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(201, {
        swap: makeRawSwap({ id: 'swap-created-1', requesterNote: 'Clinic visit' }),
      })
    );

    const createRes = await createSwapRequest(
      'team-1',
      {
        shiftId: 'shift-1',
        targetUserId: 'user-staff-2',
        note: '  Clinic visit  ',
      },
      { idempotencyKey: 'idem-key-swap-123' }
    );

    expect(createRes.success).toBe(true);
    expect(createRes.data?.id).toBe('swap-created-1');

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/v1\/teams\/team-1\/swaps$/);
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('Idempotency-Key')).toBe('idem-key-swap-123');
    expect(JSON.parse(String(init.body))).toEqual({
      shiftId: 'shift-1',
      targetUserId: 'user-staff-2',
      note: 'Clinic visit',
    });
  });

  it('reuses identical Idempotency-Key safely when retrying createSwapRequest after network failure', async () => {
    const stableKey = generateSwapIdempotencyKey();
    expect(stableKey.length).toBeGreaterThan(8);
    expect(stableKey.length).toBeLessThanOrEqual(128);
    expect(/\s/.test(stableKey)).toBe(false);

    fetchMock.mockRejectedValueOnce(new Error('Network request failed'));
    const failedAttempt = await createSwapRequest(
      'team-1',
      { shiftId: 'shift-1', targetUserId: 'user-staff-2', note: 'Need cover' },
      { idempotencyKey: stableKey }
    );
    expect(failedAttempt.success).toBe(false);
    expect(failedAttempt.error?.code).toBe('NETWORK_ERROR');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(201, { swap: makeRawSwap({ id: 'swap-retry-ok' }) })
    );
    const retryAttempt = await createSwapRequest(
      'team-1',
      { shiftId: 'shift-1', targetUserId: 'user-staff-2', note: 'Need cover' },
      { idempotencyKey: stableKey }
    );
    expect(retryAttempt.success).toBe(true);
    expect(retryAttempt.data?.id).toBe('swap-retry-ok');

    const firstHeaders = new Headers((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers);
    const secondHeaders = new Headers((fetchMock.mock.calls[1] as [string, RequestInit])[1].headers);
    expect(firstHeaders.get('Idempotency-Key')).toBe(stableKey);
    expect(secondHeaders.get('Idempotency-Key')).toBe(stableKey);
  });

  it('calls POST /respond, /cancel, and /decision with exact Stage S1 payloads', async () => {
    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, { swap: makeRawSwap({ status: 'PENDING_MANAGER', version: 2 }) })
    );
    const acceptRes = await respondToSwap('team-1', 'swap-1', 'ACCEPT');
    expect(acceptRes.success).toBe(true);
    expect(acceptRes.data?.status).toBe('PENDING_MANAGER');
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[0]).toMatch(
      /\/v1\/teams\/team-1\/swaps\/swap-1\/respond$/
    );
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body))).toEqual({
      decision: 'ACCEPT',
    });

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, { swap: makeRawSwap({ status: 'CANCELLED', version: 2 }) })
    );
    const cancelRes = await cancelSwap('team-1', 'swap-1');
    expect(cancelRes.success).toBe(true);
    expect(cancelRes.data?.status).toBe('CANCELLED');
    expect((fetchMock.mock.calls[1] as [string, RequestInit])[0]).toMatch(
      /\/v1\/teams\/team-1\/swaps\/swap-1\/cancel$/
    );

    const overReasonRes = await decideSwap('team-1', 'swap-1', {
      decision: 'REJECT',
      reason: 'r'.repeat(501),
    });
    expect(overReasonRes.success).toBe(false);
    expect(overReasonRes.error?.code).toBe('VALIDATION_ERROR');

    fetchMock.mockResolvedValueOnce(
      createJsonResponse(200, {
        swap: makeRawSwap({
          status: 'APPROVED',
          decisionReason: 'Approved for coverage',
          version: 3,
        }),
      })
    );
    const approveRes = await decideSwap('team-1', 'swap-1', {
      decision: 'APPROVE',
      reason: '  Approved for coverage  ',
    });
    expect(approveRes.success).toBe(true);
    expect(approveRes.data?.status).toBe('APPROVED');
    expect((fetchMock.mock.calls[2] as [string, RequestInit])[0]).toMatch(
      /\/v1\/teams\/team-1\/swaps\/swap-1\/decision$/
    );
    expect(JSON.parse(String((fetchMock.mock.calls[2] as [string, RequestInit])[1].body))).toEqual({
      decision: 'APPROVE',
      reason: 'Approved for coverage',
    });
  });

  it('maps structured Stage S1 errors and refreshes transparently once on 401 TOKEN_EXPIRED', async () => {
    const onTokensRefreshed = vi.fn(async () => { });
    registerSessionRefreshDelegate({
      getAccessToken: () => 'expired-token',
      getRefreshToken: () => 'valid-refresh',
      getDeviceId: async () => 'device-1',
      onTokensRefreshed,
      onSessionInvalidated: async () => { },
    });

    fetchMock
      .mockResolvedValueOnce(
        createJsonResponse(401, { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } })
      )
      .mockResolvedValueOnce(
        createJsonResponse(200, { accessToken: 'new-access', refreshToken: 'new-refresh' })
      )
      .mockResolvedValueOnce(createJsonResponse(200, { swap: makeRawSwap({ id: 'swap-refreshed' }) }));

    const detailRes = await fetchSwapDetail('team-1', 'swap-refreshed');
    expect(detailRes.success).toBe(true);
    expect(detailRes.data?.id).toBe('swap-refreshed');
    expect(onTokensRefreshed).toHaveBeenCalledTimes(1);

    expect(formatSwapApiErrorMessage({ code: 'SHIFT_OVERLAP' })).toContain('overlapping shift');
    expect(formatSwapApiErrorMessage({ code: 'SWAP_ALREADY_PENDING' })).toContain(
      'active swap request already exists'
    );
    expect(formatSwapApiErrorMessage({ code: 'NO_ELIGIBLE_APPROVER' })).toContain(
      'No uninvolved Owner or Manager'
    );
    expect(formatSwapApiErrorMessage({ code: 'IDEMPOTENCY_IN_PROGRESS' })).toContain(
      'still in progress'
    );
    expect(formatSwapApiErrorMessage({ code: 'IDEMPOTENCY_KEY_REUSED' })).toContain(
      'form was modified'
    );
    expect(formatSwapApiErrorMessage({ code: 'INVALID_STATE' })).toContain(
      'already changed state'
    );
    expect(formatSwapApiErrorMessage({ code: 'TEAM_RESTRICTED' })).toContain('subscription');
    expect(formatSwapApiErrorMessage({ code: 'RATE_LIMITED', retryAfterSeconds: 18 })).toContain(
      '18 seconds'
    );
    expect(formatSwapApiErrorMessage({ code: 'NETWORK_ERROR' })).toContain('safely retry');
  });
});

describe('Shift Swaps: Permissions, Self-Approval Guard & Helpers', () => {
  const futureStart = '2099-06-15T09:00:00.000Z';
  const nowBeforeShift = Date.parse('2099-06-10T09:00:00.000Z');
  const nowAfterStart = Date.parse('2099-06-15T09:00:00.000Z');

  it('allows Owner, Manager, or Staff to initiate swaps only on own future non-fixture shift without active swap', () => {
    expect(
      canUserInitiateSwapForShift(
        makeShift({ assigneeUserId: 'user-owner-1', startsAt: futureStart }),
        'user-owner-1',
        { nowMs: nowBeforeShift }
      ).allowed
    ).toBe(true);

    expect(
      canUserInitiateSwapForShift(
        makeShift({ assigneeUserId: 'user-manager-1', startsAt: futureStart }),
        'user-manager-1',
        { nowMs: nowBeforeShift }
      ).allowed
    ).toBe(true);

    expect(
      canUserInitiateSwapForShift(
        makeShift({ assigneeUserId: 'user-staff-1', startsAt: futureStart }),
        'user-staff-1',
        { nowMs: nowBeforeShift }
      ).allowed
    ).toBe(true);

    expect(
      canUserInitiateSwapForShift(
        makeShift({ assigneeUserId: 'user-staff-2', startsAt: futureStart }),
        'user-staff-1',
        { nowMs: nowBeforeShift }
      ).allowed
    ).toBe(false);

    expect(
      canUserInitiateSwapForShift(
        makeShift({ assigneeUserId: 'user-staff-1', startsAt: futureStart, isFixture: true }),
        'user-staff-1',
        { nowMs: nowBeforeShift }
      ).allowed
    ).toBe(false);

    expect(
      canUserInitiateSwapForShift(
        makeShift({
          assigneeUserId: 'user-staff-1',
          startsAt: futureStart,
          activeSwapStatus: 'PENDING_COLLEAGUE',
        }),
        'user-staff-1',
        { nowMs: nowBeforeShift }
      ).allowed
    ).toBe(false);

    expect(
      canUserInitiateSwapForShift(
        makeShift({ assigneeUserId: 'user-staff-1', startsAt: futureStart }),
        'user-staff-1',
        { nowMs: nowAfterStart }
      ).allowed
    ).toBe(false);
  });

  it('enforces colleague response, requester cancel, and Manager/Owner non-self decision permissions', () => {
    const colleaguePending = makeSwap({
      requesterUserId: 'user-staff-1',
      targetUserId: 'user-staff-2',
      status: 'PENDING_COLLEAGUE',
      shiftStartsAt: futureStart,
    });

    expect(canUserRespondToSwap(colleaguePending, 'user-staff-2', nowBeforeShift)).toBe(true);
    expect(canUserRespondToSwap(colleaguePending, 'user-staff-1', nowBeforeShift)).toBe(false);
    expect(canUserRespondToSwap(colleaguePending, 'user-manager-1', nowBeforeShift)).toBe(false);
    expect(canUserRespondToSwap(colleaguePending, 'user-staff-2', nowAfterStart)).toBe(false);

    expect(canUserCancelSwap(colleaguePending, 'user-staff-1', nowBeforeShift)).toBe(true);
    expect(canUserCancelSwap(colleaguePending, 'user-staff-2', nowBeforeShift)).toBe(false);

    const managerPending = makeSwap({
      requesterUserId: 'user-manager-1',
      targetUserId: 'user-staff-2',
      status: 'PENDING_MANAGER',
      shiftStartsAt: futureStart,
    });

    // Self-approval prohibited for requester OR target even if Owner/Manager
    expect(canUserDecideSwap(managerPending, 'user-manager-1', 'Manager', nowBeforeShift)).toBe(
      false
    );
    expect(
      canUserDecideSwap(
        { ...managerPending, requesterUserId: 'user-staff-1', targetUserId: 'user-owner-1' },
        'user-owner-1',
        'Owner',
        nowBeforeShift
      )
    ).toBe(false);

    // Staff cannot approve
    expect(canUserDecideSwap(managerPending, 'user-staff-1', 'Staff', nowBeforeShift)).toBe(false);

    // Uninvolved Owner or Manager CAN decide when PENDING_MANAGER and before start
    expect(canUserDecideSwap(managerPending, 'user-owner-1', 'Owner', nowBeforeShift)).toBe(true);
    expect(canUserDecideSwap(colleaguePending, 'user-owner-1', 'Owner', nowBeforeShift)).toBe(false);
    expect(canUserDecideSwap(managerPending, 'user-owner-1', 'Owner', nowAfterStart)).toBe(false);
  });

  it('filters eligible swap colleagues, detects no-eligible-approver risk, and filters UI buckets', () => {
    const eligibleForStaff = filterEligibleSwapColleagues(sampleMembers, 'user-staff-1');
    expect(eligibleForStaff.map((m) => m.userId)).toEqual([
      'user-owner-1',
      'user-manager-1',
      'user-staff-2',
    ]);

    // When requester is the ONLY manager/owner or requester + target consume all managers/owners:
    const twoManagerRoster = sampleMembers.filter(
      (m) => m.userId === 'user-owner-1' || m.userId === 'user-manager-1' || m.userId === 'user-staff-1'
    );
    expect(hasNoEligibleApproverRisk(twoManagerRoster, 'user-owner-1', 'user-manager-1')).toBe(
      true
    );
    expect(hasNoEligibleApproverRisk(twoManagerRoster, 'user-owner-1', 'user-staff-1')).toBe(
      false
    );

    const bucketSwaps = [
      makeSwap({ id: 's-col', status: 'PENDING_COLLEAGUE' }),
      makeSwap({ id: 's-mgr', status: 'PENDING_MANAGER' }),
      makeSwap({ id: 's-app', status: 'APPROVED' }),
      makeSwap({ id: 's-exp', status: 'EXPIRED' }),
    ];
    expect(filterSwapsByUiFilter(bucketSwaps, 'ALL').map((s) => s.id)).toEqual([
      's-col',
      's-mgr',
      's-app',
      's-exp',
    ]);
    expect(filterSwapsByUiFilter(bucketSwaps, 'OPEN').map((s) => s.id)).toEqual([
      's-col',
      's-mgr',
    ]);
    expect(filterSwapsByUiFilter(bucketSwaps, 'PENDING_COLLEAGUE').map((s) => s.id)).toEqual([
      's-col',
    ]);
    expect(filterSwapsByUiFilter(bucketSwaps, 'PENDING_MANAGER').map((s) => s.id)).toEqual([
      's-mgr',
    ]);
    expect(filterSwapsByUiFilter(bucketSwaps, 'RESOLVED').map((s) => s.id)).toEqual([
      's-app',
      's-exp',
    ]);
  });
});

describe('Shift Swaps: Deep Links & Navigation Stack Continuity', () => {
  it('parses and resolves rota://teams/<teamId>/swaps/<swapId> across auth, wrong-team, and signed-out states', () => {
    const parsedNative = parseDeepLink('rota://teams/team-abc/swaps/swap-999');
    expect(parsedNative).toEqual({
      kind: 'swap_detail',
      teamId: 'team-abc',
      swapId: 'swap-999',
    });

    const parsedWeb = parseDeepLink('https://rota.app/teams/team-abc/swaps/swap-999');
    expect(parsedWeb).toEqual({
      kind: 'swap_detail',
      teamId: 'team-abc',
      swapId: 'swap-999',
    });

    const resolvedSignedOut = resolveDeepLinkForSession(parsedNative!, {
      isAuthenticated: false,
      activeTeamId: null,
      activeRole: null,
    });
    expect(resolvedSignedOut.screen).toBe('signin');
    expect(resolvedSignedOut.requiresAuth).toBe(true);

    const resolvedMember = resolveDeepLinkForSession(parsedNative!, {
      isAuthenticated: true,
      activeTeamId: 'team-abc',
      activeRole: 'Staff',
    });
    expect(resolvedMember).toEqual({
      screen: 'swap_detail',
      teamId: 'team-abc',
      swapId: 'swap-999',
    });

    const resolvedWrongTeam = resolveDeepLinkForSession(parsedNative!, {
      isAuthenticated: true,
      activeTeamId: 'team-other',
      activeRole: 'Owner',
    });
    expect(resolvedWrongTeam).toEqual({
      screen: 'not_found',
      notFoundReason: 'no_access',
      notFoundContext: 'You do not have access to this team workspace resource.',
    });
  });

  it('builds valid WorkspaceStack routes for deep-linked swap_detail, request_swap, and back navigation', () => {
    expect(resolveWorkspaceResetRoutes('swap_detail', { swapId: 'swap-999' })).toEqual([
      { name: 'workspace_tabs', params: { screen: 'swaps' } },
      { name: 'swap_detail', params: { swapId: 'swap-999' } },
    ]);

    expect(resolveWorkspaceResetRoutes('request_swap', { shiftId: 'shift-55' })).toEqual([
      { name: 'workspace_tabs', params: { screen: 'schedule' } },
      { name: 'request_swap', params: { shiftId: 'shift-55' } },
    ]);

    const afterPushRequest = computeNavigateTo(
      {
        currentScreen: 'shift_detail',
        activeTab: 'schedule',
        history: ['schedule'],
        isAuthenticated: true,
      },
      'request_swap'
    );
    expect(afterPushRequest.currentScreen).toBe('request_swap');
    expect(afterPushRequest.history).toEqual(['schedule', 'shift_detail']);
    expect(computeGoBack(afterPushRequest).currentScreen).toBe('shift_detail');

    const afterPushDetail = computeNavigateTo(
      {
        currentScreen: 'swaps',
        activeTab: 'swaps',
        history: [],
        isAuthenticated: true,
      },
      'swap_detail'
    );
    expect(afterPushDetail.currentScreen).toBe('swap_detail');
    expect(afterPushDetail.history).toEqual(['swaps']);
    expect(computeGoBack(afterPushDetail).currentScreen).toBe('swaps');
  });

  it('wires swapId through AuthContext and AppNavigator so deep links survive post-auth replay', () => {
    const mobileSrcDir = path.resolve(__dirname, '..');
    const authCtxSource = fs.readFileSync(
      path.join(mobileSrcDir, 'context', 'AuthContext.tsx'),
      'utf8'
    );
    const navSource = fs.readFileSync(
      path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'),
      'utf8'
    );

    expect(authCtxSource).toContain('swapId: resolved.swapId');
    expect(authCtxSource).toContain('navigateToSwap');
    expect(authCtxSource).toContain('navigateToRequestSwap');
    expect(authCtxSource).toContain('pendingPostAuthUrlRef');
    expect(navSource).toContain('resolveWorkspaceResetRoutes(currentScreen, {');
    expect(navSource).toContain('swapId: routeTokens.swapId');
    expect(navSource).toContain('navParams.swapId = options.swapId');
  });
});

describe('Shift Swaps: Optimistic Updates, Rollback & Cache Invalidation', () => {
  it('optimistically inserts created swap, updates shift activeSwapStatus, and rolls back cleanly on error', () => {
    const queryClient = createAppQueryClient();
    const initialMine: SwapRequest[] = [makeSwap({ id: 'swap-existing', shiftId: 'shift-2' })];
    const initialShift = makeShift({ id: 'shift-1', activeSwapStatus: null });

    queryClient.setQueryData(queryKeys.swaps('team-1', 'mine'), initialMine);
    queryClient.setQueryData(['shifts', 'team-1', '2099-06-15'], [initialShift]);
    queryClient.setQueryData(['upcomingShifts', 'team-1'], [initialShift]);
    queryClient.setQueryData(queryKeys.shiftDetail('team-1', 'shift-1'), initialShift);

    const optimisticSwap = makeSwap({
      id: 'optimistic-swap-shift-1',
      shiftId: 'shift-1',
      status: 'PENDING_COLLEAGUE',
    });

    const snapshot = applyOptimisticSwapCreateToCache(queryClient, 'team-1', optimisticSwap);

    expect(
      queryClient.getQueryData<SwapRequest[]>(queryKeys.swaps('team-1', 'mine'))?.map((s) => s.id)
    ).toEqual(['optimistic-swap-shift-1', 'swap-existing']);
    expect(
      queryClient.getQueryData<Shift>(queryKeys.shiftDetail('team-1', 'shift-1'))?.activeSwapStatus
    ).toBe('PENDING_COLLEAGUE');
    expect(
      queryClient.getQueryData<Shift[]>(['upcomingShifts', 'team-1'])?.[0]?.activeSwapStatus
    ).toBe('PENDING_COLLEAGUE');
    expect(
      queryClient.getQueryData<SwapRequest>(
        queryKeys.swapDetail('team-1', 'optimistic-swap-shift-1')
      )?.id
    ).toBe('optimistic-swap-shift-1');

    rollbackSwapCacheSnapshot(queryClient, snapshot);

    expect(
      queryClient.getQueryData<SwapRequest[]>(queryKeys.swaps('team-1', 'mine'))?.map((s) => s.id)
    ).toEqual(['swap-existing']);
    expect(
      queryClient.getQueryData<Shift>(queryKeys.shiftDetail('team-1', 'shift-1'))?.activeSwapStatus
    ).toBeNull();
    expect(
      queryClient.getQueryData(queryKeys.swapDetail('team-1', 'optimistic-swap-shift-1'))
    ).toBeUndefined();
  });

  it('optimistically updates swap status & assignee on APPROVED and rolls back cleanly on failure', () => {
    const queryClient = createAppQueryClient();
    const pendingManagerSwap = makeSwap({
      id: 'swap-approve-1',
      shiftId: 'shift-1',
      requesterUserId: 'user-staff-1',
      requesterName: 'Ada Lovelace',
      targetUserId: 'user-staff-2',
      targetName: 'Grace Hopper',
      status: 'PENDING_MANAGER',
      version: 2,
    });
    const shift = makeShift({
      id: 'shift-1',
      assigneeUserId: 'user-staff-1',
      assigneeName: 'Ada Lovelace',
      activeSwapStatus: 'PENDING_MANAGER',
    });

    queryClient.setQueryData(queryKeys.swapDetail('team-1', 'swap-approve-1'), pendingManagerSwap);
    queryClient.setQueryData(queryKeys.swaps('team-1', 'review'), [pendingManagerSwap]);
    queryClient.setQueryData(queryKeys.shiftDetail('team-1', 'shift-1'), shift);

    const snapshot = applyOptimisticSwapMutationToCache(
      queryClient,
      pendingManagerSwap,
      'APPROVED',
      { decisionReason: 'Looks good' }
    );

    const updatedDetail = queryClient.getQueryData<SwapRequest>(
      queryKeys.swapDetail('team-1', 'swap-approve-1')
    );
    expect(updatedDetail?.status).toBe('APPROVED');
    expect(updatedDetail?.decisionReason).toBe('Looks good');

    const updatedShift = queryClient.getQueryData<Shift>(queryKeys.shiftDetail('team-1', 'shift-1'));
    expect(updatedShift?.activeSwapStatus).toBeNull();
    expect(updatedShift?.assigneeUserId).toBe('user-staff-2');
    expect(updatedShift?.assigneeName).toBe('Grace Hopper');

    rollbackSwapCacheSnapshot(queryClient, snapshot);

    const revertedDetail = queryClient.getQueryData<SwapRequest>(
      queryKeys.swapDetail('team-1', 'swap-approve-1')
    );
    expect(revertedDetail?.status).toBe('PENDING_MANAGER');
    expect(revertedDetail?.decisionReason).toBeNull();

    const revertedShift = queryClient.getQueryData<Shift>(queryKeys.shiftDetail('team-1', 'shift-1'));
    expect(revertedShift?.assigneeUserId).toBe('user-staff-1');
    expect(revertedShift?.activeSwapStatus).toBe('PENDING_MANAGER');
  });

  it('invalidates swaps, swap detail, shifts, upcomingShifts, activity, and shift detail queries together', async () => {
    const queryClient = createAppQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');

    await invalidateSwapRelatedQueries(queryClient, 'team-1', {
      swapId: 'swap-1',
      shiftId: 'shift-1',
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.swapsAll('team-1'),
      refetchType: 'all',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['shifts', 'team-1'],
      refetchType: 'all',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['upcomingShifts', 'team-1'],
      refetchType: 'all',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.activity('team-1'),
      refetchType: 'all',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.swapDetail('team-1', 'swap-1'),
      refetchType: 'all',
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: queryKeys.shiftDetail('team-1', 'shift-1'),
      refetchType: 'all',
    });
  });

  it('reconciles temporary optimistic swap ID and cleans up synthetic cache entries on server response', () => {
    const queryClient = createAppQueryClient();
    const optimisticSwap = makeSwap({ id: 'optimistic-temp-id', version: 1 });
    const realSwap = makeSwap({ id: 'swap-server-real-id', version: 1 });

    queryClient.setQueryData(
      queryKeys.swapDetail('team-1', 'optimistic-temp-id'),
      optimisticSwap
    );
    queryClient.setQueryData(
      queryKeys.swaps('team-1', 'mine'),
      [optimisticSwap]
    );

    reconcileOptimisticSwapInCache(
      queryClient,
      'team-1',
      'optimistic-temp-id',
      realSwap
    );

    expect(
      queryClient.getQueryData(queryKeys.swapDetail('team-1', 'optimistic-temp-id'))
    ).toBeUndefined();
    expect(
      queryClient.getQueryData<SwapRequest>(
        queryKeys.swapDetail('team-1', 'swap-server-real-id')
      )?.id
    ).toBe('swap-server-real-id');
    expect(
      queryClient.getQueryData<SwapRequest[]>(
        queryKeys.swaps('team-1', 'mine')
      )?.map((s) => s.id)
    ).toEqual(['swap-server-real-id']);
  });
});

describe('Shift Swaps: Mobile Screen & Design System Contracts', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');

  it('verifies AppNavigator replaces swap placeholders and ShiftDetailScreen drops Phase 4 notice', () => {
    const navSource = fs.readFileSync(
      path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'),
      'utf8'
    );
    expect(navSource).not.toContain('SwapsPlaceholderTab');
    expect(navSource).not.toContain('PlaceholderScreen');
    expect(navSource).toContain('<WorkspaceTab.Screen name="swaps" component={SwapsScreen}');
    expect(navSource).toContain(
      '<WorkspaceStack.Screen name="request_swap" component={RequestSwapScreen}'
    );
    expect(navSource).toContain(
      '<WorkspaceStack.Screen name="swap_detail" component={SwapDetailScreen}'
    );

    const shiftDetailSource = fs.readFileSync(
      path.join(mobileSrcDir, 'screens', 'ShiftDetailScreen.tsx'),
      'utf8'
    );
    expect(shiftDetailSource).not.toContain('Phase 4 \u2014 Shift Swaps Pending');
    expect(shiftDetailSource).toContain('canUserInitiateSwapForShift');
    expect(shiftDetailSource).toContain('navigateToRequestSwap');
    expect(shiftDetailSource).toContain('navigateToSwap');
  });

  it('verifies SwapsScreen, RequestSwapScreen, and SwapDetailScreen honor Rota UI, security & resilience contracts', () => {
    const screenNames = ['SwapsScreen.tsx', 'RequestSwapScreen.tsx', 'SwapDetailScreen.tsx'];

    for (const fileName of screenNames) {
      const src = fs.readFileSync(path.join(mobileSrcDir, 'screens', fileName), 'utf8');
      expect(src).toContain('useTheme');
      expect(src).toContain('OfflineBanner');
      expect(src).toContain('RestrictedBanner');
      expect(src).toContain('ErrorBanner');
      expect(src).toContain('MAX_CONTENT_WIDTH');
      expect(src).not.toContain('AsyncStorage');
      expect(src).not.toContain('localStorage');
      expect(src).not.toContain('SecureStore');
    }

    // Request and detail screens render direct numeric dates and times with tabular numerals
    const detailSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'SwapDetailScreen.tsx'), 'utf8');
    const requestSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'RequestSwapScreen.tsx'), 'utf8');
    expect(detailSrc).toContain('tabular-nums');
    expect(requestSrc).toContain('tabular-nums');

    // SwapsScreen delegates card-level numeric time formatting to SwapRequestCard & typography.numeralMd
    const cardSrc = fs.readFileSync(
      path.join(mobileSrcDir, 'components', 'ui', 'SwapRequestCard.tsx'),
      'utf8'
    );
    expect(cardSrc).toContain('typography.numeralMd');
    expect(typography.numeralMd.fontVariant).toContain('tabular-nums');

    const swapsSource = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'SwapsScreen.tsx'), 'utf8');
    expect(swapsSource).toContain('FlashList');
    expect(swapsSource).toContain('SwapRequestCard');
    expect(swapsSource).toContain('SegmentedControl');
    expect(swapsSource).toContain('ListSkeleton');
    expect(swapsSource).toContain('EmptyState');
    expect(swapsSource).toContain('ConfirmModal');

    const requestSource = fs.readFileSync(
      path.join(mobileSrcDir, 'screens', 'RequestSwapScreen.tsx'),
      'utf8'
    );
    expect(requestSource).toContain('submissionLockRef');
    expect(requestSource).toContain('idempotencyIntentRef');
    expect(requestSource).toContain('applyOptimisticSwapCreateToCache');
    expect(requestSource).toContain('rollbackSwapCacheSnapshot');
    expect(requestSource).toContain('hasNoEligibleApproverRisk');
    // Redesign Phase 8: colleagues are shared RadioRow items, which carry the radio role.
    expect(requestSource).toContain('<RadioRow');
    const radioSource = fs.readFileSync(path.join(mobileSrcDir, 'components', 'ui', 'RadioCard.tsx'), 'utf8');
    expect(radioSource).toContain('accessibilityRole="radio"');
    expect(requestSource).toContain('strings.swaps.takeoverExplainerBody');

    const detailSource = fs.readFileSync(
      path.join(mobileSrcDir, 'screens', 'SwapDetailScreen.tsx'),
      'utf8'
    );
    expect(detailSource).toContain('ConfirmModal');
    expect(detailSource).toContain('canUserRespondToSwap');
    expect(detailSource).toContain('canUserCancelSwap');
    expect(detailSource).toContain('canUserDecideSwap');
    expect(detailSource).toContain('selfApprovalNotice');
    expect(detailSource).toContain('applyOptimisticSwapMutationToCache');
    expect(detailSource).toContain('rollbackSwapCacheSnapshot');
  });
});
