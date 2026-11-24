/**
 * Rota Mobile — Offline Hydration Race & Freshness Guard Test Suite
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.10 (FR-140 to FR-148), AR-25, AR-35
 *
 * Validates request-identity, monotonic timestamp, and server-precedence freshness guards
 * during asynchronous offline hydration.
 *
 * Covers all 7 required regression scenarios:
 * 1. Hydration finishes before online fetch.
 * 2. Online fetch finishes before hydration.
 * 3. Online fetch returns an empty schedule ([]).
 * 4. Team switches while hydration is pending.
 * 5. User logs out while hydration is pending.
 * 6. Offline cold reopen restores valid cached shifts.
 * 7. A stale result never overwrites a newer server timestamp.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  evaluateHydrationFreshness,
  ScheduleFreshnessState,
  HydrationRequestIdentity,
  SetShiftsOptions,
} from '../context/ScheduleContext';
import type { HydratedShiftsResult } from '../services/offlineShiftStorage';
import type { Shift } from '../types/schedule';

function createMockShift(id: string, title: string, endsInHours = 5): Shift {
  return {
    id,
    teamId: 'team-race-1',
    assigneeUserId: 'user-race-1',
    assigneeName: 'Alex Worker',
    role: 'STAFF',
    startsAt: new Date(Date.now() + 1 * 3600 * 1000).toISOString(),
    endsAt: new Date(Date.now() + endsInHours * 3600 * 1000).toISOString(),
    title,
    version: 1,
  };
}

/**
 * Deterministic schedule state machine mirroring ScheduleProvider lifecycle.
 * Validates how context state transitions under asynchronous hydration and online responses.
 */
class ScheduleStateHarness {
  sessionId = 1;
  currentUserId: string | null = 'user-race-1';
  currentTeamId: string | null = 'team-race-1';
  hasAppliedServerResponse = false;
  latestAppliedServerTime: string | null = null;
  shifts: Shift[] = [];
  isOfflineCached = false;
  isStaleWarning = false;
  lastServerTime: string | null = null;

  switchIdentity(userId: string | null, teamId: string | null) {
    this.sessionId += 1;
    this.currentUserId = userId;
    this.currentTeamId = teamId;
    this.hasAppliedServerResponse = false;
    this.latestAppliedServerTime = null;
    this.lastServerTime = null;
    this.shifts = [];
    this.isOfflineCached = false;
    this.isStaleWarning = false;
  }

  logout() {
    this.switchIdentity(null, null);
  }

  createHydrationRequest(): HydrationRequestIdentity {
    if (!this.currentUserId || !this.currentTeamId) {
      throw new Error('Cannot create hydration request without active identity');
    }
    return {
      sessionId: this.sessionId,
      userId: this.currentUserId,
      teamId: this.currentTeamId,
    };
  }

  setShifts(newShifts: Shift[], options?: SetShiftsOptions) {
    if (options?.serverTime || options?.source === 'server') {
      this.hasAppliedServerResponse = true;
    }

    if (options?.serverTime) {
      const incomingMs = Date.parse(options.serverTime);
      const currentMs = this.latestAppliedServerTime
        ? Date.parse(this.latestAppliedServerTime)
        : NaN;

      if (!Number.isFinite(currentMs) || incomingMs >= currentMs) {
        this.latestAppliedServerTime = options.serverTime;
        this.lastServerTime = options.serverTime;
      }
    }

    this.shifts = newShifts;
    this.isOfflineCached = false;
  }

  applyHydrationResult(
    request: HydrationRequestIdentity,
    result: HydratedShiftsResult | null
  ): { applied: boolean; reason?: string } {
    const currentState: ScheduleFreshnessState = {
      sessionId: this.sessionId,
      currentUserId: this.currentUserId,
      currentTeamId: this.currentTeamId,
      hasAppliedServerResponse: this.hasAppliedServerResponse,
      latestAppliedServerTime: this.latestAppliedServerTime,
    };

    const decision = evaluateHydrationFreshness(currentState, request, result);
    if (!decision.canApply) {
      return { applied: false, reason: decision.reason };
    }

    if (result && result.shifts.length > 0) {
      this.shifts = result.shifts;
      if (result.serverTime) {
        this.lastServerTime = result.serverTime;
        this.latestAppliedServerTime = result.serverTime;
      }
      this.isOfflineCached = true;
      this.isStaleWarning = result.isStale;
      return { applied: true };
    }

    return { applied: false, reason: 'EMPTY_HYDRATION' };
  }
}

