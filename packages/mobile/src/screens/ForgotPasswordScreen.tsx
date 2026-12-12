/**
 * Rota Mobile, Forgot Password Screen (redesign: design-reference ForgotPassword, form and sent)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-012, FR-013)
 * The anti-enumeration confirmation, retry countdown and request call are unchanged.
 */

import React, { useEffect, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Pressable,
} from 'react-native';
import { KeyRound, Mail, MailCheck, Info } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii } from '../theme/spacing';
import { AuthScaffold, AuthFormCard, AuthOutcome } from '../components/auth/AuthScaffold';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';
import {
  validateEmail,
  isFieldEmpty,
  getRequiredFieldError,
} from '../utils/validation';
import { requestPasswordReset } from '../services/authApi';
import { useFormScrollToError } from '../hooks/useFormScrollToError';

export const ForgotPasswordScreen: React.FC = () => {
  const { navigateTo, goBack } = useAuth();
  const { theme } = useTheme();
  const setLastSubmittedResetEmail = useAppStore((s) => s.setLastSubmittedResetEmail);
  const { scrollViewRef, scrollToError } = useFormScrollToError();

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
      const msg = getRequiredFieldError('Email');
      setEmailError(msg);
      scrollToError({ message: msg });
      return;
    }

    const res = validateEmail(email);
    if (!res.valid) {
      const msg = res.error || strings.forgotPassword.emailInvalid;
      setEmailError(msg);
      scrollToError({ message: msg });
      return;
    }

    setIsLoading(true);
    try {
      const result = await requestPasswordReset(email);

      if (result.success) {
        const cleanedEmail = email.trim().toLowerCase();
        setSubmittedEmail(cleanedEmail);
        setLastSubmittedResetEmail(cleanedEmail);
        setIsSubmitted(true);
      } else {
        if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
          setRetryCountdown(result.retryAfterSeconds);
        }
        const msg = result.error || strings.forgotPassword.failed;
        setServerError(msg);
        scrollToError({ message: msg });
      }
    } catch (err) {
      const msg = err instanceof Error && err.message ? err.message : strings.forgotPassword.failed;
      setServerError(msg);
      scrollToError({ message: msg });
    } finally {
      setIsLoading(false);
    }
  };

  if (isSubmitted) {
    return (
      <AuthScaffold onBack={goBack} backLabel={strings.forgotPassword.backLabel}>
        <AuthOutcome
          tone="success"
          icon={MailCheck}
          title={strings.forgotPassword.sentTitle}
          body={strings.forgotPassword.sentBody(submittedEmail)}
        >
          <Button
            label={strings.forgotPassword.enterToken}
            variant="primary"
            size="lg"
            onPress={() => navigateTo('reset_password')}
            accessibilityLabel={strings.forgotPassword.enterToken}
          />
          <Button
            label={strings.forgotPassword.returnToSignIn}
            variant="outline"
            size="lg"
            onPress={() => navigateTo('signin')}
            accessibilityLabel={strings.forgotPassword.returnToSignIn}
          />
          <Button
            label={strings.forgotPassword.sendAnother}
            variant="ghost"
            size="sm"
            onPress={() => setIsSubmitted(false)}
            accessibilityLabel={strings.forgotPassword.sendAnother}
            style={styles.centered}
          />
        </AuthOutcome>
      </AuthScaffold>
    );
  }

  return (
    <AuthScaffold
      title={strings.forgotPassword.title}
      subtitle={strings.forgotPassword.subtitle}
      onBack={goBack}
      backLabel={strings.forgotPassword.backLabel}
      icon={KeyRound}
      scrollViewRef={scrollViewRef}
    >
      <AuthFormCard>
        {serverError ? <ErrorBanner message={serverError} onDismiss={() => setServerError(null)} /> : null}

        <TextField
          label={strings.forgotPassword.emailLabel}
          value={email}
          onChangeText={handleEmailChange}
          onBlur={handleEmailBlur}
          placeholder={strings.forgotPassword.emailPlaceholder}
          keyboardType="email-address"
          autoCapitalize="none"
          autoComplete="email"
          textContentType="emailAddress"
          leftIcon={<Mail size={20} color={theme.text.muted} strokeWidth={1.8} />}
          errorText={emailError}
          isDisabled={isLoading}
          accessibilityLabel={strings.forgotPassword.emailLabel}
          accessibilityHint={strings.forgotPassword.emailHint}
        />

        <Button
          label={retryCountdown > 0 ? strings.forgotPassword.waitSeconds(retryCountdown) : strings.forgotPassword.submit}
          variant="primary"
          size="lg"
          isLoading={isLoading}
          isDisabled={
            isFieldEmpty(email) ||
            !validateEmail(email).valid ||
            Boolean(emailError) ||
            isLoading ||
            retryCountdown > 0
          }
          onPress={handleSubmit}
          accessibilityLabel={strings.forgotPassword.submit}
          style={styles.submitBtn}
        />
      </AuthFormCard>

      <View style={[styles.tokenCard, { backgroundColor: theme.surface.card, borderColor: theme.border.control }]}>
        <View style={[styles.tokenTile, { backgroundColor: theme.accents.blue.bg }]}>
          <Info size={18} color={theme.accents.blue.icon} strokeWidth={1.8} />
        </View>
        <View style={styles.tokenText}>
          <Text style={[styles.tokenPrompt, { color: theme.text.secondary }]}>{strings.forgotPassword.haveToken}</Text>
          <Pressable
            onPress={() => navigateTo('reset_password')}
            accessibilityRole="link"
            accessibilityLabel={strings.forgotPassword.enterToken}
            hitSlop={{ top: 12, bottom: 12, left: 4, right: 4 }}
            style={({ pressed }) => pressed && { opacity: 0.7 }}
          >
            <Text style={[styles.tokenLink, { color: theme.action.link }]}>{strings.forgotPassword.enterToken}</Text>
          </Pressable>
        </View>
      </View>
    </AuthScaffold>
  );
};

const styles = StyleSheet.create({
  submitBtn: {
    marginTop: spacing[2],
  },
  centered: {
    alignSelf: 'center',
  },
  tokenCard: {
    borderWidth: 1,
    borderRadius: radii.card,
    paddingVertical: 14,
    paddingHorizontal: spacing[4],
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing[3],
  },
  tokenTile: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tokenText: {
    flex: 1,
    gap: 2,
  },
  tokenPrompt: {
    ...typography.bodySm,
  },
  tokenLink: {
    ...typography.label,
  },
});
