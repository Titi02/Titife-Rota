/**
 * Rota UI Components, WeekAgenda / WeekDayRow / AgendaItem
 * Two-column day-by-day Schedule list:
 * - Left column (52px): 52x60 date badge (radius 16, 1px #DCE8E1, white bg; Today filled #0F7B4F
 *   with white text and "Today, <date>" accessibilityLabel) plus "N shifts" beneath the badge
 *   only when the day has more than 1 shift.
 * - Right column (flex: 1, 12px horizontal gap): full-width white shift cards (1px #DCE8E1,
 *   radius 16, 16px H / 14px V padding, 8px vertical gap, no left accent bar) or "No shifts"
 *   vertically centered beside the date badge.
 * - 16px vertical gap between day rows, alignItems: 'flex-start'.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { MapPin } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { FONT_FAMILIES, typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';
import { SCHEDULE_LIST_COLORS, SCHEDULE_LIST_METRICS } from '../../theme/scheduleList';
import { strings } from '../../strings/en';
import { StatusBadge, BadgeVariant } from './StatusBadge';

export interface AgendaItemProps {
  key?: string;
  /** Time range displayed on top-left (e.g. "09:00 \u2013 17:00"). */
  timeText?: string;
  /** Shift name displayed on second line. */
  title: string;
  /** Single-line location / station text displayed on third line with MapPin icon. */
  locationText?: string;
  roleLabel?: string;
  /** Legacy fallback metadata when timeText/locationText are not provided. */
  meta: string;
  /** @deprecated Left accent bar removed per authoritative Schedule list spec. */
  barColor?: string;
  statusLabel?: string;
  statusVariant?: BadgeVariant;
  onPress?: () => void;
  accessibilityLabel: string;
}

export const AgendaItem: React.FC<AgendaItemProps> = React.memo(({
  timeText,
  title,
  locationText,
  meta,
  statusLabel,
  statusVariant = 'brand',
  onPress,
  accessibilityLabel,
}) => {
  const { theme } = useTheme();
  const cardBg = theme.mode === 'dark' ? theme.surface.card : SCHEDULE_LIST_COLORS.cardBackground;
  const cardBorder = theme.mode === 'dark' ? theme.border.hairline : SCHEDULE_LIST_COLORS.cardBorder;
  const displayTime = timeText || meta;
  const displayLocation = locationText || '';

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.card,
        { backgroundColor: cardBg, borderColor: cardBorder },
        pressed && { backgroundColor: theme.surface.hover },
      ]}
    >
      <View style={styles.cardTopRow}>
        <Text style={[styles.cardTime, { color: theme.text.primary }]}>
          {displayTime}
        </Text>
        {statusLabel ? (
          <View style={styles.statusSlot}>
            <StatusBadge label={statusLabel} variant={statusVariant} />
          </View>
        ) : null}
      </View>

      <Text
        style={[styles.cardTitle, { color: theme.text.primary }]}
        numberOfLines={1}
        ellipsizeMode="tail"
      >
        {title}
      </Text>

      {displayLocation ? (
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
            {displayLocation}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
});

export interface AgendaDay {
  key: string;
  /** Short weekday, shown uppercase in the badge. */
  weekday: string;
  dayNumber: number;
  /** Accessible date label, e.g. "Mon 14 Dec". */
  label: string;
  isToday?: boolean;
  /** Optional count label (used only when items.length > 1). */
  countLabel?: string;
  /** Text shown when there are no items. Defaults to "No shifts". */
  emptyText?: string;
  items: AgendaItemProps[];
}

export interface WeekDayRowProps {
  weekday: string;
  dayNumber: number;
  label: string;
  isToday?: boolean;
  items: AgendaItemProps[];
  emptyText?: string;
  isLast?: boolean;
  style?: ViewStyle;
}

