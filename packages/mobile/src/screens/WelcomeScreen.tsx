/**
 * Rota Mobile, Welcome Screen (Approved Redesign)
 * Photographic hero, floating frosted glass cards, emerald gradients, and accessible controls.
 * Authority: WELCOME_HANDOFF.md, Rota_PRD_Revised_Build_Ready (1).md Section 12.1 & 12.2.
 */

import React from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  Image,
  useWindowDimensions,
  PixelRatio,
  StyleProp,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, {
  Path,
  Rect,
  Defs,
  RadialGradient,
  LinearGradient as SvgLinearGradient,
  Stop,
  Mask,
  Text as SvgText,
} from 'react-native-svg';
import { CalendarCheck, Users, Check, ArrowRight } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { FONT_FAMILIES, typography } from '../theme/typography';
import { radii, MIN_TOUCH_TARGET } from '../theme/spacing';
import { Banner } from '../components/ui/Banner';
import { RotaMark } from '../components/ui/RotaMark';
import { useAuth } from '../context/AuthContext';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';

const welcomeHeroImage = require('../assets/images/welcome-hero.jpg');

let gradUniqueIdCounter = 0;

export interface ParsedColorStop {
  color: string;
  opacity: number;
}

/**
 * Extracts explicit stopOpacity for react-native-svg on Android.
 * Android native SVG gradient parser discards alpha in stopColor unless stopOpacity is explicitly supplied.
 */
export function parseColorStop(input: string): ParsedColorStop {
  const match = input.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/i);
  if (match) {
    return {
      color: `rgb(${match[1]}, ${match[2]}, ${match[3]})`,
      opacity: parseFloat(match[4]),
    };
  }
  return { color: input, opacity: 1 };
}

interface SvgGradientProps {
  colors: readonly string[];
  locations?: readonly number[];
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: 'box-none' | 'none' | 'box-only' | 'auto';
  children?: React.ReactNode;
}

const SvgGradient: React.FC<SvgGradientProps> = ({
  colors,
  locations,
  start = { x: 0, y: 0 },
  end = { x: 0, y: 1 },
  borderRadius = 0,
  style,
  pointerEvents = 'none',
  children,
}) => {
  const idRef = React.useRef<string>('');
  if (!idRef.current) {
    idRef.current = `welcome_grad_${++gradUniqueIdCounter}`;
  }
  const gradId = idRef.current;
  // SVG <Rect rx={...}> clamps rx to width/2 and ry to height/2, creating an ellipse if rx >= 100.
  // For stadium pills (height 49dp), half-height is 24.5dp.
  const effectiveRadius = borderRadius >= 100 ? 24.5 : borderRadius;

  return (
    <View style={style} pointerEvents={pointerEvents}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
        <Defs>
          <SvgLinearGradient
            id={gradId}
            x1={`${start.x * 100}%`}
            y1={`${start.y * 100}%`}
            x2={`${end.x * 100}%`}
            y2={`${end.y * 100}%`}
          >
            {colors.map((color, idx) => {
              const offset =
                locations && locations[idx] !== undefined
                  ? `${Math.round(locations[idx] * 100)}%`
                  : `${Math.round((idx / Math.max(colors.length - 1, 1)) * 100)}%`;
              const parsed = parseColorStop(color);
              return (
                <Stop
                  key={idx}
                  offset={offset}
                  stopColor={parsed.color}
                  stopOpacity={parsed.opacity}
                />
              );
            })}
          </SvgLinearGradient>
        </Defs>
        <Rect width="100%" height="100%" rx={effectiveRadius} ry={effectiveRadius} fill={`url(#${gradId})`} />
      </Svg>
      {children}
    </View>
  );
};

