/**
 * Rota Mobile, React Navigation Root Container, Stacks, Tabs & Deep-Link Router
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1-12.3
 * Design System: docs/ROTA_DESIGN_SYSTEM.md
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackHandler,
  Linking as RNLinking,
  StyleSheet,
  View,
} from 'react-native';
import {
  CommonActions,
  DefaultTheme,
  DarkTheme,
  NavigationContainer,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ExpoLinking from 'expo-linking';
import { useAuth, ScreenName, TabName } from '../context/AuthContext';
import { ScheduleProvider } from '../context/ScheduleContext';
import { useTheme } from '../theme/ThemeContext';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { typography } from '../theme/typography';
import { spacing, MAX_CONTENT_WIDTH } from '../theme/spacing';
import {
  WORKSPACE_TABS,
  WORKSPACE_CHILD_SCREENS,
  resolveWorkspaceResetRoutes,
  resolveAuthNavigatorTier,
} from './navigationState';
import { createDeepLinkDeliveryGuard, logSafeDeepLinkEvent } from './deepLinks';
import { isOwnerRole, accessStateToBannerStatus } from '../utils/roles';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';
import {
  setupNotificationListeners,
  getInitialNotificationResponseAsync,
  ValidatedNotificationPayload,
} from '../services/notificationService';
import { syncQueriesForNotificationPayload } from '../services/notificationQuerySync';
import { appQueryClient } from '../state/queryClient';

import {
  BottomTabBar,
  TabIdentifier,
  FLOATING_TAB_BAR_HEIGHT,
  FLOATING_TAB_BAR_GAP,
} from '../components/ui/BottomTabBar';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
import { ToastBanner } from '../components/ui/ToastBanner';

import { WelcomeScreen } from '../screens/WelcomeScreen';
import { SignInScreen } from '../screens/SignInScreen';
import { RegisterScreen } from '../screens/RegisterScreen';
import { EmailVerificationPendingScreen } from '../screens/EmailVerificationPendingScreen';
import { ForgotPasswordScreen } from '../screens/ForgotPasswordScreen';
import { ResetPasswordScreen } from '../screens/ResetPasswordScreen';
import { InviteLandingScreen } from '../screens/InviteLandingScreen';
import { OnboardingGateScreen } from '../screens/OnboardingGateScreen';
import { CompleteProfileScreen } from '../screens/CompleteProfileScreen';
import { CreateTeamScreen } from '../screens/CreateTeamScreen';
import { NoAccessNotFoundScreen } from '../screens/NoAccessNotFoundScreen';
import { ScheduleScreen } from '../screens/ScheduleScreen';
import { ShiftDetailScreen } from '../screens/ShiftDetailScreen';
import { CreateEditShiftScreen } from '../screens/CreateEditShiftScreen';
import { SwapsScreen } from '../screens/SwapsScreen';
import { RequestSwapScreen } from '../screens/RequestSwapScreen';
import { SwapDetailScreen } from '../screens/SwapDetailScreen';
import { ActivityScreen } from '../screens/ActivityScreen';
import { TeamRosterScreen } from '../screens/TeamRosterScreen';
import { InviteStaffScreen } from '../screens/InviteStaffScreen';
import { MemberDetailScreen } from '../screens/MemberDetailScreen';
import { SettingsScreen } from '../screens/SettingsScreen';
import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen';
import { ChangePasswordScreen } from '../screens/ChangePasswordScreen';
import { LanguageScreen } from '../screens/LanguageScreen';
import { TimeZoneScreen } from '../screens/TimeZoneScreen';
import { DeviceManagerScreen } from '../screens/DeviceManagerScreen';
import { BillingScreen } from '../screens/BillingScreen';
import { PlanPickerScreen } from '../screens/PlanPickerScreen';
import { CheckoutReturnScreen } from '../screens/CheckoutReturnScreen';

export type PublicStackParamList = {
  welcome: undefined;
  signin: undefined;
  register: undefined;
  email_verification: undefined;
  forgot_password: undefined;
  reset_password: undefined;
  invite_landing: undefined;
  not_found: undefined;
};

export type OnboardingStackParamList = {
  onboarding: undefined;
  create_team: undefined;
  invite_landing: undefined;
  email_verification: undefined;
  not_found: undefined;
};

export type ProfileStackParamList = {
  complete_profile: undefined;
};

export type WorkspaceTabParamList = {
  schedule: undefined;
  activity: undefined;
  swaps: undefined;
  team: undefined;
  settings: undefined;
};

export type WorkspaceStackParamList = {
  workspace_tabs: { screen?: TabName } | undefined;
  shift_detail: { shiftId?: string } | undefined;
  shift_edit: undefined;
  request_swap: { shiftId?: string } | undefined;
  swap_detail: { swapId?: string } | undefined;
  invite_staff: undefined;
  member_detail: undefined;
  notification_settings: undefined;
  device_manager: undefined;
  change_password: undefined;
  time_zone: undefined;
  language: undefined;
  billing: undefined;
  plan_picker: undefined;
  checkout_return: undefined;
  email_verification: undefined;
  invite_landing: undefined;
  create_team: undefined;
  not_found: undefined;
};

const PUBLIC_ROUTE_SET: ReadonlySet<ScreenName> = new Set<ScreenName>([
  'welcome',
  'signin',
  'register',
  'email_verification',
  'forgot_password',
  'reset_password',
  'invite_landing',
  'not_found',
]);

const ONBOARDING_ROUTE_SET: ReadonlySet<ScreenName> = new Set<ScreenName>([
  'onboarding',
  'create_team',
  'invite_landing',
  'email_verification',
  'not_found',
]);

export function resolvePublicInitialRoute(screen: ScreenName): keyof PublicStackParamList {
  return PUBLIC_ROUTE_SET.has(screen)
    ? (screen as keyof PublicStackParamList)
    : 'welcome';
}

export function resolveOnboardingInitialRoute(
  screen: ScreenName,
  pendingInviteToken: string | null,
  pendingInviteFlowActive: boolean = true
): keyof OnboardingStackParamList {
  if (screen === 'email_verification') return 'email_verification';
  if (pendingInviteToken && pendingInviteFlowActive) return 'invite_landing';
  return ONBOARDING_ROUTE_SET.has(screen)
    ? (screen as keyof OnboardingStackParamList)
    : 'onboarding';
}

export const navigationRef = createNavigationContainerRef<Record<string, object | undefined>>();

const PublicStack = createNativeStackNavigator<PublicStackParamList>();
const OnboardingStack = createNativeStackNavigator<OnboardingStackParamList>();
const ProfileStack = createNativeStackNavigator<ProfileStackParamList>();
const WorkspaceStack = createNativeStackNavigator<WorkspaceStackParamList>();
const WorkspaceTab = createBottomTabNavigator<WorkspaceTabParamList>();

/**
 * Owner-only wrapper preventing non-Owners from accessing billing routes directly.
 */
