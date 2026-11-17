/**
 * Rota UI Component — ActivityItemCard
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5, Section 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7 & SKILL.md Section 4
 */

import React, { useMemo } from 'react';
import { StyleSheet, Text, View, ViewStyle } from 'react-native';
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
import { elevation, radii, spacing } from '../../theme/spacing';
import { StatusBadge, BadgeVariant } from './StatusBadge';
import { strings } from '../../strings/en';

export interface ActivityItemCardProps {
  item: ActivityItem;
  timeZone?: string;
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
    return new Intl.DateTimeFormat('en-GB', {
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

export const ActivityItemCard: React.FC<ActivityItemCardProps> = ({
  item,
  timeZone,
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
          .join(' — ');

        return {
          actionText: `${actorName} ${strings.activity.types.shiftCreated}`,
          badgeLabel: 'Shift Created',
          badgeVariant: 'brand',
          icon: <Calendar size={18} color={theme.brand.accent} strokeWidth={2} />,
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
          icon: <Edit2 size={18} color={theme.semantic.info.text} strokeWidth={2} />,
          detailText: detail,
        };
      }
      case 'SHIFT_DELETED': {
        return {
          actionText: `${actorName} ${strings.activity.types.shiftDeleted}`,
          badgeLabel: 'Shift Deleted',
          badgeVariant: 'error',
          icon: <Trash2 size={18} color={theme.semantic.error.text} strokeWidth={2} />,
        };
      }
      case 'SWAP_REQUESTED': {
        const target = typeof summary.targetName === 'string' ? summary.targetName : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapRequested}`,
          badgeLabel: 'Swap Requested',
          badgeVariant: 'warning',
          icon: <ArrowLeftRight size={18} color={theme.semantic.warning.text} strokeWidth={2} />,
          detailText: target ? `With ${target}` : undefined,
        };
      }
      case 'SWAP_ACCEPTED': {
        return {
          actionText: `${actorName} ${strings.activity.types.swapAccepted}`,
          badgeLabel: 'Colleague Accepted',
          badgeVariant: 'info',
          icon: <CheckCircle2 size={18} color={theme.semantic.info.text} strokeWidth={2} />,
        };
      }
      case 'SWAP_DECLINED': {
        return {
          actionText: `${actorName} ${strings.activity.types.swapDeclined}`,
          badgeLabel: 'Colleague Declined',
          badgeVariant: 'neutral',
          icon: <XCircle size={18} color={theme.text.muted} strokeWidth={2} />,
        };
      }
      case 'SWAP_APPROVED': {
        const reason = typeof summary.reason === 'string' ? summary.reason : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapApproved}`,
          badgeLabel: 'Swap Approved',
          badgeVariant: 'success',
          icon: <CheckCircle2 size={18} color={theme.semantic.success.text} strokeWidth={2} />,
          detailText: reason ? `Reason: ${reason}` : undefined,
        };
      }
      case 'SWAP_REJECTED': {
        const reason = typeof summary.reason === 'string' ? summary.reason : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapRejected}`,
          badgeLabel: 'Swap Rejected',
          badgeVariant: 'error',
          icon: <XCircle size={18} color={theme.semantic.error.text} strokeWidth={2} />,
          detailText: reason ? `Reason: ${reason}` : undefined,
        };
      }
      case 'SWAP_CANCELLED': {
        const reason = typeof summary.cancelReason === 'string' ? summary.cancelReason : undefined;
        return {
          actionText: `${actorName} ${strings.activity.types.swapCancelled}`,
          badgeLabel: 'Swap Cancelled',
          badgeVariant: 'neutral',
          icon: <AlertCircle size={18} color={theme.text.muted} strokeWidth={2} />,
          detailText: reason,
        };
      }
      case 'SWAP_EXPIRED': {
        return {
          actionText: strings.activity.types.swapExpired,
          badgeLabel: 'Swap Expired',
          badgeVariant: 'neutral',
          icon: <Clock size={18} color={theme.text.muted} strokeWidth={2} />,
        };
      }
      default: {
        return {
          actionText: `${actorName} updated the schedule`,
          badgeLabel: 'Activity',
          badgeVariant: 'neutral',
          icon: <Clock size={18} color={theme.text.secondary} strokeWidth={2} />,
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

  return (
    <View
      style={[
        styles.cardContainer,
        {
          backgroundColor: theme.surface.card,
          borderColor: theme.border.subtle,
        },
        style,
      ]}
      accessible={true}
      accessibilityRole="text"
      accessibilityLabel={accessibilityAnnouncement}
    >
      <View style={styles.topRow}>
        <View style={styles.iconAndHeader}>
          <View
            style={[
              styles.iconWrapper,
              { backgroundColor: theme.canvas.subtle },
            ]}
          >
            {presentation.icon}
          </View>
          <View style={styles.titleColumn}>
            <Text
              style={[styles.actionText, { color: theme.text.primary }]}
              numberOfLines={2}
            >
              {presentation.actionText}
            </Text>
            <Text
              style={[
                styles.timestampText,
                typography.numeralMd,
                { color: theme.text.secondary },
              ]}
            >
              {timestampFormatted}
            </Text>
          </View>
        </View>

        <StatusBadge
          label={presentation.badgeLabel}
          variant={presentation.badgeVariant}
          size="sm"
        />
      </View>

      {presentation.detailText ? (
        <View
          style={[
            styles.detailBox,
            { backgroundColor: theme.canvas.subtle, borderColor: theme.border.subtle },
          ]}
        >
          <Text
            style={[styles.detailText, { color: theme.text.secondary }]}
            numberOfLines={2}
          >
            {presentation.detailText}
          </Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    borderRadius: radii.md,
    borderWidth: 1,
    padding: spacing[3],
    marginBottom: spacing[3],
    ...elevation.level1,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: spacing[2],
  },
  iconAndHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    flex: 1,
  },
  iconWrapper: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleColumn: {
    flex: 1,
    gap: 2,
  },
  actionText: {
    ...typography.bodyMedium,
    fontWeight: '600',
    flexWrap: 'wrap',
  },
  timestampText: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
  detailBox: {
    marginTop: spacing[2],
    paddingHorizontal: spacing[2],
    paddingVertical: spacing[1],
    borderRadius: radii.sm,
    borderWidth: 1,
  },
  detailText: {
    ...typography.meta,
  },
});
