/**
 * Rota Mobile, Settings Screen (redesign: design-reference Settings)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, 10.2, 11.2, FR-128 to FR-139
 *
 * Profile card, workspace row, theme control, grouped rows (Preferences, Security, and the
 * Owner-only Workspace group for billing), and sign out. Change password, Time zone and Language
 * are pushed screens (change_password, time_zone, language).
 */

import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFloatingTabBarInset } from '../components/ui/BottomTabBar';
import {
  Bell,
  CreditCard,
  Globe,
  Info,
  Languages,
  Lock,
  LogOut,
  Smartphone,
} from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFocusRefetch } from '../hooks/useFocusRefetch';
import { useAppStore } from '../state/appStore';
import {
  formatAppBuildAccessibilityLabel,
  formatAppBuildSubtitle,
  resolveAppBuildIdentity,
} from '../utils/appBuildIdentity';
import { formatRoleLabel, isOwnerRole } from '../utils/roles';
import { useTheme, toBackendTheme, type ThemePreference } from '../theme/ThemeContext';
import { useUserSettings, useUpdateUserSettings } from '../hooks/useSettings';
import { typography } from '../theme/typography';
import { spacing, layout, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { SegmentedControl, type SegmentOption } from '../components/ui/SegmentedControl';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { IconTile } from '../components/ui/IconTile';
import { ListGroup, ListRow, SectionLabel } from '../components/ui/ListGroup';
import { ProfileSummaryCard } from '../components/ui/ProfileSummaryCard';
import { RotaLogoTile } from '../components/ui/RotaMark';

const THEME_OPTIONS: SegmentOption<'light' | 'dark' | 'system'>[] = [
  { value: 'light', label: strings.settings.themeLight },
  { value: 'dark', label: strings.settings.themeDark },
  { value: 'system', label: strings.settings.themeSystem },
];

const THEME_DESCRIPTIONS: Record<'light' | 'dark' | 'system', string> = {
  light: strings.settings.themeDescription,
  dark: strings.settings.themeDarkDescription,
  system: strings.settings.themeSystemDescription,
};

export const SettingsScreen: React.FC = () => {
  const tabBarInset = useFloatingTabBarInset();
  const { user, activeTeam, logout, logoutAllDevices, navigateTo } = useAuth();
  const { theme, themePreference, setThemePreference } = useTheme();
  const { isOffline } = useNetworkStatus();
  const { effectiveRole, teamDetailsQuery } = useTeamWriteAccess();
  useFocusRefetch(
    () => {
      if (activeTeam?.teamId) {
        void teamDetailsQuery.refetch();
      }
    },
    { enabled: Boolean(activeTeam?.teamId), isOffline }
  );
  const dismissedBannerTeamId = useAppStore((s) => s.dismissedSubscriptionBannerTeamId);
  const isDismissedNoSub =
    Boolean(activeTeam?.teamId) &&
    activeTeam?.status === 'no_subscription' &&
    dismissedBannerTeamId === activeTeam?.teamId;
  const hasTopBanner = Boolean(
    activeTeam?.status && activeTeam.status !== 'active' && !isDismissedNoSub
  );
  const isOwner = isOwnerRole(effectiveRole);
  const buildIdentity = resolveAppBuildIdentity();

  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();

  // Sign-out sheets
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showLogoutAllConfirm, setShowLogoutAllConfirm] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const handleConfirmLogout = useCallback(async () => {
    setIsLoggingOut(true);
    try {
      await logout();
    } finally {
      setIsLoggingOut(false);
      setShowLogoutConfirm(false);
    }
  }, [logout]);

  const handleConfirmLogoutAll = useCallback(async () => {
    setIsLoggingOut(true);
    try {
      await logoutAllDevices();
    } finally {
      setIsLoggingOut(false);
      setShowLogoutAllConfirm(false);
    }
  }, [logoutAllDevices]);

  const handleThemeChange = useCallback(
    (value: 'light' | 'dark' | 'system') => {
      setThemePreference(value as ThemePreference);
      updateSettings.mutate({ theme: toBackendTheme(value as ThemePreference) });
    },
    [setThemePreference, updateSettings],
  );

  const timeZoneDisplay = settingsQuery.data?.timeZone?.value ?? 'UTC';
  const roleLabel = formatRoleLabel(effectiveRole || 'Staff');
  const teamName = activeTeam?.teamName || strings.settings.workspaceLabel;

  return (
    <SafeAreaView
      edges={hasTopBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: tabBarInset }]}
        showsVerticalScrollIndicator={false}
      >
        <ScreenHeader
          title={strings.settings.screenTitle}
          subtitle={strings.settings.screenSubtitle}
          style={styles.flushHeader}
        />

        {/* Profile */}
        <ProfileSummaryCard
          name={user?.displayName || strings.settings.profileNameFallback}
          email={user?.email}
          roleLabel={roleLabel}
          footer={
            !user?.emailVerified ? (
              <Button
                label={strings.settings.verifyEmailAction}
                variant="secondary"
                size="sm"
                onPress={() => navigateTo('email_verification')}
                accessibilityLabel={strings.settings.verifyEmailAction}
                style={styles.verifyButton}
              />
            ) : undefined
          }
        >
          {!user?.emailVerified ? (
            <StatusBadge label={strings.settings.emailUnverifiedBadge} variant="warning" />
          ) : null}
        </ProfileSummaryCard>

        {/* Workspace (display only: the app has no team switch action) */}
        <ListGroup accessibilityLabel={strings.settings.workspaceA11y(teamName, roleLabel)}>
          <ListRow
            title={teamName}
            subtitle={strings.settings.workspaceLabel}
            leading={<RotaLogoTile size={40} />}
            accessibilityLabel={strings.settings.workspaceA11y(teamName, roleLabel)}
          />
        </ListGroup>

        {/* Appearance */}
        <View style={styles.section}>
          <SectionLabel label={strings.settings.sectionAppearance} />
          <Card variant="outlined" style={styles.themeCard}>
            <View style={styles.themeText}>
              <Text style={[styles.themeTitle, { color: theme.text.primary }]}>{strings.settings.themeTitle}</Text>
              <Text style={[styles.themeDescription, { color: theme.text.muted }]} accessibilityLiveRegion="polite">
                {THEME_DESCRIPTIONS[themePreference]}
              </Text>
            </View>
            <SegmentedControl
              options={THEME_OPTIONS}
              value={themePreference}
              onChange={handleThemeChange}
              accessibilityLabel={strings.settings.themeA11y}
              semantics="radio"
            />
          </Card>
        </View>

        {/* Preferences */}
        <ListGroup label={strings.settings.sectionPreferences}>
          <ListRow
            title={strings.settings.notificationsTitle}
            subtitle={strings.settings.notificationsRowSubtitle}
            leading={<IconTile icon={Bell} accent="amberAlt" />}
            onPress={() => navigateTo('notification_settings')}
          />
          <ListRow
            title={strings.settings.timeZoneTitle}
            subtitle={timeZoneDisplay}
            leading={<IconTile icon={Globe} accent="blue" />}
            onPress={() => navigateTo('time_zone')}
            accessibilityLabel={strings.settings.timeZoneChangeA11y(timeZoneDisplay)}
          />
          <ListRow
            title={strings.settings.languageTitle}
            subtitle={strings.settings.languageEnglish}
            leading={<IconTile icon={Languages} accent="purple" />}
            onPress={() => navigateTo('language')}
          />
        </ListGroup>

        {/* Security */}
        <ListGroup label={strings.settings.sectionSecurity}>
          <ListRow
            title={strings.settings.changePasswordTitle}
            subtitle={strings.settings.changePasswordRowSubtitle}
            leading={<IconTile icon={Lock} accent="green" />}
            onPress={() => navigateTo('change_password')}
          />
          <ListRow
            title={strings.settings.devicesTitle}
            subtitle={strings.settings.devicesRowSubtitle}
            leading={<IconTile icon={Smartphone} accent="green" />}
            onPress={() => navigateTo('device_manager')}
          />
          <ListRow
            title={strings.settings.signOutAllAction}
            leading={<IconTile icon={LogOut} accent="red" />}
            titleColor={theme.semantic.error.text}
            onPress={() => setShowLogoutAllConfirm(true)}
            trailing="none"
            accessibilityLabel={strings.settings.signOutAllA11y}
          />
        </ListGroup>

        {/* Workspace billing (Owner only, unchanged rule) */}
        {isOwner ? (
          <ListGroup label={strings.settings.sectionWorkspace}>
            <ListRow
              title={strings.settings.billingRowTitle}
              subtitle={strings.settings.billingRowSubtitle}
              leading={<IconTile icon={CreditCard} accent="red" />}
              accessory={<StatusBadge label={strings.settings.ownerOnlyTag} variant="brand" />}
              onPress={() => navigateTo('billing')}
            />
          </ListGroup>
        ) : null}

        {/* About & Build Identification */}
        <ListGroup label="About">
          <ListRow
            title="Rota"
            subtitle={formatAppBuildSubtitle(buildIdentity)}
            leading={<IconTile icon={Info} accent="blue" />}
            trailing="none"
            accessibilityLabel={formatAppBuildAccessibilityLabel(buildIdentity)}
          />
        </ListGroup>

        <Button
          label={strings.settings.signOutAction}
          variant="dangerOutline"
          size="lg"
          onPress={() => setShowLogoutConfirm(true)}
          leftIcon={<LogOut size={18} color={theme.semantic.error.text} strokeWidth={2} />}
          accessibilityLabel={strings.settings.signOutA11y}
        />
      </ScrollView>

      <ConfirmModal
        visible={showLogoutConfirm}
        title={strings.auth.logoutConfirmTitle}
        message={strings.auth.logoutConfirmMessage}
        confirmLabel={strings.settings.signOutAction}
        variant="destructive"
        icon={LogOut}
        isLoading={isLoggingOut}
        onConfirm={() => void handleConfirmLogout()}
        onCancel={() => setShowLogoutConfirm(false)}
      />

      <ConfirmModal
        visible={showLogoutAllConfirm}
        title={strings.auth.logoutAllConfirmTitle}
        message={strings.auth.logoutAllConfirmMessage}
        confirmLabel={strings.settings.signOutAllAction}
        variant="destructive"
        icon={LogOut}
        isLoading={isLoggingOut}
        onConfirm={() => void handleConfirmLogoutAll()}
        onCancel={() => setShowLogoutAllConfirm(false)}
      />

    </SafeAreaView>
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
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    gap: 18,
  },
  flushHeader: {
    paddingHorizontal: 0,
    paddingBottom: 0,
  },
  verifyButton: {
    alignSelf: 'flex-start',
  },
  section: {
    gap: spacing[2],
  },
  themeCard: {
    padding: 14,
    gap: spacing[3],
  },
  themeText: {
    gap: 2,
  },
  themeTitle: {
    ...typography.cardTitle,
  },
  themeDescription: {
    ...typography.meta,
  },
});
