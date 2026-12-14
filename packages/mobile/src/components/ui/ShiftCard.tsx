/**
 * Rota Mobile, ShiftCard (authoritative Schedule shift card specification)
 * White card (#FFFFFF in light mode), 1px border (#DCE8E1), radius 16, padding 16px H / 14px V,
 * no coloured left accent bar:
 * - Top row: Time on left (16px bold) + Status pill on right, vertically centered.
 * - Second line: Shift name (14px medium).
 * - Third line: MapPin location icon (14px) + single-line location text (13px muted, ellipsis).
 * Props remain unchanged; text does not clip under font scaling.
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { MapPin } from 'lucide-react-native';
import { ShiftCardProps, ShiftStatus } from '../../types/schedule';
import { useTheme } from '../../theme/ThemeContext';
import { FONT_FAMILIES } from '../../theme/typography';
import { shadows } from '../../theme/spacing';
import { SCHEDULE_LIST_COLORS, SCHEDULE_LIST_METRICS } from '../../theme/scheduleList';
import {
  formatCalendarDateFromKey,
  formatDateKeyInTimeZone,
  formatShiftTimes,
} from '../../utils/dateUtils';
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
  const locationLabel = staffName;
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

  const cardBg = theme.mode === 'dark' ? theme.surface.card : SCHEDULE_LIST_COLORS.cardBackground;
  const cardBorder = theme.mode === 'dark' ? theme.border.hairline : SCHEDULE_LIST_COLORS.cardBorder;

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={onPress ? strings.shifts.cardHint : undefined}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: cardBg, borderColor: cardBorder },
        pressed && [{ backgroundColor: theme.surface.hover, shadowColor: theme.shadow.card }, shadows.card],
      ]}
    >
      <View style={styles.topRow}>
        <Text style={[styles.timeText, { color: theme.text.primary }]}>
          {displayTimeRange}
        </Text>
        <View style={styles.badgesRow}>
          <StatusBadge label={statusBadge.label} variant={statusBadge.variant} />
          {hasPendingSwap ? (
            <StatusBadge label={strings.shifts.pendingSwap} variant="warning" />
          ) : null}
        </View>
      </View>

      <Text
        style={[styles.title, { color: theme.text.primary }]}
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        {title}
      </Text>

      <View style={styles.locationRow}>
        <MapPin
          size={SCHEDULE_LIST_METRICS.locationIconSize}
          color={theme.text.muted}
          strokeWidth={2}
        />
        <Text
          style={[styles.locationText, { color: theme.text.muted }]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {locationLabel}
        </Text>
      </View>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  card: {
    width: '100%',
    borderRadius: SCHEDULE_LIST_METRICS.cardRadius,
    borderWidth: 1,
    paddingHorizontal: SCHEDULE_LIST_METRICS.cardPaddingHorizontal,
    paddingVertical: SCHEDULE_LIST_METRICS.cardPaddingVertical,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    rowGap: 4,
  },
  timeText: {
    fontFamily: FONT_FAMILIES.headingBold,
    fontSize: 16,
    lineHeight: 22,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  title: {
    fontFamily: FONT_FAMILIES.bodyMedium,
    fontSize: 14,
    lineHeight: 20,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  locationText: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: 13,
    lineHeight: 18,
    flexShrink: 1,
  },
});
