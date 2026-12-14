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
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useChangePassword } from '../hooks/useSettings';
import { useFormScrollToError } from '../hooks/useFormScrollToError';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { formatSettingsApiErrorMessage } from '../services/settingsApi';
import {
  getPasswordRequirements,
  getUnmetPasswordRequirements,
  isPasswordStrong,
  MAX_PASSWORD_LENGTH,
  PasswordRequirement,
} from '../utils/validation';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Banner } from '../components/ui/Banner';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { PasswordField } from '../components/ui/PasswordField';
import { PasswordChecklist, PasswordStrengthMeter } from '../components/ui/PasswordChecklist';
import { StateScreen } from '../components/ui/StateScreen';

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

  const requirements = getPasswordRequirements(newPassword);
  const ruleLabels: Record<PasswordRequirement['id'], string> = {
    length: strings.settings.passwordRuleLength,
    uppercase: strings.register.ruleUppercase,
    lowercase: strings.register.ruleLowercase,
    number: strings.register.ruleNumber,
    special: strings.register.ruleSymbol,
  };
  const ruleOrder: PasswordRequirement['id'][] = ['length', 'uppercase', 'lowercase', 'number', 'special'];
  const complexityRules = ruleOrder.map((id) => ({
    label: ruleLabels[id],
    met: requirements.find((req) => req.id === id)?.isMet ?? false,
  }));
  const metCount = complexityRules.filter((rule) => rule.met).length as 0 | 1 | 2 | 3 | 4 | 5;
  const passwordStrong = isPasswordStrong(newPassword);
  const matchOk = newPassword.length > 0 && newPassword === confirmNewPassword;
  const isMismatch = confirmNewPassword.length > 0 && newPassword !== confirmNewPassword;
  const isSameAsCurrent = currentPassword.length > 0 && newPassword.length > 0 && newPassword === currentPassword;
  const isReady = currentPassword.trim().length > 0 && passwordStrong && matchOk && !isSameAsCurrent;

  const handleSubmitPasswordChange = useCallback(async () => {
    setFieldErrors({});
    setFormError(null);

    if (!currentPassword.trim()) {
      setFieldErrors({ current: strings.settings.errors.currentPasswordRequired });
      scrollToError({ message: strings.settings.errors.currentPasswordRequired });
      return;
    }
    if (!isPasswordStrong(newPassword)) {
      const unmet = getUnmetPasswordRequirements(newPassword);
      const msg = unmet[0]?.label || strings.register.requirementsNotMet;
      setFieldErrors({ next: msg });
      scrollToError({ message: msg });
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
            maxLength={MAX_PASSWORD_LENGTH}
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
            maxLength={MAX_PASSWORD_LENGTH}
            autoComplete="new-password"
            textContentType="newPassword"
            isVisible={showPasswords}
            onToggleVisible={() => setShowPasswords((v) => !v)}
            secureToggleLabels={toggleLabels}
            errorText={fieldErrors.confirm ?? (isMismatch ? strings.settings.errors.passwordsDoNotMatch : undefined)}
            isDisabled={isLoading}
            accessibilityLabel={strings.settings.confirmNewPasswordLabel}
          />

          <View style={styles.strengthBlock}>
            <PasswordStrengthMeter
              level={metCount}
              label={newPassword.length > 0 ? strings.register.strengthLabels[metCount] : ''}
              inline
            />
            <PasswordChecklist
              rules={[
                ...complexityRules,
                { label: strings.settings.passwordRuleMatch, met: matchOk },
              ]}
              dotStyle="filled"
              columns={2}
              accessibilityLabel={strings.settings.passwordRulesA11y}
            />
          </View>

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
  strengthBlock: {
    gap: spacing[2],
  },
});
