/**
 * Rota Mobile — Email Verification Pending Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-005a)
 * Design: docs/ROTA_DESIGN_SYSTEM.md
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
import { ChevronLeft, Mail } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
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
  } = useAuth();
  const { theme } = useTheme();

  const [token, setToken] = useState(routeTokens.verifyEmailToken || '');
  const [tokenError, setTokenError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  const [resendEmail, setResendEmail] = useState(user?.email || '');
  const [resendEmailError, setResendEmailError] = useState('');
  const [isResending, setIsResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isVerified, setIsVerified] = useState(Boolean(user?.emailVerified));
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
        setTokenError(tokenRes.error || 'Invalid verification token');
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
        setStatusNotice(
          'Your email address has been successfully verified! You can now continue setting up or accessing your workspace.'
        );
      } else {
        setServerError(
          result.error || 'Verification failed. The token may be expired or already used.'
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
      setResendEmailError(emailRes.error || 'Invalid email address');
      return;
    }
    setResendEmailError('');

    setIsResending(true);
    const result = await requestEmailVerification(resendEmail);
    setIsResending(false);

    if (result.success) {
      setResendCooldown(60);
      setStatusNotice(result.message || 'If that email is registered, verification instructions have been sent.');
    } else {
      if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
        setResendCooldown(result.retryAfterSeconds);
      }
      setServerError(result.error || 'Unable to request verification email. Please try again.');
    }
  };

  return (
    <SafeAreaView
      edges={['top', 'bottom', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerContainer}>
            {/* Navigation Back Link */}
            <Pressable
              onPress={goBack}
              accessibilityRole="button"
              accessibilityLabel="Back to previous screen"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={({ pressed }) => [
                styles.backButton,
                pressed && { opacity: 0.7 },
              ]}
            >
              <ChevronLeft size={20} color={theme.brand.accent} strokeWidth={2} />
              <Text style={[styles.backButtonText, { color: theme.brand.accent }]}>
                Back
              </Text>
            </Pressable>

            {/* Brand Icon & Header */}
            <View style={styles.header}>
              <View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: theme.brand.subtleBg,
                    borderColor: theme.brand.subtleBorder,
                  },
                ]}
              >
                <Mail size={24} color={theme.brand.accent} strokeWidth={2} />
              </View>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                Email Verification
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                We've sent a verification link to your email address. Verify your account to activate shift notifications and invitations.
              </Text>
            </View>

            {/* Error Banner */}
            {serverError && (
              <ErrorBanner
                message={serverError}
                onDismiss={() => setServerError(null)}
              />
            )}

            {/* Success Notice Banner */}
            {statusNotice && (
              <Card
                style={{
                  ...styles.successCard,
                  backgroundColor: theme.semantic.success.bg,
                  borderColor: theme.semantic.success.border,
                }}
              >
                <Text
                  style={[styles.successTitle, { color: theme.semantic.success.text }]}
                >
                  {isVerified ? 'Verification Successful' : 'Notice'}
                </Text>
                <Text style={[styles.successText, { color: theme.text.primary }]}>
                  {statusNotice}
                </Text>
                {isVerified && (
                  <Button
                    label={
                      isAuthenticated
                        ? activeTeam
                          ? 'Continue to Schedule'
                          : 'Continue Workspace Setup'
                        : 'Proceed to Sign In'
                    }
                    variant="primary"
                    size="md"
                    onPress={() => {
                      if (!isAuthenticated) {
                        navigateTo('signin');
                      } else if (activeTeam) {
                        navigateToSchedule();
                      } else {
                        navigateTo('onboarding');
                      }
                    }}
                    accessibilityLabel={
                      isAuthenticated ? 'Continue in Rota' : 'Proceed to Sign In'
                    }
                    style={styles.actionBtn}
                  />
                )}
              </Card>
            )}

            {/* Token Redemption Form */}
            {!isVerified && (
              <Card style={styles.formCard}>
                <Text style={[styles.cardHeading, { color: theme.text.primary }]}>
                  Enter Verification Token
                </Text>
                <Text style={[styles.cardSubtext, { color: theme.text.secondary }]}>
                  Paste the opaque token (prefixed with "ev_") received in your email or click the verification link in your inbox.
                </Text>

                <TextField
                  label="Verification Token"
                  value={token}
                  onChangeText={(text) => {
                    setToken(text);
                    if (tokenError) setTokenError('');
                    if (serverError) setServerError(null);
                  }}
                  placeholder="ev_xxxxxxxxxxxxxxxxxxxxxxxxxxxx"
                  autoCapitalize="none"
                  autoCorrect={false}
                  errorText={tokenError}
                  isDisabled={isVerifying}
                  accessibilityLabel="Verification Token"
                  accessibilityHint="Enter the ev_ token from your email"
                />

                <Button
                  label="Verify Token"
                  variant="primary"
                  size="md"
                  isLoading={isVerifying}
                  isDisabled={isFieldEmpty(token) || isVerifying}
                  onPress={handleVerifyToken}
                  accessibilityLabel="Verify Token"
                  style={styles.verifyBtn}
                />
              </Card>
            )}

            {/* Resend Verification Section */}
            {!isVerified && (
              <Card style={styles.resendCard}>
                <Text style={[styles.cardHeading, { color: theme.text.primary }]}>
                  Didn't receive the email?
                </Text>
                <Text style={[styles.cardSubtext, { color: theme.text.secondary }]}>
                  Check your spam folder or enter your registered email address to request a new verification link.
                </Text>

                <TextField
                  label="Email Address"
                  value={resendEmail}
                  onChangeText={(text) => {
                    setResendEmail(text);
                    if (resendEmailError) setResendEmailError('');
                  }}
                  placeholder="name@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  errorText={resendEmailError}
                  isDisabled={isResending || resendCooldown > 0}
                  accessibilityLabel="Email Address for Resend"
                />

                <View accessibilityLiveRegion="polite">
                  <Button
                    label={
                      resendCooldown > 0
                        ? `Resend in ${resendCooldown}s`
                        : 'Resend Verification Link'
                    }
                    variant="outline"
                    size="md"
                    isLoading={isResending}
                    isDisabled={
                      isFieldEmpty(resendEmail) ||
                      isResending ||
                      resendCooldown > 0
                    }
                    onPress={handleResend}
                    accessibilityLabel="Resend Verification Link"
                    style={styles.resendBtn}
                  />
                </View>
              </Card>
            )}

            {/* Return Link */}
            <View style={styles.footerRow}>
              <Pressable
                onPress={() => {
                  if (!isAuthenticated) {
                    navigateTo('signin');
                  } else if (activeTeam) {
                    navigateToSchedule();
                  } else {
                    navigateTo('onboarding');
                  }
                }}
                accessibilityRole="link"
                accessibilityLabel={
                  isAuthenticated ? 'Return to workspace' : 'Return to Sign In'
                }
                hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
                style={({ pressed }) => [
                  styles.inlineLinkHitBox,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.footerLink, { color: theme.brand.accent }]}>
                  {isAuthenticated
                    ? activeTeam
                      ? 'Return to Schedule'
                      : 'Return to Workspace Setup'
                    : 'Return to Sign In'}
                </Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[3],
    paddingBottom: spacing[6],
  },
  innerContainer: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    minHeight: spacing[12],
    minWidth: spacing[12],
    paddingRight: spacing[2],
    marginLeft: -spacing[1],
    marginBottom: spacing[2],
  },
  backButtonText: {
    ...typography.bodyMedium,
    fontWeight: '600',
    marginLeft: 2,
  },
  header: {
    alignItems: 'center',
    marginBottom: spacing[6],
  },
  iconBadge: {
    width: 56,
    height: 56,
    borderRadius: radii.xl,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing[3],
  },
  title: {
    ...typography.title1,
    marginBottom: spacing[2],
    textAlign: 'center',
  },
  subtitle: {
    ...typography.body,
    textAlign: 'center',
    maxWidth: 340,
  },
  formCard: {
    marginBottom: spacing[4],
  },
  resendCard: {
    marginBottom: spacing[4],
  },
  cardHeading: {
    ...typography.headline,
    marginBottom: spacing[1],
  },
  cardSubtext: {
    ...typography.meta,
    marginBottom: spacing[3],
  },
  verifyBtn: {
    marginTop: spacing[1],
  },
  resendBtn: {
    marginTop: spacing[1],
  },
  successCard: {
    borderWidth: 1,
    marginBottom: spacing[4],
  },
  successTitle: {
    ...typography.headline,
    fontWeight: '700',
    marginBottom: spacing[1],
  },
  successText: {
    ...typography.body,
    marginBottom: spacing[3],
  },
  actionBtn: {
    alignSelf: 'flex-start',
  },
  footerRow: {
    alignItems: 'center',
    marginTop: 'auto',
    paddingVertical: spacing[2],
  },
  inlineLinkHitBox: {
    minHeight: spacing[12],
    justifyContent: 'center',
  },
  footerLink: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
});
