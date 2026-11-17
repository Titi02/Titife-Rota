/**
 * Rota UI Component — Vector Icon Wrapper
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 8.3
 * Enforces uniform 2px stroke width and theme-aware defaults.
 */

import React from 'react';
import { LucideIcon, LucideProps } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';

export interface IconProps extends Omit<LucideProps, 'color'> {
  icon: LucideIcon;
  size?: number;
  color?: string;
  strokeWidth?: number;
}

export const Icon: React.FC<IconProps> = ({
  icon: IconComponent,
  size = 20,
  color,
  strokeWidth = 2,
  ...rest
}) => {
  const { theme } = useTheme();
  return (
    <IconComponent
      size={size}
      color={color ?? theme.text.secondary}
      strokeWidth={strokeWidth}
      {...rest}
    />
  );
};

