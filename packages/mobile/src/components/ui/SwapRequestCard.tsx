/**
 * Rota UI Component — SwapRequestCard
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 7.4 & SKILL.md Section 4
 * Visually distinct from ShiftCard: two-party Avatar comparison + status badge + role action tray.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { ArrowLeftRight, ArrowRight, Calendar, Clock } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, elevation } from '../../theme/spacing';
import { Avatar } from './Avatar';
import { StatusBadge, BadgeVariant } from './StatusBadge';
import { Button } from './Button';
import { strings } from '../../strings/en';

export type SwapCardStatus =
  | 'pending_colleague'
  | 'pending_manager'
  | 'approved'
  | 'rejected'
  | 'declined'
  | 'cancelled'
  | 'expired';

export interface SwapRequestCardProps {
  swapId: string;
  requesterName: string;
  recipientName?: string;
  shiftDateLabel?: string;
  originalShiftTime: string;
  shiftTitle?: string;
  requesterNote?: string;
  status: SwapCardStatus;
  userRole: 'owner' | 'manager' | 'staff';
  isCurrentUserRequester?: boolean;
  isCurrentUserRecipient?: boolean;
  isSubmitting?: boolean;
  onPress?: () => void;
  onAccept?: () => void;
  onDecline?: () => void;
  onApprove?: () => void;
  onReject?: () => void;
  onCancel?: () => void;
  style?: ViewStyle;
}

function getSwapStatusMeta(status: SwapCardStatus): {
  label: string;
  variant: BadgeVariant;
} {
  switch (status) {
    case 'pending_colleague':
      return { label: strings.swaps.pendingColleague, variant: 'warning' };
    case 'pending_manager':
      return { label: strings.swaps.pendingManager, variant: 'info' };
    case 'approved':
      return { label: strings.swaps.approved, variant: 'success' };
    case 'rejected':
      return { label: strings.swaps.rejected, variant: 'error' };
    case 'declined':
      return { label: strings.swaps.declined, variant: 'error' };
    case 'expired':
      return { label: strings.swaps.expired, variant: 'neutral' };
    case 'cancelled':
    default:
      return { label: strings.swaps.cancelled, variant: 'neutral' };
  }
}

export const SwapRequestCard: React.FC<SwapRequestCardProps> = ({
  requesterName,
  recipientName,
  shiftDateLabel,
  originalShiftTime,
  shiftTitle,
  requesterNote,
  status,
  userRole,
  isCurrentUserRequester = false,
  isCurrentUserRecipient = false,
  isSubmitting = false,
  onPress,
  onAccept,
  onDecline,
  onApprove,
  onReject,
  onCancel,
  style,
}) => {
  const { theme } = useTheme();
  const statusMeta = getSwapStatusMeta(status);

  const canManagerDecide =
    status === 'pending_manager' &&
    (userRole === 'owner' || userRole === 'manager') &&
    !isCurrentUserRequester &&
    !isCurrentUserRecipient &&
    Boolean(onApprove || onReject);

  const canColleagueRespond =
    status === 'pending_colleague' &&
    isCurrentUserRecipient &&
    Boolean(onAccept || onDecline);

  const canRequesterCancel =
    (status === 'pending_colleague' || status === 'pending_manager') &&
    isCurrentUserRequester &&
    Boolean(onCancel);

  const cardContent = (
    <>
      {/* Top Row: Swap Type Identifier & Status Badge */}
      <View style={styles.topRow}>
        <View style={styles.typeTag}>
          <ArrowLeftRight size={15} color={theme.brand.accent} strokeWidth={2} />
          <Text style={[styles.typeLabel, { color: theme.brand.accent }]}>
            Shift Swap
          </Text>
        </View>
        <StatusBadge label={statusMeta.label} variant={statusMeta.variant} size="sm" />
      </View>

      {/* Two-Party Handoff Comparison Strip */}
      <View
        style={[
          styles.partiesStrip,
          {
            backgroundColor: theme.surface.inset,
            borderColor: theme.border.subtle,
          },
        ]}
      >
        <View style={styles.partyCell}>
          <Avatar name={requesterName} size="sm" variant="brand" />
          <View style={styles.partyText}>
            <Text style={[styles.partyRoleLabel, { color: theme.text.muted }]}>
              From
            </Text>
            <Text
              style={[styles.partyName, { color: theme.text.primary }]}
              numberOfLines={1}
            >
              {requesterName}
            </Text>
          </View>
        </View>

        <ArrowRight
          size={16}
          color={theme.text.muted}
          strokeWidth={2}
          style={styles.arrowIcon}
        />

        <View style={styles.partyCell}>
          <Avatar
            name={recipientName || '?'}
            size="sm"
            variant="neutral"
          />
          <View style={styles.partyText}>
            <Text style={[styles.partyRoleLabel, { color: theme.text.muted }]}>
              To
            </Text>
            <Text
              style={[styles.partyName, { color: theme.text.primary }]}
              numberOfLines={1}
            >
              {recipientName || 'Colleague'}
            </Text>
          </View>
        </View>
      </View>

      {/* Shift Time & Title Summary */}
      <View style={styles.shiftMetaBlock}>
        {shiftTitle ? (
          <Text style={[styles.shiftTitle, { color: theme.text.primary }]}>
            {shiftTitle}
          </Text>
        ) : null}

        <View style={styles.metaLine}>
          {shiftDateLabel ? (
            <View style={styles.metaItem}>
              <Calendar size={14} color={theme.text.secondary} strokeWidth={2} />
              <Text style={[styles.metaText, { color: theme.text.secondary }]}>
                {shiftDateLabel}
              </Text>
            </View>
          ) : null}

          <View style={styles.metaItem}>
            <Clock size={14} color={theme.text.secondary} strokeWidth={2} />
            <Text style={[styles.timeText, { color: theme.text.primary }]}>
              {originalShiftTime}
            </Text>
          </View>
        </View>

        {requesterNote ? (
          <Text
            style={[styles.noteText, { color: theme.text.secondary }]}
            numberOfLines={2}
          >
            “{requesterNote}”
          </Text>
        ) : null}
      </View>

      {/* Conditional Role-Aware Action Tray */}
      {(canManagerDecide || canColleagueRespond || canRequesterCancel) && (
        <View
          style={[
            styles.actionTray,
            { borderTopColor: theme.border.subtle },
          ]}
        >
          {canManagerDecide && (
            <>
              {onReject ? (
                <Button
                  label={strings.swaps.reject}
                  variant="outline"
                  size="sm"
                  isDisabled={isSubmitting}
                  onPress={onReject}
                  accessibilityLabel={`Reject swap request from ${requesterName}`}
                  style={styles.trayBtn}
                />
              ) : null}
              {onApprove ? (
                <Button
                  label={strings.swaps.approve}
                  variant="primary"
                  size="sm"
                  isLoading={isSubmitting}
                  onPress={onApprove}
                  accessibilityLabel={`Approve swap request from ${requesterName}`}
                  style={styles.trayBtn}
                />
              ) : null}
            </>
          )}

          {canColleagueRespond && (
            <>
              {onDecline ? (
                <Button
                  label={strings.swaps.decline}
                  variant="outline"
                  size="sm"
                  isDisabled={isSubmitting}
                  onPress={onDecline}
                  accessibilityLabel={`Decline swap request from ${requesterName}`}
                  style={styles.trayBtn}
                />
              ) : null}
              {onAccept ? (
                <Button
                  label={strings.swaps.accept}
                  variant="primary"
                  size="sm"
                  isLoading={isSubmitting}
                  onPress={onAccept}
                  accessibilityLabel={`Accept swap request from ${requesterName}`}
                  style={styles.trayBtn}
                />
              ) : null}
            </>
          )}

          {canRequesterCancel && onCancel ? (
            <Button
              label={strings.swaps.cancelRequest}
              variant="outline"
              size="sm"
              isLoading={isSubmitting}
              onPress={onCancel}
              accessibilityLabel="Cancel swap request"
              style={styles.trayBtn}
            />
          ) : null}
        </View>
      )}
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`Swap request from ${requesterName}${
          recipientName ? ` to ${recipientName}` : ''
        }, ${originalShiftTime}, status ${statusMeta.label}`}
        accessibilityHint="Opens swap details"
        style={({ pressed }) => [
          styles.card,
          elevation.level1,
          {
            backgroundColor: pressed ? theme.surface.inset : theme.surface.card,
            borderColor: theme.border.subtle,
          },
          style,
        ]}
      >
        {cardContent}
      </Pressable>
    );
  }

  return (
    <View
      style={[
        styles.card,
        elevation.level1,
        {
          backgroundColor: theme.surface.card,
          borderColor: theme.border.subtle,
        },
        style,
      ]}
    >
      {cardContent}
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[4],
    marginBottom: spacing[3],
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[3],
    gap: spacing[2],
  },
  typeTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1] + 2,
  },
  typeLabel: {
    ...typography.caption,
    fontWeight: '600',
  },
  partiesStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: radii.md,
    borderWidth: 1,
    padding: spacing[2] + 2,
    marginBottom: spacing[3],
    gap: spacing[2],
  },
  partyCell: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    minWidth: 0,
  },
  partyText: {
    flex: 1,
    minWidth: 0,
  },
  partyRoleLabel: {
    ...typography.meta,
    fontSize: 10,
    lineHeight: 12,
  },
  partyName: {
    ...typography.bodyMedium,
    fontWeight: '600',
  },
  arrowIcon: {
    flexShrink: 0,
  },
  shiftMetaBlock: {
    gap: spacing[1],
  },
  shiftTitle: {
    ...typography.headline,
  },
  metaLine: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing[3],
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1] + 2,
  },
  metaText: {
    ...typography.caption,
  },
  timeText: {
    ...typography.numeralMd,
    fontWeight: '600',
  },
  noteText: {
    ...typography.meta,
    marginTop: spacing[1],
  },
  actionTray: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: spacing[2],
    marginTop: spacing[3],
    paddingTop: spacing[3],
    borderTopWidth: 1,
  },
  trayBtn: {
    minWidth: 96,
  },
});

