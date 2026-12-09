/**
 * Rota UI Components, WeekAgenda / AgendaItem
 * Day-by-day list for the Week mode of Schedule: a date badge (today filled), the day label,
 * a "Today" chip, a count, then the day's shift cards indented under the badge, or an empty line
 * ("No shifts scheduled", "Not published yet"). The caller supplies all text and data.
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix A (Week); design-reference ScheduleWeek
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';
import { strings } from '../../strings/en';
import { StatusBadge, BadgeVariant } from './StatusBadge';

const BADGE_W = 44;
const INDENT = BADGE_W + 10;

export interface AgendaItemProps {
  key?: string;
  title: string;
  roleLabel?: string;
  meta: string;
  barColor: string;
  statusLabel?: string;
  statusVariant?: BadgeVariant;
  onPress?: () => void;
  accessibilityLabel: string;
}

export const AgendaItem: React.FC<AgendaItemProps> = React.memo(({
  title,
  roleLabel,
  meta,
  barColor,
  statusLabel,
  statusVariant = 'success',
  onPress,
  accessibilityLabel,
}) => {
  const { theme } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={accessibilityLabel}
      style={({ pressed }) => [
        styles.item,
        { backgroundColor: theme.surface.card, borderColor: theme.border.hairline },
        pressed && { backgroundColor: theme.surface.hover },
      ]}
    >
      <View style={[styles.bar, { backgroundColor: barColor }]} />
      <View style={styles.itemText}>
        <View style={styles.titleRow}>
          <Text style={[styles.itemTitle, { color: theme.text.primary }]} numberOfLines={1}>
            {title}
          </Text>
          {roleLabel ? (
            <View style={[styles.roleTag, { backgroundColor: theme.semantic.neutral.bg }]}>
              <Text style={[styles.roleText, { color: theme.text.strong }]}>{roleLabel}</Text>
            </View>
          ) : null}
        </View>
        <Text style={[styles.meta, { color: theme.text.muted }]} numberOfLines={1}>
          {meta}
        </Text>
      </View>
      {statusLabel ? <StatusBadge label={statusLabel} variant={statusVariant} /> : null}
    </Pressable>
  );
});

export interface AgendaDay {
  key: string;
  /** Short weekday, shown uppercase in the badge. */
  weekday: string;
  dayNumber: number;
  /** Day heading, for example "Wednesday 18". */
  label: string;
  isToday?: boolean;
  /** Right-aligned count, for example "2 shifts". */
  countLabel?: string;
  /** Text shown when there are no items. */
  emptyText?: string;
  items: AgendaItemProps[];
}

export interface WeekDayHeaderProps {
  weekday: string;
  dayNumber: number;
  label: string;
  isToday?: boolean;
  countLabel?: string;
  style?: ViewStyle;
}

export const WeekDayHeader: React.FC<WeekDayHeaderProps> = React.memo(({
  weekday,
  dayNumber,
  label,
  isToday,
  countLabel,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <View style={[styles.dayHeader, style]}>
      <View
        style={[
          styles.dateBadge,
          isToday
            ? { backgroundColor: theme.action.primaryBg }
            : { backgroundColor: theme.surface.card, borderColor: theme.border.hairline, borderWidth: 1 },
        ]}
      >
        <Text style={[styles.weekday, { color: isToday ? theme.action.primaryText : theme.text.primary }]}>
          {weekday}
        </Text>
        <Text style={[styles.dayNumber, { color: isToday ? theme.action.primaryText : theme.text.primary }]}>
          {dayNumber}
        </Text>
      </View>
      <View style={styles.dayTitleRow}>
        <Text accessibilityRole="header" style={[styles.dayLabel, { color: theme.text.primary }]}>
          {label}
        </Text>
        {isToday ? (
          <View style={[styles.todayChip, { backgroundColor: theme.action.primaryBg }]}>
            <Text style={[styles.todayText, { color: theme.action.primaryText }]}>{strings.common.today}</Text>
          </View>
        ) : null}
      </View>
      {countLabel ? <Text style={[styles.count, { color: theme.text.muted }]}>{countLabel}</Text> : null}
    </View>
  );
});

export interface WeekEmptyDayProps {
  emptyText?: string;
  style?: ViewStyle;
}

export const WeekEmptyDay: React.FC<WeekEmptyDayProps> = React.memo(({ emptyText, style }) => {
  const { theme } = useTheme();
  return (
    <Text style={[styles.empty, { color: theme.text.placeholder }, style]}>
      {emptyText ?? strings.ui.weekEmptyDay}
    </Text>
  );
});

export const WeekAgenda: React.FC<{ days: AgendaDay[]; accessibilityLabel?: string; style?: ViewStyle }> = React.memo(({
  days,
  accessibilityLabel,
  style,
}) => {
  return (
    <View accessibilityLabel={accessibilityLabel} style={[styles.week, style]}>
      {days.map((day) => (
        <View key={day.key} style={styles.day}>
          <WeekDayHeader
            weekday={day.weekday}
            dayNumber={day.dayNumber}
            label={day.label}
            isToday={day.isToday}
            countLabel={day.countLabel}
          />
          {day.items.length > 0 ? (
            day.items.map((item, i) => <AgendaItem key={item.key ?? `${day.key}-${i}`} {...item} />)
          ) : (
            <WeekEmptyDay emptyText={day.emptyText} />
          )}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  week: {
    gap: 14,
  },
  day: {
    gap: 8,
  },
  dayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dateBadge: {
    width: BADGE_W,
    height: 46,
    borderRadius: radii.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekday: {
    ...typography.badge,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  dayNumber: {
    ...typography.title3,
    fontSize: 16,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  },
  dayTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dayLabel: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
  },
  todayChip: {
    borderRadius: radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  todayText: {
    ...typography.badge,
    letterSpacing: 0,
  },
  count: {
    ...typography.meta,
  },
  item: {
    marginLeft: INDENT,
    borderWidth: 1,
    borderRadius: radii.field,
    paddingVertical: 10,
    paddingLeft: 10,
    paddingRight: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
  },
  bar: {
    width: 4,
    alignSelf: 'stretch',
    borderRadius: radii.pill,
  },
  itemText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  itemTitle: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
    flexShrink: 1,
  },
  roleTag: {
    borderRadius: radii.tag,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  roleText: {
    ...typography.badge,
    letterSpacing: 0,
  },
  meta: {
    ...typography.meta,
  },
  empty: {
    ...typography.bodySm,
    marginLeft: INDENT,
    paddingVertical: 4,
  },
});
