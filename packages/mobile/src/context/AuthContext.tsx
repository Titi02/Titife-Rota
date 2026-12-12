/**
 * Rota Mobile, Authentication Context & Secure Session Management
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 8, 10, 12 & 13
 */

import React, {
  createContext,
  useContext,
  useState,
  useRef,
  useEffect,
  useCallback,
  useMemo,
  ReactNode,
} from 'react';
import { Shift } from '../types/schedule';
import { TeamMemberSummary } from '../services/onboardingApi';
import type { SwapRequest } from '../services/swapApi';
import {
  ScreenName,
  TabName,
  NavigationState,
  computeNavigateTo,
  computeSwitchTab,
  computeGoBack,
  computeCanGoBack,
} from '../navigation/navigationState';
import { getApiBaseUrl } from '../services/apiConfig';
import {
  setAuthTokenGetter,
} from '../services/scheduleApi';
import {
  registerSessionRefreshDelegate,
  refreshSessionSingleFlight,
  SessionIdentitySnapshot,
} from '../services/apiClient';
import {
  clearSessionStorage,
  getOrCreateDeviceId,
  loadPendingInviteToken,
  loadStoredSession,
  savePendingInviteToken,
  saveSessionMetadata,
  saveSessionTokens,
  StoredTeamSummary,
  StoredUserProfile,
} from '../services/sessionStorage';
import {
  fetchCurrentUserMe,
  loginWithGoogleToken,
  loginWithPassword,
  logoutAllSessions,
  logoutSession,
  registerWithPassword,
  completeProfile as completeProfileApi,
  AuthSessionPayload,
} from '../services/authApi';
import { resetForegroundThrottle } from '../hooks/useNetworkStatus';
import { resetTeamAccessRefreshTracker } from '../utils/roles';
import { parseDeepLink, resolveDeepLinkForSession } from '../navigation/deepLinks';
import { appQueryClient, queryKeys } from '../state/queryClient';
import { NotFoundReason, useAppStore } from '../state/appStore';
import {
  UserRole,
  TeamAccessState,
  accessStateToBannerStatus,
  normalizeRole,
  normalizeTeamAccessState,
  tryNormalizeRole,
} from '../utils/roles';
import { strings } from '../strings/en';
import { useTheme } from '../theme/ThemeContext';
import { syncUserSettingsOnAuth } from '../services/settingsApi';
import {
  registerDeviceNotifications,
  unregisterDeviceNotifications,
  bumpSessionGeneration,
} from '../services/notificationService';
import { clearAllOfflineShiftData, clearOfflineShiftsForTeam } from '../services/offlineShiftStorage';
import { clearActiveCheckoutSession } from '../services/billingApi';
import { signOutFromGoogle } from '../services/googleAuth';

export type { ScreenName, TabName };

export type UserProfile = StoredUserProfile;

export interface UserTeamSummary {
  teamId: string;
  teamName: string;
  role: UserRole;
  accessState: TeamAccessState;
  status?: 'active' | 'restricted' | 'grace' | 'no_subscription';
}

export interface RouteTokenParams {
  inviteToken?: string;
  verifyEmailToken?: string;
  resetPasswordToken?: string;
  checkoutReference?: string;
  shiftId?: string;
  swapId?: string;
  memberId?: string;
}

export interface NavigateOptions {
  token?: string;
  reference?: string;
  shiftId?: string;
  swapId?: string;
  memberId?: string;
  teamId?: string;
  notFoundReason?: NotFoundReason;
  notFoundContext?: string;
}

export interface AuthActionResult {
  success: boolean;
  error?: string;
  code?: string;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string>;
}

export interface NavigatorBridge {
  syncToScreen: (
    screen: ScreenName,
    options?: { tab?: TabName; reset?: boolean; swapId?: string; shiftId?: string }
  ) => boolean | void;
  goBack?: () => void;
  canGoBack?: () => boolean;
}

