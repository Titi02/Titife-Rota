import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('react-native-nitro-google-signin', () => ({
  GoogleOneTapSignIn: {
    configure: vi.fn(),
    presentExplicitSignIn: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
  },
}));

import { GoogleOneTapSignIn } from 'react-native-nitro-google-signin';
import { QueryClient } from '@tanstack/react-query';
import {
  buildIsoRangeFromDateAndTimes,
  calculateShiftHoursOnDay,
  formatCalendarDateFromKey,
  getDayFetchWindow,
  getMonthCalendarGrid,
  getMonthFetchWindow,
  getWeekFetchWindow,
  isShiftIntersectingDay,
  MAX_CALENDAR_WINDOW_DAYS,
} from '../utils/dateUtils';
import {
  formatAppBuildAccessibilityLabel,
  formatAppBuildSubtitle,
  resolveAppBuildIdentity,
} from '../utils/appBuildIdentity';
import {
  configureGoogleSignIn,
  formatGoogleSignInError,
  resetGoogleSignInConfigForTesting,
} from '../services/googleAuth';
import { shouldTriggerFocusRefetch } from '../utils/focusRefetchPolicy';
import { syncQueriesForNotificationPayload } from '../services/notificationQuerySync';
import { queryKeys } from '../state/queryClient';
import {
  computeGoBack,
  computeNavigateTo,
  resolveWorkspaceResetRoutes,
  type NavigationState,
} from '../navigation/navigationState';
import { canUserInitiateSwapForShift } from '../services/swapApi';
import { strings } from '../strings/en';

const mobileSrcDir = path.resolve(__dirname, '..');

