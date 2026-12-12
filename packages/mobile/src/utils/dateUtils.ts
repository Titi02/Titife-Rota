/**
 * Rota Mobile, Date, Week Ribbon & Timezone Utilities
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4 (FR-041 to FR-053) & 7.1
 * Mobile Rules: .agents/rules/mobile-architecture.md Section 4 (AR-64, AR-65)
 */

import { CalendarDay, ShiftStatus } from '../types/schedule';
import { getCachedDateTimeFormat } from './dateFormatCache';

export const MAX_CALENDAR_WINDOW_DAYS = 42; // PRD FR-049 constraint: max 42-day window
export const STALE_OFFLINE_THRESHOLD_MS = 24 * 60 * 60 * 1000; // PRD FR-143: 24-hour stale warning threshold

const DAY_NAMES = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

/**
 * Returns a zero-padded YYYY-MM-DD string from a Date object.
 */
export function formatDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Checks whether two dates represent the exact same calendar day (year, month, day).
 */
export function isSameCalendarDay(d1: Date, d2: Date): boolean {
  return (
    d1.getFullYear() === d2.getFullYear() &&
    d1.getMonth() === d2.getMonth() &&
    d1.getDate() === d2.getDate()
  );
}

/**
 * Generates a consistent Monday–Sunday 7-day week window for the provided anchor date.
 * Monday is day 0 in the returned array, Sunday is day 6.
 *
 * @param anchorDate Any date within the desired week.
 * @param selectedDate The currently active/selected date (defaults to anchorDate).
 * @param today Reference date for "today" badge (defaults to new Date()).
 */
export function getMondayToSundayWeek(
  anchorDate: Date,
  selectedDate?: Date,
  today: Date = new Date()
): CalendarDay[] {
  const currentDayOfWeek = anchorDate.getDay(); // 0 is Sunday, 1 is Monday, ..., 6 is Saturday
  // Calculate offset to reach the preceding Monday:
  // Sunday (0) -> -6
  // Monday (1) -> 0
  // Tuesday (2) -> -1
  // Saturday (6) -> -5
  const offsetToMonday = currentDayOfWeek === 0 ? -6 : 1 - currentDayOfWeek;

  const monday = new Date(
    anchorDate.getFullYear(),
    anchorDate.getMonth(),
    anchorDate.getDate() + offsetToMonday,
    0,
    0,
    0,
    0
  );

  const activeSelected = selectedDate || anchorDate;

  const days: CalendarDay[] = [];
  for (let i = 0; i < 7; i++) {
    const dayDate = new Date(
      monday.getFullYear(),
      monday.getMonth(),
      monday.getDate() + i,
      0,
      0,
      0,
      0
    );

    days.push({
      date: dayDate,
      dateString: formatDateKey(dayDate),
      dayOfWeekName: DAY_NAMES[i],
      dayNumber: dayDate.getDate(),
      isToday: isSameCalendarDay(dayDate, today),
      isSelected: isSameCalendarDay(dayDate, activeSelected),
    });
  }

  return days;
}

/**
 * Validates that a calendar query window does not exceed the authoritative 42-day limit (FR-049).
 */
export function validateCalendarWindow(
  from: Date,
  to: Date
): { isValid: boolean; error?: string; days: number } {
  if (to.getTime() < from.getTime()) {
    return {
      isValid: false,
      error: 'INVALID_WINDOW_ORDER: "to" date must be after "from" date.',
      days: 0,
    };
  }

  const diffMs = to.getTime() - from.getTime();
  const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays > MAX_CALENDAR_WINDOW_DAYS) {
    return {
      isValid: false,
      error: `WINDOW_TOO_LARGE: Requested window (${diffDays} days) exceeds maximum allowed ${MAX_CALENDAR_WINDOW_DAYS} days (FR-049).`,
      days: diffDays,
    };
  }

  return { isValid: true, days: diffDays };
}

