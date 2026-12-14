/**
 * Rota Mobile, Phase 1 Design System & Shared Component Contract Tests
 * Verifies icon hygiene, token usage, non-clipping text input/card rules,
 * barrel exports, reduced-motion adoption, and splash/font gate wiring.
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';

const MOBILE_ROOT = path.resolve(__dirname, '../..');
const SRC_ROOT = path.resolve(__dirname, '..');

function walkTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === '__tests__') continue;
      results.push(...walkTsFiles(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)\/\/.*$/gm, '');
}

describe('Phase 1 Design System Hygiene & Component Contracts', () => {
  const sourceFiles = [path.join(MOBILE_ROOT, 'App.tsx'), ...walkTsFiles(SRC_ROOT)];

  it('contains zero emoji literals in production mobile source files', () => {
    // Supplementary pictographs/emoticons + dingbats/misc symbols used as emoji controls
    const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    const offending: string[] = [];

    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (emojiPattern.test(content)) {
        offending.push(path.relative(MOBILE_ROOT, file));
      }
    }

    expect(offending).toEqual([]);
  }, 20000);

  it('contains zero em dashes in user-facing mobile copy and presentation text (product owner preference)', () => {
    const offending: string[] = [];
    for (const file of sourceFiles) {
      const codeWithoutComments = stripComments(fs.readFileSync(file, 'utf8'));
      if (codeWithoutComments.includes('\u2014')) {
        offending.push(path.relative(MOBILE_ROOT, file));
      }
    }
    expect(offending).toEqual([]);
  });

  it('contains zero System fontFamily declarations in mobile source files', () => {
    const offending: string[] = [];
    for (const file of sourceFiles) {
      const content = fs.readFileSync(file, 'utf8');
      if (/fontFamily\s*:\s*['"]System['"]/.test(content)) {
        offending.push(path.relative(MOBILE_ROOT, file));
      }
    }
    expect(offending).toEqual([]);
  });

  it('eliminates hardcoded hex literals outside src/theme except approved Google OAuth brand color', () => {
    const hexPattern = /#[0-9A-Fa-f]{3,8}\b/g;
    const violations: Array<{ file: string; match: string }> = [];

    for (const file of sourceFiles) {
      const rel = path.relative(MOBILE_ROOT, file).replace(/\\/g, '/');
      if (rel.startsWith('src/theme/')) continue;

      const codeOnly = stripComments(fs.readFileSync(file, 'utf8'));
      const matches = codeOnly.match(hexPattern) ?? [];
      for (const match of matches) {
        if (rel === 'src/components/auth/GoogleSignInButton.tsx' && match.toUpperCase() === '#4285F4') {
          continue;
        }
        violations.push({ file: rel, match });
      }
    }

    expect(violations).toEqual([]);
  });

  it('exports all refined and newly created shared UI components from src/components/ui/index.ts', () => {
    const barrelPath = path.join(SRC_ROOT, 'components/ui/index.ts');
    const barrelContent = fs.readFileSync(barrelPath, 'utf8');

    const expectedModules = [
      'Avatar',
      'BottomTabBar',
      'Button',
      'Card',
      'ConfirmModal',
      'EmptyState',
      'ErrorBanner',
      'Icon',
      'ListSkeleton',
      'OfflineBanner',
      'RestrictedBanner',
      'ScreenHeader',
      'SegmentedControl',
      'ShiftCard',
      'StatusBadge',
      'SwapRequestCard',
      'TextField',
      'ToastBanner',
      // Redesign additions (REDESIGN_HANDOFF.md section 5)
      'Banner',
      'HeroBanner',
      'IconTile',
      'ListGroup',
      'OwnerBadge',
      'ProfileSummaryCard',
      'TimeStepper',
      'DetailTile',
      'InfoRow',
      'SelectField',
      'SelectedZoneSummary',
      'DateTile',
      'SwapParties',
      'PasswordChecklist',
      'PasswordField',
      'PeriodHeader',
      'RadioCard',
      'SeatUsageIndicator',
      'SegmentedTabsLink',
      'Spinner',
      'StatTile',
      'StateScreen',
      'StepProgress',
      'Stepper',
      'SwitchRow',
      'WeekAgenda',
    ];

    for (const mod of expectedModules) {
      expect(barrelContent).toContain(`'./${mod}'`);
      expect(fs.existsSync(path.join(SRC_ROOT, 'components/ui', `${mod}.tsx`))).toBe(true);
    }
  });

  it('enforces font-scaling safety on TextField and ShiftCard', () => {
    const textFieldSrc = fs.readFileSync(
      path.join(SRC_ROOT, 'components/ui/TextField.tsx'),
      'utf8'
    );
    expect(textFieldSrc).not.toMatch(/\bheight\s*:\s*48\b/);
    expect(textFieldSrc).toMatch(/\bminHeight\s*:\s*(48|MIN_TOUCH_TARGET|spacing\[12\])[,}\s]/);

    const shiftCardSrc = fs.readFileSync(
      path.join(SRC_ROOT, 'components/ui/ShiftCard.tsx'),
      'utf8'
    );
    expect(shiftCardSrc).not.toMatch(/overflow\s*:\s*['"]hidden['"]/);
    expect(shiftCardSrc).toContain('roleBarColor');
    expect(shiftCardSrc).toContain('AgendaItem');
  });

  it('enforces non-clipping single-line layout and responsive sizing on PasswordStrengthMeter', () => {
    const meterSrc = fs.readFileSync(
      path.join(SRC_ROOT, 'components/ui/PasswordChecklist.tsx'),
      'utf8'
    );
    expect(meterSrc).toContain('numberOfLines={1}');
    expect(meterSrc).toContain('flexShrink: 0');
    // Ensure minWidth is at least 72 to fit "Too weak" without text wrapping or clipping
    const match = meterSrc.match(/minWidth:\s*(\d+)/);
    expect(match).not.toBeNull();
    expect(Number(match![1])).toBeGreaterThanOrEqual(72);
  });

  it('wires font loading, native splash hold, SafeAreaProvider, and ThemeProvider in App.tsx', () => {
    const appSrc = fs.readFileSync(path.join(MOBILE_ROOT, 'App.tsx'), 'utf8');
    expect(appSrc).toContain('SplashScreen.preventAutoHideAsync');
    expect(appSrc).toContain('SplashScreen.hideAsync');
    expect(appSrc).toContain('useRotaFonts');
    expect(appSrc).toContain('fontsLoaded');
    expect(appSrc).toContain('SafeAreaProvider');
    expect(appSrc).toContain('ThemeProvider');
  });

  it('registers all 7 approved font assets in src/theme/fonts.ts', () => {
    const fontsSrc = fs.readFileSync(path.join(SRC_ROOT, 'theme/fonts.ts'), 'utf8');
    const requiredKeys = [
      'PlusJakartaSans_600SemiBold',
      'PlusJakartaSans_700Bold',
      'PlusJakartaSans_800ExtraBold',
      'Inter_400Regular',
      'Inter_500Medium',
      'Inter_600SemiBold',
      'Inter_800ExtraBold',
    ];
    for (const key of requiredKeys) {
      expect(fontsSrc).toContain(key);
    }
  });

  it('wires reduced-motion accessibility support across every animated component', () => {
    const hookSrc = fs.readFileSync(
      path.join(SRC_ROOT, 'hooks/useReducedMotion.ts'),
      'utf8'
    );
    expect(hookSrc).toContain('isReduceMotionEnabled');
    expect(hookSrc).toContain('reduceMotionChanged');

    const componentFiles = walkTsFiles(path.join(SRC_ROOT, 'components'));
    const animatedFiles = componentFiles.filter((file) => {
      const src = fs.readFileSync(file, 'utf8');
      return /\bAnimated\.|\banimationType=/.test(src);
    });

    expect(animatedFiles.length).toBeGreaterThanOrEqual(2);
    for (const file of animatedFiles) {
      const src = fs.readFileSync(file, 'utf8');
      expect(src).toContain('useReducedMotion');
    }
  });
});
