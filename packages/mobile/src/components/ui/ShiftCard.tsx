/**
 * Rota Mobile, ShiftCard (compact Schedule card shared across Day and Month views)
 * Matches the compact Week/Upcoming card structure using centralised tokens:
 * - White background (#FFFFFF light), 1px border (#DCE8E1), radius 14, padding 12px H/V,
 *   4px roleBarColor accent bar inset 10px left and 8px top/bottom.
 * - Line 1: Shift title (15/20 SemiBold, 1 line) + StatusBadge on the right, vertically centred.
 * - Line 2: Time range (13/18 Regular, muted, 1 line).
 * - Line 3: Plain assigned staff name (12/16 Regular, muted, 1 line ellipsis); hidden when absent.
 */

import React from 'react';
import { ShiftCardProps, ShiftStatus } from '../../types/schedule';
import { useTheme } from '../../theme/ThemeContext';
import { roleBarColor } from '../../theme/colors';
import {
  formatCalendarDateFromKey,
  formatDateKeyInTimeZone,
  formatShiftTimes,
} from '../../utils/dateUtils';
import { strings } from '../../strings/en';
import { AgendaItem } from './WeekAgenda';
import { BadgeVariant } from './StatusBadge';

function getShiftStatusBadge(status: ShiftStatus): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'in_progress':
      return { label: strings.shifts.inProgress, variant: 'info' };
    case 'completed':
      return { label: strings.shifts.completed, variant: 'neutral' };
    case 'scheduled':
    default:
      return { label: strings.shifts.scheduled, variant: 'brand' };
  }
}

export const ShiftCard: React.FC<ShiftCardProps> = React.memo(({
  staffName,
  startTime,
  endTime,
  durationHours,
  locationOrStation,
  status,
  isCurrentUser,
  activeSwapStatus,
  timeZone,
  viewingDateKey,
  isFixture,
  onPress,
}) => {
  const { theme } = useTheme();
  const {
    startTime: start,
    endTime: end,
    timeRange,
    isOvernight,
    formattedEndTime,
    endDateFormatted,
  } = formatShiftTimes(startTime, endTime, timeZone);
  const startDateKey = formatDateKeyInTimeZone(startTime, timeZone);
  const isOvernightContinuation = Boolean(
    isOvernight && viewingDateKey && startDateKey && startDateKey !== viewingDateKey
  );
  const startDateShort = isOvernightContinuation
    ? formatCalendarDateFromKey(startDateKey).shortDate
    : null;
  const statusBadge = getShiftStatusBadge(status);
  const hasPendingSwap = Boolean(
    activeSwapStatus &&
    (activeSwapStatus === 'PENDING_COLLEAGUE' || activeSwapStatus === 'PENDING_MANAGER')
  );
  const trimmedStaff = staffName.trim();
  const trimmedLocation = (locationOrStation || '').trim();
  const title = trimmedLocation || trimmedStaff || strings.shiftDetail.fallbackTitle;
  const staffText = trimmedStaff || undefined;
  const displayTimeRange = isOvernightContinuation && startDateShort
    ? strings.shifts.continuesUntil(startDateShort, end)
    : isOvernight && endDateFormatted
      ? `${start} \u2013 ${formattedEndTime}`
      : timeRange;

  const accessibilityLabel = strings.shifts.cardA11y({
    title,
    staffName: trimmedStaff,
    timeRange: displayTimeRange,
    duration: durationHours,
    status: statusBadge.label,
    isCurrentUser,
    hasPendingSwap,
    isFixture: Boolean(isFixture),
  });

  return (
    <AgendaItem
      title={title}
      timeText={displayTimeRange}
      staffText={staffText}
      meta={displayTimeRange}
      barColor={roleBarColor(trimmedLocation || trimmedStaff, theme)}
      statusLabel={statusBadge.label}
      statusVariant={statusBadge.variant}
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
    />
  );
});