/**
 * Calculates exact shift duration from UTC ISO timestamps, returning a tabular string like "8.0h" or "4.5h".
 * Because this operates strictly on epoch milliseconds, it is immune to local clock jumps (e.g. DST).
 */
export function calculateShiftDuration(startsAtUtc: string, endsAtUtc: string): string {
  const startMs = new Date(startsAtUtc).getTime();
  const endMs = new Date(endsAtUtc).getTime();

  if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) {
    return '0.0h';
  }

  const hours = (endMs - startMs) / (1000 * 60 * 60);
  return `${hours.toFixed(1)}h`;
}

export interface FormattedShiftTimes {
  startTime: string;
  endTime: string;
  timeRange: string;
  isOvernight: boolean;
  formattedEndTime: string;
  endDateFormatted?: string;
  daysSpanned: number;
}

/**
 * Formats start and end times into localized "HH:mm – HH:mm" representation.
 * Supports IANA time zones (e.g., 'Africa/Lagos', 'Europe/London', 'America/New_York').
 * Dynamically computes overnight transition and actual localized end date.
 */
export function formatShiftTimes(
  startsAtUtc: string,
  endsAtUtc: string,
  timeZone?: string
): FormattedShiftTimes {
  const startDate = new Date(startsAtUtc);
  const endDate = new Date(endsAtUtc);

  if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    return {
      startTime: '--:--',
      endTime: '--:--',
      timeRange: '--:-- – --:--',
      isOvernight: false,
      formattedEndTime: '--:--',
      daysSpanned: 0,
    };
  }

  const timeOptions: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: timeZone || undefined,
  };

  const formatter = getCachedDateTimeFormat('en-GB', timeOptions);
  const startTime = formatter.format(startDate);
  const endTime = formatter.format(endDate);

  const startDateKey = formatDateKeyInTimeZone(startDate, timeZone);
  const endDateKey = formatDateKeyInTimeZone(endDate, timeZone);
  const isOvernight = Boolean(startDateKey && endDateKey && startDateKey !== endDateKey);

  let endDateFormatted: string | undefined;
  let formattedEndTime = endTime;
  let daysSpanned = 1;

  if (isOvernight) {
    daysSpanned = 2;
    const dateOptions: Intl.DateTimeFormatOptions = {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: timeZone || undefined,
    };
    const dateFormater = getCachedDateTimeFormat('en-GB', dateOptions);
    endDateFormatted = dateFormater.format(endDate);
    formattedEndTime = `${endTime} (${endDateFormatted})`;
  }

  return {
    startTime,
    endTime,
    timeRange: `${startTime} – ${endTime}`,
    isOvernight,
    formattedEndTime,
    endDateFormatted,
    daysSpanned,
  };
}

/**
 * Determines current status of a shift based on UTC timestamps.
 */
export function determineShiftStatus(
  startsAtUtc: string,
  endsAtUtc: string,
  nowDate: Date = new Date()
): ShiftStatus {
  const nowMs = nowDate.getTime();
  const startMs = new Date(startsAtUtc).getTime();
  const endMs = new Date(endsAtUtc).getTime();

  if (nowMs < startMs) {
    return 'scheduled';
  }
  if (nowMs >= startMs && nowMs < endMs) {
    return 'in_progress';
  }
  return 'completed';
}

/**
 * Formats any Date or ISO timestamp into `YYYY-MM-DD` evaluated in the given IANA timezone.
 */
export function formatDateKeyInTimeZone(
  dateOrIso: Date | string,
  timeZone?: string
): string {
  const date = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  if (Number.isNaN(date.getTime())) {
    return formatDateKey(new Date());
  }

  if (timeZone) {
    try {
      return getCachedDateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date);
    } catch {
      // Fallback to local device calendar key
    }
  }

  return formatDateKey(date);
}

export function parseDateKey(dateKey: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    parsed.getFullYear() !== year ||
    parsed.getMonth() !== month - 1 ||
    parsed.getDate() !== day
  ) {
    return null;
  }
  return parsed;
}

