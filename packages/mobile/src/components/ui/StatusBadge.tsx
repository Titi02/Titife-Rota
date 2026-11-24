/**
 * Rota Mobile, StatusBadge (redesign)
 * Borderless pill on an accent family tint, Inter 600 at 11 (sm) or 12 (md).
 * The semantic variants map to accent families: success = green, warning = amber,
 * error = red, info = blue, brand = mint, neutral = grey-green. `accent` picks a family directly.
 * Authority: REDESIGN_HANDOFF.md sections 4.2 and 5
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { AccentName } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export type BadgeVariant =
  | 'success' // Published, Approved, Active, Scheduled
  | 'warning' // Pending colleague, Grace period, Open
  | 'error'   // Rejected, Overdue, Restricted
  | 'info'    // Pending approval, In progress
  | 'neutral' // Staff, Cancelled
  | 'brand';  // Manager, Selected, You

export interface StatusBadgeProps {
  label: string;
  variant?: BadgeVariant;
  /** Pick an accent family directly (overrides variant). */
  accent?: AccentName;
  size?: 'sm' | 'md';
  icon?: React.ReactNode;
  /** Show a leading dot in the text colour. Off by default (the design uses plain pills). */
  showDot?: boolean;
  style?: ViewStyle;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  variant = 'neutral',
  accent,
  size = 'sm',
  icon,
  showDot = false,
  style,
}) => {
  const { theme } = useTheme();
  const palette = accent
    ? { bg: theme.accents[accent].bg, text: theme.accents[accent].fg }
    : theme.semantic[variant] ?? theme.semantic.neutral;

  return (
    <View
      style={[
        styles.badgeBase,
        size === 'md' ? styles.md : styles.sm,
        { backgroundColor: palette.bg },
        style,
      ]}
    >
      {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
      {!icon && showDot ? <View style={[styles.dot, { backgroundColor: palette.text }]} /> : null}
      <Text style={[size === 'md' ? styles.textMd : styles.textSm, { color: palette.text }]}>{label}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badgeBase: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radii.pill,
  },
  sm: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  md: {
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  iconSlot: {
    marginRight: 4,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
    marginRight: 5,
  },
  textSm: {
    ...typography.badge,
    letterSpacing: 0,
  },
  textMd: {
    ...typography.badgeLg,
  },
});
