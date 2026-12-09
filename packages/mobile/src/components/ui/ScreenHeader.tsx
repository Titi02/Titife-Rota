/**
 * Rota UI Component, ScreenHeader (redesign)
 * Two modes (REDESIGN_HANDOFF.md sections 3 and 5):
 * - Pushed screens (onBack set): circular 44pt back button, title (Jakarta 800, 20) and subtitle
 *   (Inter 13, text.secondary), optional right action, all on one row.
 * - Tab screens (no onBack): large title (Jakarta 800, 26) with optional subtitle, and an
 *   optional right action on the same row (Team: Invite).
 *   Tab screens that need the team switcher, bell and avatar use GreetingHeader instead.
 */

import React, { useContext } from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { ArrowLeft, Bell, ChevronDown, X } from 'lucide-react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, layout } from '../../theme/spacing';
import { strings } from '../../strings/en';
import { Avatar } from './Avatar';
import { RotaLogoTile } from './RotaMark';

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  /** 'arrow' (default) for pushed screens; 'close' for editors that discard on leave. */
  backIcon?: 'arrow' | 'close';
  /** Overrides the back button's accessibility label (for example "Close without saving"). */
  backAccessibilityLabel?: string;
  rightAction?: React.ReactNode;
  badge?: React.ReactNode;
  includeTopInset?: boolean;
  style?: ViewStyle;
}

/** Circular 44pt icon button (back, more, bell). hitSlop makes up the 48pt target. */
export const CircleIconButton: React.FC<{
  onPress: () => void;
  accessibilityLabel: string;
  children: React.ReactNode;
  /** 'outlined' = card fill with control border (back, bell); 'plain' = transparent (more). */
  appearance?: 'outlined' | 'plain';
  style?: ViewStyle;
}> = ({ onPress, accessibilityLabel, children, appearance = 'outlined', style }) => {
  const { theme } = useTheme();
  const outlined = appearance === 'outlined';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
      style={({ pressed }) => [
        styles.circleButton,
        outlined && { backgroundColor: theme.surface.card, borderColor: theme.border.control, borderWidth: 1 },
        pressed && { backgroundColor: theme.surface.hover },
        style,
      ]}
    >
      {children}
    </Pressable>
  );
};

export const ScreenHeader: React.FC<ScreenHeaderProps> = ({
  title,
  subtitle,
  onBack,
  backLabel,
  backIcon = 'arrow',
  backAccessibilityLabel,
  rightAction,
  badge,
  includeTopInset = false,
  style,
}) => {
  const { theme } = useTheme();
  const insets = useContext(SafeAreaInsetsContext);
  const topInset = includeTopInset && insets?.top ? insets.top : 0;

  if (onBack) {
    return (
      <View style={[styles.container, { paddingTop: spacing[3] + topInset }, style]}>
        <View style={styles.pushedRow}>
          <CircleIconButton
            onPress={onBack}
            accessibilityLabel={
              backAccessibilityLabel ?? (backLabel ? strings.ui.backTo(backLabel) : strings.common.back)
            }
          >
            {backIcon === 'close' ? (
              <X size={20} color={theme.text.primary} strokeWidth={2} />
            ) : (
              <ArrowLeft size={20} color={theme.text.primary} strokeWidth={2} />
            )}
          </CircleIconButton>
          <View style={styles.pushedTitleBlock}>
            <Text style={[styles.pushedTitle, { color: theme.text.primary }]} accessibilityRole="header">
              {title}
            </Text>
            {subtitle ? (
              <Text style={[styles.pushedSubtitle, { color: theme.text.secondary }]}>{subtitle}</Text>
            ) : null}
          </View>
          {badge ? <View style={styles.badgeSlot}>{badge}</View> : null}
          {rightAction ? <View style={styles.rightSlot}>{rightAction}</View> : null}
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: spacing[3] + topInset }, style]}>
      <View style={styles.tabTitleRow}>
        <View style={styles.tabTitleBlock}>
          <Text style={[styles.tabTitle, { color: theme.text.primary }]} accessibilityRole="header">
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.tabSubtitle, { color: theme.text.secondary }]}>{subtitle}</Text>
          ) : null}
        </View>
        {badge ? <View style={styles.badgeSlot}>{badge}</View> : null}
        {rightAction ? <View style={styles.rightSlot}>{rightAction}</View> : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: layout.screenPadding,
    paddingBottom: spacing[3],
  },
  circleButton: {
    width: layout.iconButtonSize,
    height: layout.iconButtonSize,
    minWidth: layout.iconButtonSize,
    minHeight: layout.iconButtonSize,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pushedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  pushedTitleBlock: {
    flex: 1,
    gap: 1,
  },
  pushedTitle: {
    ...typography.title2,
  },
  pushedSubtitle: {
    ...typography.bodySm,
  },
  rightSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  tabTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  tabTitleBlock: {
    flex: 1,
    gap: 2,
  },
  tabTitle: {
    ...typography.title1,
  },
  tabSubtitle: {
    ...typography.bodyLg,
  },
  badgeSlot: {
    flexShrink: 0,
  },
});