/**
 * Returns a pure calendar Date (year, month, day at local midnight) representing "today"
 * evaluated inside the user's configured IANA timezone.
 */
export function getTodayDateInTimeZone(
  timeZone?: string,
  now: Date = new Date()
): Date {
  const key = formatDateKeyInTimeZone(now, timeZone);
  const parts = key.split('-').map(Number);
  if (parts.length === 3 && parts[0] && parts[1] && parts[2]) {
    return new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
  }
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
}

/**
 * Formats a pure calendar Date (year, month, day tuple) without shifting across device offsets.
 */
function toNeutralUtcNoon(date: Date): Date {
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0));
}

export function formatCalendarHeaderTitle(date: Date): string {
  return toNeutralUtcNoon(date).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function formatCalendarShortTitle(date: Date): string {
  return toNeutralUtcNoon(date).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function formatWeekRangeLabel(firstDay: Date, lastDay: Date): string {
  const startMonth = toNeutralUtcNoon(firstDay).toLocaleDateString('en-GB', {
    month: 'short',
    timeZone: 'UTC',
  });
  const endMonth = toNeutralUtcNoon(lastDay).toLocaleDateString('en-GB', {
    month: 'short',
    timeZone: 'UTC',
  });
  return `${firstDay.getDate()} ${startMonth} – ${lastDay.getDate()} ${endMonth} ${lastDay.getFullYear()}`;
}

export function formatMonthYearLabel(anchorDate: Date): string {
  return toNeutralUtcNoon(anchorDate).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Checks whether cached offline data has exceeded the 24-hour staleness threshold (PRD FR-143).
 */
export function isCacheStaleBeyond24Hours(
  lastUpdatedIso: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!lastUpdatedIso) return false;
  const parsedMs = Date.parse(lastUpdatedIso);
  if (!Number.isFinite(parsedMs)) return false;
  return nowMs - parsedMs > STALE_OFFLINE_THRESHOLD_MS;
}

/**
 * Checks whether an ISO shift timestamp lands on the target calendar day (Date tuple)
 * when evaluated in the user's preferred IANA timezone.
 */
export function isSameCalendarDayInTimeZone(
  shiftIsoOrDate: string | Date,
  targetDate: Date,
  timeZone?: string
): boolean {
  const shiftKey = formatDateKeyInTimeZone(shiftIsoOrDate, timeZone);
  const targetKey = formatDateKey(targetDate);
  return shiftKey === targetKey;
}

/**
 * Computes padded Day fetch bounds (+/-1 day around selected day) so timezone offsets
 * never clip shifts near midnight, while remaining well within the 42-day backend cap.
 */
export function getDayFetchWindow(date: Date, timeZone?: string): { from: Date; to: Date } {
  const prevDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1, 0, 0, 0, 0);
  const nextDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0);
  if (timeZone) {
    const startRange = getLocalizedDayRange(prevDay, timeZone);
    const endRange = getLocalizedDayRange(nextDay, timeZone);
    return {
      from: new Date(startRange.dayStartMs),
      to: new Date(endRange.dayEndMs - 1),
    };
  }
  const from = prevDay;
  const to = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + 1,
    23,
    59,
    59,
    999
  );
  return { from, to };
}

/**
 * Computes Week fetch bounds padded +/-1 day around Monday–Sunday (`<= 9` days).
 */
export function getWeekFetchWindow(
  mondayDate: Date,
  sundayDate: Date,
  timeZone?: string
): { from: Date; to: Date } {
  const prevDay = new Date(
    mondayDate.getFullYear(),
    mondayDate.getMonth(),
    mondayDate.getDate() - 1,
    0,
    0,
    0,
    0
  );
  const nextDay = new Date(
    sundayDate.getFullYear(),
    sundayDate.getMonth(),
    sundayDate.getDate() + 1,
    0,
    0,
    0,
    0
  );
  if (timeZone) {
    const startRange = getLocalizedDayRange(prevDay, timeZone);
    const endRange = getLocalizedDayRange(nextDay, timeZone);
    return {
      from: new Date(startRange.dayStartMs),
      to: new Date(endRange.dayEndMs - 1),
    };
  }
  const from = prevDay;
  const to = new Date(
    sundayDate.getFullYear(),
    sundayDate.getMonth(),
    sundayDate.getDate() + 1,
    23,
    59,
    59,
    999
  );
  return { from, to };
}

