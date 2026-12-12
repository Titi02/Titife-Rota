/**
 * Rota Mobile, Change Password Screen (redesign: design-reference ChangePassword)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9; REDESIGN_HANDOFF.md section 7 row 25
 *
 * Pushed screen (route `change_password`) that replaces the change password modal that used to
 * live inside SettingsScreen. Same mutation (useChangePassword) and the same rules: current
 * password required, new password 10 to 128 characters, confirmation must match. The design adds
 * the "same as current" check. Errors sit under the field they belong to; a wrong current
 * password from the server shows under Current password. Success shows an in-screen outcome.
 */

import React, { useCallback, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useChangePassword } from '../hooks/useSettings';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { formatSettingsApiErrorMessage } from '../services/settingsApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { PasswordField } from '../components/ui/PasswordField';
import { PasswordChecklist } from '../components/ui/PasswordChecklist';
import { StateScreen } from '../components/ui/StateScreen';

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;

type FieldErrors = { current?: string; next?: string; confirm?: string };

export const ChangePasswordScreen: React.FC = () => {
  const { goBack } = useAuth();
  const { theme } = useTheme();
  const changePasswordMutation = useChangePassword();
  const { scrollViewRef, scrollToError } = useFormScrollToError();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isDone, setIsDone] = useState(false);

  const lengthOk = newPassword.length >= PASSWORD_MIN_LENGTH && newPassword.length <= PASSWORD_MAX_LENGTH;
  const matchOk = newPassword.length > 0 && newPassword === confirmNewPassword;
  const isMismatch = confirmNewPassword.length > 0 && newPassword !== confirmNewPassword;
  const isSameAsCurrent = currentPassword.length > 0 && newPassword.length > 0 && newPassword === currentPassword;
  const isReady = currentPassword.trim().length > 0 && lengthOk && matchOk && !isSameAsCurrent;

  const handleSubmitPasswordChange = useCallback(async () => {
    setFieldErrors({});
    setFormError(null);

    if (!currentPassword.trim()) {
      setFieldErrors({ current: strings.settings.errors.currentPasswordRequired });
      scrollToError({ message: strings.settings.errors.currentPasswordRequired });
      return;
    }
    if (newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > PASSWORD_MAX_LENGTH) {
      setFieldErrors({ next: strings.settings.errors.passwordTooShort });
      scrollToError({ message: strings.settings.errors.passwordTooShort });
      return;
    }
    if (newPassword === currentPassword) {
      setFieldErrors({ next: strings.settings.passwordSameAsCurrent });
      scrollToError({ message: strings.settings.passwordSameAsCurrent });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setFieldErrors({ confirm: strings.settings.errors.passwordsDoNotMatch });
      scrollToError({ message: strings.settings.errors.passwordsDoNotMatch });
      return;
    }

    try {
      await changePasswordMutation.mutateAsync({
        currentPassword: currentPassword.trim(),
        newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      setIsDone(true);
    } catch (err: unknown) {
      const code = err && typeof err === 'object' ? (err as { code?: string }).code : undefined;
      const msg = formatSettingsApiErrorMessage(err);
      if (code === 'INVALID_CREDENTIALS') {
        setFieldErrors({ current: msg });
      } else {
        setFormError(msg);
      }
      scrollToError({ message: msg });
    }
  }, [currentPassword, newPassword, confirmNewPassword, changePasswordMutation, scrollToError]);

  const toggleLabels = { show: strings.settings.showPasswords, hide: strings.settings.hidePasswords };
  const isLoading = changePasswordMutation.isPending;

  const header = (
    <ScreenHeader
      title={strings.settings.changePasswordTitle}
      subtitle={strings.settings.changePasswordDescription}
      onBack={goBack}
      backLabel={strings.settings.screenTitle.toLowerCase()}
    />
  );

  if (isDone) {
    return (
      <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}>
        {header}
        <StateScreen
          tone="green"
          icon={Check}
          badge="ring"
          title={strings.settings.passwordChangedSuccessTitle}
          body={strings.settings.passwordChangedSuccessMessage}
          role="status"
          primaryAction={{ label: strings.settings.backToSettings, onPress: goBack }}
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}>
      {header}
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scrollViewRef}
          style={styles.flex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {formError ? <ErrorBanner message={formError} onDismiss={() => setFormError(null)} /> : null}

          <PasswordField
            label={strings.settings.currentPasswordLabel}
            value={currentPassword}
            onChangeText={(text) => {
              setCurrentPassword(text);
              if (fieldErrors.current) setFieldErrors((prev) => ({ ...prev, current: undefined }));
            }}
            placeholder={strings.settings.currentPasswordPlaceholder}
            autoComplete="current-password"
            textContentType="password"
            isVisible={showPasswords}
            onToggleVisible={() => setShowPasswords((v) => !v)}
            secureToggleLabels={toggleLabels}
            errorText={fieldErrors.current}
            isDisabled={isLoading}
            accessibilityLabel={strings.settings.currentPasswordLabel}
          />

          <PasswordField
            label={strings.settings.newPasswordLabel}
            value={newPassword}
            onChangeText={(text) => {
              setNewPassword(text);
              if (fieldErrors.next) setFieldErrors((prev) => ({ ...prev, next: undefined }));
            }}
            placeholder={strings.settings.newPasswordPlaceholder}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="new-password"
            textContentType="newPassword"
            isVisible={showPasswords}
            onToggleVisible={() => setShowPasswords((v) => !v)}
            secureToggleLabels={toggleLabels}
            errorText={fieldErrors.next ?? (isSameAsCurrent ? strings.settings.passwordSameAsCurrent : undefined)}
            isDisabled={isLoading}
            accessibilityLabel={strings.settings.newPasswordLabel}
            accessibilityHint={strings.settings.passwordRequirements}
          />

          <PasswordField
            label={strings.settings.confirmNewPasswordLabel}
            value={confirmNewPassword}
            onChangeText={(text) => {
              setConfirmNewPassword(text);
              if (fieldErrors.confirm) setFieldErrors((prev) => ({ ...prev, confirm: undefined }));
            }}
            placeholder={strings.settings.confirmNewPasswordPlaceholder}
            maxLength={PASSWORD_MAX_LENGTH}
            autoComplete="new-password"
            textContentType="newPassword"
            isVisible={showPasswords}
            onToggleVisible={() => setShowPasswords((v) => !v)}
            secureToggleLabels={toggleLabels}
            errorText={fieldErrors.confirm ?? (isMismatch ? strings.settings.errors.passwordsDoNotMatch : undefined)}
            isDisabled={isLoading}
            accessibilityLabel={strings.settings.confirmNewPasswordLabel}
          />

          <PasswordChecklist
            rules={[
              { label: strings.settings.passwordRuleLength, met: lengthOk },
              { label: strings.settings.passwordRuleMatch, met: matchOk },
            ]}
            accessibilityLabel={strings.settings.passwordRulesA11y}
          />

          <Banner tone="info" message={strings.settings.passwordSignOutNote} />

          <Button
            label={strings.settings.changePasswordSubmit}
            variant="primary"
            size="lg"
            isLoading={isLoading}
            isDisabled={!isReady}
            onPress={() => void handleSubmitPasswordChange()}
            accessibilityLabel={strings.settings.changePasswordSubmit}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  flex: {
    flex: 1,
  },
  scrollContent: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[2],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
});
