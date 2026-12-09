/**
 * Rota Mobile — Responsive & Accessible 6-Digit Numeric OTP Input
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8, Section 12.1 (FR-005a, FR-012)
 *
 * Requirements:
 * - Validates actual available container width including parent padding (supports 320dp, 360dp, 412dp).
 * - Supports normal, 150% and 200% font scaling without clipping or horizontal overflow.
 * - Provides an accessible full-width single-field fallback when six separate cells cannot fit.
 * - Does not shrink enlarged text merely to preserve visual geometry.
 * - Native keyboard numeric keypad, one-time-code autofill (SMS & email).
 * - Full clipboard paste support and TalkBack / VoiceOver screen-reader integration.
 * - Minimum 48dp touch targets on all interactive elements.
 */

import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  Pressable,
  StyleSheet,
  ViewStyle,
  useWindowDimensions,
  LayoutChangeEvent,
} from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { FONT_FAMILIES } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';

export interface OtpCodeInputProps {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (code: string) => void;
  disabled?: boolean;
  error?: string | null;
  autoFocus?: boolean;
  style?: ViewStyle;
}

const OTP_LENGTH = 6;
// Minimum width required for 6 distinct 48dp cells with 6dp spacing = 6 * 48 + 5 * 6 = 318dp
const MIN_CELL_GRID_WIDTH = 318;
// Font scale threshold where 24pt enlarged text exceeds 48dp cell bounds without clipping
const FONT_SCALE_FALLBACK_THRESHOLD = 1.35;

