/**
 * Rota UI Component, ActivityItemCard (redesign: design-reference Activity)
 * White card, radius 16: the actor's avatar with a small type badge (shift or swap colour,
 * event icon), "Actor did something" with the actor in bold, a one-line detail, and the time.
 * The event-to-copy mapping is unchanged; the badge colour follows the event's state variant.
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5, Section 12.2
 */

import React, { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View, ViewStyle } from 'react-native';
import {
  AlertCircle,
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Clock,
  Edit2,
  Trash2,
  XCircle,
} from 'lucide-react-native';
import { ActivityItem, ActivityType } from '../../services/activityApi';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii, spacing } from '../../theme/spacing';
import { BadgeVariant } from './StatusBadge';
import { Avatar } from './Avatar';
import { strings } from '../../strings/en';
import { getCachedDateTimeFormat } from '../../utils/dateFormatCache';

export interface ActivityItemCardProps {
  item: ActivityItem;
  timeZone?: string;
  /** When set, the card is a button (Activity opens the related shift or swap). */
  onPress?: () => void;
  accessibilityHint?: string;
  style?: ViewStyle;
}

interface ActivityPresentation {
  actionText: string;
  badgeLabel: string;
  badgeVariant: BadgeVariant;
  icon: React.ReactNode;
  detailText?: string;
}

