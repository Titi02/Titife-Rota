/**
 * Rota UI Component, SwapRequestCard (redesign: design-reference Swaps)
 * Radius 18 card: status badge and date, shift title and time, a from-to strip with avatars,
 * the three-step progress (a view of the swap state machine) and the role-aware action tray.
 * Props and the role rules for who may accept, decline, approve, reject or cancel are unchanged.
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { ArrowRight, Clock } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii, shadows } from '../../theme/spacing';
import { Avatar } from './Avatar';
import { StatusBadge, BadgeVariant } from './StatusBadge';
import { Button } from './Button';
import { StepProgress, StepTone } from './StepProgress';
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

/** Three-segment progress for each state (Requested, Colleague, Manager). */
function getSwapProgress(status: SwapCardStatus): { filled: number; tone: StepTone; caption: string } {
  switch (status) {
    case 'pending_colleague':
      return { filled: 1, tone: 'pending', caption: strings.swaps.stepOf(2) };
    case 'pending_manager':
      return { filled: 2, tone: 'review', caption: strings.swaps.stepOf(3) };
    case 'approved':
      return { filled: 3, tone: 'done', caption: strings.swaps.stepComplete };
    default:
      return { filled: 1, tone: 'failed', caption: strings.swaps.stepClosed };
  }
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

  const progress = getSwapProgress(status);
  const hasActions = canManagerDecide || canColleagueRespond || canRequesterCancel;

  const cardContent = (
    <>
      <View style={styles.topRow}>
        <StatusBadge label={statusMeta.label} variant={statusMeta.variant} />
        {shiftDateLabel ? <Text style={[styles.date, { color: theme.text.muted }]}>{shiftDateLabel}</Text> : null}
      </View>

      <View style={styles.shiftBlock}>
        {shiftTitle ? (
          <Text style={[styles.shiftTitle, { color: theme.text.primary }]} numberOfLines={2}>
            {shiftTitle}
          </Text>
        ) : null}
        <View style={styles.timeRow}>
          <Clock size={14} color={theme.text.secondary} strokeWidth={2} />
          <Text style={[styles.time, { color: theme.text.secondary }]}>{originalShiftTime}</Text>
        </View>
      </View>

      <View style={[styles.parties, { backgroundColor: theme.canvas.background }]}>
        <Avatar name={requesterName} size="xs" />
        <Text style={[styles.partyName, { color: theme.text.primary }]} numberOfLines={1}>
          {requesterName}
        </Text>
        <ArrowRight size={16} color={theme.text.muted} strokeWidth={2} />
        <Avatar name={recipientName || '?'} size="xs" />
        <Text style={[styles.partyName, styles.partyFlex, { color: theme.text.primary }]} numberOfLines={1}>
          {recipientName || strings.swaps.colleagueFallback}
        </Text>
      </View>

      <StepProgress filled={progress.filled} tone={progress.tone} caption={progress.caption} />

      {requesterNote ? (
        <Text style={[styles.note, { color: theme.text.secondary }]} numberOfLines={2}>
          {requesterNote}
        </Text>
      ) : null}

      {hasActions ? (
        <View style={[styles.actionTray, { borderTopColor: theme.border.divider }]}>
          {canManagerDecide ? (
            <>
              {onReject ? (
                <Button
                  label={strings.swaps.reject}
                  variant="outline"
                  size="sm"
                  isDisabled={isSubmitting}
                  onPress={onReject}
                  accessibilityLabel={strings.swaps.rejectA11y(requesterName)}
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
                  accessibilityLabel={strings.swaps.approveA11y(requesterName)}
                  style={styles.trayBtn}
                />
              ) : null}
            </>
          ) : null}
          {canColleagueRespond ? (
            <>
              {onDecline ? (
                <Button
                  label={strings.swaps.decline}
                  variant="outline"
                  size="sm"
                  isDisabled={isSubmitting}
                  onPress={onDecline}
                  accessibilityLabel={strings.swaps.declineA11y(requesterName)}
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
                  accessibilityLabel={strings.swaps.acceptA11y(requesterName)}
                  style={styles.trayBtn}
                />
              ) : null}
            </>
          ) : null}
          {canRequesterCancel && onCancel ? (
            <Button
              label={strings.swaps.cancelRequest}
              variant="outline"
              size="sm"
              isLoading={isSubmitting}
              onPress={onCancel}
              accessibilityLabel={strings.swaps.cancelA11y}
              style={styles.trayBtn}
            />
          ) : null}
        </View>
      ) : null}
    </>
  );

  const cardStyle = [styles.card, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }, style];

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={strings.swaps.cardA11y(requesterName, recipientName, originalShiftTime, statusMeta.label)}
        accessibilityHint={strings.swaps.cardHint}
        style={({ pressed }) => [
          cardStyle,
          pressed && [{ backgroundColor: theme.surface.hover, shadowColor: theme.shadow.card }, shadows.card],
        ]}
      >
        {cardContent}
      </Pressable>
    );
  }

  return <View style={cardStyle}>{cardContent}</View>;
};

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 14,
    gap: spacing[3],
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  date: {
    ...typography.caption,
  },
  shiftBlock: {
    gap: 4,
  },
  shiftTitle: {
    ...typography.headline,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  time: {
    ...typography.numeralMd,
    fontFamily: typography.bodySm.fontFamily,
    fontWeight: '400',
    fontSize: 13,
    lineHeight: 19,
  },
  parties: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    borderRadius: radii.field,
    paddingVertical: spacing[2],
    paddingHorizontal: 10,
  },
  partyName: {
    ...typography.label,
    flexShrink: 1,
  },
  partyFlex: {
    flex: 1,
  },
  note: {
    ...typography.bodySm,
  },
  actionTray: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: spacing[2],
    paddingTop: spacing[3],
    borderTopWidth: 1,
  },
  trayBtn: {
    minWidth: 96,
  },
});
