import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ROTA_SPLASH_TIMING,
  resolveRotaSplashTiming,
} from '../utils/splashTiming';
import { resolveRosterLastUpdatedIso } from '../services/teamApi';

const mobileRoot = path.resolve(__dirname, '..');
const packageRoot = path.resolve(__dirname, '../..');

describe('BUG-051: Branded RotaSplash Restoration & Reduced-Motion Safety', () => {
  it('enforces the approved 2,000 ms minimum duration, ~560 ms intro completion, and 300 ms exit fade', () => {
    const timing = resolveRotaSplashTiming({ reducedMotion: false });

    expect(ROTA_SPLASH_TIMING.defaultMinDurationMs).toBe(2000);
    expect(timing.isAnimated).toBe(true);
    expect(timing.effectiveMinMs).toBe(2000);
    expect(timing.introCompleteMs).toBe(560);
    expect(timing.holdDurationMs).toBe(1440);
    expect(timing.exitDurationMs).toBe(300);
    expect(timing.totalMinDurationMs).toBe(2300);
    expect(timing.totalMinDurationMs).toBeLessThanOrEqual(2500);
  });

  it('preserves reduced-motion accessibility with 1,000 ms minimum duration, 120 ms fade, and immediate visibility', () => {
    const timing = resolveRotaSplashTiming({ reducedMotion: true });

    expect(ROTA_SPLASH_TIMING.reducedMotionMinDurationMs).toBe(1000);
    expect(ROTA_SPLASH_TIMING.reducedMotionExitFadeMs).toBe(120);
    expect(timing.isAnimated).toBe(false);
    expect(timing.effectiveMinMs).toBe(1000);
    expect(timing.introCompleteMs).toBe(0);
    expect(timing.holdDurationMs).toBe(1000);
    expect(timing.exitDurationMs).toBe(120);
    expect(timing.totalMinDurationMs).toBe(1120);

    // Honors explicit smaller caller overrides cleanly
    expect(
      resolveRotaSplashTiming({ reducedMotion: true, minDurationMs: 250 }).effectiveMinMs
    ).toBe(250);
    expect(
      resolveRotaSplashTiming({ reducedMotion: false, animate: false })
    ).toMatchObject({
      isAnimated: false,
      introCompleteMs: 0,
      effectiveMinMs: 2000,
      exitDurationMs: 300,
    });
  });

  it('preserves all original branded visual elements and stops in-flight animations on reduced-motion switch', () => {
    const splashSrc = fs.readFileSync(
      path.join(mobileRoot, 'components', 'ui', 'SplashScreen.tsx'),
      'utf8'
    );

    // Branded visual elements preserved
    expect(splashSrc).toContain('circle(520)');
    expect(splashSrc).toContain('circle(360)');
    expect(splashSrc).toContain('circle(220)');
    expect(splashSrc).toContain('Users');
    expect(splashSrc).toContain('CalendarDays');
    expect(splashSrc).toContain('ArrowRightLeft');
    expect(splashSrc).toContain('Clock3');
    expect(splashSrc).toContain('logoTile.ring');
    expect(splashSrc).toContain('logoTile.hands');
    expect(splashSrc).toContain('strings.splash.wordmark');
    expect(splashSrc).toContain('strings.splash.tagline');
    expect(splashSrc).toContain('strings.splash.footer');
    expect(splashSrc).toContain('FONT_FAMILIES.headingExtraBold');

    // Reduced-motion visibility guarantees even when isReduceMotionEnabled resolves async
    expect(splashSrc).toContain('const initialIntroOpacity = isAnimated ? 0 : 1;');
    expect(splashSrc).toContain('v.stopAnimation();');
    expect(splashSrc).toContain('v.setValue(1);');
    expect(splashSrc).toContain('intro.stop();');
    expect(splashSrc).toContain('mountedAtRef');
  });

  it('keeps AppNavigator mounted concurrently behind RotaSplash so deep links and session restore are uninterrupted', () => {
    const appSrc = fs.readFileSync(path.join(packageRoot, 'App.tsx'), 'utf8');

    expect(appSrc).toContain('<AppNavigator />');
    expect(appSrc).toContain('<RotaSplash');
    expect(appSrc).toContain('ready={appReady}');
    expect(appSrc).toContain('onFinish={() => setShowSplash(false)}');
    expect(appSrc).toContain('const appReady = fontsReady && !isSessionRestoring;');
  });
});

