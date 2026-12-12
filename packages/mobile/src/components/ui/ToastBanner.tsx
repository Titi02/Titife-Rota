/**
 * Rota UI Component, ToastBanner (standardized semantic transient notification)
 *
 * Semantic feedback tiers & default auto-dismiss durations:
 * - success: green, 3,000 ms
 * - info: blue, 4,000 ms
 * - warning: amber, 5,000 ms
 * - error: red, 6,000 ms (recoverable)
 * - persistent: never auto-dismisses (critical or actionable)
 *
 * Compact container, accessible contrast, status icon, close control, subtle
 * reduced-motion-aware entrance, positioned clear of bottom navigation, FABs,
 * keyboard, and system safe areas.
 */

import React, { useEffect, useRef } from 'react';
import { Animated, Easing, View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, LucideIcon, X } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { typography } from '../../theme/typography';
import { radii, shadows, zIndex } from '../../theme/spacing';
import { strings } from '../../strings/en';
import {
  ToastType,
  TOAST_DEFAULT_DURATIONS_MS,
  resolveToastDurationMs,
} from '../../utils/toastConfig';

export type { ToastType };
export { TOAST_DEFAULT_DURATIONS_MS };

const TOAST_ICONS: Record<ToastType, LucideIcon> = {
  success: CheckCircle2,
  info: Info,
  warning: AlertTriangle,
  error: AlertCircle,
};

export interface ToastBannerProps {
  visible: boolean;
  type?: ToastType;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  onDismiss?: () => void;
  /** Auto-dismiss after the semantic duration unless persistent is true. */
  autoDismiss?: boolean;
  /** Critical/actionable notifications remain visible until dismissed or resolved. */
  persistent?: boolean;
  /** Optional explicit duration override in milliseconds. */
  durationMs?: number;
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
  persistent = false,
  durationMs,
  style,
}) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const entrance = useRef(new Animated.Value(reducedMotion ? 1 : 0)).current;

  const shouldAutoDismiss = Boolean(visible && autoDismiss && !persistent && onDismiss);
  const resolvedDurationMs = resolveToastDurationMs(type, durationMs);

  useEffect(() => {
    if (!visible) return;
    if (reducedMotion) {
      entrance.setValue(1);
      return;
    }
    entrance.setValue(0);
    Animated.timing(entrance, {
      toValue: 1,
      duration: 180,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, [visible, message, type, reducedMotion, entrance]);

  useEffect(() => {
    if (!shouldAutoDismiss || !onDismiss) return;
    const timer = setTimeout(onDismiss, resolvedDurationMs);
    return () => clearTimeout(timer);
  }, [shouldAutoDismiss, resolvedDurationMs, onDismiss, message, type]);

  if (!visible || !message) return null;

  const palette = theme.semantic[type];
  const IconComponent = TOAST_ICONS[type];
  const showClose = Boolean(onDismiss);
  const translateY = entrance.interpolate({
    inputRange: [0, 1],
    outputRange: [-8, 0],
  });

  return (
    <Animated.View
      accessibilityRole={type === 'error' ? 'alert' : 'text'}
      accessibilityLiveRegion={type === 'error' ? 'assertive' : 'polite'}
      style={[
        styles.container,
        shadows.toast,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          shadowColor: theme.shadow.toast,
          zIndex: zIndex.toast,
          opacity: entrance,
          transform: reducedMotion ? undefined : [{ translateY }],
        },
        (actionLabel || showClose) && styles.withActions,
        style,
      ]}
    >
      <IconComponent size={18} color={palette.text} strokeWidth={2.1} style={styles.icon} />
      <Text style={[styles.message, { color: palette.text }]} numberOfLines={3}>
        {message}
      </Text>

      {actionLabel && onAction ? (
        <Pressable
          onPress={onAction}
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.actionButton}
        >
          <Text style={[styles.actionText, { color: palette.text }]}>{actionLabel}</Text>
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
          <X size={16} color={palette.text} strokeWidth={2.2} />
        </Pressable>
      ) : null}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    maxWidth: 420,
    borderWidth: 1,
    borderRadius: radii.card,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    gap: 10,
  },
  withActions: {
    paddingRight: 8,
  },
  icon: {
    flexShrink: 0,
  },
  message: {
    ...typography.label,
    fontSize: 13.5,
    lineHeight: 19,
    flexShrink: 1,
  },
  actionButton: {
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  actionText: {
    ...typography.label,
    fontSize: 13.5,
    textDecorationLine: 'underline',
  },
  dismissButton: {
    width: 28,
    height: 28,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
