/**
 * Rota Mobile, Registration Screen (redesign: design-reference Register)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1 & 12.2
 * Validation, the strength rules, retry countdown and Google sign-in are unchanged; the meter and
 * checklist only display validation.getPasswordRequirements.
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
} from 'react-native';
import { Ticket, User, Mail, ShieldCheck } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing } from '../theme/spacing';
import { AuthScaffold, AuthFormCard } from '../components/auth/AuthScaffold';
import { TextField } from '../components/ui/TextField';
import { PasswordField } from '../components/ui/PasswordField';
import { PasswordChecklist, PasswordStrengthMeter } from '../components/ui/PasswordChecklist';
import { Banner } from '../components/ui/Banner';
import { strings } from '../strings/en';
import { Button } from '../components/ui/Button';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import {
  isFieldEmpty,
  getRequiredFieldError,
  validateFullName,
  validateEmail,
  EMAIL_REGEX,
  getUnmetPasswordRequirements,
  getPasswordRequirements,
  isPasswordStrong,
  validateConfirmPassword,
  PasswordRequirement,
} from '../utils/validation';

export const RegisterScreen: React.FC = () => {
  const { register, loginWithGoogle, navigateTo, goBack, pendingInviteToken } = useAuth();
  const { theme } = useTheme();

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [displayNameError, setDisplayNameError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [confirmPasswordError, setConfirmPasswordError] = useState('');
  const [serverError, setServerError] = useState('');
  const [serverErrorCode, setServerErrorCode] = useState<string | null>(null);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const { scrollViewRef, scrollToError } = useFormScrollToError();

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const timer = setInterval(() => {
      setRetryCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryCountdown]);

  const isFormValid =
    !isFieldEmpty(displayName) &&
    validateFullName(displayName, true).valid &&
    !isFieldEmpty(email) &&
    validateEmail(email).valid &&
    !isFieldEmpty(password) &&
    isPasswordStrong(password) &&
    !isFieldEmpty(confirmPassword) &&
    confirmPassword === password;

  const handleDisplayNameBlur = () => {
    if (isFieldEmpty(displayName)) {
      setDisplayNameError(getRequiredFieldError('Full Name'));
    } else {
      const res = validateFullName(displayName, true);
      if (!res.valid) {
        setDisplayNameError(res.error || '');
      }
    }
  };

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

  const handlePasswordBlur = () => {
    if (isFieldEmpty(password)) {
      setPasswordError(getRequiredFieldError('Password'));
    }
  };

  const handleConfirmPasswordBlur = () => {
    if (isFieldEmpty(confirmPassword)) {
      setConfirmPasswordError(getRequiredFieldError('Confirm Password'));
    } else if (confirmPassword !== password) {
      setConfirmPasswordError(strings.register.passwordsDoNotMatch);
    }
  };

  const handleDisplayNameChange = (text: string) => {
    setDisplayName(text);
    if (serverError) setServerError('');

    if (/[^a-zA-Z\s]/.test(text)) {
      setDisplayNameError(strings.register.nameLettersOnly);
    } else {
      setDisplayNameError('');
    }
  };

  const handleEmailChange = (text: string) => {
    setEmail(text);
    if (serverError) setServerError('');

    if (text.length > 0) {
      if (!EMAIL_REGEX.test(text.trim())) {
        setEmailError(strings.register.emailInvalid);
      } else {
        setEmailError('');
      }
    } else {
      setEmailError('');
    }
  };

  const handlePasswordChange = (text: string) => {
    setPassword(text);
    if (passwordError) setPasswordError('');
    if (serverError) setServerError('');

    if (confirmPassword.length > 0) {
      if (confirmPassword !== text) {
        setConfirmPasswordError(strings.register.passwordsDoNotMatch);
      } else {
        setConfirmPasswordError('');
      }
    }
  };

  const handleConfirmPasswordChange = (text: string) => {
    setConfirmPassword(text);
    if (serverError) setServerError('');

    if (text.length > 0) {
      if (text !== password) {
        setConfirmPasswordError(strings.register.passwordsDoNotMatch);
      } else {
        setConfirmPasswordError('');
      }
    } else {
      setConfirmPasswordError('');
    }
  };

  const validateAllOnSubmit = (): boolean => {
    let valid = true;
    setDisplayNameError('');
    setEmailError('');
    setPasswordError('');
    setConfirmPasswordError('');
    setServerError('');

    if (isFieldEmpty(displayName)) {
      setDisplayNameError(getRequiredFieldError('Full Name'));
      valid = false;
    } else {
      const res = validateFullName(displayName, true);
      if (!res.valid) {
        setDisplayNameError(res.error || '');
        valid = false;
      }
    }

    if (isFieldEmpty(email)) {
      setEmailError(getRequiredFieldError('Email'));
      valid = false;
    } else {
      const res = validateEmail(email);
      if (!res.valid) {
        setEmailError(res.error || '');
        valid = false;
      }
    }

    if (isFieldEmpty(password)) {
      setPasswordError(getRequiredFieldError('Password'));
      valid = false;
    } else if (!isPasswordStrong(password)) {
      const unmet = getUnmetPasswordRequirements(password);
      setPasswordError(unmet[0]?.label || strings.register.requirementsNotMet);
      valid = false;
    }

    if (isFieldEmpty(confirmPassword)) {
      setConfirmPasswordError(getRequiredFieldError('Confirm Password'));
      valid = false;
    } else {
      const res = validateConfirmPassword(password, confirmPassword);
      if (!res.valid) {
        setConfirmPasswordError(res.error || '');
        valid = false;
      }
    }

    return valid;
  };

  const handleSubmit = async () => {
    if (isLoading || retryCountdown > 0) return;
    if (!validateAllOnSubmit()) {
      scrollToError({ message: 'Please review the highlighted fields before continuing.' });
      return;
    }

    setIsLoading(true);
    setServerError('');
    setServerErrorCode(null);

    try {
      const result = await register({
        displayName: displayName.trim(),
        email: email.trim().toLowerCase(),
        password,
        confirmPassword,
      });

      if (!result.success) {
        let hasFieldError = false;
        if (result.fieldErrors?.displayName) {
          setDisplayNameError(result.fieldErrors.displayName);
          hasFieldError = true;
        }
        if (result.fieldErrors?.email) {
          setEmailError(result.fieldErrors.email);
          hasFieldError = true;
        }
        if (result.fieldErrors?.password) {
          setPasswordError(result.fieldErrors.password);
          hasFieldError = true;
        }
        if (result.fieldErrors?.confirmPassword) {
          setConfirmPasswordError(result.fieldErrors.confirmPassword);
          hasFieldError = true;
        }
        if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
          setRetryCountdown(result.retryAfterSeconds);
        }
        const errMsg = result.error || strings.register.failed;
        setServerErrorCode(result.code ?? null);
        // Avoid duplicating inline field errors with an identical top banner unless
        // the EMAIL_UNAVAILABLE banner CTA ("Sign in instead") is needed.
        if (!hasFieldError || result.code === 'EMAIL_UNAVAILABLE') {
          setServerError(errMsg);
        }
        scrollToError({ message: errMsg });
      }
    } catch (err) {
      const errMsg = err instanceof Error && err.message ? err.message : strings.register.failed;
      setServerError(errMsg);
      scrollToError({ message: errMsg });
    } finally {
      setIsLoading(false);
    }
  };

  // Display order from the design; each rule comes from validation.getPasswordRequirements.
  const ruleLabels: Record<PasswordRequirement['id'], string> = {
    length: strings.register.ruleLength,
    uppercase: strings.register.ruleUppercase,
    lowercase: strings.register.ruleLowercase,
    number: strings.register.ruleNumber,
    special: strings.register.ruleSymbol,
  };
  const ruleOrder: PasswordRequirement['id'][] = ['length', 'uppercase', 'lowercase', 'number', 'special'];
  const requirements = getPasswordRequirements(password);
  const rules = ruleOrder.map((id) => ({
    label: ruleLabels[id],
    met: requirements.find((req) => req.id === id)?.isMet ?? false,
  }));
  const metCount = rules.filter((rule) => rule.met).length as 0 | 1 | 2 | 3 | 4 | 5;

  const footer = (
    <View style={styles.footerRow}>
      <Text style={[styles.footerText, { color: theme.text.secondary }]}>{strings.register.haveAccount} </Text>
      <Pressable
        onPress={() => navigateTo('signin')}
        accessibilityRole="link"
        accessibilityLabel={strings.register.signIn}
        hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}
        style={({ pressed }) => pressed && { opacity: 0.7 }}
      >
        <Text style={[styles.footerLink, { color: theme.action.link }]}>{strings.register.signIn}</Text>
      </Pressable>
    </View>
  );

  return (
    <AuthScaffold
      title={strings.register.title}
      subtitle={strings.register.subtitle}
      onBack={goBack}
      backLabel={strings.register.backLabel}
      showBrandTile={false}
      footer={footer}
      scrollViewRef={scrollViewRef}
    >
      <AuthFormCard>
        {pendingInviteToken ? (
          <Banner tone="success" icon={Ticket} message={strings.register.pendingInvite} />
        ) : null}

        {serverError ? (
          <View style={styles.serverError}>
            <ErrorBanner
              message={serverError}
              onDismiss={() => {
                setServerError('');
                setServerErrorCode(null);
              }}
              style={styles.flushBanner}
            />
            {serverErrorCode === 'EMAIL_UNAVAILABLE' ? (
              <Button
                label={strings.register.signInInstead}
                variant="outline"
                size="sm"
                onPress={() => navigateTo('signin')}
                accessibilityLabel={strings.register.signInInsteadA11y}
                style={styles.emailExistsBtn}
              />
            ) : null}
          </View>
        ) : null}

        <TextField
          label={strings.register.nameLabel}
          value={displayName}
          onChangeText={handleDisplayNameChange}
          onBlur={handleDisplayNameBlur}
          placeholder={strings.register.namePlaceholder}
          autoCapitalize="words"
          autoComplete="name"
          textContentType="name"
          leftIcon={<User size={20} color={theme.text.muted} strokeWidth={1.8} />}
          errorText={displayNameError}
          isDisabled={isLoading}
          accessibilityLabel={strings.register.nameLabel}
          accessibilityHint={strings.register.nameHint}
        />

        <TextField
          label={strings.register.emailLabel}
          value={email}
          onChangeText={handleEmailChange}
          onBlur={handleEmailBlur}
          placeholder={strings.register.emailPlaceholder}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          leftIcon={<Mail size={20} color={theme.text.muted} strokeWidth={1.8} />}
          errorText={emailError}
          isDisabled={isLoading}
          accessibilityLabel={strings.register.emailA11y}
          accessibilityHint={strings.register.emailHint}
        />

        <PasswordField
          label={strings.register.passwordLabel}
          value={password}
          onChangeText={handlePasswordChange}
          onBlur={handlePasswordBlur}
          placeholder={strings.register.passwordPlaceholder}
          autoComplete="new-password"
          textContentType="newPassword"
          errorText={passwordError}
          isDisabled={isLoading}
          accessibilityLabel={strings.register.passwordLabel}
          accessibilityHint={strings.register.passwordHint}
          style={styles.passwordField}
        />

        <View style={styles.strengthBlock}>
          <PasswordStrengthMeter
            level={metCount}
            label={password.length > 0 ? strings.register.strengthLabels[metCount] : ''}
            inline
          />
          <PasswordChecklist
            rules={rules}
            dotStyle="filled"
            columns={2}
            accessibilityLabel={strings.register.requirementsLabel}
          />
        </View>

        <PasswordField
          label={strings.register.confirmLabel}
          value={confirmPassword}
          onChangeText={handleConfirmPasswordChange}
          onBlur={handleConfirmPasswordBlur}
          placeholder={strings.register.confirmPlaceholder}
          autoComplete="new-password"
          textContentType="newPassword"
          showLockIcon={false}
          leftIcon={<ShieldCheck size={20} color={theme.text.muted} strokeWidth={1.8} />}
          errorText={confirmPasswordError}
          isDisabled={isLoading}
          accessibilityLabel={strings.register.confirmLabel}
          accessibilityHint={strings.register.confirmHint}
        />

        <Button
          label={retryCountdown > 0 ? strings.register.waitSeconds(retryCountdown) : strings.register.submit}
          variant="primary"
          size="lg"
          isLoading={isLoading}
          isDisabled={!isFormValid || isLoading || retryCountdown > 0}
          onPress={handleSubmit}
          accessibilityLabel={strings.register.submit}
          accessibilityHint={strings.register.submitHint}
          style={styles.submitButton}
        />

        <View style={styles.dividerRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <View style={[styles.dividerLine, { backgroundColor: theme.border.control }]} />
          <Text style={[styles.dividerText, { color: theme.text.muted }]}>{strings.register.divider}</Text>
          <View style={[styles.dividerLine, { backgroundColor: theme.border.control }]} />
        </View>

        <GoogleSignInButton
          isDisabled={isLoading}
          onSuccess={async (idToken) => {
            setIsLoading(true);
            setServerError('');
            setServerErrorCode(null);
            try {
              const res = await loginWithGoogle(idToken);
              if (!res.success) {
                setServerErrorCode(res.code ?? null);
                setServerError(res.error || strings.register.googleFailed);
              }
            } catch (err) {
              setServerError(err instanceof Error && err.message ? err.message : strings.register.googleFailed);
            } finally {
              setIsLoading(false);
            }
          }}
          onError={(msg) => setServerError(msg)}
        />
      </AuthFormCard>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  serverError: {
    marginBottom: spacing[4],
    gap: spacing[2],
  },
  flushBanner: {
    marginBottom: 0,
  },
  emailExistsBtn: {
    alignSelf: 'flex-start',
  },
  passwordField: {
    marginBottom: spacing[2],
  },
  strengthBlock: {
    gap: spacing[2],
    marginBottom: spacing[4],
  },
  submitButton: {
    marginTop: spacing[1],
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    marginVertical: spacing[6],
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    ...typography.caption,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    flexWrap: 'wrap',
    minHeight: 48,
  },
  footerText: {
    ...typography.body,
  },
  footerLink: {
    ...typography.body,
    fontFamily: typography.label.fontFamily,
    fontWeight: '600',
  },
});
