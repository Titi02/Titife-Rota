/**
 * Rota UI Components, WeekAgenda / WeekDayRow / AgendaItem
 * Compact two-column day-by-day Schedule list:
 * - Left column (48px): 48x52 date badge (radius 14, 1px #DCE8E1, white bg; Today filled #0F7B4F
 *   with white text and "Today, <date>" accessibilityLabel) plus "N shifts" beneath the badge
 *   only when items.length > 1.
 * - Right column (flex: 1, 10px gap): compact white cards (radius 14, 1px #DCE8E1, 12px padding,
 *   4px roleBarColor left accent bar, Line 1 title + StatusBadge, Line 2 time, Line 3 plain staff
 *   name or station fallback when unassigned) with 8px gap, or compact "No shifts" row.
 * - 14px vertical gap between day rows, alignItems: 'flex-start'.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { FONT_FAMILIES, typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';
import {
  SCHEDULE_LIST_COLORS,
  SCHEDULE_LIST_METRICS,
  SCHEDULE_LIST_TYPOGRAPHY,
} from '../../theme/scheduleList';
import { strings } from '../../strings/en';
import { StatusBadge, BadgeVariant } from './StatusBadge';

export interface AgendaItemProps {
  key?: string;
  /** Shift title displayed on Line 1. */
  title: string;
  /** Formatted time range displayed on Line 2 (e.g. "14:00 \u2013 22:00"). */
  timeText?: string;
  /** Plain assignee name (or station fallback when unassigned) displayed on Line 3. */
  staffText?: string;
  roleLabel?: string;
  /** Legacy fallback time metadata when timeText is not provided. */
  meta: string;
  /** Role-hashed accent bar colour. */
  barColor: string;
  statusLabel?: string;
  statusVariant?: BadgeVariant;
  onPress?: () => void;
  accessibilityLabel: string;
}

export const AgendaItem: React.FC<AgendaItemProps> = React.memo(({
  timeText,
  title,
  staffText,
  meta,
  barColor,
  statusLabel,
  statusVariant = 'brand',
  onPress,
  accessibilityLabel,
}) => {
  const { theme } = useTheme();
  const cardBg = theme.mode === 'dark' ? theme.surface.card : SCHEDULE_LIST_COLORS.cardBackground;
  const cardBorder = theme.mode === 'dark' ? theme.border.hairline : SCHEDULE_LIST_COLORS.cardBorder;
  const displayTime = (timeText || meta).trim();
  const line3Text = staffText?.trim() || '';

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
      <View style={[styles.bar, { backgroundColor: barColor }]} />

      <View style={styles.cardBody}>
        <View style={styles.titleRow}>
          <Text
            style={[styles.cardTitle, { color: theme.text.primary }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {title}
          </Text>
          {statusLabel ? (
            <View style={styles.statusSlot}>
              <StatusBadge label={statusLabel} variant={statusVariant} />
            </View>
          ) : null}
        </View>

        <Text
          style={[styles.cardTime, { color: theme.text.muted }]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {displayTime}
        </Text>

        {line3Text ? (
          <Text
            style={[styles.cardStaff, { color: theme.text.muted }]}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {line3Text}
          </Text>
        ) : null}
      </View>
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
    fontSize: SCHEDULE_LIST_TYPOGRAPHY.badgeWeekdaySize,
    lineHeight: SCHEDULE_LIST_TYPOGRAPHY.badgeWeekdayLineHeight,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
    textAlign: 'center',
  },
  dayNumber: {
    fontFamily: FONT_FAMILIES.headingBold,
    fontSize: SCHEDULE_LIST_TYPOGRAPHY.badgeDayNumberSize,
    lineHeight: SCHEDULE_LIST_TYPOGRAPHY.badgeDayNumberLineHeight,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  multiShiftCount: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: SCHEDULE_LIST_TYPOGRAPHY.countSize,
    lineHeight: SCHEDULE_LIST_TYPOGRAPHY.countLineHeight,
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
    fontSize: SCHEDULE_LIST_TYPOGRAPHY.emptyDaySize,
    lineHeight: SCHEDULE_LIST_TYPOGRAPHY.emptyDayLineHeight,
  },
  card: {
    width: '100%',
    borderWidth: 1,
    borderRadius: SCHEDULE_LIST_METRICS.cardRadius,
    paddingHorizontal: SCHEDULE_LIST_METRICS.cardPaddingHorizontal,
    paddingVertical: SCHEDULE_LIST_METRICS.cardPaddingVertical,
    flexDirection: 'row',
    alignItems: 'center',
  },
  bar: {
    position: 'absolute',
    left: SCHEDULE_LIST_METRICS.accentBarInsetLeft,
    top: SCHEDULE_LIST_METRICS.accentBarInsetVertical,
    bottom: SCHEDULE_LIST_METRICS.accentBarInsetVertical,
    width: SCHEDULE_LIST_METRICS.accentBarWidth,
    borderRadius: radii.pill,
  },
  cardBody: {
    flex: 1,
    minWidth: 0,
    paddingLeft: SCHEDULE_LIST_METRICS.accentBarContentOffset,
    gap: SCHEDULE_LIST_METRICS.cardLineGap,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    flex: 1,
    minWidth: 0,
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: SCHEDULE_LIST_TYPOGRAPHY.cardTitleSize,
    lineHeight: SCHEDULE_LIST_TYPOGRAPHY.cardTitleLineHeight,
  },
  statusSlot: {
    flexShrink: 0,
  },
  cardTime: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: SCHEDULE_LIST_TYPOGRAPHY.cardTimeSize,
    lineHeight: SCHEDULE_LIST_TYPOGRAPHY.cardTimeLineHeight,
    fontVariant: ['tabular-nums'],
    flexShrink: 1,
  },
  cardStaff: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: SCHEDULE_LIST_TYPOGRAPHY.cardStaffSize,
    lineHeight: SCHEDULE_LIST_TYPOGRAPHY.cardStaffLineHeight,
    flexShrink: 1,
  },
});
