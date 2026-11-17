/**
 * Rota Mobile — Settings Screen (Stage SET-3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, 10.2, 11.2, FR-128 to FR-139
 *
 * Replaces inline SettingsTabScreen in AppNavigator with a fully functional
 * Settings screen including profile display, theme selection, time zone,
 * navigation to sub-screens, change password modal, and sign-out actions.
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ChevronRight,
  Bell,
  Smartphone,
  Globe,
  Lock,
  LogOut,
  Palette,
  Shield,
  Search,
  Check,
  CreditCard,
} from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { isOwnerRole } from '../utils/roles';
import { useTheme, toBackendTheme, type ThemePreference } from '../theme/ThemeContext';
import { useUserSettings, useUpdateUserSettings, useChangePassword } from '../hooks/useSettings';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { spacing, radii, elevation, MIN_TOUCH_TARGET, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import {
  formatSettingsApiErrorMessage,
  getAvailableTimeZones,
  isValidIanaTimeZone,
} from '../services/settingsApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { SegmentedControl, type SegmentOption } from '../components/ui/SegmentedControl';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { TextField } from '../components/ui/TextField';
import { Icon } from '../components/ui/Icon';

const THEME_OPTIONS: SegmentOption<'light' | 'dark' | 'system'>[] = [
  { value: 'light', label: strings.settings.themeLight },
  { value: 'dark', label: strings.settings.themeDark },
  { value: 'system', label: strings.settings.themeSystem },
];

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;

export const SettingsScreen: React.FC = () => {
  const { user, activeTeam, logout, logoutAllDevices, navigateTo } = useAuth();
  const { theme, themePreference, setThemePreference } = useTheme();
  const { isOffline } = useNetworkStatus();
  const showToast = useAppStore((s) => s.showToast);
  const hasTopBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');
  const isOwner = isOwnerRole(activeTeam?.role);

  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();

  // ── Sign-out modals ──
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showLogoutAllConfirm, setShowLogoutAllConfirm] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  // ── Change password modal ──
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const changePasswordMutation = useChangePassword();

  // ── Time zone modal ──
  const [showTimeZoneModal, setShowTimeZoneModal] = useState(false);
  const [timeZoneSearch, setTimeZoneSearch] = useState('');
  const [timeZoneError, setTimeZoneError] = useState<string | null>(null);

  const handleSelectTimeZone = useCallback(
    async (zone: string) => {
      setTimeZoneError(null);
      const cleaned = zone.trim();
      if (!isValidIanaTimeZone(cleaned)) {
        setTimeZoneError(strings.settings.errors.invalidTimeZone);
        return;
      }

      try {
        await updateSettings.mutateAsync({ timeZone: cleaned });
        setShowTimeZoneModal(false);
        showToast({
          type: 'success',
          message: strings.settings.savedSuccessToast,
        });
      } catch (err: unknown) {
        setTimeZoneError(formatSettingsApiErrorMessage(err));
      }
    },
    [updateSettings, showToast],
  );

  const handleConfirmLogout = useCallback(async () => {
    setIsLoggingOut(true);
    await logout();
    setIsLoggingOut(false);
    setShowLogoutConfirm(false);
  }, [logout]);

  const handleConfirmLogoutAll = useCallback(async () => {
    setIsLoggingOut(true);
    await logoutAllDevices();
    setIsLoggingOut(false);
    setShowLogoutAllConfirm(false);
  }, [logoutAllDevices]);

  const handleThemeChange = useCallback(
    (value: 'light' | 'dark' | 'system') => {
      setThemePreference(value as ThemePreference);
      updateSettings.mutate({ theme: toBackendTheme(value as ThemePreference) });
    },
    [setThemePreference, updateSettings],
  );

  const resetPasswordForm = useCallback(() => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmNewPassword('');
    setPasswordError(null);
  }, []);

  const handleOpenChangePassword = useCallback(() => {
    resetPasswordForm();
    setShowChangePassword(true);
  }, [resetPasswordForm]);

  const handleCloseChangePassword = useCallback(() => {
    setShowChangePassword(false);
    resetPasswordForm();
  }, [resetPasswordForm]);

  const handleSubmitPasswordChange = useCallback(async () => {
    setPasswordError(null);

    if (!currentPassword.trim()) {
      setPasswordError(strings.settings.errors.currentPasswordRequired);
      return;
    }
    if (newPassword.length < PASSWORD_MIN_LENGTH || newPassword.length > PASSWORD_MAX_LENGTH) {
      setPasswordError(strings.settings.errors.passwordTooShort);
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError(strings.settings.errors.passwordsDoNotMatch);
      return;
    }

    try {
      await changePasswordMutation.mutateAsync({
        currentPassword: currentPassword.trim(),
        newPassword,
      });
      setShowChangePassword(false);
      resetPasswordForm();
      showToast({
        type: 'success',
        message: strings.settings.passwordChangedSuccessMessage,
      });
    } catch (err: unknown) {
      setPasswordError(formatSettingsApiErrorMessage(err));
    }
  }, [
    currentPassword,
    newPassword,
    confirmNewPassword,
    changePasswordMutation,
    resetPasswordForm,
    showToast,
  ]);

  const timeZoneDisplay = settingsQuery.data?.timeZone?.value ?? 'UTC';

  return (
    <SafeAreaView
      edges={hasTopBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.settings.screenTitle}
        subtitle={`${activeTeam?.teamName || 'Workspace'} (${activeTeam?.role || 'Staff'})`}
      />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Profile & Account Card ── */}
        <Card style={styles.sectionCard}>
          <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
            {strings.settings.sectionProfile}
          </Text>

          <View style={styles.profileHeaderRow}>
            <View style={styles.profileInfoCol}>
              <Text style={[styles.profileName, { color: theme.text.primary }]}>
                {user?.displayName || 'Team Member'}
              </Text>
              <Text style={[styles.profileEmail, { color: theme.text.secondary }]}>
                {user?.email}
              </Text>
            </View>
            <StatusBadge
              label={user?.emailVerified ? 'Verified' : 'Unverified'}
              variant={user?.emailVerified ? 'success' : 'warning'}
              size="sm"
            />
          </View>

          {!user?.emailVerified && (
            <Button
              label="Verify Email Address"
              variant="outline"
              size="md"
              onPress={() => navigateTo('email_verification')}
              accessibilityLabel="Verify Email Address"
              style={styles.rowButton}
            />
          )}

          <View style={styles.profileReadOnly}>
            <Text style={[styles.detailLabel, { color: theme.text.muted }]}>
              {strings.settings.profileRoleLabel}
            </Text>
            <Text style={[styles.detailValue, { color: theme.text.primary }]}>
              {activeTeam?.role || 'Staff'}
            </Text>
          </View>
          <Text style={[styles.profileReadOnlyNotice, { color: theme.text.muted }]}>
            {strings.settings.profileReadOnlyNotice}
          </Text>
        </Card>

        {/* ── Appearance Card ── */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Icon icon={Palette} size={18} color={theme.text.secondary} />
            <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
              {strings.settings.sectionAppearance}
            </Text>
          </View>

          <Text style={[styles.sectionDescription, { color: theme.text.secondary }]}>
            {strings.settings.themeDescription}
          </Text>

          <SegmentedControl
            options={THEME_OPTIONS}
            value={themePreference}
            onChange={handleThemeChange}
            accessibilityLabel="Theme preference selector"
          />
        </Card>

        {/* ── Regional Card ── */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Icon icon={Globe} size={18} color={theme.text.secondary} />
            <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
              {strings.settings.sectionRegional}
            </Text>
          </View>

          <View style={styles.settingRowWithAction}>
            <View style={styles.settingRowInfo}>
              <Text style={[styles.settingLabel, { color: theme.text.primary }]}>
                {strings.settings.timeZoneTitle}
              </Text>
              <Text style={[styles.settingMeta, { color: theme.text.muted }]}>
                {strings.settings.timeZoneDescription}
              </Text>
              <Text style={[styles.settingValueText, { color: theme.brand.accent, fontWeight: '600' }]}>
                {timeZoneDisplay}
              </Text>
            </View>
            <Button
              label="Change"
              variant="outline"
              size="sm"
              onPress={() => {
                setTimeZoneError(null);
                setTimeZoneSearch('');
                setShowTimeZoneModal(true);
              }}
              accessibilityLabel={`Change time zone, currently ${timeZoneDisplay}`}
            />
          </View>

          <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

          <View style={styles.settingRow}>
            <View style={styles.settingRowInfo}>
              <Text style={[styles.settingLabel, { color: theme.text.primary }]}>
                {strings.settings.languageTitle}
              </Text>
              <Text style={[styles.settingMeta, { color: theme.text.muted }]}>
                {strings.settings.languageDescription}
              </Text>
            </View>
            <Text style={[styles.settingValueText, { color: theme.text.secondary }]}>
              {strings.settings.languageEnglish}
            </Text>
          </View>
        </Card>

        {/* ── Navigation Rows Card ── */}
        <Card style={styles.sectionCard}>
          {isOwner && (
            <>
              <NavigationRow
                icon={CreditCard}
                label={strings.billing.screenTitle}
                description="Manage plan tier, seat capacity, and immutable ledger"
                onPress={() => navigateTo('billing')}
                theme={theme}
              />

              <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />
            </>
          )}

          <NavigationRow
            icon={Bell}
            label={strings.settings.notificationsTitle}
            description={strings.settings.notificationsDescription}
            onPress={() => navigateTo('notification_settings')}
            theme={theme}
          />

          <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

          <NavigationRow
            icon={Smartphone}
            label={strings.settings.devicesTitle}
            description={strings.settings.devicesDescription}
            onPress={() => navigateTo('device_manager')}
            theme={theme}
          />
        </Card>

        {/* ── Security Card ── */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Icon icon={Shield} size={18} color={theme.text.secondary} />
            <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
              {strings.settings.sectionSecurity}
            </Text>
          </View>

          <Button
            label={strings.settings.changePasswordTitle}
            variant="outline"
            size="md"
            onPress={handleOpenChangePassword}
            leftIcon={<Lock size={16} color={theme.action.outlineText} strokeWidth={2} />}
            accessibilityLabel={strings.settings.changePasswordTitle}
            style={styles.rowButton}
          />

          <Button
            label="Sign Out"
            variant="outline"
            size="md"
            onPress={() => setShowLogoutConfirm(true)}
            leftIcon={<LogOut size={16} color={theme.action.outlineText} strokeWidth={2} />}
            accessibilityLabel="Sign out of this device"
            style={styles.rowButton}
          />

          <Button
            label="Sign Out All Devices"
            variant="destructive"
            size="md"
            onPress={() => setShowLogoutAllConfirm(true)}
            leftIcon={<LogOut size={16} color={theme.action.destructiveText} strokeWidth={2} />}
            accessibilityLabel="Sign out from all devices"
          />
        </Card>

        {/* Bottom padding for tab bar */}
        <View style={styles.bottomSpacer} />
      </ScrollView>

      {/* ── Confirm Logout Modal ── */}
      <ConfirmModal
        visible={showLogoutConfirm}
        title={strings.auth.logoutConfirmTitle}
        message={strings.auth.logoutConfirmMessage}
        confirmLabel="Sign Out"
        variant="default"
        isLoading={isLoggingOut}
        onConfirm={() => void handleConfirmLogout()}
        onCancel={() => setShowLogoutConfirm(false)}
      />

      {/* ── Confirm Logout All Modal ── */}
      <ConfirmModal
        visible={showLogoutAllConfirm}
        title={strings.auth.logoutAllConfirmTitle}
        message={strings.auth.logoutAllConfirmMessage}
        confirmLabel="Sign Out All Devices"
        variant="destructive"
        isLoading={isLoggingOut}
        onConfirm={() => void handleConfirmLogoutAll()}
        onCancel={() => setShowLogoutAllConfirm(false)}
      />

      {/* ── Change Password Modal ── */}
      <ChangePasswordModal
        visible={showChangePassword}
        currentPassword={currentPassword}
        newPassword={newPassword}
        confirmNewPassword={confirmNewPassword}
        error={passwordError}
        isLoading={changePasswordMutation.isPending}
        onCurrentPasswordChange={setCurrentPassword}
        onNewPasswordChange={setNewPassword}
        onConfirmNewPasswordChange={setConfirmNewPassword}
        onSubmit={() => void handleSubmitPasswordChange()}
        onCancel={handleCloseChangePassword}
        theme={theme}
      />

      {/* ── Time Zone Modal ── */}
      <TimeZonePickerModal
        visible={showTimeZoneModal}
        currentTimeZone={timeZoneDisplay}
        searchQuery={timeZoneSearch}
        onSearchChange={setTimeZoneSearch}
        error={timeZoneError}
        isLoading={updateSettings.isPending}
        onSelect={handleSelectTimeZone}
        onCancel={() => {
          setShowTimeZoneModal(false);
          setTimeZoneError(null);
        }}
        theme={theme}
      />
    </SafeAreaView>
  );
};

/* ── NavigationRow sub-component ── */

interface NavigationRowProps {
  icon: React.ComponentType<{ size: number; color: string; strokeWidth: number }>;
  label: string;
  description: string;
  onPress: () => void;
  theme: ReturnType<typeof useTheme>['theme'];
}

const NavigationRow: React.FC<NavigationRowProps> = ({
  icon: IconComponent,
  label,
  description,
  onPress,
  theme,
}) => (
  <Card
    variant="subtle"
    onPress={onPress}
    accessibilityLabel={label}
    accessibilityHint={`Navigate to ${label}`}
    style={styles.navRowCard}
  >
    <View style={styles.navRowContent}>
      <IconComponent size={20} color={theme.brand.accent} strokeWidth={2} />
      <View style={styles.navRowText}>
        <Text style={[styles.settingLabel, { color: theme.text.primary }]}>{label}</Text>
        <Text style={[styles.settingMeta, { color: theme.text.muted }]}>{description}</Text>
      </View>
      <ChevronRight size={18} color={theme.text.muted} strokeWidth={2} />
    </View>
  </Card>
);

/* ── ChangePasswordModal sub-component ── */

interface ChangePasswordModalProps {
  visible: boolean;
  currentPassword: string;
  newPassword: string;
  confirmNewPassword: string;
  error: string | null;
  isLoading: boolean;
  onCurrentPasswordChange: (v: string) => void;
  onNewPasswordChange: (v: string) => void;
  onConfirmNewPasswordChange: (v: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  theme: ReturnType<typeof useTheme>['theme'];
}

const ChangePasswordModal: React.FC<ChangePasswordModalProps> = ({
  visible,
  currentPassword,
  newPassword,
  confirmNewPassword,
  error,
  isLoading,
  onCurrentPasswordChange,
  onNewPasswordChange,
  onConfirmNewPasswordChange,
  onSubmit,
  onCancel,
  theme,
}) => {
  if (!visible) return null;

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        styles.modalBackdrop,
        { backgroundColor: theme.surface.overlay },
      ]}
    >
      <View
        style={[
          styles.modalDialog,
          elevation.level3,
          {
            backgroundColor: theme.surface.modal,
            borderColor: theme.border.subtle,
          },
        ]}
      >
        <Text style={[styles.modalTitle, { color: theme.text.primary }]}>
          {strings.settings.changePasswordTitle}
        </Text>
        <Text style={[styles.modalDescription, { color: theme.text.secondary }]}>
          {strings.settings.changePasswordDescription}
        </Text>

        <TextField
          label={strings.settings.currentPasswordLabel}
          value={currentPassword}
          onChangeText={onCurrentPasswordChange}
          placeholder={strings.settings.currentPasswordPlaceholder}
          isSecure
          accessibilityLabel={strings.settings.currentPasswordLabel}
          autoCapitalize="none"
        />

        <TextField
          label={strings.settings.newPasswordLabel}
          value={newPassword}
          onChangeText={onNewPasswordChange}
          placeholder={strings.settings.newPasswordPlaceholder}
          isSecure
          helperText={strings.settings.passwordRequirements}
          maxLength={PASSWORD_MAX_LENGTH}
          accessibilityLabel={strings.settings.newPasswordLabel}
          autoCapitalize="none"
        />

        <TextField
          label={strings.settings.confirmNewPasswordLabel}
          value={confirmNewPassword}
          onChangeText={onConfirmNewPasswordChange}
          placeholder={strings.settings.confirmNewPasswordPlaceholder}
          isSecure
          maxLength={PASSWORD_MAX_LENGTH}
          accessibilityLabel={strings.settings.confirmNewPasswordLabel}
          autoCapitalize="none"
        />

        {error && (
          <Text
            style={[styles.errorText, { color: theme.semantic.error.text }]}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
          >
            {error}
          </Text>
        )}

        <View style={styles.modalActions}>
          <Button
            label={strings.common.cancel}
            variant="outline"
            size="md"
            isDisabled={isLoading}
            onPress={onCancel}
            accessibilityLabel={strings.common.cancel}
            style={styles.modalActionButton}
          />
          <Button
            label={strings.settings.changePasswordSubmit}
            variant="primary"
            size="md"
            isLoading={isLoading}
            onPress={onSubmit}
            accessibilityLabel={strings.settings.changePasswordSubmit}
            style={styles.modalActionButton}
          />
        </View>
      </View>
    </View>
  );
};

