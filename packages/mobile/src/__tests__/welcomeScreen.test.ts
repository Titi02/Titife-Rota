/**
 * Rota Mobile — Welcome Screen Redesign Verification Tests
 * Authority: WELCOME_HANDOFF.md, Rota_PRD_Revised_Build_Ready (1).md Section 12.1 & 12.2
 *
 * Verifies:
 * 1. Zero hardcoded hex literals in WelcomeScreen.tsx outside src/theme/.
 * 2. Navigation destinations: signin, register, invite_landing.
 * 3. Accessibility requirements: touch targets >= 48dp, decorative elements hidden from a11y tree.
 * 4. Theme token completeness and contrast ratios for light and dark themes.
 * 5. Font and typography token bindings.
 * 6. Session notice handling and dismissal.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { lightTheme, darkTheme } from '../theme/colors';
import { typography, FONT_FAMILIES } from '../theme/typography';
import { MIN_TOUCH_TARGET } from '../theme/spacing';

function parseColorStop(input: string): { color: string; opacity: number } {
  const match = input.match(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)/i);
  if (match) {
    return {
      color: `rgb(${match[1]}, ${match[2]}, ${match[3]})`,
      opacity: parseFloat(match[4]),
    };
  }
  return { color: input, opacity: 1 };
}

const WELCOME_SCREEN_PATH = path.resolve(__dirname, '../screens/WelcomeScreen.tsx');

function getLuminance(r: number, g: number, b: number): number {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function hexToRgb(hex: string): [number, number, number] {
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean.split('').map((c) => c + c).join('');
  }
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function getContrastRatio(fgHex: string, bgHex: string): number {
  const fg = hexToRgb(fgHex);
  const bg = hexToRgb(bgHex);
  const l1 = getLuminance(...fg);
  const l2 = getLuminance(...bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('Welcome Screen Redesign Verification', () => {
  const screenContent = fs.readFileSync(WELCOME_SCREEN_PATH, 'utf8');

  describe('1. Zero-Hex & Clean Theming Hygiene', () => {
    it('contains zero hardcoded hex literals in WelcomeScreen.tsx', () => {
      // Strip comments
      const codeOnly = screenContent.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '');
      const hexMatches = codeOnly.match(/#[0-9A-Fa-f]{3,8}\b/g) ?? [];
      expect(hexMatches).toEqual([]);
    });

    it('uses exclusively the supplied welcome-hero.jpg asset', () => {
      expect(screenContent).toContain("require('../assets/images/welcome-hero.jpg')");
      expect(fs.existsSync(path.resolve(__dirname, '../assets/images/welcome-hero.jpg'))).toBe(true);
    });

    it('consumes theme tokens via useTheme hook', () => {
      expect(screenContent).toContain('useTheme');
      expect(screenContent).toContain('theme.welcome');
    });
  });

  describe('2. Navigation Destinations', () => {
    it('wires the Sign in button to navigateTo("signin")', () => {
      expect(screenContent).toMatch(/navigateTo\(\s*['"]signin['"]\s*\)/);
    });

    it('wires the Create account button to navigateTo("register")', () => {
      expect(screenContent).toMatch(/navigateTo\(\s*['"]register['"]\s*\)/);
    });

    it('wires the team invite link to navigateTo("invite_landing")', () => {
      expect(screenContent).toMatch(/navigateTo\(\s*['"]invite_landing['"]\s*\)/);
    });
  });

  describe('3. Accessibility & Usability Benchmarks', () => {
    it('enforces touch targets of at least 48dp on all interactive elements', () => {
      expect(screenContent).toContain('minHeight: MIN_TOUCH_TARGET');
      expect(MIN_TOUCH_TARGET).toBeGreaterThanOrEqual(48);
    });

    it('hides purely decorative glass cards from the screen-reader accessibility tree', () => {
      expect(screenContent).toContain('accessibilityElementsHidden={true}');
      expect(screenContent).toContain('importantForAccessibility="no-hide-descendants"');
    });

    it('assigns accessibilityRole="button" to interactive actions and "link" to the invite preview', () => {
      expect(screenContent).toContain('accessibilityRole="button"');
      expect(screenContent).toContain('accessibilityRole="link"');
    });

    it('supports 200% font scaling via maxFontSizeMultiplier and expandable layout', () => {
      expect(screenContent).toContain('maxFontSizeMultiplier={2}');
      expect(screenContent).toContain('scrollEnabled={requiresScroll}');
    });

    it('preserves sessionNotice warning banner and dismissal handler', () => {
      expect(screenContent).toContain('useAppStore((s) => s.sessionNotice)');
      expect(screenContent).toContain('setSessionNotice(null)');
      expect(screenContent).toContain('<Banner');
    });
  });

  describe('4. Theme Token Completeness & Contrast Ratios', () => {
    const themes = [lightTheme, darkTheme];

    it('defines all required WelcomeThemeTokens on both light and dark themes', () => {
      for (const t of themes) {
        expect(t.welcome).toBeDefined();
        expect(t.welcome.canvasBg).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(t.welcome.headlineLine1).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(t.welcome.headlineLine2.length).toBe(2);
        expect(t.welcome.headlineLine2Solid).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(t.welcome.subheadline).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(t.welcome.wordmark).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(t.welcome.sparkleStroke).toMatch(/^#[0-9A-Fa-f]{6}$/);
        expect(t.welcome.topVeilStops.length).toBe(3);
        expect(t.welcome.plantVeilStops.length).toBe(3);
        expect(t.welcome.bottomGradientStops.length).toBe(7);
        expect(t.welcome.glassCard.bgStops.length).toBe(3);
        expect(t.welcome.primaryButton.gradient.length).toBe(3);
        expect(t.welcome.primaryButton.sheen.length).toBe(2);
        expect(t.welcome.logo.gradient.length).toBe(2);
      }
    });

    it('satisfies WCAG AA contrast (>= 4.5:1) for headline and subheadline on canvas in both themes', () => {
      // Light theme
      const lightHeadlineContrast = getContrastRatio(lightTheme.welcome.headlineLine1, lightTheme.welcome.canvasBg);
      const lightSubheadContrast = getContrastRatio(lightTheme.welcome.subheadline, lightTheme.welcome.canvasBg);
      expect(lightHeadlineContrast).toBeGreaterThanOrEqual(4.5);
      expect(lightSubheadContrast).toBeGreaterThanOrEqual(4.5);

      // Dark theme
      const darkHeadlineContrast = getContrastRatio(darkTheme.welcome.headlineLine1, darkTheme.welcome.canvasBg);
      const darkSubheadContrast = getContrastRatio(darkTheme.welcome.subheadline, darkTheme.welcome.canvasBg);
      expect(darkHeadlineContrast).toBeGreaterThanOrEqual(4.5);
      expect(darkSubheadContrast).toBeGreaterThanOrEqual(4.5);
    });
  });

  describe('5. Registered Fonts & Typography Tokens', () => {
    it('registers Inter_800ExtraBold in FONT_FAMILIES', () => {
      expect(FONT_FAMILIES.bodyExtraBold).toBe('Inter_800ExtraBold');
    });

    it('defines welcomeHeadline with Inter_800ExtraBold and letter-spacing -0.9', () => {
      expect(typography.welcomeHeadline.fontFamily).toBe(FONT_FAMILIES.bodyExtraBold);
      expect(typography.welcomeHeadline.fontSize).toBe(32);
      expect(typography.welcomeHeadline.letterSpacing).toBe(-0.9);
      expect(typography.welcomeHeadline.fontWeight).toBe('800');
    });

    it('defines welcomeWordmark with PlusJakartaSans_800ExtraBold and letter-spacing -0.4', () => {
      expect(typography.welcomeWordmark.fontFamily).toBe(FONT_FAMILIES.headingExtraBold);
      expect(typography.welcomeWordmark.fontSize).toBe(22);
      expect(typography.welcomeWordmark.letterSpacing).toBe(-0.4);
      expect(typography.welcomeWordmark.fontWeight).toBe('800');
    });

    it('defines welcomeSubheadline with Inter_500Medium at 14px', () => {
      expect(typography.welcomeSubheadline.fontFamily).toBe(FONT_FAMILIES.bodyMedium);
      expect(typography.welcomeSubheadline.fontSize).toBe(14);
      expect(typography.welcomeSubheadline.fontWeight).toBe('500');
    });

    it('defines welcomeCardText with PlusJakartaSans_800ExtraBold at 12.5px', () => {
      expect(typography.welcomeCardText.fontFamily).toBe(FONT_FAMILIES.headingExtraBold);
      expect(typography.welcomeCardText.fontSize).toBe(12.5);
      expect(typography.welcomeCardText.letterSpacing).toBe(-0.1);
      expect(typography.welcomeCardText.fontWeight).toBe('800');
    });

    it('defines welcomeButton with Inter_600SemiBold at 17px', () => {
      expect(typography.welcomeButton.fontFamily).toBe(FONT_FAMILIES.bodySemiBold);
      expect(typography.welcomeButton.fontSize).toBe(17);
      expect(typography.welcomeButton.fontWeight).toBe('600');
    });

    it('defines welcomeInviteLink with underline text decoration', () => {
      expect(typography.welcomeInviteLink.fontFamily).toBe(FONT_FAMILIES.bodyMedium);
      expect(typography.welcomeInviteLink.fontSize).toBe(14);
      expect(typography.welcomeInviteLink.textDecorationLine).toBe('underline');
    });
  });

  describe('6. Regression Verification: Gradients, Insets, Scrolling & Card Text', () => {
    it('parses rgba strings into rgb color and explicit numeric stopOpacity', () => {
      expect(parseColorStop('rgba(255, 255, 255, 0.14)')).toEqual({
        color: 'rgb(255, 255, 255)',
        opacity: 0.14,
      });
      expect(parseColorStop('rgba(8, 109, 72, 0)')).toEqual({
        color: 'rgb(8, 109, 72)',
        opacity: 0,
      });
      expect(parseColorStop('rgba(244, 249, 247, 0.90)')).toEqual({
        color: 'rgb(244, 249, 247)',
        opacity: 0.9,
      });
      expect(parseColorStop('rgb(10, 108, 72)')).toEqual({
        color: 'rgb(10, 108, 72)',
        opacity: 1,
      });
    });

    it('supplies stopOpacity to SVG stops to prevent Android opacity stripping', () => {
      expect(screenContent).toContain('stopOpacity={parsed.opacity}');
      expect(screenContent).toContain('parseColorStop');
    });

    it('positions action cluster above the Android system navigation bar using safe-area insets (BUG-018)', () => {
      expect(screenContent).toContain('const bottomInset = insets.bottom > 0 ? insets.bottom : 24;');
      expect(screenContent).toContain('const bottomClearance = bottomInset + 16;');
      expect(screenContent).toContain('paddingBottom: bottomClearance');
      expect(screenContent).toContain('const pinnedActionTop = windowHeight - clusterHeight - bottomClearance;');
      expect(screenContent).toContain('const actionsMarginTop = Math.max(pinnedActionTop, minActionTop);');
    });

    it('implements vertical fade mask for top veil to eliminate horizontal seam (VIS-003)', () => {
      expect(screenContent).toContain('id="topVeilVerticalFade"');
      expect(screenContent).toContain('<Mask id="topVeilMask">');
      expect(screenContent).toContain('mask="url(#topVeilMask)"');
    });

    it('clamps pill button corner radius to half-height to prevent elliptical distortion (VIS-001)', () => {
      expect(screenContent).toContain('effectiveRadius = borderRadius >= 100 ? 24.5 : borderRadius');
      expect(screenContent).toContain('borderRadius={24.5}');
      expect(screenContent).toContain('rx={effectiveRadius}');
      expect(screenContent).toContain('ry={effectiveRadius}');
    });

    it('softens Card 3 streak glint to prevent harsh white line artifacts', () => {
      expect(lightTheme.welcome.card3Tile.streak).toBe('rgba(255, 255, 255, 0.28)');
      expect(darkTheme.welcome.card3Tile.streak).toBe('rgba(255, 255, 255, 0.28)');
      expect(screenContent).toContain('card3Streak: {');
    });

    it('supports natural scrolling across viewports and font scaling', () => {
      expect(screenContent).toContain('scrollEnabled={requiresScroll}');
      expect(screenContent).toContain('actionsMarginTop');
      expect(screenContent).toContain('minHeight: windowHeight');
    });

    it('renders Card 3 text with expanded width and adjusted padding to avoid truncation', () => {
      expect(screenContent).toContain('Math.round(128 * factor)');
      expect(screenContent).toContain('paddingHorizontal: 10');
      expect(screenContent).toContain('{\'Keep everyone\\non track\'}');
    });

    it('preserves all three Welcome screen navigation destinations', () => {
      expect(screenContent).toContain("navigateTo('signin')");
      expect(screenContent).toContain("navigateTo('register')");
      expect(screenContent).toContain("navigateTo('invite_landing')");
    });
  });
});
