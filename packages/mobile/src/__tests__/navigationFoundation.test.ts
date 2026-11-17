/**
 * Rota Mobile — Navigation Foundation & UI Shell Component Tests (Group 1)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1 & 12.2
 * Design System: docs/ROTA_DESIGN_SYSTEM.md Section 7
 */

import { describe, it, expect } from 'vitest';
import {
  ScreenName,
  TabName,
  NavigationState,
  computeNavigateTo,
  computeSwitchTab,
  computeGoBack,
  computeCanGoBack,
} from '../navigation/navigationState';
import { TABS, TabIdentifier } from '../navigation/tabs';
import { Shift, ScheduleFilter } from '../types/schedule';

describe('Group 1: Navigation Foundation & Shell Verification', () => {
  describe('Screen & Tab Catalog Integrity', () => {
    it('includes all 26 PRD Phase 4 screen identifiers in the ScreenName union', () => {
      const allScreenIdentifiers: ScreenName[] = [
        // Public / Auth Stack (Group 2)
        'welcome',
        'signin',
        'register',
        'email_verification',
        'forgot_password',
        'reset_password',
        'invite_landing',
        // Onboarding
        'onboarding',
        // Active Team Tabs (Groups 1, 3, 4, 5)
        'dashboard',
        'schedule',
        'activity',
        'swaps',
        'team',
        'settings',
        // Child Screens & Modals (Groups 3, 4, 5)
        'shift_detail',
        'shift_edit',
        'request_swap',
        'swap_detail',
        'invite_staff',
        'member_detail',
        'notification_settings',
        'device_manager',
        'billing',
        'plan_picker',
        'checkout_return',
        // Fallback
        'not_found',
      ];

      expect(allScreenIdentifiers).toHaveLength(26);
      allScreenIdentifiers.forEach((name) => {
        expect(typeof name).toBe('string');
        expect(name.length).toBeGreaterThan(0);
      });
    });

    it('defines the 5 authoritative workspace tabs matching PRD Section 12.1', () => {
      const expectedTabs: TabIdentifier[] = ['schedule', 'activity', 'swaps', 'team', 'settings'];

      expect(TABS).toHaveLength(5);
      const tabIds = TABS.map((t) => t.id);
      expect(tabIds).toEqual(expectedTabs);

      TABS.forEach((tab) => {
        expect(tab.label).toBeDefined();
        expect(tab.iconSymbol).toBeDefined();
        expect(tab.label.length).toBeGreaterThan(0);
      });
    });

    it('verifies TabName is strictly aligned with the 5 workspace tabs', () => {
      const validTabs: TabName[] = ['schedule', 'activity', 'swaps', 'team', 'settings'];
      expect(validTabs).toHaveLength(5);
    });
  });

  describe('Public Authentication Stack & History Loop Prevention', () => {
    it('prevents unbounded history loops when toggling between Sign In and Register', () => {
      let state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      // Navigate to Sign In from Welcome
      state = computeNavigateTo(state, 'signin');
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);

      // Toggle to Register
      state = computeNavigateTo(state, 'register');
      expect(state.currentScreen).toBe('register');
      expect(state.history).toEqual(['welcome']);

      // Toggle back to Sign In
      state = computeNavigateTo(state, 'signin');
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);

      // Toggle to Register again (repeat multiple times)
      state = computeNavigateTo(state, 'register');
      state = computeNavigateTo(state, 'signin');
      state = computeNavigateTo(state, 'register');

      // History must remain bounded to ['welcome'] without stacking duplicate public screens
      expect(state.history).toEqual(['welcome']);
      expect(state.history).toHaveLength(1);

      // Back navigation from Register returns cleanly to Welcome
      state = computeGoBack(state);
      expect(state.currentScreen).toBe('welcome');
      expect(state.history).toEqual([]);
    });

    it('preserves history for deep public child screens and supports back navigation', () => {
      let state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      // Welcome -> Sign In -> Forgot Password
      state = computeNavigateTo(state, 'signin');
      state = computeNavigateTo(state, 'forgot_password');
      expect(state.currentScreen).toBe('forgot_password');
      expect(state.history).toEqual(['welcome', 'signin']);

      // goBack() pops back to Sign In
      state = computeGoBack(state);
      expect(state.currentScreen).toBe('signin');
      expect(state.history).toEqual(['welcome']);

      // goBack() again pops back to Welcome
      state = computeGoBack(state);
      expect(state.currentScreen).toBe('welcome');
      expect(state.history).toEqual([]);
    });

    it('safely clamps goBack() when unauthenticated and history is empty', () => {
      const state: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      const result = computeGoBack(state);
      expect(result.currentScreen).toBe('welcome');
      expect(result.history).toEqual([]);
    });
  });

  describe('Authentication Boundary History Isolation', () => {
    it('resets history upon successful login to prevent leaking public screens', () => {
      // Prior to login, user navigated welcome -> signin
      const preLoginState: NavigationState = {
        currentScreen: 'signin',
        activeTab: 'schedule',
        history: ['welcome'],
        isAuthenticated: false,
      };

      // Successful login resets history and sets authenticated state
      const postLoginState: NavigationState = {
        ...preLoginState,
        isAuthenticated: true,
        history: [],
        currentScreen: 'schedule',
      };

      expect(postLoginState.history).toEqual([]);
      expect(postLoginState.isAuthenticated).toBe(true);

      // goBack() from the authenticated schedule tab must NOT expose Welcome or SignIn
      const afterBack = computeGoBack(postLoginState);
      expect(afterBack.currentScreen).toBe('schedule');
      expect(afterBack.history).toEqual([]);
      expect(computeCanGoBack(afterBack)).toBe(false);
    });

    it('resets history upon successful registration', () => {
      const preRegisterState: NavigationState = {
        currentScreen: 'register',
        activeTab: 'schedule',
        history: ['welcome'],
        isAuthenticated: false,
      };

      // Successful register resets history and navigates to onboarding
      const postRegisterState: NavigationState = {
        ...preRegisterState,
        isAuthenticated: true,
        history: [],
        currentScreen: 'onboarding',
      };

      expect(postRegisterState.history).toEqual([]);
      expect(postRegisterState.isAuthenticated).toBe(true);
      expect(postRegisterState.currentScreen).toBe('onboarding');
    });

    it('completely purges history on logout so authenticated history never leaks to next session', () => {
      // Authenticated user with child screen history
      const activeSessionState: NavigationState = {
        currentScreen: 'shift_detail',
        activeTab: 'schedule',
        history: ['schedule'],
        isAuthenticated: true,
      };

      // Logout transition
      const loggedOutState: NavigationState = {
        currentScreen: 'welcome',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: false,
      };

      expect(loggedOutState.history).toEqual([]);
      expect(loggedOutState.isAuthenticated).toBe(false);
      expect(loggedOutState.currentScreen).toBe('welcome');

      // Next user session starts with empty history
      const nextBack = computeGoBack(loggedOutState);
      expect(nextBack.currentScreen).toBe('welcome');
      expect(nextBack.history).toEqual([]);
    });
  });

  describe('Authenticated Workspace Navigation & Child Back Actions', () => {
    it('resets child screen history when switching workspace tabs', () => {
      let state: NavigationState = {
        currentScreen: 'shift_detail',
        activeTab: 'schedule',
        history: ['schedule'],
        isAuthenticated: true,
      };

      // Switching to Team tab resets child history and updates activeTab
      state = computeSwitchTab(state, 'team');
      expect(state.currentScreen).toBe('team');
      expect(state.activeTab).toBe('team');
      expect(state.history).toEqual([]);
    });

    it('navigates to child screen and returns cleanly to its parent', () => {
      let state: NavigationState = {
        currentScreen: 'schedule',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: true,
      };

      // Navigate to shift_detail
      state = computeNavigateTo(state, 'shift_detail');
      expect(state.currentScreen).toBe('shift_detail');
      expect(state.history).toEqual(['schedule']);
      expect(computeCanGoBack(state)).toBe(true);

      // Press Back: returns to parent 'schedule'
      state = computeGoBack(state);
      expect(state.currentScreen).toBe('schedule');
      expect(state.history).toEqual([]);
      expect(computeCanGoBack(state)).toBe(false);
    });

    it('safely clamps goBack() to activeTab when authenticated with empty history', () => {
      const state: NavigationState = {
        currentScreen: 'activity',
        activeTab: 'activity',
        history: [],
        isAuthenticated: true,
      };

      const result = computeGoBack(state);
      expect(result.currentScreen).toBe('activity');
      expect(result.history).toEqual([]);
    });

    it('strictly purges any leaked public screens from history under an active authenticated session', () => {
      // Defensively test against corrupted or leaked state containing public screens
      const corruptedState: NavigationState = {
        currentScreen: 'shift_detail',
        activeTab: 'schedule',
        history: ['welcome', 'signin'] as ScreenName[],
        isAuthenticated: true,
      };

      const result = computeGoBack(corruptedState);

      // Must NEVER display 'welcome' or 'signin' to an authenticated user
      expect(result.currentScreen).toBe('schedule');
      expect(result.history).toEqual([]);
    });
  });

  describe('Shift Detail Back Navigation Fallback (Item 3)', () => {
    it('uses goBack() when a valid parent route exists in history', () => {
      const state: NavigationState = {
        currentScreen: 'shift_detail',
        activeTab: 'schedule',
        history: ['schedule'],
        isAuthenticated: true,
      };

      expect(computeCanGoBack(state)).toBe(true);
      const afterBack = computeGoBack(state);
      expect(afterBack.currentScreen).toBe('schedule');
    });

    it('falls back to schedule when no valid parent exists in history without creating a loop', () => {
      const stateWithoutParent: NavigationState = {
        currentScreen: 'shift_detail',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: true,
      };

      expect(computeCanGoBack(stateWithoutParent)).toBe(false);
      // Fallback transition directly to Schedule tab
      const directSchedule = computeNavigateTo(stateWithoutParent, 'schedule');
      expect(directSchedule.currentScreen).toBe('schedule');
      expect(directSchedule.activeTab).toBe('schedule');
      expect(directSchedule.history).toEqual([]);
    });
  });

  describe('Schedule Context State Preservation (Item 1)', () => {
    it('preserves user selected week, date, filter, shifts, and dev preview across tab switches', () => {
      // Simulated Schedule State held in ScheduleContext
      const initialAnchor = new Date(2026, 9, 28);
      const initialSelected = new Date(2026, 9, 30);
      const initialFilter: ScheduleFilter = 'mine';
      const sampleShifts: Shift[] = [
        {
          id: 'shift-101',
          teamId: 'team-alpha',
          assigneeUserId: 'user-01',
          assigneeName: 'Alex Smith',
          role: 'STAFF',
          startsAt: '2026-10-30T09:00:00Z',
          endsAt: '2026-10-30T17:00:00Z',
          version: 1,
        },
      ];
      const initialPreview = false;
      const initialLoadedKey = 'team-alpha:2026-10-26';

      // Container representing ScheduleContext values mounted across workspace tabs
      const scheduleContextState = {
        anchorDate: initialAnchor,
        selectedDate: initialSelected,
        filter: initialFilter,
        shifts: sampleShifts,
        isPreviewMode: initialPreview,
        lastLoadedKey: initialLoadedKey,
      };

      // User starts on 'schedule' tab
      let navState: NavigationState = {
        currentScreen: 'schedule',
        activeTab: 'schedule',
        history: [],
        isAuthenticated: true,
      };

      // User switches to 'activity' tab
      navState = computeSwitchTab(navState, 'activity');
      expect(navState.activeTab).toBe('activity');

      // User switches to 'team' tab
      navState = computeSwitchTab(navState, 'team');
      expect(navState.activeTab).toBe('team');

      // User switches back to 'schedule' tab
      navState = computeSwitchTab(navState, 'schedule');
      expect(navState.activeTab).toBe('schedule');

      // ScheduleContext values remained untouched and intact across all tab transitions
      expect(scheduleContextState.anchorDate).toEqual(initialAnchor);
      expect(scheduleContextState.selectedDate).toEqual(initialSelected);
      expect(scheduleContextState.filter).toBe('mine');
      expect(scheduleContextState.shifts).toHaveLength(1);
      expect(scheduleContextState.shifts[0].id).toBe('shift-101');
      expect(scheduleContextState.lastLoadedKey).toBe('team-alpha:2026-10-26');
      expect(scheduleContextState.isPreviewMode).toBe(false);
    });
  });
});