export const WelcomeScreen: React.FC = () => {
  const { navigateTo } = useAuth();
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const sessionNotice = useAppStore((s) => s.sessionNotice);
  const setSessionNotice = useAppStore((s) => s.setSessionNotice);

  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const fontScale = PixelRatio.getFontScale();

  // Reference design frame is 390 x 844 CSS pixels
  const contentWidth = Math.min(windowWidth, 480);
  const factor = contentWidth / 390;
  const heroHeight = Math.round(contentWidth * (749 / 390));

  // Top header and headline positioning respecting safe areas
  const topSafePad = Math.max(insets.top, 20);
  const headerTop = topSafePad + 12;
  const headlineTop = headerTop + 54;

  // Safe bottom padding accounting for Android system navigation bar (3-button / gesture)
  // When Android 3-button navigation is non-translucent, insets.bottom is 0, but navigation bar is present.
  // We guarantee a minimum clearance of 24dp for the baseline plus 16dp inner breathing room.
  const bottomInset = insets.bottom > 0 ? insets.bottom : 24;
  const bottomClearance = bottomInset + 16;

  // Device and accessibility scaling metrics
  const isHighFontScale = fontScale > 1.25;

  // Dynamic layout calculation for actions cluster:
  // Card 3 bottom is at Math.round(565 * factor).
  // Total height of actionsCluster: Sign in (49) + gap (12) + Create account (48) + gap (11) + Invite link (48) = 168dp.
  const clusterHeight = 168;
  const card3Bottom = Math.round(565 * factor);
  const headlineHeightEstimate = isHighFontScale ? 260 : 160;
  const sessionNoticeOffset = sessionNotice ? 80 : 0;
  const contentTopTotal = headlineTop + headlineHeightEstimate + sessionNoticeOffset;
  const minActionTop = Math.max(card3Bottom + 16, contentTopTotal + 20);

  // Pin actions cluster to the bottom of the viewport when space permits (WELCOME_HANDOFF.md Section 6).
  // If viewport is shorter or scaled content overflows, flow below cards and allow natural scroll.
  const pinnedActionTop = windowHeight - clusterHeight - bottomClearance;
  const actionsMarginTop = Math.max(pinnedActionTop, minActionTop);

  const totalContentHeight = actionsMarginTop + clusterHeight + bottomClearance;
  const requiresScroll = totalContentHeight > windowHeight || isHighFontScale || Boolean(sessionNotice);

  return (
    <View style={[styles.canvas, { backgroundColor: theme.welcome.canvasBg }]}>
      <ScrollView
        bounces={false}
        scrollEnabled={requiresScroll}
        showsVerticalScrollIndicator={false}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContainer,
          {
            minHeight: windowHeight,
          },
        ]}
      >
        {/* Layer 1: Photographic Hero (Cover fit, top-anchored) */}
        <View
          style={[styles.heroContainer, { width: contentWidth, height: heroHeight }]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <Image
            source={welcomeHeroImage}
            style={[styles.heroImage, { width: contentWidth, height: heroHeight }]}
            resizeMode="cover"
          />
          {theme.welcome.photoDimOverlay ? (
            <View
              style={[
                StyleSheet.absoluteFill,
                { backgroundColor: theme.welcome.photoDimOverlay },
              ]}
            />
          ) : null}
        </View>

        {/* Layer 2: Top Veil Gradient (Angled fade with vertical mask to seamless transparent) */}
        <View
          style={[
            styles.topVeilContainer,
            { width: contentWidth, height: Math.round(330 * factor) },
          ]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <Svg
            width={contentWidth}
            height={Math.round(330 * factor)}
            viewBox="0 0 390 330"
          >
            <Defs>
              <SvgLinearGradient
                id="topVeilAngled"
                x1="0%"
                y1="0%"
                x2="100%"
                y2="20%"
              >
                {theme.welcome.topVeilStops.map((colorStr, idx) => {
                  const offsets = ['0%', '52%', '100%'];
                  const parsed = parseColorStop(colorStr);
                  return (
                    <Stop
                      key={idx}
                      offset={offsets[idx]}
                      stopColor={parsed.color}
                      stopOpacity={parsed.opacity}
                    />
                  );
                })}
              </SvgLinearGradient>
              <SvgLinearGradient
                id="topVeilVerticalFade"
                x1="0%"
                y1="0%"
                x2="0%"
                y2="100%"
              >
                <Stop offset="0%" stopColor="white" stopOpacity={1} />
                <Stop offset="50%" stopColor="white" stopOpacity={1} />
                <Stop offset="100%" stopColor="black" stopOpacity={0} />
              </SvgLinearGradient>
              <Mask id="topVeilMask">
                <Rect width="390" height="330" fill="url(#topVeilVerticalFade)" />
              </Mask>
            </Defs>
            <Rect
              width="390"
              height="330"
              fill="url(#topVeilAngled)"
              mask="url(#topVeilMask)"
            />
          </Svg>
        </View>

        {/* Layer 3: Left Plant Veil (Radial gradient concealing pot plant behind subheadline) */}
        <View
          style={[
            styles.plantVeilContainer,
            {
              top: Math.round(170 * factor),
              width: Math.round(200 * factor),
              height: Math.round(150 * factor),
            },
          ]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <Svg
            width={Math.round(200 * factor)}
            height={Math.round(150 * factor)}
            viewBox="0 0 200 150"
          >
            <Defs>
              <RadialGradient
                id="plantVeilRadial"
                cx="28"
                cy="85"
                r="62"
                fx="28"
                fy="85"
                gradientUnits="userSpaceOnUse"
              >
                {theme.welcome.plantVeilStops.map((colorStr, idx) => {
                  const offsets = ['0%', '48%', '100%'];
                  const parsed = parseColorStop(colorStr);
                  return (
                    <Stop
                      key={idx}
                      offset={offsets[idx] ?? `${idx * 50}%`}
                      stopColor={parsed.color}
                      stopOpacity={parsed.opacity}
                    />
                  );
                })}
              </RadialGradient>
            </Defs>
            <Rect width="200" height="150" fill="url(#plantVeilRadial)" />
          </Svg>
        </View>

        {/* Layer 4: Bottom Emerald Gradient (Full width, covers buttons area) */}
        <View
          style={[
            styles.bottomGradientContainer,
            {
              top: Math.round(556 * factor),
              minHeight: Math.max(totalContentHeight - Math.round(556 * factor), 288),
            },
          ]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <SvgGradient
            colors={theme.welcome.bottomGradientStops}
            locations={[0, 0.15, 0.33, 0.45, 0.62, 0.78, 1.0]}
            style={StyleSheet.absoluteFill}
          />
        </View>

        {/* Layer 5: Sparkle Decorative SVG Strokes (Hidden from accessibility) */}
        <View
          style={[
            styles.sparkleContainer,
            { width: contentWidth, height: Math.round(844 * factor) },
          ]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          <Svg
            width={contentWidth}
            height={Math.round(844 * factor)}
            viewBox="0 0 390 844"
            fill="none"
            stroke={theme.welcome.sparkleStroke}
            strokeWidth={2.4}
            strokeLinecap="round"
          >
            <Path d="M153.3 273.5 L163.8 289.6" />
            <Path d="M173 274 L173.4 283" />
            <Path d="M141 291.3 L156.9 299" />
            <Path d="M143.1 312.6 L153.3 313.7" />
          </Svg>
        </View>

        {/* Layer 6: Three Rotated Frosted Glass Cards (Decorative, hidden from accessibility) */}
        <View
          style={[styles.cardsLayer, { width: contentWidth }]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
        >
          {/* Glass Card 1: Plan shifts with ease (centre: 316, 255; size: 118 x 84; +8 deg) */}
          <View
            style={[
              styles.glassCard,
              {
                left: Math.round(316 * factor - (118 * factor) / 2),
                top: Math.round(255 * factor - (84 * factor) / 2),
                width: Math.round(118 * factor),
                height: Math.round(84 * factor),
                borderRadius: Math.round(23 * factor),
                borderColor: theme.welcome.glassCard.border,
                shadowColor: theme.welcome.glassCard.shadow,
                transform: [{ rotate: '8deg' }],
              },
            ]}
          >
            <SvgGradient
              colors={theme.welcome.glassCard.bgStops}
              locations={[0, 0.48, 1.0]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              borderRadius={Math.round(23 * factor)}
              style={StyleSheet.absoluteFill}
            />
            <View
              style={[
                styles.card1Tile,
                {
                  backgroundColor: theme.welcome.card1Tile.bg,
                  borderColor: theme.welcome.card1Tile.border,
                },
              ]}
            >
              <CalendarCheck
                size={18}
                color={theme.welcome.card1Tile.icon}
                strokeWidth={2.2}
              />
            </View>
            <Text
              style={[
                typography.welcomeCardText,
                { color: theme.welcome.glassCard.text },
              ]}
              numberOfLines={2}
            >
              {'Plan shifts\nwith ease'}
            </Text>
          </View>

          {/* Glass Card 2: Coordinate your team (centre: 80, 449; size: 126 x 88; -10 deg) */}
          <View
            style={[
              styles.glassCard,
              {
                left: Math.round(80 * factor - (126 * factor) / 2),
                top: Math.round(449 * factor - (88 * factor) / 2),
                width: Math.round(126 * factor),
                height: Math.round(88 * factor),
                borderRadius: Math.round(24 * factor),
                borderColor: theme.welcome.glassCard.border,
                shadowColor: theme.welcome.glassCard.shadow,
                transform: [{ rotate: '-10deg' }],
              },
            ]}
          >
            <SvgGradient
              colors={theme.welcome.glassCard.bgStops}
              locations={[0, 0.48, 1.0]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              borderRadius={Math.round(24 * factor)}
              style={StyleSheet.absoluteFill}
            />
            <SvgGradient
              colors={theme.welcome.card2Tile.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              borderRadius={9}
              style={styles.card2Tile}
              pointerEvents="auto"
            >
              <Users
                size={17}
                color={theme.welcome.card2Tile.icon}
                strokeWidth={2}
              />
            </SvgGradient>
            <Text
              style={[
                typography.welcomeCardText,
                { color: theme.welcome.glassCard.text },
              ]}
              numberOfLines={2}
            >
              {'Coordinate\nyour team'}
            </Text>
          </View>

          {/* Glass Card 3: Keep everyone on track (centre: 315, 521; size: 128 x 88; +7 deg) */}
          <View
            style={[
              styles.glassCard,
              {
                left: Math.round(315 * factor - (128 * factor) / 2),
                top: Math.round(521 * factor - (88 * factor) / 2),
                width: Math.round(128 * factor),
                height: Math.round(88 * factor),
                borderRadius: Math.round(24 * factor),
                borderColor: theme.welcome.glassCard.border,
                shadowColor: theme.welcome.glassCard.shadow,
                transform: [{ rotate: '7deg' }],
              },
            ]}
          >
            <SvgGradient
              colors={theme.welcome.glassCard.bgStops}
              locations={[0, 0.48, 1.0]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              borderRadius={Math.round(24 * factor)}
              style={StyleSheet.absoluteFill}
            />
            {/* Soft white streak across upper portion */}
            <View
              style={[
                styles.card3Streak,
                { backgroundColor: theme.welcome.card3Tile.streak },
              ]}
            />
            <SvgGradient
              colors={theme.welcome.card3Tile.gradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              borderRadius={10}
              style={styles.card3Tile}
              pointerEvents="auto"
            >
              <Check
                size={15}
                color={theme.welcome.card3Tile.icon}
                strokeWidth={2.6}
              />
            </SvgGradient>
            <Text
              style={[
                typography.welcomeCardText,
                styles.card3Text,
                { color: theme.welcome.glassCard.text },
              ]}
              numberOfLines={2}
            >
              {'Keep everyone\non track'}
            </Text>
          </View>
        </View>

        {/* Layer 7: Accessible Interactive Content Container */}
        <View style={[styles.contentColumn, { width: contentWidth }]}>
          {/* Header Row: Logo Tile & Wordmark */}
          <View
            style={[
              styles.headerRow,
              {
                left: Math.round(30 * factor),
                top: headerTop,
              },
            ]}
          >
            <View
              accessible={true}
              accessibilityRole="image"
              accessibilityLabel={strings.welcome.logoLabel}
              style={[
                styles.logoTileWrapper,
                { shadowColor: theme.welcome.logo.shadow },
              ]}
            >
              <SvgGradient
                colors={theme.welcome.logo.gradient}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                borderRadius={11}
                style={styles.logoTileGradient}
                pointerEvents="auto"
              >
                <RotaMark size={30} />
              </SvgGradient>
            </View>
            <Text
              style={[
                typography.welcomeWordmark,
                { color: theme.welcome.wordmark },
              ]}
            >
              {strings.welcome.title}
            </Text>
          </View>

          {/* Headline Section */}
          <View
            style={[
              styles.headlineSection,
              {
                left: Math.round(29 * factor),
                top: headlineTop,
                width: Math.round(332 * factor),
              },
            ]}
          >
            <View
              accessible={true}
              accessibilityRole="header"
              accessibilityLabel="Smarter shifts. Happier teams."
            >
              <Text
                style={[
                  typography.welcomeHeadline,
                  { color: theme.welcome.headlineLine1 },
                ]}
                maxFontSizeMultiplier={2}
                accessibilityElementsHidden={true}
                importantForAccessibility="no"
              >
                Smarter shifts.
              </Text>

              {/* Gradient text for standard scale, solid text for high font-scaling */}
              {!isHighFontScale ? (
                <View
                  style={styles.svgTextWrapper}
                  accessibilityElementsHidden={true}
                  importantForAccessibility="no"
                >
                  <Svg
                    height={Math.round(42 * factor)}
                    width={Math.round(260 * factor)}
                    viewBox="0 0 260 42"
                  >
                    <Defs>
                      <SvgLinearGradient
                        id="welcomeHeadlineGrad"
                        x1="0%"
                        y1="0%"
                        x2="100%"
                        y2="0%"
                      >
                        <Stop
                          offset="0%"
                          stopColor={theme.welcome.headlineLine2[0]}
                        />
                        <Stop
                          offset="100%"
                          stopColor={theme.welcome.headlineLine2[1]}
                        />
                      </SvgLinearGradient>
                    </Defs>
                    <SvgText
                      x="0"
                      y="31"
                      fill="url(#welcomeHeadlineGrad)"
                      fontSize={32}
                      fontWeight="800"
                      fontFamily={FONT_FAMILIES.bodyExtraBold}
                      letterSpacing={-0.9}
                    >
                      Happier teams.
                    </SvgText>
                  </Svg>
                </View>
              ) : (
                <Text
                  style={[
                    typography.welcomeHeadline,
                    { color: theme.welcome.headlineLine2Solid },
                  ]}
                  maxFontSizeMultiplier={2}
                  accessibilityElementsHidden={true}
                  importantForAccessibility="no"
                >
                  Happier teams.
                </Text>
              )}
            </View>

            {/* Subheadline copy */}
            <Text
              style={[
                typography.welcomeSubheadline,
                styles.subheadline,
                { color: theme.welcome.subheadline },
                isHighFontScale && styles.subheadlineExpanded,
              ]}
              maxFontSizeMultiplier={2}
            >
              {strings.welcome.tagline}
            </Text>
          </View>

          {/* Session Notice Banner (preserves warning alert & dismissal behavior) */}
          {sessionNotice ? (
            <View
              style={[
                styles.sessionNoticeContainer,
                { top: headlineTop + (isHighFontScale ? 180 : 130) },
              ]}
            >
              <Banner
                tone="warning"
                message={sessionNotice}
                onDismiss={() => setSessionNotice(null)}
              />
            </View>
          ) : null}

          {/* Bottom Action Controls Cluster (In-flow to guarantee reachability during scroll & safe navigation clearance) */}
          <View
            style={[
              styles.actionsCluster,
              {
                paddingHorizontal: Math.round(29 * factor),
                marginTop: actionsMarginTop,
                paddingBottom: bottomClearance,
              },
            ]}
          >
            {/* Primary Sign In Button (Gradient + Sheen + Arrow) */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.welcome.signIn}
              accessibilityHint={strings.welcome.signInHint}
              onPress={() => navigateTo('signin')}
              style={({ pressed }) => [
                styles.primaryButtonPressable,
                {
                  shadowColor: theme.welcome.primaryButton.shadow,
                  opacity: pressed ? 0.92 : 1.0,
                },
              ]}
            >
              <SvgGradient
                colors={theme.welcome.primaryButton.gradient}
                locations={[0, 0.5, 1.0]}
                start={{ x: 0, y: 0.5 }}
                end={{ x: 1, y: 0.5 }}
                borderRadius={24.5}
                style={styles.primaryButtonGradient}
                pointerEvents="box-none"
              >
                {/* White sheen on top half */}
                <SvgGradient
                  colors={theme.welcome.primaryButton.sheen}
                  start={{ x: 0.5, y: 0 }}
                  end={{ x: 0.5, y: 0.6 }}
                  borderRadius={24.5}
                  style={StyleSheet.absoluteFill}
                />
                <View style={styles.primaryButtonContent}>
                  <Text
                    style={[
                      typography.welcomeButton,
                      { color: theme.welcome.primaryButton.text },
                    ]}
                    maxFontSizeMultiplier={2}
                  >
                    {strings.welcome.signIn}
                  </Text>
                  <ArrowRight
                    size={20}
                    color={theme.welcome.primaryButton.text}
                    strokeWidth={2}
                  />
                </View>
              </SvgGradient>
            </Pressable>

            {/* Outline Create Account Button */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={strings.welcome.createAccount}
              accessibilityHint={strings.welcome.createAccountHint}
              onPress={() => navigateTo('register')}
              style={({ pressed }) => [
                styles.outlineButtonPressable,
                {
                  borderColor: theme.welcome.outlineButton.border,
                  backgroundColor: pressed
                    ? theme.welcome.outlineButton.hoverBg
                    : 'transparent',
                },
              ]}
            >
              <Text
                style={[
                  typography.welcomeButton,
                  { color: theme.welcome.outlineButton.text },
                ]}
                maxFontSizeMultiplier={2}
              >
                {strings.welcome.createAccount}
              </Text>
            </Pressable>

            {/* Team Invite Landing Preview Link */}
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={strings.welcome.inviteLink}
              onPress={() => navigateTo('invite_landing')}
              style={styles.inviteLinkPressable}
            >
              <Text
                style={[
                  typography.welcomeInviteLink,
                  { color: theme.welcome.inviteLink },
                ]}
                maxFontSizeMultiplier={2}
              >
                {strings.welcome.inviteLink}
              </Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  canvas: {
    flex: 1,
    overflow: 'hidden',
    alignItems: 'center',
  },
  scrollView: {
    width: '100%',
    flex: 1,
  },
  scrollContainer: {
    flexGrow: 1,
    alignItems: 'center',
  },
  heroContainer: {
    position: 'absolute',
    left: 0,
    top: 0,
    overflow: 'hidden',
  },
  heroImage: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  topVeilContainer: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  plantVeilContainer: {
    position: 'absolute',
    left: 0,
  },
  bottomGradientContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  },
  sparkleContainer: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  cardsLayer: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
  },
  glassCard: {
    position: 'absolute',
    borderWidth: 1.5,
    paddingHorizontal: 10,
    paddingVertical: 11,
    justifyContent: 'space-between',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 1,
    shadowRadius: 28,
    elevation: 6,
    overflow: 'hidden',
  },
  card1Tile: {
    width: 28,
    height: 28,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card2Tile: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card3Tile: {
    width: 28,
    height: 28,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card3Streak: {
    position: 'absolute',
    left: -10,
    right: -10,
    top: 24,
    height: 2,
    borderRadius: 2,
    transform: [{ rotate: '-3deg' }],
  },
  contentColumn: {
    flex: 1,
  },
  headerRow: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    zIndex: 10,
  },
  logoTileWrapper: {
    width: 40,
    height: 40,
    borderRadius: 11,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 10,
    elevation: 3,
  },
  logoTileGradient: {
    width: 40,
    height: 40,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headlineSection: {
    position: 'absolute',
    zIndex: 10,
  },
  svgTextWrapper: {
    marginTop: 2,
  },
  subheadline: {
    marginTop: 13,
    maxWidth: 260,
    width: '100%',
    flexShrink: 1,
  },
  subheadlineExpanded: {
    width: '100%',
    maxWidth: 320,
  },
  sessionNoticeContainer: {
    position: 'absolute',
    left: 24,
    right: 24,
    zIndex: 20,
  },
  actionsCluster: {
    width: '100%',
    zIndex: 10,
  },
  card3Text: {
    letterSpacing: -0.2,
  },
  primaryButtonPressable: {
    height: 49,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.full,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 1,
    shadowRadius: 16,
    elevation: 4,
  },
  primaryButtonGradient: {
    flex: 1,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  primaryButtonContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
  },
  outlineButtonPressable: {
    marginTop: 12,
    height: 48,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: radii.full,
    borderWidth: 1.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inviteLinkPressable: {
    marginTop: 11,
    minHeight: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
});
