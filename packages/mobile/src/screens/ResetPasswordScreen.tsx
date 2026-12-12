/**
 * Rota Mobile — 2-Stage Password Reset Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-012, FR-013, FR-014)
 *
 * Implements:
 * Stage 1: Verify 6-digit numeric OTP challenge to obtain single-use reset authorization grant.
 * Stage 2: Create new password (10-128 chars, Argon2id) and atomically consume grant.
 * Enforces 60-second cooldown timer, attempt lockout, and zero credential leakage.
 */

import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Check, LockKeyhole, Mail, RotateCw, X } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { spacing, radii } from '../theme/spacing';
import { FONT_FAMILIES } from '../theme/typography';
import { AuthScaffold, AuthFormCard, AuthOutcome } from '../components/auth/AuthScaffold';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { PasswordField } from '../components/ui/PasswordField';
import { PasswordChecklist } from '../components/ui/PasswordChecklist';
import { OtpCodeInput } from '../components/auth/OtpCodeInput';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { Banner } from '../components/ui/Banner';
import { useAuth } from '../context/AuthContext';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';
import {
  isFieldEmpty,
  getRequiredFieldError,
  getPasswordRequirements,
  isPasswordStrong,
  PasswordRequirement,
  validateEmail,
} from '../utils/validation';
import {
  requestPasswordReset,
  verifyPasswordResetOtp,
  confirmPasswordReset,
} from '../services/authApi';
import { useFormScrollToError } from '../hooks/useFormScrollToError';

type ResetStep = 'VERIFY_OTP' | 'SET_PASSWORD';

