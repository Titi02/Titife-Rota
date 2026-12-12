/**
 * Rota Mobile, Notification Settings Screen (redesign: design-reference NotificationSettings)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, FR-128 to FR-135
 *
 * Notification category switches (Shifts, Swaps, Billing) and quiet hours with 30-minute
 * steppers, overnight support and start-not-equal-to-end validation. Each change saves
 * immediately through useUpdateUserSettings, as before.
 */

import React, { useCallback, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Globe, Moon } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useTeamWriteAccess } from '../hooks/useTeamWriteAccess';
import { useFocusRefetch } from '../hooks/useFocusRefetch';
import { useUserSettings, useUpdateUserSettings } from '../hooks/useSettings';
import { useAppStore } from '../state/appStore';
import { isOwnerRole } from '../utils/roles';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH, MIN_TOUCH_TARGET } from '../theme/spacing';
import { strings } from '../strings/en';
import { formatSettingsApiErrorMessage, type UpdateSettingsInput } from '../services/settingsApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { ListGroup, SectionLabel } from '../components/ui/ListGroup';
import { SwitchRow } from '../components/ui/SwitchRow';
import { IconTile } from '../components/ui/IconTile';
import { TimeStepper } from '../components/ui/TimeStepper';

const STEP_MINUTES = 30;

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((part) => parseInt(part, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

function toHHmm(minutes: number): string {
  const wrapped = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`;
}

/** Next 30-minute step in either direction, hopping over the other bound so start never equals end. */
function stepTime(value: string, direction: 1 | -1, other: string): string {
  let next = toMinutes(value) + direction * STEP_MINUTES;
  if (toHHmm(next) === other) next += direction * STEP_MINUTES;
  return toHHmm(next);
}

export const NotificationSettingsScreen: React.FC = () => {
  const { goBack, activeTeam, teams } = useAuth();
  const { theme } = useTheme();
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
  const showToast = useAppStore((s) => s.showToast);
  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();
  const [validationError, setValidationError] = useState<string | null>(null);
  // PRD FR-114 / FR-115 / AR-23: Billing notifications go to workspace Owners only.
  const canManageBillingAlerts =
    isOwnerRole(effectiveRole) ||
    teams.some((t) => t.teamId !== activeTeam?.teamId && isOwnerRole(t.role));


  const settings = settingsQuery.data;
  const isLoading = settingsQuery.isLoading;

  const handleToggleCategory = useCallback(
    (category: 'shifts' | 'swaps' | 'billing', newValue: boolean) => {
      setValidationError(null);
      updateSettings.mutate(
        { notify: { [category]: newValue } },
        {
          onError: (err) => {
            showToast({ type: 'error', message: formatSettingsApiErrorMessage(err) });
          },
        },
      );
    },
    [updateSettings, showToast],
  );

  const handleToggleQuietHours = useCallback(
    (enabled: boolean) => {
      setValidationError(null);
      updateSettings.mutate(
        { quietHours: { enabled } },
        {
          onError: (err) => {
            showToast({ type: 'error', message: formatSettingsApiErrorMessage(err) });
          },
        },
      );
    },
    [updateSettings, showToast],
  );

  const handleChangeQuietHourTime = useCallback(
    (field: 'start' | 'end', value: string) => {
      setValidationError(null);

      const currentStart = settings?.quietHours?.start ?? '22:00';
      const currentEnd = settings?.quietHours?.end ?? '07:00';
      const newStart = field === 'start' ? value : currentStart;
      const newEnd = field === 'end' ? value : currentEnd;

      if (newStart === newEnd) {
        setValidationError(strings.settings.errors.quietHoursInvalid);
        return;
      }

      updateSettings.mutate(
        { quietHours: { start: newStart, end: newEnd } },
        {
          onError: (err) => {
            setValidationError(formatSettingsApiErrorMessage(err));
          },
        },
      );
    },
    [settings, updateSettings],
  );

  const header = (
    <ScreenHeader
      title={strings.settings.notificationsTitle}
      subtitle={strings.settings.notificationsDescription}
      onBack={goBack}
      includeTopInset={false}
    />
  );

  if (isLoading) {
    return (
      <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}>
        {header}
        <View style={styles.centerState}>
          <Text style={[styles.stateText, { color: theme.text.muted }]}>{strings.settings.loading}</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (settingsQuery.isError) {
    return (
      <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}>
        {header}
        <View style={styles.centerState}>
          <Text style={[styles.errorTitle, { color: theme.text.primary }]}>{strings.settings.errors.loadFailed}</Text>
          <Button
            label={strings.common.retry}
            variant="outline"
            size="md"
            onPress={() => void settingsQuery.refetch()}
            accessibilityLabel={strings.settings.retryNotifications}
          />
        </View>
      </SafeAreaView>
    );
  }

  const quietEnabled = settings?.quietHours?.enabled ?? false;
  const quietStart = settings?.quietHours?.start ?? '22:00';
  const quietEnd = settings?.quietHours?.end ?? '07:00';
  const timeZone = settings?.timeZone?.value;

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}>
      {header}
      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Categories */}
        <ListGroup label={strings.settings.notifySectionLabel}>
          <SwitchRow
            title={strings.settings.notifyShiftsTitle}
            subtitle={strings.settings.notifyShiftsDescription}
            value={settings?.notify?.shifts?.enabled ?? true}
            onValueChange={(v) => handleToggleCategory('shifts', v)}
          />
          <SwitchRow
            title={strings.settings.notifySwapsTitle}
            subtitle={strings.settings.notifySwapsDescription}
            value={settings?.notify?.swaps?.enabled ?? true}
            onValueChange={(v) => handleToggleCategory('swaps', v)}
          />
          {canManageBillingAlerts ? (
            <SwitchRow
              title={strings.settings.notifyBillingTitle}
              subtitle={strings.settings.notifyBillingDescription}
              value={settings?.notify?.billing?.enabled ?? true}
              onValueChange={(v) => handleToggleCategory('billing', v)}
            />
          ) : null}
        </ListGroup>

        {/* Quiet hours */}
        <View style={styles.section}>
          <SectionLabel label={strings.settings.quietHoursTitle} />
          <Card style={styles.quietCard}>
            <SwitchRow
              title={strings.settings.quietHoursToggle}
              subtitle={quietEnabled ? strings.settings.quietHoursOn(quietStart, quietEnd) : strings.settings.quietHoursOff}
              leading={<IconTile icon={Moon} accent="purple" />}
              value={quietEnabled}
              onValueChange={handleToggleQuietHours}
              accessibilityHint={strings.settings.quietHoursDescription}
              style={styles.quietToggle}
            />

            <View
              style={[styles.times, !quietEnabled && styles.timesDisabled]}
              pointerEvents={quietEnabled ? 'auto' : 'none'}
              accessibilityElementsHidden={!quietEnabled}
              importantForAccessibility={quietEnabled ? 'auto' : 'no-hide-descendants'}
            >
              <View style={styles.timeGrid}>
                <TimeStepper
                  label={strings.settings.quietHoursStartLabel}
                  groupLabel={strings.settings.quietHoursStartGroup}
                  earlierLabel={strings.settings.quietHoursEarlier(strings.settings.quietHoursStartLabel)}
                  laterLabel={strings.settings.quietHoursLater(strings.settings.quietHoursStartLabel)}
                  value={quietStart}
                  onEarlier={() => handleChangeQuietHourTime('start', stepTime(quietStart, -1, quietEnd))}
                  onLater={() => handleChangeQuietHourTime('start', stepTime(quietStart, 1, quietEnd))}
                />
                <TimeStepper
                  label={strings.settings.quietHoursEndLabel}
                  groupLabel={strings.settings.quietHoursEndGroup}
                  earlierLabel={strings.settings.quietHoursEarlier(strings.settings.quietHoursEndLabel)}
                  laterLabel={strings.settings.quietHoursLater(strings.settings.quietHoursEndLabel)}
                  value={quietEnd}
                  onEarlier={() => handleChangeQuietHourTime('end', stepTime(quietEnd, -1, quietStart))}
                  onLater={() => handleChangeQuietHourTime('end', stepTime(quietEnd, 1, quietStart))}
                />
              </View>

              {validationError ? (
                <Text
                  style={[styles.validationError, { color: theme.semantic.error.text }]}
                  accessibilityLiveRegion="polite"
                  accessibilityRole="alert"
                >
                  {validationError}
                </Text>
              ) : null}

              <View style={styles.metaRow}>
                {timeZone ? (
                  <View style={[styles.zonePill, { backgroundColor: theme.accents.blue.bg }]}>
                    <Globe size={13} color={theme.accents.blue.fg} strokeWidth={2} />
                    <Text style={[styles.zoneText, { color: theme.accents.blue.fg }]}>{timeZone}</Text>
                  </View>
                ) : null}
                <Text style={[styles.overnight, { color: theme.text.muted }]}>
                  {strings.settings.quietHoursOvernightNotice}
                </Text>
              </View>
            </View>
          </Card>
        </View>

        {/* System Settings Link */}
        <View style={styles.section}>
          <SectionLabel label="System Permissions" />
          <Card style={styles.quietCard}>
            <Text style={[styles.stateText, { color: theme.text.secondary }]}>
              Manage system-level push notifications, alert styles, and badges in your device settings.
            </Text>
            <Button
              label="Open Device Settings"
              variant="outline"
              size="md"
              onPress={() => {
                void Linking.openSettings().catch(() => {});
              }}
              accessibilityLabel="Open device notification settings"
            />
          </Card>
        </View>
      </ScrollView>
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
    paddingHorizontal: spacing[5],
    paddingTop: spacing[2],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
  centerState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing[4],
    padding: spacing[6],
  },
  stateText: {
    ...typography.body,
  },
  errorTitle: {
    ...typography.cardTitle,
    textAlign: 'center',
  },
  section: {
    gap: spacing[2],
  },
  quietCard: {
    padding: 14,
    gap: 14,
  },
  quietToggle: {
    paddingHorizontal: 0,
    paddingVertical: 0,
    minHeight: MIN_TOUCH_TARGET,
    backgroundColor: 'transparent',
  },
  times: {
    gap: spacing[3],
  },
  timesDisabled: {
    opacity: 0.45,
  },
  timeGrid: {
    flexDirection: 'row',
    gap: spacing[3],
  },
  validationError: {
    ...typography.meta,
  },
  metaRow: {
    gap: spacing[2],
  },
  zonePill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  zoneText: {
    ...typography.badgeLg,
  },
  overnight: {
    ...typography.meta,
  },
});
