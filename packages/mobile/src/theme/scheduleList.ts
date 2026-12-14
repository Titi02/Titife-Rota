/**
 * Rota Mobile — Schedule List Redesign Tokens
 * Authoritative shared colour and layout constants for the Schedule day rows and shift cards.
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
  dateColumnWidth: 52,
  dateBadgeHeight: 60,
  dateBadgeRadius: 16,
  columnGap: 12,
  dayRowGap: 16,
  cardRadius: 16,
  cardPaddingHorizontal: 16,
  cardPaddingVertical: 14,
  cardGap: 8,
  locationIconSize: 14,
  /** Matches existing ScheduleScreen styles.fab height (52px) without altering the button. */
  fabHeight: 52,
  bottomClearanceExtra: 16,
  /** Font-scale caps that keep text legible and unclipped inside fixed 52x60 date badges at up to 2.0x scale. */
  badgeMaxFontSizeMultiplier: 1.25,
  countMaxFontSizeMultiplier: 1.35,
} as const;