/**
 * Computes Month grid fetch bounds strictly clamped <= 42 days (PRD FR-049) so
 * Month view never fails backend `WINDOW_TOO_LARGE` validation.
 */
export function getMonthFetchWindow(
  anchorMonthDate: Date,
  timeZone?: string
): { from: Date; to: Date } {
  const firstOfMonth = new Date(
    anchorMonthDate.getFullYear(),
    anchorMonthDate.getMonth(),
    1
  );
  const dayOfWeek = firstOfMonth.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;

  const gridStart = new Date(
    firstOfMonth.getFullYear(),
    firstOfMonth.getMonth(),
    firstOfMonth.getDate() + mondayOffset,
    0,
    0,
    0,
    0
  );

  const lastOfMonth = new Date(
    anchorMonthDate.getFullYear(),
    anchorMonthDate.getMonth() + 1,
    0
  );
  const lastDow = lastOfMonth.getDay();
  const sundayOffset = lastDow === 0 ? 0 : 7 - lastDow;
  const gridEnd = new Date(
    lastOfMonth.getFullYear(),
    lastOfMonth.getMonth(),
    lastOfMonth.getDate() + sundayOffset,
    23,
    59,
    59,
    999
  );

  if (timeZone) {
    const startRange = getLocalizedDayRange(gridStart, timeZone);
    const endRange = getLocalizedDayRange(gridEnd, timeZone);
    const maxAllowedToMs =
      startRange.dayStartMs + MAX_CALENDAR_WINDOW_DAYS * 24 * 60 * 60 * 1000 - 1;
    return {
      from: new Date(startRange.dayStartMs),
      to: new Date(Math.min(endRange.dayEndMs - 1, maxAllowedToMs)),
    };
  }

  const maxAllowedToMs =
    gridStart.getTime() + MAX_CALENDAR_WINDOW_DAYS * 24 * 60 * 60 * 1000 - 1;
  const clampedTo = new Date(Math.min(gridEnd.getTime(), maxAllowedToMs));

  return { from: gridStart, to: clampedTo };
}

/**
 * Generates Monday-aligned calendar cells (35 or 42 cells) for Month View with shift counts.
 * Uses half-open interval intersection so overnight shifts contribute dots to every day they span.
 */
