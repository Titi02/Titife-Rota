/**
 * Rota Mobile — Batch 1 UI/UX Remediation Tests: Layout, Keyboard Handling & Accessibility
 * Authority: Rota PRD Sections 12 & 14, UI/UX Remediation Plan Batch 1
 *
 * Verifies:
 * - BUG-001: Password strength text wrapping and meter label flex.
 * - BUG-005: AuthScaffold title line-height scaling and Android keyboard avoidance.
 * - BUG-006: Welcome screen 200% font scaling support and responsive subheadline.
 * - BUG-007: InviteLandingScreen loading state clearance.
 * - BUG-019: HeroBanner and OnboardingGateScreen responsive join alignment.
 * - BUG-027: ScheduleScreen empty state FAB clearance.
 * - BUG-038: InviteStaffScreen dynamic keyboard padding and scroll-to-end focus.
 * - MonthCalendarGrid touch target hitSlop.
 * - SwitchRow accessibility semantics.
 * - SwapDetailScreen long reason wrapping and bottom scroll clearance.
 */

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { isPasswordStrong, getPasswordRequirements } from '../utils/validation';
import { strings } from '../strings/en';
import { lightTheme, darkTheme } from '../theme/colors';
import { onHero } from '../theme/brand';

const MOBILE_SRC = path.resolve(__dirname, '..');

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(MOBILE_SRC, relativePath), 'utf-8');
}

