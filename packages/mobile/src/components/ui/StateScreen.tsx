/**
 * Rota UI Component, StateScreen
 * Full-screen outcome layout: centred badge, optional code chip, title, body, optional hint,
 * optional detail content, then stacked actions at the bottom.
 * Badge styles from the design:
 * - 'ring': 128pt tinted ring around an 84pt solid tile (No access / not found)
 * - 'solid': 84pt solid circle (Checkout return, Invite landing, Reset password outcomes)
 * - 'spinner': 88pt mint circle with a spinner (verifying, resolving)
 * The badge pops in (0.35s, scale 0.85 to 1); with reduced motion it appears in place.
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix A; design-reference NoAccessNotFound,
 * CheckoutReturn, InviteLanding
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle, ScrollView, Animated } from 'react-native';
import { LucideIcon } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { usePopIn } from '../../hooks/usePopIn';
import { typography } from '../../theme/typography';
import { spacing, radii, layout } from '../../theme/spacing';
import { Button, ButtonVariant } from './Button';
import { Spinner } from './Spinner';

export type StateTone = 'green' | 'blue' | 'amber' | 'red';

export interface StateAction {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  isLoading?: boolean;
  isDisabled?: boolean;
  accessibilityHint?: string;
}

export interface StateScreenProps {
  tone: StateTone;
  icon?: LucideIcon;
  badge?: 'ring' | 'solid' | 'spinner';
  /** Small uppercase chip under the badge (for example "404"). */
  code?: string;
  title: string;
  body?: string;
  /** Helper note under the body. 'card' = white hairline card, 'tint' = tone-tinted card. */
  hint?: string;
  hintStyle?: 'card' | 'tint';
  /** Extra content between the copy and the actions (for example a details card). */
  children?: React.ReactNode;
  primaryAction?: StateAction;
  secondaryAction?: StateAction;
  /** Announce the screen as an alert (errors) or a status (everything else). */
  role?: 'alert' | 'status';
  style?: ViewStyle;
}

export const StateScreen: React.FC<StateScreenProps> = ({
  tone,
  icon: IconComponent,
  badge = 'solid',
  code,
  title,
  body,
  hint,
  hintStyle = 'card',
  children,
  primaryAction,
  secondaryAction,
  role = 'status',
  style,
}) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const pop = usePopIn(reducedMotion, badge);
  const family = theme.accents[tone];

  let badgeNode: React.ReactNode;
  if (badge === 'spinner') {
    badgeNode = (
      <View style={[styles.spinnerWell, { backgroundColor: theme.brand.subtleBg }]}>
        <Spinner />
      </View>
    );
  } else if (badge === 'ring') {
    badgeNode = (
      <Animated.View style={[styles.ring, { backgroundColor: family.bg }, pop]}>
        <View style={[styles.ringTile, { backgroundColor: family.icon }]}>
          {IconComponent ? <IconComponent size={40} color={theme.action.primaryText} strokeWidth={1.9} /> : null}
        </View>
      </Animated.View>
    );
  } else {
    badgeNode = (
      <Animated.View style={[styles.solid, { backgroundColor: family.icon }, pop]}>
        {IconComponent ? <IconComponent size={40} color={theme.action.primaryText} strokeWidth={2.6} /> : null}
      </Animated.View>
    );
  }

  const renderAction = (action: StateAction | undefined, fallback: ButtonVariant) =>
    action ? (
      <Button
        label={action.label}
        variant={action.variant ?? fallback}
        size="lg"
        onPress={action.onPress}
        isLoading={action.isLoading}
        isDisabled={action.isDisabled}
        accessibilityLabel={action.label}
        accessibilityHint={action.accessibilityHint}
      />
    ) : null;

  return (
    <ScrollView
      style={{ backgroundColor: theme.canvas.background }}
      contentContainerStyle={[
        styles.container,
        {
          paddingTop: insets.top + spacing[8],
          paddingBottom: insets.bottom + spacing[8],
        },
        style,
      ]}
    >
      <View
        style={styles.center}
        accessibilityRole={role === 'alert' ? 'alert' : undefined}
        accessibilityLiveRegion="polite"
      >
        {badgeNode}
        {code ? (
          <View style={[styles.code, { backgroundColor: family.border }]}>
            <Text style={[styles.codeText, { color: family.fg }]}>{code}</Text>
          </View>
        ) : null}
        <Text accessibilityRole="header" style={[badge === 'ring' ? styles.titleLg : styles.title, { color: theme.text.primary }]}>
          {title}
        </Text>
        {body ? <Text style={[styles.body, { color: theme.text.secondary }]}>{body}</Text> : null}
        {hint ? (
          <View
            style={[
              styles.hint,
              hintStyle === 'tint'
                ? { backgroundColor: family.bg }
                : { backgroundColor: theme.surface.card, borderColor: theme.border.hairline, borderWidth: 1 },
            ]}
          >
            <Text style={[styles.hintText, { color: hintStyle === 'tint' ? family.fg : theme.text.secondary }]}>
              {hint}
            </Text>
          </View>
        ) : null}
      </View>

      {children ? <View style={styles.details}>{children}</View> : null}

      {primaryAction || secondaryAction ? (
        <View style={styles.actions}>
          {renderAction(primaryAction, 'primary')}
          {renderAction(secondaryAction, 'outline')}
        </View>
      ) : null}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    paddingHorizontal: layout.authPadding,
    gap: spacing[5],
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
  },
  spinnerWell: {
    width: 88,
    height: 88,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    width: 128,
    height: 128,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringTile: {
    width: 84,
    height: 84,
    borderRadius: radii.hero,
    alignItems: 'center',
    justifyContent: 'center',
  },
  solid: {
    width: 84,
    height: 84,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  code: {
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    paddingVertical: 5,
  },
  codeText: {
    ...typography.sectionLabel,
    letterSpacing: 0.6,
  },
  titleLg: {
    ...typography.title1,
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  title: {
    ...typography.figure,
    fontSize: 24,
    lineHeight: 30,
    textAlign: 'center',
    fontVariant: undefined,
  },
  body: {
    ...typography.bodyLg,
    textAlign: 'center',
    maxWidth: 310,
  },
  hint: {
    borderRadius: radii.card,
    paddingVertical: 12,
    paddingHorizontal: 14,
    maxWidth: 320,
  },
  hintText: {
    ...typography.bodySm,
  },
  details: {
    gap: spacing[3],
  },
  actions: {
    gap: 10,
  },
});
