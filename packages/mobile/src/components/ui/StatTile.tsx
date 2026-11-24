/**
 * Rota UI Component, StatTile
 * A number over a short label on an accent tint (Schedule day summary, Week stats).
 * - size 'sm': 15/600 figure, radius 12 (day summary)
 * - size 'md': Jakarta 800 20 figure, radius 16 (week stats)
 * Authority: REDESIGN_HANDOFF.md section 5; design-reference Schedule, ScheduleWeek
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { AccentName } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface StatTileProps {
  value: string | number;
  label: string;
  accent?: AccentName;
  size?: 'sm' | 'md';
  style?: ViewStyle;
}

export const StatTile: React.FC<StatTileProps> = ({ value, label, accent = 'green', size = 'sm', style }) => {
  const { theme } = useTheme();
  const family = theme.accents[accent];
  const md = size === 'md';
  return (
    <View
      accessible
      accessibilityLabel={`${value} ${label}`}
      style={[md ? styles.md : styles.sm, { backgroundColor: family.bg }, style]}
    >
      <Text style={[md ? styles.valueMd : styles.valueSm, { color: family.fg }]}>{value}</Text>
      <Text style={[styles.label, { color: family.fg }]}>{label}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  sm: {
    minWidth: 52,
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: radii.tile,
  },
  md: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: radii.card,
  },
  valueSm: {
    ...typography.cardTitle,
    fontVariant: ['tabular-nums'],
  },
  valueMd: {
    ...typography.figure,
    fontSize: 20,
    lineHeight: 26,
  },
  label: {
    ...typography.badge,
    fontFamily: typography.meta.fontFamily,
    fontWeight: '400',
    letterSpacing: 0,
  },
});