export function getMonthCalendarGrid(
  anchorMonthDate: Date,
  selectedDate: Date,
  shifts: Array<{ startsAt: string; endsAt?: string; assigneeUserId: string }>,
  currentUserId?: string,
  timeZone?: string,
  todayOverride?: Date
) {
  const today = todayOverride ?? getTodayDateInTimeZone(timeZone);
  const targetYear = anchorMonthDate.getFullYear();
  const targetMonth = anchorMonthDate.getMonth();

  const firstOfMonth = new Date(targetYear, targetMonth, 1);
  const firstDow = firstOfMonth.getDay();
  const mondayOffset = firstDow === 0 ? -6 : 1 - firstDow;
  const gridStart = new Date(targetYear, targetMonth, 1 + mondayOffset);

  const lastOfMonth = new Date(targetYear, targetMonth + 1, 0);
  const lastDow = lastOfMonth.getDay();
  const sundayOffset = lastDow === 0 ? 0 : 7 - lastDow;
  const gridEnd = new Date(targetYear, targetMonth, lastOfMonth.getDate() + sundayOffset);

  const totalDays = Math.min(
    42,
    Math.round((gridEnd.getTime() - gridStart.getTime()) / (24 * 60 * 60 * 1000)) + 1
  );

  const countsByDate = new Map<string, { count: number; hasMine: boolean }>();
  for (const s of shifts) {
    const startKey = formatDateKeyInTimeZone(s.startsAt, timeZone);
    const intersectingKeys = new Set<string>();
    intersectingKeys.add(startKey);

    if (s.endsAt) {
      const endKey = formatDateKeyInTimeZone(s.endsAt, timeZone);
      if (endKey !== startKey && isShiftIntersectingDay(s.startsAt, s.endsAt, endKey, timeZone)) {
        intersectingKeys.add(endKey);
      }
    }

    for (const key of intersectingKeys) {
      const prev = countsByDate.get(key) ?? { count: 0, hasMine: false };
      countsByDate.set(key, {
        count: prev.count + 1,
        hasMine: prev.hasMine || (Boolean(currentUserId) && s.assigneeUserId === currentUserId),
      });
    }
  }

  const cells = [];
  for (let i = 0; i < totalDays; i++) {
    const date = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + i
    );
    const dateString = formatDateKey(date);
    const meta = countsByDate.get(dateString);

    cells.push({
      date,
      dateString,
      dayNumber: date.getDate(),
      isCurrentMonth: date.getMonth() === targetMonth && date.getFullYear() === targetYear,
      isToday: isSameCalendarDay(date, today),
      isSelected: isSameCalendarDay(date, selectedDate),
      shiftCount: meta?.count ?? 0,
      hasMyShift: meta?.hasMine ?? false,
    });
  }

  return cells;
}

/**
 * Formats an ISO timestamp in user's preferred IANA timezone for "Last updated" labels.
 */
export function formatLastUpdatedLabel(
  isoTimestamp?: string | null,
  timeZone?: string
): string | undefined {
  if (!isoTimestamp) return undefined;
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) return undefined;

  try {
    return getCachedDateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

/**
 * Formats a Shift's start/end into editable `YYYY-MM-DD` and `HH:mm` values in the target timezone.
 */
export function extractDateAndTimeInTimeZone(
  isoString: string,
  timeZone?: string
): { date: string; time: string } {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) {
    return { date: formatDateKey(new Date()), time: '09:00' };
  }

  const date = formatDateKeyInTimeZone(d, timeZone);
  try {
    const time = getCachedDateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(d);
    return { date, time: time === '24:00' ? '00:00' : time };
  } catch {
    const h = String(d.getHours()).padStart(2, '0');
    const m = String(d.getMinutes()).padStart(2, '0');
    return { date, time: `${h}:${m}` };
  }
}

function resolveZonedWallClockMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone?: string
): number {
  const initialUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  if (!timeZone || timeZone === 'UTC') {
    return initialUtc;
  }

  try {
    const formatter = getCachedDateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const getOffsetMs = (utcMs: number) => {
      const parts = formatter.formatToParts(new Date(utcMs));
      const val = (type: string) =>
        Number(parts.find((p) => p.type === type)?.value ?? 0);
      const zonedAsUtc = Date.UTC(
        val('year'),
        val('month') - 1,
        val('day'),
        val('hour') % 24,
        val('minute'),
        val('second')
      );
      return zonedAsUtc - utcMs;
    };

    const offset1 = getOffsetMs(initialUtc);
    const candidate = initialUtc - offset1;
    const offset2 = getOffsetMs(candidate);
    return initialUtc - offset2;
  } catch {
    return new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
  }
}

/**
 * Calculates localized day boundary UTC epoch milliseconds for a given date in an IANA timezone.
 * Returns half-open bounds: [dayStartMs, dayEndMs)
 */
