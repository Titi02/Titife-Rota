/**
 * Rota UI Component, DateTile
 * Compact calendar tile: short weekday, day number and (optionally) short month.
 * 'card' sits on mint surfaces (Request swap summary); 'mint' sits on white cards.
 * Authority: design-reference RequestSwap and MemberDetail
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface DateTileProps {
  weekday: string;
  day: string;
  month?: string;
  tone?: 'card' | 'mint';
  style?: ViewStyle;
}

export const DateTile: React.FC<DateTileProps> = ({ weekday, day, month, tone = 'card', style }) => {
  const { theme } = useTheme();
  const bg = tone === 'card' ? theme.surface.card : theme.accents.green.bg;
  const fg = theme.brand.subtleText;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.tile, { backgroundColor: bg }, style]}
    >
      <Text style={[styles.small, { color: fg }]}>{weekday}</Text>
      <Text style={[styles.day, { color: fg }]}>{day}</Text>
      {month ? <Text style={[styles.small, { color: fg }]}>{month}</Text> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  tile: {
    width: 56,
    minHeight: 64,
    borderRadius: radii.field,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 6,
    gap: 1,
  },
  small: {
    ...typography.badge,
    letterSpacing: 0,
  },
  day: {
    ...typography.figure,
    fontSize: 22,
    lineHeight: 26,
    fontVariant: ['tabular-nums'],
  },
});
