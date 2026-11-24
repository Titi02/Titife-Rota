/**
 * Rota UI Component, Button (redesign)
 * Every variant is a fully rounded pill.
 * - primary: solid dark green, 54 high at lg
 * - secondary / outline: card-coloured pill with the field border and dark text
 * - accentOutline: card-coloured pill with a 1.5pt mint border and link-coloured text (Welcome)
 * - ghost: text only, link colour
 * - destructive: solid red pill
 * - dangerOutline: card-coloured pill with a soft red border and red text (Sign out, Revoke)
 * - tonal: mint pill
 * Disabled keeps the variant look at 55% opacity so the action stays visible but dimmed.
 * Authority: REDESIGN_HANDOFF.md section 5
 */

import React, { useState } from 'react';
import {
  Pressable,
  Text,
  ActivityIndicator,
  StyleSheet,
  View,
  ViewStyle,
  TextStyle,
  Insets,
} from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, MIN_TOUCH_TARGET } from '../../theme/spacing';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'accentOutline'
  | 'ghost'
  | 'destructive'
  | 'dangerOutline'
  | 'tonal';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  isLoading?: boolean;
  isDisabled?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityHint?: string;
  style?: ViewStyle;
}

const HEIGHT: Record<ButtonSize, number> = { sm: 36, md: 48, lg: 54 };
export const DISABLED_OPACITY = 0.55;

export const Button: React.FC<ButtonProps> = ({
  label,
  variant = 'primary',
  size = 'md',
  isLoading = false,
  isDisabled = false,
  leftIcon,
  rightIcon,
  onPress,
  accessibilityLabel,
  accessibilityHint,
  style,
}) => {
  const { theme } = useTheme();
  const [isFocused, setIsFocused] = useState(false);
  const disabled = isDisabled || isLoading;

  // Small pills are drawn under 48pt; hitSlop makes up the touch target.
  const shortfall = Math.max(0, (MIN_TOUCH_TARGET - HEIGHT[size]) / 2);
  const hitSlop: Insets | undefined =
    shortfall > 0 ? { top: shortfall, bottom: shortfall, left: 4, right: 4 } : undefined;

  const containerStyle = (pressed: boolean): ViewStyle => {
    switch (variant) {
      case 'primary':
        return { backgroundColor: pressed ? theme.action.primaryPressed : theme.action.primaryBg };
      case 'secondary':
      case 'outline':
        return {
          backgroundColor: pressed ? theme.action.outlinePressedBg : theme.surface.card,
          borderWidth: 1,
          borderColor: theme.action.outlineBorder,
        };
      case 'accentOutline':
        return {
          backgroundColor: pressed ? theme.surface.hover : theme.surface.card,
          borderWidth: 1.5,
          borderColor: theme.brand.subtleBorder,
        };
      case 'ghost':
        return { backgroundColor: pressed ? theme.surface.hover : 'transparent' };
      case 'destructive':
        return {
          backgroundColor: pressed ? theme.action.destructivePressed : theme.action.destructiveBg,
        };
      case 'dangerOutline':
        return {
          backgroundColor: pressed ? theme.semantic.error.bg : theme.surface.card,
          borderWidth: 1,
          borderColor: theme.semantic.error.border,
        };
      case 'tonal':
        return {
          backgroundColor: pressed ? theme.action.secondaryPressed : theme.action.secondaryBg,
        };
    }
  };

  const labelColor = (pressed: boolean): string => {
    switch (variant) {
      case 'primary':
        return theme.action.primaryText;
      case 'secondary':
      case 'outline':
        return theme.action.outlineText;
      case 'ghost':
      case 'accentOutline':
        return pressed ? theme.action.linkPressed : theme.action.link;
      case 'destructive':
        return theme.action.destructiveText;
      case 'dangerOutline':
        return theme.semantic.error.text;
      case 'tonal':
        return theme.action.secondaryText;
    }
  };

  return (
    <View
      style={[
        styles.focusFrame,
        isFocused && !disabled && { borderColor: theme.brand.bright },
        style,
      ]}
    >
      <Pressable
        onPress={onPress}
        disabled={disabled}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled, busy: isLoading }}
        hitSlop={hitSlop}
        style={({ pressed }) => [
          styles.base,
          sizeStyles[size],
          containerStyle(pressed && !disabled),
          disabled && styles.disabled,
        ]}
      >
        {({ pressed }) => {
          const color = labelColor(pressed && !disabled);
          return isLoading ? (
            <ActivityIndicator size="small" color={color} />
          ) : (
            <View style={styles.contentRow}>
              {leftIcon ? <View style={styles.iconLeft}>{leftIcon}</View> : null}
              <Text style={[styles.label, textSizeStyles[size], { color }]}>{label}</Text>
              {rightIcon ? <View style={styles.iconRight}>{rightIcon}</View> : null}
            </View>
          );
        }}
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  // Transparent 2px frame that turns brand-bright on keyboard focus (outline with 2px offset).
  focusFrame: {
    borderRadius: radii.pill,
    borderWidth: 2,
    borderColor: 'transparent',
    margin: -4,
    padding: 2,
  },
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    borderRadius: radii.pill,
    minWidth: MIN_TOUCH_TARGET,
  },
  disabled: {
    opacity: DISABLED_OPACITY,
  },
  contentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 1,
  },
  iconLeft: {
    marginRight: spacing[2],
  },
  iconRight: {
    marginLeft: spacing[2],
  },
  label: {
    textAlign: 'center',
    flexShrink: 1,
  },
});

const sizeStyles = StyleSheet.create<Record<ButtonSize, ViewStyle>>({
  sm: {
    minHeight: HEIGHT.sm,
    paddingHorizontal: 14,
    paddingVertical: spacing[1],
  },
  md: {
    minHeight: HEIGHT.md,
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[2],
  },
  lg: {
    minHeight: HEIGHT.lg,
    paddingHorizontal: spacing[6],
    paddingVertical: spacing[3],
  },
});

const textSizeStyles = StyleSheet.create<Record<ButtonSize, TextStyle>>({
  sm: {
    ...typography.label,
  },
  md: {
    ...typography.button,
  },
  lg: {
    ...typography.button,
    fontSize: 16,
    lineHeight: 22,
  },
});
