/**
 * Rota UI Components, PasswordChecklist / PasswordStrengthMeter
 * Live rules with check dots, and a five-segment strength meter.
 * These only display what the caller computes; validation rules stay in src/utils.
 * - dotStyle 'outlined' (Change password, Reset password): card list, outlined unmet dot
 * - dotStyle 'filled' (Register): plain list, filled grey unmet dot
 * Authority: REDESIGN_HANDOFF.md section 5 and Appendix A (passwords)
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { Check } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';
import { strings } from '../../strings/en';

export interface PasswordRule {
  label: string;
  met: boolean;
}

export interface PasswordChecklistProps {
  rules: PasswordRule[];
  dotStyle?: 'outlined' | 'filled';
  /** Draw inside a hairline card. */
  inCard?: boolean;
  /** Two columns (Register) or one (Reset, Change password). */
  columns?: 1 | 2;
  accessibilityLabel?: string;
  style?: ViewStyle;
}

export const PasswordChecklist: React.FC<PasswordChecklistProps> = ({
  rules,
  dotStyle = 'outlined',
  inCard = true,
  columns = 1,
  accessibilityLabel,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <View
      accessibilityRole="list"
      accessibilityLabel={accessibilityLabel}
      style={[
        styles.list,
        columns === 2 && styles.grid,
        inCard && [
          styles.card,
          {
            backgroundColor: theme.surface.card,
            borderColor: dotStyle === 'filled' ? theme.border.control : theme.border.hairline,
          },
          dotStyle === 'filled' && styles.cardCompact,
        ],
        style,
      ]}
    >
      {rules.map((rule) => (
        <View
          key={rule.label}
          accessible
          accessibilityLabel={`${rule.label}, ${rule.met ? strings.ui.ruleMet : strings.ui.ruleNotMet}`}
          style={[styles.item, columns === 2 && styles.itemHalf]}
        >
          <View
            style={[
              styles.dot,
              rule.met
                ? { backgroundColor: theme.brand.bright, borderColor: theme.brand.bright }
                : dotStyle === 'filled'
                  ? { backgroundColor: theme.progress.idleDot, borderColor: theme.progress.idleDot }
                  : { backgroundColor: theme.surface.card, borderColor: theme.border.radio },
            ]}
          >
            {rule.met ? <Check size={11} color={theme.action.primaryText} strokeWidth={3.6} /> : null}
          </View>
          <Text
            style={[
              styles.text,
              {
                color: rule.met
                  ? dotStyle === 'filled'
                    ? theme.text.primary
                    : theme.accents.green.fg
                  : dotStyle === 'filled'
                    ? theme.text.muted
                    : theme.text.secondary,
              },
            ]}
          >
            {rule.label}
          </Text>
        </View>
      ))}
    </View>
  );
};

export interface PasswordStrengthMeterProps {
  /** Number of rules met, 0 to 5. */
  level: 0 | 1 | 2 | 3 | 4 | 5;
  /** Already-localised label for the level (empty while the field is empty). */
  label: string;
  /** Bars and label on one row (Register) instead of stacked. */
  inline?: boolean;
  style?: ViewStyle;
}

export const PasswordStrengthMeter: React.FC<PasswordStrengthMeterProps> = ({ level, label, inline = false, style }) => {
  const { theme } = useTheme();
  const fills = [
    theme.progress.track,
    theme.progress.failed,
    theme.progress.failed,
    theme.progress.pending,
    theme.brand.bright,
    theme.action.primaryBg,
  ];
  const textColors = [
    theme.text.muted,
    theme.accents.red.fg,
    theme.accents.red.fg,
    theme.accents.amberAlt.icon,
    theme.action.link,
    theme.action.link,
  ];
  return (
    <View style={[styles.meter, inline && styles.meterInline, style]}>
      <View
        style={[styles.bars, inline && styles.barsInline]}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={label || undefined}
        accessibilityValue={{ min: 0, max: 5, now: level }}
      >
        {[0, 1, 2, 3, 4].map((i) => (
          <View
            key={i}
            style={[styles.bar, { backgroundColor: i < level ? fills[level] : theme.progress.track }]}
          />
        ))}
      </View>
      {label || inline ? (
        <Text
          numberOfLines={1}
          style={[styles.meterLabel, inline && styles.meterLabelInline, { color: textColors[level] }]}
          accessibilityElementsHidden={!label}
          importantForAccessibility={label ? 'yes' : 'no-hide-descendants'}
        >
          {label}
        </Text>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  list: {
    gap: 10,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    rowGap: 10,
    columnGap: 12,
  },
  itemHalf: {
    minWidth: 140,
    width: '46%',
    flexGrow: 1,
  },
  cardCompact: {
    padding: 14,
  },
  card: {
    borderWidth: 1,
    borderRadius: radii.card,
    paddingVertical: 14,
    paddingHorizontal: spacing[4],
  },
  item: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  dot: {
    width: 18,
    height: 18,
    borderRadius: radii.pill,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  text: {
    ...typography.bodySm,
    flex: 1,
  },
  meter: {
    gap: 6,
  },
  meterInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  meterLabelInline: {
    minWidth: 88,
    flexShrink: 0,
    textAlign: 'right',
  },
  barsInline: {
    flex: 1,
  },
  bars: {
    flexDirection: 'row',
    gap: 4,
  },
  bar: {
    flex: 1,
    height: 6,
    borderRadius: radii.pill,
  },
  meterLabel: {
    ...typography.label,
    fontSize: 12,
    lineHeight: 16,
  },
});
