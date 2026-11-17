/**
 * Rota Mobile — Forgot Password Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-012, FR-013)
 * Design: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useEffect, useState } from 'react';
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
import { ChevronLeft, KeyRound, ArrowRight } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import { useAppStore } from '../state/appStore';
import {
  validateEmail,
  isFieldEmpty,
  getRequiredFieldError,
} from '../utils/validation';
import { requestPasswordReset } from '../services/authApi';

export const ForgotPasswordScreen: React.FC = () => {
  const { navigateTo, goBack } = useAuth();
  const { theme } = useTheme();
  const setLastSubmittedResetEmail = useAppStore((s) => s.setLastSubmittedResetEmail);

  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [submittedEmail, setSubmittedEmail] = useState('');

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const timer = setInterval(() => {
      setRetryCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryCountdown]);

  const handleEmailBlur = () => {
    if (isFieldEmpty(email)) {
      setEmailError(getRequiredFieldError('Email'));
    } else {
      const res = validateEmail(email);
      if (!res.valid) {
        setEmailError(res.error || '');
      }
    }
  };

  const handleEmailChange = (text: string) => {
    setEmail(text);
    if (emailError) setEmailError('');
    if (serverError) setServerError(null);
  };

  const handleSubmit = async () => {
    if (isLoading || retryCountdown > 0) return;
    setServerError(null);

    if (isFieldEmpty(email)) {
      setEmailError(getRequiredFieldError('Email'));
      return;
    }

    const res = validateEmail(email);
    if (!res.valid) {
      setEmailError(res.error || 'Enter a valid email address');
      return;
    }

    setIsLoading(true);
    const result = await requestPasswordReset(email);
    setIsLoading(false);

    if (result.success) {
      const cleanedEmail = email.trim().toLowerCase();
      setSubmittedEmail(cleanedEmail);
      setLastSubmittedResetEmail(cleanedEmail);
      setIsSubmitted(true);
    } else {
      if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
        setRetryCountdown(result.retryAfterSeconds);
      }
      setServerError(result.error || 'Unable to request password reset. Please try again.');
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
                <KeyRound size={24} color={theme.brand.accent} strokeWidth={2} />
              </View>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                Reset Password
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                Enter the email address associated with your account and we will send you password reset instructions.
              </Text>
            </View>

            {/* Server Error Banner */}
            {serverError && (
              <ErrorBanner
                message={serverError}
                onDismiss={() => setServerError(null)}
              />
            )}

            {/* Confirmation State (Anti-Enumeration Compliant) */}
            {isSubmitted ? (
              <Card style={styles.confirmationCard}>
                <View style={styles.confirmationHeader}>
                  <Text style={[styles.confirmationTitle, { color: theme.text.primary }]}>
                    Check Your Inbox
                  </Text>
                </View>
                <Text style={[styles.confirmationBody, { color: theme.text.secondary }]}>
                  If an account is registered for{' '}
                  <Text style={[styles.emailHighlight, { color: theme.text.primary }]}>
                    {submittedEmail}
                  </Text>
                  , password reset instructions and a secure token have been dispatched.
                </Text>
                <Text style={[styles.confirmationNote, { color: theme.text.muted }]}>
                  Reset tokens expire after 30 minutes. Be sure to check your spam or junk folder if the message does not appear in a few moments.
                </Text>

                <Button
                  label="Enter Reset Token"
                  variant="primary"
                  size="md"
                  onPress={() => navigateTo('reset_password')}
                  accessibilityLabel="Enter Reset Token"
                  style={styles.actionBtn}
                />

                <Button
                  label="Send Another Request"
                  variant="outline"
                  size="sm"
                  onPress={() => setIsSubmitted(false)}
                  accessibilityLabel="Send another reset request"
                  style={styles.secondaryActionBtn}
                />
              </Card>
            ) : (
              <Card style={styles.formCard}>
                <TextField
                  label="Email Address"
                  value={email}
                  onChangeText={handleEmailChange}
                  onBlur={handleEmailBlur}
                  placeholder="name@example.com"
                  keyboardType="email-address"
                  autoCapitalize="none"
                  errorText={emailError}
                  isDisabled={isLoading}
                  accessibilityLabel="Email Address"
                  accessibilityHint="Enter your registered email address"
                />

                <Button
                  label={
                    retryCountdown > 0
                      ? `Wait ${retryCountdown}s`
                      : 'Send Reset Instructions'
                  }
                  variant="primary"
                  size="lg"
                  isLoading={isLoading}
                  isDisabled={isFieldEmpty(email) || isLoading || retryCountdown > 0}
                  onPress={handleSubmit}
                  accessibilityLabel="Send Reset Instructions"
                  style={styles.submitBtn}
                />

                <View style={styles.haveTokenRow}>
                  <Text style={[styles.haveTokenPrompt, { color: theme.text.secondary }]}>
                    Already have a token?{' '}
                  </Text>
                  <Pressable
                    onPress={() => navigateTo('reset_password')}
                    accessibilityRole="link"
                    accessibilityLabel="Enter token"
                    hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                    style={({ pressed }) => [
                      styles.inlineLinkRow,
                      pressed && { opacity: 0.7 },
                    ]}
                  >
                    <Text style={[styles.haveTokenLink, { color: theme.brand.accent }]}>
                      Enter it here
                    </Text>
                    <ArrowRight
                      size={14}
                      color={theme.brand.accent}
                      strokeWidth={2}
                      style={styles.inlineArrow}
                    />
                  </Pressable>
                </View>
              </Card>
            )}

            {/* Return to Sign In */}
            <View style={styles.footerRow}>
              <Text style={[styles.footerText, { color: theme.text.secondary }]}>
                Remembered your password?{' '}
              </Text>
              <Pressable
                onPress={() => navigateTo('signin')}
                accessibilityRole="link"
                accessibilityLabel="Sign in"
                hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                style={({ pressed }) => [
                  styles.inlineLinkHitBox,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.footerLink, { color: theme.brand.accent }]}>
                  Sign in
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
  submitBtn: {
    marginTop: spacing[2],
    marginBottom: spacing[2],
  },
  haveTokenRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  haveTokenPrompt: {
    ...typography.caption,
  },
  inlineLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: spacing[12],
  },
  haveTokenLink: {
    ...typography.caption,
    fontWeight: '600',
  },
  inlineArrow: {
    marginLeft: spacing[1],
  },
  confirmationCard: {
    marginBottom: spacing[4],
  },
  confirmationHeader: {
    marginBottom: spacing[2],
  },
  confirmationTitle: {
    ...typography.title2,
  },
  confirmationBody: {
    ...typography.body,
    marginBottom: spacing[3],
  },
  emailHighlight: {
    fontWeight: '700',
  },
  confirmationNote: {
    ...typography.meta,
    marginBottom: spacing[5],
  },
  actionBtn: {
    marginBottom: spacing[3],
  },
  secondaryActionBtn: {
    alignSelf: 'flex-start',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 'auto',
    paddingVertical: spacing[2],
    flexWrap: 'wrap',
  },
  inlineLinkHitBox: {
    minHeight: spacing[12],
    justifyContent: 'center',
  },
  footerText: {
    ...typography.body,
  },
  footerLink: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
});
