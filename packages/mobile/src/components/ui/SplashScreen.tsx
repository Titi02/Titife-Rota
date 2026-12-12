/**
 * Rota Mobile, Animated Brand Splash (redesign)
 *
 * Presentation-only overlay shown while fonts load and the session restores.
 * Matches design-reference Main (light) and MainDark (dark): flat canvas, two concentric
 * hairline rings, a breathing mint halo, four floating mini cards, the logo tile with a
 * slowly spinning ring, the wordmark and tagline, and a sweeping progress bar.
 *
 * Tweaks from the design: `animate` on/off, reduced motion (static), `accentColor`.
 *
 * Contract (unchanged):
 *   <RotaSplash ready={appReady} onFinish={() => setShowSplash(false)} />
 * It stays up for at least `minDurationMs`, then, once `ready`, fades out and calls `onFinish`.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Users, CalendarDays, ArrowRightLeft, Clock3, LucideIcon } from 'lucide-react-native';
import Svg, { Circle, G, Line } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { FONT_FAMILIES, androidTextMetrics, typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';
import { logoTile } from '../../theme/brand';
import { strings } from '../../strings/en';
import { ROTA_SPLASH_TIMING, resolveRotaSplashTiming } from '../../utils/splashTiming';

export { ROTA_SPLASH_TIMING, resolveRotaSplashTiming };

export interface RotaSplashProps {
  /** True once fonts are loaded and the session has been restored. */
  ready: boolean;
  /** Called after the exit fade completes. */
  onFinish?: () => void;
  /** Minimum time the splash stays visible so the intro never flashes. */
  minDurationMs?: number;
  /** Design tweak: turn the ambient animation off (reduced motion always turns it off). */
  animate?: boolean;
  /** Design tweak: logo tile and progress colour. */
  accentColor?: string;
  /** Called once after the splash overlay finishes its first layout pass (for seamless native handoff). */
  onFirstLayout?: () => void;
}

/** Frame the design was drawn in; offsets below are relative to the logo centre. */
const DESIGN_W = 390;
const DESIGN_H = 844;
const CENTER_Y = 362;
const LOGO = 120;
const MARK = 92;

const EASE_OUT = Easing.bezier(0.2, 0.8, 0.2, 1);

