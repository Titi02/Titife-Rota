/**
 * Rota UI Component, DetailTile
 * Small white tile with a tinted 28pt icon square, a caption and a bold value
 * (Shift detail: Starts, Ends, Total). Lay several out in a row with flex.
 * Authority: design-reference ShiftDetail time section
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { AccentName } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface DetailTileProps {
  icon: LucideIcon;
  label: string;
  value: string;
  accent?: AccentName;
  style?: ViewStyle;
}

export const DetailTile: React.FC<DetailTileProps> = ({ icon: IconComponent, label, value, accent = 'green', style }) => {
  const { theme } = useTheme();
  const family = theme.accents[accent];
  return (
    <View
      accessible
      accessibilityLabel={`${label} ${value}`}
      style={[styles.tile, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }, style]}
    >
      <View style={[styles.iconWell, { backgroundColor: family.bg }]}>
        <IconComponent size={15} color={family.icon} strokeWidth={2} />
      </View>
      <Text style={[styles.label, { color: theme.text.muted }]} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.value, { color: theme.text.primary }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  tile: {
    flex: 1,
    minWidth: 0,
    borderWidth: 1,
    borderRadius: radii.field,
    paddingVertical: 10,
    paddingHorizontal: 8,
    gap: 6,
  },
  iconWell: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    ...typography.badge,
    fontFamily: typography.meta.fontFamily,
    fontWeight: '400',
    letterSpacing: 0,
  },
  value: {
    ...typography.cardTitle,
    fontVariant: ['tabular-nums'],
  },
});
