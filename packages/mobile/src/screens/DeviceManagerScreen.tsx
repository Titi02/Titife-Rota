/**
 * Rota Mobile — Device Manager Screen (Stage SET-3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, FR-136, FR-137
 *
 * Shows current device info, registration status, and unregister action.
 * Does NOT show a list of all devices (no backend API for that).
 * Does NOT auto-request push notification permissions.
 */

import React, { useCallback, useEffect, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Smartphone, Wifi, WifiOff } from 'lucide-react-native';

import { useAuth } from '../context/AuthContext';
import { useTheme } from '../theme/ThemeContext';
import { useUnregisterDevice } from '../hooks/useSettings';
import { useAppStore } from '../state/appStore';
import { getOrCreateDeviceId } from '../services/sessionStorage';
import { typography } from '../theme/typography';
import { spacing, radii, MAX_CONTENT_WIDTH, elevation } from '../theme/spacing';
import { strings } from '../strings/en';
import { formatSettingsApiErrorMessage } from '../services/settingsApi';

import { ScreenHeader } from '../components/ui/ScreenHeader';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { StatusBadge } from '../components/ui/StatusBadge';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { Icon } from '../components/ui/Icon';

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

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader title={strings.settings.devicesTitle} onBack={goBack} />

      <View style={styles.content}>
        {/* ── Current Device Card ── */}
        <Card style={styles.deviceCard}>
          <View style={styles.deviceHeaderRow}>
            <View
              style={[
                styles.deviceIconContainer,
                { backgroundColor: theme.brand.subtleBg },
              ]}
            >
              <Smartphone size={24} color={theme.brand.accent} strokeWidth={2} />
            </View>
            <View style={styles.deviceHeaderText}>
              <Text style={[styles.deviceTitle, { color: theme.text.primary }]}>
                {platformLabel} Device
              </Text>
              <StatusBadge
                label={strings.settings.deviceCurrentBadge}
                variant="info"
                size="sm"
              />
            </View>
          </View>

          <View style={[styles.divider, { backgroundColor: theme.border.subtle }]} />

          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.text.muted }]}>
              Platform
            </Text>
            <Text style={[styles.detailValue, { color: theme.text.primary }]}>
              {platformLabel}
            </Text>
          </View>

          <View style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: theme.text.muted }]}>
              Device ID
            </Text>
            <Text
              style={[styles.detailValueMono, { color: theme.text.secondary }]}
              selectable
              numberOfLines={1}
              ellipsizeMode="middle"
            >
              {isLoadingDeviceId ? strings.settings.loading : (deviceId || '—')}
            </Text>
          </View>
        </Card>

        {/* ── Description ── */}
        <Text style={[styles.description, { color: theme.text.secondary }]}>
          {strings.settings.devicesDescription}
        </Text>

        {/* ── Unregister Action ── */}
        <Button
          label={strings.settings.deviceUnregisterAction}
          variant="destructive"
          size="md"
          isDisabled={!deviceId || isLoadingDeviceId}
          isLoading={unregisterDevice.isPending}
          onPress={() => setShowUnregisterConfirm(true)}
          accessibilityLabel={strings.settings.deviceUnregisterAction}
        />
      </View>

      {/* ── Confirm Unregister Modal ── */}
      <ConfirmModal
        visible={showUnregisterConfirm}
        title={strings.settings.deviceUnregisterConfirmTitle}
        message={strings.settings.deviceUnregisterConfirmMessage}
        confirmLabel={strings.settings.deviceUnregisterAction}
        variant="destructive"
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
    flex: 1,
    padding: spacing[4],
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  deviceCard: {
    marginBottom: spacing[4],
  },
  deviceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    marginBottom: spacing[3],
  },
  deviceIconContainer: {
    width: 48,
    height: 48,
    borderRadius: radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deviceHeaderText: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  deviceTitle: {
    ...typography.headline,
    flex: 1,
  },
  divider: {
    height: 1,
    marginBottom: spacing[3],
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[2],
    gap: spacing[2],
  },
  detailLabel: {
    ...typography.caption,
  },
  detailValue: {
    ...typography.bodyMedium,
  },
  detailValueMono: {
    ...typography.caption,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    flex: 1,
    textAlign: 'right',
  },
  description: {
    ...typography.body,
    marginBottom: spacing[4],
  },
});