export interface GreetingHeaderProps {
  /** Current team name, shown beside the logo tile as the team switcher. */
  teamName: string;
  onSwitchTeam?: () => void;
  /** Already-localised greeting line, for example strings.ui.greetingMorning. */
  greeting: string;
  userName: string;
  unreadCount?: number;
  onPressNotifications?: () => void;
  onPressAvatar?: () => void;
  includeTopInset?: boolean;
  style?: ViewStyle;
}

/**
 * Tab-screen header mode: team switcher (logo tile, team name, chevron), bell with unread dot,
 * avatar, then the greeting line and the user's name (design-reference Schedule).
 */
export const GreetingHeader: React.FC<GreetingHeaderProps> = ({
  teamName,
  onSwitchTeam,
  greeting,
  userName,
  unreadCount = 0,
  onPressNotifications,
  onPressAvatar,
  includeTopInset = false,
  style,
}) => {
  const { theme } = useTheme();
  const insets = useContext(SafeAreaInsetsContext);
  const topInset = includeTopInset && insets?.top ? insets.top : 0;

  const teamSwitcherContent = (
    <>
      <RotaLogoTile size={40} />
      <Text style={[greetingStyles.teamName, { color: theme.text.primary }]} numberOfLines={1}>
        {teamName}
      </Text>
      {onSwitchTeam ? <ChevronDown size={16} color={theme.text.muted} strokeWidth={2} /> : null}
    </>
  );

  const avatar = <Avatar name={userName} size="lg" />;

  return (
    <View style={[styles.container, greetingStyles.container, { paddingTop: spacing[3] + topInset }, style]}>
      <View style={greetingStyles.topRow}>
        {onSwitchTeam ? (
          <Pressable
            onPress={onSwitchTeam}
            accessibilityRole="button"
            accessibilityLabel={strings.ui.switchTeam(teamName)}
            style={({ pressed }) => [greetingStyles.teamSwitcher, pressed && { opacity: 0.8 }]}
          >
            {teamSwitcherContent}
          </Pressable>
        ) : (
          <View style={greetingStyles.teamSwitcher}>{teamSwitcherContent}</View>
        )}
        <View style={greetingStyles.actions}>
          {onPressNotifications ? (
            <CircleIconButton
              onPress={onPressNotifications}
              accessibilityLabel={
                unreadCount > 0 ? strings.ui.notificationsUnread(unreadCount) : strings.ui.notificationsLabel
              }
            >
              <Bell size={20} color={theme.text.primary} strokeWidth={1.8} />
              {unreadCount > 0 ? (
                <View
                  style={[
                    greetingStyles.dot,
                    { backgroundColor: theme.fixed.notificationDot, borderColor: theme.surface.card },
                  ]}
                />
              ) : null}
            </CircleIconButton>
          ) : null}
          {onPressAvatar ? (
            <Pressable onPress={onPressAvatar} accessibilityRole="button" accessibilityLabel={userName} hitSlop={2}>
              {avatar}
            </Pressable>
          ) : (
            avatar
          )}
        </View>
      </View>
      <View style={greetingStyles.greetingBlock}>
        <Text style={[greetingStyles.greeting, { color: theme.text.secondary }]}>{greeting}</Text>
        <Text style={[styles.tabTitle, { color: theme.text.primary }]} accessibilityRole="header">
          {userName}
        </Text>
      </View>
    </View>
  );
};

const greetingStyles = StyleSheet.create({
  container: {
    gap: spacing[4],
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  teamSwitcher: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: layout.iconButtonSize,
    flexShrink: 1,
  },
  teamName: {
    ...typography.title3,
    flexShrink: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  dot: {
    position: 'absolute',
    top: 10,
    right: 11,
    width: 10,
    height: 10,
    borderRadius: radii.pill,
    borderWidth: 2,
  },
  greetingBlock: {
    gap: 2,
  },
  greeting: {
    ...typography.bodyLg,
  },
});
