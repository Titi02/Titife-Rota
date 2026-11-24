/**
 * Rota Design System, Typography Tokens (redesign)
 * Authority: REDESIGN_HANDOFF.md section 4.5
 *
 * Headings use Plus Jakarta Sans (600, 700, 800). Body uses Inter (400, 500, 600).
 * Roles the design draws at Inter 700 (section labels, active tab label, some badges)
 * render with Inter 600, because only the six families below are registered.
 */

import { Platform, TextStyle } from 'react-native';

export const FONT_FAMILIES = {
  headingSemiBold: 'PlusJakartaSans_600SemiBold',
  headingBold: 'PlusJakartaSans_700Bold',
  headingExtraBold: 'PlusJakartaSans_800ExtraBold',
  bodyRegular: 'Inter_400Regular',
  bodyMedium: 'Inter_500Medium',
  bodySemiBold: 'Inter_600SemiBold',
  bodyExtraBold: 'Inter_800ExtraBold',
} as const;

/**
 * Android native TextView applies vertical font padding by default,
 * skewing vertical alignment in buttons, inputs, and status chips.
 */
export const androidTextMetrics: TextStyle =
  Platform.OS === 'android'
    ? {
      includeFontPadding: false,
      textAlignVertical: 'center',
    }
    : {};

const TABULAR = ['tabular-nums' as const];

export const typography = {
  /** Auth hero title: Jakarta 800, 30/36, -0.8. */
  display: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: '800' as const,
    letterSpacing: -0.8,
    ...androidTextMetrics,
  },
  /** Tab screen title and greeting name: Jakarta 800, 26/32, -0.6. */
  title1: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '800' as const,
    letterSpacing: -0.6,
    ...androidTextMetrics,
  },
  /** Pushed screen title: Jakarta 800, 20, -0.3. */
  title2: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 20,
    lineHeight: 26,
    fontWeight: '800' as const,
    letterSpacing: -0.3,
    ...androidTextMetrics,
  },
  /** Team name in the tab header, sheet titles: Jakarta 800, 18. */
  title3: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '800' as const,
    letterSpacing: -0.3,
    ...androidTextMetrics,
  },
  /** Big figure (stat, price line): Jakarta 800, 22. */
  figure: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800' as const,
    letterSpacing: -0.4,
    fontVariant: TABULAR,
    ...androidTextMetrics,
  },
  /** Largest figure (price total): Jakarta 800, 28. */
  figureLg: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '800' as const,
    letterSpacing: -0.6,
    fontVariant: TABULAR,
    ...androidTextMetrics,
  },
  /** Card title / list primary (large): Inter 600, 16. */
  headline: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  /** Card title / list primary: Inter 600, 15. */
  cardTitle: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  /** Button label: Inter 600, 15. */
  button: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  /** Body large: Inter 400, 15/22. */
  bodyLg: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400' as const,
    ...androidTextMetrics,
  },
  /** Body: Inter 400, 14/20. */
  body: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '400' as const,
    ...androidTextMetrics,
  },
  /** Body small (subtitles, helper text): Inter 400, 13/19. */
  bodySm: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '400' as const,
    ...androidTextMetrics,
  },
  bodyMedium: {
    fontFamily: FONT_FAMILIES.bodyMedium,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500' as const,
    ...androidTextMetrics,
  },
  /** Form label: Inter 600, 13, text.strong. */
  label: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  /** Section label: uppercase, +0.4 tracking, text.muted. */
  sectionLabel: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600' as const,
    letterSpacing: 0.4,
    textTransform: 'uppercase' as const,
    ...androidTextMetrics,
  },
  caption: {
    fontFamily: FONT_FAMILIES.bodyMedium,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500' as const,
    letterSpacing: 0.1,
    ...androidTextMetrics,
  },
  meta: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '400' as const,
    letterSpacing: 0.1,
    ...androidTextMetrics,
  },
  /** Badge / tag: Inter 600, 11. */
  badge: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600' as const,
    letterSpacing: 0.2,
    ...androidTextMetrics,
  },
  /** Badge / tag large: Inter 600, 12. */
  badgeLg: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  /** Tab label: Inter 600, 11. */
  tabLabel: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  numeralLg: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600' as const,
    fontVariant: TABULAR,
    ...androidTextMetrics,
  },
  numeralMd: {
    fontFamily: FONT_FAMILIES.bodyMedium,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500' as const,
    fontVariant: TABULAR,
    ...androidTextMetrics,
  },
  /** Welcome hero headline: Inter 800, 32/34.5, -0.9. */
  welcomeHeadline: {
    fontFamily: FONT_FAMILIES.bodyExtraBold,
    fontSize: 32,
    lineHeight: 34.5,
    fontWeight: '800' as const,
    letterSpacing: -0.9,
    ...androidTextMetrics,
  },
  /** Welcome brand wordmark: Jakarta 800, 22/28, -0.4. */
  welcomeWordmark: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800' as const,
    letterSpacing: -0.4,
    ...androidTextMetrics,
  },
  /** Welcome subheadline: Inter 500, 14/18.4. */
  welcomeSubheadline: {
    fontFamily: FONT_FAMILIES.bodyMedium,
    fontSize: 14,
    lineHeight: 18.4,
    fontWeight: '500' as const,
    ...androidTextMetrics,
  },
  /** Welcome floating glass card text: Jakarta 800, 12.5/14.5, -0.1. */
  welcomeCardText: {
    fontFamily: FONT_FAMILIES.headingExtraBold,
    fontSize: 12.5,
    lineHeight: 14.5,
    fontWeight: '800' as const,
    letterSpacing: -0.1,
    ...androidTextMetrics,
  },
  /** Welcome primary & outline button: Inter 600, 17/22. */
  welcomeButton: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  /** Welcome team invite link: Inter 500, 14/20, underlined. */
  welcomeInviteLink: {
    fontFamily: FONT_FAMILIES.bodyMedium,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500' as const,
    textDecorationLine: 'underline' as const,
    ...androidTextMetrics,
  },
} satisfies Record<string, TextStyle>;