export const OtpCodeInput: React.FC<OtpCodeInputProps> = ({
  value,
  onChange,
  onComplete,
  disabled = false,
  error = null,
  autoFocus = true,
  style,
}) => {
  const { theme } = useTheme();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const inputRef = useRef<React.ElementRef<typeof TextInput> | null>(null);

  // Initial estimate accounts for auth padding (48dp) and card padding (32dp)
  const [containerWidth, setContainerWidth] = useState<number>(windowWidth - 80);
  const [inputFocused, setInputFocused] = useState(false);
  const [manualModeOverride, setManualModeOverride] = useState<'cells' | 'single' | null>(null);

  const cleanDigits = value.replace(/\D/g, '').slice(0, OTP_LENGTH);

  const handleChangeText = (text: string) => {
    const digitsOnly = text.replace(/\D/g, '').slice(0, OTP_LENGTH);
    onChange(digitsOnly);
    if (digitsOnly.length === OTP_LENGTH && onComplete) {
      onComplete(digitsOnly);
    }
  };

  const handleCellPress = () => {
    if (disabled) return;
    inputRef.current?.focus();
  };

  const handleLayout = (e: LayoutChangeEvent) => {
    const measuredWidth = e.nativeEvent.layout.width;
    if (measuredWidth > 0 && Math.abs(measuredWidth - containerWidth) > 2) {
      setContainerWidth(measuredWidth);
    }
  };

  // Determine whether to use single-field fallback
  // When physical container width is strictly less than MIN_CELL_GRID_WIDTH (318dp),
  // 6 cells cannot physically fit on a single line with >=48dp touch targets without overflowing.
  // In that case, single-field mode is mandatory and the toggle cannot force an overflowing grid.
  const cannotFitGrid = containerWidth < MIN_CELL_GRID_WIDTH;
  const isSingleField = cannotFitGrid
    ? true
    : manualModeOverride !== null
    ? manualModeOverride === 'single'
    : fontScale >= FONT_SCALE_FALLBACK_THRESHOLD;

  const isComplete = cleanDigits.length === OTP_LENGTH;
  const isError = Boolean(error);

  return (
    <View style={[styles.wrapper, style]} onLayout={handleLayout}>
      {isSingleField ? (
        /* Accessible Single-Field Fallback Mode */
        <View style={styles.singleFieldContainer}>
          <TextInput
            ref={inputRef}
            value={cleanDigits}
            onChangeText={handleChangeText}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={OTP_LENGTH}
            autoFocus={autoFocus}
            editable={!disabled}
            placeholder="······"
            placeholderTextColor={theme.text.placeholder}
            accessibilityLabel="6-digit verification code"
            accessibilityHint="Enter or paste the 6-digit numeric verification code"
            maxFontSizeMultiplier={2.0}
            style={[
              styles.singleFieldInput,
              {
                borderColor: isError
                  ? theme.semantic.error.border
                  : inputFocused
                  ? theme.border.focused
                  : theme.border.default,
                backgroundColor: isError
                  ? theme.semantic.error.bg
                  : theme.surface.card,
                color: isError ? theme.semantic.error.text : theme.text.primary,
              },
              disabled && styles.disabledCell,
            ]}
            onFocus={() => setInputFocused(true)}
            onBlur={() => setInputFocused(false)}
          />
          <Text
            style={[styles.singleFieldHint, { color: theme.text.secondary }]}
            maxFontSizeMultiplier={2.0}
          >
            {cleanDigits.length > 0
              ? `${cleanDigits.length} of ${OTP_LENGTH} digits entered`
              : 'Enter the 6-digit code from your email'}
          </Text>
        </View>
      ) : (
        /* Visual 6-Cell Grid Mode (for wider viewports with standard text scale) */
        <>
          {/* Hidden native input capturing keyboard and clipboard events */}
          <TextInput
            ref={inputRef}
            value={cleanDigits}
            onChangeText={handleChangeText}
            keyboardType="number-pad"
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            maxLength={OTP_LENGTH}
            autoFocus={autoFocus}
            editable={!disabled}
            accessibilityLabel="6-digit verification code"
            accessibilityHint="Enter the 6-digit numeric verification code"
            style={styles.hiddenInput}
            caretHidden
          />

          <Pressable
            onPress={handleCellPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={
              cleanDigits.length > 0
                ? `Verification code entered: ${cleanDigits.split('').join(' ')}`
                : 'Verification code input, 6 digits required'
            }
            style={styles.cellsContainer}
          >
            {Array.from({ length: OTP_LENGTH }).map((_, index) => {
              const char = cleanDigits[index] || '';
              const isFocused = cleanDigits.length === index && !isComplete && !disabled;
              const isFilled = Boolean(char);

              let borderColor = theme.border.default;
              let backgroundColor = theme.surface.card;

              if (isError) {
                borderColor = theme.semantic.error.border;
                backgroundColor = theme.semantic.error.bg;
              } else if (isFocused) {
                borderColor = theme.border.focused;
                backgroundColor = theme.brand.subtleBg;
              } else if (isFilled) {
                borderColor = theme.text.secondary;
              }

              return (
                <View
                  key={index}
                  style={[
                    styles.cell,
                    {
                      borderColor,
                      backgroundColor,
                    },
                    disabled && styles.disabledCell,
                  ]}
                >
                  <Text
                    maxFontSizeMultiplier={2.0}
                    style={[
                      styles.cellText,
                      {
                        color: isError ? theme.semantic.error.text : theme.text.primary,
                      },
                    ]}
                  >
                    {char}
                  </Text>
                </View>
              );
            })}
          </Pressable>
        </>
      )}

      {/* Accessible Layout Mode Toggle (only available when container width can safely accommodate both modes) */}
      {!cannotFitGrid ? (
        <Pressable
          onPress={() => setManualModeOverride(isSingleField ? 'cells' : 'single')}
          accessibilityRole="button"
          accessibilityLabel={
            isSingleField
              ? 'Switch to 6 individual digit cells'
              : 'Switch to single text input field'
          }
          style={styles.toggleButton}
        >
          <Text
            style={[styles.toggleButtonText, { color: theme.action.link }]}
            maxFontSizeMultiplier={2.0}
          >
            {isSingleField ? 'Switch to 6-cell layout' : 'Switch to single-field input'}
          </Text>
        </Pressable>
      ) : null}

      {error ? (
        <Text
          style={[styles.errorText, { color: theme.semantic.error.text }]}
          accessibilityRole="alert"
          maxFontSizeMultiplier={2.0}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
    alignItems: 'center',
    marginVertical: spacing[4],
  },
  hiddenInput: {
    position: 'absolute',
    opacity: 0,
    width: 1,
    height: 1,
  },
  cellsContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    width: '100%',
    maxWidth: 360,
    gap: 6,
    paddingHorizontal: spacing[1],
  },
  cell: {
    flex: 1,
    minWidth: 48,
    maxWidth: 52,
    minHeight: 56,
    borderRadius: radii.md,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  disabledCell: {
    opacity: 0.5,
  },
  cellText: {
    fontSize: 24,
    fontFamily: FONT_FAMILIES.headingBold,
    fontWeight: '700',
    textAlign: 'center',
  },
  singleFieldContainer: {
    width: '100%',
    maxWidth: 360,
    alignItems: 'center',
    paddingHorizontal: spacing[1],
  },
  singleFieldInput: {
    width: '100%',
    minHeight: 56,
    borderRadius: radii.md,
    borderWidth: 2,
    fontSize: 28,
    fontFamily: FONT_FAMILIES.headingBold,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 10,
    paddingHorizontal: spacing[4],
  },
  singleFieldHint: {
    fontSize: 13,
    fontFamily: FONT_FAMILIES.bodyMedium,
    marginTop: spacing[2],
    textAlign: 'center',
  },
  toggleButton: {
    marginTop: spacing[2],
    paddingVertical: spacing[1],
    paddingHorizontal: spacing[2],
    minHeight: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  toggleButtonText: {
    fontSize: 13,
    fontFamily: FONT_FAMILIES.bodyMedium,
    textDecorationLine: 'underline',
  },
  errorText: {
    fontSize: 13,
    fontFamily: FONT_FAMILIES.bodyMedium,
    marginTop: spacing[1],
    textAlign: 'center',
  },
});
