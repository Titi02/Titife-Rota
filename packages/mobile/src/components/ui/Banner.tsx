/**
 * Rota UI Component, Banner (redesign)
 * Inline status banner on an accent tint: radius 16, leading 20pt icon, bold title,
 * body text, optional text action and dismiss. Shared by ErrorBanner, OfflineBanner
 * and RestrictedBanner (design-reference Billing status banners).
 * Authority: REDESIGN_HANDOFF.md section 5
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable, ViewStyle, ActivityIndicator } from 'react-native';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, LucideIcon, X } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';

export type BannerTone = 'error' | 'warning' | 'info' | 'success' | 'neutral';

export interface BannerProps {
  tone: BannerTone;
  title?: string;
  message: string;
  icon?: LucideIcon;
  actionLabel?: string;
  onAction?: () => void;
  /** Shows a spinner beside the action and ignores presses while true. */
  isActionLoading?: boolean;
  /** Dims the action and ignores presses (for example while offline). */
  isActionDisabled?: boolean;
  onDismiss?: () => void;
  dismissLabel?: string;
  /** Override the announced label (defaults to title and message). */
  accessibilityLabel?: string;
  /**
   * Announce as an alert (live region). Defaults to true for every tone except 'info', which is
   * used for static notes that should be read in place, not interrupt.
   */
  isAnnounced?: boolean;
  style?: ViewStyle;
}

const DEFAULT_ICON: Record<BannerTone, LucideIcon> = {
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
  success: CheckCircle2,
  neutral: Info,
};

export const Banner: React.FC<BannerProps> = ({
  tone,
  title,
  message,
  icon,
  actionLabel,
  onAction,
  isActionLoading = false,
  isActionDisabled = false,
  onDismiss,
  dismissLabel = strings.common.dismiss,
  accessibilityLabel,
  isAnnounced,
  style,
}) => {
  const { theme } = useTheme();
  const announce = isAnnounced ?? tone !== 'info';
  const palette = theme.semantic[tone === 'neutral' ? 'neutral' : tone];
  const IconComponent = icon ?? DEFAULT_ICON[tone];

  return (
    <View
      accessibilityRole={announce ? 'alert' : undefined}
      accessibilityLiveRegion={announce ? 'polite' : 'none'}
      style={[styles.container, { backgroundColor: palette.bg, borderColor: palette.border }, style]}
    >
      <IconComponent size={20} color={palette.text} strokeWidth={2} style={styles.icon} />
      <View
        style={styles.content}
        accessible={Boolean(accessibilityLabel)}
        accessibilityLabel={accessibilityLabel}
      >
        {title ? <Text style={[styles.title, { color: palette.text }]}>{title}</Text> : null}
        <Text style={[styles.message, { color: palette.text }]}>{message}</Text>
        {actionLabel && onAction ? (
          <Pressable
            onPress={onAction}
            disabled={isActionLoading || isActionDisabled}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            accessibilityState={{ busy: isActionLoading, disabled: isActionLoading || isActionDisabled }}
            hitSlop={{ top: 6, bottom: 6 }}
            style={({ pressed }) => [
              styles.action,
              styles.actionRow,
              pressed && { opacity: 0.7 },
              isActionDisabled && { opacity: 0.55 },
            ]}
          >
            <Text style={[styles.actionText, { color: palette.text }]}>{actionLabel}</Text>
            {isActionLoading ? <ActivityIndicator size="small" color={palette.text} /> : null}
          </Pressable>
        ) : null}
      </View>
      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel={dismissLabel}
          hitSlop={8}
          style={styles.dismiss}
        >
          <X size={18} color={palette.text} strokeWidth={2} />
        </Pressable>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderWidth: 1,
    borderRadius: radii.card,
    paddingHorizontal: 14,
    paddingVertical: spacing[3],
    gap: spacing[3],
    marginBottom: spacing[4],
  },
  icon: {
    marginTop: 1,
    flexShrink: 0,
  },
  content: {
    flex: 1,
    gap: 4,
  },
  title: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
  },
  message: {
    ...typography.bodySm,
  },
  action: {
    alignSelf: 'flex-start',
    marginTop: 4,
    minHeight: 36,
    justifyContent: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  actionText: {
    ...typography.label,
  },
  dismiss: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -6,
    marginRight: -6,
  },
});
