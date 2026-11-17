/**
 * Rota UI Component — Button
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 4.3, 6.3, 7.1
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
import { spacing, radii } from '../../theme/spacing';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive';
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

  // Ensure minimum 48x48pt touch target via hitSlop when button dimensions < 48pt
  let hitSlop: Insets | undefined;
  if (size === 'sm') {
    hitSlop = { top: 6, bottom: 6, left: 6, right: 6 };
  } else if (size === 'md') {
    hitSlop = { top: 2, bottom: 2, left: 2, right: 2 };
  }

  const getContainerVariantStyle = (pressed: boolean): ViewStyle => {
    if (disabled) {
      return {
        backgroundColor: variant === 'ghost' ? 'transparent' : theme.action.disabledBg,
        borderColor: 'transparent',
        borderWidth: variant === 'outline' ? 1.5 : 0,
      };
    }

    switch (variant) {
      case 'primary':
        return {
          backgroundColor: pressed ? theme.action.primaryPressed : theme.action.primaryBg,
          opacity: pressed ? 0.92 : 1,
        };
      case 'secondary':
        return {
          backgroundColor: pressed ? theme.action.secondaryPressed : theme.action.secondaryBg,
        };
      case 'outline':
        return {
          backgroundColor: pressed ? theme.action.outlinePressedBg : 'transparent',
          borderWidth: 1.5,
          borderColor: pressed ? theme.border.focused : theme.action.outlineBorder,
        };
      case 'ghost':
        return {
          backgroundColor: pressed ? theme.action.outlinePressedBg : 'transparent',
        };
      case 'destructive':
        return {
          backgroundColor: pressed ? theme.action.destructivePressed : theme.action.destructiveBg,
          opacity: pressed ? 0.92 : 1,
        };
    }
  };

  const getTextColor = (): string => {
    if (disabled) return theme.action.disabledText;
    switch (variant) {
      case 'primary':
        return theme.action.primaryText;
      case 'secondary':
        return theme.action.secondaryText;
      case 'outline':
      case 'ghost':
        return theme.action.outlineText;
      case 'destructive':
        return theme.action.destructiveText;
    }
  };

  const labelColor = getTextColor();

  return (
    <View
      style={[
        isFocused && !disabled && {
          borderRadius: radii.md + 3,
          borderWidth: 2,
          borderColor: theme.border.focused,
          padding: 2,
        },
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
          getContainerVariantStyle(pressed),
          isFocused && !style ? undefined : undefined,
        ]}
      >
        {isLoading ? (
          <ActivityIndicator size="small" color={labelColor} />
        ) : (
          <View style={styles.contentRow}>
            {leftIcon ? <View style={styles.iconLeft}>{leftIcon}</View> : null}
            <Text style={[styles.label, textSizeStyles[size], { color: labelColor }]}>
              {label}
            </Text>
            {rightIcon ? <View style={styles.iconRight}>{rightIcon}</View> : null}
          </View>
        )}
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.md,
    flexDirection: 'row',
    minWidth: spacing[12], // Guarantees >= 48pt width on compact sm buttons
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
    minHeight: 36,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1] + 2,
  },
  md: {
    minHeight: 44,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[2] + 2,
  },
  lg: {
    minHeight: 52,
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[3],
  },
});

const textSizeStyles = StyleSheet.create<Record<ButtonSize, TextStyle>>({
  sm: {
    ...typography.caption,
  },
  md: {
    ...typography.bodyMedium,
  },
  lg: {
    ...typography.headline,
  },
});
