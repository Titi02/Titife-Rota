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
  isShiftIntersectingDay,
  buildIsoRangeFromDateAndTimes,
  getMonthCalendarGrid,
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

  describe('Half-Open Interval Intersection (BUG-043 & Invariant Compliance)', () => {
    const tz = 'Africa/Lagos'; // UTC+1

    it('identifies standard same-day shift as intersecting only its own day', () => {
      // 2026-11-02 09:00 - 17:00 in Lagos (UTC: 08:00 - 16:00)
      const start = '2026-11-02T08:00:00Z';
      const end = '2026-11-02T16:00:00Z';

      expect(isShiftIntersectingDay(start, end, '2026-11-02', tz)).toBe(true);
      expect(isShiftIntersectingDay(start, end, '2026-11-01', tz)).toBe(false);
      expect(isShiftIntersectingDay(start, end, '2026-11-03', tz)).toBe(false);
    });

    it('identifies overnight shift (22:00 to 06:00) as intersecting both calendar days', () => {
      // 2026-11-02 22:00 to 2026-11-03 06:00 in Lagos (UTC: 21:00 - 05:00)
      const start = '2026-11-02T21:00:00Z';
      const end = '2026-11-03T05:00:00Z';

      // Appears on Monday 2 Nov AND Tuesday 3 Nov
      expect(isShiftIntersectingDay(start, end, '2026-11-02', tz)).toBe(true);
      expect(isShiftIntersectingDay(start, end, '2026-11-03', tz)).toBe(true);
      // Does not appear on Sunday 1 Nov or Wednesday 4 Nov
      expect(isShiftIntersectingDay(start, end, '2026-11-01', tz)).toBe(false);
      expect(isShiftIntersectingDay(start, end, '2026-11-04', tz)).toBe(false);
    });

    it('strictly respects half-open boundaries when shift ends exactly at midnight', () => {
      // Shift from 16:00 to 24:00 (00:00 next day) in Lagos:
      // Local: 2026-11-02 16:00 to 2026-11-03 00:00 (UTC: 15:00 to 23:00)
      const start = '2026-11-02T15:00:00Z';
      const end = '2026-11-02T23:00:00Z';

      // Intersects day 2026-11-02
      expect(isShiftIntersectingDay(start, end, '2026-11-02', tz)).toBe(true);
      // Under half-open [dayStart, dayEnd), shiftEnd == dayStart does NOT intersect next day
      expect(isShiftIntersectingDay(start, end, '2026-11-03', tz)).toBe(false);
    });

    it('strictly respects half-open boundaries when shift starts exactly at midnight', () => {
      // Shift from 00:00 to 08:00 in Lagos (UTC: 2026-11-01 23:00 to 2026-11-02 07:00)
      const start = '2026-11-01T23:00:00Z';
      const end = '2026-11-02T07:00:00Z';

      // Does not bleed into previous day
      expect(isShiftIntersectingDay(start, end, '2026-11-01', tz)).toBe(false);
      // Intersects target day
      expect(isShiftIntersectingDay(start, end, '2026-11-02', tz)).toBe(true);
    });

    it('handles month boundary transitions cleanly (Oct 31 to Nov 1)', () => {
      // 2026-10-31 22:00 to 2026-11-01 06:00 in Lagos (UTC: 21:00 to 05:00)
      const start = '2026-10-31T21:00:00Z';
      const end = '2026-11-01T05:00:00Z';

      expect(isShiftIntersectingDay(start, end, '2026-10-31', tz)).toBe(true);
      expect(isShiftIntersectingDay(start, end, '2026-11-01', tz)).toBe(true);
      expect(isShiftIntersectingDay(start, end, '2026-11-02', tz)).toBe(false);
    });

    it('handles year boundary transitions cleanly (Dec 31 to Jan 1)', () => {
      // 2026-12-31 22:00 to 2027-01-01 06:00 in Lagos (UTC: 21:00 to 05:00)
      const start = '2026-12-31T21:00:00Z';
      const end = '2027-01-01T05:00:00Z';

      expect(isShiftIntersectingDay(start, end, '2026-12-31', tz)).toBe(true);
      expect(isShiftIntersectingDay(start, end, '2027-01-01', tz)).toBe(true);
      expect(isShiftIntersectingDay(start, end, '2026-12-30', tz)).toBe(false);
    });

    it('populates MonthCalendarGrid dots across all days an overnight shift intersects', () => {
      const anchor = new Date(2026, 10, 1);
      const selected = new Date(2026, 10, 2);
      const overnightShift = {
        startsAt: '2026-11-02T21:00:00Z', // 22:00 Nov 2 in Lagos
        endsAt: '2026-11-03T05:00:00Z',   // 06:00 Nov 3 in Lagos
        assigneeUserId: 'user-01',
      };

      const cells = getMonthCalendarGrid(anchor, selected, [overnightShift], 'user-01', tz);
      const nov2Cell = cells.find((c) => c.dateString === '2026-11-02');
      const nov3Cell = cells.find((c) => c.dateString === '2026-11-03');
      const nov4Cell = cells.find((c) => c.dateString === '2026-11-04');

      expect(nov2Cell?.shiftCount).toBe(1);
      expect(nov3Cell?.shiftCount).toBe(1);
      expect(nov4Cell?.shiftCount).toBe(0);
    });
  });

  describe('Overnight Display and Explicit 24-Hour Shifts (BUG-043 & BUG-044)', () => {
    it('formatShiftTimes provides dynamic localized end date for overnight shift without hardcoding +1', () => {
      const start = '2026-11-02T21:00:00Z'; // 22:00 in Lagos
      const end = '2026-11-03T05:00:00Z';   // 06:00 in Lagos
      const formatted = formatShiftTimes(start, end, 'Africa/Lagos');

      expect(formatted.isOvernight).toBe(true);
      expect(formatted.startTime).toBe('22:00');
      expect(formatted.endTime).toBe('06:00');
      expect(formatted.endDateFormatted).toContain('3 Nov');
      expect(formatted.formattedEndTime).toContain('06:00');
      expect(formatted.formattedEndTime).toContain('3 Nov');
    });

    it('rejects implicit 24h creation when start and end times are identical without explicit next day', () => {
      // 09:00 to 09:00 on the same date without isNextDay
      const result = buildIsoRangeFromDateAndTimes('2026-11-12', '09:00', '09:00', {
        timeZone: 'UTC',
        isNextDay: false,
      });

      expect(result).not.toBeNull();
      expect(result?.isOvernight).toBe(false);
      // Equal timestamps -> 0 duration, triggers endBeforeStart validation
      expect(result?.startsAtIso).toBe('2026-11-12T09:00:00.000Z');
      expect(result?.endsAtIso).toBe('2026-11-12T09:00:00.000Z');
      expect(Date.parse(result!.endsAtIso) - Date.parse(result!.startsAtIso)).toBe(0);
    });

    it('supports intentional 24-hour shifts with explicit isNextDay', () => {
      const result = buildIsoRangeFromDateAndTimes('2026-11-12', '09:00', '09:00', {
        timeZone: 'UTC',
        isNextDay: true,
      });

      expect(result).not.toBeNull();
      expect(result?.isOvernight).toBe(true);
      expect(result?.startsAtIso).toBe('2026-11-12T09:00:00.000Z');
      expect(result?.endsAtIso).toBe('2026-11-13T09:00:00.000Z');
      const durationHours =
        (Date.parse(result!.endsAtIso) - Date.parse(result!.startsAtIso)) / (1000 * 60 * 60);
      expect(durationHours).toBe(24);
      expect(calculateShiftDuration(result!.startsAtIso, result!.endsAtIso)).toBe('24.0h');
    });

    it('preserves existing 24-hour shift in edit mode without collapsing to 0 duration', () => {
      // Existing shift starting 2026-11-12T09:00:00Z and ending 2026-11-13T09:00:00Z
      const existingStartsAt = '2026-11-12T09:00:00.000Z';
      const existingEndsAt = '2026-11-13T09:00:00.000Z';
      const isOvernight = !isSameCalendarDay(new Date(existingStartsAt), new Date(existingEndsAt));
      expect(isOvernight).toBe(true);

      const rebuilt = buildIsoRangeFromDateAndTimes('2026-11-12', '09:00', '09:00', {
        timeZone: 'UTC',
        isNextDay: isOvernight,
      });

      expect(rebuilt?.isOvernight).toBe(true);
      expect(rebuilt?.startsAtIso).toBe(existingStartsAt);
      expect(rebuilt?.endsAtIso).toBe(existingEndsAt);
    });

    it('measures true elapsed duration across Daylight Saving Time transitions', () => {
      // In America/New_York, DST "fall back" occurs at 02:00 AM on Sunday, 1 November 2026:
      // An overnight shift from Saturday 31 Oct 22:00 to Sunday 1 Nov 06:00 crosses the 02:00 AM clock jump,
      // so it physically lasts 9 hours instead of standard 8 hours.
      const fallBack = buildIsoRangeFromDateAndTimes('2026-10-31', '22:00', '06:00', {
        timeZone: 'America/New_York',
      });
      expect(fallBack).not.toBeNull();
      const elapsedFallBackMs = Date.parse(fallBack!.endsAtIso) - Date.parse(fallBack!.startsAtIso);
      expect(elapsedFallBackMs / 3600000).toBe(9); // 9 hours elapsed due to clock set back 1 hour
      expect(calculateShiftDuration(fallBack!.startsAtIso, fallBack!.endsAtIso)).toBe('9.0h');

      // In America/New_York, DST "spring forward" occurs at 02:00 AM on Sunday, 8 March 2026:
      // An overnight shift from Saturday 7 Mar 22:00 to Sunday 8 Mar 06:00 crosses the 02:00 AM clock skip,
      // so it physically lasts 7 hours instead of standard 8 hours.
      const springForward = buildIsoRangeFromDateAndTimes('2026-03-07', '22:00', '06:00', {
        timeZone: 'America/New_York',
      });
      expect(springForward).not.toBeNull();
      const elapsedSpringMs = Date.parse(springForward!.endsAtIso) - Date.parse(springForward!.startsAtIso);
      expect(elapsedSpringMs / 3600000).toBe(7); // 7 hours elapsed due to clock jump forward 1 hour
      expect(calculateShiftDuration(springForward!.startsAtIso, springForward!.endsAtIso)).toBe('7.0h');
    });
  });
});