describe('TeamRosterScreen lastUpdatedIso fallback truthfulness', () => {
  const T_OLD = Date.parse('2026-12-09T08:00:00.000Z');
  const T_NEW = Date.parse('2026-12-09T09:45:00.000Z');

  it('uses membersDataUpdatedAt for the members section and never lets newer teamDetails or invites misrepresent stale members', () => {
    // Stale members (08:00) while teamDetails and invites refreshed at 09:45
    const result = resolveRosterLastUpdatedIso({
      activeSection: 'members',
      hasMembersData: true,
      membersDataUpdatedAt: T_OLD,
      membersIsError: false,
      hasInvitesData: true,
      invitesDataUpdatedAt: T_NEW,
      invitesIsError: false,
      hasTeamDetailsData: true,
      teamDetailsDataUpdatedAt: T_NEW,
    });
    expect(result).toBe('2026-12-09T08:00:00.000Z');

    // Same guarantee when a background members refetch fails while cached rows remain displayed
    const staleAfterError = resolveRosterLastUpdatedIso({
      activeSection: 'members',
      hasMembersData: true,
      membersDataUpdatedAt: T_OLD,
      membersIsError: true,
      hasInvitesData: true,
      invitesDataUpdatedAt: T_NEW,
      invitesIsError: false,
      hasTeamDetailsData: true,
      teamDetailsDataUpdatedAt: T_NEW,
    });
    expect(staleAfterError).toBe('2026-12-09T08:00:00.000Z');
  });

  it('uses invitesDataUpdatedAt for the invites section and never lets newer teamDetails or members misrepresent stale invites', () => {
    const result = resolveRosterLastUpdatedIso({
      activeSection: 'invites',
      hasMembersData: true,
      membersDataUpdatedAt: T_NEW,
      membersIsError: false,
      hasInvitesData: true,
      invitesDataUpdatedAt: T_OLD,
      invitesIsError: true,
      hasTeamDetailsData: true,
      teamDetailsDataUpdatedAt: T_NEW,
    });
    expect(result).toBe('2026-12-09T08:00:00.000Z');
  });

  it('returns null instead of teamDetails timestamp when the active roster section failed with no cached list data', () => {
    expect(
      resolveRosterLastUpdatedIso({
        activeSection: 'members',
        hasMembersData: false,
        membersDataUpdatedAt: 0,
        membersIsError: true,
        hasInvitesData: false,
        invitesDataUpdatedAt: 0,
        invitesIsError: false,
        hasTeamDetailsData: true,
        teamDetailsDataUpdatedAt: T_NEW,
      })
    ).toBeNull();

    expect(
      resolveRosterLastUpdatedIso({
        activeSection: 'invites',
        hasMembersData: true,
        membersDataUpdatedAt: T_NEW,
        membersIsError: false,
        hasInvitesData: false,
        invitesDataUpdatedAt: 0,
        invitesIsError: true,
        hasTeamDetailsData: true,
        teamDetailsDataUpdatedAt: T_NEW,
      })
    ).toBeNull();
  });

  it('falls back to teamDetailsDataUpdatedAt only when the active roster section has neither cached data nor an error', () => {
    const fallback = resolveRosterLastUpdatedIso({
      activeSection: 'members',
      hasMembersData: false,
      membersDataUpdatedAt: 0,
      membersIsError: false,
      hasInvitesData: false,
      invitesDataUpdatedAt: 0,
      invitesIsError: false,
      hasTeamDetailsData: true,
      teamDetailsDataUpdatedAt: T_NEW,
    });
    expect(fallback).toBe('2026-12-09T09:45:00.000Z');
  });

  it('returns null when no query has valid timestamps', () => {
    expect(
      resolveRosterLastUpdatedIso({
        activeSection: 'members',
        hasMembersData: false,
        membersDataUpdatedAt: 0,
        membersIsError: false,
        hasInvitesData: false,
        invitesDataUpdatedAt: Number.NaN,
        invitesIsError: false,
        hasTeamDetailsData: false,
        teamDetailsDataUpdatedAt: 0,
      })
    ).toBeNull();
  });

  it('wires TeamRosterScreen to derive lastUpdatedIso from query dataUpdatedAt without queryFn state mutation', () => {
    const rosterSrc = fs.readFileSync(
      path.join(mobileRoot, 'screens', 'TeamRosterScreen.tsx'),
      'utf8'
    );
    expect(rosterSrc).toContain('resolveRosterLastUpdatedIso');
    expect(rosterSrc).toContain('membersQuery.dataUpdatedAt');
    expect(rosterSrc).toContain('invitesQuery.dataUpdatedAt');
    expect(rosterSrc).toContain('teamDetailsQuery.dataUpdatedAt');
    expect(rosterSrc).not.toContain('setLastUpdatedIso');
    expect(rosterSrc).toContain('formatLastUpdatedLabel(lastUpdatedIso, userTimeZone)');
  });
});
