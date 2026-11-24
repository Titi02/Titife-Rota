/**
 * Rota UI Component, Card (redesign)
 * White card with a hairline border, radius 16 (list cards) or 20 (form cards, grouped lists).
 * No resting shadow; a very soft shadow appears only while pressed.
 * Variants:
 * - elevated (default) / outlined: card surface, hairline border
 * - subtle: inset mint-white surface
 * - mint: brand mint fill, no border, radius 24 (Shift detail summary, Time zone selection)
 * - dashed: dashed border for empty states and placeholders
 * The Onboarding gradient banner is its own component (HeroBanner).
 * Authority: REDESIGN_HANDOFF.md sections 4.6 and 5
 */

import React from 'react';
import { View, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { spacing, radii, shadows } from '../../theme/spacing';

export type CardVariant = 'elevated' | 'outlined' | 'subtle' | 'mint' | 'dashed';

export interface CardProps {
  children: React.ReactNode;
  style?: ViewStyle;
  variant?: CardVariant;
  /** 'card' = 16 (list cards), 'group' = 20 (form cards, grouped lists). */
  radius?: 'card' | 'group';
  onPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

export const Card: React.FC<CardProps> = ({
  children,
  style,
  variant = 'elevated',
  radius = 'card',
  onPress,
  accessibilityLabel,
  accessibilityHint,
}) => {
  const { theme } = useTheme();
  const borderRadius = radius === 'group' ? radii.group : radii.card;

  const variantStyle: ViewStyle =
    variant === 'subtle'
      ? { backgroundColor: theme.surface.inset, borderColor: theme.border.hairline }
      : variant === 'mint'
      ? { backgroundColor: theme.brand.subtleBg, borderColor: 'transparent', borderRadius: 24 }
      : variant === 'dashed'
      ? { backgroundColor: theme.surface.card, borderColor: theme.border.dashed, borderStyle: 'dashed' }
      : { backgroundColor: theme.surface.card, borderColor: theme.border.hairline };

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        style={({ pressed }) => [
          styles.base,
          { borderRadius },
          variantStyle,
          pressed && {
            backgroundColor: theme.surface.hover,
            shadowColor: theme.shadow.card,
            ...shadows.card,
          },
          style,
        ]}
      >
        {children}
      </Pressable>
    );
  }

  return (
    <View accessibilityLabel={accessibilityLabel} style={[styles.base, { borderRadius }, variantStyle, style]}>
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  base: {
    padding: spacing[4],
    borderWidth: 1,
    minHeight: spacing[12], // flexible container, no fixed-height clipping
  },
});
