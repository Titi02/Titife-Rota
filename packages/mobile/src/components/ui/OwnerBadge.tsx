/**
 * Rota UI Component, OwnerBadge
 * Small pill using the selected-chip pair: deep green with white text in light mode,
 * pale mint with near-black text in dark mode (design-reference Settings profile card).
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix B (selected-chip inversion)
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';
import { strings } from '../../strings/en';

export const OwnerBadge: React.FC<{ label?: string; style?: ViewStyle }> = ({
  label = strings.ui.ownerBadge,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: theme.selectedChip.bg }, style]}>
      <Text style={[styles.text, { color: theme.selectedChip.text }]}>{label}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    alignSelf: 'flex-start',
    borderRadius: radii.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  text: {
    ...typography.badge,
    letterSpacing: 0,
  },
});
