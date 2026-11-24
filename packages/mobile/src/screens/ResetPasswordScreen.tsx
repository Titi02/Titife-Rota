/**
 * Rota Mobile, Reset Password Screen (redesign: design-reference ResetPassword)
 * States: form (token field shown for manual entry, hidden when the token came from the email
 * link), expired (TOKEN_INVALID), and done. Validation and the reset call are unchanged.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-014)
 */

import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Check, KeyRound, LockKeyhole, X } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { spacing } from '../theme/spacing';
import { AuthScaffold, AuthFormCard, AuthOutcome } from '../components/auth/AuthScaffold';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { PasswordField } from '../components/ui/PasswordField';
import { PasswordChecklist } from '../components/ui/PasswordChecklist';
import { strings } from '../strings/en';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import {
  isFieldEmpty,
  getRequiredFieldError,
  getPasswordRequirements,
  isPasswordStrong,
  PasswordRequirement,
  validatePasswordResetForm,
  validateResetToken,
} from '../utils/validation';
import { confirmPasswordReset } from '../services/authApi';

export const ResetPasswordScreen: React.FC = () => {
  const { navigateTo, goBack, routeTokens, clearRouteToken } = useAuth();
  const { theme } = useTheme();

  const [token, setToken] = useState(routeTokens.resetPasswordToken || '');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [tokenError, setTokenError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmPasswordError, setConfirmPasswordError] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverErrorCode, setServerErrorCode] = useState<string | null>(null);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [showPasswords, setShowPasswords] = useState(false);
  const lastAutoTokenRef = useRef<string | null>(null);

  useEffect(() => {
    const incoming = routeTokens.resetPasswordToken;
    if (incoming && incoming !== lastAutoTokenRef.current) {
      lastAutoTokenRef.current = incoming;
      setToken(incoming);
      setTokenError('');
    }
  }, [routeTokens.resetPasswordToken]);

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const timer = setInterval(() => {
      setRetryCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryCountdown]);

  const isFormValid =
    !isFieldEmpty(token) &&
    token.trim().length >= 32 &&
    !isFieldEmpty(newPassword) &&
    isPasswordStrong(newPassword) &&
    !isFieldEmpty(confirmPassword) &&
    confirmPassword === newPassword;

  const handleTokenBlur = () => {
    if (isFieldEmpty(token)) {
      setTokenError(getRequiredFieldError('Reset Token'));
    } else {
      const res = validateResetToken(token);
      if (!res.valid) {
        setTokenError(res.error || '');
      }
    }
  };

  const handlePasswordBlur = () => {
    if (isFieldEmpty(newPassword)) {
      setPasswordError(getRequiredFieldError('New Password'));
    }
  };

  const handleConfirmPasswordBlur = () => {
    if (isFieldEmpty(confirmPassword)) {
      setConfirmPasswordError(getRequiredFieldError('Confirm Password'));
    } else if (confirmPassword !== newPassword) {
      setConfirmPasswordError(strings.resetPassword.mismatch);
    }
  };

  const handleSubmit = async () => {
    if (isLoading || retryCountdown > 0) return;
    setServerError(null);
    setServerErrorCode(null);

    const validation = validatePasswordResetForm({
      token,
      newPassword,
      confirmPassword,
    });

    if (!validation.valid) {
      if (validation.errors.token) setTokenError(validation.errors.token);
      if (validation.errors.newPassword) setPasswordError(validation.errors.newPassword);
      if (validation.errors.confirmPassword) setConfirmPasswordError(validation.errors.confirmPassword);
      return;
    }

    setIsLoading(true);
    const result = await confirmPasswordReset({
      token: token.trim(),
      newPassword,
      confirmPassword,
    });
    setIsLoading(false);

    if (result.success) {
      clearRouteToken('resetPasswordToken');
      setIsSuccess(true);
    } else {
      if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
        setRetryCountdown(result.retryAfterSeconds);
      }
      setServerErrorCode(result.code ?? null);
      setServerError(result.error || strings.resetPassword.failed);
    }
  };

  // Token came in through the email link: hide the field unless it needs correcting.
  const tokenFromLink = Boolean(routeTokens.resetPasswordToken);
  const showTokenField = !tokenFromLink || Boolean(tokenError);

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

  const toggleLabels = { show: strings.resetPassword.showPasswords, hide: strings.resetPassword.hidePasswords };

  if (isSuccess) {
    return (
      <AuthScaffold onBack={goBack} backLabel={strings.resetPassword.backLabel}>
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

  if (serverErrorCode === 'TOKEN_INVALID') {
    return (
      <AuthScaffold onBack={goBack} backLabel={strings.resetPassword.backLabel}>
        <AuthOutcome
          tone="error"
          icon={X}
          title={strings.resetPassword.expiredTitle}
          body={strings.resetPassword.expiredBody}
        >
          <Button
            label={strings.resetPassword.requestNew}
            variant="primary"
            size="lg"
            onPress={() => navigateTo('forgot_password')}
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
      title={strings.resetPassword.title}
      subtitle={showTokenField ? strings.resetPassword.subtitleManual : strings.resetPassword.subtitleLink}
      onBack={goBack}
      backLabel={strings.resetPassword.backLabel}
      icon={LockKeyhole}
    >
      <AuthFormCard>
        {serverError ? (
          <ErrorBanner
            message={serverError}
            onDismiss={() => {
              setServerError(null);
              setServerErrorCode(null);
            }}
          />
        ) : null}

        {showTokenField ? (
          <TextField
            label={strings.resetPassword.tokenLabel}
            value={token}
            onChangeText={(text) => {
              setToken(text);
              if (tokenError) setTokenError('');
              if (serverError) setServerError(null);
            }}
            onBlur={handleTokenBlur}
            placeholder={strings.resetPassword.tokenPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            leftIcon={<KeyRound size={20} color={theme.text.muted} strokeWidth={1.8} />}
            errorText={tokenError}
            isDisabled={isLoading}
            accessibilityLabel={strings.resetPassword.tokenLabel}
            accessibilityHint={strings.resetPassword.tokenHint}
          />
        ) : null}

        <PasswordField
          label={strings.resetPassword.newLabel}
          value={newPassword}
          onChangeText={(text) => {
            setNewPassword(text);
            if (passwordError) setPasswordError('');
            if (serverError) setServerError(null);
            if (confirmPassword.length > 0 && confirmPassword !== text) {
              setConfirmPasswordError(strings.resetPassword.mismatch);
            } else if (confirmPassword === text) {
              setConfirmPasswordError('');
            }
          }}
          onBlur={handlePasswordBlur}
          placeholder={strings.resetPassword.newPlaceholder}
          autoComplete="new-password"
          textContentType="newPassword"
          isVisible={showPasswords}
          onToggleVisible={() => setShowPasswords((v) => !v)}
          secureToggleLabels={toggleLabels}
          errorText={passwordError}
          isDisabled={isLoading}
          accessibilityLabel={strings.resetPassword.newLabel}
          accessibilityHint={strings.resetPassword.newHint}
        />

        <PasswordField
          label={strings.resetPassword.confirmLabel}
          value={confirmPassword}
          onChangeText={(text) => {
            setConfirmPassword(text);
            if (confirmPasswordError) setConfirmPasswordError('');
            if (serverError) setServerError(null);
          }}
          onBlur={handleConfirmPasswordBlur}
          placeholder={strings.resetPassword.confirmPlaceholder}
          autoComplete="new-password"
          textContentType="newPassword"
          isVisible={showPasswords}
          onToggleVisible={() => setShowPasswords((v) => !v)}
          secureToggleLabels={toggleLabels}
          errorText={confirmPasswordError}
          isDisabled={isLoading}
          accessibilityLabel={strings.resetPassword.confirmLabel}
          accessibilityHint={strings.resetPassword.confirmHint}
        />

        <PasswordChecklist rules={rules} accessibilityLabel={strings.resetPassword.requirementsLabel} />

        <Button
          label={retryCountdown > 0 ? strings.resetPassword.waitSeconds(retryCountdown) : strings.resetPassword.submit}
          variant="primary"
          size="lg"
          isLoading={isLoading}
          isDisabled={!isFormValid || isLoading || retryCountdown > 0}
          onPress={handleSubmit}
          accessibilityLabel={strings.resetPassword.submit}
          style={styles.submitButton}
        />
      </AuthFormCard>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  submitButton: {
    marginTop: spacing[5],
  },
});
