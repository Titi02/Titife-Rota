/**
 * Rota Mobile, MonthCalendarGrid (redesign, Monday first)
 * Period header (previous, month title, next), then a white card (radius 22) with the weekday
 * header and a 6-row grid of 48pt cells: up to three role-coloured dots per day, today outlined
 * on mint, selected day filled dark green, days outside the month dimmed. Optional legend below.
 * Authority: REDESIGN_HANDOFF.md Appendix A (Month); design-reference ScheduleMonth
 * Behaviour per PRD Section 5.4 and FR-049 is unchanged (same props and callbacks).
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { MonthCalendarCell } from '../../types/schedule';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';
import { formatMonthYearLabel } from '../../utils/dateUtils';
import { PeriodHeader } from '../ui/PeriodHeader';
import { Button } from '../ui/Button';

export interface MonthLegendItem {
  label: string;
  color: string;
}

export interface MonthCalendarGridProps {
  anchorDate: Date;
  cells: MonthCalendarCell[];
  onSelectDate: (cell: MonthCalendarCell) => void;
  onPrevMonth: () => void;
  onNextMonth: () => void;
  onToday?: () => void;
  /** Line under the month title (for example "41 shifts"). */
  subtitle?: string;
  /** Up to three role colours per day, keyed by 'YYYY-MM-DD'. Falls back to one brand dot. */
  dotColorsByDate?: Record<string, string[]>;
  legend?: MonthLegendItem[];
}

export const MonthCalendarGrid: React.FC<MonthCalendarGridProps> = ({
  anchorDate,
  cells,
  onSelectDate,
  onPrevMonth,
  onNextMonth,
  onToday,
  subtitle,
  dotColorsByDate,
  legend,
}) => {
  const { theme } = useTheme();
  const monthLabel = formatMonthYearLabel(anchorDate);

  const rows: MonthCalendarCell[][] = [];
  for (let i = 0; i < cells.length; i += 7) {
    rows.push(cells.slice(i, i + 7));
  }

  return (
    <View style={styles.wrapper}>
      <PeriodHeader
        title={monthLabel}
        subtitle={subtitle}
        onPrev={onPrevMonth}
        onNext={onNextMonth}
        prevLabel={strings.ui.previousMonth}
        nextLabel={strings.ui.nextMonth}
      />

      {onToday ? (
        <View style={styles.todayRow}>
          <Button
            label={strings.common.today}
            variant="ghost"
            size="sm"
            onPress={onToday}
            accessibilityLabel={strings.ui.jumpToToday}
          />
        </View>
      ) : null}

      <View style={[styles.card, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }]}>
        <View style={styles.weekdayRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          {strings.ui.weekdaysShort.map((label) => (
            <Text key={label} style={[styles.weekdayText, { color: theme.text.placeholder }]}>
              {label}
            </Text>
          ))}
        </View>

        <View style={styles.grid} accessibilityLabel={monthLabel}>
          {rows.map((row, rowIndex) => (
            <View key={`row-${rowIndex}`} style={styles.weekRow}>
              {row.map((cell) => {
                const dots =
                  cell.shiftCount > 0
                    ? (dotColorsByDate?.[cell.dateString] ?? [theme.brand.bright]).slice(0, 3)
                    : [];
                const numberColor = cell.isSelected
                  ? theme.action.primaryText
                  : cell.isCurrentMonth
                  ? theme.text.primary
                  : theme.text.disabled;

                return (
                  <Pressable
                    key={cell.dateString}
                    onPress={() => onSelectDate(cell)}
                    accessibilityRole="button"
                    accessibilityLabel={`${cell.date.toDateString()}${
                      cell.shiftCount > 0 ? `, ${strings.ui.dayShiftCount(cell.shiftCount)}` : ''
                    }`}
                    accessibilityState={{ selected: cell.isSelected }}
                    hitSlop={{ top: 1, bottom: 1 }}
                    style={({ pressed }) => [
                      styles.cell,
                      cell.isSelected && { backgroundColor: theme.action.primaryBg },
                      !cell.isSelected &&
                        cell.isToday && {
                          backgroundColor: theme.brand.subtleBg,
                          borderWidth: 1.5,
                          borderColor: theme.brand.bright,
                        },
                      pressed && !cell.isSelected && !cell.isToday && { backgroundColor: theme.surface.hover },
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayNumber,
                        { color: numberColor },
                        (cell.isSelected || cell.isToday) && styles.dayNumberStrong,
                      ]}
                    >
                      {cell.dayNumber}
                    </Text>
                    <View style={styles.dots}>
                      {dots.map((color, i) => (
                        <View
                          key={i}
                          style={[
                            styles.dot,
                            { backgroundColor: cell.isSelected ? theme.action.primaryText : color },
                          ]}
                        />
                      ))}
                    </View>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </View>

      {legend && legend.length > 0 ? (
        <View style={styles.legend} accessibilityLabel={strings.ui.legendLabel}>
          {legend.map((item) => (
            <View key={item.label} style={styles.legendItem}>
              <View style={[styles.dot, { backgroundColor: item.color }]} />
              <Text style={[styles.legendText, { color: theme.text.secondary }]}>{item.label}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    gap: spacing[3],
    marginBottom: spacing[3],
  },
  todayRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    marginTop: -spacing[2],
  },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    paddingTop: spacing[3],
    paddingHorizontal: spacing[2],
    paddingBottom: 10,
    gap: 6,
  },
  weekdayRow: {
    flexDirection: 'row',
  },
  weekdayText: {
    ...typography.badge,
    flex: 1,
    textAlign: 'center',
    paddingVertical: 4,
    letterSpacing: 0,
  },
  grid: {
    gap: 2,
  },
  weekRow: {
    flexDirection: 'row',
    gap: 2,
  },
  cell: {
    flex: 1,
    minHeight: 48,
    borderRadius: radii.field,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  dayNumber: {
    ...typography.numeralMd,
    fontSize: 14,
    lineHeight: 18,
  },
  dayNumberStrong: {
    fontFamily: typography.cardTitle.fontFamily,
    fontWeight: '600',
  },
  dots: {
    flexDirection: 'row',
    gap: 3,
    height: 6,
    alignItems: 'center',
  },
  dot: {
    width: 5,
    height: 5,
    borderRadius: radii.pill,
  },
  legend: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: spacing[4],
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendText: {
    ...typography.meta,
  },
});
