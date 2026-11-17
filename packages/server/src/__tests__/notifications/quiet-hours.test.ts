/**
 * Unit Tests: Pure Deterministic Quiet-Hours & Timezone Calculations (Phase 1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, Section 6.4, Section 7.3
 * - PRD FR-117: 2-hour urgency bypass
 * - PRD FR-118: Non-urgent events respect quiet hours
 * - PRD T-NOTIF-01: Quiet-hours test suite including timezone and DST cases
 *
 * Note: Written according to Phase 1 authorization; not executed.
 */

import { describe, it, expect } from 'vitest';
import {
  evaluateQuietHours,
  getZonedTimeParts,
  isLocalTimeInQuietWindow,
  isShiftUrgent,
  isShiftUpdateUrgent,
  isValidIanaTimeZone,
  parseTimeToMinutes,
  zonedLocalToUtc,
} from '../../modules/notifications/quiet-hours.js';

describe('Quiet-Hours & Timezone Calculations (Phase 1 Core)', () => {
  describe('IANA Timezone and Time Parsing', () => {
    it('validates recognized IANA timezones correctly', () => {
      expect(isValidIanaTimeZone('Africa/Lagos')).toBe(true);
      expect(isValidIanaTimeZone('America/New_York')).toBe(true);
      expect(isValidIanaTimeZone('Europe/London')).toBe(true);
      expect(isValidIanaTimeZone('Asia/Tokyo')).toBe(true);
      expect(isValidIanaTimeZone('UTC')).toBe(true);
      expect(isValidIanaTimeZone('Invalid/Non_Existent_Zone')).toBe(false);
      expect(isValidIanaTimeZone('')).toBe(false);
    });

    it('parses valid 24-hour time strings to total minutes', () => {
      expect(parseTimeToMinutes('00:00')).toBe(0);
      expect(parseTimeToMinutes('07:00')).toBe(420);
      expect(parseTimeToMinutes('13:30')).toBe(810);
      expect(parseTimeToMinutes('22:00')).toBe(1320);
      expect(parseTimeToMinutes('23:59')).toBe(1439);
    });

    it('throws descriptive error on malformed time strings', () => {
      expect(() => parseTimeToMinutes('24:00')).toThrow(/Invalid time format/);
      expect(() => parseTimeToMinutes('7:00')).toThrow(/Invalid time format/);
      expect(() => parseTimeToMinutes('invalid')).toThrow(/Invalid time format/);
    });

    it('extracts zoned date and clock parts accurately for various timezones', () => {
      // 2026-11-15T22:30:00Z
      const utcDate = new Date('2026-11-15T22:30:00.000Z');

      // UTC
      const utcParts = getZonedTimeParts(utcDate, 'UTC');
      expect(utcParts.year).toBe(2026);
      expect(utcParts.month).toBe(11);
      expect(utcParts.day).toBe(15);
      expect(utcParts.hour).toBe(22);
      expect(utcParts.minute).toBe(30);

      // Africa/Lagos is UTC+1 (standard time, no DST) -> 23:30 on Nov 15
      const lagosParts = getZonedTimeParts(utcDate, 'Africa/Lagos');
      expect(lagosParts.hour).toBe(23);
      expect(lagosParts.minute).toBe(30);
      expect(lagosParts.day).toBe(15);

      // America/New_York is UTC-5 in November (EST) -> 17:30 on Nov 15
      const nyParts = getZonedTimeParts(utcDate, 'America/New_York');
      expect(nyParts.hour).toBe(17);
      expect(nyParts.minute).toBe(30);
      expect(nyParts.day).toBe(15);

      // Asia/Tokyo is UTC+9 -> 07:30 on Nov 16
      const tokyoParts = getZonedTimeParts(utcDate, 'Asia/Tokyo');
      expect(tokyoParts.hour).toBe(7);
      expect(tokyoParts.minute).toBe(30);
      expect(tokyoParts.day).toBe(16);
    });

    it('converts zoned local time to exact UTC Date deterministically', () => {
      // Desired local time: 07:00:00 in America/New_York on 2026-11-16 (UTC-5)
      // Equivalent UTC: 12:00:00 on 2026-11-16
      const utcDate = zonedLocalToUtc(
        { year: 2026, month: 11, day: 16, hour: 7, minute: 0, second: 0 },
        'America/New_York'
      );
      expect(utcDate.toISOString()).toBe('2026-11-16T12:00:00.000Z');

      // Verify round-trip back to New York local parts
      const roundTrip = getZonedTimeParts(utcDate, 'America/New_York');
      expect(roundTrip.hour).toBe(7);
      expect(roundTrip.minute).toBe(0);
      expect(roundTrip.day).toBe(16);
    });
  });

  describe('Same-Day Quiet-Hours Windows (e.g. 13:00 to 15:00)', () => {
    const startMinutes = 13 * 60; // 780
    const endMinutes = 15 * 60;   // 900

    it('detects inside window correctly', () => {
      expect(isLocalTimeInQuietWindow(780, startMinutes, endMinutes)).toBe(true);  // 13:00 (inclusive start)
      expect(isLocalTimeInQuietWindow(840, startMinutes, endMinutes)).toBe(true);  // 14:00 (inside)
      expect(isLocalTimeInQuietWindow(899, startMinutes, endMinutes)).toBe(true);  // 14:59 (inside)
    });

    it('detects outside window correctly', () => {
      expect(isLocalTimeInQuietWindow(779, startMinutes, endMinutes)).toBe(false); // 12:59 (before)
      expect(isLocalTimeInQuietWindow(900, startMinutes, endMinutes)).toBe(false); // 15:00 (exclusive end)
      expect(isLocalTimeInQuietWindow(901, startMinutes, endMinutes)).toBe(false); // 15:01 (after)
      expect(isLocalTimeInQuietWindow(0, startMinutes, endMinutes)).toBe(false);   // 00:00 (midnight)
    });

    it('schedules same-day end time when inside same-day quiet window', () => {
      // 14:00 UTC on 2026-11-15 in UTC timezone
      const now = new Date('2026-11-15T14:00:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '13:00',
          end: '15:00',
          timeZone: 'UTC',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.shouldDelay).toBe(true);
      expect(evaluation.isUrgentBypassed).toBe(false);
      expect(evaluation.scheduledFor).not.toBeNull();
      // Should end at 15:00:00 on the same day
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-11-15T15:00:00.000Z');
    });
  });

  describe('Overnight Quiet-Hours Windows Crossing Midnight (e.g. 22:00 to 07:00)', () => {
    const startMinutes = 22 * 60; // 1320
    const endMinutes = 7 * 60;    // 420

    it('detects evening and morning hours as inside quiet window', () => {
      expect(isLocalTimeInQuietWindow(1320, startMinutes, endMinutes)).toBe(true); // 22:00 (start boundary)
      expect(isLocalTimeInQuietWindow(1380, startMinutes, endMinutes)).toBe(true); // 23:00 (evening)
      expect(isLocalTimeInQuietWindow(1439, startMinutes, endMinutes)).toBe(true); // 23:59
      expect(isLocalTimeInQuietWindow(0, startMinutes, endMinutes)).toBe(true);    // 00:00 (midnight)
      expect(isLocalTimeInQuietWindow(180, startMinutes, endMinutes)).toBe(true);  // 03:00 (early morning)
      expect(isLocalTimeInQuietWindow(419, startMinutes, endMinutes)).toBe(true);  // 06:59 (just before end)
    });

    it('detects daytime hours as outside quiet window', () => {
      expect(isLocalTimeInQuietWindow(1319, startMinutes, endMinutes)).toBe(false); // 21:59 (before start)
      expect(isLocalTimeInQuietWindow(420, startMinutes, endMinutes)).toBe(false);  // 07:00 (end boundary, exclusive)
      expect(isLocalTimeInQuietWindow(720, startMinutes, endMinutes)).toBe(false);  // 12:00 (noon)
      expect(isLocalTimeInQuietWindow(1200, startMinutes, endMinutes)).toBe(false); // 20:00
    });

    it('calculates next morning delivery when notification occurs in late evening', () => {
      // 22:30:00 UTC on 2026-11-15
      const now = new Date('2026-11-15T22:30:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'UTC',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.shouldDelay).toBe(true);
      // Quiet hours should end at 07:00:00 on the NEXT calendar day (Nov 16)
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-11-16T07:00:00.000Z');
    });

    it('calculates same-day morning delivery when notification occurs in early morning', () => {
      // 03:15:00 UTC on 2026-11-16
      const now = new Date('2026-11-16T03:15:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'UTC',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.shouldDelay).toBe(true);
      // Quiet hours should end at 07:00:00 on the SAME calendar day (Nov 16)
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-11-16T07:00:00.000Z');
    });

    it('evaluates quiet hours accurately in Africa/Lagos (UTC+1, non-DST)', () => {
      // 21:30 UTC on Nov 15 = 22:30 in Lagos (inside 22:00-07:00)
      const now = new Date('2026-11-15T21:30:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'Africa/Lagos',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.shouldDelay).toBe(true);
      // 07:00:00 in Lagos (UTC+1) is 06:00:00 UTC on Nov 16
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-11-16T06:00:00.000Z');
    });

    it('evaluates quiet hours accurately in America/New_York (UTC-5 in winter)', () => {
      // 03:30 UTC on Nov 16 = 22:30 on Nov 15 in New York (inside 22:00-07:00)
      const now = new Date('2026-11-16T03:30:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'America/New_York',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.shouldDelay).toBe(true);
      // 07:00:00 on Nov 16 in New York (UTC-5) is 12:00:00 UTC on Nov 16
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-11-16T12:00:00.000Z');
    });
  });

  describe('Daylight Saving Time (DST) Transitions', () => {
    it('correctly computes delivery time across Spring forward transition in New York', () => {
      // In 2026, US Spring Forward is Sunday, March 8 at 02:00 -> 03:00 (EDT = UTC-4).
      // Notification created at 23:00 local time on March 7 (04:00 UTC on March 8).
      const now = new Date('2026-03-08T04:00:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'America/New_York',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.shouldDelay).toBe(true);
      // On March 8, 2026, New York is in EDT (UTC-4) at 07:00.
      // 07:00 EDT = 11:00 UTC.
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-03-08T11:00:00.000Z');

      // Verify that 11:00 UTC formats to 07:00 EDT in New York
      const parts = getZonedTimeParts(evaluation.scheduledFor!, 'America/New_York');
      expect(parts.hour).toBe(7);
      expect(parts.minute).toBe(0);
      expect(parts.day).toBe(8);
    });

    it('correctly computes delivery time across Fall back transition in London', () => {
      // In 2026, UK Fall Back is Sunday, October 25 at 02:00 BST -> 01:00 GMT (UTC+0).
      // Notification created at 23:00 local on Oct 24 (22:00 UTC on Oct 24).
      const now = new Date('2026-10-24T22:00:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'Europe/London',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      // On Oct 25 at 07:00, London has fallen back to GMT (UTC+0).
      // 07:00 GMT = 07:00 UTC.
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-10-25T07:00:00.000Z');
    });
  });

  describe('Urgent Shift Notification Bypass (PRD FR-117, FR-118, Section 6.3)', () => {
    it('bypasses quiet hours when urgent is true even if inside quiet window', () => {
      // Late night inside quiet hours
      const now = new Date('2026-11-15T23:30:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'UTC',
        },
        urgent: true, // Urgent flag from shift 2-hour rule
      });

      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.isUrgentBypassed).toBe(true);
      expect(evaluation.shouldDelay).toBe(false);
      expect(evaluation.scheduledFor).toBeNull();
    });

    it('identifies shifts starting within 2 hours as urgent', () => {
      const now = new Date('2026-11-15T10:00:00.000Z');

      // Shift starts in 90 minutes (urgent)
      const shiftIn90m = new Date('2026-11-15T11:30:00.000Z');
      expect(isShiftUrgent(shiftIn90m, now)).toBe(true);

      // Shift starts in 10 minutes (urgent)
      const shiftIn10m = new Date('2026-11-15T10:10:00.000Z');
      expect(isShiftUrgent(shiftIn10m, now)).toBe(true);

      // Shift starts in exactly 2 hours (urgent boundary)
      const shiftIn2h = new Date('2026-11-15T12:00:00.000Z');
      expect(isShiftUrgent(shiftIn2h, now)).toBe(true);

      // Shift starts in 3 hours (not urgent)
      const shiftIn3h = new Date('2026-11-15T13:00:00.000Z');
      expect(isShiftUrgent(shiftIn3h, now)).toBe(false);
    });

    it('identifies shift updates as urgent if either old or new startsAt is within 2 hours', () => {
      const now = new Date('2026-11-15T10:00:00.000Z');
      const timeIn90m = new Date('2026-11-15T11:30:00.000Z');
      const timeIn5h = new Date('2026-11-15T15:00:00.000Z');

      // Old starts in 90m, new moved to 5h -> Urgent because imminent shift was moved
      expect(isShiftUpdateUrgent(timeIn90m, timeIn5h, now)).toBe(true);

      // Old was at 5h, moved to 90m -> Urgent because new shift is imminent
      expect(isShiftUpdateUrgent(timeIn5h, timeIn90m, now)).toBe(true);

      // Both times are distant (>2h) -> Not urgent
      expect(isShiftUpdateUrgent(timeIn5h, new Date('2026-11-15T18:00:00.000Z'), now)).toBe(false);
    });
  });

  describe('Disabled or Edge-Case Quiet-Hours Configurations', () => {
    it('returns shouldDelay = false when quietHours is disabled', () => {
      const now = new Date('2026-11-15T23:30:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: false,
          start: '22:00',
          end: '07:00',
          timeZone: 'UTC',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(false);
      expect(evaluation.shouldDelay).toBe(false);
      expect(evaluation.scheduledFor).toBeNull();
    });

    it('handles identical start and end time (0-duration window) as inactive', () => {
      const now = new Date('2026-11-15T12:00:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '12:00',
          end: '12:00',
          timeZone: 'UTC',
        },
      });

      expect(evaluation.isInsideQuietHours).toBe(false);
      expect(evaluation.shouldDelay).toBe(false);
    });

    it('safely falls back to UTC when timeZone is invalid', () => {
      const now = new Date('2026-11-15T23:30:00.000Z');
      const evaluation = evaluateQuietHours({
        now,
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '07:00',
          timeZone: 'NonExistent/Zone',
        },
      });

      // In UTC, 23:30 is inside 22:00-07:00
      expect(evaluation.isInsideQuietHours).toBe(true);
      expect(evaluation.shouldDelay).toBe(true);
      expect(evaluation.scheduledFor!.toISOString()).toBe('2026-11-16T07:00:00.000Z');
    });
  });
});
