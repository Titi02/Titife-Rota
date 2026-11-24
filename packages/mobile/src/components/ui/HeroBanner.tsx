/**
 * Rota UI Component, HeroBanner
 * Onboarding gate welcome card: 135 degree brand gradient, radius 28, two soft white circles,
 * white title (Jakarta 800, 26) and body. One of the two places a gradient remains.
 * Authority: REDESIGN_HANDOFF.md sections 4.3 and 5; design-reference OnboardingGate
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient as SvgLinearGradient, Rect, Stop } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeContext';
import { onHero } from '../../theme/brand';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export interface HeroBannerProps {
  title: string;
  body?: string;
  children?: React.ReactNode;
  style?: ViewStyle;
}

export const HeroBanner: React.FC<HeroBannerProps> = ({ title, body, children, style }) => {
  const { theme } = useTheme();
  return (
    <View style={[styles.card, style]}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <SvgLinearGradient id="heroBannerGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <Stop offset="0%" stopColor={theme.gradient.hero[0]} stopOpacity="1" />
            <Stop offset="100%" stopColor={theme.gradient.hero[2]} stopOpacity="1" />
          </SvgLinearGradient>
        </Defs>
        <Rect width="100%" height="100%" rx={radii.hero} fill="url(#heroBannerGrad)" />
      </Svg>
      <View pointerEvents="none" style={[styles.circleLarge, { backgroundColor: onHero.circleStrong }]} />
      <View pointerEvents="none" style={[styles.circleSmall, { backgroundColor: onHero.circleSoft }]} />
      <Text accessibilityRole="header" style={[styles.title, { color: onHero.text }]}>
        {title}
      </Text>
      {body ? <Text style={[styles.body, { color: onHero.textBody }]}>{body}</Text> : null}
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.hero,
    paddingVertical: 22,
    paddingHorizontal: 20,
    gap: 8,
    overflow: 'hidden',
  },
  circleLarge: {
    position: 'absolute',
    right: -30,
    top: -30,
    width: 130,
    height: 130,
    borderRadius: radii.pill,
  },
  circleSmall: {
    position: 'absolute',
    right: 30,
    bottom: -44,
    width: 90,
    height: 90,
    borderRadius: radii.pill,
  },
  title: {
    ...typography.title1,
    letterSpacing: -0.5,
  },
  body: {
    ...typography.body,
    lineHeight: 21,
    maxWidth: 270,
  },
});
