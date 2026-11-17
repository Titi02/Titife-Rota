/**
 * Rota Design System — Spacing, Radii, Elevation, Motion, and Layering Tokens (v1.1)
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
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 3,
    elevation: 2,
  },
  level2: { // Popover, Floating Filter Bar
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.10,
    shadowRadius: 6,
    elevation: 4,
  },
  level3: { // Bottom Sheet, Modal Container
    shadowColor: '#0F172A',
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
