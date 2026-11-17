/**
 * Rota Mobile — Notification Settings Screen (Stage SET-3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, FR-128 to FR-135
 *
 * Notification category toggles (Shifts, Swaps, Billing) and quiet hours
 * configuration with overnight support and start ≠ end validation.
 */

import React, { useCallback, useState } from 'react';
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
import { Bell, Clock, Moon, Info } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useUserSettings, useUpdateUserSettings } from '../hooks/useSettings';
import { useAppStore } from '../state/appStore';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH, MIN_TOUCH_TARGET } from '../theme/spacing';
import { strings } from '../strings/en';
import { formatSettingsApiErrorMessage, type UpdateSettingsInput } from '../services/settingsApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Icon } from '../components/ui/Icon';
import { Button } from '../components/ui/Button';

// Simple time options for quiet hours (HH:mm)
const TIME_OPTIONS: string[] = [];
for (let h = 0; h < 24; h++) {
  for (let m = 0; m < 60; m += 30) {
    TIME_OPTIONS.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`);
  }
}

function formatTime12h(hhmm: string): string {
  const [hStr, mStr] = hhmm.split(':');
  const h = parseInt(hStr, 10);
  const m = mStr || '00';
  if (h === 0) return `12:${m} AM`;
  if (h < 12) return `${h}:${m} AM`;
  if (h === 12) return `12:${m} PM`;
  return `${h - 12}:${m} PM`;
}

export const NotificationSettingsScreen: React.FC = () => {
  const { goBack } = useAuth();
  const { theme } = useTheme();
  const showToast = useAppStore((s) => s.showToast);
  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();
  const [validationError, setValidationError] = useState<string | null>(null);

  // Picker state for time selection
  const [showStartPicker, setShowStartPicker] = useState(false);
  const [showEndPicker, setShowEndPicker] = useState(false);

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
      setShowStartPicker(false);
      setShowEndPicker(false);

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

  if (isLoading) {
    return (
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader title={strings.settings.notificationsTitle} onBack={goBack} />
        <View style={styles.loadingContainer}>
          <Text style={[styles.loadingText, { color: theme.text.muted }]}>
            {strings.settings.loading}
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (settingsQuery.isError) {
    return (
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
      >
        <ScreenHeader title={strings.settings.notificationsTitle} onBack={goBack} />
        <View style={styles.errorContainer}>
          <Text style={[styles.errorTitle, { color: theme.text.primary }]}>
            {strings.settings.errors.loadFailed}
          </Text>
          <Button
            label={strings.common.retry}
            variant="outline"
            size="md"
            onPress={() => void settingsQuery.refetch()}
            accessibilityLabel="Retry loading notification settings"
          />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader title={strings.settings.notificationsTitle} onBack={goBack} />

      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* ── Notification Categories ── */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Icon icon={Bell} size={18} color={theme.text.secondary} />
            <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
              {strings.settings.sectionNotifications}
            </Text>
          </View>
          <Text style={[styles.sectionDescription, { color: theme.text.secondary }]}>
            {strings.settings.notificationsDescription}
          </Text>

          <ToggleRow
            label={strings.settings.notifyShiftsTitle}
            description={strings.settings.notifyShiftsDescription}
            value={settings?.notify?.shifts?.enabled ?? true}
            onValueChange={(v) => handleToggleCategory('shifts', v)}
            theme={theme}
          />
          <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

          <ToggleRow
            label={strings.settings.notifySwapsTitle}
            description={strings.settings.notifySwapsDescription}
            value={settings?.notify?.swaps?.enabled ?? true}
            onValueChange={(v) => handleToggleCategory('swaps', v)}
            theme={theme}
          />
          <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

          <ToggleRow
            label={strings.settings.notifyBillingTitle}
            description={strings.settings.notifyBillingDescription}
            value={settings?.notify?.billing?.enabled ?? true}
            onValueChange={(v) => handleToggleCategory('billing', v)}
            theme={theme}
          />
        </Card>

        {/* ── Quiet Hours ── */}
        <Card style={styles.sectionCard}>
          <View style={styles.sectionHeaderRow}>
            <Icon icon={Moon} size={18} color={theme.text.secondary} />
            <Text style={[styles.sectionTitle, { color: theme.text.primary }]}>
              {strings.settings.quietHoursTitle}
            </Text>
          </View>
          <Text style={[styles.sectionDescription, { color: theme.text.secondary }]}>
            {strings.settings.quietHoursDescription}
          </Text>

          <ToggleRow
            label={strings.settings.quietHoursToggle}
            description=""
            value={settings?.quietHours?.enabled ?? false}
            onValueChange={handleToggleQuietHours}
            theme={theme}
          />

          {settings?.quietHours?.enabled && (
            <>
              <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

              <View style={styles.timeRow}>
                <View style={styles.timeCol}>
                  <Text style={[styles.timeLabel, { color: theme.text.secondary }]}>
                    {strings.settings.quietHoursStartLabel}
                  </Text>
                  <Pressable
                    onPress={() => {
                      setShowStartPicker(!showStartPicker);
                      setShowEndPicker(false);
                    }}
                    style={[
                      styles.timePicker,
                      {
                        backgroundColor: theme.surface.inset,
                        borderColor: theme.border.default,
                      },
                    ]}
                    accessibilityLabel={`Quiet hours start time: ${settings.quietHours.start}`}
                    accessibilityRole="button"
                  >
                    <Clock size={16} color={theme.text.muted} strokeWidth={2} />
                    <Text style={[styles.timeValue, { color: theme.text.primary }]}>
                      {formatTime12h(settings.quietHours.start)}
                    </Text>
                  </Pressable>
                </View>
                <View style={styles.timeCol}>
                  <Text style={[styles.timeLabel, { color: theme.text.secondary }]}>
                    {strings.settings.quietHoursEndLabel}
                  </Text>
                  <Pressable
                    onPress={() => {
                      setShowEndPicker(!showEndPicker);
                      setShowStartPicker(false);
                    }}
                    style={[
                      styles.timePicker,
                      {
                        backgroundColor: theme.surface.inset,
                        borderColor: theme.border.default,
                      },
                    ]}
                    accessibilityLabel={`Quiet hours end time: ${settings.quietHours.end}`}
                    accessibilityRole="button"
                  >
                    <Clock size={16} color={theme.text.muted} strokeWidth={2} />
                    <Text style={[styles.timeValue, { color: theme.text.primary }]}>
                      {formatTime12h(settings.quietHours.end)}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {showStartPicker && (
                <TimePickerGrid
                  options={TIME_OPTIONS}
                  selected={settings.quietHours.start}
                  onSelect={(v) => handleChangeQuietHourTime('start', v)}
                  theme={theme}
                />
              )}

              {showEndPicker && (
                <TimePickerGrid
                  options={TIME_OPTIONS}
                  selected={settings.quietHours.end}
                  onSelect={(v) => handleChangeQuietHourTime('end', v)}
                  theme={theme}
                />
              )}

              {validationError && (
                <Text
                  style={[styles.validationError, { color: theme.semantic.error.text }]}
                  accessibilityLiveRegion="polite"
                  accessibilityRole="alert"
                >
                  {validationError}
                </Text>
              )}

              <View
                style={[
                  styles.overnightNotice,
                  {
                    backgroundColor: theme.semantic.info.bg,
                    borderColor: theme.semantic.info.border,
                  },
                ]}
              >
                <Info size={14} color={theme.semantic.info.text} strokeWidth={2} />
                <Text style={[styles.overnightNoticeText, { color: theme.semantic.info.text }]}>
                  {strings.settings.quietHoursOvernightNotice}
                </Text>
              </View>
            </>
          )}
        </Card>

        <View style={styles.bottomSpacer} />
      </ScrollView>
    </SafeAreaView>
  );
};

/* ── ToggleRow sub-component ── */

interface ToggleRowProps {
  label: string;
  description: string;
  value: boolean;
  onValueChange: (newValue: boolean) => void;
  theme: ReturnType<typeof useTheme>['theme'];
}

const ToggleRow: React.FC<ToggleRowProps> = ({
  label,
  description,
  value,
  onValueChange,
  theme,
}) => (
  <View style={styles.toggleRow}>
    <View style={styles.toggleRowInfo}>
      <Text style={[styles.toggleLabel, { color: theme.text.primary }]}>{label}</Text>
      {description ? (
        <Text style={[styles.toggleDescription, { color: theme.text.muted }]}>
          {description}
        </Text>
      ) : null}
    </View>
    <Switch
      value={value}
      onValueChange={onValueChange}
      trackColor={{ false: theme.border.subtle, true: theme.brand.accent }}
      thumbColor={Platform.OS === 'android' ? (value ? theme.brand.accent : theme.surface.card) : undefined}
      ios_backgroundColor={theme.border.subtle}
      accessibilityLabel={label}
      accessibilityRole="switch"
    />
  </View>
);

/* ── TimePickerGrid sub-component ── */

interface TimePickerGridProps {
  options: string[];
  selected: string;
  onSelect: (value: string) => void;
  theme: ReturnType<typeof useTheme>['theme'];
}

const TimePickerGrid: React.FC<TimePickerGridProps> = ({
  options,
  selected,
  onSelect,
  theme,
}) => (
  <ScrollView
    style={[styles.timeGrid, { borderColor: theme.border.subtle }]}
    nestedScrollEnabled
    showsVerticalScrollIndicator
  >
    <View style={styles.timeGridInner}>
      {options.map((opt) => {
        const isSelected = opt === selected;
        return (
          <Pressable
            key={opt}
            onPress={() => onSelect(opt)}
            accessibilityRole="button"
            accessibilityLabel={formatTime12h(opt)}
            accessibilityState={{ selected: isSelected }}
            style={[
              styles.timeGridItem,
              {
                backgroundColor: isSelected ? theme.brand.subtleBg : 'transparent',
                borderColor: isSelected ? theme.brand.subtleBorder : 'transparent',
              },
            ]}
          >
            <Text
              style={[
                styles.timeGridItemText,
                {
                  color: isSelected ? theme.brand.subtleText : theme.text.primary,
                  fontWeight: isSelected ? '600' : '400',
                },
              ]}
            >
              {formatTime12h(opt)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  </ScrollView>
);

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
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing[4],
  },
  loadingText: {
    ...typography.body,
  },
  errorContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing[4],
    gap: spacing[4],
  },
  errorTitle: {
    ...typography.headline,
    textAlign: 'center',
  },
  sectionCard: {
    marginBottom: spacing[4],
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginBottom: spacing[2],
  },
  sectionTitle: {
    ...typography.headline,
  },
  sectionDescription: {
    ...typography.body,
    marginBottom: spacing[3],
  },
  divider: {
    height: 1,
    marginVertical: spacing[2],
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing[3],
    minHeight: MIN_TOUCH_TARGET,
    gap: spacing[3],
  },
  toggleRowInfo: {
    flex: 1,
  },
  toggleLabel: {
    ...typography.bodyMedium,
  },
  toggleDescription: {
    ...typography.meta,
    marginTop: 2,
  },
  timeRow: {
    flexDirection: 'row',
    gap: spacing[3],
    marginTop: spacing[2],
  },
  timeCol: {
    flex: 1,
  },
  timeLabel: {
    ...typography.caption,
    marginBottom: spacing[1],
  },
  timePicker: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.md,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  timeValue: {
    ...typography.bodyMedium,
  },
  timeGrid: {
    maxHeight: 200,
    borderWidth: 1,
    borderRadius: radii.md,
    marginTop: spacing[2],
  },
  timeGridInner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: spacing[2],
    gap: spacing[1],
  },
  timeGridItem: {
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.sm,
    borderWidth: 1,
    minWidth: 80,
    alignItems: 'center',
  },
  timeGridItemText: {
    ...typography.caption,
  },
  validationError: {
    ...typography.caption,
    marginTop: spacing[2],
  },
  overnightNotice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[3],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.md,
    borderWidth: 1,
  },
  overnightNoticeText: {
    ...typography.meta,
    flex: 1,
  },
  bottomSpacer: {
    height: spacing[16],
  },
});

