/**
 * Rota Mobile, Device Manager Screen (redesign: design-reference DeviceManager)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, FR-136, FR-137
 *
 * Mint "This device" card, the device details (platform and device ID), and the unregister
 * action with a confirm sheet. There is no API that lists other devices or sessions, so the
 * design's "Other devices" list and per-device revoke are not shown; signing out every other
 * session stays in Settings. Does NOT auto-request push notification permissions.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Fingerprint, Monitor, Smartphone, BellOff } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useUnregisterDevice } from '../hooks/useSettings';
import { useAppStore } from '../state/appStore';
import { getOrCreateDeviceId } from '../services/sessionStorage';
import { typography } from '../theme/typography';
import { layout, spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import { strings } from '../strings/en';
import { formatSettingsApiErrorMessage } from '../services/settingsApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { IconTile } from '../components/ui/IconTile';
import { InfoRow } from '../components/ui/InfoRow';
import { HeroPill } from '../components/ui/ProfileSummaryCard';

export const DeviceManagerScreen: React.FC = () => {
  const { goBack } = useAuth();
  const { theme } = useTheme();
  const showToast = useAppStore((s) => s.showToast);
  const unregisterDevice = useUnregisterDevice();

  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [isLoadingDeviceId, setIsLoadingDeviceId] = useState(true);
  const [showUnregisterConfirm, setShowUnregisterConfirm] = useState(false);

  // Fetch device ID on mount
  useEffect(() => {
    let isMounted = true;
    getOrCreateDeviceId()
      .then((id) => {
        if (isMounted) {
          setDeviceId(id);
          setIsLoadingDeviceId(false);
        }
      })
      .catch(() => {
        if (isMounted) setIsLoadingDeviceId(false);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  const handleUnregister = useCallback(async () => {
    if (!deviceId) return;
    try {
      await unregisterDevice.mutateAsync(deviceId);
      setShowUnregisterConfirm(false);
      showToast({
        type: 'success',
        message: strings.settings.deviceUnregisterSuccessToast,
      });
    } catch (err: unknown) {
      setShowUnregisterConfirm(false);
      showToast({
        type: 'error',
        message: formatSettingsApiErrorMessage(err),
      });
    }
  }, [deviceId, unregisterDevice, showToast]);

  const platformLabel = Platform.OS === 'ios' ? 'iOS' : Platform.OS === 'android' ? 'Android' : 'Web';

  const deviceIdText = isLoadingDeviceId ? strings.settings.loading : deviceId || strings.ui.notAvailable;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader
        title={strings.settings.devicesTitle}
        subtitle={strings.settings.deviceScreenSubtitle}
        onBack={goBack}
        backLabel={strings.settings.screenTitle.toLowerCase()}
      />

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        {/* This device */}
        <Card
          variant="mint"
          style={styles.hero}
          accessibilityLabel={`${strings.settings.deviceName(platformLabel)}, ${strings.settings.deviceCurrentBadge}`}
        >
          <IconTile icon={Platform.OS === 'web' ? Monitor : Smartphone} accent="green" appearance="solid" size={52} />
          <View style={styles.heroText}>
            <Text style={[styles.heroTitle, { color: theme.text.primary }]}>{strings.settings.deviceName(platformLabel)}</Text>
            <Text style={[styles.heroMeta, { color: theme.brand.subtleText }]}>{platformLabel}</Text>
          </View>
          <HeroPill label={strings.settings.deviceCurrentBadge} showDot />
        </Card>

        {/* Details */}
        <Card variant="outlined" style={styles.detailsCard}>
          <InfoRow icon={Smartphone} label={strings.settings.devicePlatformLabel} value={platformLabel} showDivider />
          <InfoRow
            icon={Fingerprint}
            label={strings.settings.deviceIdLabel}
            value={deviceIdText}
            valueStyle={styles.mono}
          />
        </Card>

        <Text style={[styles.description, { color: theme.text.secondary }]}>{strings.settings.devicesDescription}</Text>

        <Button
          label={strings.settings.deviceUnregisterAction}
          variant="dangerOutline"
          size="lg"
          isDisabled={!deviceId || isLoadingDeviceId}
          isLoading={unregisterDevice.isPending}
          leftIcon={<BellOff size={18} color={theme.semantic.error.text} strokeWidth={2} />}
          onPress={() => setShowUnregisterConfirm(true)}
          accessibilityLabel={strings.settings.deviceUnregisterAction}
        />
      </ScrollView>

      <ConfirmModal
        visible={showUnregisterConfirm}
        title={strings.settings.deviceUnregisterConfirmTitle}
        message={strings.settings.deviceUnregisterConfirmMessage}
        confirmLabel={strings.settings.deviceUnregisterAction}
        variant="destructive"
        icon={BellOff}
        isLoading={unregisterDevice.isPending}
        onConfirm={() => void handleUnregister()}
        onCancel={() => setShowUnregisterConfirm(false)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  content: {
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
    paddingHorizontal: layout.screenPadding,
    paddingTop: spacing[1],
    paddingBottom: spacing[10],
    gap: spacing[4],
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 18,
  },
  heroText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  heroTitle: {
    ...typography.cardTitle,
    fontSize: 16,
    fontWeight: '700',
  },
  heroMeta: {
    ...typography.bodySm,
  },
  detailsCard: {
    paddingVertical: spacing[1],
    paddingHorizontal: 14,
  },
  mono: {
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  description: {
    ...typography.bodySm,
  },
});
