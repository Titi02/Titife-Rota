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
  Text,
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
import { SafeAreaView } from 'react-native-safe-area-context';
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
} from './navigationState';
import { isOwnerRole, accessStateToBannerStatus } from '../utils/roles';
import { useAppStore } from '../state/appStore';
import { strings } from '../strings/en';
import {
  setupNotificationListeners,
  ValidatedNotificationPayload,
} from '../services/notificationService';

import {
  BottomTabBar,
  TabIdentifier,
  FLOATING_TAB_BAR_HEIGHT,
  FLOATING_TAB_BAR_GAP,
} from '../components/ui/BottomTabBar';
import { RestrictedBanner, toRestrictedBannerType } from '../components/ui/RestrictedBanner';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { ConfirmModal } from '../components/ui/ConfirmModal';
import { ToastBanner } from '../components/ui/ToastBanner';

import { WelcomeScreen } from '../screens/WelcomeScreen';
import { SignInScreen } from '../screens/SignInScreen';
import { RegisterScreen } from '../screens/RegisterScreen';
import { EmailVerificationPendingScreen } from '../screens/EmailVerificationPendingScreen';
import { ForgotPasswordScreen } from '../screens/ForgotPasswordScreen';
import { ResetPasswordScreen } from '../screens/ResetPasswordScreen';
import { InviteLandingScreen } from '../screens/InviteLandingScreen';
import { OnboardingGateScreen } from '../screens/OnboardingGateScreen';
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
  pendingInviteToken: string | null
): keyof OnboardingStackParamList {
  if (pendingInviteToken) return 'invite_landing';
  return ONBOARDING_ROUTE_SET.has(screen)
    ? (screen as keyof OnboardingStackParamList)
    : 'onboarding';
}

export const navigationRef = createNavigationContainerRef<Record<string, object | undefined>>();

const PublicStack = createNativeStackNavigator<PublicStackParamList>();
const OnboardingStack = createNativeStackNavigator<OnboardingStackParamList>();
const WorkspaceStack = createNativeStackNavigator<WorkspaceStackParamList>();
const WorkspaceTab = createBottomTabNavigator<WorkspaceTabParamList>();

/**
 * Shell container for feature screens scheduled in upcoming Phase 3+ work.
 * Honestly communicates roadmap boundaries; never pretends to execute unimplemented workflows.
 */
const ScheduledFeatureShell: React.FC<{
  title: string;
  phaseLabel: string;
  description: string;
  onBack: () => void;
}> = ({ title, phaseLabel, description, onBack }) => {
  const { theme } = useTheme();
  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader title={title} onBack={onBack} />
      <View style={styles.scheduledContent}>
        <Card style={styles.scheduledCard}>
          <StatusBadge label={phaseLabel} variant="brand" size="sm" style={styles.phaseBadge} />
          <Text style={[styles.scheduledHeading, { color: theme.text.primary }]}>
            {title}
          </Text>
          <Text style={[styles.scheduledBody, { color: theme.text.secondary }]}>
            {description}
          </Text>
          <Button
            label={strings.common.back}
            variant="outline"
            size="md"
            onPress={onBack}
            accessibilityLabel="Return to previous screen"
            style={styles.returnButton}
          />
        </Card>
      </View>
    </SafeAreaView>
  );
};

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

