/**
 * Rota UI Component, ToastBanner (redesign)
 * Dark pill toast with centred text (light theme: deep green with white text; dark theme:
 * pale mint with near-black text). The caller positions it near the bottom of the screen.
 * Optional auto-dismiss after about 2.2s (motion.toastDismiss) when onDismiss is provided.
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix A (toasts)
 */

import React, { useEffect } from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { X } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii, shadows, zIndex, motion } from '../../theme/spacing';
import { strings } from '../../strings/en';

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export interface ToastBannerProps {
  visible: boolean;
  /** Kept for API compatibility; errors are announced assertively. The pill looks the same. */
  type?: ToastType;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  /** Call onDismiss automatically after motion.toastDismiss. */
  autoDismiss?: boolean;
  style?: ViewStyle;
}

export const ToastBanner: React.FC<ToastBannerProps> = ({
  visible,
  type = 'info',
  message,
  actionLabel,
  onAction,
  onDismiss,
  autoDismiss = false,
  style,
}) => {
  const { theme } = useTheme();

  useEffect(() => {
    if (!visible || !autoDismiss || !onDismiss) return;
    const timer = setTimeout(onDismiss, motion.toastDismiss);
    return () => clearTimeout(timer);
  }, [visible, autoDismiss, onDismiss, message]);

  if (!visible || !message) return null;

  const showClose = Boolean(onDismiss) && !autoDismiss;

  return (
    <View
      accessibilityRole={type === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion={type === 'error' ? 'assertive' : 'polite'}
      style={[
        styles.container,
        shadows.toast,
        { backgroundColor: theme.toast.bg, shadowColor: theme.shadow.toast, zIndex: zIndex.toast },
        (actionLabel || showClose) && styles.withActions,
        style,
      ]}
    >
      <Text style={[styles.message, { color: theme.toast.text }]}>{message}</Text>

      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.actionButton}
        >
          <Text style={[styles.actionText, { color: theme.toast.text }]}>{actionLabel}</Text>
        </Pressable>
      ) : null}

      {showClose ? (
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel={strings.common.dismiss}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.dismissButton}
        >
          <X size={18} color={theme.toast.text} strokeWidth={2} />
        </Pressable>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.pill,
    paddingHorizontal: 20,
    paddingVertical: 12,
    minHeight: 48,
    gap: 8,
  },
  withActions: {
    paddingRight: 8,
  },
  message: {
    ...typography.button,
    fontSize: 14,
    textAlign: 'center',
    flexShrink: 1,
  },
  actionButton: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  actionText: {
    ...typography.button,
    fontSize: 14,
    textDecorationLine: 'underline',
  },
  dismissButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
