/**
 * Rota UI Component, TextField (redesign)
 * 54pt field, radius 14, label above (13/600, text.strong), optional leading icon,
 * trailing action (show/hide password or custom accessory), 3px focus ring, inline 12px error.
 * The boundary uses the accessible border.default (SC 1.4.11), not the softer design border.
 * The field grows with font scaling: no fixed height.
 * Authority: REDESIGN_HANDOFF.md sections 4.3 and 5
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
  Platform,
} from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, MIN_TOUCH_TARGET } from '../../theme/spacing';
import { strings } from '../../strings/en';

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
  /** Controlled show/hide state for secure fields (lets one toggle drive every field on a screen). */
  isSecureVisible?: boolean;
  onToggleSecureVisible?: () => void;
  /** Override the toggle's labels (for example "Show passwords" when it controls several fields). */
  secureToggleLabels?: { show: string; hide: string };
  isDisabled?: boolean;
  multiline?: boolean;
  numberOfLines?: number;
  maxLength?: number;
  leftIcon?: React.ReactNode;
  rightAccessory?: React.ReactNode;
  /** Optional element on the label row, right-aligned (for example "Forgot password?"). */
  labelAccessory?: React.ReactNode;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  autoComplete?: React.ComponentProps<typeof TextInput>['autoComplete'];
  textContentType?: React.ComponentProps<typeof TextInput>['textContentType'];
  returnKeyType?: React.ComponentProps<typeof TextInput>['returnKeyType'];
  onSubmitEditing?: () => void;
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
  isSecureVisible,
  onToggleSecureVisible,
  secureToggleLabels,
  isDisabled = false,
  multiline = false,
  numberOfLines = 1,
  maxLength,
  leftIcon,
  rightAccessory,
  labelAccessory,
  keyboardType = 'default',
  autoCapitalize = 'none',
  autoCorrect = false,
  autoComplete,
  textContentType,
  returnKeyType,
  onSubmitEditing,
  accessibilityLabel,
  accessibilityHint,
  style,
}) => {
  const { theme } = useTheme();
  const [isFocused, setIsFocused] = useState(false);
  const [localVisible, setLocalVisible] = useState(false);

  const isControlled = isSecureVisible !== undefined;
  const passwordVisible = isControlled ? Boolean(isSecureVisible) : localVisible;
  const togglePassword = () => {
    if (onToggleSecureVisible) onToggleSecureVisible();
    if (!isControlled) setLocalVisible((v) => !v);
  };

  const hasError = Boolean(errorText);
  const showRing = isFocused && !isDisabled;
  // Search fields pass an empty label; skip the row entirely so no blank gap is drawn above them.
  const showLabelRow = label.trim().length > 0 || Boolean(labelAccessory);

  let borderColor: string = theme.border.default;
  if (hasError) borderColor = theme.border.error;
  else if (isFocused) borderColor = theme.border.focused;
  else if (isDisabled) borderColor = theme.border.field;

  return (
    <View style={[styles.container, style]}>
      {showLabelRow ? (
        <View style={styles.labelRow}>
          <Text style={[styles.label, { color: theme.text.strong }]}>{label}</Text>
          {labelAccessory ?? null}
        </View>
      ) : null}

      <View
        style={[
          styles.ring,
          { borderColor: showRing ? (hasError ? theme.semantic.error.border : theme.border.focusRing) : 'transparent' },
        ]}
      >
        <View
          style={[
            styles.inputContainer,
            multiline && styles.multilineContainer,
            {
              borderColor,
              backgroundColor: isDisabled ? theme.surface.inset : theme.surface.card,
            },
            isSecure && styles.withTrailingAction,
          ]}
        >
          {leftIcon ? <View style={styles.leftIcon}>{leftIcon}</View> : null}

          <TextInput
            value={value}
            onChangeText={onChangeText}
            placeholder={placeholder}
            placeholderTextColor={theme.text.placeholder}
            secureTextEntry={isSecure && !passwordVisible}
            editable={!isDisabled}
            multiline={multiline}
            numberOfLines={multiline ? numberOfLines : 1}
            maxLength={maxLength}
            textAlignVertical={multiline ? 'top' : 'center'}
            keyboardType={keyboardType}
            autoCapitalize={autoCapitalize}
            autoCorrect={autoCorrect}
            autoComplete={autoComplete}
            textContentType={textContentType}
            returnKeyType={returnKeyType}
            onSubmitEditing={onSubmitEditing}
            selectionColor={theme.brand.bright}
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

          {isSecure ? (
            <Pressable
              onPress={togglePassword}
              accessibilityRole="button"
              accessibilityLabel={
                passwordVisible
                  ? secureToggleLabels?.hide ?? strings.ui.hidePassword
                  : secureToggleLabels?.show ?? strings.ui.showPassword
              }
              hitSlop={2}
              style={({ pressed }) => [
                styles.toggleButton,
                pressed && { backgroundColor: theme.surface.hover },
              ]}
            >
              {passwordVisible ? (
                <EyeOff size={20} color={theme.text.muted} strokeWidth={1.8} />
              ) : (
                <Eye size={20} color={theme.text.muted} strokeWidth={1.8} />
              )}
            </Pressable>
          ) : null}

          {rightAccessory ? <View style={styles.rightAccessory}>{rightAccessory}</View> : null}
        </View>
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
        <Text style={[styles.helperText, { color: theme.text.muted }]}>{helperText}</Text>
      ) : null}
    </View>
  );
};

const RING = 3;

const styles = StyleSheet.create({
  container: {
    marginBottom: spacing[4],
    width: '100%',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing[2],
  },
  label: {
    ...typography.label,
    flexShrink: 1,
  },
  // 3px halo drawn outside the field without shifting layout.
  ring: {
    borderWidth: RING,
    borderRadius: radii.field + RING,
    margin: -RING,
  },
  inputContainer: {
    minHeight: MIN_TOUCH_TARGET, // grows with font scaling; padding below draws it at 54
    borderRadius: radii.field,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 3,
  },
  withTrailingAction: {
    paddingRight: 6,
  },
  multilineContainer: {
    alignItems: 'flex-start',
    paddingVertical: spacing[3],
    minHeight: 96,
  },
  leftIcon: {
    marginRight: 10,
  },
  rightAccessory: {
    marginLeft: spacing[2],
  },
  input: {
    flex: 1,
    minHeight: 46,
    ...typography.bodyLg,
    paddingVertical: spacing[1],
    // Web: the field draws its own focus ring, so hide the browser's default outline.
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as object) : null),
  },
  multilineInput: {
    minHeight: 72,
  },
  toggleButton: {
    width: 44,
    height: 44,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: spacing[1],
  },
  errorText: {
    ...typography.meta,
    marginTop: 6,
  },
  helperText: {
    ...typography.meta,
    marginTop: 6,
  },
});
