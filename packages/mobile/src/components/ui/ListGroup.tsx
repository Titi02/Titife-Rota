/**
 * Rota UI Components, SectionLabel / ListGroup / ListRow
 * Grouped rows with dividers (design-reference Settings, NotificationSettings, Language):
 * - SectionLabel: uppercase 12pt label above a group, text.muted, +0.4 tracking
 * - ListGroup: card surface, hairline border, radius 16; draws dividers between rows
 * - ListRow: 60pt row, optional leading tile, title and subtitle, optional accessory,
 *   and a trailing chevron, value, or custom control
 * Authority: REDESIGN_HANDOFF.md section 5 (new components)
 */

import React from 'react';
import {
  View,
  Text,
  Pressable,
  StyleSheet,
  ViewStyle,
  AccessibilityRole,
  AccessibilityState,
} from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { spacing, radii } from '../../theme/spacing';

export const SectionLabel: React.FC<{ label: string; style?: ViewStyle }> = ({ label, style }) => {
  const { theme } = useTheme();
  return (
    <Text accessibilityRole="header" style={[styles.sectionLabel, { color: theme.text.muted }, style]}>
      {label}
    </Text>
  );
};

export interface ListGroupProps {
  /** Optional section label drawn above the group. */
  label?: string;
  children: React.ReactNode;
  style?: ViewStyle;
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
}

/** Rows that accept the divider flag ListGroup injects. */
interface DividerAware {
  showDivider?: boolean;
}

export const ListGroup: React.FC<ListGroupProps> = ({
  label,
  children,
  style,
  accessibilityRole,
  accessibilityLabel,
}) => {
  const { theme } = useTheme();
  const rows = React.Children.toArray(children).filter(React.isValidElement) as React.ReactElement<DividerAware>[];

  return (
    <View style={[styles.section, style]}>
      {label ? <SectionLabel label={label} /> : null}
      <View
        accessibilityRole={accessibilityRole}
        accessibilityLabel={accessibilityLabel ?? label}
        style={[styles.group, { backgroundColor: theme.surface.card, borderColor: theme.border.hairline }]}
      >
        {rows.map((row, index) =>
          React.cloneElement(row, {
            showDivider: row.props.showDivider ?? index < rows.length - 1,
          })
        )}
      </View>
    </View>
  );
};

export interface ListRowProps extends DividerAware {
  title: string;
  /** Small inline element drawn right after the title (for example a "You" tag). */
  titleAccessory?: React.ReactNode;
  subtitle?: string;
  /** Leading element, usually an IconTile or Avatar. */
  leading?: React.ReactNode;
  /** Element before the trailing control (for example an "Owner only" badge). */
  accessory?: React.ReactNode;
  /** Plain value text before the chevron (for example the current time zone). */
  value?: string;
  /** 'chevron' (default when onPress is set), 'none', or a custom node such as a switch. */
  trailing?: 'chevron' | 'none' | React.ReactNode;
  onPress?: () => void;
  isSelected?: boolean;
  isDisabled?: boolean;
  /** Title colour override (for example destructive rows). */
  titleColor?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  style?: ViewStyle;
}

export const ListRow: React.FC<ListRowProps> = React.memo(({
  title,
  titleAccessory,
  subtitle,
  leading,
  accessory,
  value,
  trailing,
  onPress,
  isSelected = false,
  isDisabled = false,
  titleColor,
  showDivider = false,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole,
  accessibilityState,
  style,
}) => {
  const { theme } = useTheme();
  const resolvedTrailing = trailing ?? (onPress ? 'chevron' : 'none');

  const content = (
    <>
      {leading ?? null}
      <View style={styles.textBlock}>
        {titleAccessory ? (
          <View style={styles.titleRow}>
            <Text style={[styles.title, styles.titleShrink, { color: titleColor ?? theme.text.primary }]} numberOfLines={2}>
              {title}
            </Text>
            {titleAccessory}
          </View>
        ) : (
          <Text style={[styles.title, { color: titleColor ?? theme.text.primary }]} numberOfLines={2}>
            {title}
          </Text>
        )}
        {subtitle ? (
          <Text style={[styles.subtitle, { color: theme.text.muted }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {accessory ?? null}
      {value ? (
        <Text style={[styles.value, { color: theme.text.secondary }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {resolvedTrailing === 'chevron' ? (
        <ChevronRight size={16} color={theme.text.placeholder} strokeWidth={2} />
      ) : resolvedTrailing === 'none' ? null : (
        resolvedTrailing
      )}
    </>
  );

  const rowStyle = [
    styles.row,
    { backgroundColor: isSelected ? theme.surface.selected : theme.surface.card },
    showDivider && { borderBottomWidth: 1, borderBottomColor: theme.border.divider },
    isDisabled && styles.disabled,
    style,
  ];

  if (!onPress) {
    return (
      <View
        style={rowStyle}
        accessible={Boolean(accessibilityLabel)}
        accessibilityLabel={accessibilityLabel}
        accessibilityRole={accessibilityRole}
        accessibilityState={accessibilityState}
      >
        {content}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole={accessibilityRole ?? 'button'}
      accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: isDisabled, ...accessibilityState }}
      style={({ pressed }) => [rowStyle, pressed && !isSelected && { backgroundColor: theme.surface.hover }]}
    >
      {content}
    </Pressable>
  );
});

/**
 * One row of a grouped card drawn inside a virtualised list (FlashList), where the rows cannot
 * share a single ListGroup parent. The first item draws the top edge and corners, the last the
 * bottom edge and corners, so consecutive items read as one grouped card.
 */
export const ListGroupItemFrame: React.FC<{
  isFirst: boolean;
  isLast: boolean;
  children: React.ReactNode;
  style?: ViewStyle;
}> = ({ isFirst, isLast, children, style }) => {
  const { theme } = useTheme();
  return (
    <View
      style={[
        styles.itemFrame,
        { backgroundColor: theme.surface.card, borderColor: theme.border.hairline },
        isFirst && styles.itemFirst,
        isLast && styles.itemLast,
        style,
      ]}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  itemFrame: {
    borderLeftWidth: 1,
    borderRightWidth: 1,
    overflow: 'hidden',
  },
  itemFirst: {
    borderTopWidth: 1,
    borderTopLeftRadius: radii.card,
    borderTopRightRadius: radii.card,
  },
  itemLast: {
    borderBottomWidth: 1,
    borderBottomLeftRadius: radii.card,
    borderBottomRightRadius: radii.card,
  },
  sectionLabel: {
    ...typography.sectionLabel,
  },
  section: {
    gap: spacing[2],
  },
  group: {
    borderRadius: radii.card,
    borderWidth: 1,
    overflow: 'hidden',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: 14,
    paddingVertical: spacing[3],
    minHeight: 60,
  },
  textBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    ...typography.cardTitle,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  titleShrink: {
    flexShrink: 1,
  },
  subtitle: {
    ...typography.meta,
  },
  value: {
    ...typography.bodySm,
    maxWidth: '45%',
  },
  disabled: {
    opacity: 0.55,
  },
});
