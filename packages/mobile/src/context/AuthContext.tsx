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
  AuthSessionPayload,
} from '../services/authApi';
import { parseDeepLink, resolveDeepLinkForSession } from '../navigation/deepLinks';
import { appQueryClient } from '../state/queryClient';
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
} from '../services/notificationService';
import { clearAllOfflineShiftData } from '../services/offlineShiftStorage';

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
  ) => void;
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
  refreshUserProfileAndTeams: () => Promise<void>;
  logout: () => Promise<void>;
  logoutAllDevices: () => Promise<AuthActionResult>;
  completeOnboardingTeam: (team: StoredTeamSummary) => Promise<void>;
  markEmailVerifiedLocal: () => Promise<void>;
  setPendingInviteContext: (token: string | null) => Promise<void>;
  clearRouteToken: (key: keyof RouteTokenParams) => void;
  handleIncomingUrl: (url: string) => void;
  registerNavigatorBridge: (bridge: NavigatorBridge | null) => void;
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
      setCurrentScreen('welcome');

      useAppStore.getState().resetTransientState();
      if (options?.notice) {
        useAppStore.getState().setSessionNotice(options.notice);
      }

      appQueryClient.clear();
      void unregisterDeviceNotifications().catch(() => { });
      await Promise.all([
        clearSessionStorage(),
        savePendingInviteToken(null),
        clearAllOfflineShiftData().catch(() => { }),
      ]);

      if (options?.notice) {
        setCurrentScreen('signin');
      }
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

  const goBack = useCallback(() => {
    const next = computeGoBack({
      currentScreen: navStateRef.current.currentScreen,
      activeTab: navStateRef.current.activeTab,
      history: navStateRef.current.history,
      isAuthenticated: Boolean(userRef.current),
    });
    commitNavigation(next);
  }, [commitNavigation]);

  const canGoBack = computeCanGoBack({
    currentScreen,
    activeTab,
    history,
    isAuthenticated: Boolean(user),
  });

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
    (rawUrl: string) => {
      const parsed = parseDeepLink(rawUrl);
      if (!parsed) return;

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
      onTokensRefreshed: async (tokens) => {
        accessTokenRef.current = tokens.accessToken;
        refreshTokenRef.current = tokens.refreshToken;
        if (isMounted) {
          setAccessToken(tokens.accessToken);
          setRefreshToken(tokens.refreshToken);
        }
        await saveSessionTokens(tokens.accessToken, tokens.refreshToken);
      },
      onSessionInvalidated: async (reason) => {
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

            await saveSessionMetadata({
              user: meResult.data.user,
              teams: nextTeams,
              activeTeamId: nextActiveTeam?.teamId ?? null,
            });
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
          } else if (!userRef.current) {
            setIsSessionRestoring(false);
            return;
          }

          if (!userRef.current) {
            setIsSessionRestoring(false);
            return;
          }

          void registerDeviceNotifications(userRef.current.id);

          if (activeTeamRef.current) {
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
  }, [performLocalSessionWipe]);

  const refreshUserProfileAndTeams = useCallback(async () => {
    if (!accessTokenRef.current) return;
    const meResult = await fetchCurrentUserMe();
    if (!meResult.success || !meResult.data) return;

    const nextTeams = meResult.data.teams.map(toUserTeamSummary);
    const nextActiveTeam =
      nextTeams.find((t) => t.teamId === activeTeamRef.current?.teamId) ??
      nextTeams[0] ??
      null;

    userRef.current = meResult.data.user;
    teamsRef.current = nextTeams;
    activeTeamRef.current = nextActiveTeam;

    setUser(meResult.data.user);
    setUserTimeZone(meResult.data.timeZone);
    setTeams(nextTeams);
    setActiveTeam(nextActiveTeam);

    await saveSessionMetadata({
      user: meResult.data.user,
      teams: nextTeams,
      activeTeamId: nextActiveTeam?.teamId ?? null,
    });
  }, []);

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

      setUser(nextUser);
      setAccessToken(nextAccess);
      setRefreshToken(nextRefresh);
      setTeams(normalizedTeams);
      setActiveTeam(nextActiveTeam);
      setHistory([]);
      setActiveTab('schedule');
      useAppStore.getState().setSessionNotice(null);
      useAppStore.getState().setActiveTab('schedule');

      void registerDeviceNotifications(nextUser.id);

      if (options?.refreshProfile !== false) {
        if (normalizedTeams.some((t) => t.accessState === 'UNKNOWN')) {
          await refreshUserProfileAndTeams();
        } else {
          void refreshUserProfileAndTeams();
        }
      }

      const invitePending = useAppStore.getState().pendingInviteToken;
      const isInviteFlowActive = useAppStore.getState().pendingInviteFlowActive;

      if (isInviteFlowActive && invitePending) {
        useAppStore.getState().setPendingInviteFlowActive(false);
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
        if (nextActiveTeam) {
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
            error: result.error || 'Google sign-in failed',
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
          error: err instanceof Error ? err.message : 'Unable to complete Google sign-in',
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

  const completeOnboardingTeam = useCallback(async (rawTeam: StoredTeamSummary) => {
    const normalizedTeam = toUserTeamSummary(rawTeam);
    const updatedTeams = [
      normalizedTeam,
      ...teamsRef.current.filter((t) => t.teamId !== normalizedTeam.teamId),
    ];

    teamsRef.current = updatedTeams;
    activeTeamRef.current = normalizedTeam;

    setTeams(updatedTeams);
    setActiveTeam(normalizedTeam);
    setActiveTab('schedule');
    setHistory([]);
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
    navBridgeRef.current?.syncToScreen('schedule', { tab: 'schedule', reset: true });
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

    if (currentAccess) {
      await unregisterDeviceNotifications().catch(() => { });
      await logoutSession(currentAccess, currentRefresh).catch(() => { });
    }

    await performLocalSessionWipe();
  }, [performLocalSessionWipe]);

  const logoutAllDevices = useCallback(async (): Promise<AuthActionResult> => {
    const currentAccess = accessTokenRef.current;
    let apiError: string | undefined;

    if (currentAccess) {
      await unregisterDeviceNotifications().catch(() => { });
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

  return (
    <AuthContext.Provider
      value={{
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
        refreshUserProfileAndTeams,
        logout,
        logoutAllDevices,
        completeOnboardingTeam,
        markEmailVerifiedLocal,
        setPendingInviteContext,
        clearRouteToken,
        handleIncomingUrl,
        registerNavigatorBridge,
      }}
    >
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
