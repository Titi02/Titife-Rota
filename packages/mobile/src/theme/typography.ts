/**
 * Rota Design System — Typography Tokens (v1.1)
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 5
 */

import { Platform, TextStyle } from 'react-native';

export const FONT_FAMILIES = {
  headingSemiBold: 'PlusJakartaSans_600SemiBold',
  headingBold: 'PlusJakartaSans_700Bold',
  bodyRegular: 'Inter_400Regular',
  bodyMedium: 'Inter_500Medium',
  bodySemiBold: 'Inter_600SemiBold',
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

export const typography = {
  display: {
    fontFamily: FONT_FAMILIES.headingBold,
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700' as const,
    letterSpacing: -0.5,
    ...androidTextMetrics,
  },
  title1: {
    fontFamily: FONT_FAMILIES.headingSemiBold,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '600' as const,
    letterSpacing: -0.3,
    ...androidTextMetrics,
  },
  title2: {
    fontFamily: FONT_FAMILIES.headingSemiBold,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600' as const,
    letterSpacing: -0.2,
    ...androidTextMetrics,
  },
  headline: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600' as const,
    ...androidTextMetrics,
  },
  bodyLg: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: 16,
    lineHeight: 24,
    fontWeight: '400' as const,
    ...androidTextMetrics,
  },
  body: {
    fontFamily: FONT_FAMILIES.bodyRegular,
    fontSize: 14,
    lineHeight: 20,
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
  badge: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: '600' as const,
    letterSpacing: 0.2,
    ...androidTextMetrics,
  },
  numeralLg: {
    fontFamily: FONT_FAMILIES.bodySemiBold,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
    ...androidTextMetrics,
  },
  numeralMd: {
    fontFamily: FONT_FAMILIES.bodyMedium,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '500' as const,
    fontVariant: ['tabular-nums' as const],
    ...androidTextMetrics,
  },
} satisfies Record<string, TextStyle>;