describe('Batch 1: Layout, Keyboard Handling & Accessibility', () => {
  describe('BUG-001: Password Strength Meter Non-Clipping Label', () => {
    it('enforces numberOfLines={1} and flexShrink: 0 on meterLabel', () => {
      const source = readSource('components/ui/PasswordChecklist.tsx');
      expect(source).toContain('numberOfLines={1}');
      expect(source).toContain('flexShrink: 0');
    });

    it('allocates at least 88dp minWidth on meterLabelInline to prevent "Very strong" clipping', () => {
      const source = readSource('components/ui/PasswordChecklist.tsx');
      const match = source.match(/minWidth:\s*(\d+)/);
      expect(match).not.toBeNull();
      expect(Number(match![1])).toBeGreaterThanOrEqual(88);
    });

    it('scores compliant 13-character password as very strong', () => {
      expect(isPasswordStrong('RotaPass2026!')).toBe(true);
      const requirements = getPasswordRequirements('RotaPass2026!');
      expect(requirements.every((r) => r.isMet)).toBe(true);
      expect(requirements).toHaveLength(5);
    });
  });

  describe('BUG-005: AuthScaffold Title Scaling & Android Keyboard Avoidance', () => {
    it('sets lineHeight to undefined on title so text scales to 200% without clipping', () => {
      const source = readSource('components/auth/AuthScaffold.tsx');
      expect(source).toContain('lineHeight: undefined');
    });

    it('uses behavior undefined on Android to avoid double-height resizing jumps', () => {
      const source = readSource('components/auth/AuthScaffold.tsx');
      expect(source).toContain("behavior={Platform.OS === 'ios' ? 'padding' : undefined}");
    });
  });

  describe('BUG-006: Welcome Screen 200% Font Scaling & Responsive Subheadline', () => {
    it('does not cap action buttons and invite link at maxFontSizeMultiplier 1.5', () => {
      const source = readSource('screens/WelcomeScreen.tsx');
      expect(source).not.toContain('maxFontSizeMultiplier={1.5}');
    });

    it('replaces rigid width: 196 with responsive maxWidth on subheadline', () => {
      const source = readSource('screens/WelcomeScreen.tsx');
      expect(source).not.toMatch(/subheadline:\s*\{[^}]*width:\s*196/);
      expect(source).toContain('maxWidth: 260');
      expect(source).toContain('flexShrink: 1');
    });

    it('uses updated Welcome invitation CTA text', () => {
      expect(strings.welcome.inviteLink).toBe('Have a team invite? Join a team');
    });
  });

  describe('BUG-007: InviteLandingScreen Loading State Clearance', () => {
    it('provides minimum height and responsive maxWidth for loading copy', () => {
      const source = readSource('screens/InviteLandingScreen.tsx');
      expect(source).toContain('minHeight: 260');
      expect(source).toContain('maxWidth: 340');
    });
  });

  describe('BUG-019: Onboarding Banner Text Overflow & Join Alignment', () => {
    it('removes rigid maxWidth: 270 on HeroBanner body copy', () => {
      const source = readSource('components/ui/HeroBanner.tsx');
      expect(source).not.toMatch(/body:\s*\{[^}]*maxWidth:\s*270/);
    });

    it('separates zero-padding clipped card surface from in-flow padded content and eliminates percentage Svg absoluteFill shrinkage', () => {
      const source = readSource('components/ui/HeroBanner.tsx');
      // Never combine width="100%" height="100%" with StyleSheet.absoluteFill on Svg (shrinks by parent padding in Android Yoga)
      expect(source).not.toMatch(/<Svg[^>]*width="100%"[^>]*height="100%"/);
      // Outer card has no padding and no fixed height/maxHeight, with solid hero fallback colour
      const cardMatch = source.match(/card:\s*\{([^}]*)\}/);
      expect(cardMatch).not.toBeNull();
      expect(cardMatch![1]).not.toMatch(/\bpadding/);
      expect(cardMatch![1]).not.toMatch(/\b(maxHeight|height)\s*:/);
      expect(source).toContain('backgroundColor: theme.gradient.hero[0]');
      // In-flow content container owns padding and gap without clipping or fixed height
      const contentMatch = source.match(/content:\s*\{([^}]*)\}/);
      expect(contentMatch).not.toBeNull();
      expect(contentMatch![1]).toContain('paddingVertical: 22');
      expect(contentMatch![1]).toContain('paddingHorizontal: 20');
      expect(contentMatch![1]).toContain('gap: 8');
      expect(contentMatch![1]).not.toMatch(/\b(maxHeight|height|overflow)\s*:/);
    });

    it('dynamically measures banner layout via onLayout and scales Svg gradient to exact card bounds', () => {
      const source = readSource('components/ui/HeroBanner.tsx');
      expect(source).toContain('onLayout={handleLayout}');
      expect(source).toContain('Math.ceil(event.nativeEvent.layout.width)');
      expect(source).toContain('Math.ceil(event.nativeEvent.layout.height)');
      expect(source).toContain('preserveAspectRatio="none"');
      expect(source).toContain('viewBox={`0 0 ${bannerSize.width} ${bannerSize.height}`}');
    });

    it('supports 100%, 150%, and 200% font scaling on HeroBanner title and body without fixed lineHeight or line caps', () => {
      const source = readSource('components/ui/HeroBanner.tsx');
      const titleMatch = source.match(/title:\s*\{([^}]*)\}/);
      const bodyMatch = source.match(/body:\s*\{([^}]*)\}/);
      expect(titleMatch).not.toBeNull();
      expect(bodyMatch).not.toBeNull();
      expect(titleMatch![1]).toContain('lineHeight: undefined');
      expect(titleMatch![1]).toContain('flexShrink: 1');
      expect(bodyMatch![1]).toContain('lineHeight: undefined');
      expect(bodyMatch![1]).toContain('flexShrink: 1');
      expect(source).not.toContain('numberOfLines');
      expect(source).not.toContain('maxFontSizeMultiplier');
    });

    it('preserves Forest Green hero palette, rounded corners, and complete onboarding copy', () => {
      const source = readSource('components/ui/HeroBanner.tsx');
      expect(source).toContain('borderRadius: radii.hero');
      expect(source).toContain('stopColor={theme.gradient.hero[0]}');
      expect(source).toContain('stopColor={theme.gradient.hero[2]}');
      expect(source).toContain('color: onHero.text');
      expect(source).toContain('color: onHero.textBody');
      expect(lightTheme.gradient.hero[0]).toBe('#0F6E4A');
      expect(lightTheme.gradient.hero[2]).toBe('#12935F');
      expect(darkTheme.gradient.hero[0]).toBe('#0F6E4A');
      expect(darkTheme.gradient.hero[2]).toBe('#12935F');
      expect(onHero.text).toBe('#FFFFFF');
      expect(strings.onboarding.gateHeroTitle).toBe('Welcome to Rota');
      expect(strings.onboarding.gateHeroBody).toBe(
        'Your account is ready. Start a new team or join one you were invited to.'
      );
    });

    it('replaces hardcoded marginTop: 26 on joinButton with flex-end alignment and keeps ScrollView dynamically growable', () => {
      const source = readSource('screens/OnboardingGateScreen.tsx');
      expect(source).not.toContain('marginTop: 26');
      expect(source).toContain("alignItems: 'flex-end'");
      expect(source).toContain('flexGrow: 1');
    });
  });

  describe('BUG-027: ScheduleScreen Empty State FAB Clearance', () => {
    it('provides FAB clearance container around empty state for owner/manager', () => {
      const source = readSource('screens/ScheduleScreen.tsx');
      expect(source).toContain('emptyContainerWithFab');
      expect(source).toContain('paddingBottom: FAB_CLEARANCE + spacing[4]');
    });
  });

  describe('BUG-038: InviteStaffScreen Keyboard Safety & Scroll-To-End', () => {
    it('attaches ScrollView ref and dynamic keyboard padding', () => {
      const source = readSource('screens/InviteStaffScreen.tsx');
      expect(source).toContain('scrollViewRef');
      expect(source).toContain('isKeyboardVisible');
      expect(source).toContain('paddingBottom: spacing[10] + 120');
    });

    it('scrolls email input into view on focus', () => {
      const source = readSource('screens/InviteStaffScreen.tsx');
      expect(source).toContain('scrollViewRef.current?.scrollToEnd({ animated: true })');
    });

    it('does not use double full-height keyboard padding', () => {
      const source = readSource('screens/InviteStaffScreen.tsx');
      expect(source).not.toContain('paddingBottom: keyboardHeight');
    });
  });

  describe('Touch Targets & Accessibility Standards', () => {
    it('adds non-overlapping hitSlop to MonthCalendarGrid day cells with minHeight 48', () => {
      const source = readSource('components/schedule/MonthCalendarGrid.tsx');
      expect(source).toContain('minHeight: 48');
      expect(source).toContain('hitSlop={{ top: 1, bottom: 1 }}');
    });

    it('ensures SwitchRow implements accessible switch semantics', () => {
      const source = readSource('components/ui/SwitchRow.tsx');
      expect(source).toContain('accessibilityRole="switch"');
      expect(source).toContain('accessibilityState={{ checked: value, disabled: isDisabled }}');
      expect(source).toContain('aria-checked={value}');
    });

    it('provides bottom scroll clearance and text wrap in SwapDetailScreen', () => {
      const source = readSource('screens/SwapDetailScreen.tsx');
      expect(source).toContain('paddingBottom: spacing[12]');
      expect(source).toContain('reasonBody: {');
      expect(source).toContain('flexShrink: 1');
    });
  });
});
