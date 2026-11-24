/**
 * Rota Mobile, Avatar (redesign)
 * Initials on an accent tint. By default the tint is a stable hash of the name, so the same
 * person always gets the same colour. Pending people (invites) use a dashed outline.
 * Authority: REDESIGN_HANDOFF.md sections 4.2 and 5
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { accentForKey, AccentName } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'xxl';

export interface AvatarProps {
  name: string;
  size?: AvatarSize;
  /** 'auto' hashes the name into an accent family; 'brand' is green; 'neutral' is grey-green. */
  variant?: 'auto' | 'brand' | 'neutral';
  /** Force a specific accent family (overrides variant). */
  accent?: AccentName;
  /** Dashed outline for pending invitees. */
  isPending?: boolean;
  /** Draw this icon instead of initials (pending email or link invites). */
  icon?: LucideIcon;
  style?: ViewStyle;
}

const SIZES: Record<AvatarSize, { dimension: number; fontSize: number; lineHeight: number }> = {
  xs: { dimension: 20, fontSize: 9, lineHeight: 11 },
  sm: { dimension: 28, fontSize: 11, lineHeight: 14 },
  md: { dimension: 36, fontSize: 13, lineHeight: 16 },
  lg: { dimension: 44, fontSize: 15, lineHeight: 18 },
  xl: { dimension: 64, fontSize: 22, lineHeight: 26 },
  xxl: { dimension: 72, fontSize: 26, lineHeight: 30 },
};

export const Avatar: React.FC<AvatarProps> = ({
  name,
  size = 'md',
  variant = 'auto',
  accent,
  isPending = false,
  icon: IconComponent,
  style,
}) => {
  const { theme } = useTheme();
  const initials = getInitials(name);
  const sizeConfig = SIZES[size];

  let bg: string;
  let fg: string;
  if (isPending) {
    bg = theme.surface.card;
    fg = theme.text.muted;
  } else if (accent) {
    bg = theme.accents[accent].bg;
    fg = theme.accents[accent].fg;
  } else if (variant === 'brand') {
    bg = theme.accents.green.bg;
    fg = theme.accents.green.fg;
  } else if (variant === 'neutral') {
    bg = theme.semantic.neutral.bg;
    fg = theme.semantic.neutral.text;
  } else {
    const family = theme.accents[accentForKey(name || '?')];
    bg = family.bg;
    fg = family.fg;
  }

  return (
    <View
      style={[
        styles.base,
        {
          width: sizeConfig.dimension,
          height: sizeConfig.dimension,
          backgroundColor: bg,
        },
        isPending && { borderWidth: 1.5, borderStyle: 'dashed', borderColor: theme.border.dashed },
        style,
      ]}
      accessible={true}
      accessibilityRole="image"
      accessibilityLabel={name}
    >
      {IconComponent ? (
        <IconComponent size={Math.round(sizeConfig.dimension * 0.42)} color={fg} strokeWidth={1.8} />
      ) : (
        <Text
          style={[
            styles.initials,
            { fontSize: sizeConfig.fontSize, lineHeight: sizeConfig.lineHeight, color: fg },
          ]}
        >
          {initials}
        </Text>
      )}
    </View>
  );
};

export function getInitials(name: string): string {
  if (!name || !name.trim()) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    borderRadius: radii.pill,
  },
  initials: {
    fontFamily: typography.cardTitle.fontFamily,
    fontWeight: '600',
    textAlign: 'center',
  },
});