export function getLocalizedDayRange(
  dateOrKey: Date | string,
  timeZone?: string
): { dayStartMs: number; dayEndMs: number; dateKey: string } {
  // Pure calendar-day Date tuples (e.g. selectedDate, weekDays[].date, monthCells[].date)
  // are constructed at device-local midnight (year, month, day). Extracting their YYYY-MM-DD
  // tuple with formatDateKey() prevents device-vs-user timezone mismatches (e.g. Africa/Lagos
  // UTC+1 device with UTC userTimeZone shifting Thursday midnight to Wednesday 23:00Z).
  const dateKey =
    typeof dateOrKey === 'string'
      ? /^\d{4}-\d{2}-\d{2}$/.test(dateOrKey.trim())
        ? dateOrKey.trim()
        : formatDateKeyInTimeZone(dateOrKey, timeZone)
      : formatDateKey(dateOrKey);

  const [yearStr, monthStr, dayStr] = dateKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  const dayStartMs = resolveZonedWallClockMs(year, month, day, 0, 0, timeZone);
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1));
  const dayEndMs = resolveZonedWallClockMs(
    nextDay.getUTCFullYear(),
    nextDay.getUTCMonth() + 1,
    nextDay.getUTCDate(),
    0,
    0,
    timeZone
  );

  return { dayStartMs, dayEndMs, dateKey };
}

/**
 * Checks whether a shift [shiftStartsAt, shiftEndsAt) intersects a calendar day
 * evaluated in the user's localized time zone using strict half-open interval semantics:
 * shiftStart < dayEnd && shiftEnd > dayStart
 */
export function isShiftIntersectingDay(
  shiftStartsAt: string | Date,
  shiftEndsAt: string | Date,
  dayDateOrKey: Date | string,
  timeZone?: string
): boolean {
  const startMs = typeof shiftStartsAt === 'string' ? Date.parse(shiftStartsAt) : shiftStartsAt.getTime();
  const endMs = typeof shiftEndsAt === 'string' ? Date.parse(shiftEndsAt) : shiftEndsAt.getTime();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return false;
  }

  const { dayStartMs, dayEndMs } = getLocalizedDayRange(dayDateOrKey, timeZone);
  return startMs < dayEndMs && endMs > dayStartMs;
}

/**
 * Calculates the exact hours of a shift [shiftStartsAt, shiftEndsAt) that fall
 * inside a specific calendar day [dayStartMs, dayEndMs) in the given timezone (P1-8).
 * Prevents double-counting overnight shifts across Day 1 and Day 2, and handles
 * DST transitions, month boundaries, and year boundaries accurately.
 */
export function calculateShiftHoursOnDay(
  shiftStartsAt: string | Date,
  shiftEndsAt: string | Date,
  dayDateOrKey: Date | string,
  timeZone?: string
): number {
  const startMs = typeof shiftStartsAt === 'string' ? Date.parse(shiftStartsAt) : shiftStartsAt.getTime();
  const endMs = typeof shiftEndsAt === 'string' ? Date.parse(shiftEndsAt) : shiftEndsAt.getTime();

  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return 0;
  }

  const { dayStartMs, dayEndMs } = getLocalizedDayRange(dayDateOrKey, timeZone);
  const overlapStart = Math.max(startMs, dayStartMs);
  const overlapEnd = Math.min(endMs, dayEndMs);
  if (overlapEnd <= overlapStart) {
    return 0;
  }
  return (overlapEnd - overlapStart) / 3_600_000;
}

/**
 * Formats a YYYY-MM-DD calendar date key using neutral UTC noon so the formatted
 * weekday/day/month never drifts across device timezones (P2-7).
 */
export function formatCalendarDateFromKey(
  dateKey: string,
  options?: { includeYear?: boolean }
): { weekday: string; dayNumber: number; label: string; shortDate: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match) {
    return { weekday: '', dayNumber: 0, label: dateKey, shortDate: dateKey };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const neutralNoon = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));

  const weekday = getCachedDateTimeFormat('en-US', {
    weekday: 'short',
    timeZone: 'UTC',
  }).format(neutralNoon);
  const label = getCachedDateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(options?.includeYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(neutralNoon);
  const shortDate = getCachedDateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(neutralNoon);

  return { weekday, dayNumber: day, label, shortDate };
}

