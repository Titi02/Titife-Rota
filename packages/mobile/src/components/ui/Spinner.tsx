/**
 * Rota UI Component, Spinner
 * Mint ring with a brand-bright arc, rotating every 0.9s (linear). With reduced motion the
 * arc is shown still. Used by StateScreen for verifying and resolving states.
 * Authority: REDESIGN_HANDOFF.md section 4.6; design-reference CheckoutReturn, InviteLanding
 */

import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View, ViewStyle } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { motion } from '../../theme/spacing';

export const Spinner: React.FC<{ size?: number; accessibilityLabel?: string; style?: ViewStyle }> = ({
  size = 44,
  accessibilityLabel,
  style,
}) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const spin = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (reducedMotion) {
      spin.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(spin, { toValue: 1, duration: motion.spinnerLoop, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => loop.stop();
  }, [reducedMotion, spin]);

  return (
    <View
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? 'progressbar' : undefined}
      accessibilityLabel={accessibilityLabel}
      style={style}
    >
      <Animated.View
        style={{ transform: [{ rotate: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}
      >
        <Svg width={size} height={size} viewBox="0 0 44 44" fill="none">
          <Circle cx="22" cy="22" r="18" stroke={theme.brand.subtleBorder} strokeWidth={4} />
          <Path d="M22 4a18 18 0 0 1 18 18" stroke={theme.brand.bright} strokeWidth={4} strokeLinecap="round" />
        </Svg>
      </Animated.View>
    </View>
  );
};
