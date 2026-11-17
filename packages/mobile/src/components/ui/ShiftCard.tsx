/**
 * Rota Mobile — ShiftCard Component
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 7.3 & Section 8.3
 * Contract:
 * - 3pt leading edge indicator bar for current user (Indigo #3748D0 / #818CF8)
 * - Inter tabular numerals (fontVariant: ['tabular-nums']) for duration and times
 * - Distinct card structure: Avatar + status/swap badges + tabular time/duration footer
 * - Resilient under 200% font scaling (no overflow: hidden or fixed heights)
 */

import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { Clock, MapPin } from 'lucide-react-native';
import { ShiftCardProps, ShiftStatus } from '../../types/schedule';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, elevation } from '../../theme/spacing';
import { formatShiftTimes } from '../../utils/dateUtils';
import { Avatar } from './Avatar';
import { StatusBadge, BadgeVariant } from './StatusBadge';
import { strings } from '../../strings/en';

function getShiftStatusBadge(status: ShiftStatus): { label: string; variant: BadgeVariant } {
  switch (status) {
    case 'in_progress':
      return { label: strings.shifts.inProgress, variant: 'info' };
    case 'completed':
      return { label: strings.shifts.completed, variant: 'success' };
    case 'scheduled':
    default:
      return { label: strings.shifts.scheduled, variant: 'neutral' };
  }
}

export const ShiftCard: React.FC<ShiftCardProps> = ({
  staffName,
  startTime,
  endTime,
  durationHours,
  locationOrStation,
  status,
  isCurrentUser,
  activeSwapStatus,
  timeZone,
  isFixture,
  onPress,
}) => {
  const { theme } = useTheme();
  const { timeRange } = formatShiftTimes(startTime, endTime, timeZone);
  const statusBadge = getShiftStatusBadge(status);
  const hasPendingSwap = Boolean(
    activeSwapStatus &&
      (activeSwapStatus === 'PENDING_COLLEAGUE' || activeSwapStatus === 'PENDING_MANAGER')
  );

  const accessibilityLabel = `Shift for ${staffName}, ${timeRange}, duration ${durationHours}, status ${statusBadge.label}${
    isCurrentUser ? ', assigned to you' : ''
  }${hasPendingSwap ? ', swap pending' : ''}${
    locationOrStation ? `, ${locationOrStation}` : ''
  }${isFixture ? ', preview fixture' : ''}`;

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={onPress ? 'Opens shift details' : undefined}
      style={({ pressed }) => [
        styles.cardContainer,
        elevation.level1,
        {
          backgroundColor: pressed ? theme.surface.inset : theme.surface.card,
          borderColor: isCurrentUser ? theme.brand.subtleBorder : theme.border.subtle,
        },
      ]}
    >
      {/* 3pt Leading Edge Indicator for Active User (without overflow clipping) */}
      {isCurrentUser ? (
        <View
          style={[
            styles.leadingIndicator,
            { backgroundColor: theme.brand.accent },
          ]}
        />
      ) : null}

      <View style={styles.cardContent}>
        {/* Header Row: Avatar, Staff Name, Status & Swap Badges */}
        <View style={styles.headerRow}>
          <View style={styles.identityBlock}>
            <Avatar
              name={staffName}
              size="sm"
              variant={isCurrentUser ? 'brand' : 'neutral'}
              style={styles.avatar}
            />
            <View style={styles.nameWrapper}>
              <Text style={[styles.staffName, { color: theme.text.primary }]}>
                {staffName}
              </Text>
              <View style={styles.inlineBadgesRow}>
                {isCurrentUser ? (
                  <StatusBadge
                    label={strings.common.youBadge}
                    variant="brand"
                    size="sm"
                  />
                ) : null}
                {isFixture ? (
                  <StatusBadge
                    label={strings.common.previewBadge}
                    variant="warning"
                    size="sm"
                  />
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.statusColumn}>
            {hasPendingSwap ? (
              <StatusBadge
                label={strings.shifts.pendingSwap}
                variant="warning"
                size="sm"
              />
            ) : (
              <StatusBadge
                label={statusBadge.label}
                variant={statusBadge.variant}
                size="sm"
              />
            )}
          </View>
        </View>

        {/* Station / Title Row */}
        {locationOrStation ? (
          <View style={styles.stationRow}>
            <MapPin
              size={14}
              color={theme.text.muted}
              strokeWidth={2}
              style={styles.metaIcon}
            />
            <Text style={[styles.stationText, { color: theme.text.secondary }]}>
              {locationOrStation}
            </Text>
          </View>
        ) : null}

        {/* Footer Row: Tabular Time Range & Duration Pill */}
        <View
          style={[
            styles.footerRow,
            { borderTopColor: theme.border.subtle },
          ]}
        >
          <View style={styles.timeBlock}>
            <Clock
              size={14}
              color={theme.text.secondary}
              strokeWidth={2}
              style={styles.metaIcon}
            />
            <Text style={[styles.timeRangeText, { color: theme.text.primary }]}>
              {timeRange}
            </Text>
          </View>

          <View
            style={[
              styles.durationPill,
              { backgroundColor: theme.surface.inset },
            ]}
          >
            <Text style={[styles.durationText, { color: theme.text.secondary }]}>
              {durationHours}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    borderRadius: radii.lg,
    padding: spacing[4],
    marginBottom: spacing[3],
    borderWidth: 1,
    flexDirection: 'row',
    minHeight: 88,
  },
  leadingIndicator: {
    width: 3,
    borderRadius: radii.full,
    marginRight: spacing[3],
    alignSelf: 'stretch',
  },
  cardContent: {
    flex: 1,
    justifyContent: 'space-between',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing[2],
    gap: spacing[2],
  },
  identityBlock: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  avatar: {
    marginRight: spacing[2] + 2,
  },
  nameWrapper: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[1] + 2,
  },
  staffName: {
    ...typography.headline,
    flexShrink: 1,
  },
  inlineBadgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[1],
  },
  statusColumn: {
    flexShrink: 0,
    alignItems: 'flex-end',
  },
  stationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing[2],
  },
  metaIcon: {
    marginRight: spacing[1] + 2,
    flexShrink: 0,
  },
  stationText: {
    ...typography.caption,
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing[1],
    paddingTop: spacing[2],
    borderTopWidth: 1,
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  timeBlock: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  timeRangeText: {
    ...typography.numeralMd,
    fontWeight: '600',
  },
  durationPill: {
    paddingHorizontal: spacing[2],
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  durationText: {
    ...typography.numeralMd,
    fontSize: typography.caption.fontSize,
    lineHeight: typography.caption.lineHeight,
    fontWeight: '600',
  },
});
