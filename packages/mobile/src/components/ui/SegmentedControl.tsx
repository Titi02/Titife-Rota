/**
 * Rota UI Component — SegmentedControl
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6.3 & PRD Section 5.4 / 5.6
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, elevation } from '../../theme/spacing';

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
  style?: ViewStyle;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  style,
}: SegmentedControlProps<T>) {
  const { theme } = useTheme();

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.track,
        {
          backgroundColor: theme.canvas.subtle,
          borderColor: theme.border.subtle,
        },
        style,
      ]}
    >
      {options.map((opt) => {
        const isSelected = opt.value === value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: isSelected }}
            accessibilityLabel={
              opt.badgeCount !== undefined && opt.badgeCount > 0
                ? `${opt.label}, ${opt.badgeCount}`
                : opt.label
            }
            hitSlop={{ top: 4, bottom: 4, left: 2, right: 2 }}
            style={({ pressed }) => [
              styles.segment,
              isSelected && [
                elevation.level1,
                { backgroundColor: theme.surface.card },
              ],
              pressed && !isSelected && { opacity: 0.75 },
            ]}
          >
            <Text
              style={[
                styles.label,
                {
                  color: isSelected ? theme.text.primary : theme.text.secondary,
                  fontFamily: isSelected
                    ? typography.headline.fontFamily
                    : typography.bodyMedium.fontFamily,
                },
              ]}
            >
              {opt.label}
            </Text>

            {opt.badgeCount !== undefined && opt.badgeCount > 0 ? (
              <View
                style={[
                  styles.badge,
                  {
                    backgroundColor: isSelected
                      ? theme.brand.subtleBg
                      : theme.surface.card,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    {
                      color: isSelected
                        ? theme.brand.subtleText
                        : theme.text.secondary,
                    },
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
  track: {
    flexDirection: 'row',
    borderRadius: radii.md,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 42,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.sm + 2,
    gap: spacing[1] + 2,
  },
  label: {
    ...typography.caption,
    fontWeight: '600',
    textAlign: 'center',
  },
  badge: {
    paddingHorizontal: spacing[1] + 2,
    paddingVertical: 1,
    borderRadius: radii.full,
    minWidth: 20,
    alignItems: 'center',
  },
  badgeText: {
    ...typography.badge,
    fontVariant: ['tabular-nums'],
  },
});