/* ── TimeZonePickerModal sub-component ── */

interface TimeZonePickerModalProps {
  visible: boolean;
  currentTimeZone: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  error: string | null;
  isLoading: boolean;
  onSelect: (tz: string) => void;
  onCancel: () => void;
  theme: ReturnType<typeof useTheme>['theme'];
}

const TimeZonePickerModal: React.FC<TimeZonePickerModalProps> = ({
  visible,
  currentTimeZone,
  searchQuery,
  onSearchChange,
  error,
  isLoading,
  onSelect,
  onCancel,
  theme,
}) => {
  const allZones = useMemo(() => getAvailableTimeZones(), []);

  const filteredZones = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allZones;
    const matches = allZones.filter((z) => z.toLowerCase().includes(q));
    if (
      isValidIanaTimeZone(searchQuery.trim()) &&
      !matches.some((z) => z.toLowerCase() === q)
    ) {
      return [searchQuery.trim(), ...matches];
    }
    return matches;
  }, [allZones, searchQuery]);

  if (!visible) return null;

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        styles.modalBackdrop,
        { backgroundColor: theme.surface.overlay },
      ]}
    >
      <View
        style={[
          styles.modalDialog,
          elevation.level3,
          {
            backgroundColor: theme.surface.modal,
            borderColor: theme.border.subtle,
          },
        ]}
      >
        <Text style={[styles.modalTitle, { color: theme.text.primary }]}>
          {strings.settings.timeZoneTitle}
        </Text>
        <Text style={[styles.modalDescription, { color: theme.text.secondary }]}>
          {strings.settings.timeZoneDescription}
        </Text>

        <TextField
          label=""
          value={searchQuery}
          onChangeText={onSearchChange}
          placeholder={strings.settings.timeZoneSearchPlaceholder}
          leftIcon={<Search size={16} color={theme.text.muted} strokeWidth={2} />}
          accessibilityLabel="Search time zones"
          autoCapitalize="none"
          autoCorrect={false}
        />

        {error && (
          <Text
            style={[styles.errorText, { color: theme.semantic.error.text }]}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
          >
            {error}
          </Text>
        )}

        <ScrollView
          style={[styles.timeZoneList, { borderColor: theme.border.subtle }]}
          nestedScrollEnabled
          showsVerticalScrollIndicator
          keyboardShouldPersistTaps="handled"
        >
          {filteredZones.length === 0 ? (
            <View style={styles.emptyTimeZoneRow}>
              <Text style={[styles.emptyTimeZoneText, { color: theme.text.muted }]}>
                No time zones match "{searchQuery}"
              </Text>
            </View>
          ) : (
            filteredZones.map((zone) => {
              const isSelected = zone === currentTimeZone;
              return (
                <Pressable
                  key={zone}
                  onPress={() => onSelect(zone)}
                  disabled={isLoading}
                  accessibilityRole="button"
                  accessibilityLabel={zone}
                  accessibilityState={{ selected: isSelected }}
                  style={({ pressed }) => [
                    styles.timeZoneItem,
                    isSelected && {
                      backgroundColor: theme.brand.subtleBg,
                    },
                    pressed && {
                      backgroundColor: theme.surface.inset,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.timeZoneItemText,
                      {
                        color: isSelected ? theme.brand.accent : theme.text.primary,
                        fontWeight: isSelected ? '600' : '400',
                      },
                    ]}
                  >
                    {zone}
                  </Text>
                  {isSelected && (
                    <Check size={18} color={theme.brand.accent} strokeWidth={2} />
                  )}
                </Pressable>
              );
            })
          )}
        </ScrollView>

        <View style={styles.modalActions}>
          <Button
            label={strings.common.cancel}
            variant="outline"
            size="md"
            isDisabled={isLoading}
            onPress={onCancel}
            accessibilityLabel={strings.common.cancel}
            style={styles.modalActionButton}
          />
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing[4],
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  sectionCard: {
    marginBottom: spacing[4],
  },
  sectionTitle: {
    ...typography.headline,
    marginBottom: spacing[2],
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[2],
  },
  sectionDescription: {
    ...typography.body,
    marginBottom: spacing[3],
  },
  profileHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[3],
    gap: spacing[2],
  },
  profileInfoCol: {
    flex: 1,
  },
  profileName: {
    ...typography.headline,
    marginBottom: 2,
  },
  profileEmail: {
    ...typography.meta,
  },
  profileReadOnly: {
    marginTop: spacing[2],
    marginBottom: spacing[1],
  },
  profileReadOnlyNotice: {
    ...typography.meta,
    marginTop: spacing[2],
    fontStyle: 'italic',
  },
  detailLabel: {
    ...typography.caption,
    marginBottom: 2,
  },
  detailValue: {
    ...typography.bodyMedium,
  },
  settingRow: {
    paddingVertical: spacing[3],
  },
  settingRowWithAction: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing[3],
    gap: spacing[2],
  },
  settingRowInfo: {
    flex: 1,
    marginBottom: spacing[1],
  },
  settingLabel: {
    ...typography.bodyMedium,
  },
  settingMeta: {
    ...typography.meta,
    marginTop: 2,
  },
  settingValueText: {
    ...typography.body,
    marginTop: spacing[1],
  },
  timeZoneList: {
    maxHeight: 260,
    borderWidth: 1,
    borderRadius: radii.md,
    marginBottom: spacing[3],
  },
  timeZoneItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2] + 2,
    minHeight: MIN_TOUCH_TARGET,
  },
  timeZoneItemText: {
    ...typography.body,
    flex: 1,
  },
  emptyTimeZoneRow: {
    padding: spacing[4],
    alignItems: 'center',
  },
  emptyTimeZoneText: {
    ...typography.meta,
  },
  divider: {
    height: 1,
  },
  rowButton: {
    marginBottom: spacing[3],
  },
  navRowCard: {
    marginBottom: spacing[2],
    borderWidth: 0,
  },
  navRowContent: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  navRowText: {
    flex: 1,
  },
  bottomSpacer: {
    height: spacing[16],
  },
  // Password modal
  modalBackdrop: {
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing[4],
    zIndex: 50,
  },
  modalDialog: {
    width: '100%',
    maxWidth: 440,
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[6],
  },
  modalTitle: {
    ...typography.title2,
    marginBottom: spacing[2],
  },
  modalDescription: {
    ...typography.body,
    marginBottom: spacing[4],
  },
  errorText: {
    ...typography.caption,
    marginBottom: spacing[3],
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing[3],
    marginTop: spacing[2],
  },
  modalActionButton: {
    minWidth: 112,
    flexGrow: 1,
  },
});

