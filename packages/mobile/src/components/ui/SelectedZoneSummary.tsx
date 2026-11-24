/**
 * Rota UI Component, SelectedZoneSummary
 * Mint card summarising the selected time zone: a leading tile, a caption, the zone id, a detail
 * line (city and offset) and the zone's current time in large figures on the right.
 * Authority: design-reference TimeZone "Current selection" section
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii, spacing } from '../../theme/spacing';

export interface SelectedZoneSummaryProps {
  label: string;
  zone: string;
  detail?: string;
  time?: string;
  leading?: React.ReactNode;
  accessibilityLabel?: string;
  style?: ViewStyle;
}

export const SelectedZoneSummary: React.FC<SelectedZoneSummaryProps> = ({
  label,
  zone,
  detail,
  time,
  leading,
  accessibilityLabel,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel}
      accessibilityLiveRegion="polite"
      style={[styles.card, { backgroundColor: theme.brand.subtleBg }, style]}
    >
      {leading ?? null}
      <View style={styles.text}>
        <Text style={[styles.label, { color: theme.brand.subtleText }]}>{label}</Text>
        <Text style={[styles.zone, { color: theme.text.primary }]} numberOfLines={2}>
          {zone}
        </Text>
        {detail ? <Text style={[styles.detail, { color: theme.brand.subtleText }]}>{detail}</Text> : null}
      </View>
      {time ? <Text style={[styles.time, { color: theme.text.primary }]}>{time}</Text> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.group,
    padding: spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  label: {
    ...typography.bodySm,
  },
  zone: {
    ...typography.cardTitle,
    fontSize: 16,
    fontWeight: '700',
  },
  detail: {
    ...typography.meta,
  },
  time: {
    ...typography.figure,
    fontSize: 22,
    lineHeight: 28,
    fontVariant: ['tabular-nums'],
  },
});
