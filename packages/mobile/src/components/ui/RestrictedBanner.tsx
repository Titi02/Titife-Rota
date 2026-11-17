/**
 * Rota Mobile — RestrictedBanner Component
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.2, 12.4, FR-100, BR-01
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7.5 & Section 8.3
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable, ViewStyle } from 'react-native';
import { ShieldAlert, Clock } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';

export interface RestrictedBannerProps {
  type: 'restricted' | 'grace';
  graceDay?: number; // 1 to 3
  isOwner?: boolean;
  onPressAction?: () => void;
  style?: ViewStyle;
}

export const RestrictedBanner: React.FC<RestrictedBannerProps> = ({
  type,
  graceDay = 1,
  isOwner = false,
  onPressAction,
  style,
}) => {
  const { theme } = useTheme();
  const isRestricted = type === 'restricted';

  const palette = isRestricted ? theme.semantic.error : theme.semantic.warning;

  const title = isRestricted
    ? strings.banners.restrictedTitle
    : `${strings.banners.graceTitlePrefix} — Day ${graceDay} of 3`;

  const message = isRestricted
    ? strings.banners.restrictedMessage
    : strings.banners.graceMessage;

  const actionLabel = isRestricted
    ? strings.banners.restrictedAction
    : strings.banners.graceAction;

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: palette.bg, borderColor: palette.border },
        style,
      ]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      <View style={styles.iconSlot}>
        {isRestricted ? (
          <ShieldAlert size={20} color={palette.text} strokeWidth={2} />
        ) : (
          <Clock size={20} color={palette.text} strokeWidth={2} />
        )}
      </View>

      <View style={styles.textContainer}>
        <Text style={[styles.title, { color: palette.text }]}>{title}</Text>
        <Text style={[styles.message, { color: palette.text }]}>{message}</Text>
      </View>

      {isOwner && onPressAction && (
        <Pressable
          onPress={onPressAction}
          style={({ pressed }) => [
            styles.actionButton,
            {
              borderColor: palette.text,
              backgroundColor: theme.surface.card,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Text style={[styles.actionText, { color: palette.text }]}>
            {actionLabel}
          </Text>
        </Pressable>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    borderWidth: 1,
    borderRadius: radii.md,
    marginBottom: spacing[3],
    minHeight: spacing[12],
  },
  iconSlot: {
    marginRight: spacing[2] + 2,
    flexShrink: 0,
  },
  textContainer: {
    flex: 1,
    marginRight: spacing[2],
  },
  title: {
    ...typography.bodyMedium,
    fontWeight: '600',
    marginBottom: 2,
  },
  message: {
    ...typography.meta,
  },
  actionButton: {
    minHeight: 36,
    minWidth: spacing[12],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderWidth: 1,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
    flexShrink: 0,
  },
  actionText: {
    ...typography.caption,
    fontWeight: '600',
  },
});
