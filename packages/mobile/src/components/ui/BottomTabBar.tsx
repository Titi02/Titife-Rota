/**
 * Rota Mobile, BottomTabBar (redesign: frosted floating bar)
 *
 * Five tabs, always labelled, in a frosted pill that floats 16pt from the sides and 24pt
 * above the bottom safe edge (68 high, 6 padding). Inactive tabs: outline icon (20pt,
 * stroke 1.8) and a text.tab label. Active tab: a 52x30 solid dark-green pill behind a
 * filled white icon, label in text.primary. Activity uses a history icon.
 *
 * The bar is absolutely positioned, so React Navigation reserves no space for it.
 * Scrollable tab screens must add `useFloatingTabBarInset()` as bottom padding.
 *
 * Authority: REDESIGN_HANDOFF.md sections 3, 4.4, 5 and Appendix A (tab bar);
 * active icon paths ported from design-reference Schedule and TeamRoster <nav>.
 */

import React, { useContext, useEffect, useRef } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { History, ArrowRightLeft, Settings, Calendar, Users, LucideIcon } from 'lucide-react-native';
import Svg, { Circle, Defs, LinearGradient as SvgLinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { typography } from '../../theme/typography';
import { radii, layout, shadows, motion, MAX_CONTENT_WIDTH } from '../../theme/spacing';
import { TABS, TabIdentifier, TabItem } from '../../navigation/tabs';

export { TABS };
export type { TabIdentifier, TabItem };

const OUTLINE_ICONS: Record<TabIdentifier, LucideIcon> = {
  schedule: Calendar,
  activity: History,
  swaps: ArrowRightLeft,
  team: Users,
  settings: Settings,
};

/** Bar geometry, shared with screens that need to clear it. */
export const FLOATING_TAB_BAR_HEIGHT = layout.tabBarHeight;
export const FLOATING_TAB_BAR_GAP = layout.tabBarBottomGap;
const BREATHING_ROOM = 16;

function useBottomEdge(): number {
  const insets = useContext(SafeAreaInsetsContext);
  return insets?.bottom && insets.bottom > 0 ? insets.bottom : 0;
}

/**
 * Bottom padding a scroll container needs so its last item clears the floating bar.
 */
export function useFloatingTabBarInset(): number {
  const bottomEdge = useBottomEdge();
  return FLOATING_TAB_BAR_HEIGHT + FLOATING_TAB_BAR_GAP + bottomEdge + BREATHING_ROOM;
}

/** Filled calendar (active Schedule tab). `cutout` paints the grid in the pill colour. */
const FilledCalendar: React.FC<{ color: string; cutout: string }> = ({ color, cutout }) => (
  <Svg width={20} height={20} viewBox="0 0 24 24">
    <Rect x="3" y="4" width="18" height="18" rx="3.5" fill={color} />
    <Path d="M8 2v4M16 2v4" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
    <Path d="M3 10h18" stroke={cutout} strokeWidth={1.8} />
    <Circle cx="8" cy="14.5" r="1.3" fill={cutout} />
    <Circle cx="12" cy="14.5" r="1.3" fill={cutout} />
    <Circle cx="16" cy="14.5" r="1.3" fill={cutout} />
    <Circle cx="8" cy="18.2" r="1.3" fill={cutout} />
    <Circle cx="12" cy="18.2" r="1.3" fill={cutout} />
  </Svg>
);

/** Filled people (active Team tab). */
const FilledUsers: React.FC<{ color: string }> = ({ color }) => (
  <Svg width={20} height={20} viewBox="0 0 24 24">
    <Circle cx="9" cy="7" r="4" fill={color} />
    <Path d="M2 21v-2a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v2z" fill={color} />
    <Path d="M16 3.13a4 4 0 0 1 0 7.75" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" />
    <Path d="M22 21v-2a4 4 0 0 0-3-3.87" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" />
  </Svg>
);

const TabGlyph: React.FC<{ tab: TabIdentifier; active: boolean; color: string; cutout: string }> = ({
  tab,
  active,
  color,
  cutout,
}) => {
  if (active && tab === 'schedule') return <FilledCalendar color={color} cutout={cutout} />;
  if (active && tab === 'team') return <FilledUsers color={color} />;
  const Outline = OUTLINE_ICONS[tab];
  return <Outline size={20} color={color} strokeWidth={active ? 2.5 : 1.8} />;
};

export interface BottomTabBarProps {
  activeTab: TabIdentifier;
  onSelectTab: (tab: TabIdentifier) => void;
  swapsBadgeCount?: number;
  style?: ViewStyle;
}

function parseGlassStop(input: string): { color: string; opacity: number } {
  const match = input.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/i);
  if (match) {
    return {
      color: `rgb(${match[1]}, ${match[2]}, ${match[3]})`,
      opacity: parseFloat(match[4]),
    };
  }
  return { color: input, opacity: 1 };
}

