/**
 * Rota Mobile — BottomTabBar Component
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 6.3, 7.1, 8.3
 */

import React, { useContext } from 'react';
import { View, Text, StyleSheet, Pressable, Platform, ViewStyle } from 'react-native';
import {
  Calendar,
  Activity,
  ArrowLeftRight,
  Users,
  Settings,
  LucideIcon,
} from 'lucide-react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { slate } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { TABS, TabIdentifier, TabItem } from '../../navigation/tabs';

export { TABS };
export type { TabIdentifier, TabItem };

const TAB_ICONS: Record<TabIdentifier, LucideIcon> = {
  schedule: Calendar,
  activity: Activity,
  swaps: ArrowLeftRight,
  team: Users,
  settings: Settings,
};

export interface BottomTabBarProps {
  activeTab: TabIdentifier;
  onSelectTab: (tab: TabIdentifier) => void;
  swapsBadgeCount?: number;
  style?: ViewStyle;
}

export const BottomTabBar: React.FC<BottomTabBarProps> = ({
  activeTab,
  onSelectTab,
  swapsBadgeCount = 0,
  style,
}) => {
  const { theme } = useTheme();
  const insets = useContext(SafeAreaInsetsContext);
  const bottomInset =
    insets?.bottom && insets.bottom > 0
      ? insets.bottom
      : Platform.OS === 'ios'
      ? spacing[4]
      : spacing[2];

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.surface.card,
          borderTopColor: theme.border.subtle,
          paddingBottom: bottomInset,
        },
        style,
      ]}
      accessibilityRole="tablist"
    >
      {TABS.map((tab) => {
        const isActive = activeTab === tab.id;
        const badge = tab.id === 'swaps' ? swapsBadgeCount : tab.badgeCount;
        const TabIcon = TAB_ICONS[tab.id];
        const tintColor = isActive ? theme.brand.accent : theme.text.muted;

        return (
          <Pressable
            key={tab.id}
            onPress={() => onSelectTab(tab.id)}
            style={({ pressed }) => [
              styles.tabButton,
              pressed && styles.tabButtonPressed,
            ]}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={`${tab.label} tab${badge ? `, ${badge} pending` : ''}`}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          >
            <View
              style={[
                styles.indicatorBar,
                { backgroundColor: isActive ? theme.brand.accent : 'transparent' },
              ]}
            />

            <View style={styles.iconContainer}>
              <TabIcon size={24} color={tintColor} strokeWidth={2} />
              {badge !== undefined && badge > 0 && (
                <View
                  style={[
                    styles.badge,
                    { backgroundColor: theme.action.primaryBg },
                  ]}
                >
                  <Text
                    style={[
                      styles.badgeText,
                      { color: theme.action.primaryText },
                    ]}
                  >
                    {badge > 99 ? '99+' : badge}
                  </Text>
                </View>
              )}
            </View>

            <Text
              style={[
                styles.tabLabel,
                {
                  color: tintColor,
                  fontFamily: isActive
                    ? typography.badge.fontFamily
                    : typography.caption.fontFamily,
                },
              ]}
              numberOfLines={1}
            >
              {tab.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: spacing[1],
    elevation: 8,
    shadowColor: slate[900],
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: spacing[12], // 48pt minimum touch target
    paddingVertical: spacing[1],
  },
  tabButtonPressed: {
    opacity: 0.72,
  },
  indicatorBar: {
    width: 24,
    height: 3,
    borderRadius: radii.full,
    marginBottom: spacing[1],
  },
  iconContainer: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 24,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -14,
    borderRadius: radii.full,
    minWidth: 18,
    minHeight: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing[1],
  },
  badgeText: {
    ...typography.badge,
    fontSize: 10,
    lineHeight: 12,
    fontVariant: ['tabular-nums'],
  },
  tabLabel: {
    ...typography.caption,
    marginTop: 2,
  },
});
