/**
 * Rota Design System, Spacing, Radii, Elevation, Motion, and Layering Tokens (v1.1)
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 6 & Section 8
 */

import { ViewStyle } from 'react-native';

export const spacing = {
  0: 0,
  1: 4,   // Micro-offset, badge vertical padding, icon-to-label gap
  2: 8,   // Component internal spacing, chip horizontal padding
  3: 12,  // Form field label-to-input gap, tight card stack
  4: 16,  // Screen horizontal margin, standard card padding
  5: 20,  // Section break within card containers
  6: 24,  // Modal sheet padding, major vertical content rhythm
  8: 32,  // Section header separation
  10: 40, // Auth screen form spacing
  12: 48, // Minimum touch target dimension (WCAG 2.5.5 / Android standard)
  16: 64, // Empty state vertical padding
} as const;

export const MIN_TOUCH_TARGET = spacing[12]; // 48pt
export const MAX_CONTENT_WIDTH = 640; // Responsive tablet feed constraint (Section 6.3)

export const radii = {
  none: 0,
  sm: 4,      // Small chips, micro-indicators
  md: 8,      // Buttons, text fields, notification banners
  lg: 12,     // Shift cards, modal dialogs, sheet containers
  xl: 16,     // Floating action buttons, hero callouts
  full: 9999, // Circular avatars, pill status badges
  xl2: 20,    // v2: cards, inputs-in-sheets
  xl3: 28,    // v2: hero cards, modals, floating bars
  // Redesign roles (REDESIGN_HANDOFF.md section 4.6)
  tag: 6,     // Role tags inside shift cards
  tile: 12,   // Small icon tiles, stat tiles
  field: 14,  // Text inputs, time tiles
  card: 16,   // List cards, shift cards, day pills
  group: 20,  // Form cards, grouped lists
  hero: 28,   // Hero cards, splash cards, sheet tops
  pill: 9999, // Buttons, chips, segmented control, badges
} as const;

/** Redesign screen padding and layout rhythm (section 4.6). */
export const layout = {
  screenPadding: 20,     // Tab and pushed screens
  authPadding: 24,       // Auth and full-bleed state screens
  sectionGap: 16,        // Between sections
  cardGap: 10,           // Between stacked cards
  primaryButtonHeight: 54,
  fieldHeight: 54,
  iconButtonSize: 44,    // Drawn size; hitSlop makes up the 48pt target
  tabBarHeight: 68,
  tabBarSideMargin: 16,
  tabBarBottomGap: 24,
  tabPillWidth: 52,
  tabPillHeight: 30,
} as const;

export const elevation = {
  level0: {
    shadowColor: 'transparent',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0,
    shadowRadius: 0,
    elevation: 0,
  },
  level1: { // ShiftCard, MemberRow, AuthCard
    shadowColor: '#0B2A1F',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
  level2: { // Popover, Floating Filter Bar
    shadowColor: '#0B2A1F',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.10,
    shadowRadius: 6,
    elevation: 4,
  },
  level3: { // Bottom Sheet, Modal Container
    shadowColor: '#0B2A1F',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.14,
    shadowRadius: 12,
    elevation: 8,
  },
} satisfies Record<string, ViewStyle>;

export const motion = {
  timing: {
    instant: 0,   // ms: When reduced-motion is enabled
    fast: 150,    // ms: Button press, toggle switch, micro-feedback
    normal: 250,  // ms: Modal bottom sheet entrance, drawer slide
    slow: 350,    // ms: Screen transitions, accordion expansions
  },
  spinnerLoop: 900,    // ms: spinner rotation, linear
  badgePop: 350,       // ms: success or empty badge pop, ease-out, scale 0.85 to 1
  badgePopFrom: 0.85,
  toastDismiss: 2200,  // ms: toast auto-dismiss
} as const;

/**
 * The only shadows the redesign uses (section 4.6). Colours come from theme.shadow
 * so dark mode can swap them; these hold geometry and opacity.
 */
export const shadows = {
  card: { shadowOffset: { width: 0, height: 8 }, shadowOpacity: 0.08, shadowRadius: 20, elevation: 3 },
  fab: { shadowOffset: { width: 0, height: 12 }, shadowOpacity: 0.32, shadowRadius: 28, elevation: 8 },
  toast: { shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.28, shadowRadius: 24, elevation: 10 },
  segment: { shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 6, elevation: 1 },
  activeTab: { shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.35, shadowRadius: 10, elevation: 3 },
  tabBar: { shadowOffset: { width: 0, height: 14 }, shadowRadius: 32, elevation: 12 },
} as const;

export const zIndex = {
  base: 0,
  cardElevated: 1,
  stickyNav: 10,
  dropdown: 20,
  backdrop: 30,
  modalSheet: 40,
  toast: 50,
} as const;
