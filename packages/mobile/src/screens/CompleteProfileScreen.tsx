/**
 * Rota Mobile, Google Profile Completion Screen
 * Mandatory manual name entry for first-time Google-authenticated users.
 * Names are never prefilled from Google; both fields start empty and are required.
 * Authority: docs/integration-reports/Google-Profile-Confirmation-Progress.md
 */

import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { BadgeCheck, Mail, User } from 'lucide-react-native';
import { useTheme } from '../theme/ThemeContext';
import { typography } from '../theme/typography';
import { spacing, radii, layout, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { TextField } from '../components/ui/TextField';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { RotaLogoTile } from '../components/ui/RotaMark';
import { useAuth } from '../context/AuthContext';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { validateProfileName } from '../utils/validation';
import { strings } from '../strings/en';

export const CompleteProfileScreen: React.FC = () => {
  const { user, completeProfile, logout } = useAuth();
  const { theme } = useTheme();

  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [firstNameError, setFirstNameError] = useState('');
  const [lastNameError, setLastNameError] = useState('');
  const [serverError, setServerError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const { scrollViewRef, scrollToError } = useFormScrollToError();

  const firstNameValid = validateProfileName(firstName, 'First Name').valid;
  const lastNameValid = validateProfileName(lastName, 'Last Name').valid;
  const isFormValid = firstNameValid && lastNameValid && !isLoading;

  const handleFirstNameBlur = () => {
    const res = validateProfileName(firstName, 'First Name');
    setFirstNameError(res.valid ? '' : res.error || '');
  };

  const handleLastNameBlur = () => {
    const res = validateProfileName(lastName, 'Last Name');
    setLastNameError(res.valid ? '' : res.error || '');
  };

  const handleSubmit = async () => {
    if (isLoading) return; // duplicate-submission guard
    setServerError('');
    setFirstNameError('');
    setLastNameError('');

    const firstNameRes = validateProfileName(firstName, 'First Name');
    const lastNameRes = validateProfileName(lastName, 'Last Name');
    if (!firstNameRes.valid || !lastNameRes.valid) {
      setFirstNameError(firstNameRes.error || '');
      setLastNameError(lastNameRes.error || '');
      scrollToError({ message: firstNameRes.error || lastNameRes.error || strings.completeProfile.submitFailed });
      return;
    }

    setIsLoading(true);
    try {
      const result = await completeProfile({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
      });

      // Preserve entered values on failure; the caller navigates away on success.
      if (!result.success) {
        let hasFieldError = false;
        if (result.fieldErrors?.firstName) {
          setFirstNameError(result.fieldErrors.firstName);
          hasFieldError = true;
        }
        if (result.fieldErrors?.lastName) {
          setLastNameError(result.fieldErrors.lastName);
          hasFieldError = true;
        }
        const errMsg = result.error || strings.completeProfile.submitFailed;
        if (!hasFieldError) {
          setServerError(errMsg);
        }
        scrollToError({ message: errMsg });
      }
    } catch (err) {
      const errMsg = err instanceof Error && err.message ? err.message : strings.completeProfile.submitFailed;
      setServerError(errMsg);
      scrollToError({ message: errMsg });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <View style={[styles.flexOne, { backgroundColor: theme.canvas.background }]}>
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.flexOne}>
        <KeyboardAvoidingView
          style={styles.flexOne}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            ref={scrollViewRef}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.inner}>
              {/* Brand + safe sign out / switch account */}
              <View style={styles.header}>
                <View style={styles.brand}>
                  <RotaLogoTile size={40} accessibilityLabel={strings.welcome.logoLabel} />
                  <Text style={[styles.wordmark, { color: theme.text.primary }]}>
                    {strings.welcome.title}
                  </Text>
                </View>
                <Button
                  label={strings.completeProfile.signOut}
                  variant="ghost"
                  size="md"
                  isDisabled={isLoading}
                  onPress={() => void logout()}
                  accessibilityLabel={strings.completeProfile.signOut}
                />
              </View>

              <View style={styles.headingBlock}>
                <Text
                  accessibilityRole="header"
                  style={[styles.title, { color: theme.text.primary }]}
                >
                  {strings.completeProfile.title}
                </Text>
                <Text style={[styles.subtitle, { color: theme.text.secondary }]}>
                  {strings.completeProfile.description}
                </Text>
              </View>

              {serverError ? (
                <ErrorBanner
                  message={serverError}
                  onDismiss={() => setServerError('')}
                  style={styles.flush}
                />
              ) : null}

              <TextField
                label={strings.completeProfile.firstNameLabel}
                value={firstName}
                onChangeText={(text) => {
                  setFirstName(text);
                  if (firstNameError) setFirstNameError('');
                  if (serverError) setServerError('');
                }}
                onBlur={handleFirstNameBlur}
                placeholder={strings.completeProfile.firstNamePlaceholder}
                autoCapitalize="words"
                autoCorrect={false}
                autoComplete="name"
                textContentType="givenName"
                leftIcon={<User size={20} color={theme.text.muted} strokeWidth={1.8} />}
                errorText={firstNameError}
                isDisabled={isLoading}
                accessibilityLabel={strings.completeProfile.firstNameLabel}
                accessibilityHint={strings.completeProfile.firstNameHint}
              />

              <TextField
                label={strings.completeProfile.lastNameLabel}
                value={lastName}
                onChangeText={(text) => {
                  setLastName(text);
                  if (lastNameError) setLastNameError('');
                  if (serverError) setServerError('');
                }}
                onBlur={handleLastNameBlur}
                placeholder={strings.completeProfile.lastNamePlaceholder}
                autoCapitalize="words"
                autoCorrect={false}
                autoComplete="name"
                textContentType="familyName"
                leftIcon={<User size={20} color={theme.text.muted} strokeWidth={1.8} />}
                errorText={lastNameError}
                isDisabled={isLoading}
                accessibilityLabel={strings.completeProfile.lastNameLabel}
                accessibilityHint={strings.completeProfile.lastNameHint}
              />

              {/* Read-only Google-verified email */}
              <TextField
                label={strings.completeProfile.emailLabel}
                value={user?.email ?? ''}
                onChangeText={() => {}}
                autoCapitalize="none"
                autoCorrect={false}
                leftIcon={<Mail size={20} color={theme.text.muted} strokeWidth={1.8} />}
                isDisabled
                accessibilityLabel={strings.completeProfile.emailLabel}
              />
              <View style={styles.verifiedRow} accessibilityLabel={strings.completeProfile.verifiedByGoogle}>
                <BadgeCheck size={16} color={theme.semantic.success.text} strokeWidth={1.8} />
                <Text style={[styles.verifiedText, { color: theme.semantic.success.text }]}>
                  {strings.completeProfile.verifiedByGoogle}
                </Text>
              </View>

              <Text style={[styles.supporting, { color: theme.text.secondary }]}>
                {strings.completeProfile.supportingText}
              </Text>

              <Button
                label={strings.completeProfile.continueLabel}
                variant="primary"
                size="lg"
                isLoading={isLoading}
                isDisabled={!isFormValid}
                onPress={() => void handleSubmit()}
                accessibilityLabel={strings.completeProfile.continueLabel}
                style={styles.submitButton}
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: layout.authPadding,
    paddingTop: spacing[2],
    paddingBottom: spacing[8],
  },
  inner: {
    flexGrow: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    gap: spacing[4],
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[3],
  },
  brand: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  wordmark: {
    ...typography.title2,
  },
  headingBlock: {
    gap: 6,
    marginBottom: spacing[2],
  },
  title: {
    ...typography.display,
    lineHeight: undefined,
  },
  subtitle: {
    ...typography.bodyLg,
    maxWidth: 360,
  },
  flush: {
    marginBottom: 0,
  },
  verifiedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: -spacing[2],
  },
  verifiedText: {
    ...typography.meta,
  },
  supporting: {
    ...typography.bodySm,
  },
  submitButton: {
    marginTop: spacing[2],
  },
});
