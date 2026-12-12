import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildIsoRangeFromDateAndTimes,
  formatDateKey,
  getLocalizedDayRange,
  getMonthCalendarGrid,
  getMondayToSundayWeek,
  isShiftIntersectingDay,
} from '../utils/dateUtils';
import { TOAST_DEFAULT_DURATIONS_MS } from '../utils/toastConfig';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';
import { ROTA_SPLASH_TIMING } from '../utils/splashTiming';

describe('Consolidated Cloud Beta Bug Fix Batch Regression Suite', () => {
  beforeEach(() => {
    useAppStore.getState().resetTransientState();
  });

  describe('1. Calendar & Shift Date Accuracy Across Timezones and Boundaries', () => {
    it('never shifts Thursday calendar Date tuples to Friday when device timezone differs from userTimeZone (e.g. Africa/Lagos device + UTC user setting)', () => {
      // Simulate the exact Cloud Beta physical testing scenario:
      // Thursday 10 Dec 2026 in UTC: 08:00-16:00, 17:00-19:00, and overnight 22:00 -> Fri 06:00
      const morning = buildIsoRangeFromDateAndTimes('2026-12-10', '08:00', '16:00', { timeZone: 'UTC' })!;
      const evening = buildIsoRangeFromDateAndTimes('2026-12-10', '17:00', '19:00', { timeZone: 'UTC' })!;
      const overnight = buildIsoRangeFromDateAndTimes('2026-12-10', '22:00', '06:00', { timeZone: 'UTC' })!;

      // Calendar Date tuples created at device-local midnight (regardless of runner/phone TZ)
      const thuDate = new Date(2026, 11, 10, 0, 0, 0, 0);
      const friDate = new Date(2026, 11, 11, 0, 0, 0, 0);

      // getLocalizedDayRange MUST preserve the calendar tuple '2026-12-10' even in UTC!
      expect(getLocalizedDayRange(thuDate, 'UTC').dateKey).toBe('2026-12-10');
      expect(getLocalizedDayRange(friDate, 'UTC').dateKey).toBe('2026-12-11');

      // Day/Week intersection checks on Thursday MUST include all 3 shifts
      expect(isShiftIntersectingDay(morning.startsAtIso, morning.endsAtIso, thuDate, 'UTC')).toBe(true);
      expect(isShiftIntersectingDay(evening.startsAtIso, evening.endsAtIso, thuDate, 'UTC')).toBe(true);
      expect(isShiftIntersectingDay(overnight.startsAtIso, overnight.endsAtIso, thuDate, 'UTC')).toBe(true);

      // Friday MUST ONLY include the overnight shift (00:00-06:00 spillover), NOT morning/evening!
      expect(isShiftIntersectingDay(morning.startsAtIso, morning.endsAtIso, friDate, 'UTC')).toBe(false);
      expect(isShiftIntersectingDay(evening.startsAtIso, evening.endsAtIso, friDate, 'UTC')).toBe(false);
      expect(isShiftIntersectingDay(overnight.startsAtIso, overnight.endsAtIso, friDate, 'UTC')).toBe(true);

      // Month grid counts MUST agree with Day and Week views
      const shifts = [
        { startsAt: morning.startsAtIso, endsAt: morning.endsAtIso, assigneeUserId: 'u1' },
        { startsAt: evening.startsAtIso, endsAt: evening.endsAtIso, assigneeUserId: 'u1' },
        { startsAt: overnight.startsAtIso, endsAt: overnight.endsAtIso, assigneeUserId: 'u1' },
      ];
      const cells = getMonthCalendarGrid(thuDate, thuDate, shifts, 'u1', 'UTC', thuDate);
      const thuCell = cells.find((c) => c.dateString === '2026-12-10');
      const friCell = cells.find((c) => c.dateString === '2026-12-11');
      expect(thuCell?.shiftCount).toBe(3);
      expect(friCell?.shiftCount).toBe(1);
    });

    it('keeps Day, Week, and Month views consistent across Africa/Lagos, America/New_York, and Asia/Tokyo', () => {
      for (const tz of ['UTC', 'Africa/Lagos', 'America/New_York', 'Asia/Tokyo']) {
        const shift = buildIsoRangeFromDateAndTimes('2026-12-10', '09:00', '17:00', { timeZone: tz })!;
        const thuDate = new Date(2026, 11, 10, 0, 0, 0, 0);
        const week = getMondayToSundayWeek(thuDate, thuDate, thuDate);

        const intersectingDays = week
          .filter((d) => isShiftIntersectingDay(shift.startsAtIso, shift.endsAtIso, d.date, tz))
          .map((d) => d.dateString);
        expect(intersectingDays, `Timezone ${tz}`).toEqual(['2026-12-10']);
      }
    });

    it('handles overnight shifts across month boundaries and year boundaries accurately', () => {
      // Month boundary: Nov 30 22:00 -> Dec 1 06:00 (Africa/Lagos)
      const monthCross = buildIsoRangeFromDateAndTimes('2026-11-30', '22:00', '06:00', {
        timeZone: 'Africa/Lagos',
      })!;
      expect(isShiftIntersectingDay(monthCross.startsAtIso, monthCross.endsAtIso, '2026-11-30', 'Africa/Lagos')).toBe(true);
      expect(isShiftIntersectingDay(monthCross.startsAtIso, monthCross.endsAtIso, '2026-12-01', 'Africa/Lagos')).toBe(true);
      expect(isShiftIntersectingDay(monthCross.startsAtIso, monthCross.endsAtIso, '2026-12-02', 'Africa/Lagos')).toBe(false);

      // Year boundary: Dec 31 2026 23:00 -> Jan 1 2027 07:00 (America/New_York)
      const yearCross = buildIsoRangeFromDateAndTimes('2026-12-31', '23:00', '07:00', {
        timeZone: 'America/New_York',
      })!;
      expect(isShiftIntersectingDay(yearCross.startsAtIso, yearCross.endsAtIso, '2026-12-31', 'America/New_York')).toBe(true);
      expect(isShiftIntersectingDay(yearCross.startsAtIso, yearCross.endsAtIso, '2027-01-01', 'America/New_York')).toBe(true);
      expect(isShiftIntersectingDay(yearCross.startsAtIso, yearCross.endsAtIso, '2027-01-02', 'America/New_York')).toBe(false);
    });
  });

  describe('2. Standardized Global Toast System & Deduplication', () => {
    it('uses exact approved semantic durations (success 3s, info 4s, warning 5s, error 6s)', () => {
      expect(TOAST_DEFAULT_DURATIONS_MS.success).toBe(3000);
      expect(TOAST_DEFAULT_DURATIONS_MS.info).toBe(4000);
      expect(TOAST_DEFAULT_DURATIONS_MS.warning).toBe(5000);
      expect(TOAST_DEFAULT_DURATIONS_MS.error).toBe(6000);
    });

    it('deduplicates rapid identical toast emissions and supports persistent critical toasts', () => {
      useAppStore.getState().showToast({ type: 'success', message: 'Shift created.' });
      const firstId = useAppStore.getState().toast?.id;
      expect(firstId).toBeTruthy();

      // Identical toast within dedup window does not re-create/stack
      useAppStore.getState().showToast({ type: 'success', message: 'Shift created.' });
      expect(useAppStore.getState().toast?.id).toBe(firstId);

      // Distinct persistent error replaces cleanly
      useAppStore.getState().showToast({
        type: 'error',
        message: 'Critical sync failure',
        persistent: true,
      });
      expect(useAppStore.getState().toast?.persistent).toBe(true);
      expect(useAppStore.getState().toast?.id).not.toBe(firstId);
    });
  });

  describe('3. Subscription Warning Banner Dismissal State', () => {
    it('tracks session-scoped dismissal per team and clears cleanly on activation or reset', () => {
      useAppStore.getState().dismissSubscriptionBanner('team-1');
      expect(useAppStore.getState().dismissedSubscriptionBannerTeamId).toBe('team-1');

      useAppStore.getState().clearDismissedSubscriptionBanner('team-2');
      expect(useAppStore.getState().dismissedSubscriptionBannerTeamId).toBe('team-1');

      useAppStore.getState().clearDismissedSubscriptionBanner('team-1');
      expect(useAppStore.getState().dismissedSubscriptionBannerTeamId).toBeNull();
    });
  });

  describe('4. Grammar, Splash Timing, BottomTabBar & Beta APK Build Identification', () => {
    it('uses proper singular/plural shift labels', () => {
      expect(strings.schedule.statShiftLabel(0)).toBe('Shifts');
      expect(strings.schedule.statShiftLabel(1)).toBe('Shift');
      expect(strings.schedule.statShiftLabel(2)).toBe('Shifts');
    });

    it('defines explicit identical-times validation copy', () => {
      expect(strings.shiftEditor.errors.identicalTimes).toContain('identical');
    });

    it('configures BUG-051 approved splash timings (2000ms normal, 1000ms reduced, 300ms/120ms fade)', () => {
      expect(ROTA_SPLASH_TIMING.defaultMinDurationMs).toBe(2000);
      expect(ROTA_SPLASH_TIMING.reducedMotionMinDurationMs).toBe(1000);
      expect(ROTA_SPLASH_TIMING.exitFadeMs).toBe(300);
      expect(ROTA_SPLASH_TIMING.reducedMotionExitFadeMs).toBe(120);
    });

    it('configures autoIncrement on EAS beta profile while preserving HTTPS and APK buildType', () => {
      const easPath = path.resolve(__dirname, '../../eas.json');
      const eas = JSON.parse(fs.readFileSync(easPath, 'utf8'));
      expect(eas.build.beta.autoIncrement).toBe(true);
      expect(eas.build.beta.android.buildType).toBe('apk');
      expect(eas.build.beta.distribution).toBe('internal');
      expect(eas.build.beta.env.EXPO_PUBLIC_API_URL).toBe('https://rota-api-xqu4.onrender.com');
    });

    it('removes rx=radii.pill ellipse clamping and parses rgba stops in BottomTabBar SVG sheen', () => {
      const tabBarSrc = fs.readFileSync(
        path.resolve(__dirname, '../components/ui/BottomTabBar.tsx'),
        'utf8'
      );
      expect(tabBarSrc).toContain('parseGlassStop');
      expect(tabBarSrc).not.toContain('rx={radii.pill}');
      expect(tabBarSrc).toContain('rx={0}');
    });

    it('exposes Version and Build number in SettingsScreen', () => {
      const settingsSrc = fs.readFileSync(
        path.resolve(__dirname, '../screens/SettingsScreen.tsx'),
        'utf8'
      );
      expect(settingsSrc).toContain('resolveAppBuildIdentity');
      expect(settingsSrc).toContain('formatAppBuildSubtitle(buildIdentity)');
    });
  });
});
