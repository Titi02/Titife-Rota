/**
 * Rota Mobile — Seat Usage Indicator Component
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 9.2, Section 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { Users, AlertTriangle } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { StatusBadge } from './StatusBadge';

export interface SeatUsageIndicatorProps {
  seatsUsed: number;
  seatLimit: number;
  planTier?: string | null;
  activeSeats?: number;
  pendingInvites?: number;
  showBreakdown?: boolean;
  style?: ViewStyle;
}

export const SeatUsageIndicator: React.FC<SeatUsageIndicatorProps> = ({
  seatsUsed,
  seatLimit,
  planTier,
  activeSeats,
  pendingInvites,
  showBreakdown = true,
  style,
}) => {
  const { theme } = useTheme();

  const safeLimit = Math.max(1, seatLimit);
  const percentage = Math.min(100, Math.max(0, Math.round((seatsUsed / safeLimit) * 100)));
  const availableSeats = Math.max(0, seatLimit - seatsUsed);
  const isFull = seatsUsed >= seatLimit;
  const isOverCapacity = seatsUsed > seatLimit;

  // Determine indicator color
  let barColor = theme.brand.accent;
  if (isOverCapacity) {
    barColor = theme.semantic.error.text;
  } else if (isFull || percentage >= 90) {
    barColor = theme.semantic.warning.text;
  }

  const breakdownParts: string[] = [];
  if (activeSeats !== undefined) {
    breakdownParts.push(`${activeSeats} active`);
  }
  if (pendingInvites !== undefined && pendingInvites > 0) {
    breakdownParts.push(`${pendingInvites} pending invite${pendingInvites === 1 ? '' : 's'}`);
  }
  breakdownParts.push(`${availableSeats} available`);

  return (
    <View
      style={[styles.container, style]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: seatLimit, now: seatsUsed }}
      accessibilityLabel={`Seat usage: ${seatsUsed} of ${seatLimit} seats used, ${availableSeats} available`}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Users size={16} color={theme.text.secondary} strokeWidth={2} />
          <Text style={[styles.title, { color: theme.text.primary }]}>
            Seat Utilization
          </Text>
        </View>

        <View style={styles.badgesWrap}>
          {Boolean(planTier) && (
            <StatusBadge label={planTier!} variant="brand" size="sm" />
          )}
          {isFull && (
            <StatusBadge
              label={isOverCapacity ? 'Over Limit' : 'Full'}
              variant={isOverCapacity ? 'error' : 'warning'}
              size="sm"
            />
          )}
        </View>
      </View>

      {/* Main Counter Display */}
      <View style={styles.counterRow}>
        <Text
          style={[
            styles.countMain,
            styles.tabularNums,
            { color: theme.text.primary },
          ]}
        >
          {seatsUsed}
          <Text style={[styles.countLimit, { color: theme.text.muted }]}>
            {' '}
            / {seatLimit} seats
          </Text>
        </Text>
        <Text
          style={[
            styles.percentageText,
            styles.tabularNums,
            { color: barColor },
          ]}
        >
          {percentage}%
        </Text>
      </View>

      {/* Visual Progress Track */}
      <View
        style={[
          styles.track,
          { backgroundColor: theme.border.subtle },
        ]}
      >
        <View
          style={[
            styles.fill,
            {
              width: `${percentage}%`,
              backgroundColor: barColor,
            },
          ]}
        />
      </View>

      {/* Breakdown or Warning Text */}
      {showBreakdown && breakdownParts.length > 0 && (
        <Text
          style={[
            styles.breakdownText,
            styles.tabularNums,
            { color: theme.text.secondary },
          ]}
        >
          {breakdownParts.join(' · ')}
        </Text>
      )}

      {isFull && (
        <View
          style={[
            styles.warningCallout,
            {
              backgroundColor: isOverCapacity
                ? theme.semantic.error.bg
                : theme.semantic.warning.bg,
              borderColor: isOverCapacity
                ? theme.semantic.error.border
                : theme.semantic.warning.border,
            },
          ]}
        >
          <AlertTriangle
            size={14}
            color={
              isOverCapacity
                ? theme.semantic.error.text
                : theme.semantic.warning.text
            }
            strokeWidth={2}
          />
          <Text
            style={[
              styles.warningCalloutText,
              {
                color: isOverCapacity
                  ? theme.semantic.error.text
                  : theme.semantic.warning.text,
              },
            ]}
          >
            {isOverCapacity
              ? 'Team exceeds seat capacity. Upgrade your plan to restore full privileges.'
              : 'Seat capacity reached. Add extra seats or upgrade your plan to invite more staff.'}
          </Text>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[2],
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
  },
  title: {
    ...typography.headline,
  },
  badgesWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
  counterRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginBottom: spacing[2],
  },
  countMain: {
    ...typography.title1,
    fontSize: 22,
    fontWeight: '700',
  },
  countLimit: {
    ...typography.body,
    fontWeight: '400',
  },
  percentageText: {
    ...typography.headline,
    fontWeight: '600',
  },
  track: {
    height: 8,
    borderRadius: radii.full,
    overflow: 'hidden',
    marginBottom: spacing[2],
  },
  fill: {
    height: '100%',
    borderRadius: radii.full,
  },
  breakdownText: {
    ...typography.meta,
    marginBottom: spacing[1],
  },
  warningCallout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.md,
    borderWidth: 1,
    marginTop: spacing[2],
  },
  warningCalloutText: {
    ...typography.caption,
    flex: 1,
    lineHeight: 16,
  },
  tabularNums: {
    fontVariant: ['tabular-nums'],
  },
});
