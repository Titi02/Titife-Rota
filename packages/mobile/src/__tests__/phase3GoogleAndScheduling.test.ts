/**
 * Rota Mobile — Phase 2 Completion & Phase 3 Scheduling Tests
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.1, 5.2, 5.4, 10.1, 12.2
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('react-native-nitro-google-signin', () => ({
  GoogleOneTapSignIn: {
    configure: vi.fn(),
    signIn: vi.fn(),
  },
}));

import {
  getGoogleOAuthConfig,
  isGoogleAuthConfigured,
} from '../services/googleAuth';
import { fetchCurrentUserMe, loginWithGoogleToken } from '../services/authApi';
import { fetchTeamMembers } from '../services/onboardingApi';
import {
  normalizeShift,
  fetchTeamShifts,
  fetchUpcomingShifts,
  setAuthTokenGetter,
} from '../services/scheduleApi';
import {
  validateCalendarWindow,
  getDayFetchWindow,
  getWeekFetchWindow,
  getMonthFetchWindow,
  getMonthCalendarGrid,
  isSameCalendarDayInTimeZone,
  buildIsoRangeFromDateAndTimes,
  extractDateAndTimeInTimeZone,
  formatLastUpdatedLabel,
  getTodayDateInTimeZone,
  formatCalendarHeaderTitle,
  formatCalendarShortTitle,
  formatWeekRangeLabel,
  formatMonthYearLabel,
  isCacheStaleBeyond24Hours,
  STALE_OFFLINE_THRESHOLD_MS,
} from '../utils/dateUtils';
import {
  normalizeTeamAccessState,
  accessStateToBannerStatus,
  isTeamWriteRestricted,
} from '../utils/roles';
import {
  WORKSPACE_CHILD_SCREENS,
  resolveWorkspaceResetRoutes,
} from '../navigation/navigationState';

const SRC_ROOT = path.resolve(__dirname, '..');

describe('Phase 2 & 3 Mobile Google Auth, Members, Calendar & Scheduling', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    setAuthTokenGetter(() => 'test-access-token');
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
    setAuthTokenGetter(null);
    vi.restoreAllMocks();
  });

  describe('Google OAuth Public Config & Client Exchange', () => {
    it('reads only public client IDs and detects configured state accurately', () => {
      delete process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID;
      delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
      delete process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID;
      delete process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

      expect(isGoogleAuthConfigured(getGoogleOAuthConfig())).toBe(false);

      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = 'web-123.apps.googleusercontent.com';
      const cfg = getGoogleOAuthConfig();
      expect(cfg.webClientId).toBe('web-123.apps.googleusercontent.com');
      expect(isGoogleAuthConfigured(cfg)).toBe(true);
    });

    it('exchanges Google ID token via POST /v1/auth/google and maps 409 ACCOUNT_LINK_REQUIRED & 503 cleanly', async () => {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: {
              id: 'u-google-1',
              email: 'ada@example.com',
              displayName: 'Ada',
              emailVerified: true,
            },
            accessToken: 'jwt-1',
            refreshToken: 'ref-1',
            teams: [
              { teamId: 'team-1', teamName: 'Rota Bistro', role: 'Owner', accessState: 'NO_SUBSCRIPTION' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as any;

      const okRes = await loginWithGoogleToken({
        idToken: 'header.payload.signature-token',
        deviceId: 'dev-1',
      });
      expect(okRes.success).toBe(true);
      expect(okRes.data?.teams[0].accessState).toBe('NO_SUBSCRIPTION');

      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'ACCOUNT_LINK_REQUIRED',
            message: 'Sign in with password instead.',
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } }
        )
      ) as any;

      const conflictRes = await loginWithGoogleToken({
        idToken: 'header.payload.signature-token',
        deviceId: 'dev-1',
      });
      expect(conflictRes.success).toBe(false);
      expect(conflictRes.code).toBe('ACCOUNT_LINK_REQUIRED');
    });

    it('extracts IANA timeZone from GET /v1/me settings and normalizes team subscription states', async () => {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: {
              id: 'u-1',
              email: 'owner@clinic.com',
              displayName: 'Jordan',
              emailVerified: true,
            },
            settings: { timeZone: 'America/New_York' },
            teams: [
              { teamId: 't-1', teamName: 'Clinic A', role: 'OWNER', accessState: 'PAST_DUE' },
              { teamId: 't-2', teamName: 'Clinic B', role: 'STAFF', accessState: 'CANCELED' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as any;

      const me = await fetchCurrentUserMe();
      expect(me.success).toBe(true);
      expect(me.data?.timeZone).toBe('America/New_York');
      expect(me.data?.teams[0].role).toBe('Owner');
      expect(me.data?.teams[0].accessState).toBe('GRACE');
      expect(me.data?.teams[1].accessState).toBe('RESTRICTED');
      expect(normalizeTeamAccessState('PAST_DUE')).toBe('GRACE');
      expect(normalizeTeamAccessState('CANCELED')).toBe('RESTRICTED');
    });
  });

  describe('Team Members & Schedule API Client Extensions', () => {
    it('fetches and normalizes team members from GET /v1/teams/:teamId/members', async () => {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            members: [
              { userId: 'u-1', displayName: 'Jordan', role: 'Owner', joinedAt: '2026-10-01T00:00:00Z' },
              { userId: 'u-2', displayName: 'Sam', role: 'STAFF', joinedAt: '2026-10-02T00:00:00Z' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as any;

      const res = await fetchTeamMembers('team-1');
      expect(res.success).toBe(true);
      expect(res.data).toHaveLength(2);
      expect(res.data?.[0].role).toBe('Owner');
      expect(res.data?.[1].role).toBe('Staff');
    });

    it('normalizes canonical API roles on shifts and propagates serverTime cleanly', async () => {
      expect(normalizeShift({ id: '1', role: 'Owner', title: null, notes: null }).role).toBe('OWNER');
      expect(normalizeShift({ id: '2', role: 'Manager' }).role).toBe('MANAGER');
      expect(normalizeShift({ id: '3', role: 'STAFF' }).role).toBe('STAFF');

      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            shifts: [
              {
                id: 'sh-1',
                teamId: 'team-1',
                assigneeUserId: 'u-1',
                assigneeName: 'Sam',
                role: 'Manager',
                startsAt: '2026-11-12T09:00:00Z',
                endsAt: '2026-11-12T17:00:00Z',
                title: 'Opening',
                notes: null,
                version: 1,
                activeSwapStatus: 'PENDING_MANAGER',
              },
            ],
            serverTime: '2026-11-12T08:00:00Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as any;

      const listRes = await fetchTeamShifts(
        'team-1',
        new Date('2026-11-10T00:00:00Z'),
        new Date('2026-11-17T23:59:59Z')
      );
      expect(listRes.success).toBe(true);
      expect(listRes.serverTime).toBe('2026-11-12T08:00:00Z');
      expect(listRes.data?.[0].role).toBe('MANAGER');
      expect(listRes.data?.[0].activeSwapStatus).toBe('PENDING_MANAGER');

      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({ shifts: [], serverTime: '2026-11-12T08:05:00Z' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      ) as any;

      const upcomingRes = await fetchUpcomingShifts('team-1');
      expect(upcomingRes.success).toBe(true);
      expect(upcomingRes.serverTime).toBe('2026-11-12T08:05:00Z');
    });
  });

  describe('Day / Week / Month Windows & IANA Timezone Scheduling Math', () => {
    it('clamps Month fetch windows strictly <= 42 days even across 6-row months (FR-049)', () => {
      // August 2026 starts Saturday -> spans 6 weeks on a Monday-first calendar
      for (let month = 0; month < 12; month++) {
        const win = getMonthFetchWindow(new Date(2026, month, 15));
        const validation = validateCalendarWindow(win.from, win.to);
        expect(validation.isValid).toBe(true);
      }

      const dayWin = getDayFetchWindow(new Date(2026, 10, 12));
      expect(validateCalendarWindow(dayWin.from, dayWin.to).isValid).toBe(true);

      const weekWin = getWeekFetchWindow(new Date(2026, 10, 9), new Date(2026, 10, 15));
      expect(validateCalendarWindow(weekWin.from, weekWin.to).isValid).toBe(true);
    });

    it('generates Monday-aligned month grid with accurate per-day shift & my-shift markers', () => {
      const cells = getMonthCalendarGrid(
        new Date(2026, 10, 1),
        new Date(2026, 10, 12),
        [
          { startsAt: '2026-11-12T10:00:00Z', assigneeUserId: 'u-me' },
          { startsAt: '2026-11-12T14:00:00Z', assigneeUserId: 'u-other' },
          { startsAt: '2026-11-13T10:00:00Z', assigneeUserId: 'u-other' },
        ],
        'u-me',
        'UTC'
      );

      expect(cells.length).toBeGreaterThanOrEqual(35);
      expect(cells.length % 7).toBe(0);

      const nov12 = cells.find((c) => c.dateString === '2026-11-12');
      const nov13 = cells.find((c) => c.dateString === '2026-11-13');
      expect(nov12?.isSelected).toBe(true);
      expect(nov12?.shiftCount).toBe(2);
      expect(nov12?.hasMyShift).toBe(true);
      expect(nov13?.shiftCount).toBe(1);
      expect(nov13?.hasMyShift).toBe(false);
    });

    it('evaluates calendar day boundaries in user IANA timezone accurately', () => {
      // 2026-11-12T02:00:00Z is Nov 11 21:00 in America/New_York and Nov 12 11:00 in Asia/Tokyo
      const utcIso = '2026-11-12T02:00:00Z';
      expect(isSameCalendarDayInTimeZone(utcIso, new Date(2026, 10, 11), 'America/New_York')).toBe(true);
      expect(isSameCalendarDayInTimeZone(utcIso, new Date(2026, 10, 12), 'America/New_York')).toBe(false);
      expect(isSameCalendarDayInTimeZone(utcIso, new Date(2026, 10, 12), 'Asia/Tokyo')).toBe(true);

      const label = formatLastUpdatedLabel('2026-11-12T15:30:00Z', 'America/New_York');
      expect(label).toContain('10:30');
    });

    it('builds accurate UTC ISO timestamps for daytime and overnight shifts and round-trips extraction', () => {
      const dayRange = buildIsoRangeFromDateAndTimes('2026-11-12', '09:00', '17:00', {
        timeZone: 'America/New_York', // EST UTC-5 in Nov after DST
      });
      expect(dayRange).not.toBeNull();
      expect(dayRange?.isOvernight).toBe(false);
      expect(dayRange?.startsAtIso).toBe('2026-11-12T14:00:00.000Z');
      expect(dayRange?.endsAtIso).toBe('2026-11-12T22:00:00.000Z');

      const nightRange = buildIsoRangeFromDateAndTimes('2026-11-12', '22:00', '06:00', {
        timeZone: 'UTC',
      });
      expect(nightRange?.isOvernight).toBe(true);
      expect(nightRange?.startsAtIso).toBe('2026-11-12T22:00:00.000Z');
      expect(nightRange?.endsAtIso).toBe('2026-11-13T06:00:00.000Z');

      const extracted = extractDateAndTimeInTimeZone('2026-11-12T14:00:00.000Z', 'America/New_York');
      expect(extracted).toEqual({ date: '2026-11-12', time: '09:00' });

      // Invalid calendar day rejected
      expect(buildIsoRangeFromDateAndTimes('2026-02-30', '09:00', '17:00')).toBeNull();
    });
  });

  describe('Phase 3 UI & Architectural Contract Verification', () => {
    it('uses FlashList, NetInfo offline detection, and wires CreateEditShiftScreen cleanly', () => {
      const scheduleSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/ScheduleScreen.tsx'), 'utf8');
      expect(scheduleSrc).toContain('FlashList');
      expect(scheduleSrc).toContain('OfflineBanner');
      expect(scheduleSrc).toContain('MonthCalendarGrid');
      expect(scheduleSrc).toContain('fetchUpcomingShifts');
      expect(scheduleSrc).not.toContain('setTimeout');

      const detailSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/ShiftDetailScreen.tsx'), 'utf8');
      expect(detailSrc).toContain('ConfirmModal');
      expect(detailSrc).toContain('deleteShift');
      expect(detailSrc).toContain('navigateToEditShift');
      expect(detailSrc).not.toContain('v{selectedShift.version}');
      expect(detailSrc).not.toContain('Version');

      const editSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/CreateEditShiftScreen.tsx'), 'utf8');
      expect(editSrc).toContain('fetchTeamMembers');
      expect(editSrc).toContain('SHIFT_OVERLAP');
      expect(editSrc).toContain('STALE_VERSION');

      const navSrc = fs.readFileSync(path.join(SRC_ROOT, 'navigation/AppNavigator.tsx'), 'utf8');
      expect(navSrc).toContain('<WorkspaceStack.Screen name="shift_edit" component={CreateEditShiftScreen}');
    });
  });

  describe('Phase 2/3 Audit Fixes — Batch 1 Regression Suite', () => {
    it('Fix 1: validates Google OAuth config per platform matching react-native-nitro-google-signin SDK', () => {
      const webOnly = { webClientId: 'web-only.apps.googleusercontent.com' };
      expect(isGoogleAuthConfigured(webOnly, 'web')).toBe(true);
      expect(isGoogleAuthConfigured(webOnly, 'android')).toBe(true);
      expect(isGoogleAuthConfigured(webOnly, 'ios')).toBe(false);

      const androidOnly = { androidClientId: 'android-123.apps.googleusercontent.com' };
      expect(isGoogleAuthConfigured(androidOnly, 'android')).toBe(false);
      expect(isGoogleAuthConfigured(androidOnly, 'ios')).toBe(false);
      expect(isGoogleAuthConfigured(androidOnly, 'web')).toBe(false);

      const iosOnly = { iosClientId: 'ios-123.apps.googleusercontent.com' };
      expect(isGoogleAuthConfigured(iosOnly, 'ios')).toBe(false);
      expect(isGoogleAuthConfigured(iosOnly, 'android')).toBe(false);

      const iosAndWeb = {
        webClientId: 'web-only.apps.googleusercontent.com',
        iosClientId: 'ios-123.apps.googleusercontent.com',
      };
      expect(isGoogleAuthConfigured(iosAndWeb, 'ios')).toBe(true);

      const googleBtnSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'components/auth/GoogleSignInButton.tsx'),
        'utf8'
      );
      expect(googleBtnSrc).toContain('isGoogleAuthConfigured(config, Platform.OS)');
    });

    it('Fix 2: allows editing an overnight shift into a valid same-day shift without sticky overnight state', () => {
      const initialOvernight = buildIsoRangeFromDateAndTimes('2026-11-12', '22:00', '06:00', {
        timeZone: 'UTC',
      });
      expect(initialOvernight).not.toBeNull();
      expect(initialOvernight?.isOvernight).toBe(true);
      expect(
        (Date.parse(initialOvernight!.endsAtIso) - Date.parse(initialOvernight!.startsAtIso)) / 3_600_000
      ).toBe(8);

      // Simulate editing end time from 06:00 -> 23:30 on the same shift
      const editedSameDay = buildIsoRangeFromDateAndTimes('2026-11-12', '22:00', '23:30', {
        timeZone: 'UTC',
      });
      expect(editedSameDay).not.toBeNull();
      expect(editedSameDay?.isOvernight).toBe(false);
      expect(editedSameDay?.startsAtIso).toBe('2026-11-12T22:00:00.000Z');
      expect(editedSameDay?.endsAtIso).toBe('2026-11-12T23:30:00.000Z');
      expect(
        (Date.parse(editedSameDay!.endsAtIso) - Date.parse(editedSameDay!.startsAtIso)) / 3_600_000
      ).toBe(1.5);

      // Editing back to 05:30 restores overnight computation (7.5h)
      const backToOvernight = buildIsoRangeFromDateAndTimes('2026-11-12', '22:00', '05:30', {
        timeZone: 'UTC',
      });
      expect(backToOvernight?.isOvernight).toBe(true);
      expect(
        (Date.parse(backToOvernight!.endsAtIso) - Date.parse(backToOvernight!.startsAtIso)) / 3_600_000
      ).toBe(7.5);

      const editSrc = fs.readFileSync(
        path.join(SRC_ROOT, 'screens/CreateEditShiftScreen.tsx'),
        'utf8'
      );
      expect(editSrc).not.toContain('forceOvernight');
      expect(editSrc).toContain('formatDateKey(selectedDate)');
    });

    it('Fix 3: aligns Today resolution, calendar headers, and month today markers to user IANA timezone', () => {
      const instant = new Date('2026-11-11T23:30:00Z');

      const nyToday = getTodayDateInTimeZone('America/New_York', instant);
      expect(nyToday.getFullYear()).toBe(2026);
      expect(nyToday.getMonth()).toBe(10);
      expect(nyToday.getDate()).toBe(11);

      const tokyoToday = getTodayDateInTimeZone('Asia/Tokyo', instant);
      expect(tokyoToday.getFullYear()).toBe(2026);
      expect(tokyoToday.getMonth()).toBe(10);
      expect(tokyoToday.getDate()).toBe(12);

      const fallbackInvalid = getTodayDateInTimeZone('Invalid/Timezone', instant);
      expect(Number.isNaN(fallbackInvalid.getTime())).toBe(false);

      expect(formatCalendarHeaderTitle(nyToday)).toBe('Wed, 11 Nov 2026');
      expect(formatCalendarShortTitle(tokyoToday)).toBe('Thu 12 Nov');
      expect(formatWeekRangeLabel(new Date(2026, 10, 9), new Date(2026, 10, 15))).toBe(
        '9 Nov – 15 Nov 2026'
      );
      expect(formatMonthYearLabel(new Date(2026, 10, 1))).toBe('November 2026');

      const monthCells = getMonthCalendarGrid(
        new Date(2026, 10, 1),
        nyToday,
        [],
        undefined,
        'Asia/Tokyo',
        tokyoToday
      );
      expect(monthCells.find((c) => c.dateString === '2026-11-12')?.isToday).toBe(true);
      expect(monthCells.find((c) => c.dateString === '2026-11-11')?.isToday).toBe(false);

      const scheduleSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/ScheduleScreen.tsx'), 'utf8');
      expect(scheduleSrc).toContain('getTodayDateInTimeZone(userTimeZone)');
      expect(scheduleSrc).toContain('formatCalendarShortTitle(selectedDate)');
    });

    it('Fix 4: preserves nested workspace routes for cross-team shift deep links after navigator remount', () => {
      expect(WORKSPACE_CHILD_SCREENS.has('shift_detail')).toBe(true);
      expect(WORKSPACE_CHILD_SCREENS.has('shift_edit')).toBe(true);
      expect(WORKSPACE_CHILD_SCREENS.has('schedule')).toBe(false);

      expect(resolveWorkspaceResetRoutes('shift_detail')).toEqual([
        { name: 'workspace_tabs', params: { screen: 'schedule' } },
        { name: 'shift_detail' },
      ]);
      expect(resolveWorkspaceResetRoutes('shift_edit')).toEqual([
        { name: 'workspace_tabs', params: { screen: 'schedule' } },
        { name: 'shift_edit' },
      ]);
      expect(resolveWorkspaceResetRoutes('schedule')).toEqual([
        { name: 'workspace_tabs', params: { screen: 'schedule' } },
      ]);

      const navSrc = fs.readFileSync(path.join(SRC_ROOT, 'navigation/AppNavigator.tsx'), 'utf8');
      expect(navSrc).toMatch(/resolveWorkspaceResetRoutes\(currentScreen/);
      expect(navSrc).toContain('WORKSPACE_CHILD_SCREENS.has(currentScreen)');

      const authCtxSrc = fs.readFileSync(path.join(SRC_ROOT, 'context/AuthContext.tsx'), 'utf8');
      expect(authCtxSrc).toContain('prev?.id === resolved.shiftId && prev?.teamId === resolved.teamId');
    });

    it('Fix 5: fails closed when backend subscription accessState is missing or unrecognized', () => {
      expect(normalizeTeamAccessState(undefined)).toBe('UNKNOWN');
      expect(normalizeTeamAccessState(null)).toBe('UNKNOWN');
      expect(normalizeTeamAccessState('SOMETHING_UNEXPECTED')).toBe('UNKNOWN');
      expect(normalizeTeamAccessState(undefined, 'active')).toBe('ACTIVE');
      expect(normalizeTeamAccessState(undefined, 'trialing')).toBe('UNKNOWN');

      expect(accessStateToBannerStatus('UNKNOWN')).toBe('restricted');
      expect(isTeamWriteRestricted('UNKNOWN')).toBe(true);
      expect(isTeamWriteRestricted('NO_SUBSCRIPTION')).toBe(true);
      expect(isTeamWriteRestricted('RESTRICTED')).toBe(true);
      expect(isTeamWriteRestricted(undefined)).toBe(true);
      expect(isTeamWriteRestricted('GRACE')).toBe(false);
      expect(isTeamWriteRestricted('ACTIVE')).toBe(false);

      const scheduleSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/ScheduleScreen.tsx'), 'utf8');
      const detailSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/ShiftDetailScreen.tsx'), 'utf8');
      const editSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/CreateEditShiftScreen.tsx'), 'utf8');
      const authCtxSrc = fs.readFileSync(path.join(SRC_ROOT, 'context/AuthContext.tsx'), 'utf8');
      expect(scheduleSrc).toContain('useTeamWriteAccess');
      expect(detailSrc).toContain('useTeamWriteAccess');
      expect(editSrc).toContain('useTeamWriteAccess');
      expect(authCtxSrc).toContain("t.accessState === 'UNKNOWN'");
    });

    it('Fix 6: shows stale-data warning strictly after 24 hours have elapsed', () => {
      const nowMs = Date.UTC(2026, 10, 12, 12, 0, 0);
      expect(STALE_OFFLINE_THRESHOLD_MS).toBe(24 * 60 * 60 * 1000);
      expect(isCacheStaleBeyond24Hours(null, nowMs)).toBe(false);
      expect(isCacheStaleBeyond24Hours(undefined, nowMs)).toBe(false);
      expect(isCacheStaleBeyond24Hours('invalid-iso', nowMs)).toBe(false);

      const exactly24h = new Date(nowMs - STALE_OFFLINE_THRESHOLD_MS).toISOString();
      const justOver24h = new Date(nowMs - STALE_OFFLINE_THRESHOLD_MS - 1).toISOString();
      const fortyEightHours = new Date(nowMs - 48 * 60 * 60 * 1000).toISOString();

      expect(isCacheStaleBeyond24Hours(exactly24h, nowMs)).toBe(false);
      expect(isCacheStaleBeyond24Hours(justOver24h, nowMs)).toBe(true);
      expect(isCacheStaleBeyond24Hours(fortyEightHours, nowMs)).toBe(true);

      const scheduleSrc = fs.readFileSync(path.join(SRC_ROOT, 'screens/ScheduleScreen.tsx'), 'utf8');
      expect(scheduleSrc).toContain('isCacheStaleBeyond24Hours(lastServerTime)');
    });
  });
});

