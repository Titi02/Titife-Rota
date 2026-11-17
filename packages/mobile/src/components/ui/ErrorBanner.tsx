/**
 * Rota UI Component — ErrorBanner
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 3.2, 4.2 & Section 8.3
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable, ViewStyle } from 'react-native';
import { AlertCircle, X } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';

export interface ErrorBannerProps {
  message: string;
  onDismiss?: () => void;
  style?: ViewStyle;
}

export const ErrorBanner: React.FC<ErrorBannerProps> = ({
  message,
  onDismiss,
  style,
}) => {
  const { theme } = useTheme();
  if (!message) return null;

  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[
        styles.container,
        {
          backgroundColor: theme.semantic.error.bg,
          borderColor: theme.semantic.error.border,
        },
        style,
      ]}
    >
      <AlertCircle
        size={18}
        color={theme.semantic.error.text}
        strokeWidth={2}
        style={styles.leadingIcon}
      />
      <View style={styles.content}>
        <Text style={[styles.text, { color: theme.semantic.error.text }]}>
          {message}
        </Text>
      </View>
      {onDismiss && (
        <Pressable
          onPress={onDismiss}
          accessibilityRole="button"
          accessibilityLabel="Dismiss error"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={styles.dismissButton}
        >
          <X size={18} color={theme.semantic.error.text} strokeWidth={2} />
        </Pressable>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[3],
    marginBottom: spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: spacing[12],
  },
  leadingIcon: {
    marginRight: spacing[2] + 2,
    flexShrink: 0,
  },
  content: {
    flex: 1,
    marginRight: spacing[2],
  },
  text: {
    ...typography.caption,
  },
  dismissButton: {
    padding: spacing[1],
    justifyContent: 'center',
    alignItems: 'center',
    minWidth: 32,
    minHeight: 32,
  },
});