export const BottomTabBar: React.FC<BottomTabBarProps> = ({
  activeTab,
  onSelectTab,
  swapsBadgeCount = 0,
  style,
}) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const bottomEdge = useBottomEdge();

  // Active pill fades and settles in; with reduced motion it appears in place.
  const pill = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (reducedMotion) {
      pill.setValue(1);
      return;
    }
    pill.setValue(0);
    Animated.timing(pill, {
      toValue: 1,
      duration: motion.timing.fast,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [activeTab, reducedMotion, pill]);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.root,
        { paddingBottom: FLOATING_TAB_BAR_GAP + bottomEdge, paddingHorizontal: layout.tabBarSideMargin },
        style,
      ]}
    >
      <View
        style={[
          styles.barShadow,
          shadows.tabBar,
          { shadowColor: theme.glass.shadow, shadowOpacity: theme.glass.shadowOpacity },
        ]}
      >
        <View
          style={[
            styles.bar,
            {
              borderColor: theme.glass.border,
              backgroundColor: theme.glass.fillAndroid,
            },
          ]}
        >
          {(() => {
            const topStop = parseGlassStop(theme.glass.sheen[0]);
            const bottomStop = parseGlassStop(theme.glass.sheen[1]);
            return (
              <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none">
                <Defs>
                  <SvgLinearGradient id="tabSheenGrad" x1="50%" y1="0%" x2="50%" y2="100%">
                    <Stop offset="0%" stopColor={topStop.color} stopOpacity={topStop.opacity} />
                    <Stop offset="100%" stopColor={bottomStop.color} stopOpacity={bottomStop.opacity} />
                  </SvgLinearGradient>
                </Defs>
                {/* Parent bar clips with borderRadius: radii.pill + overflow: 'hidden'; avoid rx=999 ellipse clamping on Android SVG */}
                <Rect width="100%" height="100%" rx={0} ry={0} fill="url(#tabSheenGrad)" />
              </Svg>
            );
          })()}
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, styles.innerRing, { borderColor: theme.glass.innerRing }]}
          />

          <View style={styles.row} accessibilityRole="tablist">
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              const badge = tab.id === 'swaps' ? swapsBadgeCount : tab.badgeCount;
              const iconColor = isActive ? theme.action.primaryText : theme.text.tab;

              return (
                <Pressable
                  key={tab.id}
                  onPress={() => onSelectTab(tab.id)}
                  style={({ pressed }) => [styles.tab, pressed && !isActive && { opacity: 0.7 }]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isActive }}
                  aria-selected={isActive}
                  accessibilityLabel={badge ? `${tab.label}, ${badge}` : tab.label}
                >
                  <View style={styles.pillSlot}>
                    {isActive ? (
                      <Animated.View
                        style={[
                          styles.activePill,
                          shadows.activeTab,
                          {
                            backgroundColor: theme.action.primaryBg,
                            shadowColor: theme.shadow.activeTab,
                            opacity: pill,
                            transform: [{ scale: pill.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }) }],
                          },
                        ]}
                      />
                    ) : null}
                    <TabGlyph tab={tab.id} active={isActive} color={iconColor} cutout={theme.action.primaryBg} />
                    {badge !== undefined && badge > 0 ? (
                      <View
                        style={[
                          styles.badge,
                          { backgroundColor: theme.fixed.notificationDot, borderColor: theme.surface.card },
                        ]}
                      >
                        <Text style={[styles.badgeText, { color: theme.action.primaryText }]}>
                          {badge > 99 ? '99+' : badge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[styles.label, { color: isActive ? theme.text.primary : theme.text.tab }]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
  },
  barShadow: {
    width: '100%',
    maxWidth: Math.min(MAX_CONTENT_WIDTH, 460),
    height: FLOATING_TAB_BAR_HEIGHT,
    borderRadius: radii.pill,
  },
  bar: {
    flex: 1,
    borderRadius: radii.pill,
    borderWidth: 1,
    overflow: 'hidden',
  },
  innerRing: {
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  row: {
    flex: 1,
    flexDirection: 'row',
    padding: 5, // 6pt in the design, less the 1pt border; keeps SVG sheen full-bleed
  },
  tab: {
    flex: 1,
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  pillSlot: {
    width: layout.tabPillWidth,
    height: layout.tabPillHeight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activePill: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: radii.pill,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: 6,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    minWidth: 17,
    minHeight: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  badgeText: {
    ...typography.badge,
    fontSize: 9,
    lineHeight: 11,
    fontVariant: ['tabular-nums'],
  },
  label: {
    ...typography.tabLabel,
  },
});
