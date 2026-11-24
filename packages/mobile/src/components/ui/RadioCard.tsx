/**
 * Rota UI Components, RadioDot / RadioCard / RadioRow
 * Selected state: brand-bright 2pt border, selected tint fill, filled dot with a white check.
 * Unselected: card fill, 1pt control border, outlined dot.
 * - RadioCard: role cards (Invite staff), plan tiers (Plan picker, with an optional top-edge pill)
 * - RadioRow: list rows (Language, Time zone), usable inside ListGroup
 * Authority: REDESIGN_HANDOFF.md section 5; design-reference InviteStaff, PlanPicker, Language
 */

import React from 'react';
import { View, Text, Pressable, StyleSheet, ViewStyle } from 'react-native';
import { Check } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';

export const RadioDot: React.FC<{ selected: boolean; size?: 20 | 24 }> = ({ selected, size = 20 }) => {
  const { theme } = useTheme();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.dot,
        {
          width: size,
          height: size,
          backgroundColor: selected ? theme.brand.bright : theme.surface.card,
          borderColor: selected ? theme.brand.bright : theme.border.radio,
        },
      ]}
    >
      {selected ? <Check size={size === 24 ? 12 : 11} color={theme.action.primaryText} strokeWidth={3.6} /> : null}
    </View>
  );
};

export interface RadioCardProps {
  title: string;
  description?: string;
  selected: boolean;
  onPress: () => void;
  isDisabled?: boolean;
  /** Pill that sits on the card's top edge (for example "Most popular"). */
  topBadge?: string;
  /** Extra content under the description (price, chips, feature list). */
  children?: React.ReactNode;
  /** 'compact' = radius 16, padding 12 (role cards); 'large' = radius 20, padding 15 (plan tiers). */
  size?: 'compact' | 'large';
  accessibilityLabel?: string;
  style?: ViewStyle;
}

export const RadioCard: React.FC<RadioCardProps> = ({
  title,
  description,
  selected,
  onPress,
  isDisabled = false,
  topBadge,
  children,
  size = 'compact',
  accessibilityLabel,
  style,
}) => {
  const { theme } = useTheme();
  const large = size === 'large';
  // Keep content from shifting when the border grows from 1 to 2.
  const pad = large ? 15 : 12;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel ?? (description ? `${title}, ${description}` : title)}
      accessibilityState={{ checked: selected, disabled: isDisabled }}
      aria-checked={selected}
      style={({ pressed }) => [
        styles.card,
        {
          borderRadius: large ? radii.group : radii.card,
          padding: selected ? pad - 1 : pad,
          paddingTop: (selected ? pad - 1 : pad) + (topBadge ? 5 : 0),
          borderWidth: selected ? 2 : 1,
          borderColor: selected ? theme.brand.bright : theme.border.control,
          backgroundColor: selected ? theme.surface.selected : theme.surface.card,
        },
        selected && large && { shadowColor: theme.shadow.card, shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.08, shadowRadius: 18, elevation: 2 },
        pressed && !selected && { backgroundColor: theme.surface.hover },
        isDisabled && styles.disabled,
        style,
      ]}
    >
      {topBadge ? (
        <View style={[styles.topBadge, { backgroundColor: theme.action.primaryBg }]}>
          <Text style={[styles.topBadgeText, { color: theme.action.primaryText }]}>{topBadge}</Text>
        </View>
      ) : null}
      <View style={styles.cardHeader}>
        <Text style={[large ? styles.titleLarge : styles.title, { color: theme.text.primary }]}>{title}</Text>
        <RadioDot selected={selected} size={large ? 24 : 20} />
      </View>
      {description ? (
        <Text style={[styles.description, { color: theme.text.secondary }]}>{description}</Text>
      ) : null}
      {children}
    </Pressable>
  );
};

export interface RadioRowProps {
  title: string;
  subtitle?: string;
  leading?: React.ReactNode;
  selected: boolean;
  onPress?: () => void;
  isDisabled?: boolean;
  /** Replaces the radio dot (for example a "Soon" badge on unavailable options). */
  trailing?: React.ReactNode;
  /** Injected by ListGroup. */
  showDivider?: boolean;
  style?: ViewStyle;
}

export const RadioRow: React.FC<RadioRowProps> = ({
  title,
  subtitle,
  leading,
  selected,
  onPress,
  isDisabled = false,
  trailing,
  showDivider = false,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="radio"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title}
      accessibilityState={{ checked: selected, disabled: isDisabled }}
      aria-checked={selected}
      style={({ pressed }) => [
        styles.row,
        { backgroundColor: selected ? theme.surface.selected : theme.surface.card },
        showDivider && { borderBottomWidth: 1, borderBottomColor: theme.border.divider },
        pressed && !selected && { backgroundColor: theme.surface.hover },
        style,
      ]}
    >
      {leading ?? null}
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: isDisabled ? theme.text.muted : theme.text.primary }]}>{title}</Text>
        {subtitle ? <Text style={[styles.rowSubtitle, { color: theme.text.muted }]}>{subtitle}</Text> : null}
      </View>
      {trailing ?? <RadioDot selected={selected} />}
    </Pressable>
  );
};

const styles = StyleSheet.create({
  dot: {
    borderRadius: radii.pill,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  card: {
    gap: 6,
    minHeight: 48,
  },
  topBadge: {
    position: 'absolute',
    top: -11,
    alignSelf: 'center',
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  topBadgeText: {
    ...typography.badge,
    letterSpacing: 0,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing[2],
  },
  title: {
    ...typography.cardTitle,
  },
  titleLarge: {
    ...typography.headline,
  },
  description: {
    ...typography.meta,
    lineHeight: 17,
  },
  disabled: {
    opacity: 0.5,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 64,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    ...typography.cardTitle,
  },
  rowSubtitle: {
    ...typography.meta,
  },
});
