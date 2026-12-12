/**
 * Rota Mobile, Sign In Screen (redesign: design-reference SignIn)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1 & 12.2
 * Validation, retry countdown, Google sign-in, session and invite notices are unchanged.
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
} from 'react-native';
import { Ticket, Mail } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing } from '../theme/spacing';
import { AuthScaffold, AuthFormCard } from '../components/auth/AuthScaffold';
import { TextField } from '../components/ui/TextField';
import { PasswordField } from '../components/ui/PasswordField';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';
import {
  isFieldEmpty,
  getRequiredFieldError,
  validateEmail,
  EMAIL_REGEX,
} from '../utils/validation';

export const SignInScreen: React.FC = () => {
  const { login, loginWithGoogle, navigateTo, goBack, pendingInviteToken } = useAuth();
  const { theme } = useTheme();
  const sessionNotice = useAppStore((s) => s.sessionNotice);
  const setSessionNotice = useAppStore((s) => s.setSessionNotice);
  const lastSubmittedResetEmail = useAppStore((s) => s.lastSubmittedResetEmail);

  const [email, setEmail] = useState(lastSubmittedResetEmail || '');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [serverError, setServerError] = useState('');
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

  const isSignInValid =
    !isFieldEmpty(email) &&
    EMAIL_REGEX.test(email.trim()) &&
    !isFieldEmpty(password);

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

  const handleEmailChange = (text: string) => {
    setEmail(text);
    if (serverError) setServerError('');

    if (text.length > 0) {
      if (!EMAIL_REGEX.test(text.trim())) {
        setEmailError(strings.signIn.emailInvalid);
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
  };

  const validateAllOnSubmit = (): boolean => {
    let valid = true;
    setEmailError('');
    setPasswordError('');
    setServerError('');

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
    }

    return valid;
  };

  const handleSubmit = async () => {
    if (isLoading || retryCountdown > 0) return;
    if (!validateAllOnSubmit()) {
      scrollToError({ message: 'Please review the highlighted fields before signing in.' });
      return;
    }

    setIsLoading(true);
    setServerError('');
    if (sessionNotice) setSessionNotice(null);

    try {
      const result = await login({ email: email.trim().toLowerCase(), password });

      if (!result.success) {
        let hasFieldError = false;
        if (result.fieldErrors?.email) {
          setEmailError(result.fieldErrors.email);
          hasFieldError = true;
        }
        if (result.fieldErrors?.password) {
          setPasswordError(result.fieldErrors.password);
          hasFieldError = true;
        }
        if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
          setRetryCountdown(result.retryAfterSeconds);
        }
        const errMsg = result.error || strings.signIn.authFailed;
        if (!hasFieldError) {
          setServerError(errMsg);
        }
        scrollToError({ message: errMsg });
      }
    } catch (err) {
      const errMsg = err instanceof Error && err.message ? err.message : strings.signIn.authFailed;
      setServerError(errMsg);
      scrollToError({ message: errMsg });
    } finally {
      setIsLoading(false);
    }
  };

  const handleGoogleSuccess = async (idToken: string) => {
    if (isLoading) return;
    setIsLoading(true);
    setServerError('');
    if (sessionNotice) setSessionNotice(null);

    try {
      const result = await loginWithGoogle(idToken);

      if (!result.success) {
        setServerError(result.error || strings.signIn.googleFailed);
      }
    } catch (err) {
      setServerError(err instanceof Error && err.message ? err.message : strings.signIn.googleFailed);
    } finally {
      setIsLoading(false);
    }
  };

  const forgotLink = (
    <Pressable
      onPress={() => navigateTo('forgot_password')}
      accessibilityRole="link"
      accessibilityLabel={strings.signIn.forgotPassword}
      hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
      style={({ pressed }) => pressed && { opacity: 0.7 }}
    >
      <Text style={[styles.linkText, { color: theme.action.link }]}>{strings.signIn.forgotPassword}</Text>
    </Pressable>
  );

  const footer = (
    <View style={styles.footerRow}>
      <Text style={[styles.footerText, { color: theme.text.secondary }]}>{strings.signIn.noAccount} </Text>
      <Pressable
        onPress={() => navigateTo('register')}
        accessibilityRole="link"
        accessibilityLabel={strings.signIn.createOne}
        hitSlop={{ top: 14, bottom: 14, left: 8, right: 8 }}
        style={({ pressed }) => pressed && { opacity: 0.7 }}
      >
        <Text style={[styles.footerLink, { color: theme.action.link }]}>{strings.signIn.createOne}</Text>
      </Pressable>
    </View>
  );

  return (
    <AuthScaffold
      title={strings.signIn.title}
      subtitle={strings.signIn.subtitle}
      onBack={goBack}
      backLabel={strings.signIn.backLabel}
      footer={footer}
      scrollViewRef={scrollViewRef}
    >
      <AuthFormCard>
        {/* Session expired or revoked notice */}
        {sessionNotice ? (
          <Banner
            tone="warning"
            title={strings.signIn.noticeTitle}
            message={sessionNotice}
            onDismiss={() => setSessionNotice(null)}
          />
        ) : null}

        {/* Pending invite notice */}
        {pendingInviteToken ? (
          <Banner tone="success" icon={Ticket} message={strings.signIn.pendingInvite} />
        ) : null}

        {/* Server error */}
        {serverError ? <ErrorBanner message={serverError} onDismiss={() => setServerError('')} /> : null}

        <TextField
          label={strings.signIn.emailLabel}
          value={email}
          onChangeText={handleEmailChange}
          onBlur={handleEmailBlur}
          placeholder={strings.signIn.emailPlaceholder}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          leftIcon={<Mail size={20} color={theme.text.muted} strokeWidth={1.8} />}
          errorText={emailError}
          isDisabled={isLoading}
          accessibilityLabel={strings.signIn.emailA11y}
          accessibilityHint={strings.signIn.emailHint}
        />

        <PasswordField
          label={strings.signIn.passwordLabel}
          labelAccessory={forgotLink}
          value={password}
          onChangeText={handlePasswordChange}
          onBlur={handlePasswordBlur}
          placeholder={strings.signIn.passwordPlaceholder}
          autoComplete="current-password"
          errorText={passwordError}
          isDisabled={isLoading}
          accessibilityLabel={strings.signIn.passwordLabel}
          accessibilityHint={strings.signIn.passwordHint}
        />

        <Button
          label={retryCountdown > 0 ? strings.signIn.waitSeconds(retryCountdown) : strings.signIn.submit}
          variant="primary"
          size="lg"
          isLoading={isLoading}
          isDisabled={!isSignInValid || isLoading || retryCountdown > 0}
          onPress={handleSubmit}
          accessibilityLabel={strings.signIn.submit}
          accessibilityHint={strings.signIn.submitHint}
          style={styles.submitButton}
        />

        <View style={styles.dividerRow} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <View style={[styles.dividerLine, { backgroundColor: theme.border.control }]} />
          <Text style={[styles.dividerText, { color: theme.text.muted }]}>{strings.signIn.divider}</Text>
          <View style={[styles.dividerLine, { backgroundColor: theme.border.control }]} />
        </View>

        <GoogleSignInButton
          isDisabled={isLoading}
          onSuccess={handleGoogleSuccess}
          onError={(msg) => setServerError(msg)}
        />
      </AuthFormCard>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  linkText: {
    ...typography.label,
  },
  submitButton: {
    marginTop: spacing[2],
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    marginVertical: 28,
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
