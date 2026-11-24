/**
 * Rota UI Component, InfoRow
 * Read-only detail line: a muted icon, a small caption and a value below it. Put several inside an
 * outlined Card; rows draw a divider between them via `showDivider`.
 * Authority: design-reference ShiftDetail details section (Location, Notes)
 */

import React from 'react';
import { View, Text, StyleSheet, TextStyle, ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';

export interface InfoRowProps {
  icon: LucideIcon;
  label: string;
  value: string;
  showDivider?: boolean;
  /** Extra value styling, for example tabular numerals for dates and times. */
  valueStyle?: TextStyle;
  style?: ViewStyle;
}

export const InfoRow: React.FC<InfoRowProps> = ({ icon: IconComponent, label, value, showDivider = false, valueStyle, style }) => {
  const { theme } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={`${label}, ${value}`}
      style={[
        styles.row,
        showDivider && { borderBottomWidth: 1, borderBottomColor: theme.border.divider },
        style,
      ]}
    >
      <IconComponent size={18} color={theme.text.muted} strokeWidth={1.8} style={styles.icon} />
      <View style={styles.text}>
        <Text style={[styles.label, { color: theme.text.muted }]}>{label}</Text>
        <Text style={[styles.value, { color: theme.text.primary }, valueStyle]}>{value}</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
    paddingVertical: spacing[3],
  },
  icon: {
    marginTop: 1,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  label: {
    ...typography.meta,
  },
  value: {
    ...typography.bodyMedium,
  },
});
