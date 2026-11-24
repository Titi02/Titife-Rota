/**
 * Rota Mobile, Date, Week Ribbon & Timezone Utilities
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4 (FR-041 to FR-053) & 7.1
 * Mobile Rules: .agents/rules/mobile-architecture.md Section 4 (AR-64, AR-65)
 */

import { CalendarDay, ShiftStatus } from '../types/schedule';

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

/**
 * Formats start and end times into localized "HH:mm – HH:mm" representation.
 * Supports IANA time zones (e.g., 'Africa/Lagos', 'Europe/London', 'America/New_York').
 */
export function formatShiftTimes(
  startsAtUtc: string,
  endsAtUtc: string,
  timeZone?: string
): { startTime: string; endTime: string; timeRange: string } {
  const startDate = new Date(startsAtUtc);
  const endDate = new Date(endsAtUtc);

  if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    return { startTime: '--:--', endTime: '--:--', timeRange: '--:-- – --:--' };
  }

  const options: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: timeZone || undefined,
  };

  const formatter = new Intl.DateTimeFormat('en-GB', options);
  const startTime = formatter.format(startDate);
  const endTime = formatter.format(endDate);

  return {
    startTime,
    endTime,
    timeRange: `${startTime} – ${endTime}`,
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
      return new Intl.DateTimeFormat('en-CA', {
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
export function getDayFetchWindow(date: Date): { from: Date; to: Date } {
  const from = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() - 1,
    0,
    0,
    0,
    0
  );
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
  sundayDate: Date
): { from: Date; to: Date } {
  const from = new Date(
    mondayDate.getFullYear(),
    mondayDate.getMonth(),
    mondayDate.getDate() - 1,
    0,
    0,
    0,
    0
  );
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
export function getMonthFetchWindow(anchorMonthDate: Date): { from: Date; to: Date } {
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

  const maxAllowedToMs =
    gridStart.getTime() + MAX_CALENDAR_WINDOW_DAYS * 24 * 60 * 60 * 1000 - 1;
  const clampedTo = new Date(Math.min(gridEnd.getTime(), maxAllowedToMs));

  return { from: gridStart, to: clampedTo };
}

/**
 * Generates Monday-aligned calendar cells (35 or 42 cells) for Month View with shift counts.
 */
export function getMonthCalendarGrid(
  anchorMonthDate: Date,
  selectedDate: Date,
  shifts: Array<{ startsAt: string; assigneeUserId: string }>,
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
    const key = formatDateKeyInTimeZone(s.startsAt, timeZone);
    const prev = countsByDate.get(key) ?? { count: 0, hasMine: false };
    countsByDate.set(key, {
      count: prev.count + 1,
      hasMine: prev.hasMine || (Boolean(currentUserId) && s.assigneeUserId === currentUserId),
    });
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
    return new Intl.DateTimeFormat('en-GB', {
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
    const time = new Intl.DateTimeFormat('en-GB', {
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
    const formatter = new Intl.DateTimeFormat('en-US', {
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
 * Converts wall-clock date (`YYYY-MM-DD`) and `HH:mm` start/end strings into UTC ISO timestamps,
 * handling overnight shifts cleanly when `end <= start` (`+1 day`) up to 24 hours.
 */
export function buildIsoRangeFromDateAndTimes(
  dateStr: string,
  startTimeStr: string,
  endTimeStr: string,
  options?: { timeZone?: string; forceOvernight?: boolean }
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
  const isOvernight = Boolean(options?.forceOvernight) || endMinutes <= startMinutes;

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

  if (endMs <= startMs) return null;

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
    const part = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' })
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
    return new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
  } catch {
    return '';
  }
}

/** Display-only: "Africa/Porto-Novo" to "Porto-Novo", "America/Argentina/Buenos_Aires" to "Buenos Aires". */
export function getTimeZoneCityLabel(timeZone: string): string {
  const last = timeZone.split('/').pop() ?? timeZone;
  return last.replace(/_/g, ' ');
}
