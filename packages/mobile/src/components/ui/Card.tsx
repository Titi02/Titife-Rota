/**
 * Rota UI Component — Card
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6.2 & Section 6.3
 */

import React from 'react';
import { View, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { spacing, radii, elevation } from '../../theme/spacing';

export interface CardProps {
  children: React.ReactNode;
  style?: ViewStyle;
  variant?: 'elevated' | 'outlined' | 'subtle';
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

export const Card: React.FC<CardProps> = ({
  children,
  style,
  variant = 'elevated',
  onPress,
  accessibilityLabel,
  accessibilityHint,
}) => {
  const { theme } = useTheme();

  const variantStyle: ViewStyle =
    variant === 'outlined'
      ? {
          backgroundColor: theme.surface.card,
          borderColor: theme.border.default,
          ...elevation.level0,
        }
      : variant === 'subtle'
      ? {
          backgroundColor: theme.canvas.subtle,
          borderColor: theme.border.subtle,
          ...elevation.level0,
        }
      : {
          backgroundColor: theme.surface.card,
          borderColor: theme.border.subtle,
          ...elevation.level1,
        };

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        style={({ pressed }) => [
          styles.base,
          variantStyle,
          pressed && { backgroundColor: theme.surface.inset },
          style,
        ]}
      >
        {children}
      </Pressable>
    );
  }

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      style={[styles.base, variantStyle, style]}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  base: {
    borderRadius: radii.lg,
    padding: spacing[4],
    borderWidth: 1,
    minHeight: spacing[12], // Flexible container avoiding fixed-height clipping
  },
});
