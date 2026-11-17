/**
 * Unit Tests: Schedule, Monday–Sunday Date Ribbon, DST, and Window Constraints
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4 (FR-041 to FR-053), 7.1
 */

import { describe, it, expect } from 'vitest';
import {
  getMondayToSundayWeek,
  validateCalendarWindow,
  calculateShiftDuration,
  formatShiftTimes,
  determineShiftStatus,
  formatDateKey,
  isSameCalendarDay,
  MAX_CALENDAR_WINDOW_DAYS,
} from '../utils/dateUtils';
import { getDevPreviewShifts } from '../fixtures/scheduleFixtures';

describe('Schedule Date & Calendar Utilities', () => {
  describe('getMondayToSundayWeek()', () => {
    it('anchors on Monday and ends on Sunday when anchor is Wednesday', () => {
      // Wednesday, 28 October 2026
      const wednesday = new Date(2026, 9, 28, 14, 30);
      const week = getMondayToSundayWeek(wednesday);

      expect(week).toHaveLength(7);
      expect(week[0].dayOfWeekName).toBe('MON');
      expect(week[0].dateString).toBe('2026-10-26');
      expect(week[0].dayNumber).toBe(26);

      expect(week[6].dayOfWeekName).toBe('SUN');
      expect(week[6].dateString).toBe('2026-11-01');
      expect(week[6].dayNumber).toBe(1);
    });

    it('anchors on Monday when anchor date is Sunday (offset -6)', () => {
      // Sunday, 1 November 2026
      const sunday = new Date(2026, 10, 1, 20, 0);
      const week = getMondayToSundayWeek(sunday);

      expect(week[0].dayOfWeekName).toBe('MON');
      expect(week[0].dateString).toBe('2026-10-26');
      expect(week[6].dayOfWeekName).toBe('SUN');
      expect(week[6].dateString).toBe('2026-11-01');
    });

    it('anchors on Monday when anchor date is Monday (offset 0)', () => {
      // Monday, 26 October 2026
      const monday = new Date(2026, 9, 26, 8, 0);
      const week = getMondayToSundayWeek(monday);

      expect(week[0].dayOfWeekName).toBe('MON');
      expect(week[0].dateString).toBe('2026-10-26');
      expect(week[6].dayOfWeekName).toBe('SUN');
      expect(week[6].dateString).toBe('2026-11-01');
    });

    it('handles leap-year February boundary correctly', () => {
      // Thursday, 29 February 2024 (Leap day)
      const leapDay = new Date(2024, 1, 29, 12, 0);
      const week = getMondayToSundayWeek(leapDay);

      expect(week[0].dayOfWeekName).toBe('MON');
      expect(week[0].dateString).toBe('2024-02-26');
      expect(week[3].dayOfWeekName).toBe('THU');
      expect(week[3].dateString).toBe('2024-02-29');
      expect(week[4].dayOfWeekName).toBe('FRI');
      expect(week[4].dateString).toBe('2024-03-01');
      expect(week[6].dayOfWeekName).toBe('SUN');
      expect(week[6].dateString).toBe('2024-03-03');
    });

    it('handles year-end boundary correctly', () => {
      // Wednesday, 31 December 2025
      const newYearsEve = new Date(2025, 11, 31, 10, 0);
      const week = getMondayToSundayWeek(newYearsEve);

      expect(week[0].dayOfWeekName).toBe('MON');
      expect(week[0].dateString).toBe('2025-12-29');
      expect(week[2].dayOfWeekName).toBe('WED');
      expect(week[2].dateString).toBe('2025-12-31');
      expect(week[3].dayOfWeekName).toBe('THU');
      expect(week[3].dateString).toBe('2026-01-01');
      expect(week[6].dayOfWeekName).toBe('SUN');
      expect(week[6].dateString).toBe('2026-01-04');
    });

    it('marks isToday and isSelected appropriately', () => {
      const today = new Date(2026, 9, 28);
      const selected = new Date(2026, 9, 30);
      const week = getMondayToSundayWeek(today, selected, today);

      const wednesday = week.find((d) => d.dayOfWeekName === 'WED');
      const friday = week.find((d) => d.dayOfWeekName === 'FRI');

      expect(wednesday?.isToday).toBe(true);
      expect(wednesday?.isSelected).toBe(false);

      expect(friday?.isToday).toBe(false);
      expect(friday?.isSelected).toBe(true);
    });
  });

  describe('validateCalendarWindow() (FR-049)', () => {
    it('allows a standard 7-day query window', () => {
      const from = new Date(2026, 9, 26);
      const to = new Date(2026, 10, 1);
      const res = validateCalendarWindow(from, to);
      expect(res.isValid).toBe(true);
    });

    it('allows exactly 42 days window', () => {
      const from = new Date(2026, 9, 1);
      const to = new Date(from.getTime() + 42 * 24 * 60 * 60 * 1000);
      const res = validateCalendarWindow(from, to);
      expect(res.isValid).toBe(true);
      expect(res.days).toBeLessThanOrEqual(MAX_CALENDAR_WINDOW_DAYS);
    });

    it('rejects window larger than 42 days with WINDOW_TOO_LARGE', () => {
      const from = new Date(2026, 9, 1);
      const to = new Date(from.getTime() + 43 * 24 * 60 * 60 * 1000);
      const res = validateCalendarWindow(from, to);
      expect(res.isValid).toBe(false);
      expect(res.error).toContain('WINDOW_TOO_LARGE');
    });

    it('rejects inverted window where to < from', () => {
      const from = new Date(2026, 10, 10);
      const to = new Date(2026, 10, 5);
      const res = validateCalendarWindow(from, to);
      expect(res.isValid).toBe(false);
      expect(res.error).toContain('INVALID_WINDOW_ORDER');
    });
  });

  describe('calculateShiftDuration() & DST handling', () => {
    it('calculates integer duration correctly (e.g. 8.0h)', () => {
      const start = '2026-10-26T08:00:00Z';
      const end = '2026-10-26T16:00:00Z';
      expect(calculateShiftDuration(start, end)).toBe('8.0h');
    });

    it('calculates fractional duration correctly (e.g. 6.5h)', () => {
      const start = '2026-10-26T09:00:00Z';
      const end = '2026-10-26T15:30:00Z';
      expect(calculateShiftDuration(start, end)).toBe('6.5h');
    });

    it('returns 0.0h for invalid or inverted timestamps', () => {
      expect(calculateShiftDuration('invalid', 'invalid')).toBe('0.0h');
      expect(calculateShiftDuration('2026-10-26T16:00:00Z', '2026-10-26T08:00:00Z')).toBe('0.0h');
    });

    it('preserves exact elapsed duration across Spring Forward DST transition', () => {
      // Spring forward occurred on 2026-03-29 in Europe/London.
      // An 8-hour UTC shift spanning the changeover must compute exactly 8.0h.
      const start = '2026-03-29T00:00:00Z';
      const end = '2026-03-29T08:00:00Z';
      expect(calculateShiftDuration(start, end)).toBe('8.0h');
    });

    it('preserves exact elapsed duration across Fall Back DST transition', () => {
      // Fall back occurred on 2026-10-25 in Europe/London.
      // An 8-hour UTC shift spanning the changeover must compute exactly 8.0h.
      const start = '2026-10-25T00:00:00Z';
      const end = '2026-10-25T08:00:00Z';
      expect(calculateShiftDuration(start, end)).toBe('8.0h');
    });
  });

  describe('formatShiftTimes() with IANA Timezone Support (FR-051 / AC-SHIFT-4)', () => {
    it('formats UTC shift in Africa/Lagos (UTC+1, PRD AC-SHIFT-4 test requirement)', () => {
      // Stored as 08:00:00Z -> displayed as 09:00 in Africa/Lagos
      const start = '2026-11-02T08:00:00Z';
      const end = '2026-11-02T16:00:00Z';
      const formatted = formatShiftTimes(start, end, 'Africa/Lagos');

      expect(formatted.startTime).toBe('09:00');
      expect(formatted.endTime).toBe('17:00');
      expect(formatted.timeRange).toBe('09:00 – 17:00');
    });

    it('handles invalid dates safely without throwing', () => {
      const formatted = formatShiftTimes('not-a-date', 'not-a-date');
      expect(formatted.startTime).toBe('--:--');
      expect(formatted.timeRange).toBe('--:-- – --:--');
    });
  });

  describe('determineShiftStatus()', () => {
    const start = '2026-10-26T09:00:00Z';
    const end = '2026-10-26T17:00:00Z';

    it('returns scheduled when current time is before start', () => {
      const now = new Date('2026-10-26T08:00:00Z');
      expect(determineShiftStatus(start, end, now)).toBe('scheduled');
    });

    it('returns in_progress when current time is between start and end', () => {
      const now = new Date('2026-10-26T12:00:00Z');
      expect(determineShiftStatus(start, end, now)).toBe('in_progress');
    });

    it('returns completed when current time is past end', () => {
      const now = new Date('2026-10-26T18:00:00Z');
      expect(determineShiftStatus(start, end, now)).toBe('completed');
    });
  });

  describe('Development Preview Fixtures (scheduleFixtures)', () => {
    it('produces shifts marked with isFixture: true', () => {
      const monday = new Date(2026, 9, 26);
      const fixtures = getDevPreviewShifts(monday, 'team-alpha', 'user-01');

      expect(fixtures.length).toBeGreaterThan(0);
      fixtures.forEach((shift) => {
        expect(shift.isFixture).toBe(true);
        expect(shift.teamId).toBe('team-alpha');
        expect(typeof shift.title).toBe('string');
      });
    });

    it('includes shifts for the active user and other colleagues', () => {
      const monday = new Date(2026, 9, 26);
      const fixtures = getDevPreviewShifts(monday, 'team-alpha', 'user-01');

      const userShifts = fixtures.filter((s) => s.assigneeUserId === 'user-01');
      const otherShifts = fixtures.filter((s) => s.assigneeUserId !== 'user-01');

      expect(userShifts.length).toBeGreaterThan(0);
      expect(otherShifts.length).toBeGreaterThan(0);
    });
  });
});
