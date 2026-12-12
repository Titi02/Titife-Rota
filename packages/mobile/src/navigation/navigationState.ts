/**
 * Rota Mobile — Navigation State Machine & Transition Rules
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1
 *
 * Pure, deterministic navigation state transitions governing:
 * 1. Top-level workspace tab switching and history clearing.
 * 2. History isolation at authentication boundaries (login, register, logout).
 * 3. Prevention of unbounded history loops between public auth screens (welcome, signin, register).
 * 4. Zero exposure of public screens underneath an active authenticated session.
 * 5. Safe parent back-navigation and root fallback clamping.
 */

export type AuthNavigatorTier = 'public' | 'profile' | 'onboarding' | 'workspace';

/**
 * Resolves the mutually exclusive root navigation tier (BUG-049).
 * Keying `<NavigationContainer>` on this tier ensures Android `react-native-screens`
 * completely tears down `OnboardingStack` when transitioning to `WorkspaceStack`
 * after team creation or invitation acceptance, preventing stale onboarding screens
 * from remaining on top of Schedule.
 */
export function resolveAuthNavigatorTier(session: {
  isAuthenticated: boolean;
  profileComplete?: boolean;
  hasActiveTeam: boolean;
}): AuthNavigatorTier {
  if (!session.isAuthenticated) return 'public';
  if (!session.profileComplete) return 'profile';
  if (!session.hasActiveTeam) return 'onboarding';
  return 'workspace';
}

export type TabName = 'schedule' | 'activity' | 'swaps' | 'team' | 'settings';

export type ScreenName =
  // Public / Auth Stack (Group 2)
  | 'welcome'
  | 'signin'
  | 'register'
  | 'email_verification'
  | 'forgot_password'
  | 'reset_password'
  | 'invite_landing'
  // Onboarding (Pre-team)
  | 'onboarding'
  | 'create_team'
  // Profile completion (signed-in, pre-onboarding)
  | 'complete_profile'
  // Authenticated Tabs (Groups 1, 3, 4, 5)
  | 'dashboard'
  | 'schedule'
  | 'activity'
  | 'swaps'
  | 'team'
  | 'settings'
  // Child Screens & Modals (Groups 3, 4, 5)
  | 'shift_detail'
  | 'shift_edit'
  | 'request_swap'
  | 'swap_detail'
  | 'invite_staff'
  | 'member_detail'
  | 'notification_settings'
  | 'device_manager'
  | 'change_password'
  | 'time_zone'
  | 'language'
  | 'billing'
  | 'plan_picker'
  | 'checkout_return'
  // Fallback
  | 'not_found';

export const PUBLIC_SCREENS: ReadonlySet<ScreenName> = new Set([
  'welcome',
  'signin',
  'register',
  'email_verification',
  'forgot_password',
  'reset_password',
  'invite_landing',
]);

/**
 * Screens accessible even while authenticated (e.g., deep links or onboarding triggers).
 */
export const SIGNED_IN_ACCESSIBLE_PUBLIC_SCREENS: ReadonlySet<ScreenName> = new Set([
  'email_verification',
  'invite_landing',
]);

export const WORKSPACE_TABS: ReadonlySet<ScreenName> = new Set([
  'schedule',
  'activity',
  'swaps',
  'team',
  'settings',
]);

export const WORKSPACE_CHILD_SCREENS: ReadonlySet<ScreenName> = new Set([
  'shift_detail',
  'shift_edit',
  'request_swap',
  'swap_detail',
  'invite_staff',
  'member_detail',
  'notification_settings',
  'device_manager',
  'change_password',
  'time_zone',
  'language',
  'billing',
  'plan_picker',
  'checkout_return',
  'email_verification',
  'invite_landing',
  'create_team',
  'not_found',
]);

export interface WorkspaceRouteEntry {
  name: string;
  params?: { screen?: TabName; swapId?: string; shiftId?: string };
}

function resolveParentTabForChildScreen(
  screen: ScreenName,
  fallbackTab: TabName = 'schedule'
): TabName {
  switch (screen) {
    case 'swap_detail':
      return 'swaps';
    case 'member_detail':
    case 'invite_staff':
      return 'team';
    case 'billing':
    case 'plan_picker':
    case 'checkout_return':
    case 'notification_settings':
    case 'device_manager':
    case 'change_password':
    case 'time_zone':
    case 'language':
      return 'settings';
    case 'shift_detail':
    case 'shift_edit':
    case 'request_swap':
      return 'schedule';
    default:
      return fallbackTab;
  }
}

/**
 * Computes workspace stack routes so cross-team deep links and child transitions
 * land cleanly on child routes while retaining their parent tab beneath them for Back.
 */