const OwnerOnlyGuard: React.FC<{
  children: React.ReactNode;
  forbiddenMessage?: string;
}> = ({
  children,
  forbiddenMessage = 'Billing, seat plans, and checkout routes are restricted to workspace Owners.',
}) => {
    const { activeTeam } = useAuth();
    const setNotFoundContext = useAppStore((s) => s.setNotFoundContext);

    useEffect(() => {
      if (!isOwnerRole(activeTeam?.role)) {
        setNotFoundContext('forbidden', forbiddenMessage);
      }
    }, [activeTeam?.role, forbiddenMessage, setNotFoundContext]);

    if (!isOwnerRole(activeTeam?.role)) {
      return <NoAccessNotFoundScreen />;
    }

    return <>{children}</>;
  };

const WorkspaceTabsNavigator: React.FC = () => {
  const { activeTab, switchTab, activeTeam, navigateTo } = useAuth();
  const { theme } = useTheme();
  const dismissedBannerTeamId = useAppStore((s) => s.dismissedSubscriptionBannerTeamId);
  const dismissSubscriptionBanner = useAppStore((s) => s.dismissSubscriptionBanner);
  const isOwner = isOwnerRole(activeTeam?.role);
  const teamStatus = activeTeam?.status;
  const teamId = activeTeam?.teamId ?? '';
  const bannerType = teamStatus && teamStatus !== 'active' ? toRestrictedBannerType(teamStatus) : null;
  const isDismissedForSession =
    Boolean(teamId) &&
    dismissedBannerTeamId === teamId &&
    bannerType === 'no_subscription';
  const showTopBanner = Boolean(bannerType && !isDismissedForSession);

  return (
    <View style={[styles.shellContainer, { backgroundColor: theme.canvas.background }]}>
      {showTopBanner && bannerType && (
        <SafeAreaView
          edges={['top', 'left', 'right']}
          style={{ backgroundColor: theme.canvas.background }}
        >
          <RestrictedBanner
            type={bannerType}
            graceDay={1}
            isOwner={isOwner}
            onPressAction={() => navigateTo('billing')}
            onDismiss={
              bannerType === 'no_subscription' && teamId
                ? () => dismissSubscriptionBanner(teamId)
                : undefined
            }
            style={styles.bannerOffset}
          />
        </SafeAreaView>
      )}

      <View style={styles.mainTabCanvas}>
        <WorkspaceTab.Navigator
          initialRouteName="schedule"
          backBehavior="initialRoute"
          screenOptions={{
            headerShown: false,
            // Scenes are transparent so the canvas and the floating glass tab bar read through
            sceneStyle: { backgroundColor: 'transparent' },
          }}
          tabBar={(props) => {
            const routeName = props.state.routeNames[props.state.index] as TabIdentifier;
            return (
              <BottomTabBar
                activeTab={routeName || (activeTab as TabIdentifier)}
                onSelectTab={(tab) => {
                  props.navigation.navigate(tab);
                  switchTab(tab);
                }}
              />
            );
          }}
        >
          <WorkspaceTab.Screen name="schedule" component={ScheduleScreen} />
          <WorkspaceTab.Screen name="activity" component={ActivityScreen} />
          <WorkspaceTab.Screen name="swaps" component={SwapsScreen} />
          <WorkspaceTab.Screen name="team" component={TeamRosterScreen} />
          <WorkspaceTab.Screen name="settings" component={SettingsScreen} />
        </WorkspaceTab.Navigator>
      </View>
    </View>
  );
};

