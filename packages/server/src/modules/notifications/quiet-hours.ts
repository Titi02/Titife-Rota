/**
 * Rota Server — Pure Deterministic Quiet-Hours & Timezone Engine (Phase 1)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 (FR-128..FR-139), Section 6.4 (Send Decision), Section 7.3 (Timezone & DST)
 * - PRD FR-117: 2-hour urgency rule bypasses quiet hours for shift changes.
 * - PRD FR-118: Ordinary swaps and non-urgent events respect quiet hours.
 * - PRD NFR-012: Timestamps stored in UTC.
 *
 * Implements pure, deterministic quiet-hours calculations supporting:
 * 1. All standard IANA timezones using runtime Intl.DateTimeFormat (zero external date libraries).
 * 2. Same-day quiet-hours windows (e.g. 13:00 to 15:00).
 * 3. Overnight windows crossing midnight (e.g. 22:00 to 07:00).
 * 4. Exact boundary conditions: inclusive start ("22:00:00" is inside), exclusive end ("07:00:00" is outside).
 * 5. Automatic next-eligible-delivery calculation across DST transitions and date rollovers.
 * 6. Two-hour urgent shift notification bypass.
 */

import { QuietHoursConfig, QuietHoursEvaluation } from './notification.types.js';

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export interface LocalTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/**
 * Validates whether a string is a recognized IANA time zone identifier.
 */
export function isValidIanaTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== 'string') return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Parses a "HH:mm" 24-hour time string into total minutes from midnight (0..1439).
 */
export function parseTimeToMinutes(timeStr: string): number {
  const match = TIME_REGEX.exec(timeStr.trim());
  if (!match) {
    throw new Error(`Invalid time format "${timeStr}". Expected "HH:mm" in 24-hour format.`);
  }
  const hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  return hours * 60 + minutes;
}

/**
 * Extracts zoned calendar and clock parts for a UTC Date in the specified IANA time zone.
 * Uses hourCycle 'h23' to guarantee 0-23 hour representation.
 */
export function getZonedTimeParts(date: Date, timeZone: string): LocalTimeParts {
  const safeZone = isValidIanaTimeZone(timeZone) ? timeZone : 'UTC';
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: safeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  });

  const parts = dtf.formatToParts(date);
  let year = 0;
  let month = 0;
  let day = 0;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    if (part.type === 'year') year = parseInt(part.value, 10);
    else if (part.type === 'month') month = parseInt(part.value, 10);
    else if (part.type === 'day') day = parseInt(part.value, 10);
    else if (part.type === 'hour') hour = parseInt(part.value, 10);
    else if (part.type === 'minute') minute = parseInt(part.value, 10);
    else if (part.type === 'second') second = parseInt(part.value, 10);
  }

  return { year, month, day, hour, minute, second };
}

/**
 * Converts a target local date-time in a given IANA time zone to the exact UTC Date.
 * Uses iterative offset refinement to guarantee precision across standard time and DST shifts.
 */
export function zonedLocalToUtc(
  local: { year: number; month: number; day: number; hour: number; minute: number; second?: number },
  timeZone: string
): Date {
  const safeZone = isValidIanaTimeZone(timeZone) ? timeZone : 'UTC';
  const targetSecond = local.second ?? 0;

  // Initial naive UTC assumption
  let guessUtc = new Date(Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, targetSecond));

  // Iteratively converge to account for timezone offset and local DST changes
  for (let iteration = 0; iteration < 3; iteration++) {
    const parts = getZonedTimeParts(guessUtc, safeZone);
    const localTimestampOfGuess = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second
    );
    const desiredTimestamp = Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      targetSecond
    );
    const diff = desiredTimestamp - localTimestampOfGuess;
    if (diff === 0) {
      return guessUtc;
    }
    guessUtc = new Date(guessUtc.getTime() + diff);
  }

  return guessUtc;
}

/**
 * Checks whether a given local minute falls within the quiet-hours window.
 * - Start is inclusive: e.g. 22:00 is inside.
 * - End is exclusive: e.g. 07:00 is outside.
 */
export function isLocalTimeInQuietWindow(
  currentMinuteOfDay: number,
  startMinuteOfDay: number,
  endMinuteOfDay: number
): boolean {
  if (startMinuteOfDay === endMinuteOfDay) {
    // 0-minute duration window is effectively inactive
    return false;
  }

  if (startMinuteOfDay < endMinuteOfDay) {
    // Same-day window (e.g. 13:00 to 15:00)
    return currentMinuteOfDay >= startMinuteOfDay && currentMinuteOfDay < endMinuteOfDay;
  }

  // Overnight window crossing midnight (e.g. 22:00 to 07:00)
  return currentMinuteOfDay >= startMinuteOfDay || currentMinuteOfDay < endMinuteOfDay;
}

/**
 * Determines the target local date-time when quiet hours conclude.
 */
