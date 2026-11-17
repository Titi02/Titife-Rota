/**
 * Rota Mobile — OfflineBanner Component
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.2, 12.4, AR-25, FR-141, FR-143
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7.5 & Section 8.3
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { WifiOff, AlertTriangle } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';

export interface OfflineBannerProps {
  lastUpdated?: string;
  isStaleWarning?: boolean;
  style?: ViewStyle;
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({
  lastUpdated,
  isStaleWarning = false,
  style,
}) => {
  const { theme } = useTheme();

  const containerBg = isStaleWarning ? theme.semantic.warning.bg : theme.canvas.subtle;
  const containerBorder = isStaleWarning
    ? theme.semantic.warning.border
    : theme.border.subtle;
  const titleColor = isStaleWarning
    ? theme.semantic.warning.text
    : theme.text.primary;
  const bodyColor = isStaleWarning
    ? theme.semantic.warning.text
    : theme.text.secondary;

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: containerBg,
          borderColor: containerBorder,
        },
        style,
      ]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${strings.banners.offlineTitle}. ${strings.banners.offlineMessage}${
        lastUpdated ? ` ${strings.banners.offlineLastUpdatedPrefix} ${lastUpdated}` : ''
      }`}
    >
      <View style={styles.iconSlot}>
        {isStaleWarning ? (
          <AlertTriangle size={18} color={titleColor} strokeWidth={2} />
        ) : (
          <WifiOff size={18} color={theme.text.secondary} strokeWidth={2} />
        )}
      </View>

      <View style={styles.content}>
        <Text style={[styles.title, { color: titleColor }]}>
          {strings.banners.offlineTitle}
        </Text>
        <Text style={[styles.description, { color: bodyColor }]}>
          {strings.banners.offlineMessage}
          {lastUpdated ? ` (${strings.banners.offlineLastUpdatedPrefix} ${lastUpdated})` : ''}
          {isStaleWarning ? ` · ${strings.banners.offlineStaleWarning}` : ''}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radii.md,
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[3],
    marginBottom: spacing[3],
    minHeight: spacing[12],
  },
  iconSlot: {
    marginRight: spacing[3],
    flexShrink: 0,
  },
  content: {
    flex: 1,
  },
  title: {
    ...typography.bodyMedium,
    fontWeight: '600',
    marginBottom: 2,
  },
  description: {
    ...typography.meta,
  },
});
