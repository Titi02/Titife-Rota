/**
 * Rota Mobile — Email Verification OTP Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-005a)
 *
 * Implements 6-digit numeric OTP entry, authenticated verification endpoint,
 * 60-second resend cooldown timer, and top-left back navigation (BUG-023, BUG-024).
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
} from 'react-native';
import { MailCheck, CheckCircle2, RotateCw, LogOut } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { FONT_FAMILIES } from '../theme/typography';
import { spacing, radii } from '../theme/spacing';
import { AuthScaffold } from '../components/auth/AuthScaffold';
import { OtpCodeInput } from '../components/auth/OtpCodeInput';
import { Button } from '../components/ui/Button';
import { Banner } from '../components/ui/Banner';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';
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
    markEmailVerifiedLocal,
    logout,
  } = useAuth();
  const { theme } = useTheme();
  const pendingInviteToken = useAppStore((s) => s.pendingInviteToken);

  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const { scrollViewRef, scrollToError } = useFormScrollToError();
  const [serverError, setServerError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isVerified, setIsVerified] = useState(Boolean(user?.emailVerified));

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const interval = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(interval);
  }, [resendCooldown]);

  const handleVerifyOtp = useCallback(
    async (codeToVerify?: string) => {
      const code = (codeToVerify || otp).trim();
      setServerError(null);
      setOtpError(null);
      setStatusNotice(null);

      if (code.length !== 6 || !/^\d{6}$/.test(code)) {
        const msg = 'Please enter a 6-digit numeric verification code';
        setOtpError(msg);
        scrollToError({ message: msg });
        return;
      }

      setIsVerifying(true);
      try {
        const result = await confirmEmailVerification(code);

        if (result.success) {
          setIsVerified(true);
          await markEmailVerifiedLocal();
          setStatusNotice('Your email has been successfully verified.');

          // Transition after a brief visual confirmation
          setTimeout(() => {
            if (pendingInviteToken) {
              navigateTo('invite_landing', { token: pendingInviteToken });
            } else if (activeTeam) {
              navigateToSchedule();
            } else {
              navigateTo('onboarding');
            }
          }, 800);
        } else {
          if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
            setResendCooldown(result.retryAfterSeconds);
          }
          const msg = result.error || 'Verification failed. Please check your code and try again.';
          setServerError(msg);
          scrollToError({ message: msg });
        }
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Verification failed. Please check your code and try again.';
        setServerError(msg);
        scrollToError({ message: msg });
      } finally {
        setIsVerifying(false);
      }
    },
    [otp, markEmailVerifiedLocal, pendingInviteToken, activeTeam, navigateTo, navigateToSchedule, scrollToError]
  );

  const handleResend = async () => {
    if (isResending || resendCooldown > 0) return;
    setServerError(null);
    setOtpError(null);
    setStatusNotice(null);

    setIsResending(true);
    try {
      const result = await requestEmailVerification();

      if (result.success) {
        setResendCooldown(60);
        setStatusNotice(result.message || 'A new verification code has been sent.');
      } else {
        if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
          setResendCooldown(result.retryAfterSeconds);
        }
        setServerError(result.error || 'Unable to send verification code. Please wait and try again.');
      }
    } catch (err) {
      setServerError(
        err instanceof Error && err.message
          ? err.message
          : 'Unable to send verification code. Please wait and try again.'
      );
    } finally {
      setIsResending(false);
    }
  };

  const handleBack = () => {
    if (goBack) {
      goBack();
    } else {
      navigateTo('signin');
    }
  };

  const userEmail = user?.email || 'your email';

  return (
    <AuthScaffold
      title="Verify your email"
      subtitle={`We sent a 6-digit verification code to ${userEmail}`}
      onBack={handleBack}
      backLabel="Back"
      icon={MailCheck}
      scrollViewRef={scrollViewRef}
      footer={
        isAuthenticated ? (
          <View style={styles.footerContainer}>
            <Text style={[styles.footerText, { color: theme.text.secondary }]}>
              Wrong email address?{' '}
            </Text>
            <Pressable
              onPress={() => logout()}
              accessibilityRole="button"
              accessibilityLabel="Sign out"
              style={styles.signOutButton}
            >
              <LogOut size={14} color={theme.action.link} strokeWidth={2} />
              <Text style={[styles.signOutText, { color: theme.action.link }]}>
                Sign out
              </Text>
            </Pressable>
          </View>
        ) : null
      }
    >
      <View style={[styles.card, { backgroundColor: theme.surface.card, borderColor: theme.border.default }]}>
        {statusNotice ? (
          <Banner
            tone="success"
            title="Success"
            message={statusNotice}
            style={styles.banner}
          />
        ) : null}

        {serverError ? (
          <ErrorBanner
            message={serverError}
            onDismiss={() => setServerError(null)}
            style={styles.banner}
          />
        ) : null}

        {!isVerified ? (
          <>
            <Text
              style={[styles.instruction, { color: theme.text.secondary }]}
              maxFontSizeMultiplier={2.0}
            >
              Enter the 6-digit code from your email to activate all workspace features.
            </Text>

            <OtpCodeInput
              value={otp}
              onChange={(val) => {
                setOtp(val);
                if (otpError) setOtpError(null);
                if (serverError) setServerError(null);
              }}
              onComplete={handleVerifyOtp}
              disabled={isVerifying}
              error={otpError}
              autoFocus
            />

            <Button
              label={isVerifying ? 'Verifying...' : 'Verify Email'}
              onPress={() => handleVerifyOtp()}
              variant="primary"
              size="lg"
              isDisabled={otp.length !== 6 || isVerifying}
              isLoading={isVerifying}
              accessibilityLabel="Verify email address"
              style={styles.actionButton}
            />

            <View style={styles.resendRow}>
              <Pressable
                onPress={handleResend}
                disabled={resendCooldown > 0 || isResending}
                accessibilityRole="button"
                accessibilityLabel={
                  resendCooldown > 0
                    ? `Resend code available in ${resendCooldown} seconds`
                    : 'Resend verification code'
                }
                style={[styles.resendButton, resendCooldown > 0 && styles.resendDisabled]}
              >
                <RotateCw
                  size={14}
                  color={resendCooldown > 0 ? theme.text.muted : theme.action.link}
                  strokeWidth={2}
                />
                <Text
                  style={[
                    styles.resendText,
                    {
                      color: resendCooldown > 0 ? theme.text.muted : theme.action.link,
                    },
                  ]}
                  maxFontSizeMultiplier={2.0}
                >
                  {resendCooldown > 0
                    ? `Resend code in ${resendCooldown}s`
                    : isResending
                      ? 'Sending...'
                      : 'Resend code'}
                </Text>
              </Pressable>
            </View>
          </>
        ) : (
          <View style={styles.verifiedContainer}>
            <CheckCircle2 size={48} color={theme.semantic.success.text} strokeWidth={2} />
            <Text style={[styles.verifiedTitle, { color: theme.text.primary }]}>
              Email Verified!
            </Text>
            <Text style={[styles.verifiedSubtitle, { color: theme.text.secondary }]}>
              Your account is ready. Continuing to your workspace...
            </Text>
          </View>
        )}
      </View>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.card,
    borderWidth: 1,
    padding: spacing[6],
    marginVertical: spacing[4],
  },
  banner: {
    marginBottom: spacing[4],
  },
  instruction: {
    fontSize: 14,
    fontFamily: FONT_FAMILIES.bodyMedium,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: spacing[1],
  },
  actionButton: {
    width: '100%',
    marginTop: spacing[4],
  },
  resendRow: {
    alignItems: 'center',
    marginTop: spacing[4],
  },
  resendButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[4],
    gap: spacing[1],
    minHeight: 48,
  },
  resendDisabled: {
    opacity: 0.6,
  },
  resendText: {
    fontSize: 14,
    fontFamily: FONT_FAMILIES.bodySemiBold,
  },
  verifiedContainer: {
    alignItems: 'center',
    paddingVertical: spacing[8],
    gap: spacing[2],
  },
  verifiedTitle: {
    fontSize: 20,
    fontFamily: FONT_FAMILIES.headingBold,
    marginTop: spacing[2],
  },
  verifiedSubtitle: {
    fontSize: 14,
    fontFamily: FONT_FAMILIES.bodyMedium,
    textAlign: 'center',
  },
  footerContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    paddingVertical: spacing[4],
  },
  footerText: {
    fontSize: 14,
    fontFamily: FONT_FAMILIES.bodyMedium,
  },
  signOutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 48,
    justifyContent: 'center',
  },
  signOutText: {
    fontSize: 14,
    fontFamily: FONT_FAMILIES.bodySemiBold,
  },
});
