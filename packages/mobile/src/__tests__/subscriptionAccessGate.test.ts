/**
 * Rota Mobile — BUG-036 fail-closed subscription write gate.
 * Authority: PRD Section 10.2 (restricted mode is read-only).
 */

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  TEAM_ACCESS_MAX_FRESHNESS_MS,
  TEAM_ACCESS_REFRESH_COOLDOWN_MS,
  decideTeamAccessAutoRefresh,
  resolveTeamWriteAccess,
  resolveTeamWriteAccessState,
  shouldShowSubscriptionBanner,
  type TeamAccessState,
} from '../utils/roles';

const ACTIVE_DETAILS = { teamId: 'team-a', accessState: 'ACTIVE' as TeamAccessState };
const RESTRICTED_DETAILS = { teamId: 'team-a', accessState: 'RESTRICTED' as TeamAccessState };

describe('BUG-036: authoritative subscription write gate', () => {
  it('fails closed while authoritative team details are loading or absent', () => {
    expect(resolveTeamWriteAccess({ sessionTeamId: 'team-a', isLoading: true })).toBe(false);
    expect(resolveTeamWriteAccess({ sessionTeamId: 'team-a', isPending: true })).toBe(false);
    expect(resolveTeamWriteAccess({ sessionTeamId: 'team-a' })).toBe(false);
  });

  it('fails closed when a stale cached ACTIVE state has no timestamp or exceeds the permitted freshness window', () => {
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isStale: true,
      })
    ).toBe(false);

    const nowMs = 1_000_000;
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isStale: true,
        dataUpdatedAt: nowMs - TEAM_ACCESS_MAX_FRESHNESS_MS - 1,
        nowMs,
      })
    ).toBe(false);

    // Even when isStale is false, an expired freshness window must fail closed
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isStale: false,
        dataUpdatedAt: nowMs - TEAM_ACCESS_MAX_FRESHNESS_MS - 1,
        nowMs,
      })
    ).toBe(false);
  });

  it('keeps writes stable during routine background refresh within the permitted freshness window for ACTIVE or GRACE', () => {
    const nowMs = 1_000_000;
    const recentUpdatedAt = nowMs - 65_000; // 65s ago (past 60s staleTime, well within 5m freshness window)

    const activeRefreshing = resolveTeamWriteAccessState({
      sessionTeamId: 'team-a',
      teamDetails: ACTIVE_DETAILS,
      isStale: true,
      isFetching: true,
      dataUpdatedAt: recentUpdatedAt,
      nowMs,
    });
    expect(activeRefreshing.status).toBe('ALLOWED');
    expect(activeRefreshing.canWrite).toBe(true);
    expect(activeRefreshing.isRestricted).toBe(false);
    expect(activeRefreshing.isBackgroundRefreshing).toBe(true);
    expect(activeRefreshing.isConfirmedRestricted).toBe(false);

    const graceRefreshing = resolveTeamWriteAccessState({
      sessionTeamId: 'team-a',
      teamDetails: { teamId: 'team-a', accessState: 'GRACE' },
      isStale: true,
      isFetching: true,
      dataUpdatedAt: recentUpdatedAt,
      nowMs,
    });
    expect(graceRefreshing.canWrite).toBe(true);
    expect(graceRefreshing.isBackgroundRefreshing).toBe(true);

    // Fails closed during background refetch if freshness timestamp is missing or expired
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isFetching: true,
      })
    ).toBe(false);
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isFetching: true,
        dataUpdatedAt: nowMs - TEAM_ACCESS_MAX_FRESHNESS_MS - 1000,
        nowMs,
      })
    ).toBe(false);
  });

  it('fails closed on query error regardless of cached ACTIVE state or freshness window', () => {
    const nowMs = 1_000_000;
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isError: true,
        dataUpdatedAt: nowMs - 10_000,
        nowMs,
      })
    ).toBe(false);
    expect(resolveTeamWriteAccess({ sessionTeamId: 'team-a', isError: true })).toBe(false);
  });

  it('allows writes only on a fresh, team-matched ACTIVE or GRACE response', () => {
    expect(
      resolveTeamWriteAccess({ sessionTeamId: 'team-a', teamDetails: ACTIVE_DETAILS })
    ).toBe(true);
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: { teamId: 'team-a', accessState: 'GRACE' },
      })
    ).toBe(true);
  });

  it('fails closed for restricted, unknown, and team-mismatched responses', () => {
    expect(
      resolveTeamWriteAccess({ sessionTeamId: 'team-a', teamDetails: RESTRICTED_DETAILS })
    ).toBe(false);
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: { teamId: 'team-a', accessState: 'UNKNOWN' },
      })
    ).toBe(false);
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-a',
        teamDetails: { teamId: 'team-b', accessState: 'ACTIVE' },
      })
    ).toBe(false);
    expect(resolveTeamWriteAccess({ sessionTeamId: '', teamDetails: ACTIVE_DETAILS })).toBe(false);
  });

  it('immediately restricts when background refresh discovers expired/restricted entitlement and recovers only after fresh ACTIVE response', () => {
    const nowMs = 1_000_000;
    let details = ACTIVE_DETAILS;
    let isFetching = false;
    let isStale = false;
    let isError = false;
    let dataUpdatedAt = nowMs - 10_000;

    const evaluate = (clock = nowMs) =>
      resolveTeamWriteAccessState({
        sessionTeamId: 'team-a',
        teamDetails: details,
        isFetching,
        isStale,
        isError,
        dataUpdatedAt,
        nowMs: clock,
      });

    // 1. Fresh ACTIVE allows writes
    expect(evaluate().canWrite).toBe(true);

    // 2. Routine background refresh at 65s stays stable (no button flicker)
    isStale = true;
    isFetching = true;
    const midRefresh = evaluate(dataUpdatedAt + 65_000);
    expect(midRefresh.canWrite).toBe(true);
    expect(midRefresh.isBackgroundRefreshing).toBe(true);

    // 3. Server responds that subscription expired -> RESTRICTED immediately blocks writes
    details = RESTRICTED_DETAILS;
    isStale = false;
    isFetching = false;
    dataUpdatedAt = nowMs + 65_200;
    const afterExpiry = evaluate(dataUpdatedAt + 100);
    expect(afterExpiry.canWrite).toBe(false);
    expect(afterExpiry.isConfirmedRestricted).toBe(true);

    // 4. Subsequent background refresh of RESTRICTED stays fail-closed
    isFetching = true;
    expect(evaluate(dataUpdatedAt + 200).canWrite).toBe(false);

    // 5. Server responds ACTIVE after payment -> recovers
    details = ACTIVE_DETAILS;
    isFetching = false;
    dataUpdatedAt = nowMs + 70_000;
    expect(evaluate(dataUpdatedAt + 100).canWrite).toBe(true);

    // 6. Network failure during later refresh immediately fails closed as VERIFICATION_ERROR
    isError = true;
    const afterNetworkError = evaluate(dataUpdatedAt + 65_000);
    expect(afterNetworkError.canWrite).toBe(false);
    expect(afterNetworkError.status).toBe('VERIFICATION_ERROR');
    expect(afterNetworkError.isVerificationError).toBe(true);
    expect(afterNetworkError.isConfirmedRestricted).toBe(false);
  });

  it('fails closed across account or team switching until the new team responds', () => {
    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-b',
        teamDetails: ACTIVE_DETAILS,
      })
    ).toBe(false);

    expect(
      resolveTeamWriteAccess({
        sessionTeamId: 'team-b',
        teamDetails: { teamId: 'team-b', accessState: 'ACTIVE' },
      })
    ).toBe(true);
  });

  describe('Verification vs. Error vs. Confirmed Restriction State Distinction', () => {
    it('classifies stale ACTIVE data as VERIFYING (not confirmed restricted) while remaining fail-closed', () => {
      const state = resolveTeamWriteAccessState({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isStale: true,
      });

      expect(state.status).toBe('VERIFYING');
      expect(state.canWrite).toBe(false);
      expect(state.isRestricted).toBe(true);
      expect(state.isVerifying).toBe(true);
      expect(state.isVerificationError).toBe(false);
      expect(state.isConfirmedRestricted).toBe(false);
      expect(state.effectiveAccessState).toBe('ACTIVE');
    });

    it('classifies network/query failures as VERIFICATION_ERROR (not confirmed restricted) while remaining fail-closed', () => {
      const state = resolveTeamWriteAccessState({
        sessionTeamId: 'team-a',
        teamDetails: ACTIVE_DETAILS,
        isError: true,
        isStale: true,
      });

      expect(state.status).toBe('VERIFICATION_ERROR');
      expect(state.canWrite).toBe(false);
      expect(state.isRestricted).toBe(true);
      expect(state.isVerifying).toBe(false);
      expect(state.isVerificationError).toBe(true);
      expect(state.isConfirmedRestricted).toBe(false);
    });

    it('classifies confirmed NO_SUBSCRIPTION and RESTRICTED responses as isConfirmedRestricted', () => {
      const noSub = resolveTeamWriteAccessState({
        sessionTeamId: 'team-a',
        teamDetails: { teamId: 'team-a', accessState: 'NO_SUBSCRIPTION' },
      });
      expect(noSub.status).toBe('NO_SUBSCRIPTION');
      expect(noSub.canWrite).toBe(false);
      expect(noSub.isConfirmedRestricted).toBe(true);

      const restricted = resolveTeamWriteAccessState({
        sessionTeamId: 'team-a',
        teamDetails: RESTRICTED_DETAILS,
      });
      expect(restricted.status).toBe('RESTRICTED');
      expect(restricted.canWrite).toBe(false);
      expect(restricted.isConfirmedRestricted).toBe(true);
    });

    it('only shows subscription banners for confirmed non-ACTIVE states (never for ACTIVE or unresolved UNKNOWN)', () => {
      expect(shouldShowSubscriptionBanner('ACTIVE')).toBe(false);
      expect(shouldShowSubscriptionBanner('UNKNOWN')).toBe(false);
      expect(shouldShowSubscriptionBanner(undefined)).toBe(false);
      expect(shouldShowSubscriptionBanner(null)).toBe(false);
      expect(shouldShowSubscriptionBanner('NO_SUBSCRIPTION')).toBe(true);
      expect(shouldShowSubscriptionBanner('GRACE')).toBe(true);
      expect(shouldShowSubscriptionBanner('RESTRICTED')).toBe(true);
    });
  });

  describe('Loop-Free, Cooldown-Guarded Auto-Refresh Decision Logic', () => {
    const baseInput = {
      teamId: 'team-a',
      isFocused: true,
      wasFocused: true,
      isOffline: false,
      isFetching: false,
      isStale: true,
      isError: false,
      hasData: true,
      dataUpdatedAt: 1000,
      nowMs: 70_000,
      lastAttemptAtMs: 0,
      lastStaleCycleKey: null as string | null,
    };

    it('refreshes once when a focused screen becomes stale, then blocks repeated attempts for the same cycle', () => {
      const first = decideTeamAccessAutoRefresh(baseInput);
      expect(first.shouldRefetch).toBe(true);
      expect(first.cycleKey).toBe('team-a:1000');

      // Same cycleKey after cooldown still blocked -> impossible to loop
      const second = decideTeamAccessAutoRefresh({
        ...baseInput,
        nowMs: baseInput.nowMs + TEAM_ACCESS_REFRESH_COOLDOWN_MS + 10_000,
        lastAttemptAtMs: baseInput.nowMs,
        lastStaleCycleKey: first.cycleKey,
      });
      expect(second.shouldRefetch).toBe(false);

      // Next cycle (new dataUpdatedAt) after cooldown is allowed again
      const nextCycle = decideTeamAccessAutoRefresh({
        ...baseInput,
        dataUpdatedAt: 71_000,
        nowMs: 132_000,
        lastAttemptAtMs: baseInput.nowMs,
        lastStaleCycleKey: first.cycleKey,
      });
      expect(nextCycle.shouldRefetch).toBe(true);
    });

    it('recovers stale or errored queries on screen focus transition (false -> true) subject to cooldown', () => {
      const focusRecovery = decideTeamAccessAutoRefresh({
        ...baseInput,
        wasFocused: false,
        isFocused: true,
        isError: true,
        lastAttemptAtMs: 0,
      });
      expect(focusRecovery.shouldRefetch).toBe(true);

      // Blocked within cooldown window to prevent rapid tab-switch request storms
      const withinCooldown = decideTeamAccessAutoRefresh({
        ...baseInput,
        wasFocused: false,
        isFocused: true,
        isError: true,
        nowMs: 72_000,
        lastAttemptAtMs: 70_000,
      });
      expect(withinCooldown.shouldRefetch).toBe(false);
    });

    it('never auto-refreshes unfocused tabs, offline screens, active fetches, or continuously focused error states', () => {
      expect(decideTeamAccessAutoRefresh({ ...baseInput, isFocused: false }).shouldRefetch).toBe(false);
      expect(decideTeamAccessAutoRefresh({ ...baseInput, isOffline: true }).shouldRefetch).toBe(false);
      expect(decideTeamAccessAutoRefresh({ ...baseInput, isFetching: true }).shouldRefetch).toBe(false);
      expect(decideTeamAccessAutoRefresh({ ...baseInput, isError: true }).shouldRefetch).toBe(false);
    });
  });

  describe('Nine-Screen Misleading-Banner Audit & Billing Sync Contracts', () => {
    const mobileSrcDir = path.resolve(__dirname, '..');

    it('prevents misleading restriction messages while verifying across TeamRoster, Schedule, and CreateEditShift', () => {
      const rosterSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'TeamRosterScreen.tsx'), 'utf8');
      const scheduleSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'ScheduleScreen.tsx'), 'utf8');
      const editorSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'CreateEditShiftScreen.tsx'), 'utf8');

      expect(rosterSrc).toContain('isOwner && isConfirmedRestricted');
      expect(rosterSrc).not.toContain('isOwner && isWorkspaceRestricted');
      expect(rosterSrc).toContain('shouldShowSubscriptionBanner(effectiveAccessState)');

      expect(scheduleSrc).toContain('isOwnerOrManager && isConfirmedRestricted');
      expect(scheduleSrc).not.toContain('isOwnerOrManager && isWorkspaceRestricted');

      expect(editorSrc).toContain('if (isConfirmedRestricted)');
      expect(editorSrc).not.toContain('if (isWorkspaceRestricted)');
    });

    it('uses authoritative teamDetails accessState and shouldShowSubscriptionBanner on swap and member screens', () => {
      const screens = [
        'SwapsScreen.tsx',
        'RequestSwapScreen.tsx',
        'SwapDetailScreen.tsx',
        'InviteStaffScreen.tsx',
        'MemberDetailScreen.tsx',
      ];
      for (const screen of screens) {
        const src = fs.readFileSync(path.join(mobileSrcDir, 'screens', screen), 'utf8');
        expect(src, screen).toContain('shouldShowSubscriptionBanner(effectiveAccessState)');
        expect(src, screen).toContain('teamDetailsQuery.data?.accessState');
      }
    });

    it('synchronizes teamDetails and profile state after plan changes and billing refreshes', () => {
      const planPickerSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'PlanPickerScreen.tsx'), 'utf8');
      const billingSrc = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'BillingScreen.tsx'), 'utf8');

      expect(planPickerSrc).toContain('teamQueryKeys.teamDetails(teamId)');
      expect(planPickerSrc).toContain('refreshUserProfileAndTeams()');
      expect(billingSrc).toContain('refreshUserProfileAndTeams()');
    });

    it('keeps all nine gated screens free of direct teamDetailsQuery.isFetching/isStale button flicker', () => {
      const allNineScreens = [
        'ScheduleScreen.tsx',
        'CreateEditShiftScreen.tsx',
        'ShiftDetailScreen.tsx',
        'SwapsScreen.tsx',
        'RequestSwapScreen.tsx',
        'SwapDetailScreen.tsx',
        'TeamRosterScreen.tsx',
        'InviteStaffScreen.tsx',
        'MemberDetailScreen.tsx',
      ];
      for (const screen of allNineScreens) {
        const src = fs.readFileSync(path.join(mobileSrcDir, 'screens', screen), 'utf8');
        expect(src, screen).toContain('useTeamWriteAccess()');
        expect(src, screen).not.toMatch(/teamDetailsQuery\.(isFetching|isStale)/);
      }
    });
  });
});
