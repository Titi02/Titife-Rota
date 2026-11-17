/**
 * Rota Mobile — Activity Feed Unit, Integration & Contract Tests (Stage ACT-2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5 (FR-054 to FR-068), Section 10.4 & Section 12
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerSessionRefreshDelegate } from '../services/apiClient';
import {
  ActivityItem,
  ActivityType,
  deduplicateActivityItems,
  fetchActivityFeed,
  formatActivityApiErrorMessage,
  normalizeActivityItem,
} from '../services/activityApi';
import { createAppQueryClient, queryKeys } from '../state/queryClient';
import { strings } from '../strings/en';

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

function makeMockActivityItem(overrides: Partial<ActivityItem> = {}): ActivityItem {
  return {
    id: 'activity-1',
    teamId: 'team-1',
    type: 'SHIFT_CREATED',
    actor: {
      userId: 'user-mgr-1',
      name: 'Sarah Connor',
    },
    shiftId: 'shift-101',
    swapRequestId: null,
    swapId: null,
    summary: {
      title: 'Morning Shift',
      assigneeName: 'John Doe',
    },
    createdAt: '2026-11-13T08:00:00.000Z',
    ...overrides,
  };
}

describe('Stage ACT-2: Mobile Activity Feed API Client Contracts', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    registerSessionRefreshDelegate({
      getAccessToken: () => 'test-bearer-token',
      getRefreshToken: () => 'test-refresh-token',
      getDeviceId: async () => 'device-mobile-test',
      onTokensRefreshed: async () => {},
      onSessionInvalidated: async () => {},
    });
  });

  afterEach(() => {
    registerSessionRefreshDelegate(null);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('1. Input Validation & Request Formation', () => {
    it('rejects empty or whitespace teamId with INVALID_TEAM_ID without dispatching fetch', async () => {
      const res1 = await fetchActivityFeed('');
      expect(res1.success).toBe(false);
      expect(res1.error?.code).toBe('INVALID_TEAM_ID');
      expect(fetchMock).not.toHaveBeenCalled();

      const res2 = await fetchActivityFeed('   ');
      expect(res2.success).toBe(false);
      expect(res2.error?.code).toBe('INVALID_TEAM_ID');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('dispatches GET /v1/teams/:teamId/activity with auth header and default parameters', async () => {
      fetchMock.mockResolvedValueOnce(
        createJsonResponse(200, {
          items: [makeMockActivityItem()],
          nextCursor: null,
          hasMore: false,
        })
      );

      const res = await fetchActivityFeed('team-alpha');
      expect(res.success).toBe(true);
      expect(res.data?.items).toHaveLength(1);
      expect(res.data?.items[0].id).toBe('activity-1');
      expect(res.data?.hasMore).toBe(false);
      expect(res.data?.nextCursor).toBeNull();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toMatch(/\/v1\/teams\/team-alpha\/activity$/);
      expect(init.method).toBe('GET');
      expect((init.headers as Record<string, string>)['Authorization']).toBe(
        'Bearer test-bearer-token'
      );
    });

    it('encodes special characters in teamId and serializes limit and cursor params', async () => {
      fetchMock.mockResolvedValueOnce(
        createJsonResponse(200, {
          items: [],
          nextCursor: 'next-page-cursor-token',
          hasMore: true,
        })
      );

      const teamWithSpecialChars = 'team/special+chars';
      const res = await fetchActivityFeed(teamWithSpecialChars, {
        limit: 30,
        cursor: 'cursor-12345',
      });

      expect(res.success).toBe(true);
      expect(res.data?.hasMore).toBe(true);
      expect(res.data?.nextCursor).toBe('next-page-cursor-token');

      const [url] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toContain(encodeURIComponent(teamWithSpecialChars));
      expect(url).toContain('limit=30');
      expect(url).toContain('cursor=cursor-12345');
    });
  });

  describe('2. Normalization & Response Transformation', () => {
    it('normalizes raw activity items with nested actor objects', () => {
      const raw = {
        id: 'act-10',
        teamId: 'team-1',
        type: 'SWAP_REQUESTED',
        actor: {
          userId: 'user-77',
          name: 'Ada Lovelace',
        },
        shiftId: 'shift-1',
        swapRequestId: 'swap-99',
        summary: {
          targetName: 'Grace Hopper',
        },
        createdAt: '2026-11-13T09:00:00.000Z',
      };

      const normalized = normalizeActivityItem(raw, 'team-1');
      expect(normalized.id).toBe('act-10');
      expect(normalized.type).toBe('SWAP_REQUESTED');
      expect(normalized.actor.userId).toBe('user-77');
      expect(normalized.actor.name).toBe('Ada Lovelace');
      expect(normalized.shiftId).toBe('shift-1');
      expect(normalized.swapRequestId).toBe('swap-99');
      expect(normalized.swapId).toBe('swap-99');
      expect(normalized.summary).toEqual({ targetName: 'Grace Hopper' });
    });

    it('falls back gracefully when actor is flat or missing in raw response', () => {
      const raw = {
        id: 'act-11',
        actorUserId: 'user-fallback',
        actorName: 'Fallback User',
        type: 'SHIFT_DELETED',
      };

      const normalized = normalizeActivityItem(raw, 'team-fallback');
      expect(normalized.id).toBe('act-11');
      expect(normalized.teamId).toBe('team-fallback');
      expect(normalized.type).toBe('SHIFT_DELETED');
      expect(normalized.actor.userId).toBe('user-fallback');
      expect(normalized.actor.name).toBe('Fallback User');
      expect(normalized.shiftId).toBeNull();
      expect(normalized.swapRequestId).toBeNull();
      expect(normalized.summary).toEqual({});
      expect(typeof normalized.createdAt).toBe('string');
    });
  });

  describe('3. Error Handling & Localized Error Messages', () => {
    it('handles backend error responses and propagates structured error code', async () => {
      fetchMock.mockResolvedValueOnce(
        createJsonResponse(400, {
          error: {
            code: 'INVALID_CURSOR',
            message: 'Opaque cursor is malformed or invalid.',
          },
        })
      );

      const res = await fetchActivityFeed('team-1', { cursor: 'bad-cursor' });
      expect(res.success).toBe(false);
      expect(res.error?.code).toBe('INVALID_CURSOR');
    });

    it('formats user-facing messages for standard error codes via formatActivityApiErrorMessage', () => {
      expect(formatActivityApiErrorMessage({ code: 'INVALID_CURSOR' })).toBe(
        'The feed cursor has expired. Pull down to refresh the latest activity.'
      );

      expect(formatActivityApiErrorMessage({ code: 'TEAM_NOT_FOUND' })).toBe(
        'You do not have access to view this team activity.'
      );

      expect(formatActivityApiErrorMessage({ code: 'FORBIDDEN' })).toBe(
        'You do not have access to view this team activity.'
      );

      expect(formatActivityApiErrorMessage({ code: 'DATABASE_UNAVAILABLE' })).toBe(
        'Team activity is temporarily unavailable. Please try again shortly.'
      );

      expect(formatActivityApiErrorMessage({ code: 'SHARD_UNAVAILABLE' })).toBe(
        'Team activity is temporarily unavailable. Please try again shortly.'
      );

      expect(
        formatActivityApiErrorMessage({ code: 'RATE_LIMITED', retryAfterSeconds: 45 })
      ).toBe('Too many requests. Try again in 45 seconds.');

      expect(formatActivityApiErrorMessage({ code: 'TOO_MANY_REQUESTS' })).toBe(
        'Too many requests. Please wait a moment and try again.'
      );

      expect(formatActivityApiErrorMessage({ code: 'NETWORK_ERROR' })).toBe(
        'Connection lost. Showing cached activity if available.'
      );

      expect(formatActivityApiErrorMessage({ code: 'CUSTOM', message: 'Custom failure' })).toBe(
        'Custom failure'
      );

      expect(formatActivityApiErrorMessage(null)).toBe(strings.activity.loadErrorMessage);
    });
  });
});

describe('Stage ACT-2: Duplicate Prevention & Deduplication Logic', () => {
  it('deduplicates items by ID across pagination pages (PRD FR-055 Item 47)', () => {
    const page1 = [
      makeMockActivityItem({ id: 'act-1' }),
      makeMockActivityItem({ id: 'act-2' }),
      makeMockActivityItem({ id: 'act-3' }),
    ];

    const page2 = [
      makeMockActivityItem({ id: 'act-3' }), // duplicate from page 1 boundary
      makeMockActivityItem({ id: 'act-4' }),
      makeMockActivityItem({ id: 'act-5' }),
    ];

    const combined = [...page1, ...page2];
    const deduplicated = deduplicateActivityItems(combined);

    expect(deduplicated).toHaveLength(5);
    expect(deduplicated.map((i) => i.id)).toEqual([
      'act-1',
      'act-2',
      'act-3',
      'act-4',
      'act-5',
    ]);
  });

  it('skips invalid items without id and preserves order of first occurrence', () => {
    const items = [
      makeMockActivityItem({ id: 'act-a' }),
      null as unknown as ActivityItem,
      makeMockActivityItem({ id: '' }),
      makeMockActivityItem({ id: 'act-b' }),
      makeMockActivityItem({ id: 'act-a' }),
    ];

    const result = deduplicateActivityItems(items);
    expect(result).toHaveLength(2);
    expect(result.map((i) => i.id)).toEqual(['act-a', 'act-b']);
  });

  it('returns empty array when provided empty array', () => {
    expect(deduplicateActivityItems([])).toEqual([]);
  });
});

describe('Stage ACT-2: TanStack Query Keys & Cross-Team Isolation', () => {
  it('defines queryKeys.activity scoped to teamId', () => {
    const keyTeam1 = queryKeys.activity('team-001');
    const keyTeam2 = queryKeys.activity('team-002');

    expect(keyTeam1).toEqual(['activity', 'team-001']);
    expect(keyTeam2).toEqual(['activity', 'team-002']);
    expect(keyTeam1).not.toEqual(keyTeam2);
  });

  it('preserves query cache isolation across team switches in createAppQueryClient', () => {
    const queryClient = createAppQueryClient();

    const team1Data = [makeMockActivityItem({ id: 'team1-act-1', teamId: 'team-1' })];
    const team2Data = [makeMockActivityItem({ id: 'team2-act-1', teamId: 'team-2' })];

    queryClient.setQueryData(queryKeys.activity('team-1'), {
      pages: [{ items: team1Data, nextCursor: null, hasMore: false }],
      pageParams: [undefined],
    });

    queryClient.setQueryData(queryKeys.activity('team-2'), {
      pages: [{ items: team2Data, nextCursor: null, hasMore: false }],
      pageParams: [undefined],
    });

    const cached1 = queryClient.getQueryData<{
      pages: Array<{ items: ActivityItem[] }>;
    }>(queryKeys.activity('team-1'));
    const cached2 = queryClient.getQueryData<{
      pages: Array<{ items: ActivityItem[] }>;
    }>(queryKeys.activity('team-2'));

    expect(cached1?.pages[0].items[0].id).toBe('team1-act-1');
    expect(cached2?.pages[0].items[0].id).toBe('team2-act-1');
    expect(cached1?.pages[0].items[0].teamId).toBe('team-1');
    expect(cached2?.pages[0].items[0].teamId).toBe('team-2');
  });
});

describe('Stage ACT-2: Canonical Activity Types & Presentation Coverage', () => {
  const canonicalTypes: ActivityType[] = [
    'SHIFT_CREATED',
    'SHIFT_UPDATED',
    'SHIFT_DELETED',
    'SWAP_REQUESTED',
    'SWAP_ACCEPTED',
    'SWAP_DECLINED',
    'SWAP_APPROVED',
    'SWAP_REJECTED',
    'SWAP_CANCELLED',
    'SWAP_EXPIRED',
  ];

  it('defines localized action descriptions for all 10 canonical activity types in strings.activity.types', () => {
    expect(strings.activity.types.shiftCreated).toBeDefined();
    expect(strings.activity.types.shiftUpdated).toBeDefined();
    expect(strings.activity.types.shiftDeleted).toBeDefined();
    expect(strings.activity.types.swapRequested).toBeDefined();
    expect(strings.activity.types.swapAccepted).toBeDefined();
    expect(strings.activity.types.swapDeclined).toBeDefined();
    expect(strings.activity.types.swapApproved).toBeDefined();
    expect(strings.activity.types.swapRejected).toBeDefined();
    expect(strings.activity.types.swapCancelled).toBeDefined();
    expect(strings.activity.types.swapExpired).toBeDefined();
  });

  it('normalizes each canonical activity type without dropping or altering its type discriminator', () => {
    for (const type of canonicalTypes) {
      const raw = {
        id: `act-${type}`,
        type,
        actor: { userId: 'u1', name: 'User 1' },
      };
      const normalized = normalizeActivityItem(raw, 'test-team');
      expect(normalized.type).toBe(type);
    }
  });
});

describe('Stage ACT-2: Mobile Screen & Component Hygiene Contracts', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');

  it('verifies AppNavigator replaces ActivityPlaceholderTab with functional ActivityScreen', () => {
    const navSource = fs.readFileSync(
      path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'),
      'utf8'
    );

    expect(navSource).not.toContain('ActivityPlaceholderTab');
    expect(navSource).toContain(
      '<WorkspaceTab.Screen name="activity" component={ActivityScreen} />'
    );
    expect(navSource).toContain("import { ActivityScreen } from '../screens/ActivityScreen';");
  });

  it('verifies ActivityScreen honors Rota UI, architecture, and security rules', () => {
    const screenSource = fs.readFileSync(
      path.join(mobileSrcDir, 'screens', 'ActivityScreen.tsx'),
      'utf8'
    );

    // Architectural hooks & design tokens
    expect(screenSource).toContain('useTheme');
    expect(screenSource).toContain('useAuth');
    expect(screenSource).toContain('useNetworkStatus');
    expect(screenSource).toContain('useInfiniteQuery');
    expect(screenSource).toContain('queryKeys.activity(teamId)');
    expect(screenSource).toContain('FlashList');
    expect(screenSource).toContain('ActivityItemCard');
    expect(screenSource).toContain('ListSkeleton');
    expect(screenSource).toContain('EmptyState');
    expect(screenSource).toContain('OfflineBanner');
    expect(screenSource).toContain('RestrictedBanner');
    expect(screenSource).toContain('ScreenHeader');
    expect(screenSource).toContain('MAX_CONTENT_WIDTH');

    // Duplicate request protection on scroll
    expect(screenSource).toContain('hasNextPage && !isFetchingNextPage');
    expect(screenSource).toContain('deduplicateActivityItems');

    // Pull-to-refresh
    expect(screenSource).toContain('RefreshControl');
    expect(screenSource).toContain('resetQueries');

    // Strict zero client secrets & zero unapproved storage
    expect(screenSource).not.toContain('AsyncStorage');
    expect(screenSource).not.toContain('localStorage');
    expect(screenSource).not.toContain('SecureStore');
  });

  it('verifies ActivityItemCard honors design system, tabular-nums, and accessibility contracts', () => {
    const cardSource = fs.readFileSync(
      path.join(mobileSrcDir, 'components', 'ui', 'ActivityItemCard.tsx'),
      'utf8'
    );

    // Tabular numerals for relative timestamps
    expect(cardSource).toContain('tabular-nums');

    // Screen reader accessibility
    expect(cardSource).toContain('accessible={true}');
    expect(cardSource).toContain('accessibilityRole="text"');
    expect(cardSource).toContain('accessibilityLabel={accessibilityAnnouncement}');

    // Icons & badges for activity states
    expect(cardSource).toContain('StatusBadge');
    expect(cardSource).toContain('Calendar');
    expect(cardSource).toContain('Edit2');
    expect(cardSource).toContain('Trash2');
    expect(cardSource).toContain('ArrowLeftRight');
    expect(cardSource).toContain('CheckCircle2');
    expect(cardSource).toContain('XCircle');
    expect(cardSource).toContain('AlertCircle');
    expect(cardSource).toContain('Clock');

    // Zero forbidden client-side storage
    expect(cardSource).not.toContain('AsyncStorage');
    expect(cardSource).not.toContain('localStorage');
    expect(cardSource).not.toContain('SecureStore');
  });
});
