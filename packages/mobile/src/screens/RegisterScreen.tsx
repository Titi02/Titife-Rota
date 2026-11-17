/**
 * Rota Mobile — Registration Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1 & 12.2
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
import { ChevronLeft, Ticket } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { GoogleSignInButton } from '../components/auth/GoogleSignInButton';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import {
  isFieldEmpty,
  getRequiredFieldError,
  validateFullName,
  validateEmail,
  EMAIL_REGEX,
  getUnmetPasswordRequirements,
  isPasswordStrong,
  validateConfirmPassword,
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

  useEffect(() => {
    if (retryCountdown <= 0) return;
    const timer = setInterval(() => {
      setRetryCountdown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [retryCountdown]);

  const unmetPasswordReqs = getUnmetPasswordRequirements(password);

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
      setConfirmPasswordError('Passwords do not match');
    }
  };

  const handleDisplayNameChange = (text: string) => {
    setDisplayName(text);
    if (serverError) setServerError('');

    if (/[^a-zA-Z\s]/.test(text)) {
      setDisplayNameError('Full Name Must Use Only Letters');
    } else {
      setDisplayNameError('');
    }
  };

  const handleEmailChange = (text: string) => {
    setEmail(text);
    if (serverError) setServerError('');

    if (text.length > 0) {
      if (!EMAIL_REGEX.test(text.trim())) {
        setEmailError('Enter A Valid Email Address');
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
        setConfirmPasswordError('Passwords do not match');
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
        setConfirmPasswordError('Passwords do not match');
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
      setPasswordError(unmet[0]?.label || 'Password does not meet all requirements');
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
    if (!validateAllOnSubmit()) return;

    setIsLoading(true);
    setServerError('');
    setServerErrorCode(null);

    const result = await register({
      displayName: displayName.trim(),
      email: email.trim().toLowerCase(),
      password,
      confirmPassword,
    });

    setIsLoading(false);

    if (!result.success) {
      if (result.fieldErrors?.displayName) setDisplayNameError(result.fieldErrors.displayName);
      if (result.fieldErrors?.email) setEmailError(result.fieldErrors.email);
      if (result.fieldErrors?.password) setPasswordError(result.fieldErrors.password);
      if (result.fieldErrors?.confirmPassword) {
        setConfirmPasswordError(result.fieldErrors.confirmPassword);
      }
      if (result.retryAfterSeconds && result.retryAfterSeconds > 0) {
        setRetryCountdown(result.retryAfterSeconds);
      }
      setServerErrorCode(result.code ?? null);
      setServerError(result.error || 'Registration failed');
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
              accessibilityLabel="Back to welcome"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              style={({ pressed }) => [
                styles.backButton,
                pressed && { opacity: 0.7 },
              ]}
            >
              <ChevronLeft size={20} color={theme.brand.accent} strokeWidth={2} />
              <Text style={[styles.backButtonText, { color: theme.brand.accent }]}>
                Welcome
              </Text>
            </Pressable>

            {/* Header */}
            <View style={styles.header}>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                Create Account
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                Register your profile to create a workspace or join an existing team.
              </Text>
            </View>

            {pendingInviteToken ? (
              <View
                style={[
                  styles.inviteNotice,
                  {
                    backgroundColor: theme.brand.subtleBg,
                    borderColor: theme.brand.subtleBorder,
                  },
                ]}
              >
                <Ticket
                  size={16}
                  color={theme.brand.subtleText}
                  strokeWidth={2}
                  style={{ flexShrink: 0, marginTop: 2 }}
                />
                <Text style={[styles.inviteNoticeText, { color: theme.brand.subtleText }]}>
                  Create your account to link your pending team invitation.
                </Text>
              </View>
            ) : null}

            {/* Server Error Banner */}
            {serverError ? (
              <View>
                <ErrorBanner
                  message={serverError}
                  onDismiss={() => {
                    setServerError('');
                    setServerErrorCode(null);
                  }}
                />
                {serverErrorCode === 'EMAIL_UNAVAILABLE' ? (
                  <Button
                    label="Sign In Instead"
                    variant="outline"
                    size="sm"
                    onPress={() => navigateTo('signin')}
                    accessibilityLabel="Sign in with existing email instead"
                    style={styles.emailExistsBtn}
                  />
                ) : null}
              </View>
            ) : null}

            {/* Form Fields */}
            <View style={styles.form}>
              <TextField
                label="Full Name"
                value={displayName}
                onChangeText={handleDisplayNameChange}
                onBlur={handleDisplayNameBlur}
                placeholder="Jane Doe"
                autoCapitalize="words"
                errorText={displayNameError}
                isDisabled={isLoading}
                accessibilityLabel="Full Name"
                accessibilityHint="Enter your first and last name"
              />

              <TextField
                label="Email"
                value={email}
                onChangeText={handleEmailChange}
                onBlur={handleEmailBlur}
                placeholder="jane@example.com"
                keyboardType="email-address"
                autoCapitalize="none"
                errorText={emailError}
                isDisabled={isLoading}
                accessibilityLabel="Email Address"
                accessibilityHint="Enter your email address"
              />

              <TextField
                label="Password"
                value={password}
                onChangeText={handlePasswordChange}
                onBlur={handlePasswordBlur}
                placeholder="••••••••••••"
                isSecure={true}
                errorText={passwordError}
                isDisabled={isLoading}
                accessibilityLabel="Password"
                accessibilityHint="Choose a secure password with letters, numbers, and special characters"
              />

              {password.length > 0 && unmetPasswordReqs.length > 0 && (
                <View
                  style={[
                    styles.requirementsContainer,
                    {
                      backgroundColor: theme.canvas.subtle,
                      borderColor: theme.border.subtle,
                    },
                  ]}
                  accessibilityRole="alert"
                >
                  <Text style={[styles.requirementsTitle, { color: theme.text.secondary }]}>
                    Password Requirements:
                  </Text>
                  {unmetPasswordReqs.map((req) => (
                    <View key={req.id} style={styles.requirementRow}>
                      <View
                        style={[
                          styles.requirementDot,
                          { backgroundColor: theme.brand.accent },
                        ]}
                      />
                      <Text style={[styles.requirementText, { color: theme.text.secondary }]}>
                        {req.label}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              <TextField
                label="Confirm Password"
                value={confirmPassword}
                onChangeText={handleConfirmPasswordChange}
                onBlur={handleConfirmPasswordBlur}
                placeholder="••••••••••••"
                isSecure={true}
                errorText={confirmPasswordError}
                isDisabled={isLoading}
                accessibilityLabel="Confirm Password"
                accessibilityHint="Re-enter your password to confirm"
              />

              <Button
                label={retryCountdown > 0 ? `Wait ${retryCountdown}s` : 'Create Account'}
                variant="primary"
                size="lg"
                isLoading={isLoading}
                isDisabled={!isFormValid || isLoading || retryCountdown > 0}
                onPress={handleSubmit}
                accessibilityLabel="Create Account"
                accessibilityHint="Registers your account and proceeds to onboarding"
                style={styles.submitButton}
              />

              <View style={styles.dividerRow}>
                <View style={[styles.dividerLine, { backgroundColor: theme.border.subtle }]} />
                <Text style={[styles.dividerText, { color: theme.text.muted }]}>
                  OR
                </Text>
                <View style={[styles.dividerLine, { backgroundColor: theme.border.subtle }]} />
              </View>

              <GoogleSignInButton
                isDisabled={isLoading}
                onSuccess={async (idToken) => {
                  setIsLoading(true);
                  setServerError('');
                  setServerErrorCode(null);
                  const res = await loginWithGoogle(idToken);
                  setIsLoading(false);
                  if (!res.success) {
                    setServerErrorCode(res.code ?? null);
                    setServerError(res.error || 'Google sign-in failed');
                  }
                }}
                onError={(msg) => setServerError(msg)}
                style={styles.googleButton}
              />
            </View>

            {/* Switch to Sign In */}
            <View style={styles.footerRow}>
              <Text style={[styles.footerText, { color: theme.text.secondary }]}>
                Already have an account?{' '}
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
    marginBottom: spacing[6],
  },
  title: {
    ...typography.title1,
    marginBottom: spacing[1],
  },
  subtitle: {
    ...typography.body,
  },
  form: {
    width: '100%',
  },
  requirementsContainer: {
    borderRadius: radii.md,
    padding: spacing[3],
    marginBottom: spacing[4],
    borderWidth: 1,
  },
  requirementsTitle: {
    ...typography.caption,
    fontWeight: '600',
    marginBottom: spacing[2],
  },
  requirementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing[1],
  },
  requirementDot: {
    width: 6,
    height: 6,
    borderRadius: radii.full,
    marginRight: spacing[2],
  },
  requirementText: {
    ...typography.meta,
    flex: 1,
  },
  submitButton: {
    marginTop: spacing[2],
    marginBottom: spacing[1],
  },
  inviteNotice: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    borderWidth: 1,
    borderRadius: radii.md,
    padding: spacing[3],
    marginBottom: spacing[4],
    gap: spacing[2],
  },
  inviteNoticeText: {
    flex: 1,
    ...typography.meta,
  },
  emailExistsBtn: {
    alignSelf: 'flex-start',
    marginBottom: spacing[3],
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: spacing[3],
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  dividerText: {
    paddingHorizontal: spacing[3],
    ...typography.caption,
    fontWeight: '600',
  },
  googleButton: {
    marginBottom: spacing[3],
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
