/**
 * Rota Mobile — DayBar Component (Single-Day Navigator)
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6.3 & Section 7.3
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';
import { formatCalendarHeaderTitle, isSameCalendarDay } from '../../utils/dateUtils';

export interface DayBarProps {
  selectedDate: Date;
  todayDate?: Date;
  onPrevDay: () => void;
  onNextDay: () => void;
  onToday: () => void;
}

export const DayBar: React.FC<DayBarProps> = ({
  selectedDate,
  todayDate,
  onPrevDay,
  onNextDay,
  onToday,
}) => {
  const { theme } = useTheme();
  const isToday = isSameCalendarDay(selectedDate, todayDate ?? new Date());
  const dateLabel = formatCalendarHeaderTitle(selectedDate);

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
      <View style={styles.navControls}>
        <Pressable
          onPress={onPrevDay}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Previous day"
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

        <View style={styles.titleBlock}>
          <Text style={[styles.dateTitle, { color: theme.text.primary }]} numberOfLines={1}>
            {dateLabel}
          </Text>
          {isToday && (
            <Text style={[styles.todayTag, { color: theme.brand.accent }]}>
              {strings.common.today}
            </Text>
          )}
        </View>

        <Pressable
          onPress={onNextDay}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel="Next day"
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

      {!isToday && (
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
          <Text style={[styles.todayText, { color: theme.brand.accent }]}>
            {strings.common.today}
          </Text>
        </Pressable>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[3],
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
  titleBlock: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dateTitle: {
    ...typography.headline,
    textAlign: 'center',
  },
  todayTag: {
    ...typography.badge,
    marginTop: 2,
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
});

