/**
 * Rota Mobile — StatusBadge Component
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 3.2, 5.2 & Section 7.4
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle, TextStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';

export type BadgeVariant =
  | 'success' // e.g. Published, Approved, Active, Owner
  | 'warning' // e.g. Pending Colleague, Grace Period
  | 'error'   // e.g. Rejected, Overdue, Restricted
  | 'info'    // e.g. Pending Manager, In Progress
  | 'neutral' // e.g. Scheduled, Staff, Cancelled
  | 'brand';  // e.g. Manager, Selected, You

export interface StatusBadgeProps {
  label: string;
  variant?: BadgeVariant;
  size?: 'sm' | 'md';
  icon?: React.ReactNode;
  style?: ViewStyle;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({
  label,
  variant = 'neutral',
  size = 'md',
  icon,
  style,
}) => {
  const { theme } = useTheme();
  const palette = theme.semantic[variant] ?? theme.semantic.neutral;
  const sizeConfig = getSizeStyles(size);

  return (
    <View
      style={[
        styles.badgeBase,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
        },
        sizeConfig.container,
        style,
      ]}
    >
      {icon ? <View style={styles.iconSlot}>{icon}</View> : null}
      <Text style={[styles.textBase, { color: palette.text }, sizeConfig.text]}>
        {label}
      </Text>
    </View>
  );
};

function getSizeStyles(size: 'sm' | 'md'): { container: ViewStyle; text: TextStyle } {
  switch (size) {
    case 'sm':
      return {
        container: {
          paddingHorizontal: spacing[2],
          paddingVertical: 2,
        },
        text: {
          ...typography.badge,
          fontSize: 10,
          lineHeight: 13,
        },
      };
    case 'md':
    default:
      return {
        container: {
          paddingHorizontal: spacing[2],
          paddingVertical: spacing[1] - 1,
        },
        text: {
          ...typography.badge,
        },
      };
  }
}

const styles = StyleSheet.create({
  badgeBase: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: radii.full,
  },
  iconSlot: {
    marginRight: spacing[1],
  },
  textBase: {
    ...typography.badge,
  },
});
