/**
 * Rota Mobile — Avatar Component
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6.1 & Section 8
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { slate, lightTheme } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface AvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'brand' | 'neutral';
  style?: ViewStyle;
}

export const Avatar: React.FC<AvatarProps> = ({
  name,
  size = 'md',
  variant = 'brand',
  style,
}) => {
  const { theme } = useTheme();
  const initials = getInitials(name);
  const sizeConfig = getSizeConfig(size);

  const bgColor = variant === 'brand' ? theme.action.primaryBg : slate[700];
  const textColor =
    variant === 'brand' ? theme.action.primaryText : lightTheme.text.inverse;

  return (
    <View
      style={[
        styles.base,
        {
          width: sizeConfig.dimension,
          height: sizeConfig.dimension,
          borderRadius: radii.full,
          backgroundColor: bgColor,
        },
        style,
      ]}
      accessible={true}
      accessibilityRole="image"
      accessibilityLabel={`Avatar for ${name}`}
    >
      <Text
        style={[
          styles.initials,
          { fontSize: sizeConfig.fontSize, lineHeight: sizeConfig.lineHeight, color: textColor },
        ]}
      >
        {initials}
      </Text>
    </View>
  );
};

function getInitials(name: string): string {
  if (!name || !name.trim()) return '?';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function getSizeConfig(
  size: 'sm' | 'md' | 'lg'
): { dimension: number; fontSize: number; lineHeight: number } {
  switch (size) {
    case 'sm':
      return { dimension: 28, fontSize: 11, lineHeight: 14 };
    case 'lg':
      return { dimension: 48, fontSize: 18, lineHeight: 22 };
    case 'md':
    default:
      return { dimension: 36, fontSize: 13, lineHeight: 16 };
  }
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  initials: {
    fontFamily: typography.headline.fontFamily,
    fontWeight: '700',
    letterSpacing: 0.4,
    textAlign: 'center',
  },
});
