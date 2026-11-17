/**
 * Rota UI Component — ScreenHeader
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 5, 6.3, 8.3
 */

import React, { useContext } from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { ChevronLeft } from 'lucide-react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';

export interface ScreenHeaderProps {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  rightAction?: React.ReactNode;
  badge?: React.ReactNode;
  includeTopInset?: boolean;
  style?: ViewStyle;
}

export const ScreenHeader: React.FC<ScreenHeaderProps> = ({
  title,
  subtitle,
  onBack,
  backLabel,
  rightAction,
  badge,
  includeTopInset = false,
  style,
}) => {
  const { theme } = useTheme();
  const insets = useContext(SafeAreaInsetsContext);
  const topInset = includeTopInset && insets?.top ? insets.top : 0;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.surface.card,
          borderBottomColor: theme.border.subtle,
          paddingTop: spacing[3] + topInset,
        },
        style,
      ]}
    >
      {(onBack || rightAction) && (
        <View style={styles.topActionRow}>
          {onBack ? (
            <Pressable
              onPress={onBack}
              accessibilityRole="button"
              accessibilityLabel={backLabel ? `Back to ${backLabel}` : strings.common.back}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={({ pressed }) => [
                styles.backButton,
                pressed && { opacity: 0.7 },
              ]}
            >
              <ChevronLeft size={20} color={theme.brand.accent} strokeWidth={2} />
              <Text style={[styles.backText, { color: theme.brand.accent }]}>
                {backLabel || strings.common.back}
              </Text>
            </Pressable>
          ) : (
            <View />
          )}

          {rightAction ? <View style={styles.rightSlot}>{rightAction}</View> : null}
        </View>
      )}

      <View style={styles.titleRow}>
        <View style={styles.titleTextBlock}>
          <Text
            style={[styles.title, { color: theme.text.primary }]}
            accessibilityRole="header"
          >
            {title}
          </Text>
          {subtitle ? (
            <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
              {subtitle}
            </Text>
          ) : null}
        </View>
        {badge ? <View style={styles.badgeSlot}>{badge}</View> : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[3],
    borderBottomWidth: 1,
  },
  topActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing[1],
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: spacing[12], // 48pt minimum touch target height
    minWidth: spacing[12],
    paddingRight: spacing[2],
    marginLeft: -spacing[1],
  },
  backText: {
    ...typography.bodyMedium,
    fontWeight: '600',
    marginLeft: 2,
  },
  rightSlot: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  titleTextBlock: {
    flex: 1,
  },
  title: {
    ...typography.title1,
  },
  subtitle: {
    ...typography.caption,
    marginTop: spacing[1] - 2,
  },
  badgeSlot: {
    flexShrink: 0,
    borderRadius: radii.sm,
  },
});

