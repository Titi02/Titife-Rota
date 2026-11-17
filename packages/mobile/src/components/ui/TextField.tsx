/**
 * Rota UI Component — TextField
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 5.3, 7.2, 8.3
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  StyleSheet,
  Pressable,
  ViewStyle,
  KeyboardTypeOptions,
} from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';

export interface TextFieldProps {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  onBlur?: () => void;
  onFocus?: () => void;
  placeholder?: string;
  helperText?: string;
  errorText?: string;
  isSecure?: boolean;
  isDisabled?: boolean;
  multiline?: boolean;
  numberOfLines?: number;
  maxLength?: number;
  leftIcon?: React.ReactNode;
  rightAccessory?: React.ReactNode;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  accessibilityLabel: string;
  accessibilityHint?: string;
  style?: ViewStyle;
}

export const TextField: React.FC<TextFieldProps> = ({
  label,
  value,
  onChangeText,
  onBlur,
  onFocus,
  placeholder,
  helperText,
  errorText,
  isSecure = false,
  isDisabled = false,
  multiline = false,
  numberOfLines = 1,
  maxLength,
  leftIcon,
  rightAccessory,
  keyboardType = 'default',
  autoCapitalize = 'none',
  autoCorrect = false,
  accessibilityLabel,
  accessibilityHint,
  style,
}) => {
  const { theme } = useTheme();
  const [isFocused, setIsFocused] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const hasError = Boolean(errorText);

  let borderColor: string = theme.border.default;
  let borderWidth = 1;

  if (hasError) {
    borderColor = theme.border.error;
    borderWidth = 2;
  } else if (isFocused) {
    borderColor = theme.border.focused;
    borderWidth = 2;
  } else if (isDisabled) {
    borderColor = theme.border.subtle;
    borderWidth = 1;
  }

  return (
    <View style={[styles.container, style]}>
      <Text style={[styles.label, { color: theme.text.secondary }]}>{label}</Text>

      <View
        style={[
          styles.inputContainer,
          multiline && styles.multilineContainer,
          {
            borderColor,
            borderWidth,
            backgroundColor: isDisabled ? theme.surface.inset : theme.surface.card,
          },
        ]}
      >
        {leftIcon ? <View style={styles.leftIcon}>{leftIcon}</View> : null}

        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.text.placeholder}
          secureTextEntry={isSecure && !showPassword}
          editable={!isDisabled}
          multiline={multiline}
          numberOfLines={multiline ? numberOfLines : 1}
          maxLength={maxLength}
          textAlignVertical={multiline ? 'top' : 'center'}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          onFocus={() => {
            setIsFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setIsFocused(false);
            onBlur?.();
          }}
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={accessibilityHint}
          accessibilityState={{ disabled: isDisabled }}
          style={[
            styles.input,
            multiline && styles.multilineInput,
            { color: isDisabled ? theme.text.muted : theme.text.primary },
          ]}
        />

        {isSecure && Boolean(value && value.length > 0) && (
          <Pressable
            onPress={() => setShowPassword(!showPassword)}
            accessibilityRole="button"
            accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            style={styles.toggleButton}
          >
            {showPassword ? (
              <EyeOff size={20} color={theme.brand.accent} strokeWidth={2} />
            ) : (
              <Eye size={20} color={theme.brand.accent} strokeWidth={2} />
            )}
          </Pressable>
        )}

        {rightAccessory ? <View style={styles.rightAccessory}>{rightAccessory}</View> : null}
      </View>

      {hasError ? (
        <Text
          style={[styles.errorText, { color: theme.semantic.error.text }]}
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
        >
          {errorText}
        </Text>
      ) : helperText ? (
        <Text style={[styles.helperText, { color: theme.text.muted }]}>
          {helperText}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: spacing[4],
    width: '100%',
  },
  label: {
    ...typography.bodyMedium,
    marginBottom: spacing[2],
  },
  inputContainer: {
    minHeight: spacing[12], // 48pt minimum, expands gracefully under 200% font scaling
    borderRadius: radii.md,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
  },
  multilineContainer: {
    alignItems: 'flex-start',
    paddingVertical: spacing[2] + 2,
    minHeight: 96,
  },
  leftIcon: {
    marginRight: spacing[2],
  },
  rightAccessory: {
    marginLeft: spacing[2],
  },
  input: {
    flex: 1,
    minHeight: 36,
    ...typography.body,
    paddingVertical: spacing[1],
  },
  multilineInput: {
    minHeight: 72,
  },
  toggleButton: {
    minWidth: 36,
    minHeight: 36,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: spacing[1],
  },
  errorText: {
    ...typography.caption,
    marginTop: spacing[1],
  },
  helperText: {
    ...typography.meta,
    marginTop: spacing[1],
  },
});
