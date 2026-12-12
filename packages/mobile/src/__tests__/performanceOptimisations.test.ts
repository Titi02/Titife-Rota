import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  getCachedDateTimeFormat,
  getDateTimeFormatCacheSizeForTesting,
  clearDateTimeFormatCacheForTesting,
} from '../utils/dateFormatCache';
import {
  getNetworkSubscriptionStatsForTesting,
  resetSharedNetworkStatusForTesting,
} from '../hooks/useNetworkStatus';

const mobileRoot = path.resolve(__dirname, '..');

describe('Mobile Performance Optimisations & Regression Guards', () => {
  beforeEach(() => {
    clearDateTimeFormatCacheForTesting();
    resetSharedNetworkStatusForTesting();
  });

  it('reuses cached Intl.DateTimeFormat instances per locale/options while preserving time zones', () => {
    const f1 = getCachedDateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Africa/Lagos',
    });
    const f2 = getCachedDateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      hour12: false,
      minute: '2-digit',
      hour: '2-digit',
    });
    const f3 = getCachedDateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'UTC',
    });

    expect(f1).toBe(f2);
    expect(f1).not.toBe(f3);
    expect(getDateTimeFormatCacheSizeForTesting()).toBe(2);

    const sample = new Date('2026-12-06T12:00:00.000Z');
    expect(f1.format(sample)).toBe('13:00');
    expect(f3.format(sample)).toBe('12:00');
  });

  it('uses the approved BUG-051 RotaSplash timing contract (2000ms normal, 1000ms reduced, 300ms/120ms fade)', () => {
    const splashSrc = fs.readFileSync(
      path.join(mobileRoot, 'components', 'ui', 'SplashScreen.tsx'),
      'utf8'
    );
    const timingSrc = fs.readFileSync(
      path.join(mobileRoot, 'utils', 'splashTiming.ts'),
      'utf8'
    );
    expect(timingSrc).toContain('defaultMinDurationMs: 2000');
    expect(timingSrc).toContain('reducedMotionMinDurationMs: 1000');
    expect(timingSrc).toContain('exitFadeMs: 300');
    expect(timingSrc).toContain('reducedMotionExitFadeMs: 120');
    expect(splashSrc).toContain('resolveRotaSplashTiming');
    expect(splashSrc).not.toContain('minDurationMs = 2200');
    expect(splashSrc).not.toContain('minDurationMs = 0');
  });

  it('consolidates duplicate teamDetails queries into useTeamWriteAccess across all five screens', () => {
    const screens = [
      'ScheduleScreen.tsx',
      'TeamRosterScreen.tsx',
      'CreateEditShiftScreen.tsx',
      'InviteStaffScreen.tsx',
      'MemberDetailScreen.tsx',
    ];
    for (const file of screens) {
      const src = fs.readFileSync(path.join(mobileRoot, 'screens', file), 'utf8');
      expect(src).toContain('useTeamWriteAccess');
      expect(src).not.toMatch(/getTeamDetails\(/);
      expect(src).not.toContain('staleTime: 30 * 1000');
    }
  });

  it('gates tab foreground refreshes by screen focus and uses a single shared NetInfo subscription', () => {
    const tabs = [
      'ScheduleScreen.tsx',
      'TeamRosterScreen.tsx',
      'SwapsScreen.tsx',
      'ActivityScreen.tsx',
    ];
    for (const file of tabs) {
      const src = fs.readFileSync(path.join(mobileRoot, 'screens', file), 'utf8');
      expect(src).toContain('useIsFocused');
      expect(src).toContain('enabled: isFocused');
    }

    const stats = getNetworkSubscriptionStatsForTesting();
    expect(stats.listenerCount).toBe(0);
    expect(stats.isSubscribed).toBe(false);
  });

  it('memoizes AuthContext provider value, skips unchanged startup metadata writes, and parallelizes invite preview', () => {
    const authSrc = fs.readFileSync(path.join(mobileRoot, 'context', 'AuthContext.tsx'), 'utf8');
    expect(authSrc).toContain('const contextValue = useMemo<AuthContextType>');
    expect(authSrc).toContain('if (metadataChanged)');

    const inviteSrc = fs.readFileSync(
      path.join(mobileRoot, 'screens', 'InviteLandingScreen.tsx'),
      'utf8'
    );
    expect(inviteSrc).toContain('setPendingInviteContext(canonicalToken)');
    expect(inviteSrc).toContain('previewInvite(canonicalToken)');
    expect(inviteSrc).toMatch(/Promise\.all\(\[\s*setPendingInviteContext\(canonicalToken\),\s*previewInvite\(canonicalToken\)/);
  });
});