const breathe = (value: Animated.Value, duration: number) =>
  Animated.loop(
    Animated.sequence([
      Animated.timing(value, { toValue: 1, duration: duration / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      Animated.timing(value, { toValue: 0, duration: duration / 2, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
    ])
  );

export const RotaSplash: React.FC<RotaSplashProps> = ({
  ready,
  onFinish,
  minDurationMs = ROTA_SPLASH_TIMING.defaultMinDurationMs,
  animate = true,
  accentColor = logoTile.tile,
  onFirstLayout,
}) => {
  const { theme } = useTheme();
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const timing = resolveRotaSplashTiming({ minDurationMs, reducedMotion, animate });
  const { isAnimated, effectiveMinMs, exitDurationMs } = timing;

  const initialIntroOpacity = isAnimated ? 0 : 1;
  const exit = useRef(new Animated.Value(1)).current;
  const logoIn = useRef(new Animated.Value(initialIntroOpacity)).current;
  const wordIn = useRef(new Animated.Value(initialIntroOpacity)).current;
  const tagIn = useRef(new Animated.Value(initialIntroOpacity)).current;
  const footIn = useRef(new Animated.Value(initialIntroOpacity)).current;
  const spin = useRef(new Animated.Value(0)).current;
  const floatA = useRef(new Animated.Value(0)).current;
  const floatB = useRef(new Animated.Value(0)).current;
  const halo = useRef(new Animated.Value(0)).current;
  const sweep = useRef(new Animated.Value(0)).current;

  const mountedAtRef = useRef(Date.now());
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const didNotifyLayoutRef = useRef(false);
  const exiting = useRef(false);
  const [minDone, setMinDone] = useState(effectiveMinMs <= 0);

  // Intro choreography and ambient loops (BUG-051: compressed intro finishes at ~560 ms)
  useEffect(() => {
    if (!isAnimated) {
      [logoIn, wordIn, tagIn, footIn].forEach((v) => {
        v.stopAnimation();
        v.setValue(1);
      });
      [spin, floatA, floatB, halo, sweep].forEach((v) => {
        v.stopAnimation();
        v.setValue(0);
      });
      return;
    }
    const { intro: introTiming } = ROTA_SPLASH_TIMING;
    const rise = (v: Animated.Value, delay: number, duration: number) =>
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(v, { toValue: 1, duration, easing: EASE_OUT, useNativeDriver: true }),
      ]);
    const intro = Animated.parallel([
      Animated.timing(logoIn, {
        toValue: 1,
        duration: introTiming.logoDurationMs,
        easing: EASE_OUT,
        useNativeDriver: true,
      }),
      rise(wordIn, introTiming.wordDelayMs, introTiming.wordDurationMs),
      rise(tagIn, introTiming.tagDelayMs, introTiming.tagDurationMs),
      rise(footIn, introTiming.footDelayMs, introTiming.footDurationMs),
    ]);
    intro.start();

    const loops = [
      Animated.loop(Animated.timing(spin, { toValue: 1, duration: 16000, easing: Easing.linear, useNativeDriver: true })),
      breathe(floatA, 4200),
      breathe(floatB, 5000),
      breathe(halo, 3400),
      Animated.loop(
        Animated.timing(sweep, { toValue: 1, duration: 1500, easing: Easing.bezier(0.6, 0, 0.4, 1), useNativeDriver: true })
      ),
    ];
    loops.forEach((l) => l.start());
    return () => {
      intro.stop();
      loops.forEach((l) => l.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAnimated]);

  // Minimum visible duration (900 ms default, 500 ms reduced motion) measured from mount
  useEffect(() => {
    if (effectiveMinMs <= 0) {
      setMinDone(true);
      return;
    }
    const elapsedMs = Date.now() - mountedAtRef.current;
    const remainingMs = Math.max(0, effectiveMinMs - elapsedMs);
    if (remainingMs <= 0) {
      setMinDone(true);
      return;
    }
    const t = setTimeout(() => setMinDone(true), remainingMs);
    return () => clearTimeout(t);
  }, [effectiveMinMs]);

  // Exit once the app is ready AND the minimum time has passed
  useEffect(() => {
    if (!ready || !minDone || exiting.current) return;
    exiting.current = true;
    Animated.timing(exit, {
      toValue: 0,
      duration: exitDurationMs,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start(() => onFinishRef.current?.());
  }, [ready, minDone, exitDurationMs, exit]);

  useEffect(() => {
    AccessibilityInfo.announceForAccessibility?.(strings.splash.loading);
  }, []);

  // Scale the design's horizontal offsets to the device; keep the vertical rhythm.
  const sx = width / DESIGN_W;
  const cx = width / 2;
  const cy = height * (CENTER_Y / DESIGN_H);

  const t = useMemo(
    () => ({
      logoScale: logoIn.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }),
      spinDeg: spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }),
      floatAY: floatA.interpolate({ inputRange: [0, 1], outputRange: [0, -8] }),
      floatBY: floatB.interpolate({ inputRange: [0, 1], outputRange: [0, 7] }),
      haloScale: halo.interpolate({ inputRange: [0, 1], outputRange: [1, 1.06] }),
      haloOpacity: halo.interpolate({ inputRange: [0, 1], outputRange: [0.9, 0.6] }),
      rise: (v: Animated.Value) => v.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }),
      sweepX: sweep.interpolate({ inputRange: [0, 1], outputRange: [-48, 120] }),
    }),
    [logoIn, spin, floatA, floatB, halo, sweep]
  );

  const circle = (size: number) => ({
    position: 'absolute' as const,
    width: size,
    height: size,
    borderRadius: size / 2,
    left: cx - size / 2,
    top: cy - size / 2,
  });

  const miniCards: Array<{ dx: number; dy: number; icon: LucideIcon; bg: string; fg: string; y: Animated.AnimatedInterpolation<number> }> = [
    { dx: -125, dy: -154, icon: Users, bg: theme.accents.green.bg, fg: theme.accents.green.icon, y: t.floatAY },
    { dx: 125, dy: -190, icon: CalendarDays, bg: theme.accents.blue.bg, fg: theme.accents.blue.icon, y: t.floatBY },
    { dx: -135, dy: 166, icon: ArrowRightLeft, bg: theme.accents.amberAlt.bg, fg: theme.splash.orangeIcon, y: t.floatBY },
    { dx: 135, dy: 138, icon: Clock3, bg: theme.accents.purple.bg, fg: theme.accents.purple.icon, y: t.floatAY },
  ];

  return (
    <Animated.View
      onLayout={() => {
        if (!didNotifyLayoutRef.current) {
          didNotifyLayoutRef.current = true;
          onFirstLayout?.();
        }
      }}
      style={[
        StyleSheet.absoluteFill,
        styles.overlayRoot,
        { backgroundColor: theme.canvas.background, opacity: exit },
      ]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={strings.splash.loading}
      accessibilityLiveRegion="polite"
      pointerEvents="auto"
    >
      {/* Concentric hairline rings and breathing halo */}
      <View pointerEvents="none" style={[circle(520), { borderWidth: 1, borderColor: theme.splash.ringOuter }]} />
      <View pointerEvents="none" style={[circle(360), { borderWidth: 1, borderColor: theme.splash.ringInner }]} />
      <Animated.View
        pointerEvents="none"
        style={[
          circle(220),
          { backgroundColor: theme.splash.halo, opacity: t.haloOpacity, transform: [{ scale: t.haloScale }] },
        ]}
      />

      {/* Floating mini cards */}
      {miniCards.map((card, i) => {
        const Icon = card.icon;
        return (
          <Animated.View
            key={i}
            pointerEvents="none"
            style={[
              styles.miniCard,
              {
                left: cx + card.dx * sx - 30,
                top: cy + card.dy - 30,
                backgroundColor: theme.surface.card,
                borderColor: theme.border.hairline,
                shadowColor: theme.shadow.card,
                transform: [{ translateY: card.y }],
              },
            ]}
          >
            <View style={[styles.miniTile, { backgroundColor: card.bg }]}>
              <Icon size={22} color={card.fg} strokeWidth={1.8} />
            </View>
          </Animated.View>
        );
      })}

      {/* Logo, wordmark and tagline */}
      <View style={[styles.center, { top: cy - LOGO / 2 }]}>
        <Animated.View
          style={[
            styles.logo,
            { backgroundColor: accentColor, shadowColor: accentColor },
            { opacity: logoIn, transform: [{ scale: t.logoScale }] },
          ]}
        >
          <Animated.View style={[styles.markLayer, { transform: [{ rotate: t.spinDeg }] }]}>
            <Svg width={MARK} height={MARK} viewBox="0 0 100 100">
              <Circle
                cx="50"
                cy="50"
                r="38"
                fill="none"
                stroke={logoTile.ring}
                strokeWidth={8}
                strokeLinecap="round"
                strokeDasharray="63.6 16"
                rotation={-90}
                origin="50, 50"
              />
            </Svg>
          </Animated.View>
          <View style={styles.markLayer} accessible accessibilityRole="image" accessibilityLabel={strings.splash.logoLabel}>
            <Svg width={MARK} height={MARK} viewBox="0 0 100 100">
              <Circle cx="50" cy="50" r="21" fill={logoTile.ring} />
              <G stroke={logoTile.hands} strokeWidth={4.5} strokeLinecap="round">
                <Line x1="50" y1="50" x2="50" y2="37" />
                <Line x1="50" y1="50" x2="60" y2="55" />
              </G>
              <Circle cx="50" cy="50" r="2.6" fill={logoTile.hands} />
            </Svg>
          </View>
        </Animated.View>

        <Animated.Text
          style={[
            styles.wordmark,
            { color: theme.text.primary, opacity: wordIn, transform: [{ translateY: t.rise(wordIn) }] },
          ]}
        >
          {strings.splash.wordmark}
        </Animated.Text>
        <Animated.Text
          style={[
            styles.tagline,
            { color: theme.text.secondary, opacity: tagIn, transform: [{ translateY: t.rise(tagIn) }] },
          ]}
        >
          {strings.splash.tagline}
        </Animated.Text>
      </View>

      {/* Progress sweep and footer line */}
      <Animated.View
        style={[styles.foot, { opacity: footIn, transform: [{ translateY: t.rise(footIn) }] }]}
      >
        <View style={[styles.track, { backgroundColor: theme.splash.track }]}>
          <Animated.View
            style={[
              styles.sweep,
              {
                backgroundColor: accentColor,
                transform: [{ translateX: isAnimated ? t.sweepX : 36 }],
              },
            ]}
          />
        </View>
        <Text style={[styles.footer, { color: theme.text.muted }]}>{strings.splash.footer}</Text>
      </Animated.View>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  overlayRoot: {
    zIndex: 9999,
    elevation: 9999,
  },
  miniCard: {
    position: 'absolute',
    width: 60,
    height: 60,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.08,
    shadowRadius: 24,
    elevation: 3,
  },
  miniTile: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  logo: {
    width: LOGO,
    height: LOGO,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 18 },
    shadowOpacity: 0.28,
    shadowRadius: 40,
    elevation: 10,
  },
  markLayer: {
    position: 'absolute',
    left: (LOGO - MARK) / 2,
    top: (LOGO - MARK) / 2,
    width: MARK,
    height: MARK,
  },
  wordmark: {
    marginTop: 30,
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 44,
    lineHeight: 52,
    fontWeight: '800',
    letterSpacing: -1.2,
    ...androidTextMetrics,
  },
  tagline: {
    marginTop: 6,
    ...typography.bodyMedium,
    fontSize: 16,
    lineHeight: 24,
  },
  foot: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 64,
    alignItems: 'center',
    gap: 14,
  },
  track: {
    width: 120,
    height: 4,
    borderRadius: radii.pill,
    overflow: 'hidden',
  },
  sweep: {
    width: 48,
    height: 4,
    borderRadius: radii.pill,
  },
  footer: {
    ...typography.caption,
    letterSpacing: 0.3,
  },
});
