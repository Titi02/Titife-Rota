/**
 * Rota UI Component, SwapParties
 * The two people in a swap side by side: avatar, name and a caption ("Gives up shift",
 * "Takes over"), joined by a mint arrow circle.
 * Authority: design-reference SwapDetail "Shift being swapped" section
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { ArrowRight } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii, spacing } from '../../theme/spacing';
import { Avatar } from './Avatar';

export interface SwapParty {
  name: string;
  caption: string;
  /** Optional display label (for example "Test Person (you)"); the avatar still uses `name`. */
  displayName?: string;
}

export interface SwapPartiesProps {
  from: SwapParty;
  to: SwapParty;
  accessibilityLabel?: string;
  style?: ViewStyle;
}

export const SwapParties: React.FC<SwapPartiesProps> = ({ from, to, accessibilityLabel, style }) => {
  const { theme } = useTheme();
  const party = (p: SwapParty) => (
    <View style={styles.party}>
      <Avatar name={p.name} size="lg" />
      <Text style={[styles.name, { color: theme.text.primary }]} numberOfLines={2}>
        {p.displayName ?? p.name}
      </Text>
      <Text style={[styles.caption, { color: theme.text.muted }]}>{p.caption}</Text>
    </View>
  );
  return (
    <View
      accessible
      accessibilityLabel={accessibilityLabel ?? `${from.name}, ${from.caption}. ${to.name}, ${to.caption}.`}
      style={[styles.row, style]}
    >
      {party(from)}
      <View style={[styles.arrow, { backgroundColor: theme.accents.green.bg }]}>
        <ArrowRight size={18} color={theme.action.link} strokeWidth={2} />
      </View>
      {party(to)}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  party: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 6,
  },
  name: {
    ...typography.bodyMedium,
    fontWeight: '600',
    textAlign: 'center',
  },
  caption: {
    ...typography.badge,
    fontFamily: typography.meta.fontFamily,
    fontWeight: '400',
    letterSpacing: 0,
    textAlign: 'center',
  },
  arrow: {
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