export const WeekDayRow: React.FC<WeekDayRowProps> = React.memo(({
  weekday,
  dayNumber,
  label,
  isToday,
  items,
  emptyText,
  isLast,
  style,
}) => {
  const { theme } = useTheme();
  const isDark = theme.mode === 'dark';

  const badgeBg = isToday
    ? SCHEDULE_LIST_COLORS.todayBackground
    : isDark
      ? theme.surface.card
      : SCHEDULE_LIST_COLORS.badgeBackground;
  const badgeBorder = isToday
    ? SCHEDULE_LIST_COLORS.todayBorder
    : isDark
      ? theme.border.hairline
      : SCHEDULE_LIST_COLORS.badgeBorder;
  const weekdayColor = isToday ? SCHEDULE_LIST_COLORS.todayText : theme.text.muted;
  const dayNumberColor = isToday ? SCHEDULE_LIST_COLORS.todayText : theme.text.primary;
  const emptyColor = isDark ? theme.text.muted : SCHEDULE_LIST_COLORS.emptyDayText;

  return (
    <View style={[styles.dayRow, !isLast && styles.dayRowSpacing, style]}>
      <View style={styles.leftColumn}>
        <View
          accessible
          accessibilityLabel={isToday ? `Today, ${label}` : label}
          style={[
            styles.dateBadge,
            { backgroundColor: badgeBg, borderColor: badgeBorder },
          ]}
        >
          <Text
            style={[styles.weekday, { color: weekdayColor }]}
            numberOfLines={1}
            maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            {weekday}
          </Text>
          <Text
            style={[styles.dayNumber, { color: dayNumberColor }]}
            numberOfLines={1}
            maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier}
            adjustsFontSizeToFit
            minimumFontScale={0.85}
          >
            {dayNumber}
          </Text>
        </View>
        {items.length > 1 ? (
          <Text
            style={[styles.multiShiftCount, { color: theme.text.muted }]}
            numberOfLines={2}
            maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.countMaxFontSizeMultiplier}
          >
            {`${items.length} shifts`}
          </Text>
        ) : null}
      </View>

      <View style={styles.rightColumn}>
        {items.length > 0 ? (
          <View style={styles.cardsStack}>
            {items.map((item, idx) => (
              <AgendaItem key={item.key ?? `${label}-${idx}`} {...item} />
            ))}
          </View>
        ) : (
          <View style={styles.emptyDayContainer}>
            <Text style={[styles.emptyDayText, { color: emptyColor }]}>
              {emptyText ?? 'No shifts'}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
});

export interface WeekDayHeaderProps {
  weekday: string;
  dayNumber: number;
  label: string;
  isToday?: boolean;
  countLabel?: string;
  style?: ViewStyle;
}

/** Retained for backwards compatibility with component barrel exports. */
export const WeekDayHeader: React.FC<WeekDayHeaderProps> = React.memo(({
  weekday,
  dayNumber,
  label,
  isToday,
  style,
}) => {
  const { theme } = useTheme();
  const isDark = theme.mode === 'dark';
  const badgeBg = isToday
    ? SCHEDULE_LIST_COLORS.todayBackground
    : isDark
      ? theme.surface.card
      : SCHEDULE_LIST_COLORS.badgeBackground;
  const badgeBorder = isToday
    ? SCHEDULE_LIST_COLORS.todayBorder
    : isDark
      ? theme.border.hairline
      : SCHEDULE_LIST_COLORS.badgeBorder;

  return (
    <View
      accessible
      accessibilityLabel={isToday ? `Today, ${label}` : label}
      style={[styles.dateBadge, { backgroundColor: badgeBg, borderColor: badgeBorder }, style]}
    >
      <Text
        style={[styles.weekday, { color: isToday ? SCHEDULE_LIST_COLORS.todayText : theme.text.muted }]}
        numberOfLines={1}
        maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
      >
        {weekday}
      </Text>
      <Text
        style={[styles.dayNumber, { color: isToday ? SCHEDULE_LIST_COLORS.todayText : theme.text.primary }]}
        numberOfLines={1}
        maxFontSizeMultiplier={SCHEDULE_LIST_METRICS.badgeMaxFontSizeMultiplier}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
      >
        {dayNumber}
      </Text>
    </View>
  );
});

export interface WeekEmptyDayProps {
  emptyText?: string;
  style?: ViewStyle;
}

/** Retained for backwards compatibility with component barrel exports. */
export const WeekEmptyDay: React.FC<WeekEmptyDayProps> = React.memo(({ emptyText, style }) => {
  const { theme } = useTheme();
  const emptyColor = theme.mode === 'dark' ? theme.text.muted : SCHEDULE_LIST_COLORS.emptyDayText;
  return (
    <View style={[styles.emptyDayContainer, style]}>
      <Text style={[styles.emptyDayText, { color: emptyColor }]}>
        {emptyText ?? strings.ui.weekEmptyDay}
      </Text>
    </View>
  );
});

export const WeekAgenda: React.FC<{ days: AgendaDay[]; accessibilityLabel?: string; style?: ViewStyle }> = React.memo(({
  days,
  accessibilityLabel,
  style,
}) => {
  return (
    <View accessibilityLabel={accessibilityLabel} style={[styles.week, style]}>
      {days.map((day, idx) => (
        <WeekDayRow
          key={day.key}
          weekday={day.weekday}
          dayNumber={day.dayNumber}
          label={day.label}
          isToday={day.isToday}
          items={day.items}
          emptyText={day.emptyText}
          isLast={idx === days.length - 1}
        />
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  week: {
    width: '100%',
  },
  dayRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SCHEDULE_LIST_METRICS.columnGap,
  },
  dayRowSpacing: {
    marginBottom: SCHEDULE_LIST_METRICS.dayRowGap,
  },
  leftColumn: {
    width: SCHEDULE_LIST_METRICS.dateColumnWidth,
    alignItems: 'center',
  },
  dateBadge: {
    width: SCHEDULE_LIST_METRICS.dateColumnWidth,
    height: SCHEDULE_LIST_METRICS.dateBadgeHeight,
    borderRadius: SCHEDULE_LIST_METRICS.dateBadgeRadius,
    borderWidth: 1,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekday: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 11,
    lineHeight: 14,
    letterSpacing: 0.4,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  dayNumber: {
    fontFamily: FONT_FAMILIES.headingBold,
    fontSize: 20,
    lineHeight: 24,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  multiShiftCount: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 11,
    lineHeight: 14,
    textAlign: 'center',
    marginTop: 4,
  },
  rightColumn: {
    flex: 1,
    minWidth: 0,
  },
  cardsStack: {
    gap: SCHEDULE_LIST_METRICS.cardGap,
  },
  emptyDayContainer: {
    minHeight: SCHEDULE_LIST_METRICS.dateBadgeHeight,
    justifyContent: 'center',
  },
  emptyDayText: {
    ...typography.bodySm,
    fontSize: 14,
    lineHeight: 20,
  },
  card: {
    width: '100%',
    borderWidth: 1,
    borderRadius: SCHEDULE_LIST_METRICS.cardRadius,
    paddingHorizontal: SCHEDULE_LIST_METRICS.cardPaddingHorizontal,
    paddingVertical: SCHEDULE_LIST_METRICS.cardPaddingVertical,
    gap: 4,
  },
  cardTopRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
    rowGap: 4,
  },
  statusSlot: {
    flexShrink: 0,
  },
  cardTime: {
    fontFamily: FONT_FAMILIES.headingBold,
    fontSize: 16,
    lineHeight: 22,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  cardTitle: {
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
  legacyRadiusRef: {
    borderRadius: radii.card,
  },
});
