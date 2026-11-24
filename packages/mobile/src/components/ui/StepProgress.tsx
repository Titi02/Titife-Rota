/**
 * Rota UI Components, StepProgress / StepTimeline
 * Views of the swap state machine (PENDING_COLLEAGUE, PENDING_MANAGER, APPROVED or DECLINED).
 * They only draw what the caller passes; the state machine itself is unchanged.
 * - StepProgress: three 5pt bars with a caption (Swaps list)
 * - StepTimeline: vertical list of steps with dots and connecting lines (Swap detail)
 * Authority: REDESIGN_HANDOFF.md sections 5 and 10; design-reference Swaps, SwapDetail
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { Check, X } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii } from '../../theme/spacing';

export type StepTone = 'pending' | 'review' | 'done' | 'failed';

export interface StepProgressProps {
  /** Number of filled segments, 0 to total. */
  filled: number;
  total?: number;
  tone: StepTone;
  /** Caption after the bars, for example "Step 2 of 3" or "Complete". */
  caption?: string;
  style?: ViewStyle;
}

export const StepProgress: React.FC<StepProgressProps> = ({ filled, total = 3, tone, caption, style }) => {
  const { theme } = useTheme();
  const color = theme.progress[tone];
  return (
    <View
      style={[styles.row, style]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={caption}
      accessibilityValue={{ min: 0, max: total, now: filled }}
    >
      <View style={styles.bars}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={[styles.bar, { backgroundColor: i < filled ? color : theme.progress.track }]} />
        ))}
      </View>
      {caption ? <Text style={[styles.caption, { color: theme.text.muted }]}>{caption}</Text> : null}
    </View>
  );
};

export type TimelineStepKind = 'done' | 'failed' | 'current' | 'waiting';

export interface TimelineStep {
  title: string;
  note?: string;
  kind: TimelineStepKind;
  /** Announced state, for example "done" or "current". */
  stateLabel: string;
}

export const StepTimeline: React.FC<{ steps: TimelineStep[]; style?: ViewStyle }> = ({ steps, style }) => {
  const { theme } = useTheme();
  return (
    <View accessibilityRole="list" style={style}>
      {steps.map((step, index) => {
        const last = index === steps.length - 1;
        const dotStyle =
          step.kind === 'done'
            ? { backgroundColor: theme.progress.done }
            : step.kind === 'failed'
            ? { backgroundColor: theme.progress.failed }
            : step.kind === 'current'
            ? { backgroundColor: theme.progress.nowBg, borderWidth: 2, borderColor: theme.progress.pending }
            : { backgroundColor: theme.surface.card, borderWidth: 2, borderColor: theme.progress.waitBorder };
        const muted = step.kind === 'waiting';
        return (
          <View
            key={`${step.title}-${index}`}
            style={styles.item}
            accessible
            accessibilityLabel={[step.title, step.note, step.stateLabel].filter(Boolean).join(', ')}
          >
            <View style={styles.rail}>
              <View style={[styles.dot, dotStyle]}>
                {step.kind === 'done' ? <Check size={14} color={theme.action.primaryText} strokeWidth={3.2} /> : null}
                {step.kind === 'failed' ? <X size={14} color={theme.action.primaryText} strokeWidth={3.2} /> : null}
                {step.kind === 'current' ? (
                  <View style={[styles.nowDot, { backgroundColor: theme.progress.pending }]} />
                ) : null}
              </View>
              {!last ? (
                <View
                  style={[
                    styles.line,
                    { backgroundColor: step.kind === 'done' ? theme.progress.done : theme.progress.line },
                  ]}
                />
              ) : null}
            </View>
            <View style={[styles.copy, !last && styles.copySpacing]}>
              <Text style={[styles.title, { color: muted ? theme.text.muted : theme.text.primary }]}>{step.title}</Text>
              {step.note ? (
                <Text
                  style={[styles.note, { color: step.kind === 'failed' ? theme.accents.red.fg : theme.text.muted }]}
                >
                  {step.note}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bars: {
    flex: 1,
    flexDirection: 'row',
    gap: 4,
  },
  bar: {
    flex: 1,
    height: 5,
    borderRadius: radii.pill,
  },
  caption: {
    ...typography.meta,
  },
  item: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'stretch',
  },
  rail: {
    width: 28,
    alignItems: 'center',
  },
  dot: {
    width: 28,
    height: 28,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nowDot: {
    width: 8,
    height: 8,
    borderRadius: radii.pill,
  },
  line: {
    flex: 1,
    width: 2,
    marginVertical: 4,
    borderRadius: 2,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
    paddingTop: 4,
  },
  copySpacing: {
    paddingBottom: 16,
  },
  title: {
    ...typography.label,
    fontSize: 14,
    lineHeight: 20,
  },
  note: {
    ...typography.meta,
  },
});
