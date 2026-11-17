/**
 * Rota UI Component — ActivityTimelineItem
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5 & 12.2
 * Design System: design.md Section 2.3 & SKILL.md Section 4 (compact timeline typography)
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { Calendar, ArrowLeftRight, Users } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';

export type ActivityCategory = 'shift' | 'swap' | 'team';

export interface ActivityTimelineItemProps {
  id: string;
  category: ActivityCategory;
  actorName: string;
  summaryText: string;
  timestampLabel: string;
  detailText?: string;
  isLast?: boolean;
  onPress?: () => void;
  style?: ViewStyle;
}

export const ActivityTimelineItem: React.FC<ActivityTimelineItemProps> = ({
  category,
  actorName,
  summaryText,
  timestampLabel,
  detailText,
  isLast = false,
  onPress,
  style,
}) => {
  const { theme } = useTheme();

  const nodePalette =
    category === 'swap'
      ? theme.semantic.warning
      : category === 'team'
      ? theme.semantic.success
      : theme.semantic.info;

  const NodeIcon =
    category === 'swap'
      ? ArrowLeftRight
      : category === 'team'
      ? Users
      : Calendar;

  const content = (
    <View style={[styles.row, style]}>
      {/* Leading Timeline Rail */}
      <View style={styles.railColumn}>
        <View
          style={[
            styles.nodeCircle,
            {
              backgroundColor: nodePalette.bg,
              borderColor: nodePalette.border,
            },
          ]}
        >
          <NodeIcon size={15} color={nodePalette.text} strokeWidth={2} />
        </View>
        {!isLast ? (
          <View
            style={[
              styles.connectorLine,
              { backgroundColor: theme.border.subtle },
            ]}
          />
        ) : null}
      </View>

      {/* Right Timeline Typography Column */}
      <View
        style={[
          styles.contentColumn,
          !isLast && {
            borderBottomWidth: 1,
            borderBottomColor: theme.border.subtle,
          },
        ]}
      >
        <Text style={[styles.summaryText, { color: theme.text.primary }]}>
          <Text style={styles.actorName}>{actorName}</Text> {summaryText}
        </Text>

        {detailText ? (
          <Text style={[styles.detailText, { color: theme.text.secondary }]}>
            {detailText}
          </Text>
        ) : null}

        <Text style={[styles.timestampText, { color: theme.text.muted }]}>
          {timestampLabel}
        </Text>
      </View>
    </View>
  );

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${actorName} ${summaryText}, ${timestampLabel}`}
        accessibilityHint="Opens related item"
        style={({ pressed }) => [
          pressed && { backgroundColor: theme.surface.inset },
        ]}
      >
        {content}
      </Pressable>
    );
  }

  return content;
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    paddingHorizontal: spacing[4],
    minHeight: 56,
  },
  railColumn: {
    alignItems: 'center',
    marginRight: spacing[3],
    paddingTop: spacing[3],
  },
  nodeCircle: {
    width: 32,
    height: 32,
    borderRadius: radii.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  connectorLine: {
    width: 1.5,
    flex: 1,
    marginTop: spacing[1],
    minHeight: spacing[3],
  },
  contentColumn: {
    flex: 1,
    paddingVertical: spacing[3],
    gap: spacing[1],
  },
  summaryText: {
    ...typography.body,
  },
  actorName: {
    fontFamily: typography.bodyMedium.fontFamily,
    fontWeight: '600',
  },
  detailText: {
    ...typography.caption,
  },
  timestampText: {
    ...typography.meta,
    fontVariant: ['tabular-nums'],
  },
});

