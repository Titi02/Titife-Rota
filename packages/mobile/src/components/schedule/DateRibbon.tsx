/**
 * Rota Mobile — DateRibbon Component (Monday–Sunday Week Selector)
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6.3 & Section 8.3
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

export interface DateRibbonProps {
  days: CalendarDay[];
  selectedDate: Date;
  onSelectDate: (day: CalendarDay) => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onToday: () => void;
}

export const DateRibbon: React.FC<DateRibbonProps> = ({
  days,
  onSelectDate,
  onPrevWeek,
  onNextWeek,
  onToday,
}) => {
  const { theme } = useTheme();
  const firstDay = days[0]?.date;
  const lastDay = days[6]?.date;

  const headerTitle =
    firstDay && lastDay
      ? formatWeekRangeLabel(firstDay, lastDay)
      : strings.tabs.schedule;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.surface.card,
          borderColor: theme.border.subtle,
        },
      ]}
    >
      {/* Top Controls Row: Prev, Week Range, Next, Jump to Today */}
      <View style={styles.headerRow}>
        <View style={styles.navControls}>
          <Pressable
            onPress={onPrevWeek}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Previous week"
            style={({ pressed }) => [
              styles.chevronButton,
              {
                backgroundColor: pressed ? theme.action.secondaryPressed : theme.surface.inset,
              },
            ]}
          >
            <ChevronLeft size={20} color={theme.text.primary} strokeWidth={2} />
          </Pressable>

          <Text
            style={[styles.weekTitleText, { color: theme.text.primary }]}
            numberOfLines={1}
          >
            {headerTitle}
          </Text>

          <Pressable
            onPress={onNextWeek}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Next week"
            style={({ pressed }) => [
              styles.chevronButton,
              {
                backgroundColor: pressed ? theme.action.secondaryPressed : theme.surface.inset,
              },
            ]}
          >
            <ChevronRight size={20} color={theme.text.primary} strokeWidth={2} />
          </Pressable>
        </View>

        <Pressable
          onPress={onToday}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Jump to today"
          style={({ pressed }) => [
            styles.todayButton,
            {
              backgroundColor: pressed ? theme.brand.subtleBg : theme.surface.inset,
              borderColor: theme.border.subtle,
            },
          ]}
        >
          <Text style={[styles.todayButtonText, { color: theme.brand.accent }]}>
            {strings.common.today}
          </Text>
        </Pressable>
      </View>

      {/* Monday–Sunday 7-Day Ribbon Strip */}
      <View style={styles.ribbonStrip}>
        {days.map((day) => {
          const isSelected = day.isSelected;
          const isToday = day.isToday;

          const dayLabel = `${day.dayOfWeekName}, ${day.dayNumber}${isToday ? ', today' : ''
            }${isSelected ? ', selected' : ''}`;

          return (
            <Pressable
              key={day.dateString}
              onPress={() => onSelectDate(day)}
              accessibilityRole="button"
              accessibilityLabel={dayLabel}
              accessibilityState={{ selected: isSelected }}
              style={({ pressed }) => [
                styles.dayCell,
                isSelected && {
                  backgroundColor: theme.brand.subtleBg,
                  borderColor: theme.brand.accent,
                },
                pressed && !isSelected && { backgroundColor: theme.surface.inset },
              ]}
            >
              <Text
                style={[
                  styles.dayNameText,
                  { color: isSelected ? theme.brand.subtleText : theme.text.muted },
                  isSelected && styles.dayNameTextSelected,
                ]}
              >
                {day.dayOfWeekName}
              </Text>

              <Text
                style={[
                  styles.dayNumberText,
                  {
                    color: isSelected
                      ? theme.brand.subtleText
                      : isToday
                        ? theme.brand.accent
                        : theme.text.primary,
                  },
                  (isSelected || isToday) && styles.dayNumberEmphasis,
                ]}
              >
                {day.dayNumber}
              </Text>

              {isToday ? (
                <View
                  style={[
                    styles.todayDot,
                    {
                      backgroundColor: isSelected
                        ? theme.brand.subtleText
                        : theme.brand.accent,
                    },
                  ]}
                />
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderRadius: radii.lg,
    padding: spacing[3],
    marginBottom: spacing[4],
    borderWidth: 1,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[3],
    paddingHorizontal: spacing[1],
    gap: spacing[2],
  },
  navControls: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  chevronButton: {
    minWidth: 36,
    minHeight: 36,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekTitleText: {
    ...typography.bodyMedium,
    fontWeight: '600',
    marginHorizontal: spacing[2],
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  todayButton: {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1] + 2,
    borderRadius: radii.full,
    borderWidth: 1,
    minHeight: 34,
    minWidth: spacing[12],
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayButtonText: {
    ...typography.caption,
    fontWeight: '600',
  },
  ribbonStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  dayCell: {
    flex: 1,
    minHeight: 56, // Exceeds 48pt minimum touch target height
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    paddingVertical: spacing[1] + 2,
    marginHorizontal: 2,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  dayNameText: {
    ...typography.badge,
    fontSize: 10,
    marginBottom: 2,
  },
  dayNameTextSelected: {
    fontFamily: typography.headline.fontFamily,
  },
  dayNumberText: {
    ...typography.numeralMd,
    fontSize: 16,
    lineHeight: 20,
  },
  dayNumberEmphasis: {
    fontWeight: '700',
  },
  todayDot: {
    width: 4,
    height: 4,
    borderRadius: radii.full,
    marginTop: 2,
  },
});
