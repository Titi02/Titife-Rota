/**
 * Rota Mobile — Reset Password Screen
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8 & Section 12.1 (FR-014)
 * Design: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useEffect, useRef, useState } from 'react';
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
import { ChevronLeft, Lock } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { useAuth } from '../context/AuthContext';
import {
  isFieldEmpty,
  getRequiredFieldError,
  getUnmetPasswordRequirements,
  isPasswordStrong,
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

  const unmetPasswordReqs = getUnmetPasswordRequirements(newPassword);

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
      setConfirmPasswordError('Passwords do not match');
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
      setServerError(result.error || 'Failed to reset password. The token may be expired or invalid.');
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
                <Lock size={24} color={theme.brand.accent} strokeWidth={2} />
              </View>
              <Text style={[styles.title, { color: theme.text.primary }]}>
                New Password
              </Text>
              <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                Enter the 32-character reset token from your email and select a new strong password.
              </Text>
            </View>

            {/* Server Error Banner */}
            {serverError && (
              <View>
                <ErrorBanner
                  message={serverError}
                  onDismiss={() => {
                    setServerError(null);
                    setServerErrorCode(null);
                  }}
                />
                {serverErrorCode === 'TOKEN_INVALID' && (
                  <Button
                    label="Request New Reset Link"
                    variant="outline"
                    size="sm"
                    onPress={() => navigateTo('forgot_password')}
                    accessibilityLabel="Request a new password reset link"
                    style={{ alignSelf: 'flex-start', marginBottom: spacing[3] }}
                  />
                )}
              </View>
            )}

            {/* Success Confirmation State */}
            {isSuccess ? (
              <Card
                style={{
                  ...styles.successCard,
                  backgroundColor: theme.semantic.success.bg,
                  borderColor: theme.semantic.success.border,
                }}
              >
                <Text
                  style={[styles.successHeading, { color: theme.semantic.success.text }]}
                >
                  Password Reset Complete
                </Text>
                <Text style={[styles.successBody, { color: theme.text.primary }]}>
                  Your password has been successfully updated. All previous active sessions have been signed out for security.
                </Text>
                <Text style={[styles.successSubtext, { color: theme.text.secondary }]}>
                  Please sign in with your email address and your new password.
                </Text>

                <Button
                  label="Sign In Now"
                  variant="primary"
                  size="lg"
                  onPress={() => navigateTo('signin')}
                  accessibilityLabel="Sign In Now"
                  style={styles.signInButton}
                />
              </Card>
            ) : (
              <Card style={styles.formCard}>
                <TextField
                  label="Reset Token"
                  value={token}
                  onChangeText={(text) => {
                    setToken(text);
                    if (tokenError) setTokenError('');
                    if (serverError) setServerError(null);
                  }}
                  onBlur={handleTokenBlur}
                  placeholder="Paste 32-character token"
                  autoCapitalize="none"
                  autoCorrect={false}
                  errorText={tokenError}
                  isDisabled={isLoading}
                  accessibilityLabel="Reset Token"
                  accessibilityHint="Enter the 32-character token from your password reset email"
                />

                <TextField
                  label="New Password"
                  value={newPassword}
                  onChangeText={(text) => {
                    setNewPassword(text);
                    if (passwordError) setPasswordError('');
                    if (serverError) setServerError(null);
                    if (confirmPassword.length > 0 && confirmPassword !== text) {
                      setConfirmPasswordError('Passwords do not match');
                    } else if (confirmPassword === text) {
                      setConfirmPasswordError('');
                    }
                  }}
                  onBlur={handlePasswordBlur}
                  placeholder="••••••••••••"
                  isSecure={true}
                  errorText={passwordError}
                  isDisabled={isLoading}
                  accessibilityLabel="New Password"
                  accessibilityHint="Choose a secure new password with at least 10 characters"
                />

                {newPassword.length > 0 && unmetPasswordReqs.length > 0 && (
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
                  label="Confirm New Password"
                  value={confirmPassword}
                  onChangeText={(text) => {
                    setConfirmPassword(text);
                    if (confirmPasswordError) setConfirmPasswordError('');
                    if (serverError) setServerError(null);
                  }}
                  onBlur={handleConfirmPasswordBlur}
                  placeholder="••••••••••••"
                  isSecure={true}
                  errorText={confirmPasswordError}
                  isDisabled={isLoading}
                  accessibilityLabel="Confirm New Password"
                  accessibilityHint="Re-enter your new password"
                />

                <Button
                  label={retryCountdown > 0 ? `Wait ${retryCountdown}s` : 'Update Password'}
                  variant="primary"
                  size="lg"
                  isLoading={isLoading}
                  isDisabled={!isFormValid || isLoading || retryCountdown > 0}
                  onPress={handleSubmit}
                  accessibilityLabel="Update Password"
                  style={styles.submitButton}
                />
              </Card>
            )}

            {/* Footer Link */}
            <View style={styles.footerRow}>
              <Pressable
                onPress={() => navigateTo('signin')}
                accessibilityRole="link"
                accessibilityLabel="Return to Sign In"
                hitSlop={{ top: 10, bottom: 10, left: 12, right: 12 }}
                style={({ pressed }) => [
                  styles.inlineLinkHitBox,
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text style={[styles.footerLink, { color: theme.brand.accent }]}>
                  Return to Sign In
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
  },
  successCard: {
    borderWidth: 1,
    marginBottom: spacing[4],
  },
  successHeading: {
    ...typography.title2,
    fontWeight: '700',
    marginBottom: spacing[2],
  },
  successBody: {
    ...typography.body,
    marginBottom: spacing[2],
  },
  successSubtext: {
    ...typography.meta,
    marginBottom: spacing[5],
  },
  signInButton: {
    width: '100%',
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