export interface AuthContextType {
  currentScreen: ScreenName;
  activeTab: TabName;
  navigateTo: (screen: ScreenName, options?: NavigateOptions) => void;
  switchTab: (tab: TabName) => void;
  goBack: () => void;
  canGoBack: boolean;
  user: UserProfile | null;
  userTimeZone: string;
  teams: UserTeamSummary[];
  activeTeam: UserTeamSummary | null;
  isAuthenticated: boolean;
  isSessionRestoring: boolean;
  selectedShift: Shift | null;
  selectedSwap: SwapRequest | null;
  selectedMember: TeamMemberSummary | null;
  accessToken: string | null;
  refreshToken: string | null;
  routeTokens: RouteTokenParams;
  pendingInviteToken: string | null;
  sessionGeneration: number;
  /** Stable, token-value-free identity for asynchronous session fences. */
  getSessionIdentity: () => SessionIdentitySnapshot;
  getAccessToken: () => string | null;
  navigateToShift: (shift: Shift) => void;
  /** Opens Shift detail from an ID only (for example from an Activity event); the screen fetches it. */
  navigateToShiftById: (shiftId: string, options?: { teamId?: string }) => void;
  navigateToEditShift: (shift?: Shift | null) => void;
  navigateToRequestSwap: (shift: Shift) => void;
  navigateToSwap: (swapOrId: SwapRequest | string, options?: { teamId?: string }) => void;
  navigateToMember: (member: TeamMemberSummary) => void;
  navigateToInviteStaff: () => void;
  navigateToSchedule: () => void;
  login: (input: { email: string; password: string }) => Promise<AuthActionResult>;
  loginWithGoogle: (idToken: string) => Promise<AuthActionResult>;
  register: (input: {
    displayName: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) => Promise<AuthActionResult>;
  completeProfile: (input: {
    firstName: string;
    lastName: string;
  }) => Promise<AuthActionResult>;
  refreshUserProfileAndTeams: () => Promise<void>;
  syncUserTimeZone: (timeZone: string) => void;
  syncActiveTeamAccessState: (teamId: string, accessState: TeamAccessState) => void;
  syncActiveTeamMembership: (
    teamId: string,
    patch: { role?: UserRole; accessState?: TeamAccessState }
  ) => void;
  logout: () => Promise<void>;
  logoutAllDevices: () => Promise<AuthActionResult>;
  completeOnboardingTeam: (team: StoredTeamSummary) => Promise<void>;
  markEmailVerifiedLocal: () => Promise<void>;
  setPendingInviteContext: (token: string | null) => Promise<void>;
  clearRouteToken: (key: keyof RouteTokenParams) => void;
  handleIncomingUrl: (url: string) => ScreenName | null;
  registerNavigatorBridge: (bridge: NavigatorBridge | null) => void;
  syncNavigatorState: (state: { screen: ScreenName; tab?: TabName; params?: Record<string, any> }) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export { getApiBaseUrl };

function toUserTeamSummary(raw: StoredTeamSummary): UserTeamSummary {
  const normalizedRole = tryNormalizeRole(raw.role) ?? normalizeRole(String(raw.role));
  const accessState = normalizeTeamAccessState(raw.accessState, raw.status);
  return {
    teamId: raw.teamId,
    teamName: raw.teamName,
    role: normalizedRole,
    accessState,
    status: accessStateToBannerStatus(accessState),
  };
}

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [currentScreen, setCurrentScreen] = useState<ScreenName>('welcome');
  const [activeTab, setActiveTab] = useState<TabName>('schedule');
  const [history, setHistory] = useState<ScreenName[]>([]);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [userTimeZone, setUserTimeZone] = useState<string>('UTC');
  const [teams, setTeams] = useState<UserTeamSummary[]>([]);
  const [activeTeam, setActiveTeam] = useState<UserTeamSummary | null>(null);
  const [selectedShift, setSelectedShift] = useState<Shift | null>(null);
  const [selectedSwap, setSelectedSwap] = useState<SwapRequest | null>(null);
  const [selectedMember, setSelectedMember] = useState<TeamMemberSummary | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [isSessionRestoring, setIsSessionRestoring] = useState<boolean>(true);
  const [routeTokens, setRouteTokens] = useState<RouteTokenParams>({});
  const [sessionGeneration, setSessionGeneration] = useState<number>(0);

  const pendingInviteToken = useAppStore((s) => s.pendingInviteToken);

  // Refs prevent stale closures inside async Bearer getters, single-flight refresh, and deep links
  const accessTokenRef = useRef<string | null>(null);
  const refreshTokenRef = useRef<string | null>(null);
  const userRef = useRef<UserProfile | null>(null);
  const teamsRef = useRef<UserTeamSummary[]>([]);
  const activeTeamRef = useRef<UserTeamSummary | null>(null);
  const navStateRef = useRef<{
    currentScreen: ScreenName;
    activeTab: TabName;
    history: ScreenName[];
  }>({ currentScreen: 'welcome', activeTab: 'schedule', history: [] });
  const navBridgeRef = useRef<NavigatorBridge | null>(null);
  const pendingPostAuthUrlRef = useRef<string | null>(null);
  const sessionGenerationRef = useRef<number>(0);

  const advanceSessionGeneration = useCallback(() => {
    sessionGenerationRef.current += 1;
    setSessionGeneration(sessionGenerationRef.current);
    return sessionGenerationRef.current;
  }, []);

  const { setActiveUserId, syncFromSettings } = useTheme();

  useEffect(() => {
    setActiveUserId(user?.id ?? null);
    if (user?.id) {
      void syncUserSettingsOnAuth(user.id, syncFromSettings, () => userRef.current?.id);
    }
  }, [user?.id, setActiveUserId, syncFromSettings]);

  useEffect(() => {
    accessTokenRef.current = accessToken;
  }, [accessToken]);

  useEffect(() => {
    refreshTokenRef.current = refreshToken;
  }, [refreshToken]);

  useEffect(() => {
    userRef.current = user;
  }, [user]);

  useEffect(() => {
    teamsRef.current = teams;
  }, [teams]);

  useEffect(() => {
    activeTeamRef.current = activeTeam;
  }, [activeTeam]);

  useEffect(() => {
    navStateRef.current = { currentScreen, activeTab, history };
  }, [currentScreen, activeTab, history]);

  useEffect(() => {
    setSelectedShift(null);
    setSelectedMember(null);
    setSelectedSwap(null);
  }, [activeTeam?.teamId]);

  const registerNavigatorBridge = useCallback((bridge: NavigatorBridge | null) => {
    navBridgeRef.current = bridge;
  }, []);

  const commitNavigation = useCallback(
    (next: NavigationState, options?: { swapId?: string; shiftId?: string }) => {
      navStateRef.current = {
        currentScreen: next.currentScreen,
        activeTab: next.activeTab,
        history: next.history,
      };

      setCurrentScreen(next.currentScreen);
      setActiveTab(next.activeTab);
      setHistory(next.history);
      useAppStore.getState().setActiveTab(next.activeTab);
      navBridgeRef.current?.syncToScreen(next.currentScreen, {
        tab: next.activeTab,
        swapId: options?.swapId,
        shiftId: options?.shiftId,
      });
    },
    []
  );

  const getAccessToken = useCallback(() => accessTokenRef.current, []);

  const getSessionIdentity = useCallback((): SessionIdentitySnapshot => ({
    generation: sessionGenerationRef.current,
    sessionId: null,
    accessToken: accessTokenRef.current,
    refreshToken: refreshTokenRef.current,
    userId: userRef.current?.id ?? null,
  }), []);

  const clearRouteToken = useCallback((key: keyof RouteTokenParams) => {
    setRouteTokens((prev) => {
      if (prev[key] === undefined) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const setPendingInviteContext = useCallback(async (token: string | null) => {
    const cleaned = token && token.trim().length > 0 ? token.trim() : null;
    useAppStore.getState().setPendingInviteToken(cleaned);
    await savePendingInviteToken(cleaned);
  }, []);

  const performLocalSessionWipe = useCallback(
    async (options?: { notice?: string | null }) => {
      // Session expiry or refresh revocation during an active invite flow must
      // preserve the recoverable invitation intent for the next sign-in.
      const inviteState = useAppStore.getState();
      const preserveInviteIntent =
        inviteState.pendingInviteFlowActive && Boolean(inviteState.pendingInviteToken);
      const preservedInviteToken = preserveInviteIntent ? inviteState.pendingInviteToken : null;

      accessTokenRef.current = null;
      refreshTokenRef.current = null;
      userRef.current = null;
      teamsRef.current = [];
      activeTeamRef.current = null;
      pendingPostAuthUrlRef.current = null;

      setUser(null);
      setUserTimeZone('UTC');
      setAccessToken(null);
      setRefreshToken(null);
      setTeams([]);
      setActiveTeam(null);
      setSelectedShift(null);
      setSelectedSwap(null);
      setSelectedMember(null);
      setRouteTokens({});
      setActiveTab('schedule');
      setHistory([]);
      setCurrentScreen('signin');

      useAppStore.getState().resetTransientState({
        preserveSessionNotice: Boolean(options?.notice),
        preserveInviteIntent,
      });
      resetForegroundThrottle();
      resetTeamAccessRefreshTracker();
      if (options?.notice) {
        useAppStore.getState().setSessionNotice(options.notice);
      }

      // A checkout return is scoped to the session that initiated it. Keeping
      // the module-level session across a wipe would let a later account poll
      // or verify the previous account's payment attempt.
      clearActiveCheckoutSession();
      appQueryClient.clear();
      advanceSessionGeneration();
      bumpSessionGeneration();
      await Promise.all([
        clearSessionStorage(),
        savePendingInviteToken(preservedInviteToken),
        clearAllOfflineShiftData().catch(() => { }),
        signOutFromGoogle().catch(() => { }),
      ]);

      navBridgeRef.current?.syncToScreen('signin', { reset: true });
    },
    []
  );

  const navigateTo = useCallback(
    (screen: ScreenName, options?: NavigateOptions) => {
      if (options?.token) {
        setRouteTokens((prev) => ({
          ...prev,
          ...(screen === 'invite_landing' ? { inviteToken: options.token } : {}),
          ...(screen === 'email_verification' ? { verifyEmailToken: options.token } : {}),
          ...(screen === 'reset_password' ? { resetPasswordToken: options.token } : {}),
        }));
      }
      if (options?.reference !== undefined) {
        setRouteTokens((prev) => ({
          ...prev,
          checkoutReference: options.reference,
        }));
      }
      if (options?.shiftId !== undefined) {
        setRouteTokens((prev) => ({
          ...prev,
          shiftId: options.shiftId,
        }));
      }
      if (options?.swapId !== undefined) {
        setRouteTokens((prev) => ({
          ...prev,
          swapId: options.swapId,
        }));
      }
      if (options?.memberId !== undefined) {
        setRouteTokens((prev) => ({
          ...prev,
          memberId: options.memberId,
        }));
      }
      if (options?.teamId) {
        const matchedTeam = teamsRef.current.find((t) => t.teamId === options.teamId);
        if (matchedTeam && matchedTeam.teamId !== activeTeamRef.current?.teamId) {
          activeTeamRef.current = matchedTeam;
          setActiveTeam(matchedTeam);
          // BUG-036: never reuse the previous team's authoritative access cache.
          void appQueryClient.invalidateQueries({
            queryKey: queryKeys.teamDetails(matchedTeam.teamId),
          });
          void saveSessionMetadata({
            user: userRef.current,
            teams: teamsRef.current,
            activeTeamId: matchedTeam.teamId,
          });
        }
      }
      if (screen === 'not_found') {
        useAppStore
          .getState()
          .setNotFoundContext(
            options?.notFoundReason ?? 'not_found',
            options?.notFoundContext ?? null
          );
      }

      const next = computeNavigateTo(
        {
          currentScreen: navStateRef.current.currentScreen,
          activeTab: navStateRef.current.activeTab,
          history: navStateRef.current.history,
          isAuthenticated: Boolean(userRef.current),
        },
        screen
      );

      commitNavigation(next, {
        swapId: options?.swapId,
        shiftId: options?.shiftId,
      });
    },
    [commitNavigation]
  );

  const switchTab = useCallback(
    (tab: TabName) => {
      const next = computeSwitchTab(
        {
          currentScreen: navStateRef.current.currentScreen,
          activeTab: tab,
          history: [],
          isAuthenticated: Boolean(userRef.current),
        },
        tab
      );
      commitNavigation(next);
    },
    [commitNavigation]
  );

  const syncNavigatorState = useCallback(
    ({ screen, tab, params }: { screen: ScreenName; tab?: TabName; params?: Record<string, any> }) => {
      if (
        navStateRef.current.currentScreen === screen &&
        (!tab || navStateRef.current.activeTab === tab)
      ) {
        return;
      }

      const nextTab = tab ?? navStateRef.current.activeTab;
      navStateRef.current = {
        currentScreen: screen,
        activeTab: nextTab,
        history: navStateRef.current.history,
      };

      setCurrentScreen(screen);
      if (tab) {
        setActiveTab(tab);
        useAppStore.getState().setActiveTab(tab);
      }
      // Preserve route tokens such as inviteToken, verifyEmailToken, resetPasswordToken,
      // checkoutReference, and memberId across React Navigation state syncs (BUG-040).
      setRouteTokens((prev) => ({
        ...prev,
        swapId: params?.swapId ? String(params.swapId) : undefined,
        shiftId: params?.shiftId ? String(params.shiftId) : undefined,
      }));
    },
    []
  );

  const goBack = useCallback(() => {
    if (navBridgeRef.current?.canGoBack?.()) {
      navBridgeRef.current.goBack?.();
      return;
    }
    const next = computeGoBack({
      currentScreen: navStateRef.current.currentScreen,
      activeTab: navStateRef.current.activeTab,
      history: navStateRef.current.history,
      isAuthenticated: Boolean(userRef.current),
    });
    commitNavigation(next);
  }, [commitNavigation]);

  const canGoBack = useMemo(() => {
    if (navBridgeRef.current?.canGoBack) {
      return navBridgeRef.current.canGoBack();
    }
    return computeCanGoBack({
      currentScreen,
      activeTab,
      history,
      isAuthenticated: Boolean(user),
    });
  }, [currentScreen, activeTab, history, user]);

  const navigateToShift = useCallback(
    (shift: Shift) => {
      setSelectedShift(shift);
      navigateTo('shift_detail', { shiftId: shift.id, teamId: shift.teamId });
    },
    [navigateTo]
  );

  const navigateToShiftById = useCallback(
    (shiftId: string, options?: { teamId?: string }) => {
      // Same rule as deep links: keep the cached shift only if it is the same one.
      setSelectedShift((prev) => (prev?.id === shiftId ? prev : null));
      navigateTo('shift_detail', {
        shiftId,
        teamId: options?.teamId ?? activeTeamRef.current?.teamId,
      });
    },
    [navigateTo]
  );

  const navigateToEditShift = useCallback(
    (shift?: Shift | null) => {
      setSelectedShift(shift ?? null);
      navigateTo('shift_edit');
    },
    [navigateTo]
  );

  const navigateToRequestSwap = useCallback(
    (shift: Shift) => {
      setSelectedShift(shift);
      navigateTo('request_swap', { shiftId: shift.id, teamId: shift.teamId });
    },
    [navigateTo]
  );

  const navigateToSwap = useCallback(
    (swapOrId: SwapRequest | string, options?: { teamId?: string }) => {
      if (typeof swapOrId === 'string') {
        setSelectedSwap((prev) => (prev?.id === swapOrId ? prev : null));
        navigateTo('swap_detail', {
          swapId: swapOrId,
          teamId: options?.teamId ?? activeTeamRef.current?.teamId,
        });
      } else {
        setSelectedSwap(swapOrId);
        navigateTo('swap_detail', {
          swapId: swapOrId.id,
          teamId: swapOrId.teamId,
        });
      }
    },
    [navigateTo]
  );

  const navigateToMember = useCallback(
    (member: TeamMemberSummary) => {
      setSelectedMember(member);
      navigateTo('member_detail', {
        memberId: member.userId,
        teamId: activeTeamRef.current?.teamId,
      });
    },
    [navigateTo]
  );

  const navigateToInviteStaff = useCallback(() => {
    navigateTo('invite_staff', {
      teamId: activeTeamRef.current?.teamId,
    });
  }, [navigateTo]);

  const navigateToSchedule = useCallback(() => {
    switchTab('schedule');
  }, [switchTab]);

  const handleIncomingUrl = useCallback(
    (rawUrl: string): ScreenName | null => {
      const parsed = parseDeepLink(rawUrl);
      if (!parsed) return null;

      const resolved = resolveDeepLinkForSession(parsed, {
        isAuthenticated: Boolean(userRef.current),
        activeTeamId: activeTeamRef.current?.teamId ?? null,
        activeRole: activeTeamRef.current?.role ?? null,
        memberTeamIds: teamsRef.current.map((t) => t.teamId),
      });

      if (resolved.persistPendingInvite) {
        void setPendingInviteContext(resolved.persistPendingInvite);
      }

      if (resolved.requiresAuth && !userRef.current) {
        pendingPostAuthUrlRef.current = rawUrl;
        useAppStore
          .getState()
          .setSessionNotice('Sign in to open the requested workspace item.');
      }

      if (resolved.screen === 'shift_detail' && resolved.shiftId) {
        setSelectedShift((prev) =>
          prev?.id === resolved.shiftId && prev?.teamId === resolved.teamId
            ? prev
            : null
        );
      }
      if (resolved.screen === 'swap_detail' && resolved.swapId) {
        setSelectedSwap((prev) =>
          prev?.id === resolved.swapId && prev?.teamId === resolved.teamId
            ? prev
            : null
        );
      }

      navigateTo(resolved.screen, {
        token: resolved.token,
        reference: resolved.reference,
        shiftId: resolved.shiftId,
        swapId: resolved.swapId,
        teamId: resolved.teamId,
        notFoundReason: resolved.notFoundReason,
        notFoundContext: resolved.notFoundContext,
      });

      return resolved.screen;
    },
    [navigateTo, setPendingInviteContext]
  );

  // Wire single-flight refresh delegate and scheduleApi token getter + restore SecureStore session on mount
  useEffect(() => {
    let isMounted = true;

    setAuthTokenGetter(() => accessTokenRef.current);

    registerSessionRefreshDelegate({
      getAccessToken: () => accessTokenRef.current,
      getRefreshToken: () => refreshTokenRef.current,
      getDeviceId: getOrCreateDeviceId,
      getSessionIdentity,
      onTokensRefreshed: async (tokens, identity) => {
        // Token rotation is valid only for the generation that started the flight.
        if (identity && identity.generation !== sessionGenerationRef.current) {
          return;
        }
        accessTokenRef.current = tokens.accessToken;
        refreshTokenRef.current = tokens.refreshToken;
        if (isMounted) {
          setAccessToken(tokens.accessToken);
          setRefreshToken(tokens.refreshToken);
        }
        await saveSessionTokens(tokens.accessToken, tokens.refreshToken);
      },
      onSessionInvalidated: async (reason, identity) => {
        if (identity && identity.generation !== sessionGenerationRef.current) {
          return;
        }
        const notice =
          reason === 'REFRESH_REUSED'
            ? strings.auth.sessionRevokedNotice
            : strings.auth.sessionExpiredNotice;
        await performLocalSessionWipe({ notice });
      },
    });

    const restoreSession = async () => {
      try {
        const [stored, savedInvite] = await Promise.all([
          loadStoredSession(),
          loadPendingInviteToken(),
        ]);

        if (!isMounted) return;

        if (savedInvite) {
          useAppStore.getState().setPendingInviteToken(savedInvite);
          // Restore active invite flow flag alongside persisted token so an Android
          // process kill between preview and sign-in/profile completion does not silently
          // discard the pending invitation (P0-5). Explicit abandonment clears SecureStore.
          useAppStore.getState().setPendingInviteFlowActive(true);
        }

        if (stored.refreshToken && stored.user) {
          const normalizedTeams = stored.teams.map(toUserTeamSummary);
          const restoredActiveTeam =
            normalizedTeams.find((t) => t.teamId === stored.activeTeamId) ??
            normalizedTeams[0] ??
            null;

          accessTokenRef.current = stored.accessToken;
          refreshTokenRef.current = stored.refreshToken;
          userRef.current = stored.user;
          teamsRef.current = normalizedTeams;
          activeTeamRef.current = restoredActiveTeam;

          setAccessToken(stored.accessToken);
          setRefreshToken(stored.refreshToken);
          setUser(stored.user);
          setTeams(normalizedTeams);
          setActiveTeam(restoredActiveTeam);

          // Verify stored session against backend when reachable:
          // Prefer /v1/me if mounted, falling back to single-flight /v1/auth/refresh check
          const meResult = stored.accessToken
            ? await fetchCurrentUserMe()
            : { success: false as const, code: 'ENDPOINT_UNAVAILABLE' };

          if (!isMounted) return;

          if (meResult.success && meResult.data) {
            const nextTeams = meResult.data.teams.map(toUserTeamSummary);
            const nextActiveTeam =
              nextTeams.find((t) => t.teamId === restoredActiveTeam?.teamId) ??
              nextTeams[0] ??
              null;
            userRef.current = meResult.data.user;
            teamsRef.current = nextTeams;
            activeTeamRef.current = nextActiveTeam;

            setUser(meResult.data.user);
            setUserTimeZone(meResult.data.timeZone);
            setTeams(nextTeams);
            setActiveTeam(nextActiveTeam);

            const metadataChanged =
              JSON.stringify(stored.user) !== JSON.stringify(meResult.data.user) ||
              JSON.stringify(normalizedTeams) !== JSON.stringify(nextTeams) ||
              (stored.activeTeamId ?? null) !== (nextActiveTeam?.teamId ?? null);

            if (metadataChanged) {
              await saveSessionMetadata({
                user: meResult.data.user,
                teams: nextTeams,
                activeTeamId: nextActiveTeam?.teamId ?? null,
              });
            }
          } else if (
            meResult.code === 'ENDPOINT_UNAVAILABLE' ||
            meResult.status === 401 ||
            !stored.accessToken
          ) {
            // Confirm refresh token family is still valid on backend;
            // keeps offline session intact if backend is unreachable (NETWORK_ERROR)
            const refreshCheck = await refreshSessionSingleFlight();
            if (!isMounted) return;
            if (!refreshCheck.success && refreshCheck.error && !refreshCheck.error.isUnavailable) {
              await performLocalSessionWipe({ notice: strings.auth.sessionExpiredNotice });
              return;
            }
            // After refreshing an expired access token on cold start, re-hydrate /v1/me
            // so promoted/demoted roles, timezone changes, and subscription states sync immediately.
            if (refreshCheck.success && accessTokenRef.current) {
              const refreshedMe = await fetchCurrentUserMe();
              if (!isMounted) return;
              if (refreshedMe.success && refreshedMe.data) {
                const nextTeams = refreshedMe.data.teams.map(toUserTeamSummary);
                const nextActiveTeam =
                  nextTeams.find((t) => t.teamId === restoredActiveTeam?.teamId) ??
                  nextTeams[0] ??
                  null;
                userRef.current = refreshedMe.data.user;
                teamsRef.current = nextTeams;
                activeTeamRef.current = nextActiveTeam;

                setUser(refreshedMe.data.user);
                setUserTimeZone(refreshedMe.data.timeZone);
                setTeams(nextTeams);
                setActiveTeam(nextActiveTeam);

                await saveSessionMetadata({
                  user: refreshedMe.data.user,
                  teams: nextTeams,
                  activeTeamId: nextActiveTeam?.teamId ?? null,
                });
              }
            }
          } else if (!userRef.current) {
            setIsSessionRestoring(false);
            return;
          }

          if (!userRef.current) {
            setIsSessionRestoring(false);
            return;
          }

          void registerDeviceNotifications(userRef.current.id);

          if (!userRef.current.profileComplete) {
            setCurrentScreen('complete_profile');
          } else if (activeTeamRef.current) {
            setCurrentScreen('schedule');
          } else {
            setCurrentScreen('onboarding');
          }
        }
      } finally {
        if (isMounted) {
          setIsSessionRestoring(false);
        }
      }
    };

    void restoreSession();

    return () => {
      isMounted = false;
      setAuthTokenGetter(null);
      registerSessionRefreshDelegate(null);
    };
  }, [performLocalSessionWipe, getSessionIdentity]);

  const refreshUserProfileAndTeams = useCallback(async () => {
    if (!accessTokenRef.current) return;
    const meResult = await fetchCurrentUserMe();
    if (!meResult.success || !meResult.data) return;

    const previousTeamId = activeTeamRef.current?.teamId ?? null;
    const nextTeams = meResult.data.teams.map(toUserTeamSummary);
    const nextActiveTeam =
      nextTeams.find((t) => t.teamId === previousTeamId) ??
      nextTeams[0] ??
      null;
    const wasRemovedFromPreviousTeam = Boolean(
      previousTeamId && !nextTeams.some((t) => t.teamId === previousTeamId)
    );

    userRef.current = meResult.data.user;
    teamsRef.current = nextTeams;
    activeTeamRef.current = nextActiveTeam;

    if (wasRemovedFromPreviousTeam && previousTeamId) {
      // Authoritative membership revocation (P0-4): cancel in-flight requests and
      // evict ONLY the removed team's query & offline shift caches (preserving unrelated teams).
      resetTeamAccessRefreshTracker(previousTeamId);
      useAppStore.getState().clearDismissedSubscriptionBanner(previousTeamId);
      const teamQueryPredicate = (query: { queryKey: readonly unknown[] }) =>
        query.queryKey.includes(previousTeamId);
      await appQueryClient.cancelQueries({ predicate: teamQueryPredicate });
      appQueryClient.removeQueries({ predicate: teamQueryPredicate });
      if (meResult.data.user.id) {
        await clearOfflineShiftsForTeam(meResult.data.user.id, previousTeamId);
      }
      setSelectedShift(null);
      setSelectedSwap(null);
      setSelectedMember(null);
    }

    setUser(meResult.data.user);
    setUserTimeZone(meResult.data.timeZone);
    setTeams(nextTeams);
    setActiveTeam(nextActiveTeam);

    if (wasRemovedFromPreviousTeam) {
      const nextRoute: ScreenName = nextActiveTeam ? 'schedule' : 'onboarding';
      navStateRef.current = {
        currentScreen: nextRoute,
        activeTab: 'schedule',
        history: [],
      };
      setActiveTab('schedule');
      setHistory([]);
      setCurrentScreen(nextRoute);
      useAppStore.getState().setActiveTab('schedule');
      if (nextActiveTeam) {
        navBridgeRef.current?.syncToScreen('schedule', { tab: 'schedule', reset: true });
      }
    }

    // BUG-036: /me is authoritative for session summaries; invalidate the
    // teamDetails cache that write gates depend on so stale access cannot persist.
    if (nextActiveTeam) {
      resetTeamAccessRefreshTracker(nextActiveTeam.teamId);
      if (nextActiveTeam.accessState === 'ACTIVE') {
        useAppStore.getState().clearDismissedSubscriptionBanner(nextActiveTeam.teamId);
      }
      void appQueryClient.invalidateQueries({
        queryKey: queryKeys.teamDetails(nextActiveTeam.teamId),
        refetchType: 'all',
      });
    }

    await saveSessionMetadata({
      user: meResult.data.user,
      teams: nextTeams,
      activeTeamId: nextActiveTeam?.teamId ?? null,
    });
  }, []);

  const syncUserTimeZone = useCallback((nextTimeZone: string) => {
    const trimmed = typeof nextTimeZone === 'string' ? nextTimeZone.trim() : '';
    if (!trimmed) return;
    setUserTimeZone((prev) => (prev === trimmed ? prev : trimmed));
  }, []);

  const syncActiveTeamMembership = useCallback(
    (teamId: string, patch: { role?: UserRole; accessState?: TeamAccessState }) => {
      if (!teamId) return;
      const validAccessState =
        patch.accessState && patch.accessState !== 'UNKNOWN' ? patch.accessState : undefined;
      const validRole = patch.role ? tryNormalizeRole(patch.role) ?? undefined : undefined;
      if (!validAccessState && !validRole) return;

      const nextStatus = validAccessState
        ? accessStateToBannerStatus(validAccessState)
        : undefined;
      if (validAccessState === 'ACTIVE') {
        useAppStore.getState().clearDismissedSubscriptionBanner(teamId);
      }

      const currentTeams = teamsRef.current;
      let changed = false;
      const nextTeams = currentTeams.map((team) => {
        if (team.teamId !== teamId) return team;
        const resolvedRole = validRole ?? team.role;
        const resolvedAccess = validAccessState ?? team.accessState;
        const resolvedStatus = nextStatus ?? team.status;
        if (
          team.role === resolvedRole &&
          team.accessState === resolvedAccess &&
          team.status === resolvedStatus
        ) {
          return team;
        }
        changed = true;
        return {
          ...team,
          role: resolvedRole,
          accessState: resolvedAccess,
          status: resolvedStatus,
        };
      });

      const currentActive = activeTeamRef.current;
      const nextActive =
        currentActive && currentActive.teamId === teamId
          ? (() => {
              const resolvedRole = validRole ?? currentActive.role;
              const resolvedAccess = validAccessState ?? currentActive.accessState;
              const resolvedStatus = nextStatus ?? currentActive.status;
              if (
                currentActive.role === resolvedRole &&
                currentActive.accessState === resolvedAccess &&
                currentActive.status === resolvedStatus
              ) {
                return currentActive;
              }
              return {
                ...currentActive,
                role: resolvedRole,
                accessState: resolvedAccess,
                status: resolvedStatus,
              };
            })()
          : currentActive;

      if (!changed && nextActive === currentActive) {
        return;
      }

      teamsRef.current = nextTeams;
      activeTeamRef.current = nextActive;
      setTeams(nextTeams);
      setActiveTeam(nextActive);

      if (userRef.current) {
        void saveSessionMetadata({
          user: userRef.current,
          teams: nextTeams,
          activeTeamId: nextActive?.teamId ?? null,
        });
      }
    },
    []
  );

  const syncActiveTeamAccessState = useCallback(
    (teamId: string, accessState: TeamAccessState) => {
      syncActiveTeamMembership(teamId, { accessState });
    },
    [syncActiveTeamMembership]
  );

  const applyAuthenticatedSession = useCallback(
    async (
      payload: AuthSessionPayload,
      options?: { allowPendingDeepLink?: boolean; refreshProfile?: boolean }
    ) => {
      const { user: nextUser, accessToken: nextAccess, refreshToken: nextRefresh, teams: rawTeams } =
        payload;
      const normalizedTeams = rawTeams.map(toUserTeamSummary);
      const nextActiveTeam = normalizedTeams[0] ?? null;

      accessTokenRef.current = nextAccess;
      refreshTokenRef.current = nextRefresh;
      userRef.current = nextUser;
      teamsRef.current = normalizedTeams;
      activeTeamRef.current = nextActiveTeam;

      await Promise.all([
        saveSessionTokens(nextAccess, nextRefresh),
        saveSessionMetadata({
          user: nextUser,
          teams: normalizedTeams,
          activeTeamId: nextActiveTeam?.teamId ?? null,
        }),
      ]);

      const currentGeneration = advanceSessionGeneration();

      setUser(nextUser);
      setAccessToken(nextAccess);
      setRefreshToken(nextRefresh);
      setTeams(normalizedTeams);
      setActiveTeam(nextActiveTeam);
      setHistory([]);
      setActiveTab('schedule');
      useAppStore.getState().setSessionNotice(null);
      useAppStore.getState().setActiveTab('schedule');

      void registerDeviceNotifications(nextUser.id).then(() => {
        if (sessionGenerationRef.current !== currentGeneration) {
          return;
        }
      });

      if (options?.refreshProfile !== false) {
        if (normalizedTeams.some((t) => t.accessState === 'UNKNOWN')) {
          await refreshUserProfileAndTeams();
        } else {
          void refreshUserProfileAndTeams();
        }
      }

      if (!nextUser.profileComplete) {
        // New Google account with no confirmed name: gate every other destination
        // (including invitation acceptance) behind mandatory profile completion.
        setCurrentScreen('complete_profile');
        return;
      }

      if (!nextUser.emailVerified) {
        setCurrentScreen('email_verification');
        return;
      }

      const invitePending = useAppStore.getState().pendingInviteToken;
      const isInviteFlowActive = useAppStore.getState().pendingInviteFlowActive;

      if (isInviteFlowActive && invitePending) {
        setRouteTokens((prev) => ({ ...prev, inviteToken: invitePending }));
        setCurrentScreen('invite_landing');
      } else if (options?.allowPendingDeepLink && pendingPostAuthUrlRef.current) {
        const url = pendingPostAuthUrlRef.current;
        pendingPostAuthUrlRef.current = null;
        handleIncomingUrl(url);
      } else {
        // Normal login without invite intent: clear any orphaned invite token safely
        if (invitePending) {
          useAppStore.getState().setPendingInviteToken(null);
          void savePendingInviteToken(null);
        }
        if (activeTeamRef.current) {
          setCurrentScreen('schedule');
        } else {
          setCurrentScreen('onboarding');
        }
      }
    },
    [handleIncomingUrl, refreshUserProfileAndTeams]
  );

  const login = useCallback(
    async (input: { email: string; password: string }): Promise<AuthActionResult> => {
      try {
        const deviceId = await getOrCreateDeviceId();
        const result = await loginWithPassword({
          email: input.email,
          password: input.password,
          deviceId,
        });

        if (!result.success || !result.data) {
          return {
            success: false,
            error: result.error || 'Authentication failed',
            code: result.code,
            retryAfterSeconds: result.retryAfterSeconds,
            fieldErrors: result.fieldErrors,
          };
        }

        await applyAuthenticatedSession(result.data, {
          allowPendingDeepLink: true,
          refreshProfile: true,
        });
        return { success: true };
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Unable to complete sign in',
        };
      }
    },
    [applyAuthenticatedSession]
  );

  const loginWithGoogle = useCallback(
    async (idToken: string): Promise<AuthActionResult> => {
      try {
        const deviceId = await getOrCreateDeviceId();
        const result = await loginWithGoogleToken({
          idToken,
          deviceId,
        });

        if (!result.success || !result.data) {
          return {
            success: false,
            error: result.error || 'Google Sign-In failed',
            code: result.code,
            retryAfterSeconds: result.retryAfterSeconds,
            fieldErrors: result.fieldErrors,
          };
        }

        await applyAuthenticatedSession(result.data, {
          allowPendingDeepLink: true,
          refreshProfile: true,
        });
        return { success: true };
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Unable to complete Google Sign-In',
        };
      }
    },
    [applyAuthenticatedSession]
  );

  const register = useCallback(
    async (input: {
      displayName: string;
      email: string;
      password: string;
      confirmPassword: string;
    }): Promise<AuthActionResult> => {
      try {
        const result = await registerWithPassword(input);

        if (!result.success || !result.data) {
          return {
            success: false,
            error: result.error || 'Registration failed',
            code: result.code,
            retryAfterSeconds: result.retryAfterSeconds,
            fieldErrors: result.fieldErrors,
          };
        }

        await applyAuthenticatedSession(result.data, {
          allowPendingDeepLink: false,
          refreshProfile: false,
        });
        return { success: true };
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Unable to complete registration',
        };
      }
    },
    [applyAuthenticatedSession]
  );

  const completeProfile = useCallback(
    async (input: { firstName: string; lastName: string }): Promise<AuthActionResult> => {
      try {
        const result = await completeProfileApi(input);

        if (!result.success || !result.data) {
          return {
            success: false,
            error: result.error || 'Unable to save your profile',
            code: result.code,
            fieldErrors: result.fieldErrors,
          };
        }

        const updatedUser = result.data.user;
        userRef.current = updatedUser;
        setUser(updatedUser);
        await saveSessionMetadata({
          user: updatedUser,
          teams: teamsRef.current,
          activeTeamId: activeTeamRef.current?.teamId ?? null,
        });

        // Resume the pending destination: invitation, then team, then onboarding.
        const invitePending = useAppStore.getState().pendingInviteToken;
        const isInviteFlowActive = useAppStore.getState().pendingInviteFlowActive;
        if (isInviteFlowActive && invitePending) {
          setRouteTokens((prev) => ({ ...prev, inviteToken: invitePending }));
          setCurrentScreen('invite_landing');
        } else if (activeTeamRef.current) {
          setCurrentScreen('schedule');
        } else {
          setCurrentScreen('onboarding');
        }

        return { success: true };
      } catch (err) {
        return {
          success: false,
          error: err instanceof Error ? err.message : 'Unable to save your profile',
        };
      }
    },
    []
  );

  const completeOnboardingTeam = useCallback(async (rawTeam: StoredTeamSummary) => {
    const normalizedTeam = toUserTeamSummary(rawTeam);
    const hadActiveTeamBefore = Boolean(activeTeamRef.current);
    const updatedTeams = [
      normalizedTeam,
      ...teamsRef.current.filter((t) => t.teamId !== normalizedTeam.teamId),
    ];

    teamsRef.current = updatedTeams;
    activeTeamRef.current = normalizedTeam;
    navStateRef.current = {
      currentScreen: 'schedule',
      activeTab: 'schedule',
      history: [],
    };

    setTeams(updatedTeams);
    setActiveTeam(normalizedTeam);
    resetForegroundThrottle();
    resetTeamAccessRefreshTracker();
    setActiveTab('schedule');
    setHistory([]);
    setRouteTokens((prev) => {
      if (!prev.inviteToken) return prev;
      const next = { ...prev };
      delete next.inviteToken;
      return next;
    });
    setCurrentScreen('schedule');

    useAppStore.getState().setPendingInviteToken(null);
    useAppStore.getState().setPendingInviteFlowActive(false);
    useAppStore.getState().setActiveTab('schedule');

    await Promise.all([
      savePendingInviteToken(null),
      saveSessionMetadata({
        user: userRef.current,
        teams: updatedTeams,
        activeTeamId: normalizedTeam.teamId,
      }),
    ]);

    await appQueryClient.invalidateQueries();
    if (hadActiveTeamBefore) {
      navBridgeRef.current?.syncToScreen('schedule', { tab: 'schedule', reset: true });
    }
  }, []);

  const markEmailVerifiedLocal = useCallback(async () => {
    if (!userRef.current) return;
    const updatedUser: UserProfile = {
      ...userRef.current,
      emailVerified: true,
    };
    userRef.current = updatedUser;
    setUser(updatedUser);
    await saveSessionMetadata({
      user: updatedUser,
      teams: teamsRef.current,
      activeTeamId: activeTeamRef.current?.teamId ?? null,
    });
  }, []);

  const logout = useCallback(async () => {
    const currentAccess = accessTokenRef.current;
    const currentRefresh = refreshTokenRef.current;
    const userAtLogout = userRef.current?.id;
    const genAtLogout = sessionGenerationRef.current;

    advanceSessionGeneration();
    await signOutFromGoogle();

    if (currentAccess) {
      if (userAtLogout && sessionGenerationRef.current === genAtLogout + 1) {
        await unregisterDeviceNotifications(userAtLogout).catch(() => { });
      }
      await logoutSession(currentAccess, currentRefresh).catch(() => { });
    }

    await performLocalSessionWipe();
  }, [performLocalSessionWipe, advanceSessionGeneration]);

  const logoutAllDevices = useCallback(async (): Promise<AuthActionResult> => {
    const currentAccess = accessTokenRef.current;
    const userAtLogout = userRef.current?.id;
    const genAtLogout = sessionGenerationRef.current;
    let apiError: string | undefined;

    advanceSessionGeneration();
    await signOutFromGoogle();

    if (currentAccess) {
      if (userAtLogout && sessionGenerationRef.current === genAtLogout + 1) {
        await unregisterDeviceNotifications(userAtLogout).catch(() => { });
      }
      const res = await logoutAllSessions(currentAccess);
      if (!res.success && !res.isUnavailable) {
        apiError = res.error;
      }
    }

    await performLocalSessionWipe({
      notice: 'Signed out from all devices.',
    });

    return apiError
      ? { success: false, error: apiError }
      : { success: true };
  }, [performLocalSessionWipe]);

  const contextValue = useMemo<AuthContextType>(
    () => ({
      currentScreen,
      activeTab,
      navigateTo,
      switchTab,
      goBack,
      canGoBack,
      user,
      userTimeZone,
      teams,
      activeTeam,
      isAuthenticated: Boolean(user),
      isSessionRestoring,
      selectedShift,
      selectedSwap,
      selectedMember,
      accessToken,
      refreshToken,
      routeTokens,
      pendingInviteToken,
      sessionGeneration,
      getSessionIdentity,
      getAccessToken,
      navigateToShift,
      navigateToShiftById,
      navigateToEditShift,
      navigateToRequestSwap,
      navigateToSwap,
      navigateToMember,
      navigateToInviteStaff,
      navigateToSchedule,
      login,
      loginWithGoogle,
      register,
      completeProfile,
      refreshUserProfileAndTeams,
      syncUserTimeZone,
      syncActiveTeamAccessState,
      syncActiveTeamMembership,
      logout,
      logoutAllDevices,
      completeOnboardingTeam,
      markEmailVerifiedLocal,
      setPendingInviteContext,
      clearRouteToken,
      handleIncomingUrl,
      registerNavigatorBridge,
      syncNavigatorState,
    }),
    [
      currentScreen,
      activeTab,
      navigateTo,
      switchTab,
      goBack,
      canGoBack,
      user,
      userTimeZone,
      teams,
      activeTeam,
      isSessionRestoring,
      selectedShift,
      selectedSwap,
      selectedMember,
      accessToken,
      refreshToken,
      routeTokens,
      pendingInviteToken,
      sessionGeneration,
      getSessionIdentity,
      getAccessToken,
      navigateToShift,
      navigateToShiftById,
      navigateToEditShift,
      navigateToRequestSwap,
      navigateToSwap,
      navigateToMember,
      navigateToInviteStaff,
      navigateToSchedule,
      login,
      loginWithGoogle,
      register,
      completeProfile,
      refreshUserProfileAndTeams,
      syncUserTimeZone,
      syncActiveTeamAccessState,
      syncActiveTeamMembership,
      logout,
      logoutAllDevices,
      completeOnboardingTeam,
      markEmailVerifiedLocal,
      setPendingInviteContext,
      clearRouteToken,
      handleIncomingUrl,
      registerNavigatorBridge,
      syncNavigatorState,
    ]
  );

  return (
    <AuthContext.Provider value={contextValue}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