/**
 * Wraps the active team workspace stack in ScheduleProvider keyed by teamId.
 */
const AuthenticatedWorkspaceNavigator: React.FC = () => {
  const { activeTeam, currentScreen, routeTokens, goBack, switchTab } = useAuth();
  const reducedMotion = useReducedMotion();
  const mountedTeamIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!activeTeam) return;
    const isTeamMountOrSwitch = mountedTeamIdRef.current !== activeTeam.teamId;
    mountedTeamIdRef.current = activeTeam.teamId;

    if (
      isTeamMountOrSwitch &&
      WORKSPACE_CHILD_SCREENS.has(currentScreen) &&
      navigationRef.isReady()
    ) {
      const routes = resolveWorkspaceResetRoutes(currentScreen, {
        swapId: routeTokens.swapId,
        shiftId: routeTokens.shiftId,
      });
      navigationRef.dispatch(
        CommonActions.reset({
          index: routes.length - 1,
          routes,
        })
      );
    }
  }, [activeTeam, currentScreen, routeTokens.shiftId, routeTokens.swapId]);

  if (!activeTeam) {
    return null;
  }

  return (
    <ScheduleProvider key={activeTeam.teamId}>
      <WorkspaceStack.Navigator
        initialRouteName="workspace_tabs"
        screenOptions={{
          headerShown: false,
          animation: reducedMotion ? 'none' : 'default',
        }}
      >
        <WorkspaceStack.Screen name="workspace_tabs" component={WorkspaceTabsNavigator} />
        <WorkspaceStack.Screen name="shift_detail" component={ShiftDetailScreen} />
        <WorkspaceStack.Screen name="email_verification" component={EmailVerificationPendingScreen} />
        <WorkspaceStack.Screen name="invite_landing" component={InviteLandingScreen} />
        <WorkspaceStack.Screen name="create_team" component={CreateTeamScreen} />
        <WorkspaceStack.Screen name="not_found" component={NoAccessNotFoundScreen} />
        <WorkspaceStack.Screen name="shift_edit" component={CreateEditShiftScreen} />
        <WorkspaceStack.Screen name="request_swap" component={RequestSwapScreen} />
        <WorkspaceStack.Screen name="swap_detail" component={SwapDetailScreen} />
        <WorkspaceStack.Screen name="invite_staff">
          {() => (
            <OwnerOnlyGuard forbiddenMessage="Inviting team members and managing workspace seats are restricted to workspace Owners.">
              <InviteStaffScreen />
            </OwnerOnlyGuard>
          )}
        </WorkspaceStack.Screen>
        <WorkspaceStack.Screen name="member_detail" component={MemberDetailScreen} />
        <WorkspaceStack.Screen name="notification_settings" component={NotificationSettingsScreen} />
        <WorkspaceStack.Screen name="device_manager" component={DeviceManagerScreen} />
        <WorkspaceStack.Screen name="change_password" component={ChangePasswordScreen} />
        <WorkspaceStack.Screen name="time_zone" component={TimeZoneScreen} />
        <WorkspaceStack.Screen name="language" component={LanguageScreen} />
        <WorkspaceStack.Screen name="billing">
          {() => (
            <OwnerOnlyGuard>
              <BillingScreen />
            </OwnerOnlyGuard>
          )}
        </WorkspaceStack.Screen>
        <WorkspaceStack.Screen name="plan_picker">
          {() => (
            <OwnerOnlyGuard>
              <PlanPickerScreen />
            </OwnerOnlyGuard>
          )}
        </WorkspaceStack.Screen>
        <WorkspaceStack.Screen name="checkout_return">
          {() => (
            <OwnerOnlyGuard>
              <CheckoutReturnScreen />
            </OwnerOnlyGuard>
          )}
        </WorkspaceStack.Screen>
      </WorkspaceStack.Navigator>
    </ScheduleProvider>
  );
};

const COLD_START_URL_PROBE_TIMEOUT_MS = 600;