function formatRelativeTimestamp(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHours = Math.floor(diffMin / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSec < 60) {
    return 'Just now';
  }
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  if (diffHours < 24) {
    return `${diffHours}h ago`;
  }
  if (diffDays === 1) {
    return 'Yesterday';
  }
  if (diffDays < 7) {
    return `${diffDays}d ago`;
  }

  try {
    return getCachedDateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export const ActivityItemCard: React.FC<ActivityItemCardProps> = React.memo(({
  item,
  timeZone,
  onPress,
  accessibilityHint,
  style,
}) => {
  const { theme } = useTheme();

  const presentation = useMemo<ActivityPresentation>(() => {
    const actorName = item.actor.name || 'Team member';
    const summary = item.summary || {};

    switch (item.type) {
      case 'SHIFT_CREATED': {
        const title = typeof summary.title === 'string' && summary.title.trim()
          ? summary.title
          : undefined;
        const assignee = typeof summary.assigneeName === 'string' ? summary.assigneeName : undefined;
        const detail = [title, assignee ? `for ${assignee}` : undefined]
          .filter(Boolean)
          .join(' ');

        return {
          actionText: `${actorName} ${strings.activity.types.shiftCreated}`,
          badgeLabel: 'Shift Created',
          badgeVariant: 'brand',
          icon: <Calendar size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
          detailText: detail || undefined,
        };
      }
      case 'SHIFT_UPDATED': {
        const detail = typeof summary.actorName === 'string' && summary.newVersion
          ? `Version ${summary.newVersion}`
          : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.shiftUpdated}`,
          badgeLabel: 'Shift Updated',
          badgeVariant: 'info',
          icon: <Edit2 size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
          detailText: detail,
        };
      }
      case 'SHIFT_DELETED': {
        return {
          actionText: `${actorName} ${strings.activity.types.shiftDeleted}`,
          badgeLabel: 'Shift Deleted',
          badgeVariant: 'error',
          icon: <Trash2 size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
        };
      }
      case 'SWAP_REQUESTED': {
        const target = typeof summary.targetName === 'string' ? summary.targetName : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapRequested}`,
          badgeLabel: 'Swap Requested',
          badgeVariant: 'warning',
          icon: <ArrowLeftRight size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
          detailText: target ? `With ${target}` : undefined,
        };
      }
      case 'SWAP_ACCEPTED': {
        return {
          actionText: `${actorName} ${strings.activity.types.swapAccepted}`,
          badgeLabel: 'Colleague Accepted',
          badgeVariant: 'info',
          icon: <CheckCircle2 size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
        };
      }
      case 'SWAP_DECLINED': {
        return {
          actionText: `${actorName} ${strings.activity.types.swapDeclined}`,
          badgeLabel: 'Colleague Declined',
          badgeVariant: 'neutral',
          icon: <XCircle size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
        };
      }
      case 'SWAP_APPROVED': {
        const reason = typeof summary.reason === 'string' ? summary.reason : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapApproved}`,
          badgeLabel: 'Swap Approved',
          badgeVariant: 'success',
          icon: <CheckCircle2 size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
          detailText: reason ? `Reason: ${reason}` : undefined,
        };
      }
      case 'SWAP_REJECTED': {
        const reason = typeof summary.reason === 'string' ? summary.reason : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapRejected}`,
          badgeLabel: 'Swap Rejected',
          badgeVariant: 'error',
          icon: <XCircle size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
          detailText: reason ? `Reason: ${reason}` : undefined,
        };
      }
      case 'SWAP_CANCELLED': {
        const reason = typeof summary.cancelReason === 'string' ? summary.cancelReason : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapCancelled}`,
          badgeLabel: 'Swap Cancelled',
          badgeVariant: 'neutral',
          icon: <AlertCircle size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
          detailText: reason,
        };
      }
      case 'SWAP_EXPIRED': {
        return {
          actionText: strings.activity.types.swapExpired,
          badgeLabel: 'Swap Expired',
          badgeVariant: 'neutral',
          icon: <Clock size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
        };
      }
      default: {
        return {
          actionText: `${actorName} updated the schedule`,
          badgeLabel: 'Activity',
          badgeVariant: 'neutral',
          icon: <Clock size={10} color={theme.action.primaryText} strokeWidth={2.6} />,
        };
      }
    }
  }, [
    item.actor.name,
    item.summary,
    item.type,
    theme.brand.accent,
    theme.semantic.error.text,
    theme.semantic.info.text,
    theme.semantic.success.text,
    theme.semantic.warning.text,
    theme.text.muted,
    theme.text.secondary,
  ]);

  const timestampFormatted = useMemo(() => {
    return formatRelativeTimestamp(item.createdAt, timeZone);
  }, [item.createdAt, timeZone]);

  const accessibilityAnnouncement = `${presentation.actionText}. ${presentation.badgeLabel}. ${timestampFormatted}`;

  const actorName = item.actor.name || '';
  const startsWithActor = actorName.length > 0 && presentation.actionText.startsWith(actorName);
  const verb = startsWithActor ? presentation.actionText.slice(actorName.length) : presentation.actionText;
  const isSwap = item.type.startsWith('SWAP_');
  const badgeColor = BADGE_COLORS(theme)[presentation.badgeVariant] ?? (isSwap ? theme.fixed.roleBarBlue : theme.brand.bright);

  const content = (
    <>
      <View style={styles.avatarWrap}>
        <Avatar name={actorName || '?'} size="lg" />
        <View style={[styles.typeBadge, { backgroundColor: badgeColor, borderColor: theme.surface.card }]}>
          {presentation.icon}
        </View>
      </View>

      <View style={styles.body}>
        <Text style={[styles.action, { color: theme.text.primary }]} numberOfLines={2}>
          {startsWithActor ? <Text style={styles.actor}>{actorName}</Text> : null}
          {verb}
        </Text>
        {presentation.detailText ? (
          <Text style={[styles.detail, { color: theme.text.secondary }]} numberOfLines={1}>
            {presentation.detailText}
          </Text>
        ) : null}
      </View>

      <Text style={[styles.time, { color: theme.text.muted }]}>{timestampFormatted}</Text>
    </>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={accessibilityAnnouncement}
        accessibilityHint={accessibilityHint}
        style={({ pressed }) => [
          styles.card,
          { backgroundColor: pressed ? theme.surface.hover : theme.surface.card, borderColor: theme.border.hairline },
          style,
        ]}
      >
        {content}
      </Pressable>
    );
  }

  return (
    <View
      style={[styles.card, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }, style]}
      accessible={true}
      accessibilityRole="text"
      accessibilityLabel={accessibilityAnnouncement}
    >
      {content}
    </View>
  );
});

/** Avatar badge fill per event state: shifts read green, swaps blue, endings red or grey. */
const BADGE_COLORS = (theme: ReturnType<typeof useTheme>['theme']): Partial<Record<BadgeVariant, string>> => ({
  brand: theme.brand.bright,
  success: theme.brand.bright,
  info: theme.fixed.roleBarBlue,
  warning: theme.progress.pending,
  error: theme.accents.red.icon,
  neutral: theme.text.muted,
});

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: radii.card,
    padding: spacing[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    marginBottom: spacing[2],
  },
  avatarWrap: {
    width: 44,
    height: 44,
  },
  typeBadge: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 18,
    height: 18,
    borderRadius: radii.pill,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  action: {
    ...typography.body,
  },
  actor: {
    fontFamily: typography.label.fontFamily,
    fontWeight: '600',
  },
  detail: {
    ...typography.meta,
  },
  time: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
    alignSelf: 'flex-start',
    paddingTop: 2,
  },
});
