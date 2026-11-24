/**
 * Rota UI Component, Stepper
 * Minus, value, plus inside a 48pt pill (canvas fill, field border). The buttons disable at
 * min and max. The value is announced as an adjustable control. Values are plain integers;
 * any business floor (for example the seat floor) is computed by the caller and passed as min.
 * Authority: REDESIGN_HANDOFF.md section 5; design-reference PlanPicker
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';
import { strings } from '../../strings/en';

export interface StepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** What is being counted, used in accessibility labels (for example "seats"). */
  label: string;
  decreaseLabel?: string;
  increaseLabel?: string;
  isDisabled?: boolean;
  style?: ViewStyle;
}

export const Stepper: React.FC<StepperProps> = ({
  value,
  onChange,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
  step = 1,
  label,
  decreaseLabel,
  increaseLabel,
  isDisabled = false,
  style,
}) => {
  const { theme } = useTheme();
  const canDecrease = !isDisabled && value - step >= min;
  const canIncrease = !isDisabled && value + step <= max;
  const decrease = () => canDecrease && onChange(value - step);
  const increase = () => canIncrease && onChange(value + step);

  const StepButton = ({ kind }: { kind: 'minus' | 'plus' }) => {
    const enabled = kind === 'minus' ? canDecrease : canIncrease;
    const IconComponent = kind === 'minus' ? Minus : Plus;
    return (
      <Pressable
        onPress={kind === 'minus' ? decrease : increase}
        disabled={!enabled}
        accessibilityRole="button"
        accessibilityLabel={
          kind === 'minus'
            ? decreaseLabel ?? strings.ui.stepperDecrease(label)
            : increaseLabel ?? strings.ui.stepperIncrease(label)
        }
        accessibilityState={{ disabled: !enabled }}
        hitSlop={4}
        style={({ pressed }) => [
          styles.button,
          pressed && enabled && { backgroundColor: theme.surface.hover },
          !enabled && styles.disabled,
        ]}
      >
        <IconComponent size={20} color={theme.action.link} strokeWidth={2.2} />
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.pill,
        { backgroundColor: theme.canvas.background, borderColor: theme.border.field },
        style,
      ]}
    >
      <StepButton kind="minus" />
      <Text
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max: max === Number.MAX_SAFE_INTEGER ? undefined : max, now: value }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => (e.nativeEvent.actionName === 'increment' ? increase() : decrease())}
        accessibilityLiveRegion="polite"
        style={[styles.value, { color: theme.text.primary }]}
      >
        {value}
      </Text>
      <StepButton kind="plus" />
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    height: 48,
    borderRadius: radii.pill,
    borderWidth: 1,
    paddingHorizontal: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    alignSelf: 'flex-start',
  },
  button: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabled: {
    opacity: 0.4,
  },
  value: {
    ...typography.headline,
    fontSize: 17,
    minWidth: 28,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
});
