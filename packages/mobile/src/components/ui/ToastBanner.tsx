/**
 * Rota UI Component — ToastBanner
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6.2, 8.2, 8.3 & PRD Section 5.9 / 12.2
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { CheckCircle2, Info, AlertTriangle, AlertCircle, X } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, elevation, zIndex } from '../../theme/spacing';
import { strings } from '../../strings/en';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastBannerProps {
  visible: boolean;
  type?: ToastType;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  style?: ViewStyle;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({
  visible,
  type = 'info',
  message,
  actionLabel,
  onAction,
  onDismiss,
  style,
}) => {
  const { theme } = useTheme();
  if (!visible || !message) return null;

  const palette = theme.semantic[type];
  const StatusIcon =
    type === 'success'
      ? CheckCircle2
      : type === 'warning'
      ? AlertTriangle
      : type === 'error'
      ? AlertCircle
      : Info;

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.container,
        elevation.level2,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          zIndex: zIndex.toast,
        },
        style,
      ]}
    >
      <StatusIcon
        size={18}
        color={palette.text}
        strokeWidth={2}
        style={styles.leadingIcon}
      />

      <Text style={[styles.message, { color: palette.text }]}>{message}</Text>

      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
          style={styles.actionButton}
        >
          <Text style={[styles.actionText, { color: palette.text }]}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}

      {onDismiss ? (
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel={strings.common.dismiss}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          style={styles.dismissButton}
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
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    minHeight: spacing[12],
    gap: spacing[2],
  },
  leadingIcon: {
    flexShrink: 0,
  },
  message: {
    flex: 1,
    ...typography.caption,
  },
  actionButton: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: spacing[2],
  },
  actionText: {
    ...typography.caption,
    fontWeight: '700',
    textDecorationLine: 'underline',
  },
  dismissButton: {
    minWidth: 32,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