export function calculateQuietHoursEndLocalParts(
  currentParts: LocalTimeParts,
  startMinuteOfDay: number,
  endMinuteOfDay: number
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const currentMinuteOfDay = currentParts.hour * 60 + currentParts.minute;
  const endHour = Math.floor(endMinuteOfDay / 60);
  const endMinute = endMinuteOfDay % 60;

  if (startMinuteOfDay > endMinuteOfDay) {
    // Overnight window (e.g. 22:00 to 07:00)
    if (currentMinuteOfDay >= startMinuteOfDay) {
      // Late evening: quiet hours end tomorrow morning
      const tomorrow = new Date(Date.UTC(currentParts.year, currentParts.month - 1, currentParts.day + 1));
      return {
        year: tomorrow.getUTCFullYear(),
        month: tomorrow.getUTCMonth() + 1,
        day: tomorrow.getUTCDate(),
        hour: endHour,
        minute: endMinute,
        second: 0,
      };
    } else {
      // Early morning: quiet hours end today morning
      return {
        year: currentParts.year,
        month: currentParts.month,
        day: currentParts.day,
        hour: endHour,
        minute: endMinute,
        second: 0,
      };
    }
  }

  // Same-day window (e.g. 13:00 to 15:00): quiet hours end today
  return {
    year: currentParts.year,
    month: currentParts.month,
    day: currentParts.day,
    hour: endHour,
    minute: endMinute,
    second: 0,
  };
}

/**
 * Evaluates whether a notification is subject to quiet-hours suppression.
 *
 * Invariants:
 * - If quietHours.enabled is false, returns shouldDelay = false.
 * - If urgent is true, marks isUrgentBypassed = true and shouldDelay = false (PRD FR-117).
 * - If inside quiet hours and non-urgent, calculates the exact next eligible delivery time.
 */
export function evaluateQuietHours(params: {
  now?: Date;
  quietHours: QuietHoursConfig;
  urgent?: boolean;
}): QuietHoursEvaluation {
  const now = params.now ?? new Date();
  const { quietHours, urgent = false } = params;

  if (!quietHours.enabled) {
    return {
      isInsideQuietHours: false,
      isUrgentBypassed: false,
      shouldDelay: false,
      scheduledFor: null,
    };
  }

  let startMinutes: number;
  let endMinutes: number;

  try {
    startMinutes = parseTimeToMinutes(quietHours.start);
    endMinutes = parseTimeToMinutes(quietHours.end);
  } catch {
    // Fall back to disabled on unparseable configuration
    return {
      isInsideQuietHours: false,
      isUrgentBypassed: false,
      shouldDelay: false,
      scheduledFor: null,
    };
  }

  const timeZone = isValidIanaTimeZone(quietHours.timeZone) ? quietHours.timeZone : 'UTC';
  const parts = getZonedTimeParts(now, timeZone);
  const currentMinuteOfDay = parts.hour * 60 + parts.minute;

  const isInside = isLocalTimeInQuietWindow(currentMinuteOfDay, startMinutes, endMinutes);

  if (!isInside) {
    return {
      isInsideQuietHours: false,
      isUrgentBypassed: false,
      shouldDelay: false,
      scheduledFor: null,
    };
  }

  if (urgent) {
    // PRD FR-117: 2-hour urgent shift notification bypasses quiet hours
    return {
      isInsideQuietHours: true,
      isUrgentBypassed: true,
      shouldDelay: false,
      scheduledFor: null,
    };
  }

  // Calculate target wakeup time
  const targetLocal = calculateQuietHoursEndLocalParts(parts, startMinutes, endMinutes);
  const scheduledFor = zonedLocalToUtc(targetLocal, timeZone);

  return {
    isInsideQuietHours: true,
    isUrgentBypassed: false,
    shouldDelay: true,
    scheduledFor,
  };
}

/**
 * Checks the PRD 2-hour urgency threshold for a shift starting time (PRD Section 6.3, FR-117).
 * A shift starting within the next 2 hours is considered urgent.
 */
export function isShiftUrgent(startsAt: Date | string, now?: Date, thresholdHours = 2): boolean {
  const nowDate = now ?? new Date();
  const startsAtDate = typeof startsAt === 'string' ? new Date(startsAt) : startsAt;
  const diffMs = startsAtDate.getTime() - nowDate.getTime();
  const maxThresholdMs = thresholdHours * 60 * 60 * 1000;

  // Urgent if shift starts in the future and within the threshold window,
  // or if it started less than 30 minutes ago (imminent/ongoing)
  return diffMs <= maxThresholdMs && diffMs >= -30 * 60 * 1000;
}

/**
 * Checks urgency for a shift update where either the previous or new start time falls within 2 hours.
 * (PRD Section 6.3: "Yes if the shift starts within 2 hours (old or new time)")
 */
export function isShiftUpdateUrgent(
  previousStartsAt: Date | string,
  newStartsAt: Date | string,
  now?: Date,
  thresholdHours = 2
): boolean {
  return (
    isShiftUrgent(previousStartsAt, now, thresholdHours) ||
    isShiftUrgent(newStartsAt, now, thresholdHours)
  );
}