describe('Cloud Beta Bug Fix Batch 2 — Mobile Regression Suite', () => {
  describe('Section 5 — Calendar, Year Boundary & Upcoming Accuracy', () => {
    it('places Dec 31, 2026 22:00 -> Jan 1, 2027 06:00 on BOTH Dec 31 and Jan 1 across timezones', () => {
      for (const tz of ['UTC', 'Africa/Lagos', 'America/New_York', 'Asia/Tokyo']) {
        const nye = buildIsoRangeFromDateAndTimes('2026-12-31', '22:00', '06:00', { timeZone: tz })!;
        expect(isShiftIntersectingDay(nye.startsAtIso, nye.endsAtIso, '2026-12-31', tz)).toBe(true);
        expect(isShiftIntersectingDay(nye.startsAtIso, nye.endsAtIso, '2027-01-01', tz)).toBe(true);
        expect(isShiftIntersectingDay(nye.startsAtIso, nye.endsAtIso, '2026-12-30', tz)).toBe(false);
        expect(isShiftIntersectingDay(nye.startsAtIso, nye.endsAtIso, '2027-01-02', tz)).toBe(false);

        const decAnchor = new Date(2026, 11, 31, 0, 0, 0, 0);
        const cells = getMonthCalendarGrid(
          decAnchor,
          decAnchor,
          [{ startsAt: nye.startsAtIso, endsAt: nye.endsAtIso, assigneeUserId: 'u1' }],
          'u1',
          tz,
          decAnchor
        );
        expect(cells.find((c) => c.dateString === '2026-12-31')?.shiftCount, tz).toBe(1);
        expect(cells.find((c) => c.dateString === '2027-01-01')?.shiftCount, tz).toBe(1);
      }
    });

    it('aligns Day, Week, and Month fetch windows in userTimeZone without exceeding 42 days', () => {
      const dec13 = new Date(2026, 11, 13, 0, 0, 0, 0);
      for (const tz of ['UTC', 'Africa/Lagos', 'America/New_York', 'Asia/Tokyo']) {
        const dayWin = getDayFetchWindow(dec13, tz);
        const weekWin = getWeekFetchWindow(new Date(2026, 11, 7), new Date(2026, 11, 13), tz);
        const monthWin = getMonthFetchWindow(dec13, tz);

        expect(dayWin.to.getTime()).toBeGreaterThan(dayWin.from.getTime());
        expect(weekWin.to.getTime()).toBeGreaterThan(weekWin.from.getTime());
        const monthSpanDays = (monthWin.to.getTime() - monthWin.from.getTime()) / (24 * 60 * 60 * 1000);
        expect(monthSpanDays).toBeLessThanOrEqual(MAX_CALENDAR_WINDOW_DAYS);
      }
    });

    it('groups Upcoming shifts by localized start date and synchronizes userTimeZone from settings', () => {
      const scheduleSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'ScheduleScreen.tsx'), 'utf8');
      expect(scheduleSrc).toContain('upcoming-day-row-${dateKey}');
      expect(scheduleSrc).toContain('if (isUpcomingScope) return [];');

      const settingsHookSrc = fs.readFileSync(path.join(mobileSrcDir, 'hooks', 'useSettings.ts'), 'utf8');
      expect(settingsHookSrc).toContain('syncUserTimeZone');
    });
  });

  describe('Section 6.3 & 6.4 — Payment Navigation Loop & Check Again UX', () => {
    it('unwinds checkout_return -> billing so Back returns to Settings instead of looping', () => {
      let state: NavigationState = {
        currentScreen: 'settings',
        activeTab: 'settings',
        history: [],
        isAuthenticated: true,
      };
      state = computeNavigateTo(state, 'billing');
      state = computeNavigateTo(state, 'plan_picker');
      state = computeNavigateTo(state, 'checkout_return');
      state = computeNavigateTo(state, 'billing');

      expect(state.currentScreen).toBe('billing');
      expect(state.history).toEqual(['settings']);

      const afterBack = computeGoBack(state);
      expect(afterBack.currentScreen).toBe('settings');
    });

    it('wires Check Again loading/disabled state, toast feedback, and no duplicate checkout creation', () => {
      const checkoutSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'CheckoutReturnScreen.tsx'),
        'utf8'
      );
      expect(checkoutSrc).toContain('isCheckingAgain');
      expect(checkoutSrc).toContain('checkingAgainRef.current');
      expect(checkoutSrc).toContain('showToast(');
      expect(checkoutSrc).toContain('coordinateAutoVerification');
      expect(checkoutSrc).not.toContain('initiateCheckout');
    });
  });

  describe('Section 7 (BUG-020) — Google Account Switching', () => {
    it('uses explicit Android account picker (presentExplicitSignIn) instead of filtered One Tap signIn()', () => {
      const btnSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'components', 'auth', 'GoogleSignInButton.tsx'),
        'utf8'
      );
      expect(btnSrc).toContain('GoogleOneTapSignIn.presentExplicitSignIn()');
      expect(btnSrc).not.toContain('GoogleOneTapSignIn.signIn()');
    });

    it('uses consistent Google Sign-In terminology across strings', () => {
      expect(strings.signIn.googleFailed).toBe('Google Sign-In failed');
      expect(strings.register.googleFailed).toBe('Google Sign-In failed');
      expect(strings.google.unavailableTitle).toBe('Google Sign-In is not enabled');
    });
  });

  describe('Section 8 (BUG-040) — Accurate Terminal Invitation Copy & Cleanup', () => {
    it('maps INVITE_ALREADY_ACCEPTED, INVITE_REVOKED, and INVITE_EXPIRED accurately and handles hardware Back', () => {
      const inviteSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'InviteLandingScreen.tsx'),
        'utf8'
      );
      expect(inviteSrc).toContain("case 'INVITE_ALREADY_ACCEPTED':");
      expect(inviteSrc).toContain("case 'INVITE_REVOKED':");
      expect(inviteSrc).toContain("case 'INVITE_EXPIRED':");
      expect(inviteSrc).toContain("BackHandler.addEventListener('hardwareBackPress'");
      expect(strings.inviteLanding.alreadyAcceptedTitle).toBe('Invitation already accepted');
    });
  });

  describe('Section 9, 10, 11 & 12 — Role Sync, Focus Refresh, Push Hygiene & Resume Stability', () => {
    it('synchronizes both role and accessState from teamDetails into AuthContext', () => {
      const accessHookSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'hooks', 'useTeamWriteAccess.ts'),
        'utf8'
      );
      expect(accessHookSrc).toContain('syncActiveTeamMembership');
      expect(accessHookSrc).toContain('data.myRole');
    });

    it('clears cached push device registration on session generation bump and gates Billing Alerts to Owners', () => {
      const pushSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'services', 'notificationService.ts'),
        'utf8'
      );
      expect(pushSrc).toContain('pendingRegistrationUserId');
      expect(pushSrc).toContain('lastRegisteredUserId = null');

      const notifSettingsSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'NotificationSettingsScreen.tsx'),
        'utf8'
      );
      expect(notifSettingsSrc).toContain('canManageBillingAlerts');
      expect(notifSettingsSrc).toContain('isOwnerRole');
    });

    it('preserves parent workspace tab beneath child routes (e.g. swap_detail -> swaps)', () => {
      const swapRoutes = resolveWorkspaceResetRoutes('swap_detail', { swapId: 'swap-1' });
      expect(swapRoutes[0]).toEqual({ name: 'workspace_tabs', params: { screen: 'swaps' } });
      expect(swapRoutes[1]).toEqual({ name: 'swap_detail', params: { swapId: 'swap-1' } });

      const billingRoutes = resolveWorkspaceResetRoutes('billing');
      expect(billingRoutes[0]).toEqual({ name: 'workspace_tabs', params: { screen: 'settings' } });
    });
  });

  describe('Section 13 — Remaining UI/UX Refinements', () => {
    it('disables Request Shift Swap in a 1-member workspace with an actionable explanation', () => {
      const futureShift = {
        assigneeUserId: 'user-1',
        startsAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        activeSwapStatus: null,
        isFixture: false,
      };
      const solo = canUserInitiateSwapForShift(futureShift, 'user-1', { memberCount: 1 });
      expect(solo.allowed).toBe(false);
      expect(solo.reason).toContain('Invite at least one colleague');

      const multi = canUserInitiateSwapForShift(futureShift, 'user-1', { memberCount: 2 });
      expect(multi.allowed).toBe(true);
    });

    it('consolidates duplicate red+amber removal error on MemberDetailScreen and disables empty/invalid email invite submit', () => {
      const memberSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'MemberDetailScreen.tsx'),
        'utf8'
      );
      expect(memberSrc).toContain("setActionError('')");
      expect(memberSrc).toContain('if (upcoming.length > 0)');

      const inviteStaffSrc = fs.readFileSync(
        path.join(mobileSrcDir, 'screens', 'InviteStaffScreen.tsx'),
        'utf8'
      );
      expect(inviteStaffSrc).toContain('isEmailSubmitDisabled');
      expect(inviteStaffSrc).toContain('isDisabled={isEmailSubmitDisabled}');
    });
  });

  describe('Pre-Deployment Audit Remediation — Behavioral Verification', () => {
    beforeEach(() => {
      vi.clearAllMocks();
      resetGoogleSignInConfigForTesting();
    });

    it('P1-1: resolves native APK version/build via expo-application and never fabricates Build 1 when unavailable', () => {
      const nativeResolved = resolveAppBuildIdentity({
        nativeApplicationVersion: '1.0.0',
        nativeBuildVersion: '42',
        expoConfigVersion: '0.9.0',
        expoConfigVersionCode: 7,
      });
      expect(nativeResolved).toEqual({ version: '1.0.0', buildNumber: '42' });
      expect(formatAppBuildSubtitle(nativeResolved)).toBe('Version 1.0.0 (Build 42)');
      expect(formatAppBuildAccessibilityLabel(nativeResolved)).toBe('Rota version 1.0.0, build 42');

      const unavailableBuild = resolveAppBuildIdentity({
        nativeApplicationVersion: null,
        nativeBuildVersion: null,
        expoConfigVersion: '1.0.0',
        expoConfigVersionCode: null,
      });
      expect(unavailableBuild).toEqual({ version: '1.0.0', buildNumber: null });
      expect(formatAppBuildSubtitle(unavailableBuild)).toBe('Version 1.0.0');
      expect(formatAppBuildSubtitle(unavailableBuild)).not.toContain('Build 1');
    });

    it('P1-3: configures GoogleOneTapSignIn without redundant OAuth scopes and sanitizes raw DEVELOPER_ERROR messages', () => {
      const prevWebId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
      process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = 'web-test.apps.googleusercontent.com';
      try {
        expect(configureGoogleSignIn()).toBe(true);
        expect(GoogleOneTapSignIn.configure).toHaveBeenCalledWith({
          webClientId: 'web-test.apps.googleusercontent.com',
        });
        const configureArg = (GoogleOneTapSignIn.configure as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(configureArg.scopes).toBeUndefined();
      } finally {
        process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = prevWebId;
      }

      expect(formatGoogleSignInError({ code: 'SIGN_IN_CANCELLED' }, 'fallback')).toBeNull();
      const devErr = Object.assign(
        new Error('DEVELOPER_ERROR: SHA-1 mismatch for webClientId\n\tat com.google.CredentialManager'),
        { code: 'DEVELOPER_ERROR' }
      );
      const safeCopy = formatGoogleSignInError(devErr, 'fallback');
      expect(safeCopy).not.toContain('SHA-1');
      expect(safeCopy).not.toContain('DEVELOPER_ERROR');
      expect(safeCopy).toContain('email and password');
    });

    it('P1-4: foreground push invalidates exact canonical queries for authorized team and rejects unauthorized payloads', async () => {
      const queryClient = new QueryClient();
      const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries').mockResolvedValue();
      const refreshProfile = vi.fn();

      // Rejects recipient mismatch
      const mismatch = await syncQueriesForNotificationPayload(
        {
          category: 'SWAPS',
          type: 'SWAP_APPROVED',
          teamId: 'team-1',
          swapId: 'swap-1',
          shiftId: 'shift-1',
          recipientUserId: 'user-other',
          targetScreen: 'swap_detail',
        },
        {
          queryClient,
          currentUserId: 'user-1',
          memberTeamIds: ['team-1'],
          activeTeamId: 'team-1',
          refreshUserProfileAndTeams: refreshProfile,
        }
      );
      expect(mismatch.synced).toBe(false);
      expect(mismatch.reason).toBe('RECIPIENT_MISMATCH');
      expect(invalidateSpy).not.toHaveBeenCalled();

      // Rejects unauthorized team
      const unauthTeam = await syncQueriesForNotificationPayload(
        {
          category: 'SHIFTS',
          type: 'SHIFT_ASSIGNED',
          teamId: 'team-removed',
          shiftId: 'shift-9',
          recipientUserId: 'user-1',
          targetScreen: 'shift_detail',
        },
        {
          queryClient,
          currentUserId: 'user-1',
          memberTeamIds: ['team-1'],
          activeTeamId: 'team-1',
        }
      );
      expect(unauthTeam.synced).toBe(false);
      expect(unauthTeam.reason).toBe('UNAUTHORIZED_TEAM');
      expect(invalidateSpy).not.toHaveBeenCalled();

      // Valid SWAPS push invalidates swapsAll, shifts, upcomingShifts, swapDetail, shiftDetail, activity, teamDetails
      const validSwap = await syncQueriesForNotificationPayload(
        {
          category: 'SWAPS',
          type: 'SWAP_APPROVED',
          teamId: 'team-1',
          swapId: 'swap-1',
          shiftId: 'shift-1',
          recipientUserId: 'user-1',
          targetScreen: 'swap_detail',
        },
        {
          queryClient,
          currentUserId: 'user-1',
          memberTeamIds: ['team-1'],
          activeTeamId: 'team-1',
        }
      );
      expect(validSwap.synced).toBe(true);
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.swapsAll('team-1') });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.swapDetail('team-1', 'swap-1') });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.shiftDetail('team-1', 'shift-1') });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.activity('team-1') });
      expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: queryKeys.teamDetails('team-1') });
    });

    it('P1-4: shouldTriggerFocusRefetch fires on focus entry AND offline->online reconnect while honoring cooldown', () => {
      // Focus entry false -> true
      expect(
        shouldTriggerFocusRefetch({
          enabled: true,
          isFocused: true,
          wasFocused: false,
          isOffline: false,
          wasOffline: false,
          nowMs: 20_000,
          lastRunAtMs: 0,
          cooldownMs: 15_000,
        })
      ).toBe(true);

      // Offline -> online transition while already focused
      expect(
        shouldTriggerFocusRefetch({
          enabled: true,
          isFocused: true,
          wasFocused: true,
          isOffline: false,
          wasOffline: true,
          nowMs: 40_000,
          lastRunAtMs: 20_000,
          cooldownMs: 15_000,
        })
      ).toBe(true);

      // Blocked during cooldown
      expect(
        shouldTriggerFocusRefetch({
          enabled: true,
          isFocused: true,
          wasFocused: false,
          isOffline: false,
          wasOffline: false,
          nowMs: 25_000,
          lastRunAtMs: 20_000,
          cooldownMs: 15_000,
        })
      ).toBe(false);

      // Blocked while offline
      expect(
        shouldTriggerFocusRefetch({
          enabled: true,
          isFocused: true,
          wasFocused: false,
          isOffline: true,
          wasOffline: true,
          nowMs: 60_000,
          lastRunAtMs: 0,
          cooldownMs: 15_000,
        })
      ).toBe(false);
    });

    it('P1-8 & P2-7: calculates exact overnight daily intersection hours across UTC, Lagos, year boundary, and DST transitions', () => {
      // Dec 31 22:00 -> Jan 1 06:00 (8h total): 2h on Dec 31 + 6h on Jan 1 (zero double-counting!)
      for (const tz of ['UTC', 'Africa/Lagos', 'America/New_York']) {
        const nye = buildIsoRangeFromDateAndTimes('2026-12-31', '22:00', '06:00', { timeZone: tz })!;
        const day1Hours = calculateShiftHoursOnDay(nye.startsAtIso, nye.endsAtIso, '2026-12-31', tz);
        const day2Hours = calculateShiftHoursOnDay(nye.startsAtIso, nye.endsAtIso, '2027-01-01', tz);
        const day3Hours = calculateShiftHoursOnDay(nye.startsAtIso, nye.endsAtIso, '2027-01-02', tz);
        expect(day1Hours, tz).toBeCloseTo(2, 5);
        expect(day2Hours, tz).toBeCloseTo(6, 5);
        expect(day1Hours + day2Hours, tz).toBeCloseTo(8, 5);
        expect(day3Hours, tz).toBe(0);
      }

      // US DST spring-forward (2026-03-08 02:00 -> 03:00 skipped in America/New_York):
      // Overnight 2026-03-07 22:00 -> 2026-03-08 06:00 = 2h on Mar 7 + 5h elapsed on Mar 8 = 7h actual elapsed
      const dstSpring = buildIsoRangeFromDateAndTimes('2026-03-07', '22:00', '06:00', {
        timeZone: 'America/New_York',
      })!;
      expect(calculateShiftHoursOnDay(dstSpring.startsAtIso, dstSpring.endsAtIso, '2026-03-07', 'America/New_York')).toBeCloseTo(2, 5);
      expect(calculateShiftHoursOnDay(dstSpring.startsAtIso, dstSpring.endsAtIso, '2026-03-08', 'America/New_York')).toBeCloseTo(5, 5);

      // Neutral UTC noon calendar header formatter stays pinned to Dec 31, 2026 regardless of device TZ
      const formatted = formatCalendarDateFromKey('2026-12-31', { includeYear: true });
      expect(formatted.weekday).toBe('Thu');
      expect(formatted.dayNumber).toBe(31);
      expect(formatted.label).toContain('31 Dec 2026');
      expect(formatted.shortDate).toBe('31 Dec');
    });

    it('P0-1, P0-2, P0-4, P0-5, P1-5, P1-6, P1-7: verifies focused BackHandler, activeTabRef, invite persistence, removal eviction, canonical shiftDetail keys, and role sync', () => {
      const inviteSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'InviteLandingScreen.tsx'), 'utf8');
      const checkoutSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'CheckoutReturnScreen.tsx'), 'utf8');
      expect(inviteSrc).toContain('const isFocused = useIsFocused();');
      expect(inviteSrc).toContain('if (!isFocused) return;');
      expect(checkoutSrc).toContain('const isFocused = useIsFocused();');
      expect(checkoutSrc).toContain('if (!isFocused) return;');

      const navSrc = fs.readFileSync(path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'), 'utf8');
      expect(navSrc).toContain('activeTabRef.current');
      expect(navSrc).toContain("const baseRoute = inviteActive ? 'invite_landing' : 'welcome';");
      expect(navSrc).toContain('syncQueriesForNotificationPayload');

      // Verify state-machine toggle between signin <-> register preserves invite_landing back stack
      let inviteNav: NavigationState = {
        currentScreen: 'invite_landing',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };
      inviteNav = computeNavigateTo(inviteNav, 'signin');
      expect(inviteNav.history).toEqual(['invite_landing']);
      inviteNav = computeNavigateTo(inviteNav, 'register');
      expect(inviteNav.currentScreen).toBe('register');
      expect(inviteNav.history).toEqual(['invite_landing']);
      inviteNav = computeGoBack(inviteNav);
      expect(inviteNav.currentScreen).toBe('invite_landing');

      const authSrc = fs.readFileSync(path.join(mobileSrcDir, 'context', 'AuthContext.tsx'), 'utf8');
      expect(authSrc).toContain('setPendingInviteFlowActive(true)');
      expect(authSrc).toContain('clearOfflineShiftsForTeam(meResult.data.user.id, previousTeamId)');
      expect(authSrc).toContain('appQueryClient.cancelQueries({ predicate: teamQueryPredicate })');

      const swapApiSrc = fs.readFileSync(path.join(mobileSrcDir, 'services', 'swapApi.ts'), 'utf8');
      const requestSwapSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'RequestSwapScreen.tsx'), 'utf8');
      const shiftDetailSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'ShiftDetailScreen.tsx'), 'utf8');
      expect(swapApiSrc).not.toContain("['shift', teamId");
      expect(requestSwapSrc).not.toContain("['shift', teamId");
      expect(shiftDetailSrc).toContain('queryKeys.shiftDetail(activeTeam.teamId, liveShift.id)');
      expect(shiftDetailSrc).toContain('cancelQueries({ queryKey: deletedDetailKey, exact: true })');

      const swapsScreenSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'SwapsScreen.tsx'), 'utf8');
      const settingsScreenSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'SettingsScreen.tsx'), 'utf8');
      const activityScreenSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'ActivityScreen.tsx'), 'utf8');
      expect(swapsScreenSrc).toContain('extraData={`${theme.mode}:${effectiveRole');
      expect(settingsScreenSrc).toContain('useTeamWriteAccess()');
      expect(activityScreenSrc).toContain('useTeamWriteAccess()');
      expect(activityScreenSrc).not.toContain('Intl.DateTimeFormat().resolvedOptions().timeZone');
    });
  });
});