export interface BuildIsoRangeOptions {
  timeZone?: string;
  forceOvernight?: boolean;
  isNextDay?: boolean;
}

/**
 * Converts wall-clock date (`YYYY-MM-DD`) and `HH:mm` start/end strings into UTC ISO timestamps.
 * - Strict overnight detection: `endMinutes < startMinutes` automatically flags overnight rollover.
 * - Equal start and end times (`endMinutes === startMinutes`) on the same calendar day do NOT
 *   silently advance +24 hours; they remain same-day 0-duration shifts to trigger validation,
 *   unless explicitly marked via `isNextDay: true` or `forceOvernight: true` for intentional 24h shifts.
 * - Preserves actual elapsed duration across daylight saving transitions.
 */
export function buildIsoRangeFromDateAndTimes(
  dateStr: string,
  startTimeStr: string,
  endTimeStr: string,
  options?: BuildIsoRangeOptions
): { startsAtIso: string; endsAtIso: string; isOvernight: boolean } | null {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  const startMatch = /^(\d{2}):(\d{2})$/.exec(startTimeStr.trim());
  const endMatch = /^(\d{2}):(\d{2})$/.exec(endTimeStr.trim());

  if (!dateMatch || !startMatch || !endMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const sHour = Number(startMatch[1]);
  const sMin = Number(startMatch[2]);
  const eHour = Number(endMatch[1]);
  const eMin = Number(endMatch[2]);

  if (
    month < 1 || month > 12 ||
    day < 1 || day > 31 ||
    sHour > 23 || sMin > 59 ||
    eHour > 23 || eMin > 59
  ) {
    return null;
  }

  // Validate real calendar day (e.g., reject Feb 30)
  const checkDate = new Date(Date.UTC(year, month - 1, day));
  if (
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  const startMinutes = sHour * 60 + sMin;
  const endMinutes = eHour * 60 + eMin;
  const isImplicitOvernight = endMinutes < startMinutes;
  const isOvernight = Boolean(options?.forceOvernight || options?.isNextDay) || isImplicitOvernight;

  const startMs = resolveZonedWallClockMs(
    year,
    month,
    day,
    sHour,
    sMin,
    options?.timeZone
  );

  const endDateObj = new Date(Date.UTC(year, month - 1, day + (isOvernight ? 1 : 0)));
  const endMs = resolveZonedWallClockMs(
    endDateObj.getUTCFullYear(),
    endDateObj.getUTCMonth() + 1,
    endDateObj.getUTCDate(),
    eHour,
    eMin,
    options?.timeZone
  );

  return {
    startsAtIso: new Date(startMs).toISOString(),
    endsAtIso: new Date(endMs).toISOString(),
    isOvernight,
  };
}

/**
 * Display-only: the zone's current UTC offset as "GMT+1" (or "GMT" at zero). Returns '' when the
 * runtime cannot format offsets, so callers can simply omit it.
 */
export function getTimeZoneOffsetLabel(timeZone: string, at: Date = new Date()): string {
  try {
    const part = getCachedDateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
      .formatToParts(at)
      .find((p) => p.type === 'timeZoneName');
    return part?.value ?? '';
  } catch {
    return '';
  }
}

/** Display-only: the current local time in a zone as 24-hour "HH:mm", or '' if unsupported. */
export function formatCurrentTimeInZone(timeZone: string, at: Date = new Date()): string {
  try {
    return getCachedDateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
  } catch {
    return '';
  }
}

/** Display-only: "Africa/Porto-Novo" to "Porto-Novo", "America/Argentina/Buenos_Aires" to "Buenos Aires". */
export function getTimeZoneCityLabel(timeZone: string): string {
  const last = timeZone.split('/').pop() ?? timeZone;
  return last.replace(/_/g, ' ');
}
