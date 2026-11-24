/**
 * Rota Mobile, SeatUsageIndicator (redesign)
 * "Seats" label, big figure "N of M committed", a two-segment bar (active, pending) and a legend.
 * - tone 'mint': mint card (Team roster)
 * - tone 'card': white card with hairline border (Billing)
 * Pending uses the soft green bar by default, or amber where the design calls for it (Invite staff).
 * Authority: REDESIGN_HANDOFF.md section 5; design-reference TeamRoster, Billing, InviteStaff
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { AlertTriangle } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';
import { StatusBadge } from './StatusBadge';

export interface SeatUsageIndicatorProps {
  seatsUsed: number;
  seatLimit: number;
  planTier?: string | null;
  activeSeats?: number;
  pendingInvites?: number;
  showBreakdown?: boolean;
  tone?: 'mint' | 'card';
  /** 'committed' (Team) or 'inUse' (Billing) wording after the big figure. */
  summary?: 'committed' | 'inUse';
  pendingColor?: 'soft' | 'amber';
  style?: ViewStyle;
}

export const SeatUsageIndicator: React.FC<SeatUsageIndicatorProps> = ({
  seatsUsed,
  seatLimit,
  planTier,
  activeSeats,
  pendingInvites,
  showBreakdown = true,
  tone = 'mint',
  summary = 'committed',
  pendingColor = 'soft',
  style,
}) => {
  const { theme } = useTheme();

  const isUnsubscribed = seatLimit === 0 || !planTier || planTier === 'NO_SUBSCRIPTION';
  const safeLimit = Math.max(1, seatLimit);
  const pending = Math.max(0, pendingInvites ?? 0);
  const active = Math.max(0, activeSeats ?? seatsUsed - pending);
  const free = Math.max(0, seatLimit - seatsUsed);
  const isFull = !isUnsubscribed && seatLimit > 0 && seatsUsed >= seatLimit;
  const isOverCapacity = !isUnsubscribed && seatLimit > 0 && seatsUsed > seatLimit;

  const activePct = isUnsubscribed ? 0 : Math.min(100, (active / safeLimit) * 100);
  const pendingPct = isUnsubscribed ? 0 : Math.min(100 - activePct, (pending / safeLimit) * 100);

  const isMint = tone === 'mint';
  const labelColor = isMint ? theme.brand.subtleText : theme.text.primary;
  const metaColor = isMint ? theme.brand.subtleText : theme.text.secondary;
  const trackColor = isMint ? theme.surface.card : theme.surface.sunken;
  const pendingFill = pendingColor === 'amber' ? theme.fixed.seatPending : theme.brand.softBar;

  return (
    <View
      style={[
        styles.container,
        isMint
          ? { backgroundColor: theme.brand.subtleBg, borderRadius: radii.group, padding: spacing[4] }
          : {
              backgroundColor: theme.surface.card,
              borderColor: theme.border.hairline,
              borderWidth: 1,
              borderRadius: 18,
              padding: 14,
            },
        style,
      ]}
    >
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Text style={[isMint ? styles.labelMint : styles.labelCard, { color: labelColor }]}>
            {strings.ui.seatsTitle}
          </Text>
          {planTier && planTier !== 'NO_SUBSCRIPTION' && !isUnsubscribed ? (
            <StatusBadge label={planTier} variant="brand" />
          ) : null}
          {isFull ? (
            <StatusBadge
              label={isOverCapacity ? strings.ui.seatsOverLimit : strings.ui.seatsFull}
              variant={isOverCapacity ? 'error' : 'warning'}
            />
          ) : null}
        </View>
        <Text style={[styles.summary, { color: metaColor }]}>
          <Text style={[styles.figure, { color: theme.text.primary }]}>{seatsUsed}</Text>
          {isUnsubscribed
            ? ` ${strings.ui.seatsNoPlan(seatsUsed)}`
            : summary === 'inUse'
            ? strings.ui.seatsInUse(seatLimit)
            : strings.ui.seatsCommittedSuffix(seatLimit)}
        </Text>
      </View>

      <View
        accessible={true}
        accessibilityRole="image"
        accessibilityLabel={isUnsubscribed ? strings.ui.seatsNoPlan(seatsUsed) : strings.ui.seatsA11y(active, pending, free)}
        style={[styles.track, { backgroundColor: trackColor }]}
      >
        <View style={{ width: `${activePct}%`, backgroundColor: isOverCapacity ? theme.action.destructiveBg : theme.action.primaryBg }} />
        <View style={{ width: `${pendingPct}%`, backgroundColor: pendingFill }} />
      </View>

      {showBreakdown && !isUnsubscribed ? (
        <View style={styles.legend} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <LegendItem color={theme.action.primaryBg} label={strings.ui.seatsActive(active)} textColor={metaColor} />
          <LegendItem color={pendingFill} label={strings.ui.seatsPending(pending)} textColor={metaColor} />
          <LegendItem
            color={trackColor}
            borderColor={theme.border.dashed}
            label={summary === 'inUse' ? strings.ui.seatsFree(free) : strings.ui.seatsAvailable(free)}
            textColor={metaColor}
          />
        </View>
      ) : null}

      {isFull ? (
        <View
          style={[
            styles.note,
            { backgroundColor: isOverCapacity ? theme.accents.red.bg : theme.accents.amber.bg },
          ]}
        >
          <AlertTriangle
            size={14}
            color={isOverCapacity ? theme.accents.red.fg : theme.accents.amber.fg}
            strokeWidth={2}
          />
          <Text
            style={[
              styles.noteText,
              { color: isOverCapacity ? theme.accents.red.fg : theme.accents.amber.fg },
            ]}
          >
            {isOverCapacity ? strings.ui.seatsOverNote : strings.ui.seatsFullNote}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const LegendItem: React.FC<{ color: string; label: string; textColor: string; borderColor?: string }> = ({
  color,
  label,
  textColor,
  borderColor,
}) => (
  <View style={styles.legendItem}>
    <View
      style={[
        styles.legendDot,
        { backgroundColor: color },
        borderColor ? { borderWidth: 1, borderColor } : null,
      ]}
    />
    <Text style={[styles.legendText, { color: textColor }]}>{label}</Text>
  </View>
);

const styles = StyleSheet.create({
  container: {
    width: '100%',
    gap: spacing[3],
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  titleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  labelMint: {
    ...typography.label,
  },
  labelCard: {
    ...typography.label,
    fontSize: 14,
  },
  summary: {
    ...typography.bodySm,
  },
  figure: {
    ...typography.figure,
  },
  track: {
    height: 10,
    borderRadius: radii.pill,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: spacing[4],
    rowGap: 4,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  legendDot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
  },
  legendText: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
  note: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[2],
    borderRadius: radii.tile,
  },
  noteText: {
    ...typography.meta,
    flex: 1,
  },
});
