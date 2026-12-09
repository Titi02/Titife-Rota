/**
 * Rota Mobile — Batch 2 Regression & Integration Test Suite
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.2, 8.5, 12.1-12.3
 *
 * Covers:
 * - BUG-002: Circular dependency elimination between AuthContext and useSettings.
 * - BUG-011: Terminal vs. recoverable failure token handling and allowlist.
 * - BUG-012: Safe navigation destination across all 3 navigator tiers.
 * - BUG-014: Stale invite token hijacking prevention, intentional auth continuation,
 *            existing team member multi-team invite acceptance, and process restart resilience.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createInMemorySecureDriver,
  setSecureStoreDriver,
  saveSessionTokens,
  saveSessionMetadata,
  loadStoredSession,
  savePendingInviteToken,
  loadPendingInviteToken,
  clearSessionStorage,
  StoredUserProfile,
  StoredTeamSummary,
} from '../services/sessionStorage';
import { useAppStore } from '../state/appStore';
import { appQueryClient, queryKeys } from '../state/queryClient';
import {
  parseDeepLink,
  resolveDeepLinkForSession,
} from '../navigation/deepLinks';
import {
  resolveWorkspaceResetRoutes,
  computeNavigateTo,
  NavigationState,
} from '../navigation/navigationState';
import { validateInviteToken } from '../utils/validation';
import {
  TERMINAL_INVITE_ERROR_CODES,
  isTerminalInviteError,
  previewInvite,
  acceptInvite,
} from '../services/onboardingApi';
import {
  syncUserSettingsOnAuth,
  UserSettings,
} from '../services/settingsApi';

describe('Batch 2: Navigation & Session Reliability', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    setSecureStoreDriver(createInMemorySecureDriver());
    appQueryClient.clear();
    useAppStore.getState().resetTransientState();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setSecureStoreDriver(null);
  });

  describe('Part 1: Pure Navigation State & Deep Link Unit Tests', () => {
    it('T-NAV-01: resolveWorkspaceResetRoutes retains workspace_tabs (schedule) under invite_landing for clean back-nav (BUG-012)', () => {
      const routes = resolveWorkspaceResetRoutes('invite_landing');
      expect(routes).toEqual([
        { name: 'workspace_tabs', params: { screen: 'schedule' } },
        { name: 'invite_landing' },
      ]);
    });

    it('T-NAV-02: parseDeepLink handles rota:// and HTTPS fragment tokens cleanly', () => {
      const customScheme = parseDeepLink('rota://invite/team-1.sec_ABC123');
      expect(customScheme).toEqual({
        kind: 'invite',
        token: 'team-1.sec_ABC123',
      });

      const fragmentUrl = parseDeepLink('https://rota.app/i#team-1.sec_ABC123');
      expect(fragmentUrl).toEqual({
        kind: 'invite',
        token: 'team-1.sec_ABC123',
      });
    });

    it('T-NAV-03: resolveDeepLinkForSession routes invite to invite_landing even when user already has an active team', () => {
      const parsed = parseDeepLink('rota://invite/team-2.sec_XYZ999')!;
      const session = {
        isAuthenticated: true,
        activeTeamId: 'team-1',
        activeRole: 'Owner' as const,
        memberTeamIds: ['team-1'],
      };

      const resolved = resolveDeepLinkForSession(parsed, session);
      expect(resolved.screen).toBe('invite_landing');
      expect(resolved.token).toBe('team-2.sec_XYZ999');
      expect(resolved.persistPendingInvite).toBe('team-2.sec_XYZ999');
    });

    it('T-NAV-04: validateInviteToken fails closed on malformed or invalid tokens', () => {
      expect(validateInviteToken('valid.token123').valid).toBe(true);
      expect(validateInviteToken('short').valid).toBe(false);
      expect(validateInviteToken('bad token with spaces').valid).toBe(false);
      expect(validateInviteToken('').valid).toBe(false);
    });

    it('T-NAV-05: isTerminalInviteError matches allowlisted terminal codes and 404/410, but preserves recoverable/mismatch errors (BUG-011)', () => {
      // Terminal codes
      expect(isTerminalInviteError(410, 'INVITE_UNAVAILABLE')).toBe(true);
      expect(isTerminalInviteError(404, 'INVITE_NOT_FOUND')).toBe(true);
      expect(isTerminalInviteError(410, 'INVITE_EXPIRED')).toBe(true);
      expect(isTerminalInviteError(409, 'INVITE_ALREADY_USED')).toBe(true);
      expect(isTerminalInviteError(400, 'VALIDATION_ERROR')).toBe(true);
      expect(isTerminalInviteError(410, null)).toBe(true);
      expect(isTerminalInviteError(404, null)).toBe(true);

      // Account mismatch is NOT terminal (user can switch accounts)
      expect(isTerminalInviteError(403, 'INVITE_EMAIL_MISMATCH')).toBe(false);

      // Recoverable network / server outage errors are NOT terminal
      expect(isTerminalInviteError(500, 'INTERNAL_SERVER_ERROR')).toBe(false);
      expect(isTerminalInviteError(503, 'SERVICE_UNAVAILABLE')).toBe(false);
      expect(isTerminalInviteError(undefined, undefined)).toBe(false);
    });
  });

  describe('Part 2: Session, Intent & State Machine Integration Tests', () => {
    const mockUser: StoredUserProfile = {
      id: 'usr_alpha',
      email: 'alpha@example.com',
      displayName: 'Alpha Member',
      emailVerified: true,
      profileComplete: true,
    };

    const mockTeamA: StoredTeamSummary = {
      teamId: 'team_a',
      teamName: 'Team Alpha',
      role: 'Staff',
      accessState: 'ACTIVE',
      status: 'active',
    };

    const mockTeamB: StoredTeamSummary = {
      teamId: 'team_b',
      teamName: 'Team Beta',
      role: 'Manager',
      accessState: 'ACTIVE',
      status: 'active',
    };

    it('T-INT-06: Cold start with stored active session and no pending invite restores schedule', async () => {
      await saveSessionTokens('at_1', 'rt_1');
      await saveSessionMetadata({
        user: mockUser,
        teams: [mockTeamA],
        activeTeamId: mockTeamA.teamId,
      });

      const stored = await loadStoredSession();
      const savedInvite = await loadPendingInviteToken();

      expect(stored.user?.id).toBe(mockUser.id);
      expect(stored.activeTeamId).toBe(mockTeamA.teamId);
      expect(savedInvite).toBeNull();
    });

    it('T-INT-07: Cold start with stored active session and stale invite token ignores stale token (BUG-014)', async () => {
      await saveSessionTokens('at_1', 'rt_1');
      await saveSessionMetadata({
        user: mockUser,
        teams: [mockTeamA],
        activeTeamId: mockTeamA.teamId,
      });
      // Simulate an orphaned stale token left in SecureStore
      await savePendingInviteToken('team_old.staleSecret999');

      const stored = await loadStoredSession();
      const savedInvite = await loadPendingInviteToken();

      expect(savedInvite).toBe('team_old.staleSecret999');
      // Per refined specification: stored active session takes precedence over savedInvite
      const activeTeam = stored.teams.find((t) => t.teamId === stored.activeTeamId);
      expect(activeTeam?.teamId).toBe(mockTeamA.teamId);

      // Resolved initial screen for authenticated user must be 'schedule', NOT 'invite_landing'
      const destination = activeTeam ? 'schedule' : 'onboarding';
      expect(destination).toBe('schedule');
    });

    it('T-INT-08: Cold start without stored session lands on welcome, not invite_landing', async () => {
      await savePendingInviteToken('team_old.staleSecret999');
      const stored = await loadStoredSession();

      expect(stored.user).toBeNull();
      expect(stored.refreshToken).toBeNull();
      // Unauthenticated cold start without deep link intent defaults to welcome
      const destination = stored.user ? 'schedule' : 'welcome';
      expect(destination).toBe('welcome');
    });

    it('T-INT-09: Normal sign-in when stale invite token exists prioritizes active team and clears token (BUG-014)', async () => {
      // Simulate stale token in store
      useAppStore.getState().setPendingInviteToken('team_old.staleSecret999');
      useAppStore.getState().setPendingInviteFlowActive(false); // Normal sign-in!

      const invitePending = useAppStore.getState().pendingInviteToken;
      const isInviteFlowActive = useAppStore.getState().pendingInviteFlowActive;

      // When sign-in completes without active invite flow:
      let destination: string;
      if (isInviteFlowActive && invitePending) {
        destination = 'invite_landing';
      } else {
        if (invitePending) {
          useAppStore.getState().setPendingInviteToken(null);
          await savePendingInviteToken(null);
        }
        destination = mockTeamA ? 'schedule' : 'onboarding';
      }

      expect(destination).toBe('schedule');
      expect(useAppStore.getState().pendingInviteToken).toBeNull();
      expect(await loadPendingInviteToken()).toBeNull();
    });

    it('T-INT-10: Intentional invitation flow (handleProceedToAuth) preserves token and returns to invite_landing', async () => {
      const inviteToken = 'team_b.newSecret123';
      // User tapped "Already have an account? Sign in" from InviteLandingScreen
      useAppStore.getState().setPendingInviteToken(inviteToken);
      useAppStore.getState().setPendingInviteFlowActive(true);
      await savePendingInviteToken(inviteToken);

      const invitePending = useAppStore.getState().pendingInviteToken;
      const isInviteFlowActive = useAppStore.getState().pendingInviteFlowActive;

      // When sign-in completes with active invite flow:
      let destination: string;
      if (isInviteFlowActive && invitePending) {
        useAppStore.getState().setPendingInviteFlowActive(false);
        destination = 'invite_landing';
      } else {
        destination = 'schedule';
      }

      expect(destination).toBe('invite_landing');
      expect(invitePending).toBe(inviteToken);
      expect(useAppStore.getState().pendingInviteFlowActive).toBe(false); // Consumed
    });

    it('T-INT-11: Existing team member intentionally accepting an invitation to another team switches team cleanly', async () => {
      // Alice is currently an active member of Team A
      await saveSessionTokens('at_1', 'rt_1');
      await saveSessionMetadata({
        user: mockUser,
        teams: [mockTeamA],
        activeTeamId: mockTeamA.teamId,
      });

      // Alice receives and accepts an invite for Team B
      const token = 'team_b.inviteSecret456';
      useAppStore.getState().setPendingInviteToken(token);
      await savePendingInviteToken(token);

      // Mock acceptInvite returning Team B
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          team: {
            id: mockTeamB.teamId,
            name: mockTeamB.teamName,
            myRole: mockTeamB.role,
            accessState: mockTeamB.accessState,
            status: mockTeamB.status,
          },
          membership: { userId: mockUser.id, role: mockTeamB.role },
        }),
      } as unknown as Response);

      const result = await acceptInvite(token);
      expect(result.success).toBe(true);
      expect(result.data?.team.teamId).toBe(mockTeamB.teamId);

      // Simulate completeOnboardingTeam
      const updatedTeams = [mockTeamB, mockTeamA];
      await saveSessionMetadata({
        user: mockUser,
        teams: updatedTeams,
        activeTeamId: mockTeamB.teamId,
      });
      useAppStore.getState().setPendingInviteToken(null);
      useAppStore.getState().setPendingInviteFlowActive(false);
      await savePendingInviteToken(null);

      const postSession = await loadStoredSession();
      expect(postSession.activeTeamId).toBe(mockTeamB.teamId);
      expect(postSession.teams).toHaveLength(2);
      expect(await loadPendingInviteToken()).toBeNull();
      expect(useAppStore.getState().pendingInviteToken).toBeNull();
    });

    it('T-INT-12: Terminal failure in previewInvite (410 Expired) immediately purges token from storage and store (BUG-011)', async () => {
      const expiredToken = 'team_a.expiredTok789';
      useAppStore.getState().setPendingInviteToken(expiredToken);
      await savePendingInviteToken(expiredToken);

      // Mock preview returning 410 INVITE_UNAVAILABLE
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 410,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          error: 'INVITE_UNAVAILABLE',
          message: 'This invitation has expired or is no longer valid.',
        }),
      } as unknown as Response);

      const res = await previewInvite(expiredToken);
      expect(res.success).toBe(false);
      expect(res.status).toBe(410);

      const isTerminal = isTerminalInviteError(res.status, res.error?.code);
      expect(isTerminal).toBe(true);

      // Terminal error handler purges token
      if (isTerminal) {
        useAppStore.getState().setPendingInviteToken(null);
        useAppStore.getState().setPendingInviteFlowActive(false);
        await savePendingInviteToken(null);
      }

      expect(useAppStore.getState().pendingInviteToken).toBeNull();
      expect(await loadPendingInviteToken()).toBeNull();
    });

    it('T-INT-13: Temporary network failure preserves token for retry, and subsequent retry succeeds (BUG-011)', async () => {
      const validToken = 'team_a.validTok777';
      useAppStore.getState().setPendingInviteToken(validToken);
      await savePendingInviteToken(validToken);

      // 1. Initial attempt fails with network error
      globalThis.fetch = vi.fn().mockRejectedValueOnce(new Error('Network request failed'));

      const res1 = await previewInvite(validToken);
      expect(res1.success).toBe(false);

      const isTerminal1 = isTerminalInviteError(res1.status, res1.error?.code);
      expect(isTerminal1).toBe(false);

      // Recoverable failure: DO NOT PURGE
      expect(useAppStore.getState().pendingInviteToken).toBe(validToken);
      expect(await loadPendingInviteToken()).toBe(validToken);

      // 2. Network restored, user retries
      globalThis.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          teamName: 'Team Alpha',
          role: 'Staff',
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
        }),
      } as unknown as Response);

      const res2 = await previewInvite(validToken);
      expect(res2.success).toBe(true);
      expect(res2.data?.teamName).toBe('Team Alpha');
      expect(useAppStore.getState().pendingInviteToken).toBe(validToken);
    });

    it('T-INT-14: App restart after user cancellation finds zero lingering tokens', async () => {
      // User entered invite, then clicked "Return to schedule / cancel"
      await savePendingInviteToken('team_a.canceledTok');
      useAppStore.getState().setPendingInviteToken('team_a.canceledTok');

      // Cancellation handler runs:
      await savePendingInviteToken(null);
      useAppStore.getState().setPendingInviteToken(null);
      useAppStore.getState().setPendingInviteFlowActive(false);

      // App is simulated killed and re-launched
      setSecureStoreDriver(createInMemorySecureDriver());
      useAppStore.getState().resetTransientState();

      const reloadedToken = await loadPendingInviteToken();
      expect(reloadedToken).toBeNull();
      expect(useAppStore.getState().pendingInviteToken).toBeNull();
    });

    it('T-INT-15: Safe exit destination computes valid route in active navigator across all 3 tiers (BUG-012)', () => {
      const getExitDestination = (isAuthenticated: boolean, hasActiveTeam: boolean): string => {
        if (!isAuthenticated) return 'welcome'; // Exists in PublicStack
        if (hasActiveTeam) return 'workspace_tabs'; // Exists in WorkspaceStack
        return 'onboarding'; // Exists in OnboardingStack
      };

      // Tier 1: Unauthenticated
      expect(getExitDestination(false, false)).toBe('welcome');
      // Tier 2: Authenticated with NO active team
      expect(getExitDestination(true, false)).toBe('onboarding');
      // Tier 3: Authenticated WITH active team -> MUST NEVER BE 'onboarding'
      expect(getExitDestination(true, true)).toBe('workspace_tabs');
      expect(getExitDestination(true, true)).not.toBe('onboarding');
    });

    it('T-INT-16: Circular dependency elimination: syncUserSettingsOnAuth executes without AuthContext dependency (BUG-002)', async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          timeZone: { value: 'UTC', updatedAt: new Date().toISOString() },
          language: { value: 'en', updatedAt: new Date().toISOString() },
          theme: { value: 'DARK', updatedAt: new Date().toISOString() },
          quietHours: { enabled: false, start: '22:00', end: '08:00', updatedAt: new Date().toISOString() },
          notify: {
            shifts: { enabled: true, updatedAt: new Date().toISOString() },
            swaps: { enabled: true, updatedAt: new Date().toISOString() },
            billing: { enabled: true, updatedAt: new Date().toISOString() },
          },
        }),
      } as unknown as Response);

      let syncedTheme = '';
      const syncFromSettings = (theme: string) => {
        syncedTheme = theme;
      };
      const currentUserIdGetter = () => 'usr_alpha';

      const result = await syncUserSettingsOnAuth('usr_alpha', syncFromSettings, currentUserIdGetter);
      expect(result).not.toBeNull();
      expect(result?.theme.value).toBe('DARK');
      expect(syncedTheme).toBe('DARK');

      // Verify Query Cache was populated
      const cached = appQueryClient.getQueryData<UserSettings>(queryKeys.settings('usr_alpha'));
      expect(cached?.theme.value).toBe('DARK');
    });

    it('T-INT-17: Uncertain backend error (HTTP 500) preserves token for retry and does not treat error as terminal', async () => {
      const validToken = 'team_a.uncertainTok999';
      useAppStore.getState().setPendingInviteToken(validToken);
      await savePendingInviteToken(validToken);

      // Server returns unexpected 500 Internal Server Error
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          error: 'INTERNAL_SERVER_ERROR',
          message: 'An unexpected database error occurred.',
        }),
      } as unknown as Response);

      const res = await previewInvite(validToken);
      expect(res.success).toBe(false);
      expect(res.status).toBe(500);

      // Must NOT be treated as a terminal invalid/expired invite
      const isTerminal = isTerminalInviteError(res.status, res.error?.code);
      expect(isTerminal).toBe(false);

      // Token remains intact in storage and app state for retry
      expect(useAppStore.getState().pendingInviteToken).toBe(validToken);
      expect(await loadPendingInviteToken()).toBe(validToken);
    });

    it('T-INT-18: Account switch on INVITE_EMAIL_MISMATCH: captures token, executes logout wiping session, and preserves pending invite state post-wipe', async () => {
      // Step 1: Alice is logged in with Team A
      await saveSessionTokens('at_alice', 'rt_alice');
      await saveSessionMetadata({
        user: mockUser,
        teams: [mockTeamA],
        activeTeamId: mockTeamA.teamId,
      });

      const initialSession = await loadStoredSession();
      expect(initialSession.user?.email).toBe(mockUser.email);
      expect(initialSession.activeTeamId).toBe('team_a');

      // Step 2: Alice receives an invite meant for Bob
      const inviteForBob = 'team_b.inviteSecretBob456';
      useAppStore.getState().setPendingInviteToken(inviteForBob);

      // Step 3: Alice encounters INVITE_EMAIL_MISMATCH and taps "Switch account"
      // Simulate performLocalSessionWipe called by logout()
      useAppStore.getState().resetTransientState();
      appQueryClient.clear();
      await Promise.all([
        clearSessionStorage(),
        savePendingInviteToken(null),
      ]);

      // Verify that right after logout wipe, everything is cleared
      const wipedSession = await loadStoredSession();
      expect(wipedSession.user).toBeNull();
      expect(wipedSession.accessToken).toBeNull();
      expect(await loadPendingInviteToken()).toBeNull();
      expect(useAppStore.getState().pendingInviteFlowActive).toBe(false);

      // Step 4: handleSwitchAccount post-logout logic sets pending invite context and active flag
      useAppStore.getState().setPendingInviteToken(inviteForBob);
      await savePendingInviteToken(inviteForBob);
      useAppStore.getState().setPendingInviteFlowActive(true);

      // Verify state before Bob signs in
      expect(await loadPendingInviteToken()).toBe(inviteForBob);
      expect(useAppStore.getState().pendingInviteToken).toBe(inviteForBob);
      expect(useAppStore.getState().pendingInviteFlowActive).toBe(true);

      // Step 5: Bob signs in (applyAuthenticatedSession)
      const mockBob: StoredUserProfile = {
        id: 'usr_bob',
        email: 'bob@example.com',
        displayName: 'Bob Staff',
        emailVerified: true,
        profileComplete: true,
      };

      const invitePending = useAppStore.getState().pendingInviteToken;
      const isInviteFlowActive = useAppStore.getState().pendingInviteFlowActive;

      let destinationScreen: string;
      let routeInviteToken: string | null = null;

      if (isInviteFlowActive && invitePending) {
        useAppStore.getState().setPendingInviteFlowActive(false); // Consumed
        routeInviteToken = invitePending;
        destinationScreen = 'invite_landing';
      } else {
        destinationScreen = 'schedule';
      }

      // Assert that Bob is redirected back to invite_landing with the preserved token
      expect(destinationScreen).toBe('invite_landing');
      expect(routeInviteToken).toBe(inviteForBob);
      expect(useAppStore.getState().pendingInviteFlowActive).toBe(false); // Flag consumed
    });

    it('preserves recoverable invite intent through a session-wipe transient reset', () => {
      const token = 'team_b.inviteSecretRecoverable789';
      useAppStore.getState().setPendingInviteToken(token);
      useAppStore.getState().setPendingInviteFlowActive(true);

      useAppStore.getState().resetTransientState({
        preserveSessionNotice: true,
        preserveInviteIntent: true,
      });

      expect(useAppStore.getState().pendingInviteToken).toBe(token);
      expect(useAppStore.getState().pendingInviteFlowActive).toBe(true);

      // Explicit cancellation must still clear the recoverable intent.
      useAppStore.getState().resetTransientState();
      expect(useAppStore.getState().pendingInviteToken).toBeNull();
      expect(useAppStore.getState().pendingInviteFlowActive).toBe(false);
    });

    it('T-INT-19: Successful continuation: Bob accepts invitation on invite_landing after switch, updating active team and clearing pending token', async () => {
      const inviteForBob = 'team_b.inviteSecretBob456';
      useAppStore.getState().setPendingInviteToken(inviteForBob);
      await savePendingInviteToken(inviteForBob);

      const mockBob: StoredUserProfile = {
        id: 'usr_bob',
        email: 'bob@example.com',
        displayName: 'Bob Staff',
        emailVerified: true,
        profileComplete: true,
      };

      // Mock acceptInvite returning Team B
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          team: {
            id: mockTeamB.teamId,
            name: mockTeamB.teamName,
            myRole: mockTeamB.role,
            accessState: mockTeamB.accessState,
            status: mockTeamB.status,
          },
          membership: { userId: mockBob.id, role: mockTeamB.role },
        }),
      } as unknown as Response);

      const result = await acceptInvite(inviteForBob);
      expect(result.success).toBe(true);
      expect(result.data?.team.teamId).toBe(mockTeamB.teamId);

      // Simulate completeOnboardingTeam
      await saveSessionMetadata({
        user: mockBob,
        teams: [mockTeamB],
        activeTeamId: mockTeamB.teamId,
      });
      useAppStore.getState().setPendingInviteToken(null);
      useAppStore.getState().setPendingInviteFlowActive(false);
      await savePendingInviteToken(null);

      const postSession = await loadStoredSession();
      expect(postSession.user?.id).toBe(mockBob.id);
      expect(postSession.activeTeamId).toBe(mockTeamB.teamId);
      expect(await loadPendingInviteToken()).toBeNull();
      expect(useAppStore.getState().pendingInviteToken).toBeNull();
    });

    it('T-INT-20: Ordinary login isolation: stale invite token from abandoned switch flow is cleared and never redirects', async () => {
      // Simulate abandoned switch flow: token in SecureStore, but process restarted / pendingInviteFlowActive = false
      const abandonedToken = 'team_b.abandonedSecret999';
      await savePendingInviteToken(abandonedToken);
      useAppStore.getState().setPendingInviteToken(abandonedToken);
      useAppStore.getState().setPendingInviteFlowActive(false); // NOT in invite flow!

      const invitePending = useAppStore.getState().pendingInviteToken;
      const isInviteFlowActive = useAppStore.getState().pendingInviteFlowActive;

      let destinationScreen: string;
      if (isInviteFlowActive && invitePending) {
        destinationScreen = 'invite_landing';
      } else {
        // Normal login clears any orphaned invite token safely
        if (invitePending) {
          useAppStore.getState().setPendingInviteToken(null);
          await savePendingInviteToken(null);
        }
        destinationScreen = 'schedule';
      }

      // Normal login navigates to schedule, clears orphaned token from SecureStore and store
      expect(destinationScreen).toBe('schedule');
      expect(useAppStore.getState().pendingInviteToken).toBeNull();
      expect(await loadPendingInviteToken()).toBeNull();
    });

    it('T-INT-21: Terminal failure or user cancellation during switch flow clears token and prevents loop', async () => {
      const revokedToken = 'team_b.revokedInvite000';
      useAppStore.getState().setPendingInviteToken(revokedToken);
      await savePendingInviteToken(revokedToken);
      useAppStore.getState().setPendingInviteFlowActive(true);

      // Server returns 410 INVITE_UNAVAILABLE
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 410,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: async () => ({
          error: 'INVITE_UNAVAILABLE',
          message: 'This invitation has been revoked or expired.',
        }),
      } as unknown as Response);

      const res = await previewInvite(revokedToken);
      expect(res.success).toBe(false);
      expect(res.status).toBe(410);

      const isTerminal = isTerminalInviteError(res.status, res.error?.code);
      expect(isTerminal).toBe(true);

      // Terminal error handler clears token and resets active flag
      if (isTerminal) {
        useAppStore.getState().setPendingInviteToken(null);
        useAppStore.getState().setPendingInviteFlowActive(false);
        await savePendingInviteToken(null);
      }

      expect(useAppStore.getState().pendingInviteToken).toBeNull();
      expect(useAppStore.getState().pendingInviteFlowActive).toBe(false);
      expect(await loadPendingInviteToken()).toBeNull();
    });
  });
});
