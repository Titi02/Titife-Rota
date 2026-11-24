/**
 * Rota UI Component, EmptyState (redesign)
 * Dashed card (or plain, for full-screen use): centred accent badge that pops in,
 * title (15/600), one sentence of help (13, muted), and one optional primary action.
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix A (empty and error states)
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle, Animated } from 'react-native';
import { Inbox, LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { usePopIn } from '../../hooks/usePopIn';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { Button, ButtonVariant } from './Button';

export type EmptyStateTone = 'green' | 'blue' | 'amber' | 'red';

export interface EmptyStateProps {
  /** Legacy node icon; prefer `iconComponent` so the icon picks up the tone colour. */
  icon?: React.ReactNode;
  iconComponent?: LucideIcon;
  /** Accent badge colour. Pass 'none' to omit the badge (the compact inline empty line). */
  tone?: EmptyStateTone | 'none';
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  actionVariant?: ButtonVariant;
  /** 'card' = dashed card (inline lists); 'plain' = no container (full-screen). */
  variant?: 'card' | 'plain';
  style?: ViewStyle;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  iconComponent,
  tone = 'green',
  title,
  message,
  actionLabel,
  onAction,
  actionVariant = 'primary',
  variant = 'card',
  style,
}) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const pop = usePopIn(reducedMotion);
  const family = tone === 'none' ? null : theme.accents[tone];
  const IconComponent = iconComponent ?? Inbox;

  return (
    <View
      style={[
        styles.container,
        variant === 'card' && [
          styles.card,
          { backgroundColor: theme.surface.card, borderColor: theme.border.dashed },
        ],
        style,
      ]}
    >
      {family ? (
        <Animated.View style={[styles.badge, { backgroundColor: family.bg }, pop]}>
          {icon ?? <IconComponent size={26} color={family.icon} strokeWidth={1.9} />}
        </Animated.View>
      ) : null}

      <Text style={[styles.title, { color: theme.text.primary }]} accessibilityRole="header">
        {title}
      </Text>
      <Text style={[styles.message, { color: theme.text.muted }]}>{message}</Text>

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
    gap: 6,
  },
  card: {
    borderRadius: radii.card,
    borderWidth: 1,
    borderStyle: 'dashed',
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[6],
  },
  badge: {
    width: 56,
    height: 56,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  title: {
    ...typography.cardTitle,
    textAlign: 'center',
  },
  message: {
    ...typography.bodySm,
    textAlign: 'center',
    maxWidth: 300,
  },
  actionButton: {
    marginTop: spacing[3],
  },
});
