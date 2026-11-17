/**
 * Rota UI Component — EmptyState
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.2, 12.4
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 6.1 & Section 8.3
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { Inbox } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { Button, ButtonVariant } from './Button';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  actionVariant?: ButtonVariant;
  style?: ViewStyle;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  message,
  actionLabel,
  onAction,
  actionVariant = 'outline',
  style,
}) => {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: theme.surface.card,
          borderColor: theme.border.subtle,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.iconCircle,
          {
            backgroundColor: theme.brand.subtleBg,
            borderColor: theme.brand.subtleBorder,
          },
        ]}
      >
        {icon ?? <Inbox size={24} color={theme.brand.accent} strokeWidth={2} />}
      </View>

      <Text style={[styles.title, { color: theme.text.primary }]}>{title}</Text>
      <Text style={[styles.message, { color: theme.text.secondary }]}>{message}</Text>

      {actionLabel && onAction ? (
        <Button
          label={actionLabel}
          variant={actionVariant}
          size="md"
          onPress={onAction}
          accessibilityLabel={actionLabel}
          style={styles.actionButton}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.lg,
    borderWidth: 1,
    paddingHorizontal: spacing[6],
    paddingVertical: spacing[8],
    marginBottom: spacing[4],
  },
  iconCircle: {
    width: spacing[12],
    height: spacing[12],
    borderRadius: radii.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[3],
  },
  title: {
    ...typography.title2,
    textAlign: 'center',
    marginBottom: spacing[1],
  },
  message: {
    ...typography.body,
    textAlign: 'center',
    maxWidth: 300,
  },
  actionButton: {
    marginTop: spacing[4],
  },
});

