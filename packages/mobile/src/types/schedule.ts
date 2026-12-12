/**
 * Rota Mobile — Shift & Schedule Type Definitions
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.4, 10, 11
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7.3
 */

export type Role = 'OWNER' | 'MANAGER' | 'STAFF';

export type ShiftStatus = 'scheduled' | 'in_progress' | 'completed';

export type ScheduleFilter = 'all' | 'mine' | 'upcoming';

export type ScheduleViewMode = 'day' | 'week' | 'month';

export interface MonthCalendarCell {
  date: Date;
  dateString: string; // 'YYYY-MM-DD'
  dayNumber: number;
  isCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  shiftCount: number;
  hasMyShift: boolean;
}

export interface Shift {
  id: string;
  teamId: string;
  assigneeUserId: string;
  assigneeName: string;
  role: Role;
  startsAt: string; // ISO 8601 UTC string e.g. "2026-10-26T09:00:00Z"
  endsAt: string;   // ISO 8601 UTC string e.g. "2026-10-26T17:00:00Z"
  title?: string;
  notes?: string;
  version: number;
  activeSwapStatus?: string | null;
  station?: string;
  isFixture?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateShiftInput {
  assigneeUserId: string;
  startsAt: string;
  endsAt: string;
  title?: string | null;
  notes?: string | null;
}

export interface UpdateShiftInput {
  version: number;
  assigneeUserId?: string;
  startsAt?: string;
  endsAt?: string;
  title?: string | null;
  notes?: string | null;
}

export interface CalendarDay {
  date: Date;
  dateString: string; // 'YYYY-MM-DD'
  dayOfWeekName: string; // 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN'
  dayNumber: number; // 1 - 31
  isToday: boolean;
  isSelected: boolean;
}

export interface ShiftCardProps {
  shiftId: string;
  staffName: string;
  role?: string;
  startTime: string; // ISO string
  endTime: string;   // ISO string
  durationHours: string; // e.g. "8.0h" (Tabular numerals)
  locationOrStation?: string;
  status: ShiftStatus;
  isCurrentUser: boolean;
  activeSwapStatus?: string | null;
  timeZone?: string;
  /** Optional YYYY-MM-DD calendar day currently being viewed (for Day-2 overnight continuation cues). */
  viewingDateKey?: string;
  isFixture?: boolean;
  onPress?: () => void;
}

export interface ScheduleApiResponse {
  shifts: Shift[];
  serverTime: string;
}

export interface ApiResult<T> {
  success: boolean;
  data?: T;
  serverTime?: string;
  error?: {
    code: string;
    message: string;
    status?: number;
    isUnavailable: boolean;
    conflictingShiftId?: string;
    details?: unknown;
  };
}