export function resolveWorkspaceResetRoutes(
  currentScreen: ScreenName,
  routeParams?: { swapId?: string; shiftId?: string; fallbackTab?: TabName }
): WorkspaceRouteEntry[] {
  const parentTab = resolveParentTabForChildScreen(
    currentScreen,
    routeParams?.fallbackTab ?? 'schedule'
  );
  const baseTabRoute: WorkspaceRouteEntry = {
    name: 'workspace_tabs',
    params: { screen: parentTab },
  };
  if (WORKSPACE_CHILD_SCREENS.has(currentScreen)) {
    const childParams: { swapId?: string; shiftId?: string } = {};
    if (currentScreen === 'swap_detail' && routeParams?.swapId) {
      childParams.swapId = routeParams.swapId;
    } else if (
      (currentScreen === 'shift_detail' || currentScreen === 'request_swap') &&
      routeParams?.shiftId
    ) {
      childParams.shiftId = routeParams.shiftId;
    }
    return [
      baseTabRoute,
      Object.keys(childParams).length > 0
        ? { name: currentScreen, params: childParams }
        : { name: currentScreen },
    ];
  }
  return [baseTabRoute];
}

export interface NavigationState {
  currentScreen: ScreenName;
  activeTab: TabName;
  history: ScreenName[];
  isAuthenticated: boolean;
}

/**
 * Computes state when navigating to a new screen.
 */
export function computeNavigateTo(
  state: NavigationState,
  target: ScreenName
): NavigationState {
  // Normalize 'dashboard' legacy route to 'schedule'
  const resolvedTarget = target === 'dashboard' ? 'schedule' : target;

  // No-op if navigating to the current screen
  if (resolvedTarget === state.currentScreen) {
    return state;
  }

  // 1. Primary workspace tab navigation: switch active tab and reset child history
  if (WORKSPACE_TABS.has(resolvedTarget)) {
    return {
      ...state,
      currentScreen: resolvedTarget,
      activeTab: resolvedTarget as TabName,
      history: [],
    };
  }

  // 2. Unauthenticated / Public stack transitions
  if (!state.isAuthenticated) {
    // Toggling between Sign In and Register shares 'invite_landing' (if active) or 'welcome'
    // as parent; do not stack them on top of each other in an unbounded loop.
    if (
      (state.currentScreen === 'signin' && resolvedTarget === 'register') ||
      (state.currentScreen === 'register' && resolvedTarget === 'signin')
    ) {
      const parentRoute: ScreenName = state.history.includes('invite_landing')
        ? 'invite_landing'
        : 'welcome';
      return {
        ...state,
        currentScreen: resolvedTarget,
        history: [parentRoute],
      };
    }

    if (resolvedTarget === 'welcome') {
      return {
        ...state,
        currentScreen: 'welcome',
        history: [],
      };
    }

    // Standard public child screen navigation (e.g. forgot_password from signin)
    const prevScreen = state.currentScreen;
    const isDuplicate = state.history[state.history.length - 1] === prevScreen;
    return {
      ...state,
      currentScreen: resolvedTarget,
      history: isDuplicate ? state.history : [...state.history, prevScreen],
    };
  }

  // 3. Authenticated child screen / modal navigation
  const prevScreen = state.currentScreen;

  // Unwind checkout_return / plan_picker when returning to billing so Back from
  // billing always returns to the active workspace tab, never back into checkout.
  if (
    resolvedTarget === 'billing' &&
    (prevScreen === 'checkout_return' || prevScreen === 'plan_picker')
  ) {
    return {
      ...state,
      currentScreen: 'billing',
      history: [state.activeTab],
    };
  }

  const isDuplicate = state.history[state.history.length - 1] === prevScreen;
  return {
    ...state,
    currentScreen: resolvedTarget,
    history: isDuplicate ? state.history : [...state.history, prevScreen],
  };
}

/**
 * Computes state when switching between the 5 primary tabs.
 */
export function computeSwitchTab(
  state: NavigationState,
  targetTab: TabName
): NavigationState {
  return {
    ...state,
    currentScreen: targetTab,
    activeTab: targetTab,
    history: [],
  };
}

/**
 * Computes state when pressing Back.
 * Strictly guarantees that public auth screens can never be exposed
 * underneath an active authenticated workspace.
 */
export function computeGoBack(state: NavigationState): NavigationState {
  if (state.isAuthenticated) {
    // Find the most recent valid authenticated parent in history
    const nextHistory = [...state.history];
    let target: ScreenName | undefined;

    while (nextHistory.length > 0) {
      const candidate = nextHistory.pop();
      if (candidate && !PUBLIC_SCREENS.has(candidate) && candidate !== 'onboarding') {
        target = candidate;
        break;
      }
    }

    if (target) {
      const newActiveTab = WORKSPACE_TABS.has(target)
        ? (target as TabName)
        : state.activeTab;
      return {
        ...state,
        currentScreen: target,
        activeTab: newActiveTab,
        history: nextHistory,
      };
    }

    // Fallback: clamp to active workspace tab with clean history
    return {
      ...state,
      currentScreen: state.activeTab,
      history: [],
    };
  }

  // Unauthenticated stack: pop history or clamp to 'welcome'
  if (state.history.length > 0) {
    const nextHistory = [...state.history];
    const target = nextHistory.pop()!;
    return {
      ...state,
      currentScreen: target,
      history: nextHistory,
    };
  }

  return {
    ...state,
    currentScreen: 'welcome',
    history: [],
  };
}

/**
 * Determines whether a valid parent route exists in history.
 */
export function computeCanGoBack(state: NavigationState): boolean {
  if (state.isAuthenticated) {
    return state.history.some(
      (s) => !PUBLIC_SCREENS.has(s) && s !== 'onboarding'
    );
  }
  return state.history.length > 0;
}
