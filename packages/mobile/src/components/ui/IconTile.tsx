/**
 * Rota UI Component, IconTile
 * Rounded square on an accent tint holding a lucide icon (or a short text code such as "EN").
 * Used in list rows, cards and settings groups.
 * Authority: REDESIGN_HANDOFF.md section 5 (new components); design-reference Settings, Language
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { AccentName } from '../../theme/colors';
import { FONT_FAMILIES } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface IconTileProps {
  icon?: LucideIcon;
  /** Short text code instead of an icon (for example a language code). */
  code?: string;
  accent?: AccentName;
  /** Tile edge length. 40 in list rows, 52 in sheets. */
  size?: number;
  iconSize?: number;
  /** 'tint' = accent background with accent icon; 'solid' = accent icon colour fill with white glyph. */
  appearance?: 'tint' | 'solid';
  style?: ViewStyle;
}

export const IconTile: React.FC<IconTileProps> = ({
  icon: IconComponent,
  code,
  accent = 'green',
  size = 40,
  iconSize,
  appearance = 'tint',
  style,
}) => {
  const { theme } = useTheme();
  const family = theme.accents[accent];
  const solid = appearance === 'solid';
  const bg = solid ? family.icon : family.bg;
  const fg = solid ? theme.action.primaryText : family.icon;
  const glyph = iconSize ?? Math.round(size * 0.45);

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.tile,
        { width: size, height: size, borderRadius: size >= 52 ? radii.card : radii.tile, backgroundColor: bg },
        style,
      ]}
    >
      {IconComponent ? (
        <IconComponent size={glyph} color={fg} strokeWidth={1.9} />
      ) : code ? (
        <Text style={[styles.code, { color: fg }]}>{code}</Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  code: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '800',
  },
});
