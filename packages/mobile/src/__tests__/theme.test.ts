/**
 * Rota Mobile, Design System Theme & Contrast Tests
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 4
 */

import { describe, it, expect } from 'vitest';
import { slate, indigo, semantic, lightTheme, darkTheme, accentForKey, ACCENT_ROTATION } from '../theme/colors';
import {
  spacing,
  radii,
  MIN_TOUCH_TARGET,
  MAX_CONTENT_WIDTH,
  motion,
  zIndex,
} from '../theme/spacing';
import { FONT_FAMILIES, typography } from '../theme/typography';
import { resolveThemeMode, getThemeForMode } from '../theme/ThemeContext';
import { strings } from '../strings/en';

// Standard relative luminance formula per W3C WCAG 2.1
function getLuminance(hex: string): number {
  const cleanHex = hex.replace('#', '');
  const r = parseInt(cleanHex.substring(0, 2), 16) / 255;
  const g = parseInt(cleanHex.substring(2, 4), 16) / 255;
  const b = parseInt(cleanHex.substring(4, 6), 16) / 255;

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function getContrastRatio(hex1: string, hex2: string): number {
  const l1 = getLuminance(hex1);
  const l2 = getLuminance(hex2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Rota Mobile Theme Tokens & Contrast (docs/ROTA_DESIGN_SYSTEM.md)', () => {
  it('enforces exact approved brand colors', () => {
    expect(indigo[600]).toBe('#3748D0'); // Primary Brand Anchor
    expect(slate[900]).toBe('#0F172A');  // Deep Slate Base
    expect(slate[50]).toBe('#F8FAFC');   // Canvas Background
    expect(slate[500]).toBe('#64748B');  // Verified Input Border
  });

  it('satisfies WCAG Level AA for Primary Button text contrast (>= 4.5:1)', () => {
    // White text on Indigo 600
    const ratio = getContrastRatio('#FFFFFF', indigo[600]);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    // Verified ratio is ~7.0:1
    expect(ratio).toBeCloseTo(7.0, 1);
  });

  it('satisfies WCAG Level AAA for Primary Text on White surface (>= 7.0:1)', () => {
    // Slate 900 on White
    const ratio = getContrastRatio(slate[900], '#FFFFFF');
    expect(ratio).toBeGreaterThanOrEqual(7.0);
    expect(ratio).toBeGreaterThan(15.0); // Actual is ~16.5:1
  });

  it('satisfies WCAG SC 1.4.11 Non-Text Boundary contrast for input borders (>= 3.0:1)', () => {
    // Slate 500 on White
    const ratio = getContrastRatio(slate[500], '#FFFFFF');
    expect(ratio).toBeGreaterThanOrEqual(3.0);
    expect(ratio).toBeCloseTo(4.76, 1); // Exceeds 3.0:1 threshold by 58%
  });

  it('satisfies WCAG Level AA for Error Banner text on Light Error Background (>= 4.5:1)', () => {
    // Red 800 on Red 100
    const ratio = getContrastRatio(semantic.error.lightText, semantic.error.lightBg);
    expect(ratio).toBeGreaterThanOrEqual(4.5);
    expect(ratio).toBeGreaterThan(6.0); // Actual is ~6.8:1
  });

  it('enforces 8pt spatial grid and 48pt minimum touch target constant', () => {
    expect(spacing[12]).toBe(48); // WCAG 2.5.5 minimum touch target
    expect(spacing[1]).toBe(4);   // Micro-increment
    expect(spacing[4]).toBe(16);  // Standard screen margin
  });

  it('enforces tabular figures variant on numerical typography tokens', () => {
    expect(typography.numeralLg.fontVariant).toContain('tabular-nums');
    expect(typography.numeralMd.fontVariant).toContain('tabular-nums');
  });

  it('satisfies WCAG AA/AAA contrast requirements across Dark Theme tokens', () => {
    expect(darkTheme.mode).toBe('dark');
    expect(lightTheme.mode).toBe('light');

    // Primary text on dark canvas & elevated card (>= 7.0:1 AAA)
    expect(getContrastRatio(darkTheme.text.primary, darkTheme.canvas.background)).toBeGreaterThanOrEqual(7.0);
    expect(getContrastRatio(darkTheme.text.primary, darkTheme.surface.card)).toBeGreaterThanOrEqual(7.0);

    // Secondary & muted text on dark card (>= 4.5:1 AA)
    expect(getContrastRatio(darkTheme.text.secondary, darkTheme.surface.card)).toBeGreaterThanOrEqual(4.5);
    expect(getContrastRatio(darkTheme.text.muted, darkTheme.surface.card)).toBeGreaterThanOrEqual(4.5);

    // Non-text input boundary on dark card (>= 3.0:1 SC 1.4.11)
    expect(getContrastRatio(darkTheme.border.default, darkTheme.surface.card)).toBeGreaterThanOrEqual(3.0);

    // Primary & destructive buttons in dark mode (>= 4.5:1 AA)
    expect(getContrastRatio(darkTheme.action.primaryText, darkTheme.action.primaryBg)).toBeGreaterThanOrEqual(4.5);
    expect(getContrastRatio(darkTheme.action.destructiveText, darkTheme.action.destructiveBg)).toBeGreaterThanOrEqual(4.5);
  });

  it('satisfies WCAG Level AA contrast (>= 4.5:1) across all light and dark semantic states', () => {
    const categories = ['success', 'warning', 'error', 'info', 'brand', 'neutral'] as const;
    for (const category of categories) {
      const lightPair = lightTheme.semantic[category];
      const darkPair = darkTheme.semantic[category];
      expect(getContrastRatio(lightPair.text, lightPair.bg)).toBeGreaterThanOrEqual(4.5);
      expect(getContrastRatio(darkPair.text, darkPair.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('registers approved Plus Jakarta Sans & Inter font families without System fallbacks', () => {
    expect(FONT_FAMILIES.headingSemiBold).toBe('PlusJakartaSans_600SemiBold');
    expect(FONT_FAMILIES.headingBold).toBe('PlusJakartaSans_700Bold');
    expect(FONT_FAMILIES.headingExtraBold).toBe('PlusJakartaSans_800ExtraBold');
    expect(FONT_FAMILIES.bodyRegular).toBe('Inter_400Regular');
    expect(FONT_FAMILIES.bodyMedium).toBe('Inter_500Medium');
    expect(FONT_FAMILIES.bodySemiBold).toBe('Inter_600SemiBold');
    expect(FONT_FAMILIES.bodyExtraBold).toBe('Inter_800ExtraBold');

    const approvedFamilies = new Set<string>(Object.values(FONT_FAMILIES));
    expect(approvedFamilies.size).toBe(7);

    for (const token of Object.values(typography)) {
      expect(token.fontFamily).not.toBe('System');
      expect(approvedFamilies.has(token.fontFamily)).toBe(true);
      expect(token.lineHeight).toBeGreaterThanOrEqual(token.fontSize);
    }
  });

  it('resolves Light, Dark, and System theme modes deterministically', () => {
    expect(resolveThemeMode('light', 'dark')).toBe('light');
    expect(resolveThemeMode('dark', 'light')).toBe('dark');
    expect(resolveThemeMode('system', 'dark')).toBe('dark');
    expect(resolveThemeMode('system', 'light')).toBe('light');
    expect(resolveThemeMode('system', null)).toBe('light');
    expect(resolveThemeMode('system', undefined)).toBe('light');

    expect(getThemeForMode('light')).toBe(lightTheme);
    expect(getThemeForMode('dark')).toBe(darkTheme);
  });

  it('defines responsive layout, touch target, motion, and z-index tokens', () => {
    expect(MIN_TOUCH_TARGET).toBe(48);
    expect(MAX_CONTENT_WIDTH).toBe(640);
    expect(radii.md).toBe(8);
    expect(radii.lg).toBe(12);
    expect(radii.full).toBe(9999);
    expect(motion.timing.instant).toBe(0);
    expect(motion.timing.fast).toBeGreaterThan(0);
    expect(zIndex.toast).toBeGreaterThan(zIndex.modalSheet);
    expect(zIndex.modalSheet).toBeGreaterThan(zIndex.backdrop);
    expect(zIndex.backdrop).toBeGreaterThan(zIndex.stickyNav);
  });

  it('externalizes core UI strings without empty literals', () => {
    expect(strings.welcome.title).toBe('Rota');
    expect(strings.tabs.schedule).toBe('Schedule');
    expect(strings.banners.restrictedTitle.length).toBeGreaterThan(0);
    expect(strings.shifts.pendingSwap).toBe('Pending Swap');
  });

  describe('Redesign token contrast (REDESIGN_HANDOFF.md section 4.3)', () => {
    const themes = [lightTheme, darkTheme];

    it('keeps white on the primary pill at AA or better in both themes', () => {
      for (const t of themes) {
        expect(t.action.primaryBg).toBe('#0F6E4A');
        expect(getContrastRatio(t.action.primaryText, t.action.primaryBg)).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(t.action.destructiveText, t.action.destructiveBg)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('keeps muted, secondary, and primary text readable on canvas and card in both themes', () => {
      for (const t of themes) {
        for (const bg of [t.canvas.background, t.surface.card]) {
          expect(getContrastRatio(t.text.primary, bg)).toBeGreaterThanOrEqual(7.0);
          expect(getContrastRatio(t.text.strong, bg)).toBeGreaterThanOrEqual(4.5);
          expect(getContrastRatio(t.text.secondary, bg)).toBeGreaterThanOrEqual(4.5);
          expect(getContrastRatio(t.text.tab, bg)).toBeGreaterThanOrEqual(4.5);
          expect(getContrastRatio(t.text.muted, bg)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it('keeps links readable on canvas and card in both themes', () => {
      for (const t of themes) {
        expect(getContrastRatio(t.action.link, t.canvas.background)).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(t.action.link, t.surface.card)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('keeps the accessible field border (SC 1.4.11) on card and canvas in both themes', () => {
      for (const t of themes) {
        expect(getContrastRatio(t.border.default, t.surface.card)).toBeGreaterThanOrEqual(3.0);
        expect(getContrastRatio(t.border.default, t.canvas.background)).toBeGreaterThanOrEqual(3.0);
      }
    });

    it('keeps every accent family foreground at AA on its background in both themes', () => {
      for (const t of themes) {
        for (const name of Object.keys(t.accents) as Array<keyof typeof t.accents>) {
          const family = t.accents[name];
          expect(getContrastRatio(family.fg, family.bg)).toBeGreaterThanOrEqual(4.5);
        }
      }
    });

    it('keeps the selected chip, toast, and mint tint text readable in both themes', () => {
      for (const t of themes) {
        expect(getContrastRatio(t.selectedChip.text, t.selectedChip.bg)).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(t.toast.text, t.toast.bg)).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(t.brand.subtleText, t.brand.subtleBg)).toBeGreaterThanOrEqual(4.5);
        expect(getContrastRatio(t.action.secondaryText, t.action.secondaryBg)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('hashes free-form keys to a stable accent family', () => {
      expect(accentForKey('RN')).toBe(accentForKey('RN'));
      expect(ACCENT_ROTATION).toContain(accentForKey('Night Nurse'));
      expect(ACCENT_ROTATION).toContain(accentForKey(''));
    });
  });
});
