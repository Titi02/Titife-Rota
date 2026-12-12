/**
 * Rota Mobile, AuthScaffold (redesign)
 * Shared chrome for Sign in, Register, Forgot password and Reset password
 * (design-reference SignIn): flat canvas, 24pt side padding, circular back button,
 * 56pt brand tile (logo, or the screen's icon on the same tile), hero title (Jakarta 800, 30)
 * and subtitle, then the form. Footer content sits at the bottom of the screen.
 * Presentation only: screens keep all of their own logic.
 */

import React from 'react';
import { Animated, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ArrowLeft, LucideIcon } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, layout, MAX_CONTENT_WIDTH } from '../../theme/spacing';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { usePopIn } from '../../hooks/usePopIn';
import { CircleIconButton } from '../ui/ScreenHeader';
import { RotaLogoTile } from '../ui/RotaMark';
import { strings } from '../../strings/en';

export interface AuthScaffoldProps {
  /** Omit for outcome states (sent, expired, done) that draw their own centred header. */
  title?: string;
  subtitle?: string;
  onBack: () => void;
  /** Accessibility label for the back control, for example "Back to welcome". */
  backLabel: string;
  /** Optional icon on a 64pt mint tile instead of the logo (Forgot and Reset password). */
  icon?: LucideIcon;
  /** Show the 56pt logo tile when there is no icon (Sign in). Register hides it. */
  showBrandTile?: boolean;
  children: React.ReactNode;
  /** Content pinned to the bottom of the screen (for example "Need an account? Create one"). */
  footer?: React.ReactNode;
  /** Element on the right of the back button row (for example the Create team Owner chip). */
  headerAccessory?: React.ReactNode;
  /** Optional ScrollView ref allowing forms to scroll to validation or submission errors. */
  scrollViewRef?: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
}

export const AuthScaffold: React.FC<AuthScaffoldProps> = ({
  title,
  subtitle,
  onBack,
  backLabel,
  icon: IconComponent,
  showBrandTile = true,
  children,
  footer,
  headerAccessory,
  scrollViewRef,
}) => {
  const { theme } = useTheme();

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.canvas.background }]}>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.flexOne}>
        <KeyboardAvoidingView style={styles.flexOne} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.inner}>
              <View style={styles.topRow}>
                <CircleIconButton onPress={onBack} accessibilityLabel={backLabel}>
                  <ArrowLeft size={20} color={theme.text.primary} strokeWidth={2} />
                </CircleIconButton>
                {headerAccessory ?? null}
              </View>

              {title ? (
                <View style={styles.header}>
                  {IconComponent ? (
                    <View
                      style={[styles.iconTile, { backgroundColor: theme.brand.subtleBg }]}
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                    >
                      <IconComponent size={28} color={theme.action.link} strokeWidth={1.8} />
                    </View>
                  ) : showBrandTile ? (
                    <RotaLogoTile size={56} accessibilityLabel={strings.welcome.logoLabel} />
                  ) : null}
                  <View style={styles.titleBlock}>
                    <Text style={[styles.title, { color: theme.text.primary }]} accessibilityRole="header">
                      {title}
                    </Text>
                    {subtitle ? (
                      <Text style={[styles.subtitle, { color: theme.text.secondary }]}>{subtitle}</Text>
                    ) : null}
                  </View>
                </View>
              ) : null}

              {children}

              {footer ? <View style={styles.footer}>{footer}</View> : null}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

/**
 * Form column (no card). TextField already carries the 16pt gap below each field,
 * so the column adds no extra gap of its own.
 */
export const AuthFormCard: React.FC<{ children: React.ReactNode; style?: ViewStyle }> = ({ children, style }) => (
  <View style={[styles.form, style]}>{children}</View>
);

export interface AuthOutcomeProps {
  /** 'success' = mint ring around a green tile; 'error' = solid red circle. */
  tone: 'success' | 'error';
  icon: LucideIcon;
  title: string;
  body: string;
  /** Stacked actions pinned to the bottom (Buttons). */
  children?: React.ReactNode;
}

/**
 * Centred outcome inside the auth layout (design-reference ForgotPassword "sent",
 * ResetPassword "expired" and "done"). The badge pops in unless reduced motion is on.
 */
export const AuthOutcome: React.FC<AuthOutcomeProps> = ({ tone, icon: IconComponent, title, body, children }) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const pop = usePopIn(reducedMotion, tone);
  const isSuccess = tone === 'success';

  return (
    <View style={styles.outcome}>
      <View
        style={styles.outcomeCenter}
        accessibilityRole={isSuccess ? undefined : 'alert'}
        accessibilityLiveRegion="polite"
      >
        {isSuccess ? (
          <Animated.View style={[styles.outcomeRing, { backgroundColor: theme.brand.subtleBg }, pop]}>
            <View style={[styles.outcomeTile, { backgroundColor: theme.brand.bright }]}>
              <IconComponent size={34} color={theme.action.primaryText} strokeWidth={2} />
            </View>
          </Animated.View>
        ) : (
          <Animated.View style={[styles.outcomeSolid, { backgroundColor: theme.accents.red.icon }, pop]}>
            <IconComponent size={40} color={theme.action.primaryText} strokeWidth={2.6} />
          </Animated.View>
        )}
        <Text
          accessibilityRole="header"
          style={[isSuccess ? styles.outcomeTitle : styles.outcomeTitleSm, { color: theme.text.primary }]}
        >
          {title}
        </Text>
        <Text style={[isSuccess ? styles.outcomeBody : styles.outcomeBodySm, { color: theme.text.secondary }]}>
          {body}
        </Text>
      </View>
      {children ? <View style={styles.outcomeActions}>{children}</View> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  outcome: {
    flexGrow: 1,
    gap: spacing[5],
  },
  outcomeCenter: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    paddingTop: spacing[6],
  },
  outcomeRing: {
    width: 112,
    height: 112,
    borderRadius: 56,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outcomeTile: {
    width: 72,
    height: 72,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outcomeSolid: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outcomeTitle: {
    ...typography.figureLg,
    fontVariant: undefined,
    textAlign: 'center',
  },
  outcomeTitleSm: {
    ...typography.figure,
    fontSize: 24,
    lineHeight: 30,
    fontVariant: undefined,
    textAlign: 'center',
  },
  outcomeBody: {
    ...typography.bodyLg,
    textAlign: 'center',
    maxWidth: 320,
  },
  outcomeBodySm: {
    ...typography.body,
    lineHeight: 21,
    textAlign: 'center',
    maxWidth: 300,
  },
  outcomeActions: {
    gap: spacing[3],
  },
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: layout.authPadding,
    paddingTop: spacing[2],
    paddingBottom: spacing[8],
  },
  inner: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    gap: 28,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  header: {
    gap: spacing[4],
  },
  iconTile: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleBlock: {
    gap: 6,
  },
  title: {
    ...typography.display,
    lineHeight: undefined,
  },
  subtitle: {
    ...typography.bodyLg,
    maxWidth: 360,
  },
  form: {
    width: '100%',
  },
  footer: {
    marginTop: 'auto',
    alignItems: 'center',
  },
});