async function resolveNativeInitialUrl(): Promise<string | null> {
  const nativeLinkingUrl =
    typeof ExpoLinking.getLinkingURL === 'function'
      ? ExpoLinking.getLinkingURL()
      : null;
  if (nativeLinkingUrl) {
    return nativeLinkingUrl;
  }

  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<null>((resolve) => {
    timeoutId = setTimeout(() => resolve(null), COLD_START_URL_PROBE_TIMEOUT_MS);
  });

  try {
    const resolved = await Promise.race<string | null>([
      (async (): Promise<string | null> => {
        const expoUrl = await ExpoLinking.getInitialURL();
        if (expoUrl) return expoUrl;
        const rnUrl = await RNLinking.getInitialURL();
        return rnUrl ?? null;
      })(),
      timeoutPromise,
    ]);
    return resolved ?? null;
  } catch {
    return null;
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

export const AppNavigator: React.FC = () => {
  const {
    user,
    teams,
    activeTeam,
    currentScreen,
    activeTab,
    routeTokens,
    pendingInviteToken,
    isSessionRestoring,
    switchTab,
    handleIncomingUrl,
    registerNavigatorBridge,
    syncNavigatorState,
    navigateTo,
    refreshUserProfileAndTeams,
  } = useAuth();
  const { theme, isDark } = useTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const toast = useAppStore((s) => s.toast);
  const clearToast = useAppStore((s) => s.clearToast);

  const authTier = resolveAuthNavigatorTier({
    isAuthenticated: Boolean(user),
    profileComplete: Boolean(user?.profileComplete),
    hasActiveTeam: Boolean(activeTeam),
  });
  const [readyTier, setReadyTier] = useState<string | null>(null);
  const [isInitialUrlProbed, setIsInitialUrlProbed] = useState<boolean>(false);
  const [isColdStartRoutingApplied, setIsColdStartRoutingApplied] = useState<boolean>(false);
  const isNavigationReady = readyTier === authTier;
  const deepLinkGuardRef = useRef(createDeepLinkDeliveryGuard());
  const coldStartUrlRef = useRef<string | null>(null);
  const pendingInitialClearScreenRef = useRef<ScreenName | null>(null);
  const isSessionRestoringRef = useRef(isSessionRestoring);
  const isNavigationReadyRef = useRef(isNavigationReady);
  const handleIncomingUrlRef = useRef(handleIncomingUrl);
  const pendingNotificationTapRef = useRef<ValidatedNotificationPayload | null>(null);
  const lastHandledTapFingerprintRef = useRef<string | null>(null);

  useEffect(() => {
    isSessionRestoringRef.current = isSessionRestoring;
  }, [isSessionRestoring]);

  useEffect(() => {
    isNavigationReadyRef.current = isNavigationReady;
  }, [isNavigationReady]);

  useEffect(() => {
    handleIncomingUrlRef.current = handleIncomingUrl;
  }, [handleIncomingUrl]);

  const navTheme = useMemo(() => {
    const base = isDark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: isDark,
      colors: {
        ...base.colors,
        primary: theme.brand.accent,
        background: theme.canvas.background,
        card: theme.surface.card,
        text: theme.text.primary,
        border: theme.border.subtle,
        notification: theme.brand.accent,
      },
    };
  }, [isDark, theme]);

  // Keep activeTab synchronized in a ref so navigator bridge callbacks (registered once)
  // never read a stale initial 'schedule' tab closure (P0-2).
  const activeTabRef = useRef<TabName>(activeTab);
  activeTabRef.current = activeTab;

  // Register bridge allowing AuthContext navigation transitions & auth-boundary resets to drive React Navigation
  useEffect(() => {
    registerNavigatorBridge({
      syncToScreen: (
        screen: ScreenName,
        options?: { tab?: TabName; reset?: boolean; swapId?: string; shiftId?: string }
      ) => {
        if (!navigationRef.isReady()) return false;

        const targetScreen = screen === 'dashboard' ? 'schedule' : screen;

        const currentRoute = navigationRef.getCurrentRoute()?.name;

        if (WORKSPACE_TABS.has(targetScreen)) {
          const targetTab = (options?.tab ?? targetScreen) as TabName;
          const isChildRoute =
            Boolean(currentRoute) &&
            currentRoute !== 'workspace_tabs' &&
            !WORKSPACE_TABS.has(currentRoute as ScreenName);

          // In React Navigation v7, CommonActions.navigate('workspace_tabs') from a child
          // stack route moves workspace_tabs above the child instead of popping it. Reset
          // to workspace_tabs whenever leaving a child route (e.g. checkout_return) or on explicit reset.
          if (options?.reset || isChildRoute) {
            navigationRef.dispatch(
              CommonActions.reset({
                index: 0,
                routes: [
                  {
                    name: 'workspace_tabs',
                    params: { screen: targetTab },
                  },
                ],
              })
            );
          } else {
            navigationRef.dispatch(
              CommonActions.navigate('workspace_tabs', { screen: targetTab })
            );
          }
          return true;
        }

        if (options?.reset) {
          navigationRef.dispatch(
            CommonActions.reset({
              index: 0,
              routes: [{ name: targetScreen }],
            })
          );
          return true;
        }

        // Prevent React Navigation v7 stack loop when returning to billing from
        // checkout_return or plan_picker (navigate('billing') would move billing
        // above checkout_return so Back returns to checkout_return indefinitely).
        if (
          targetScreen === 'billing' &&
          (currentRoute === 'checkout_return' || currentRoute === 'plan_picker')
        ) {
          navigationRef.dispatch(
            CommonActions.reset({
              index: 1,
              routes: [
                { name: 'workspace_tabs', params: { screen: activeTabRef.current || 'settings' } },
                { name: 'billing' },
              ],
            })
          );
          return true;
        }

        // Prevent duplicate signin <-> register stacks while preserving invite_landing
        // underneath when an active invitation flow is in progress (P1-7).
        if (
          (currentRoute === 'signin' && targetScreen === 'register') ||
          (currentRoute === 'register' && targetScreen === 'signin')
        ) {
          const inviteActive =
            useAppStore.getState().pendingInviteFlowActive &&
            Boolean(useAppStore.getState().pendingInviteToken);
          const baseRoute = inviteActive ? 'invite_landing' : 'welcome';
          navigationRef.dispatch(
            CommonActions.reset({
              index: 1,
              routes: [{ name: baseRoute }, { name: targetScreen }],
            })
          );
          return true;
        }

        const navParams: Record<string, string> = {};
        if (targetScreen === 'swap_detail' && options?.swapId) {
          navParams.swapId = options.swapId;
        } else if (
          (targetScreen === 'shift_detail' || targetScreen === 'request_swap') &&
          options?.shiftId
        ) {
          navParams.shiftId = options.shiftId;
        }

        navigationRef.dispatch(
          CommonActions.navigate(
            targetScreen,
            Object.keys(navParams).length > 0 ? navParams : undefined
          )
        );
        return true;
      },
      goBack: () => {
        if (navigationRef.isReady() && navigationRef.canGoBack()) {
          navigationRef.goBack();
        } else if (navigationRef.isReady()) {
          navigationRef.dispatch(
            CommonActions.navigate('workspace_tabs', { screen: activeTabRef.current || 'schedule' })
          );
        }
      },
      canGoBack: () => {
        return navigationRef.isReady() ? navigationRef.canGoBack() : false;
      },
    });

    return () => registerNavigatorBridge(null);
  }, [registerNavigatorBridge]);

  // Android Hardware Back Button handling (stack pop -> schedule tab fallback -> system exit)
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (navigationRef.isReady() && navigationRef.canGoBack()) {
        navigationRef.goBack();
        return true;
      }
      if (user && activeTeam && activeTab !== 'schedule') {
        switchTab('schedule');
        return true;
      }
      return false;
    });

    return () => sub.remove();
  }, [user, activeTeam, activeTab, switchTab]);

  const handleNavigationStateChange = useCallback(() => {
    if (!navigationRef.isReady()) return;
    const currentRoute = navigationRef.getCurrentRoute();
    if (!currentRoute?.name) return;

    const rawRouteName = currentRoute.name;
    const params = currentRoute.params as Record<string, any> | undefined;

    let activeTabName: TabName | undefined;
    if (rawRouteName === 'workspace_tabs') {
      activeTabName = (params?.screen as TabName) || 'schedule';
    } else if (WORKSPACE_TABS.has(rawRouteName as ScreenName)) {
      activeTabName = rawRouteName as TabName;
    }

    const resolvedScreen = (
      rawRouteName === 'workspace_tabs' ? (activeTabName || 'schedule') : rawRouteName
    ) as ScreenName;

    // Confirm delivery of a pending cold-start initial URL before clearing it natively.
    if (
      pendingInitialClearScreenRef.current &&
      resolvedScreen === pendingInitialClearScreenRef.current
    ) {
      logSafeDeepLinkEvent('initial_delivery_confirmed', { screen: resolvedScreen });
      pendingInitialClearScreenRef.current = null;
      ExpoLinking.clearInitialURL?.();
    }

    syncNavigatorState({
      screen: resolvedScreen,
      tab: activeTabName,
      params,
    });
  }, [syncNavigatorState]);

  const linkingUrl = ExpoLinking.useLinkingURL();

  // Deep link initial URL (probed once in parallel with session restore so cold-start
  // invitations mount directly onto invite_landing instead of flashing Welcome) +
  // runtime URL subscription (BUG-040 cold-start determinism & dedup).
  useEffect(() => {
    let active = true;

    const deliverOrQueue = (url: string | null | undefined, source: 'initial' | 'event') => {
      const decision = deepLinkGuardRef.current.receive(url, source, {
        isSessionRestoring: isSessionRestoringRef.current,
        isNavigationReady: isNavigationReadyRef.current,
      });
      if (decision.action === 'deliver') {
        if (!navigationRef.isReady()) {
          deepLinkGuardRef.current.requeue(decision.url);
          logSafeDeepLinkEvent('requeue_nav_not_ready', { source, url: decision.url });
          return;
        }
        const targetScreen = handleIncomingUrlRef.current(decision.url);
        logSafeDeepLinkEvent('delivered', {
          source,
          url: decision.url,
          screen: targetScreen ?? 'none',
        });
        if (source === 'initial') {
          if (targetScreen) {
            pendingInitialClearScreenRef.current = targetScreen;
          } else {
            ExpoLinking.clearInitialURL?.();
          }
        }
      } else if (decision.action === 'queue') {
        logSafeDeepLinkEvent('queued', { source, url: decision.url });
      }
    };

    const getUrl = async () => {
      try {
        const url = await resolveNativeInitialUrl();
        if (!active) return;
        if (url) {
          coldStartUrlRef.current = url;
          logSafeDeepLinkEvent('initial_probed', { source: 'initial', url });
        }
      } catch {
        // Ignore platform URL errors on environments without linking support
      } finally {
        if (active) {
          setIsInitialUrlProbed(true);
        }
      }
    };

    void getUrl();

    const subscription = ExpoLinking.addEventListener('url', (event) => {
      if (!event?.url) return;
      deliverOrQueue(event.url, 'event');
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  // Deterministic cold-start routing: once BOTH session restoration AND initial URL probing
  // complete (and BEFORE NavigationContainer mounts), apply any cold-start deep link so
  // initialRouteName resolves directly to invite_landing with routeTokens.inviteToken intact.
  useEffect(() => {
    if (isSessionRestoring || !isInitialUrlProbed || isColdStartRoutingApplied) {
      return;
    }

    const launchUrl = coldStartUrlRef.current;
    if (launchUrl) {
      coldStartUrlRef.current = null;
      deepLinkGuardRef.current.markInitialHandled(launchUrl);
      const targetScreen = handleIncomingUrlRef.current(launchUrl);
      logSafeDeepLinkEvent('cold_start_prepared', {
        source: 'initial',
        url: launchUrl,
        screen: targetScreen ?? 'none',
      });
      if (targetScreen) {
        pendingInitialClearScreenRef.current = targetScreen;
      } else {
        ExpoLinking.clearInitialURL?.();
      }
    }
    setIsColdStartRoutingApplied(true);
  }, [isSessionRestoring, isInitialUrlProbed, isColdStartRoutingApplied]);

  // Forward Expo SDK native `onURLReceived` updates from `LinkingReactActivityLifecycleListener`
  // through the same deduplicated delivery guard so warm-start & Bridgeless intents never drop.
  useEffect(() => {
    if (!linkingUrl) return;
    // Wait until cold-start probe has finished so the same launch URL is handled via the
    // deterministic cold-start path rather than racing as a runtime event.
    if (!isColdStartRoutingApplied) {
      if (!coldStartUrlRef.current) {
        coldStartUrlRef.current = linkingUrl;
      }
      return;
    }

    const decision = deepLinkGuardRef.current.receive(linkingUrl, 'event', {
      isSessionRestoring: isSessionRestoringRef.current,
      isNavigationReady: isNavigationReadyRef.current,
    });
    if (decision.action === 'deliver') {
      if (!navigationRef.isReady()) {
        deepLinkGuardRef.current.requeue(decision.url);
        logSafeDeepLinkEvent('requeue_nav_not_ready', { source: 'useLinkingURL', url: decision.url });
        return;
      }
      const targetScreen = handleIncomingUrlRef.current(decision.url);
      logSafeDeepLinkEvent('delivered', {
        source: 'useLinkingURL',
        url: decision.url,
        screen: targetScreen ?? 'none',
      });
      if (targetScreen) {
        pendingInitialClearScreenRef.current = targetScreen;
      }
    } else if (decision.action === 'queue') {
      logSafeDeepLinkEvent('queued', { source: 'useLinkingURL', url: decision.url });
    }
  }, [linkingUrl, isColdStartRoutingApplied]);

  useEffect(() => {
    if (!isNavigationReady || !navigationRef.isReady()) return;

    // Confirm cold-start initialRouteName delivery as soon as NavigationContainer reports ready.
    const activeRouteName = navigationRef.getCurrentRoute()?.name as ScreenName | undefined;
    if (
      pendingInitialClearScreenRef.current &&
      activeRouteName === pendingInitialClearScreenRef.current
    ) {
      logSafeDeepLinkEvent('initial_delivery_confirmed_on_ready', { screen: activeRouteName });
      pendingInitialClearScreenRef.current = null;
      ExpoLinking.clearInitialURL?.();
    }

    const queuedUrl = deepLinkGuardRef.current.flush({
      isSessionRestoring,
      isNavigationReady,
    });
    if (queuedUrl) {
      const targetScreen = handleIncomingUrl(queuedUrl);
      logSafeDeepLinkEvent('flushed', {
        source: 'queue',
        url: queuedUrl,
        screen: targetScreen ?? 'none',
      });
      if (targetScreen) {
        pendingInitialClearScreenRef.current = targetScreen;
      } else {
        ExpoLinking.clearInitialURL?.();
      }
    }
  }, [isSessionRestoring, isNavigationReady, handleIncomingUrl]);

  const currentScreenRef = useRef<ScreenName>(currentScreen);
  currentScreenRef.current = currentScreen;

  const processNotificationTap = useCallback(
    (payload: ValidatedNotificationPayload) => {
      // Deterministic tap fingerprint to prevent duplicate handling between cold-start and foreground listener
      const fingerprint =
        payload.notificationLogId ||
        `${payload.targetScreen}:${payload.shiftId ?? ''}:${payload.swapId ?? ''}:${payload.teamId ?? ''}:${payload.type ?? ''}`;
      if (lastHandledTapFingerprintRef.current === fingerprint) {
        return;
      }
      lastHandledTapFingerprintRef.current = fingerprint;

      // Never hijack an active invitation acceptance flow (BUG-040 priority)
      const isInviteActive =
        useAppStore.getState().pendingInviteFlowActive ||
        currentScreenRef.current === 'invite_landing';
      if (isInviteActive) {
        console.warn('[NOTIFICATIONS] Suppressed notification tap: invite flow is active');
        return;
      }

      if (!user) {
        useAppStore.getState().setSessionNotice('Sign in to view notification details.');
        return;
      }

      // Discard notification if intended for a different user (redact user ID from logs)
      if (payload.recipientUserId && payload.recipientUserId !== user.id) {
        console.warn('[NOTIFICATIONS] Discarded notification tap: recipient mismatch');
        return;
      }

      // Discard notification if user is not a member of the targeted team (redact team ID from logs)
      if (payload.teamId && !teams.some((t) => t.teamId === payload.teamId)) {
        console.warn('[NOTIFICATIONS] Discarded notification tap: team authorization mismatch');
        return;
      }

      // Trigger scoped cache invalidation on tap so target screens immediately fetch fresh data (P1-4)
      void syncQueriesForNotificationPayload(payload, {
        queryClient: appQueryClient,
        currentUserId: user.id,
        memberTeamIds: teams.map((t) => t.teamId),
        activeTeamId: activeTeam?.teamId,
        refreshUserProfileAndTeams,
      });

      if (payload.targetScreen === 'swap_detail' && payload.swapId) {
        navigateTo('swap_detail', {
          swapId: payload.swapId,
          teamId: payload.teamId ?? activeTeam?.teamId,
        });
      } else if (payload.targetScreen === 'shift_detail' && payload.shiftId) {
        navigateTo('shift_detail', {
          shiftId: payload.shiftId,
          teamId: payload.teamId ?? activeTeam?.teamId,
        });
      } else if (payload.targetScreen === 'billing') {
        navigateTo('billing', { teamId: payload.teamId ?? activeTeam?.teamId });
      } else if (payload.targetScreen === 'swaps') {
        switchTab('swaps');
      } else if (payload.targetScreen === 'schedule') {
        switchTab('schedule');
      } else if (payload.targetScreen === 'notification_settings') {
        navigateTo('notification_settings');
      } else if (payload.targetScreen === 'settings') {
        switchTab('settings');
      }
    },
    [user, teams, activeTeam?.teamId, navigateTo, switchTab, refreshUserProfileAndTeams]
  );

  const handleForegroundNotificationReceived = useCallback(
    (payload: ValidatedNotificationPayload) => {
      if (!user) return;
      void syncQueriesForNotificationPayload(payload, {
        queryClient: appQueryClient,
        currentUserId: user.id,
        memberTeamIds: teams.map((t) => t.teamId),
        activeTeamId: activeTeam?.teamId,
        refreshUserProfileAndTeams,
      });
    },
    [user, teams, activeTeam?.teamId, refreshUserProfileAndTeams]
  );

  useEffect(() => {
    const cleanup = setupNotificationListeners(
      (payload) => {
        if (isSessionRestoring) {
          pendingNotificationTapRef.current = payload;
        } else {
          processNotificationTap(payload);
        }
      },
      (payload) => {
        if (!isSessionRestoring) {
          handleForegroundNotificationReceived(payload);
        }
      }
    );

    return cleanup;
  }, [isSessionRestoring, processNotificationTap, handleForegroundNotificationReceived]);

  useEffect(() => {
    let isCancelled = false;

    if (!isSessionRestoring) {
      if (pendingNotificationTapRef.current) {
        const queuedPayload = pendingNotificationTapRef.current;
        pendingNotificationTapRef.current = null;
        processNotificationTap(queuedPayload);
      } else {
        // Cold-start notification handling via getLastNotificationResponseAsync
        void getInitialNotificationResponseAsync().then((initialPayload) => {
          if (!isCancelled && initialPayload) {
            processNotificationTap(initialPayload);
          }
        });
      }
    }

    return () => {
      isCancelled = true;
    };
  }, [isSessionRestoring, processNotificationTap]);

  // Synchronize React Navigation route if stack tier changed during the same render tick
  useEffect(() => {
    if (isSessionRestoring || !isNavigationReady || !navigationRef.isReady()) return;
    const activeRoute = navigationRef.getCurrentRoute()?.name;
    if (!activeRoute) return;

    if (!user && PUBLIC_ROUTE_SET.has(currentScreen) && activeRoute !== currentScreen) {
      navigationRef.dispatch(CommonActions.navigate(currentScreen));
    } else if (
      user &&
      !activeTeam &&
      ONBOARDING_ROUTE_SET.has(currentScreen) &&
      activeRoute !== currentScreen
    ) {
      navigationRef.dispatch(CommonActions.navigate(currentScreen));
    } else if (
      user &&
      activeTeam &&
      WORKSPACE_CHILD_SCREENS.has(currentScreen) &&
      activeRoute !== currentScreen
    ) {
      const routes = resolveWorkspaceResetRoutes(currentScreen, {
        swapId: routeTokens.swapId,
        shiftId: routeTokens.shiftId,
      });
      navigationRef.dispatch(
        CommonActions.reset({
          index: routes.length - 1,
          routes,
        })
      );
    }
  }, [
    user,
    activeTeam,
    currentScreen,
    isSessionRestoring,
    isNavigationReady,
    routeTokens.shiftId,
    routeTokens.swapId,
  ]);

  if (isSessionRestoring || !isInitialUrlProbed || !isColdStartRoutingApplied) {
    return null;
  }

  return (
    <View style={styles.rootContainer}>
      <NavigationContainer
        key={authTier}
        ref={navigationRef}
        theme={navTheme}
        onReady={() => setReadyTier(authTier)}
        onStateChange={handleNavigationStateChange}
      >
        {!user ? (
          <PublicStack.Navigator
            initialRouteName={resolvePublicInitialRoute(currentScreen)}
            screenOptions={{
              headerShown: false,
              animation: reducedMotion ? 'none' : 'default',
            }}
          >
            <PublicStack.Screen name="welcome" component={WelcomeScreen} />
            <PublicStack.Screen name="signin" component={SignInScreen} />
            <PublicStack.Screen name="register" component={RegisterScreen} />
            <PublicStack.Screen name="forgot_password" component={ForgotPasswordScreen} />
            <PublicStack.Screen name="reset_password" component={ResetPasswordScreen} />
            <PublicStack.Screen
              name="email_verification"
              component={EmailVerificationPendingScreen}
            />
            <PublicStack.Screen name="invite_landing" component={InviteLandingScreen} />
            <PublicStack.Screen name="not_found" component={NoAccessNotFoundScreen} />
          </PublicStack.Navigator>
        ) : !user.profileComplete ? (
          <ProfileStack.Navigator
            initialRouteName="complete_profile"
            screenOptions={{
              headerShown: false,
              animation: reducedMotion ? 'none' : 'default',
            }}
          >
            <ProfileStack.Screen name="complete_profile" component={CompleteProfileScreen} />
          </ProfileStack.Navigator>
        ) : !activeTeam ? (
          <OnboardingStack.Navigator
            initialRouteName={resolveOnboardingInitialRoute(
              currentScreen,
              pendingInviteToken,
              useAppStore.getState().pendingInviteFlowActive
            )}
            screenOptions={{
              headerShown: false,
              animation: reducedMotion ? 'none' : 'default',
            }}
          >
            <OnboardingStack.Screen name="onboarding" component={OnboardingGateScreen} />
            <OnboardingStack.Screen name="create_team" component={CreateTeamScreen} />
            <OnboardingStack.Screen name="invite_landing" component={InviteLandingScreen} />
            <OnboardingStack.Screen
              name="email_verification"
              component={EmailVerificationPendingScreen}
            />
            <OnboardingStack.Screen name="not_found" component={NoAccessNotFoundScreen} />
          </OnboardingStack.Navigator>
        ) : (
          <AuthenticatedWorkspaceNavigator />
        )}
      </NavigationContainer>

      {toast ? (
        <View
          style={[
            styles.toastOverlay,
            {
              top: Math.max(insets.top, spacing[3]) + spacing[2],
            },
          ]}
          pointerEvents="box-none"
        >
          <ToastBanner
            key={toast.id ?? `${toast.type}:${toast.message}`}
            visible={true}
            type={toast.type}
            message={toast.message}
            autoDismiss={!toast.persistent}
            persistent={Boolean(toast.persistent)}
            durationMs={toast.durationMs}
            actionLabel={toast.actionLabel}
            onAction={toast.onAction}
            onDismiss={clearToast}
          />
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  rootContainer: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
  },
  shellContainer: {
    flex: 1,
  },
  mainTabCanvas: {
    flex: 1,
  },
  bannerOffset: {
    marginHorizontal: spacing[4],
    marginTop: spacing[2],
  },
  tabScreenContent: {
    flex: 1,
    padding: spacing[4],
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  profileHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing[4],
    gap: spacing[2],
  },
  profileInfoCol: {
    flex: 1,
  },
  profileName: {
    ...typography.headline,
    marginBottom: 2,
  },
  profileEmail: {
    ...typography.meta,
  },
  settingsMenuCard: {
    marginBottom: spacing[4],
  },
  settingsMenuButton: {
    marginBottom: spacing[3],
  },
  scheduledContent: {
    flex: 1,
    padding: spacing[4],
    width: '100%',
    maxWidth: MAX_CONTENT_WIDTH,
    alignSelf: 'center',
  },
  scheduledCard: {
    marginBottom: spacing[4],
  },
  phaseBadge: {
    marginBottom: spacing[3],
  },
  scheduledHeading: {
    ...typography.title2,
    marginBottom: spacing[2],
  },
  scheduledBody: {
    ...typography.body,
    marginBottom: spacing[4],
  },
  returnButton: {
    alignSelf: 'flex-start',
  },
  toastOverlay: {
    position: 'absolute',
    left: spacing[4],
    right: spacing[4],
    alignItems: 'center',
  },
});
