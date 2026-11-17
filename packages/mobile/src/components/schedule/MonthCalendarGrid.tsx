/**
 * Rota Mobile — MonthCalendarGrid Component (Monday–Sunday Monthly View)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.4 & FR-049
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 6.3 & Section 7.3
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { MonthCalendarCell } from '../../types/schedule';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';
import { formatMonthYearLabel } from '../../utils/dateUtils';

const WEEKDAY_HEADERS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

export interface MonthCalendarGridProps {
  anchorDate: Date;
  cells: MonthCalendarCell[];
  onSelectDate: (cell: MonthCalendarCell) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onToday: () => void;
}

export const MonthCalendarGrid: React.FC<MonthCalendarGridProps> = ({
  anchorDate,
  cells,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
  onToday,
}) => {
  const { theme } = useTheme();
  const monthLabel = formatMonthYearLabel(anchorDate);

  // Chunk flat array of 35 or 42 cells into clean 7-column rows
  const rows: MonthCalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    rows.push(cells.slice(i, i + 7));
  }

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
      {/* Header Controls */}
      <View style={styles.headerRow}>
        <View style={styles.navControls}>
          <Pressable
            onPress={onPrevMonth}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Previous month"
            style={({ pressed }) => [
              styles.chevronButton,
              {
                backgroundColor: pressed
                  ? theme.action.secondaryPressed
                  : theme.surface.inset,
              },
            ]}
          >
            <ChevronLeft size={20} color={theme.text.primary} strokeWidth={2} />
          </Pressable>

          <Text style={[styles.monthTitle, { color: theme.text.primary }]} numberOfLines={1}>
            {monthLabel}
          </Text>

          <Pressable
            onPress={onNextMonth}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            accessibilityRole="button"
            accessibilityLabel="Next month"
            style={({ pressed }) => [
              styles.chevronButton,
              {
                backgroundColor: pressed
                  ? theme.action.secondaryPressed
                  : theme.surface.inset,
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
          accessibilityLabel="Jump to current month and today"
          style={({ pressed }) => [
            styles.todayButton,
            {
              backgroundColor: pressed ? theme.brand.subtleBg : theme.surface.inset,
              borderColor: theme.border.subtle,
            },
          ]}
        >
          <Text style={[styles.todayText, { color: theme.brand.accent }]}>
            {strings.common.today}
          </Text>
        </Pressable>
      </View>

      {/* Weekday Header Row */}
      <View style={styles.weekdayHeaderRow}>
        {WEEKDAY_HEADERS.map((label) => (
          <View key={label} style={styles.weekdayCell}>
            <Text style={[styles.weekdayText, { color: theme.text.muted }]}>
              {label}
            </Text>
          </View>
        ))}
      </View>

      {/* Month Rows */}
      <View style={styles.gridRows}>
        {rows.map((row, rowIndex) => (
          <View key={`row-${rowIndex}`} style={styles.weekRow}>
            {row.map((cell) => {
              const selectedBg = theme.action.primaryBg;
              const selectedFg = theme.action.primaryText;

              return (
                <Pressable
                  key={cell.dateString}
                  onPress={() => onSelectDate(cell)}
                  accessibilityRole="button"
                  accessibilityLabel={`${cell.date.toDateString()}${
                    cell.shiftCount > 0 ? `, ${cell.shiftCount} shifts` : ''
                  }`}
                  accessibilityState={{ selected: cell.isSelected }}
                  style={({ pressed }) => [
                    styles.dayCell,
                    cell.isSelected && { backgroundColor: selectedBg },
                    !cell.isSelected &&
                      cell.isToday && {
                        backgroundColor: theme.brand.subtleBg,
                        borderColor: theme.brand.subtleBorder,
                        borderWidth: 1,
                      },
                    pressed && !cell.isSelected && { backgroundColor: theme.surface.inset },
                  ]}
                >
                  <Text
                    style={[
                      styles.dayNumber,
                      {
                        color: cell.isSelected
                          ? selectedFg
                          : cell.isCurrentMonth
                            ? cell.isToday
                              ? theme.brand.accent
                              : theme.text.primary
                            : theme.text.muted,
                      },
                    ]}
                  >
                    {cell.dayNumber}
                  </Text>

                  <View style={styles.dotSlot}>
                    {cell.shiftCount > 0 ? (
                      <View
                        style={[
                          styles.shiftDot,
                          {
                            backgroundColor: cell.isSelected
                              ? selectedFg
                              : cell.hasMyShift
                                ? theme.brand.accent
                                : theme.text.secondary,
                          },
                        ]}
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[3],
    marginBottom: spacing[3],
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing[3],
    gap: spacing[2],
  },
  navControls: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    gap: spacing[2],
  },
  chevronButton: {
    width: 44,
    height: 44,
    borderRadius: radii.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  monthTitle: {
    ...typography.headline,
    flex: 1,
    textAlign: 'center',
  },
  todayButton: {
    minHeight: 44,
    paddingHorizontal: spacing[3],
    borderRadius: radii.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  todayText: {
    ...typography.caption,
    fontWeight: '700',
  },
  weekdayHeaderRow: {
    flexDirection: 'row',
    marginBottom: spacing[1],
  },
  weekdayCell: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing[1],
  },
  weekdayText: {
    ...typography.badge,
  },
  gridRows: {
    gap: 2,
  },
  weekRow: {
    flexDirection: 'row',
    gap: 2,
  },
  dayCell: {
    flex: 1,
    minHeight: 44,
    borderRadius: radii.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing[1],
  },
  dayNumber: {
    ...typography.numeralMd,
    fontSize: 14,
    lineHeight: 18,
  },
  dotSlot: {
    height: 6,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 2,
  },
  shiftDot: {
    width: 5,
    height: 5,
    borderRadius: radii.full,
  },
});

