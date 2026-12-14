/**
 * Rota Mobile — Schedule List Design Tokens
 * Centralised colours, dimensions, spacing, accent-bar geometry, typography,
 * and font-scaling caps for compact Schedule day rows and shift cards.
 * Kept inside src/theme/ to satisfy the zero-inline-hex design system invariant.
 */

export const SCHEDULE_LIST_COLORS = {
  badgeBackground: '#FFFFFF',
  badgeBorder: '#DCE8E1',
  todayBackground: '#0F7B4F',
  todayBorder: '#0F7B4F',
  todayText: '#FFFFFF',
  emptyDayText: '#5A6E64',
  cardBackground: '#FFFFFF',
  cardBorder: '#DCE8E1',
} as const;

export const SCHEDULE_LIST_METRICS = {
  dateColumnWidth: 48,
  dateBadgeHeight: 52,
  dateBadgeRadius: 14,
  columnGap: 10,
  dayRowGap: 14,
  cardRadius: 14,
  cardPaddingHorizontal: 12,
  cardPaddingVertical: 12,
  cardLineGap: 2,
  cardGap: 8,
  accentBarWidth: 4,
  accentBarInsetLeft: 10,
  accentBarInsetVertical: 8,
  /** Extra left padding inside cardPaddingHorizontal so text begins cleanly after the 4px accent bar. */
  accentBarContentOffset: 12,
  /** Matches existing ScheduleScreen styles.fab height (52px) without altering the button. */
  fabHeight: 52,
  bottomClearanceExtra: 16,
  /** Font-scale caps that keep text legible and unclipped inside fixed 48x52 date badges up to 2.0x scale. */
  badgeMaxFontSizeMultiplier: 1.25,
  countMaxFontSizeMultiplier: 1.35,
} as const;

export const SCHEDULE_LIST_TYPOGRAPHY = {
  badgeWeekdaySize: 10,
  badgeWeekdayLineHeight: 12,
  badgeDayNumberSize: 18,
  badgeDayNumberLineHeight: 22,
  countSize: 11,
  countLineHeight: 14,
  cardTitleSize: 15,
  cardTitleLineHeight: 20,
  cardTimeSize: 13,
  cardTimeLineHeight: 18,
  cardStaffSize: 12,
  cardStaffLineHeight: 16,
  emptyDaySize: 14,
  emptyDayLineHeight: 20,
} as const;
