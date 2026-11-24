/**
 * Rota Mobile, Email Verification Pending Screen (redesign: design-reference VerifyEmail)
 * Mint hero with the account email, the continue action (same targets as before), resend with
 * its cooldown, and a collapsible token entry. Verification, resend and deep-link auto-verify
 * logic are unchanged.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-005a)
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Pressable,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  AtSign,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  LogOut,
  Mail,
  MailCheck,
  RotateCw,
} from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, layout, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { Banner } from '../components/ui/Banner';
import { RotaLogoTile } from '../components/ui/RotaMark';
import { strings } from '../strings/en';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import {
  validateEmail,
  validateVerificationToken,
  isFieldEmpty,
  getRequiredFieldError,
} from '../utils/validation';
import {
  confirmEmailVerification,
  requestEmailVerification,
} from '../services/authApi';

export const EmailVerificationPendingScreen: React.FC = () => {
  const {
    navigateTo,
    goBack,
    user,
    isAuthenticated,
    activeTeam,
    navigateToSchedule,
    routeTokens,
    clearRouteToken,
    markEmailVerifiedLocal,
    logout,
  } = useAuth();
  const { theme } = useTheme();

  const [token, setToken] = useState(routeTokens.verifyEmailToken || '');
  const [tokenError, setTokenError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const [resendEmail, setResendEmail] = useState(user?.email || '');
  const [resendEmailError, setResendEmailError] = useState('');
  const [isResending, setIsResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isVerified, setIsVerified] = useState(Boolean(user?.emailVerified));
  const [isTokenOpen, setIsTokenOpen] = useState(false);
  const lastAutoTokenRef = useRef<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  const submitVerificationToken = useCallback(
    async (rawToken: string) => {
      setServerError(null);
      setStatusNotice(null);

      const tokenRes = validateVerificationToken(rawToken);
      if (!tokenRes.valid) {
        setTokenError(tokenRes.error || strings.verifyEmail.tokenInvalid);
        return;
      }
      setTokenError('');

      setIsVerifying(true);
      const result = await confirmEmailVerification(rawToken);
      setIsVerifying(false);

      if (result.success) {
        setIsVerified(true);
        clearRouteToken('verifyEmailToken');
        await markEmailVerifiedLocal();
        setStatusNotice(strings.verifyEmail.verifiedBody);
      } else {
        setServerError(
          result.error || strings.verifyEmail.verifyFailed
        );
      }
    },
    [clearRouteToken, markEmailVerifiedLocal]
  );

  useEffect(() => {
    const incoming = routeTokens.verifyEmailToken;
    if (incoming && incoming !== lastAutoTokenRef.current) {
      lastAutoTokenRef.current = incoming;
      setToken(incoming);
      if (validateVerificationToken(incoming).valid) {
        void submitVerificationToken(incoming);
      }
    }
  }, [routeTokens.verifyEmailToken, submitVerificationToken]);

  const handleVerifyToken = async () => {
    await submitVerificationToken(token);
  };

  const handleResend = async () => {
    setServerError(null);
    setStatusNotice(null);

    if (isFieldEmpty(resendEmail)) {
      setResendEmailError(getRequiredFieldError('Email'));
      return;
    }

    const emailRes = validateEmail(resendEmail);
    if (!emailRes.valid) {
      setResendEmailError(emailRes.error || strings.verifyEmail.resendInvalid);
      return;
    }
    setResendEmailError('');

    setIsResending(true);
    const result = await requestEmailVerification(resendEmail);
    setIsResending(false);

    if (result.success) {
      setResendCooldown(60);
      setStatusNotice(result.message || strings.verifyEmail.resendSent);
    } else {
      if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
        setResendCooldown(result.retryAfterSeconds);
      }
      setServerError(result.error || strings.verifyEmail.resendFailed);
    }
  };

  const continueAction = () => {
    if (!isAuthenticated) {
      navigateTo('signin');
    } else if (activeTeam) {
      navigateToSchedule();
    } else {
      navigateTo('onboarding');
    }
  };
  const continueLabel = isVerified
    ? isAuthenticated
      ? activeTeam
        ? strings.verifyEmail.continueToSchedule
        : strings.verifyEmail.continueSetup
      : strings.verifyEmail.proceedToSignIn
    : isAuthenticated
    ? strings.verifyEmail.verifiedContinue
    : strings.verifyEmail.returnToSignIn;

  const tokenSectionOpen = isTokenOpen || Boolean(tokenError) || Boolean(routeTokens.verifyEmailToken);
  const knownEmail = user?.email;

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.canvas.background }]}>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.flexOne}>
        <KeyboardAvoidingView style={styles.flexOne} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.inner}>
              {/* Brand and back */}
              <View style={styles.header}>
                <View style={styles.brand}>
                  <RotaLogoTile size={40} accessibilityLabel={strings.welcome.logoLabel} />
                  <Text style={[styles.wordmark, { color: theme.text.primary }]}>{strings.verifyEmail.wordmark}</Text>
                </View>
                <Pressable
                  onPress={goBack}
                  accessibilityRole="button"
                  accessibilityLabel={strings.verifyEmail.backA11y}
                  hitSlop={4}
                  style={({ pressed }) => [
                    styles.headerPill,
                    { backgroundColor: theme.surface.card, borderColor: theme.border.control },
                    pressed && { backgroundColor: theme.surface.hover },
                  ]}
                >
                  <ArrowLeft size={16} color={theme.text.strong} strokeWidth={2} />
                  <Text style={[styles.headerPillText, { color: theme.text.strong }]}>{strings.verifyEmail.back}</Text>
                </Pressable>
              </View>

              {/* Hero */}
              <View style={[styles.hero, { backgroundColor: theme.brand.subtleBg }]}>
                <View style={[styles.envelope, { backgroundColor: theme.surface.card, shadowColor: theme.shadow.card }]}>
                  {isVerified ? (
                    <MailCheck size={40} color={theme.brand.bright} strokeWidth={1.8} />
                  ) : (
                    <Mail size={40} color={theme.brand.bright} strokeWidth={1.8} />
                  )}
                </View>
                <View style={styles.heroCopy}>
                  <Text accessibilityRole="header" style={[styles.heroTitle, { color: theme.text.primary }]}>
                    {isVerified ? strings.verifyEmail.verifiedTitle : strings.verifyEmail.title}
                  </Text>
                  <Text style={[styles.heroBody, { color: theme.text.tab }]}>
                    {isVerified ? strings.verifyEmail.verifiedBody : strings.verifyEmail.body}
                  </Text>
                </View>
                {knownEmail ? (
                  <View style={[styles.emailPill, { backgroundColor: theme.surface.card }]}>
                    <AtSign size={16} color={theme.text.muted} strokeWidth={1.8} />
                    <Text style={[styles.emailText, { color: theme.text.primary }]} numberOfLines={1}>
                      {knownEmail}
                    </Text>
                  </View>
                ) : null}
              </View>

              {serverError ? (
                <ErrorBanner message={serverError} onDismiss={() => setServerError(null)} style={styles.flush} />
              ) : null}
              {statusNotice && !isVerified ? (
                <Banner tone="success" message={statusNotice} style={styles.flush} />
              ) : null}

              {/* Actions */}
              <View style={styles.actions}>
                <Button
                  label={continueLabel}
                  variant="primary"
                  size="lg"
                  leftIcon={<CheckCircle2 size={18} color={theme.action.primaryText} strokeWidth={2} />}
                  onPress={continueAction}
                  accessibilityLabel={continueLabel}
                />
                {!isVerified ? (
                  <>
                    {!knownEmail ? (
                      <TextField
                        label={strings.verifyEmail.resendEmailLabel}
                        value={resendEmail}
                        onChangeText={(text) => {
                          setResendEmail(text);
                          if (resendEmailError) setResendEmailError('');
                        }}
                        placeholder={strings.verifyEmail.resendEmailPlaceholder}
                        keyboardType="email-address"
                        autoCapitalize="none"
                        autoComplete="email"
                        errorText={resendEmailError}
                        isDisabled={isResending || resendCooldown > 0}
                        accessibilityLabel={strings.verifyEmail.resendEmailA11y}
                        style={styles.flush}
                      />
                    ) : resendEmailError ? (
                      <ErrorBanner message={resendEmailError} style={styles.flush} />
                    ) : null}
                    <View accessibilityLiveRegion="polite">
                      <Button
                        label={resendCooldown > 0 ? strings.verifyEmail.resendIn(resendCooldown) : strings.verifyEmail.resend}
                        variant="outline"
                        size="lg"
                        leftIcon={<RotateCw size={18} color={theme.action.outlineText} strokeWidth={2} />}
                        isLoading={isResending}
                        isDisabled={isFieldEmpty(resendEmail) || isResending || resendCooldown > 0}
                        onPress={handleResend}
                        accessibilityLabel={strings.verifyEmail.resend}
                      />
                    </View>
                  </>
                ) : null}
              </View>

              {/* Token entry */}
              {!isVerified ? (
                <View style={[styles.tokenCard, { backgroundColor: theme.surface.card, borderColor: theme.border.control }]}>
                  <Pressable
                    onPress={() => setIsTokenOpen((open) => !open)}
                    accessibilityRole="button"
                    accessibilityLabel={strings.verifyEmail.tokenToggle}
                    accessibilityState={{ expanded: tokenSectionOpen }}
                    style={({ pressed }) => [styles.tokenToggle, pressed && { backgroundColor: theme.surface.hover }]}
                  >
                    <View style={styles.tokenToggleLabel}>
                      <KeyRound size={18} color={theme.text.muted} strokeWidth={1.8} />
                      <Text style={[styles.tokenToggleText, { color: theme.text.primary }]}>
                        {strings.verifyEmail.tokenToggle}
                      </Text>
                    </View>
                    {tokenSectionOpen ? (
                      <ChevronUp size={18} color={theme.text.muted} strokeWidth={2} />
                    ) : (
                      <ChevronDown size={18} color={theme.text.muted} strokeWidth={2} />
                    )}
                  </Pressable>
                  {tokenSectionOpen ? (
                    <View style={styles.tokenBody}>
                      <View style={styles.tokenRow}>
                        <TextField
                          label={strings.verifyEmail.tokenLabel}
                          value={token}
                          onChangeText={(text) => {
                            setToken(text);
                            if (tokenError) setTokenError('');
                            if (serverError) setServerError(null);
                          }}
                          placeholder={strings.verifyEmail.tokenPlaceholder}
                          autoCapitalize="none"
                          autoCorrect={false}
                          autoComplete="one-time-code"
                          errorText={tokenError}
                          isDisabled={isVerifying}
                          accessibilityLabel={strings.verifyEmail.tokenLabel}
                          accessibilityHint={strings.verifyEmail.tokenHint}
                          style={styles.tokenField}
                        />
                        <Button
                          label={strings.verifyEmail.verify}
                          variant="primary"
                          size="md"
                          isLoading={isVerifying}
                          isDisabled={isFieldEmpty(token) || isVerifying}
                          onPress={handleVerifyToken}
                          accessibilityLabel={strings.verifyEmail.verify}
                          style={styles.tokenButton}
                        />
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}

              <Text style={[styles.footer, { color: theme.text.muted }]}>{strings.verifyEmail.footer}</Text>

              {/* Signed-in but unverified: let the person leave this account to use a different email. */}
              {isAuthenticated && !isVerified ? (
                <Button
                  label={strings.verifyEmail.signOut}
                  variant="ghost"
                  size="md"
                  leftIcon={<LogOut size={18} color={theme.action.link} strokeWidth={2} />}
                  isLoading={isSigningOut}
                  onPress={() => {
                    setIsSigningOut(true);
                    void logout().finally(() => setIsSigningOut(false));
                  }}
                  accessibilityLabel={strings.verifyEmail.signOut}
                  accessibilityHint={strings.verifyEmail.signOutHint}
                />
              ) : null}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: layout.authPadding,
    paddingTop: spacing[2],
    paddingBottom: spacing[6],
  },
  inner: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    gap: spacing[5],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  wordmark: {
    ...typography.title2,
    letterSpacing: -0.4,
  },
  headerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: 1,
  },
  headerPillText: {
    ...typography.label,
  },
  hero: {
    borderRadius: 24,
    paddingTop: 28,
    paddingHorizontal: spacing[5],
    paddingBottom: spacing[6],
    alignItems: 'center',
    gap: spacing[4],
  },
  envelope: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.1,
    shadowRadius: 24,
    elevation: 3,
  },
  heroCopy: {
    gap: 6,
    alignItems: 'center',
  },
  heroTitle: {
    ...typography.title1,
    textAlign: 'center',
  },
  heroBody: {
    ...typography.body,
    lineHeight: 21,
    textAlign: 'center',
  },
  emailPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    maxWidth: '100%',
  },
  emailText: {
    ...typography.label,
    fontSize: 14,
    flexShrink: 1,
  },
  flush: {
    marginBottom: 0,
  },
  actions: {
    gap: spacing[3],
  },
  tokenCard: {
    borderWidth: 1,
    borderRadius: radii.card,
    overflow: 'hidden',
  },
  tokenToggle: {
    minHeight: 52,
    paddingHorizontal: spacing[4],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tokenToggleLabel: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  tokenToggleText: {
    ...typography.label,
    fontSize: 14,
  },
  tokenBody: {
    paddingHorizontal: spacing[4],
    paddingBottom: spacing[4],
  },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[2],
  },
  tokenField: {
    flex: 1,
    width: undefined,
    marginBottom: 0,
  },
  tokenButton: {
    marginTop: 26,
  },
  footer: {
    ...typography.bodySm,
    textAlign: 'center',
    marginTop: 'auto',
  },
});
