/**
 * Rota UI Component — ListSkeleton
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.5, 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 8.1 & SKILL.md Section 4
 */

import React, { useEffect, useRef } from 'react';
import { Animated, View, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { spacing, radii } from '../../theme/spacing';

export type SkeletonVariant = 'shift' | 'swap' | 'activity' | 'member';

export interface ListSkeletonProps {
  count?: number;
  variant?: SkeletonVariant;
  style?: ViewStyle;
}

export const ListSkeleton: React.FC<ListSkeletonProps> = ({
  count = 4,
  variant = 'shift',
  style,
}) => {
  const { theme } = useTheme();
  const reducedMotion = useReducedMotion();
  const pulse = useRef(new Animated.Value(0.65)).current;

  useEffect(() => {
    if (reducedMotion) {
      pulse.setValue(0.65);
      return;
    }

    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.9,
          duration: 650,
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 650,
          useNativeDriver: true,
        }),
      ])
    );

    anim.start();
    return () => anim.stop();
  }, [pulse, reducedMotion]);

  const blockColor = theme.border.subtle;

  const renderSkeletonItem = (index: number) => {
    if (variant === 'activity') {
      return (
        <View
          key={index}
          style={[
            styles.activityRow,
            { borderBottomColor: theme.border.subtle },
          ]}
        >
          <Animated.View
            style={[
              styles.activityCircle,
              { backgroundColor: blockColor, opacity: pulse },
            ]}
          />
          <View style={styles.flexOne}>
            <Animated.View
              style={[
                styles.barLg,
                { backgroundColor: blockColor, opacity: pulse, width: '78%' },
              ]}
            />
            <Animated.View
              style={[
                styles.barSm,
                { backgroundColor: blockColor, opacity: pulse, width: '42%' },
              ]}
            />
          </View>
        </View>
      );
    }

    if (variant === 'swap') {
      return (
        <View
          key={index}
          style={[
            styles.cardShell,
            { backgroundColor: theme.surface.card, borderColor: theme.border.subtle },
          ]}
        >
          <View style={styles.rowBetween}>
            <Animated.View
              style={[styles.barSm, { backgroundColor: blockColor, opacity: pulse, width: '35%' }]}
            />
            <Animated.View
              style={[styles.pillSm, { backgroundColor: blockColor, opacity: pulse }]}
            />
          </View>
          <Animated.View
            style={[
              styles.insetBlock,
              { backgroundColor: theme.surface.inset, opacity: pulse },
            ]}
          />
          <Animated.View
            style={[styles.barSm, { backgroundColor: blockColor, opacity: pulse, width: '55%' }]}
          />
        </View>
      );
    }

    if (variant === 'member') {
      return (
        <View
          key={index}
          style={[
            styles.memberRow,
            { backgroundColor: theme.surface.card, borderColor: theme.border.subtle },
          ]}
        >
          <Animated.View
            style={[styles.avatarCircle, { backgroundColor: blockColor, opacity: pulse }]}
          />
          <View style={styles.flexOne}>
            <Animated.View
              style={[styles.barMd, { backgroundColor: blockColor, opacity: pulse, width: '55%' }]}
            />
            <Animated.View
              style={[styles.barSm, { backgroundColor: blockColor, opacity: pulse, width: '30%' }]}
            />
          </View>
          <Animated.View
            style={[styles.pillSm, { backgroundColor: blockColor, opacity: pulse }]}
          />
        </View>
      );
    }

    // Default: 'shift' skeleton matching ShiftCard anatomy
    return (
      <View
        key={index}
        style={[
          styles.cardShell,
          { backgroundColor: theme.surface.card, borderColor: theme.border.subtle },
        ]}
      >
        <View style={styles.rowBetween}>
          <View style={styles.rowAlign}>
            <Animated.View
              style={[styles.avatarSmCircle, { backgroundColor: blockColor, opacity: pulse }]}
            />
            <Animated.View
              style={[styles.barMd, { backgroundColor: blockColor, opacity: pulse, width: 120 }]}
            />
          </View>
          <Animated.View
            style={[styles.pillSm, { backgroundColor: blockColor, opacity: pulse }]}
          />
        </View>
        <Animated.View
          style={[styles.barSm, { backgroundColor: blockColor, opacity: pulse, width: '48%' }]}
        />
        <View style={[styles.footerDivider, { borderTopColor: theme.border.subtle }]}>
          <Animated.View
            style={[styles.barSm, { backgroundColor: blockColor, opacity: pulse, width: 110 }]}
          />
          <Animated.View
            style={[styles.pillXs, { backgroundColor: blockColor, opacity: pulse }]}
          />
        </View>
      </View>
    );
  };

  return (
    <View
      style={style}
      accessible={true}
      accessibilityRole="progressbar"
      accessibilityLabel="Loading list items"
    >
      {Array.from({ length: count }, (_, idx) => renderSkeletonItem(idx))}
    </View>
  );
};

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[2],
  },
  rowAlign: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  cardShell: {
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[4],
    marginBottom: spacing[3],
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.lg,
    borderWidth: 1,
    padding: spacing[3],
    marginBottom: spacing[2],
    gap: spacing[3],
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing[3],
    borderBottomWidth: 1,
    gap: spacing[3],
  },
  activityCircle: {
    width: 32,
    height: 32,
    borderRadius: radii.full,
  },
  avatarCircle: {
    width: 36,
    height: 36,
    borderRadius: radii.full,
  },
  avatarSmCircle: {
    width: 28,
    height: 28,
    borderRadius: radii.full,
    marginRight: spacing[2],
  },
  insetBlock: {
    height: 40,
    borderRadius: radii.md,
    marginBottom: spacing[2],
  },
  barLg: {
    height: 16,
    borderRadius: radii.sm,
    marginBottom: spacing[2],
  },
  barMd: {
    height: 14,
    borderRadius: radii.sm,
    marginBottom: spacing[1],
  },
  barSm: {
    height: 12,
    borderRadius: radii.sm,
  },
  pillSm: {
    width: 72,
    height: 20,
    borderRadius: radii.full,
  },
  pillXs: {
    width: 44,
    height: 20,
    borderRadius: radii.full,
  },
  footerDivider: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    paddingTop: spacing[2],
    marginTop: spacing[2],
  },
});

