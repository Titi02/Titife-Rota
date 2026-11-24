/**
 * Rota UI Component, SelectField
 * A labelled 54pt field-shaped button: leading icon, the current value and a chevron. Pressing it
 * opens a picker the screen owns (Create / edit shift: the date calendar). The chevron turns
 * down while `isExpanded` is true.
 * Authority: design-reference CreateEditShift date field
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { ChevronDown, ChevronRight, type LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface SelectFieldProps {
  label: string;
  value: string;
  icon?: LucideIcon;
  onPress: () => void;
  isExpanded?: boolean;
  accessibilityHint?: string;
  /** Optional element on the label row (for example a Today button). */
  labelAccessory?: React.ReactNode;
  style?: ViewStyle;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  label,
  value,
  icon: IconComponent,
  onPress,
  isExpanded,
  accessibilityHint,
  labelAccessory,
  style,
}) => {
  const { theme } = useTheme();
  const Chevron = isExpanded ? ChevronDown : ChevronRight;
  return (
    <View style={[styles.container, style]}>
      <View style={styles.labelRow}>
        <Text style={[styles.label, { color: theme.text.strong }]}>{label}</Text>
        {labelAccessory ?? null}
      </View>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${label}, ${value}`}
        accessibilityHint={accessibilityHint}
        accessibilityState={isExpanded === undefined ? undefined : { expanded: isExpanded }}
        style={({ pressed }) => [
          styles.field,
          {
            backgroundColor: pressed ? theme.surface.hover : theme.surface.card,
            borderColor: isExpanded ? theme.border.focused : theme.border.field,
          },
        ]}
      >
        {IconComponent ? <IconComponent size={20} color={theme.text.muted} strokeWidth={1.8} /> : null}
        <Text style={[styles.value, { color: theme.text.primary }]} numberOfLines={1}>
          {value}
        </Text>
        <Chevron size={18} color={theme.text.muted} strokeWidth={2} />
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 20,
  },
  label: {
    ...typography.label,
  },
  field: {
    minHeight: 54,
    borderRadius: radii.field,
    borderWidth: 1,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  value: {
    ...typography.bodyLg,
    flex: 1,
  },
});
