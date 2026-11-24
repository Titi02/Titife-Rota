/**
 * Rota UI Component, PeriodHeader
 * Previous and next circular buttons around a centred title (Jakarta 800, 20) and subtitle.
 * Used by the Week and Month modes of Schedule. The title is a polite live region.
 * Authority: design-reference ScheduleWeek, ScheduleMonth
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { CircleIconButton } from './ScreenHeader';

export interface PeriodHeaderProps {
  title: string;
  subtitle?: string;
  onPrev: () => void;
  onNext: () => void;
  prevLabel: string;
  nextLabel: string;
  style?: ViewStyle;
}

export const PeriodHeader: React.FC<PeriodHeaderProps> = ({
  title,
  subtitle,
  onPrev,
  onNext,
  prevLabel,
  nextLabel,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <View style={[styles.row, style]}>
      <CircleIconButton onPress={onPrev} accessibilityLabel={prevLabel}>
        <ChevronLeft size={18} color={theme.text.primary} strokeWidth={2} />
      </CircleIconButton>
      <View style={styles.center}>
        <Text accessibilityLiveRegion="polite" style={[styles.title, { color: theme.text.primary }]} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? <Text style={[styles.subtitle, { color: theme.text.muted }]}>{subtitle}</Text> : null}
      </View>
      <CircleIconButton onPress={onNext} accessibilityLabel={nextLabel}>
        <ChevronRight size={18} color={theme.text.primary} strokeWidth={2} />
      </CircleIconButton>
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  center: {
    flex: 1,
    alignItems: 'center',
    gap: 1,
  },
  title: {
    ...typography.title2,
  },
  subtitle: {
    ...typography.meta,
  },
});
