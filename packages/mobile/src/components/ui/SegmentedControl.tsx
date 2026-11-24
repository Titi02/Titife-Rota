/**
 * Rota UI Component, SegmentedControl (redesign)
 * Pill track on surface.sunken; the selected segment is a raised pill with a soft shadow
 * and a bold label. Segments are drawn 38 high; hitSlop brings them to the 48pt target.
 * Authority: REDESIGN_HANDOFF.md section 5
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, shadows } from '../../theme/spacing';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  badgeCount?: number;
}

export interface SegmentedControlProps<T extends string> {
  options: SegmentOption<T>[];
  value: T;
  onChange: (nextValue: T) => void;
  accessibilityLabel?: string;
  /** 'tabs' (default) switches views; 'radio' picks a value (Theme, member role). */
  semantics?: 'tabs' | 'radio';
  isDisabled?: boolean;
  style?: ViewStyle;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  semantics = 'tabs',
  isDisabled = false,
  style,
}: SegmentedControlProps<T>) {
  const { theme } = useTheme();
  const isRadio = semantics === 'radio';

  return (
    <View
      accessibilityRole={isRadio ? 'radiogroup' : 'tablist'}
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, { backgroundColor: theme.surface.sunken }, isDisabled && styles.disabled, style]}
    >
      {options.map((opt) => {
        const isSelected = opt.value === value;
        const hasBadge = opt.badgeCount !== undefined && opt.badgeCount > 0;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            disabled={isDisabled}
            accessibilityRole={isRadio ? 'radio' : 'tab'}
            accessibilityState={isRadio ? { checked: isSelected, disabled: isDisabled } : { selected: isSelected, disabled: isDisabled }}
            aria-checked={isRadio ? isSelected : undefined}
            aria-selected={isRadio ? undefined : isSelected}
            accessibilityLabel={hasBadge ? `${opt.label}, ${opt.badgeCount}` : opt.label}
            hitSlop={{ top: 9, bottom: 9, left: 2, right: 2 }}
            style={({ pressed }) => [
              styles.segment,
              isSelected && [
                shadows.segment,
                { backgroundColor: theme.surface.raised, shadowColor: theme.shadow.card },
              ],
              pressed && !isSelected && { opacity: 0.75 },
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.label,
                isSelected
                  ? { color: theme.text.primary, fontFamily: typography.button.fontFamily, fontWeight: '600' }
                  : { color: theme.text.tab },
              ]}
            >
              {opt.label}
            </Text>

            {hasBadge ? (
              <View
                style={[
                  styles.badge,
                  { backgroundColor: isSelected ? theme.brand.subtleBg : theme.surface.card },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    { color: isSelected ? theme.brand.subtleText : theme.text.secondary },
                  ]}
                >
                  {opt.badgeCount}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  disabled: {
    opacity: 0.55,
  },
  track: {
    flexDirection: 'row',
    borderRadius: radii.pill,
    padding: 4,
    gap: 4,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: spacing[3],
    borderRadius: radii.pill,
    gap: 6,
  },
  label: {
    ...typography.bodyMedium,
    textAlign: 'center',
    flexShrink: 1,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radii.pill,
    minWidth: 20,
    alignItems: 'center',
  },
  badgeText: {
    ...typography.badge,
    fontVariant: ['tabular-nums'],
  },
});