export const ResetPasswordScreen: React.FC = () => {
  const { navigateTo, goBack } = useAuth();
  const { theme } = useTheme();
  const lastSubmittedResetEmail = useAppStore((s) => s.lastSubmittedResetEmail);
  const { scrollViewRef, scrollToError } = useFormScrollToError();

  const [step, setStep] = useState<ResetStep>('VERIFY_OTP');
  const [email, setEmail] = useState(lastSubmittedResetEmail || '');
  const [emailError, setEmailError] = useState('');
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [resetAuthToken, setResetAuthToken] = useState<string | null>(null);

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmPasswordError, setConfirmPasswordError] = useState('');

  const [serverError, setServerError] = useState<string | null>(null);
  const [serverErrorCode, setServerErrorCode] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const handleVerifyOtp = async (codeToVerify?: string) => {
    const code = (codeToVerify || otp).trim();
    setServerError(null);
    setServerErrorCode(null);
    setOtpError(null);

    if (isFieldEmpty(email)) {
      const msg = getRequiredFieldError('Email');
      setEmailError(msg);
      scrollToError({ message: msg });
      return;
    }
    const emailRes = validateEmail(email);
    if (!emailRes.valid) {
      const msg = emailRes.error || strings.forgotPassword.emailInvalid;
      setEmailError(msg);
      scrollToError({ message: msg });
      return;
    }

    if (code.length !== 6 || !/^\d{6}$/.test(code)) {
      const msg = 'Please enter a 6-digit numeric verification code';
      setOtpError(msg);
      scrollToError({ message: msg });
      return;
    }

    setIsLoading(true);
    try {
      const result = await verifyPasswordResetOtp(email, code);

      if (result.success && result.data?.resetAuthToken) {
        setResetAuthToken(result.data.resetAuthToken);
        setStep('SET_PASSWORD');
        setStatusNotice('Verification code accepted. Please enter your new password.');
      } else {
        if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
          setResendCooldown(result.retryAfterSeconds);
        }
        const msg = result.error || 'Invalid or expired verification code';
        setServerErrorCode(result.code ?? null);
        setServerError(msg);
        scrollToError({ message: msg });
      }
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : 'Invalid or expired verification code';
      setServerError(msg);
      scrollToError({ message: msg });
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendOtp = async () => {
    if (isResending || resendCooldown > 0) return;
    setServerError(null);
    setOtpError(null);
    setStatusNotice(null);

    if (isFieldEmpty(email)) {
      setEmailError(getRequiredFieldError('Email'));
      return;
    }

    setIsResending(true);
    try {
      const result = await requestPasswordReset(email);

      if (result.success) {
        setResendCooldown(60);
        setStatusNotice('A new verification code has been sent to your email.');
      } else {
        if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
          setResendCooldown(result.retryAfterSeconds);
        }
        setServerError(result.error || 'Unable to resend reset code. Please try again later.');
      }
    } catch (err) {
      setServerError(err instanceof Error && err.message ? err.message : 'Unable to resend reset code. Please try again later.');
    } finally {
      setIsResending(false);
    }
  };

  const handlePasswordSubmit = async () => {
    if (isLoading || !resetAuthToken) return;
    setServerError(null);
    setServerErrorCode(null);
    setPasswordError('');
    setConfirmPasswordError('');

    if (isFieldEmpty(newPassword)) {
      const msg = getRequiredFieldError('New Password');
      setPasswordError(msg);
      scrollToError({ message: msg });
      return;
    }

    if (!isPasswordStrong(newPassword)) {
      const msg = 'Password does not meet strength requirements';
      setPasswordError(msg);
      scrollToError({ message: msg });
      return;
    }

    if (isFieldEmpty(confirmPassword)) {
      const msg = getRequiredFieldError('Confirm Password');
      setConfirmPasswordError(msg);
      scrollToError({ message: msg });
      return;
    }

    if (confirmPassword !== newPassword) {
      setConfirmPasswordError(strings.resetPassword.mismatch);
      scrollToError({ message: strings.resetPassword.mismatch });
      return;
    }

    setIsLoading(true);
    try {
      const result = await confirmPasswordReset({
        resetAuthToken,
        newPassword,
        confirmPassword,
      });

      if (result.success) {
        setIsSuccess(true);
      } else {
        const msg = result.error || strings.resetPassword.failed;
        setServerErrorCode(result.code ?? null);
        setServerError(msg);
        scrollToError({ message: msg });
      }
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : strings.resetPassword.failed;
      setServerError(msg);
      scrollToError({ message: msg });
    } finally {
      setIsLoading(false);
    }
  };

  const handleBack = () => {
    if (step === 'SET_PASSWORD') {
      setStep('VERIFY_OTP');
      setResetAuthToken(null);
      setServerError(null);
    } else if (goBack) {
      goBack();
    } else {
      navigateTo('signin');
    }
  };

  const requirements = getPasswordRequirements(newPassword);
  const ruleLabels: Record<PasswordRequirement['id'], string> = {
    length: strings.resetPassword.ruleLength,
    uppercase: strings.register.ruleUppercase,
    lowercase: strings.register.ruleLowercase,
    number: strings.register.ruleNumber,
    special: strings.register.ruleSymbol,
  };
  const ruleOrder: PasswordRequirement['id'][] = ['length', 'uppercase', 'lowercase', 'number', 'special'];
  const rules = [
    ...ruleOrder.map((id) => ({
      label: ruleLabels[id],
      met: requirements.find((req) => req.id === id)?.isMet ?? false,
    })),
    { label: strings.resetPassword.ruleMatch, met: newPassword.length > 0 && newPassword === confirmPassword },
  ];

  if (isSuccess) {
    return (
      <AuthScaffold onBack={handleBack} backLabel={strings.resetPassword.backLabel}>
        <AuthOutcome
          tone="success"
          icon={Check}
          title={strings.resetPassword.doneTitle}
          body={strings.resetPassword.doneBody}
        >
          <Button
            label={strings.resetPassword.signIn}
            variant="primary"
            size="lg"
            onPress={() => navigateTo('signin')}
            accessibilityLabel={strings.resetPassword.signIn}
          />
        </AuthOutcome>
      </AuthScaffold>
    );
  }

  if (serverErrorCode === 'TOKEN_INVALID' && step === 'SET_PASSWORD') {
    return (
      <AuthScaffold onBack={handleBack} backLabel={strings.resetPassword.backLabel}>
        <AuthOutcome
          tone="error"
          icon={X}
          title={strings.resetPassword.expiredTitle}
          body="Your reset session has expired or was already used. Please request a new verification code."
        >
          <Button
            label={strings.resetPassword.requestNew}
            variant="primary"
            size="lg"
            onPress={() => {
              setStep('VERIFY_OTP');
              setResetAuthToken(null);
              setServerError(null);
              setServerErrorCode(null);
            }}
            accessibilityLabel={strings.resetPassword.requestNew}
          />
          <Button
            label={strings.resetPassword.returnToSignIn}
            variant="outline"
            size="lg"
            onPress={() => navigateTo('signin')}
            accessibilityLabel={strings.resetPassword.returnToSignIn}
          />
        </AuthOutcome>
      </AuthScaffold>
    );
  }

  return (
    <AuthScaffold
      title={step === 'VERIFY_OTP' ? 'Reset password' : 'Create new password'}
      subtitle={
        step === 'VERIFY_OTP'
          ? 'Enter the 6-digit code sent to your email'
          : 'Choose a strong password of 10 to 128 characters'
      }
      onBack={handleBack}
      backLabel={strings.resetPassword.backLabel}
      icon={LockKeyhole}
      scrollViewRef={scrollViewRef}
    >
      <AuthFormCard>
        {statusNotice ? (
          <Banner
            tone="success"
            title="Notice"
            message={statusNotice}
            onDismiss={() => setStatusNotice(null)}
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

        {step === 'VERIFY_OTP' ? (
          <>
            <TextField
              label="Account email"
              value={email}
              onChangeText={(t) => {
                setEmail(t);
                if (emailError) setEmailError('');
                if (serverError) setServerError(null);
              }}
              placeholder={strings.forgotPassword.emailPlaceholder}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
              leftIcon={<Mail size={20} color={theme.text.muted} strokeWidth={1.8} />}
              errorText={emailError}
              isDisabled={isLoading}
              accessibilityLabel="Account email"
            />

            <Text
              style={[styles.instruction, { color: theme.text.secondary }]}
              maxFontSizeMultiplier={2.0}
            >
              Enter the 6-digit reset code from your email:
            </Text>

            <OtpCodeInput
              value={otp}
              onChange={(val) => {
                setOtp(val);
                if (otpError) setOtpError(null);
                if (serverError) setServerError(null);
              }}
              onComplete={handleVerifyOtp}
              disabled={isLoading}
              error={otpError}
              autoFocus
            />

            <Button
              label={isLoading ? 'Verifying...' : 'Continue'}
              variant="primary"
              size="lg"
              isLoading={isLoading}
              isDisabled={otp.length !== 6 || isLoading || isFieldEmpty(email)}
              onPress={() => handleVerifyOtp()}
              accessibilityLabel="Continue to set new password"
              style={styles.submitBtn}
            />

            <View style={styles.resendRow}>
              <Pressable
                onPress={handleResendOtp}
                disabled={resendCooldown > 0 || isResending}
                accessibilityRole="button"
                accessibilityLabel={
                  resendCooldown > 0
                    ? `Resend code available in ${resendCooldown} seconds`
                    : 'Resend code'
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
          <>
            <PasswordField
              label={strings.resetPassword.newLabel}
              value={newPassword}
              onChangeText={(t) => {
                setNewPassword(t);
                if (passwordError) setPasswordError('');
                if (serverError) setServerError(null);
              }}
              placeholder={strings.resetPassword.newPlaceholder}
              errorText={passwordError}
              isDisabled={isLoading}
              accessibilityLabel={strings.resetPassword.newLabel}
            />

            <PasswordField
              label={strings.resetPassword.confirmLabel}
              value={confirmPassword}
              onChangeText={(t) => {
                setConfirmPassword(t);
                if (confirmPasswordError) setConfirmPasswordError('');
                if (serverError) setServerError(null);
              }}
              placeholder={strings.resetPassword.confirmPlaceholder}
              errorText={confirmPasswordError}
              isDisabled={isLoading}
              accessibilityLabel={strings.resetPassword.confirmLabel}
            />

            <PasswordChecklist rules={rules} />

            <Button
              label={isLoading ? 'Updating...' : strings.resetPassword.submit}
              variant="primary"
              size="lg"
              isLoading={isLoading}
              isDisabled={
                isFieldEmpty(newPassword) ||
                !isPasswordStrong(newPassword) ||
                confirmPassword !== newPassword ||
                isLoading
              }
              onPress={handlePasswordSubmit}
              accessibilityLabel={strings.resetPassword.submit}
              style={styles.submitBtn}
            />
          </>
        )}
      </AuthFormCard>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  banner: {
    marginBottom: spacing[3],
  },
  instruction: {
    fontSize: 14,
    fontFamily: FONT_FAMILIES.bodyMedium,
    lineHeight: 20,
    textAlign: 'center',
    marginVertical: spacing[2],
  },
  submitBtn: {
    marginTop: spacing[2],
  },
  resendRow: {
    alignItems: 'center',
    marginTop: spacing[3],
  },
  resendButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing[2],
    paddingHorizontal: spacing[3],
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
});
