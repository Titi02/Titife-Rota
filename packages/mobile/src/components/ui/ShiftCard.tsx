/**
 * Rota Mobile, ShiftCard (redesign: design-reference Schedule day list)
 * White card, hairline border, radius 16: a time tile (period and start time), the shift title,
 * the time range with duration, the assignee with a small avatar, and a status badge with an
 * optional pending-swap badge. The tile is mint for your own shifts and neutral for others.
 * Props are unchanged. Text wraps under 200% font scaling (no overflow clipping, no fixed heights).
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Clock } from 'lucide-react-native';
import { ShiftCardProps, ShiftStatus } from '../../types/schedule';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, shadows } from '../../theme/spacing';
import {
  formatCalendarDateFromKey,
  formatDateKeyInTimeZone,
  formatShiftTimes,
} from '../../utils/dateUtils';
import { Avatar } from './Avatar';
import { StatusBadge, BadgeVariant } from './StatusBadge';
import { strings } from '../../strings/en';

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

/** "AM" or "PM" for a 24-hour "HH:mm" string. */
function periodOf(hhmm: string): string {
  const hour = parseInt(hhmm.slice(0, 2), 10);
  return Number.isFinite(hour) && hour >= 12 ? strings.shifts.pm : strings.shifts.am;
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
  const title = locationOrStation || staffName;
  const tile = isCurrentUser ? theme.accents.green : { bg: theme.semantic.neutral.bg, fg: theme.semantic.neutral.text };
  const displayTimeRange = isOvernightContinuation && startDateShort
    ? strings.shifts.continuesUntil(startDateShort, end)
    : isOvernight && endDateFormatted
      ? `${start} \u2013 ${formattedEndTime}`
      : timeRange;

  const accessibilityLabel = strings.shifts.cardA11y({
    title,
    staffName,
    timeRange: displayTimeRange,
    duration: durationHours,
    status: statusBadge.label,
    isCurrentUser,
    hasPendingSwap,
    isFixture: Boolean(isFixture),
  });

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={onPress ? strings.shifts.cardHint : undefined}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: theme.surface.card, borderColor: theme.border.hairline },
        pressed && [{ backgroundColor: theme.surface.hover, shadowColor: theme.shadow.card }, shadows.card],
      ]}
    >
      <View style={[styles.timeTile, { backgroundColor: tile.bg }]}>
        <Text style={[styles.tilePeriod, { color: tile.fg }]}>{periodOf(start)}</Text>
        <Text style={[styles.tileTime, { color: tile.fg }]}>{start}</Text>
      </View>

      <View style={styles.body}>
        <Text style={[styles.title, { color: theme.text.primary }]} numberOfLines={2}>
          {title}
        </Text>
        <View style={styles.metaRow}>
          <Clock size={13} color={theme.text.muted} strokeWidth={2} />
          <Text style={[styles.meta, { color: theme.text.muted }]}>
            {strings.shifts.rangeWithDuration(displayTimeRange, durationHours)}
          </Text>
        </View>
        <View style={styles.metaRow}>
          <Avatar name={staffName} size="xs" variant={isCurrentUser ? 'brand' : 'auto'} />
          <Text style={[styles.meta, styles.assignee, { color: theme.text.muted }]} numberOfLines={2}>
            {staffName}
          </Text>
          {isCurrentUser ? <StatusBadge label={strings.common.youBadge} variant="brand" /> : null}
        </View>
      </View>

      <View style={styles.badges}>
        <StatusBadge label={statusBadge.label} variant={statusBadge.variant} />
        {isOvernightContinuation && startDateShort ? (
          <StatusBadge label={strings.shifts.continuesFromDate(startDateShort)} variant="info" />
        ) : isOvernight && endDateFormatted ? (
          <StatusBadge label={strings.shifts.endsOnDate(endDateFormatted)} variant="info" />
        ) : null}
        {hasPendingSwap ? <StatusBadge label={strings.shifts.pendingSwap} variant="warning" /> : null}
        {isFixture ? <StatusBadge label={strings.common.previewBadge} accent="amberAlt" /> : null}
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radii.card,
    padding: spacing[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    minHeight: 88,
  },
  timeTile: {
    width: 56,
    minHeight: 64,
    borderRadius: radii.field,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
  },
  tilePeriod: {
    ...typography.badge,
    letterSpacing: 0,
  },
  tileTime: {
    ...typography.cardTitle,
    fontVariant: ['tabular-nums'],
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  title: {
    ...typography.cardTitle,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  meta: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  assignee: {
    flexShrink: 1,
  },
  badges: {
    alignItems: 'flex-end',
    gap: 6,
  },
});
