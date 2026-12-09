/**
 * Rota UI Component, HeroBanner
 * Onboarding gate welcome card: 135 degree brand gradient, radius 28, two soft white circles,
 * white title (Jakarta 800, 26) and body. One of the two places a gradient remains.
 * Authority: REDESIGN_HANDOFF.md sections 4.3 and 5; design-reference OnboardingGate
 */

import React, { useCallback, useId, useState } from 'react';
import { LayoutChangeEvent, View, Text, StyleSheet, ViewStyle } from 'react-native';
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
  const rawId = useId();
  const gradientId = `heroBannerGrad_${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const [bannerSize, setBannerSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const nextWidth = Math.ceil(event.nativeEvent.layout.width);
    const nextHeight = Math.ceil(event.nativeEvent.layout.height);
    if (nextWidth <= 0 || nextHeight <= 0) {
      return;
    }
    setBannerSize((prev) =>
      prev.width === nextWidth && prev.height === nextHeight
        ? prev
        : { width: nextWidth, height: nextHeight }
    );
  }, []);

  return (
    <View
      onLayout={handleLayout}
      style={[styles.card, { backgroundColor: theme.gradient.hero[0] }, style]}
    >
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        {bannerSize.width > 0 && bannerSize.height > 0 ? (
          <Svg
            width={bannerSize.width}
            height={bannerSize.height}
            viewBox={`0 0 ${bannerSize.width} ${bannerSize.height}`}
            preserveAspectRatio="none"
            style={styles.gradientSvg}
            pointerEvents="none"
          >
            <Defs>
              <SvgLinearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor={theme.gradient.hero[0]} stopOpacity="1" />
                <Stop offset="100%" stopColor={theme.gradient.hero[2]} stopOpacity="1" />
              </SvgLinearGradient>
            </Defs>
            <Rect
              x={0}
              y={0}
              width={bannerSize.width}
              height={bannerSize.height}
              fill={`url(#${gradientId})`}
            />
          </Svg>
        ) : null}
        <View style={[styles.circleLarge, { backgroundColor: onHero.circleStrong }]} />
        <View style={[styles.circleSmall, { backgroundColor: onHero.circleSoft }]} />
      </View>

      <View style={styles.content}>
        <Text accessibilityRole="header" style={[styles.title, { color: onHero.text }]}>
          {title}
        </Text>
        {body ? <Text style={[styles.body, { color: onHero.textBody }]}>{body}</Text> : null}
        {children}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    width: '100%',
    borderRadius: radii.hero,
    overflow: 'hidden',
  },
  gradientSvg: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  content: {
    width: '100%',
    paddingVertical: 22,
    paddingHorizontal: 20,
    gap: 8,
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
    lineHeight: undefined,
    textAlignVertical: undefined,
    flexShrink: 1,
  },
  body: {
    ...typography.body,
    lineHeight: undefined,
    textAlignVertical: undefined,
    flexShrink: 1,
  },
});