const PlaceholderTabScreen: React.FC<{
  title: string;
  subtitle: string;
  phaseLabel: string;
  heading: string;
  body: string;
}> = ({ title, subtitle, phaseLabel, heading, body }) => {
  const { activeTeam } = useAuth();
  const { theme } = useTheme();
  const hasTopBanner = Boolean(activeTeam?.status && activeTeam.status !== 'active');

  return (
    <SafeAreaView
      edges={hasTopBanner ? ['left', 'right'] : ['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.canvas.background }]}
    >
      <ScreenHeader title={title} subtitle={subtitle} />
      <View style={styles.tabScreenContent}>
        <Card style={styles.scheduledCard}>
          <StatusBadge label={phaseLabel} variant="brand" size="sm" style={styles.phaseBadge} />
          <Text style={[styles.scheduledHeading, { color: theme.text.primary }]}>
            {heading}
          </Text>
          <Text style={[styles.scheduledBody, { color: theme.text.secondary }]}>
            {body}
          </Text>
        </Card>
      </View>
    </SafeAreaView>
  );
};

const WorkspaceTabsNavigator: React.FC = () => {
  const { activeTab, switchTab, activeTeam, navigateTo } = useAuth();
  const { theme } = useTheme();
  const isOwner = isOwnerRole(activeTeam?.role);
  const teamStatus = activeTeam?.status;

  return (
    <View style={[styles.shellContainer, { backgroundColor: theme.canvas.background }]}>
      {teamStatus && teamStatus !== 'active' && (
        <SafeAreaView
          edges={['top', 'left', 'right']}
          style={{ backgroundColor: theme.canvas.background }}
        >
          <RestrictedBanner
            type={toRestrictedBannerType(teamStatus)}
            graceDay={1}
            isOwner={isOwner}
            onPressAction={() => navigateTo('billing')}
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

export const AppNavigator: React.FC = () => {
  const {
    user,
    activeTeam,
    currentScreen,
    activeTab,
    routeTokens,
    pendingInviteToken,
    isSessionRestoring,
    switchTab,
    handleIncomingUrl,
    registerNavigatorBridge,
    navigateTo,
  } = useAuth();
  const { theme, isDark } = useTheme();
  const reducedMotion = useReducedMotion();
  const toast = useAppStore((s) => s.toast);
  const clearToast = useAppStore((s) => s.clearToast);

  const pendingColdStartUrlRef = useRef<string | null>(null);
  const pendingNotificationTapRef = useRef<ValidatedNotificationPayload | null>(null);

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

  // Register bridge allowing AuthContext navigation transitions & auth-boundary resets to drive React Navigation
  useEffect(() => {
    registerNavigatorBridge({
      syncToScreen: (
        screen: ScreenName,
        options?: { tab?: TabName; reset?: boolean; swapId?: string; shiftId?: string }
      ) => {
        if (!navigationRef.isReady()) return;

        const targetScreen = screen === 'dashboard' ? 'schedule' : screen;

        if (WORKSPACE_TABS.has(targetScreen)) {
          const targetTab = (options?.tab ?? targetScreen) as TabName;
          if (options?.reset) {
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
          return;
        }

        if (options?.reset) {
          navigationRef.dispatch(
            CommonActions.reset({
              index: 0,
              routes: [{ name: targetScreen }],
            })
          );
          return;
        }

        // Prevent duplicate signin <-> register stacks matching navigationState rules
        const currentRoute = navigationRef.getCurrentRoute()?.name;
        if (
          (currentRoute === 'signin' && targetScreen === 'register') ||
          (currentRoute === 'register' && targetScreen === 'signin')
        ) {
          navigationRef.dispatch(
            CommonActions.reset({
              index: 1,
              routes: [{ name: 'welcome' }, { name: targetScreen }],
            })
          );
          return;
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

  // Deep link initial URL + runtime URL subscription (deferred until session restore finishes)
  useEffect(() => {
    let active = true;

    const getUrl = async () => {
      try {
        const expoInitial = await ExpoLinking.getInitialURL();
        const url = expoInitial ?? (await RNLinking.getInitialURL());
        if (!active || !url) return;

        if (isSessionRestoring) {
          pendingColdStartUrlRef.current = url;
        } else {
          handleIncomingUrl(url);
        }
      } catch {
        // Ignore platform URL errors on environments without linking support
      }
    };

    void getUrl();

    const subscription = ExpoLinking.addEventListener('url', (event) => {
      if (!event?.url) return;
      if (isSessionRestoring) {
        pendingColdStartUrlRef.current = event.url;
      } else {
        handleIncomingUrl(event.url);
      }
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, [handleIncomingUrl, isSessionRestoring]);

  useEffect(() => {
    if (!isSessionRestoring && pendingColdStartUrlRef.current) {
      const queuedUrl = pendingColdStartUrlRef.current;
      pendingColdStartUrlRef.current = null;
      handleIncomingUrl(queuedUrl);
    }
  }, [isSessionRestoring, handleIncomingUrl]);

  const processNotificationTap = useCallback(
    (payload: ValidatedNotificationPayload) => {
      if (!user) {
        useAppStore.getState().setSessionNotice('Sign in to view notification details.');
        return;
      }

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
      }
    },
    [user, activeTeam?.teamId, navigateTo, switchTab]
  );

  useEffect(() => {
    const cleanup = setupNotificationListeners((payload) => {
      if (isSessionRestoring) {
        pendingNotificationTapRef.current = payload;
      } else {
        processNotificationTap(payload);
      }
    });

    return cleanup;
  }, [isSessionRestoring, processNotificationTap]);

  useEffect(() => {
    if (!isSessionRestoring && pendingNotificationTapRef.current) {
      const queuedPayload = pendingNotificationTapRef.current;
      pendingNotificationTapRef.current = null;
      processNotificationTap(queuedPayload);
    }
  }, [isSessionRestoring, processNotificationTap]);

  // Synchronize React Navigation route if stack tier changed during the same render tick
  useEffect(() => {
    if (isSessionRestoring || !navigationRef.isReady()) return;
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
  }, [user, activeTeam, currentScreen, isSessionRestoring, routeTokens.shiftId, routeTokens.swapId]);

  if (isSessionRestoring) {
    return null;
  }

  return (
    <View style={styles.rootContainer}>
      <NavigationContainer ref={navigationRef} theme={navTheme}>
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
        ) : !activeTeam ? (
          <OnboardingStack.Navigator
            initialRouteName={resolveOnboardingInitialRoute(
              currentScreen,
              pendingInviteToken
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
            user && activeTeam && {
              // Lift toasts above the floating tab dock
              bottom: FLOATING_TAB_BAR_HEIGHT + FLOATING_TAB_BAR_GAP + spacing[8],
            },
          ]}
          pointerEvents="box-none"
        >
          <ToastBanner
            visible={true}
            type={toast.type}
            message={toast.message}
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
    bottom: spacing[12] + spacing[4],
    left: spacing[4],
    right: spacing[4],
  },
});