describe('Batch 2.B — Asynchronous Offline Hydration Race Condition & Freshness Guards', () => {
  let harness: ScheduleStateHarness;

  beforeEach(() => {
    harness = new ScheduleStateHarness();
  });

  describe('Core Guard Evaluation Unit Tests (evaluateHydrationFreshness)', () => {
    it('approves valid offline hydration for an active matching session when no server response has arrived', () => {
      const currentState: ScheduleFreshnessState = {
        sessionId: 1,
        currentUserId: 'user-1',
        currentTeamId: 'team-1',
        hasAppliedServerResponse: false,
        latestAppliedServerTime: null,
      };
      const request: HydrationRequestIdentity = {
        sessionId: 1,
        userId: 'user-1',
        teamId: 'team-1',
      };
      const result: HydratedShiftsResult = {
        shifts: [createMockShift('s1', 'Shift 1')],
        serverTime: '2026-11-19T08:00:00.000Z',
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 0,
      };

      const decision = evaluateHydrationFreshness(currentState, request, result);
      expect(decision).toEqual({ canApply: true });
    });

    it('rejects hydration when sessionId has progressed (SESSION_MISMATCH)', () => {
      const currentState: ScheduleFreshnessState = {
        sessionId: 2, // Session incremented
        currentUserId: 'user-1',
        currentTeamId: 'team-1',
        hasAppliedServerResponse: false,
        latestAppliedServerTime: null,
      };
      const request: HydrationRequestIdentity = {
        sessionId: 1, // Old session
        userId: 'user-1',
        teamId: 'team-1',
      };
      const result: HydratedShiftsResult = {
        shifts: [createMockShift('s1', 'Shift 1')],
        serverTime: '2026-11-19T08:00:00.000Z',
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 0,
      };

      const decision = evaluateHydrationFreshness(currentState, request, result);
      expect(decision).toEqual({ canApply: false, reason: 'SESSION_MISMATCH' });
    });

    it('rejects hydration when userId or teamId has changed (IDENTITY_MISMATCH)', () => {
      const currentState: ScheduleFreshnessState = {
        sessionId: 1,
        currentUserId: 'user-1',
        currentTeamId: 'team-2', // Switched to Team 2
        hasAppliedServerResponse: false,
        latestAppliedServerTime: null,
      };
      const request: HydrationRequestIdentity = {
        sessionId: 1,
        userId: 'user-1',
        teamId: 'team-1', // Requested for Team 1
      };
      const result: HydratedShiftsResult = {
        shifts: [createMockShift('s1', 'Shift 1')],
        serverTime: '2026-11-19T08:00:00.000Z',
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 0,
      };

      const decision = evaluateHydrationFreshness(currentState, request, result);
      expect(decision).toEqual({ canApply: false, reason: 'IDENTITY_MISMATCH' });
    });

    it('rejects hydration when server response has already applied, even if result has newer date (SERVER_RESPONSE_ALREADY_APPLIED)', () => {
      const currentState: ScheduleFreshnessState = {
        sessionId: 1,
        currentUserId: 'user-1',
        currentTeamId: 'team-1',
        hasAppliedServerResponse: true, // Server already responded
        latestAppliedServerTime: '2026-11-19T10:00:00.000Z',
      };
      const request: HydrationRequestIdentity = {
        sessionId: 1,
        userId: 'user-1',
        teamId: 'team-1',
      };
      const result: HydratedShiftsResult = {
        shifts: [createMockShift('s1', 'Shift 1')],
        serverTime: '2026-11-19T09:00:00.000Z',
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 0,
      };

      const decision = evaluateHydrationFreshness(currentState, request, result);
      expect(decision).toEqual({ canApply: false, reason: 'SERVER_RESPONSE_ALREADY_APPLIED' });
    });

    it('rejects hydration when result timestamp is older than latestAppliedServerTime (STALE_TIMESTAMP)', () => {
      const currentState: ScheduleFreshnessState = {
        sessionId: 1,
        currentUserId: 'user-1',
        currentTeamId: 'team-1',
        hasAppliedServerResponse: false,
        latestAppliedServerTime: '2026-11-19T14:00:00.000Z',
      };
      const request: HydrationRequestIdentity = {
        sessionId: 1,
        userId: 'user-1',
        teamId: 'team-1',
      };
      const result: HydratedShiftsResult = {
        shifts: [createMockShift('s1', 'Shift 1')],
        serverTime: '2026-11-19T12:00:00.000Z', // 2 hours older
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 0,
      };

      const decision = evaluateHydrationFreshness(currentState, request, result);
      expect(decision).toEqual({ canApply: false, reason: 'STALE_TIMESTAMP' });
    });

    it('rejects null or empty hydration results (EMPTY_HYDRATION)', () => {
      const currentState: ScheduleFreshnessState = {
        sessionId: 1,
        currentUserId: 'user-1',
        currentTeamId: 'team-1',
        hasAppliedServerResponse: false,
        latestAppliedServerTime: null,
      };
      const request: HydrationRequestIdentity = {
        sessionId: 1,
        userId: 'user-1',
        teamId: 'team-1',
      };

      expect(evaluateHydrationFreshness(currentState, request, null)).toEqual({
        canApply: false,
        reason: 'EMPTY_HYDRATION',
      });

      const emptyResult: HydratedShiftsResult = {
        shifts: [],
        serverTime: '2026-11-19T12:00:00.000Z',
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 2,
      };
      expect(evaluateHydrationFreshness(currentState, request, emptyResult)).toEqual({
        canApply: false,
        reason: 'EMPTY_HYDRATION',
      });
    });
  });

  describe('Full Scenario Regression Tests (Scenarios 1 through 7)', () => {
    it('Scenario 1: Hydration finishes before online fetch: offline data shown first, then overwritten by online data', () => {
      // Step A: Hydration request in flight
      const request = harness.createHydrationRequest();
      const cachedShifts = [createMockShift('s-cached-1', 'Yesterday Cached Shift')];
      const cachedServerTime = '2026-11-19T08:00:00.000Z';

      // Step B: Hydration completes first
      const hydrationRes = harness.applyHydrationResult(request, {
        shifts: cachedShifts,
        serverTime: cachedServerTime,
        syncedAtMs: Date.now() - 3600 * 1000,
        isStale: false,
        expiredCount: 0,
      });

      expect(hydrationRes.applied).toBe(true);
      expect(harness.shifts).toHaveLength(1);
      expect(harness.shifts[0].title).toBe('Yesterday Cached Shift');
      expect(harness.lastServerTime).toBe(cachedServerTime);
      expect(harness.isOfflineCached).toBe(true);
      expect(harness.hasAppliedServerResponse).toBe(false);

      // Step C: Online fetch arrives later with fresh data
      const onlineShifts = [
        createMockShift('s-online-1', 'Fresh Online Shift 1'),
        createMockShift('s-online-2', 'Fresh Online Shift 2'),
      ];
      const onlineServerTime = '2026-11-19T10:00:00.000Z';

      harness.setShifts(onlineShifts, {
        serverTime: onlineServerTime,
        source: 'server',
      });

      expect(harness.shifts).toHaveLength(2);
      expect(harness.shifts[0].title).toBe('Fresh Online Shift 1');
      expect(harness.lastServerTime).toBe(onlineServerTime);
      expect(harness.isOfflineCached).toBe(false);
      expect(harness.hasAppliedServerResponse).toBe(true);
    });

    it('Scenario 2: Online fetch finishes before hydration: slower disk read NEVER overwrites fresh server data', () => {
      // Step A: Hydration request initiated in background
      const pendingRequest = harness.createHydrationRequest();

      // Step B: Online fetch arrives FAST, before disk read finishes
      const onlineShifts = [createMockShift('s-online-fast', 'Fresh Server Shift')];
      const onlineServerTime = '2026-11-19T11:00:00.000Z';

      harness.setShifts(onlineShifts, {
        serverTime: onlineServerTime,
        source: 'server',
      });

      expect(harness.shifts).toHaveLength(1);
      expect(harness.shifts[0].title).toBe('Fresh Server Shift');
      expect(harness.hasAppliedServerResponse).toBe(true);

      // Step C: Slower disk read finishes later with older data
      const staleShifts = [createMockShift('s-stale', 'Old Stale Shift')];
      const hydrationRes = harness.applyHydrationResult(pendingRequest, {
        shifts: staleShifts,
        serverTime: '2026-11-19T07:00:00.000Z',
        syncedAtMs: Date.now() - 14400 * 1000,
        isStale: false,
        expiredCount: 0,
      });

      // Guard 2 rejects the older offline read because server response is already active
      expect(hydrationRes.applied).toBe(false);
      expect(hydrationRes.reason).toBe('SERVER_RESPONSE_ALREADY_APPLIED');

      // Online shifts and timestamp remain intact
      expect(harness.shifts).toHaveLength(1);
      expect(harness.shifts[0].title).toBe('Fresh Server Shift');
      expect(harness.lastServerTime).toBe(onlineServerTime);
    });

    it('Scenario 3: Online fetch returns an empty schedule: slower disk read NEVER overwrites legitimate empty response', () => {
      // Step A: Hydration request initiated
      const pendingRequest = harness.createHydrationRequest();

      // Step B: Online server responds with 0 shifts (legitimate empty roster)
      const onlineServerTime = '2026-11-19T12:00:00.000Z';
      harness.setShifts([], {
        serverTime: onlineServerTime,
        source: 'server',
      });

      expect(harness.shifts).toEqual([]);
      expect(harness.hasAppliedServerResponse).toBe(true);
      expect(harness.lastServerTime).toBe(onlineServerTime);

      // Step C: Slower disk read finishes returning 3 previously cached shifts
      const cachedShifts = [
        createMockShift('s1', 'Old Shift 1'),
        createMockShift('s2', 'Old Shift 2'),
        createMockShift('s3', 'Old Shift 3'),
      ];

      const hydrationRes = harness.applyHydrationResult(pendingRequest, {
        shifts: cachedShifts,
        serverTime: '2026-11-19T09:00:00.000Z',
        syncedAtMs: Date.now() - 7200 * 1000,
        isStale: false,
        expiredCount: 0,
      });

      // Guard 2 prevents overwriting the legitimate empty schedule
      expect(hydrationRes.applied).toBe(false);
      expect(hydrationRes.reason).toBe('SERVER_RESPONSE_ALREADY_APPLIED');

      // Schedule remains empty ([]) and timestamp stays at 12:00:00Z
      expect(harness.shifts).toEqual([]);
      expect(harness.lastServerTime).toBe(onlineServerTime);
    });

    it('Scenario 4: Team switches while hydration is pending: Team 1 shifts NEVER appear under Team 2', () => {
      // Step A: Hydration request created while on Team 1
      const team1Request = harness.createHydrationRequest();
      expect(team1Request.teamId).toBe('team-race-1');

      // Step B: User switches to Team 2 while Team 1 read is in flight
      harness.switchIdentity('user-race-1', 'team-race-2');
      expect(harness.currentTeamId).toBe('team-race-2');
      expect(harness.sessionId).toBe(2);

      // Step C: Team 1 disk read finishes
      const team1Shifts = [createMockShift('s-confidential-team1', 'Confidential Team 1 Shift')];
      const hydrationRes = harness.applyHydrationResult(team1Request, {
        shifts: team1Shifts,
        serverTime: '2026-11-19T09:30:00.000Z',
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 0,
      });

      // Guard 1 rejects the request due to session progression and identity mismatch
      expect(hydrationRes.applied).toBe(false);
      expect(['SESSION_MISMATCH', 'IDENTITY_MISMATCH']).toContain(hydrationRes.reason);

      // Team 2 workspace remains empty with zero cross-tenant contamination
      expect(harness.shifts).toEqual([]);
      expect(harness.isOfflineCached).toBe(false);
    });

    it('Scenario 5: User logs out while hydration is pending: aborts cleanly and leaves zero orphaned shifts', () => {
      // Step A: Hydration request created for logged-in user
      const userRequest = harness.createHydrationRequest();

      // Step B: User logs out before disk read finishes
      harness.logout();
      expect(harness.currentUserId).toBeNull();
      expect(harness.currentTeamId).toBeNull();

      // Step C: Disk read finishes after logout
      const cachedShifts = [createMockShift('s-user1', 'User 1 Shift')];
      const hydrationRes = harness.applyHydrationResult(userRequest, {
        shifts: cachedShifts,
        serverTime: '2026-11-19T08:00:00.000Z',
        syncedAtMs: Date.now(),
        isStale: false,
        expiredCount: 0,
      });

      // Guard 1 rejects the result because session has been terminated
      expect(hydrationRes.applied).toBe(false);
      expect(['SESSION_MISMATCH', 'IDENTITY_MISMATCH']).toContain(hydrationRes.reason);

      expect(harness.shifts).toEqual([]);
      expect(harness.lastServerTime).toBeNull();
    });

    it('Scenario 6: Offline cold reopen restores valid cached shifts when no server connection exists', () => {
      // Cold reopen starts fresh without network
      const request = harness.createHydrationRequest();
      const validOfflineShifts = [
        createMockShift('s-offline-1', 'Offline Shift 1', 12),
        createMockShift('s-offline-2', 'Offline Shift 2', 24),
      ];
      const serverTimestamp = '2026-11-19T08:15:00.000Z';

      // Disk read returns valid persisted shifts
      const hydrationRes = harness.applyHydrationResult(request, {
        shifts: validOfflineShifts,
        serverTime: serverTimestamp,
        syncedAtMs: Date.now() - 3600 * 1000,
        isStale: false,
        expiredCount: 0,
      });

      expect(hydrationRes.applied).toBe(true);
      expect(harness.shifts).toHaveLength(2);
      expect(harness.shifts[0].title).toBe('Offline Shift 1');
      expect(harness.shifts[1].title).toBe('Offline Shift 2');
      expect(harness.lastServerTime).toBe(serverTimestamp);
      expect(harness.isOfflineCached).toBe(true);
      expect(harness.hasAppliedServerResponse).toBe(false);
    });

    it('Scenario 7: Stale result never overwrites a newer server timestamp (monotonic timestamp guard)', () => {
      // Step A: Server response sets schedule and timestamp to 14:00:00Z
      harness.setShifts([createMockShift('s-latest', 'Latest Server Shift')], {
        serverTime: '2026-11-19T14:00:00.000Z',
        source: 'server',
      });

      expect(harness.lastServerTime).toBe('2026-11-19T14:00:00.000Z');

      // Step B: Attempt to hydrate an older disk result (10:00:00Z)
      // Even if hasAppliedServerResponse were somehow false, Guard 3 checks timestamp monotonicity
      const fakePriorRequest: HydrationRequestIdentity = {
        sessionId: harness.sessionId,
        userId: harness.currentUserId!,
        teamId: harness.currentTeamId!,
      };

      // Test pure Guard 3 with hasAppliedServerResponse forced to false
      const simulatedStateWithoutServerFlag: ScheduleFreshnessState = {
        sessionId: harness.sessionId,
        currentUserId: harness.currentUserId,
        currentTeamId: harness.currentTeamId,
        hasAppliedServerResponse: false,
        latestAppliedServerTime: '2026-11-19T14:00:00.000Z',
      };

      const staleResult: HydratedShiftsResult = {
        shifts: [createMockShift('s-old', 'Old Shift')],
        serverTime: '2026-11-19T10:00:00.000Z', // 4 hours older than 14:00:00Z
        syncedAtMs: Date.now() - 14400 * 1000,
        isStale: false,
        expiredCount: 0,
      };

      const decision = evaluateHydrationFreshness(
        simulatedStateWithoutServerFlag,
        fakePriorRequest,
        staleResult
      );

      expect(decision).toEqual({ canApply: false, reason: 'STALE_TIMESTAMP' });

      // Verify harness rejects stale result and maintains 14:00:00Z
      const harnessRes = harness.applyHydrationResult(fakePriorRequest, staleResult);
      expect(harnessRes.applied).toBe(false);
      expect(harness.lastServerTime).toBe('2026-11-19T14:00:00.000Z');
      expect(harness.shifts[0].title).toBe('Latest Server Shift');
    });
  });
});
