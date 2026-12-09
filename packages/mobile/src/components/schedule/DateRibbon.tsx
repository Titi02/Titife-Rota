/**
 * Rota Mobile, DateRibbon (redesign: design-reference Schedule day strip)
 * Monday-first strip of seven 66pt day pills: weekday, date, and a dot when the day has shifts.
 * The selected day is a solid dark-green pill; today is outlined in brand green.
 * A compact header row keeps week navigation (previous, next, today) available in Day mode.
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { CalendarDay } from '../../types/schedule';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';
import { formatWeekRangeLabel } from '../../utils/dateUtils';
import { CircleIconButton } from '../ui/ScreenHeader';
import { Button } from '../ui/Button';

export interface DateRibbonProps {
  days: CalendarDay[];
  selectedDate: Date;
  onSelectDate: (day: CalendarDay) => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onToday: () => void;
  /** 'YYYY-MM-DD' keys of days that have shifts in the loaded data (draws the dot). */
  shiftDateKeys?: Set<string>;
}

export interface DateRibbonPillProps {
  day: CalendarDay;
  isSelected: boolean;
  hasShifts: boolean;
  onSelectDate: (day: CalendarDay) => void;
}

export const DateRibbonPill: React.FC<DateRibbonPillProps> = React.memo(({
  day,
  isSelected,
  hasShifts,
  onSelectDate,
}) => {
  const { theme } = useTheme();
  const textColor = isSelected ? theme.action.primaryText : theme.text.primary;
  return (
    <Pressable
      onPress={() => onSelectDate(day)}
      accessibilityRole="button"
      accessibilityLabel={strings.schedule.dayPillA11y(day.date, day.isToday, hasShifts)}
      accessibilityState={{ selected: isSelected }}
      style={({ pressed }) => [
        styles.pill,
        isSelected
          ? { backgroundColor: theme.action.primaryBg }
          : {
              backgroundColor: pressed ? theme.surface.hover : theme.surface.card,
              borderWidth: day.isToday ? 1.5 : 1,
              borderColor: day.isToday ? theme.brand.bright : theme.border.hairline,
            },
      ]}
    >
      <Text style={[styles.weekday, { color: textColor }]}>{strings.schedule.weekdayShort(day.date)}</Text>
      <Text style={[styles.date, { color: textColor }]}>{day.dayNumber}</Text>
      <View
        style={[
          styles.dot,
          {
            backgroundColor: hasShifts
              ? isSelected
                ? theme.fixed.onPrimaryDot
                : theme.brand.bright
              : 'transparent',
          },
        ]}
      />
    </Pressable>
  );
});

export const DateRibbon: React.FC<DateRibbonProps> = React.memo(({
  days,
  onSelectDate,
  onPrevWeek,
  onNextWeek,
  onToday,
  shiftDateKeys,
}) => {
  const { theme } = useTheme();
  const firstDay = days[0]?.date;
  const lastDay = days[6]?.date;
  const weekLabel = firstDay && lastDay ? formatWeekRangeLabel(firstDay, lastDay) : strings.tabs.schedule;

  return (
    <View style={styles.container}>
      <View style={styles.headerRow}>
        <Text style={[styles.weekLabel, { color: theme.text.secondary }]} numberOfLines={1} accessibilityLiveRegion="polite">
          {weekLabel}
        </Text>
        <View style={styles.nav}>
          <Button label={strings.common.today} variant="ghost" size="sm" onPress={onToday} accessibilityLabel={strings.ui.jumpToToday} />
          <CircleIconButton onPress={onPrevWeek} accessibilityLabel={strings.ui.previousWeek}>
            <ChevronLeft size={18} color={theme.text.primary} strokeWidth={2} />
          </CircleIconButton>
          <CircleIconButton onPress={onNextWeek} accessibilityLabel={strings.ui.nextWeek}>
            <ChevronRight size={18} color={theme.text.primary} strokeWidth={2} />
          </CircleIconButton>
        </View>
      </View>

      <View style={styles.strip}>
        {days.map((day) => (
          <DateRibbonPill
            key={day.dateString}
            day={day}
            isSelected={day.isSelected}
            hasShifts={Boolean(shiftDateKeys?.has(day.dateString))}
            onSelectDate={onSelectDate}
          />
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  container: {
    gap: spacing[2],
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  weekLabel: {
    ...typography.label,
    flexShrink: 1,
  },
  nav: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  strip: {
    flexDirection: 'row',
    gap: 6,
  },
  pill: {
    flex: 1,
    minHeight: 66,
    borderRadius: radii.card,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  weekday: {
    ...typography.badge,
    fontFamily: typography.caption.fontFamily,
    fontWeight: '500',
    letterSpacing: 0,
  },
  date: {
    ...typography.cardTitle,
    fontSize: 16,
    fontVariant: ['tabular-nums'],
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: radii.pill,
  },
});
