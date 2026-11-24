/**
 * Rota UI Components, ToggleSwitch / SwitchRow
 * 52x32 track (brand-bright when on), 26pt knob. The whole row is the switch:
 * accessibilityRole="switch" with checked state, at least 48pt high.
 * The knob slides on change; with reduced motion it jumps.
 * Authority: REDESIGN_HANDOFF.md section 5; design-reference NotificationSettings
 */

import React, { useEffect, useRef } from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle, Animated, Easing } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { typography } from '../../theme/typography';
import { spacing, radii, motion, MIN_TOUCH_TARGET } from '../../theme/spacing';

const TRACK_W = 52;
const TRACK_H = 32;
const KNOB = 26;
const PAD = 3;
const TRAVEL = TRACK_W - KNOB - PAD * 2;

/** Visual switch only. Put it inside something that carries the switch role (SwitchRow). */
export const ToggleSwitch: React.FC<{ value: boolean; isDisabled?: boolean }> = ({ value, isDisabled }) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const position = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    if (reducedMotion) {
      position.setValue(value ? 1 : 0);
      return;
    }
    Animated.timing(position, {
      toValue: value ? 1 : 0,
      duration: motion.timing.fast,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [value, reducedMotion, position]);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.track,
        { backgroundColor: value ? theme.switch.onTrack : theme.switch.offTrack },
        isDisabled && styles.disabled,
      ]}
    >
      <Animated.View
        style={[
          styles.knob,
          {
            backgroundColor: theme.switch.knob,
            shadowColor: theme.shadow.knob,
            transform: [{ translateX: position.interpolate({ inputRange: [0, 1], outputRange: [0, TRAVEL] }) }],
          },
        ]}
      />
    </View>
  );
};

export interface SwitchRowProps {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  value: boolean;
  onValueChange: (next: boolean) => void;
  isDisabled?: boolean;
  /** Injected by ListGroup. */
  showDivider?: boolean;
  accessibilityHint?: string;
  style?: ViewStyle;
}

export const SwitchRow: React.FC<SwitchRowProps> = ({
  title,
  subtitle,
  leading,
  value,
  onValueChange,
  isDisabled = false,
  showDivider = false,
  accessibilityHint,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      disabled={isDisabled}
      accessibilityRole="switch"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled: isDisabled }}
      aria-checked={value}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: theme.surface.card },
        showDivider && { borderBottomWidth: 1, borderBottomColor: theme.border.divider },
        pressed && { backgroundColor: theme.surface.hover },
        style,
      ]}
    >
      {leading ?? null}
      <View style={styles.textBlock}>
        <Text style={[styles.title, { color: theme.text.primary }]}>{title}</Text>
        {subtitle ? <Text style={[styles.subtitle, { color: theme.text.muted }]}>{subtitle}</Text> : null}
      </View>
      <ToggleSwitch value={value} isDisabled={isDisabled} />
    </Pressable>
  );
};

const styles = StyleSheet.create({
  track: {
    width: TRACK_W,
    height: TRACK_H,
    borderRadius: radii.pill,
    padding: PAD,
    justifyContent: 'center',
    flexShrink: 0,
  },
  knob: {
    width: KNOB,
    height: KNOB,
    borderRadius: radii.pill,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
  },
  disabled: {
    opacity: 0.55,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: 14,
    paddingVertical: spacing[3],
    minHeight: Math.max(MIN_TOUCH_TARGET, 64),
  },
  textBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    ...typography.cardTitle,
  },
  subtitle: {
    ...typography.meta,
  },
});
