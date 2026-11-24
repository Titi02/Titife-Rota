/**
 * Rota Mobile, Time Zone Screen (redesign: design-reference TimeZone)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9; REDESIGN_HANDOFF.md section 7 row 26
 *
 * Pushed screen (route `time_zone`) that replaces the time zone modal that used to live inside
 * SettingsScreen. Same data and rules: the list comes from getAvailableTimeZones(), a typed valid
 * IANA zone that is not in the list can still be chosen, isValidIanaTimeZone() guards the save,
 * and the change is saved through useUpdateUserSettings. As designed, tapping a row selects it and
 * "Save time zone" saves it.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { Clock, Search, X } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useUserSettings, useUpdateUserSettings } from '../hooks/useSettings';
import { useNetworkStatus } from '../hooks/useNetworkStatus';
import { useAppStore } from '../state/appStore';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import {
  formatSettingsApiErrorMessage,
  getAvailableTimeZones,
  isValidIanaTimeZone,
} from '../services/settingsApi';
import {
  formatCurrentTimeInZone,
  getTimeZoneCityLabel,
  getTimeZoneOffsetLabel,
} from '../utils/dateUtils';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { ErrorBanner } from '../components/ui/ErrorBanner';
import { OfflineBanner } from '../components/ui/OfflineBanner';
import { EmptyState } from '../components/ui/EmptyState';
import { IconTile } from '../components/ui/IconTile';
import { ListGroupItemFrame, SectionLabel } from '../components/ui/ListGroup';
import { RadioRow } from '../components/ui/RadioCard';
import { TextField } from '../components/ui/TextField';
import { SelectedZoneSummary } from '../components/ui/SelectedZoneSummary';

export const TimeZoneScreen: React.FC = () => {
  const { goBack } = useAuth();
  const { theme } = useTheme();
  const { isOffline } = useNetworkStatus();
  const showToast = useAppStore((s) => s.showToast);
  const settingsQuery = useUserSettings();
  const updateSettings = useUpdateUserSettings();

  const savedZone = settingsQuery.data?.timeZone?.value ?? 'UTC';
  const [pickedZone, setPickedZone] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [timeZoneError, setTimeZoneError] = useState<string | null>(null);

  const selectedZone = pickedZone ?? savedZone;
  const isDirty = selectedZone !== savedZone;

  const allZones = useMemo(() => getAvailableTimeZones(), []);
  const filteredZones = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return allZones;
    const matches = allZones.filter((z) => z.toLowerCase().includes(q));
    if (isValidIanaTimeZone(searchQuery.trim()) && !matches.some((z) => z.toLowerCase() === q)) {
      return [searchQuery.trim(), ...matches];
    }
    return matches;
  }, [allZones, searchQuery]);

  const handleSave = useCallback(async () => {
    setTimeZoneError(null);
    const cleaned = selectedZone.trim();
    if (!isValidIanaTimeZone(cleaned)) {
      setTimeZoneError(strings.settings.errors.invalidTimeZone);
      return;
    }
    try {
      await updateSettings.mutateAsync({ timeZone: cleaned });
      setPickedZone(null);
      showToast({ type: 'success', message: strings.settings.timeZoneSavedToast });
    } catch (err: unknown) {
      setTimeZoneError(formatSettingsApiErrorMessage(err));
    }
  }, [selectedZone, updateSettings, showToast]);

  const renderZone = useCallback(
    ({ item: zone, index }: { item: string; index: number }) => {
      const isLast = index === filteredZones.length - 1;
      const offset = getTimeZoneOffsetLabel(zone);
      return (
        <ListGroupItemFrame isFirst={index === 0} isLast={isLast}>
          <RadioRow
            title={getTimeZoneCityLabel(zone)}
            subtitle={offset ? `${zone}, ${offset}` : zone}
            selected={zone === selectedZone}
            onPress={() => {
              setTimeZoneError(null);
              setPickedZone(zone);
            }}
            showDivider={!isLast}
          />
        </ListGroupItemFrame>
      );
    },
    [filteredZones.length, selectedZone]
  );

  const listHeader = (
    <View style={styles.headerBlock}>
      {isOffline ? <OfflineBanner /> : null}
      {timeZoneError ? <ErrorBanner message={timeZoneError} onDismiss={() => setTimeZoneError(null)} /> : null}

      <SelectedZoneSummary
        label={strings.settings.timeZoneSelectedLabel}
        zone={selectedZone}
        detail={[getTimeZoneCityLabel(selectedZone), getTimeZoneOffsetLabel(selectedZone)].filter(Boolean).join(', ')}
        time={formatCurrentTimeInZone(selectedZone)}
        leading={<IconTile icon={Clock} accent="green" appearance="solid" size={48} />}
        accessibilityLabel={strings.settings.timeZoneSelectedA11y(
          selectedZone,
          getTimeZoneOffsetLabel(selectedZone),
          formatCurrentTimeInZone(selectedZone)
        )}
      />

      <TextField
        label=""
        value={searchQuery}
        onChangeText={setSearchQuery}
        placeholder={strings.settings.timeZoneSearchPlaceholder}
        accessibilityLabel={strings.settings.timeZoneSearchA11y}
        autoCapitalize="none"
        autoCorrect={false}
        leftIcon={<Search size={20} color={theme.text.muted} strokeWidth={1.9} />}
        rightAccessory={
          searchQuery.length > 0 ? (
            <Pressable
              onPress={() => setSearchQuery('')}
              accessibilityRole="button"
              accessibilityLabel={strings.team.clearSearchLabel}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={styles.clearButton}
            >
              <X size={18} color={theme.text.secondary} strokeWidth={2} />
            </Pressable>
          ) : undefined
        }
      />

      <SectionLabel
        label={searchQuery.trim() ? strings.settings.timeZoneResultsLabel : strings.settings.timeZoneAllLabel}
      />
    </View>
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}>
      <ScreenHeader
        title={strings.settings.timeZoneTitle}
        subtitle={strings.settings.timeZoneScreenSubtitle}
        onBack={goBack}
        backLabel={strings.settings.screenTitle.toLowerCase()}
      />
      <View style={styles.body}>
        <FlashList
          data={filteredZones}
          keyExtractor={(zone) => zone}
          extraData={selectedZone}
          renderItem={renderZone}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={
            <Card variant="outlined">
              <EmptyState tone="none" variant="plain" title={strings.settings.timeZoneNoResults} message="" />
            </Card>
          }
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        />
        <View style={styles.footer}>
          <Button
            label={strings.settings.timeZoneSave}
            variant="primary"
            size="lg"
            isDisabled={!isDirty}
            isLoading={updateSettings.isPending}
            onPress={() => void handleSave()}
            accessibilityLabel={strings.settings.timeZoneSave}
          />
        </View>
      </View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  body: {
    flex: 1,
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  listContent: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[2],
    paddingBottom: spacing[6],
  },
  headerBlock: {
    gap: spacing[4],
    paddingBottom: spacing[2],
  },
  footer: {
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[3],
    paddingBottom: spacing[3],
  },
  clearButton: {
    minWidth: spacing[8],
    minHeight: spacing[8],
    justifyContent: 'center',
    alignItems: 'center',
  },
});
