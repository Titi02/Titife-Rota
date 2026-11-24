/**
 * Rota UI Component, ProfileSummaryCard
 * Mint card at the top of Settings: a 64pt avatar with a white ring, the display name, the email,
 * and a row of pills (role, plus anything passed as children such as an "Unverified" badge).
 * Authority: REDESIGN_HANDOFF.md section 7 row 16; design-reference Settings profile section
 */

import React from 'react';
import { View, Text, StyleSheet, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeContext';
import { typography } from '../../theme/typography';
import { radii, spacing } from '../../theme/spacing';
import { Avatar } from './Avatar';
import { OwnerBadge } from './OwnerBadge';

export interface ProfileSummaryCardProps {
  name: string;
  email?: string | null;
  roleLabel: string;
  /** 'owner' draws the dark Owner pill; 'plain' a card-coloured pill (Manager, Staff). */
  roleTone?: 'owner' | 'plain';
  /** 64 (Settings) or 72 (Member detail). */
  avatarSize?: 'xl' | 'xxl';
  /** Extra pills after the role pill. */
  children?: React.ReactNode;
  /** Content below the pills (for example a Verify email action). */
  footer?: React.ReactNode;
  style?: ViewStyle;
}

export const ProfileSummaryCard: React.FC<ProfileSummaryCardProps> = ({
  name,
  email,
  roleLabel,
  roleTone = 'owner',
  avatarSize = 'xl',
  children,
  footer,
  style,
}) => {
  const { theme } = useTheme();
  return (
    <View
      accessibilityRole="summary"
      style={[styles.card, { backgroundColor: theme.brand.subtleBg }, style]}
    >
      <View style={styles.row}>
        <Avatar name={name} size={avatarSize} style={{ ...styles.avatar, borderColor: theme.surface.card }} />
        <View style={styles.text}>
          <Text style={[styles.name, { color: theme.text.primary }]} numberOfLines={2}>
            {name}
          </Text>
          {email ? (
            <Text style={[styles.email, { color: theme.brand.subtleText }]} numberOfLines={1}>
              {email}
            </Text>
          ) : null}
          <View style={styles.pills}>
            {roleTone === 'owner' ? <OwnerBadge label={roleLabel} /> : <HeroPill label={roleLabel} />}
            {children}
          </View>
        </View>
      </View>
      {footer ?? null}
    </View>
  );
};

/** Card-coloured pill for use on the mint profile card; optional leading status dot. */
export const HeroPill: React.FC<{ label: string; showDot?: boolean }> = ({ label, showDot = false }) => {
  const { theme } = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: theme.surface.card }]}>
      {showDot ? <View style={[styles.pillDot, { backgroundColor: theme.brand.bright }]} /> : null}
      <Text style={[styles.pillText, { color: theme.brand.subtleText }]}>{label}</Text>
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: radii.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  pillDot: {
    width: 6,
    height: 6,
    borderRadius: radii.pill,
  },
  pillText: {
    ...typography.badgeLg,
  },
  card: {
    borderRadius: 24,
    padding: 18,
    gap: spacing[3],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  avatar: {
    borderWidth: 3,
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  name: {
    ...typography.title2,
  },
  email: {
    ...typography.bodySm,
  },
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
});
