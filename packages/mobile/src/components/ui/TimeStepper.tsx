/**
 * Rota UI Component, TimeStepper
 * Label above a 50 to 54pt field holding minus, an HH:mm value and plus. Used for quiet hours
 * (Notification settings) and shift start and end (Create / edit shift). The caller decides the
 * step; this component only draws the control and reports presses. Pass `onChangeText` to make the
 * value a typed HH:mm field as well (Create / edit shift keeps free time entry).
 * Authority: design-reference NotificationSettings and CreateEditShift
 */

import React from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface TimeStepperProps {
  label: string;
  /** Spoken name of the whole control, for example "Quiet hours start". */
  groupLabel: string;
  value: string;
  onEarlier: () => void;
  onLater: () => void;
  /** When set, the value is an editable "HH:mm" text field. */
  onChangeText?: (text: string) => void;
  earlierLabel: string;
  laterLabel: string;
  /** Spoken hint for the typed field (for example "Type a time as HH:mm"). */
  typedHint?: string;
  /** 'compact' = 50pt field (settings), 'field' = 54pt field (forms). */
  size?: 'compact' | 'field';
  hasError?: boolean;
  isDisabled?: boolean;
  style?: ViewStyle;
}

export const TimeStepper: React.FC<TimeStepperProps> = ({
  label,
  groupLabel,
  value,
  onEarlier,
  onLater,
  onChangeText,
  typedHint,
  earlierLabel,
  laterLabel,
  size = 'compact',
  hasError = false,
  isDisabled = false,
  style,
}) => {
  const { theme } = useTheme();
  const stepButton = (kind: 'earlier' | 'later') => (
    <Pressable
      onPress={kind === 'earlier' ? onEarlier : onLater}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={kind === 'earlier' ? earlierLabel : laterLabel}
      accessibilityState={{ disabled: isDisabled }}
      style={({ pressed }) => [styles.stepButton, pressed && { backgroundColor: theme.surface.hover }]}
    >
      {kind === 'earlier' ? (
        <Minus size={20} color={theme.action.link} strokeWidth={2.2} />
      ) : (
        <Plus size={20} color={theme.action.link} strokeWidth={2.2} />
      )}
    </Pressable>
  );

  return (
    <View style={[styles.col, isDisabled && styles.disabled, style]} accessibilityLabel={groupLabel}>
      <Text style={[size === 'field' ? styles.labelField : styles.labelCompact, { color: theme.text.strong }]}>
        {label}
      </Text>
      <View
        style={[
          styles.box,
          {
            height: size === 'field' ? 54 : 50,
            backgroundColor: size === 'field' ? theme.surface.card : theme.canvas.background,
            borderColor: hasError ? theme.border.error : theme.border.field,
          },
        ]}
      >
        {stepButton('earlier')}
        {onChangeText ? (
          <TextInput
            value={value}
            onChangeText={onChangeText}
            editable={!isDisabled}
            keyboardType="numbers-and-punctuation"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={5}
            selectTextOnFocus
            accessibilityLabel={groupLabel}
            accessibilityHint={typedHint}
            style={[styles.value, styles.input, { color: theme.text.primary }]}
          />
        ) : (
          <Text style={[styles.value, { color: theme.text.primary }]} accessibilityLabel={`${groupLabel}, ${value}`}>
            {value}
          </Text>
        )}
        {stepButton('later')}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  col: {
    flex: 1,
    gap: 6,
  },
  disabled: {
    opacity: 0.55,
  },
  labelCompact: {
    ...typography.label,
    fontSize: 12,
    lineHeight: 16,
  },
  labelField: {
    ...typography.label,
  },
  box: {
    borderRadius: radii.field,
    borderWidth: 1,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepButton: {
    width: 44,
    height: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  value: {
    ...typography.headline,
    fontVariant: ['tabular-nums'],
  },
  input: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    paddingVertical: 0,
  },
});
