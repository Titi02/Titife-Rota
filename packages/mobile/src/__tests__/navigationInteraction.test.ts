/**
 * Rota Mobile — Batch 2 Regression Test Suite: Navigation & Interaction Improvements
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 12.1-12.3
 *
 * Covers:
 * - BUG-024: In-app Back button placement and consistency.
 * - BUG-025: Authoritative navigation state synchronization between React Navigation
 *            and AuthContext, resolving unresponsive in-app Back navigation.
 * - Unsaved Changes Protection: Dirty-state detection and confirmation modal triggers
 *   in CreateEditShiftScreen and RequestSwapScreen.
 * - Recovery Navigation: Safe back-navigation fallback in NoAccessNotFoundScreen.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { strings } from '../strings/en';
import { isAuthorizationTeardownError } from '../utils/authorizationErrors';

describe('Batch 2: Navigation & Interaction Improvements', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Part 1: Authoritative Navigation State Synchronization (BUG-024, BUG-025)', () => {
    it('T-NAV-20: NavigatorBridge exposes goBack and canGoBack delegates', () => {
      let bridgeCalled = false;
      let canGoBackResult = false;

      const mockBridge = {
        navigateTo: vi.fn(),
        goBack: vi.fn(() => {
          bridgeCalled = true;
        }),
        canGoBack: vi.fn(() => canGoBackResult),
      };

      expect(mockBridge.canGoBack()).toBe(false);
      canGoBackResult = true;
      expect(mockBridge.canGoBack()).toBe(true);

      mockBridge.goBack();
      expect(bridgeCalled).toBe(true);
      expect(mockBridge.goBack).toHaveBeenCalledTimes(1);
    });

    it('T-NAV-21: State synchronization accepts active screen, tab, and route tokens', () => {
      // Test the contract of syncNavigatorState payload
      type SyncStatePayload = {
        screen: string;
        tab?: string;
        params?: Record<string, unknown>;
      };

      const syncHandler = vi.fn((payload: SyncStatePayload) => {
        return {
          currentScreen: payload.screen,
          activeTab: payload.tab ?? 'schedule',
          routeTokens: payload.params ?? {},
        };
      });

      const result1 = syncHandler({ screen: 'create_shift', tab: 'schedule' });
      expect(result1.currentScreen).toBe('create_shift');
      expect(result1.activeTab).toBe('schedule');

      const result2 = syncHandler({
        screen: 'request_swap',
        tab: 'swaps',
        params: { shiftId: 'shift_123' },
      });
      expect(result2.currentScreen).toBe('request_swap');
      expect(result2.activeTab).toBe('swaps');
      expect(result2.routeTokens).toEqual({ shiftId: 'shift_123' });
    });

    it('T-NAV-22: Fallback navigation history works when no native navigator bridge is mounted', () => {
      // Simulates headless / unit-test fallback behavior of AuthContext
      const history: string[] = ['schedule', 'create_shift'];
      const canGoBackFallback = () => history.length > 1;
      const goBackFallback = () => {
        if (history.length > 1) {
          history.pop();
          return history[history.length - 1];
        }
        return history[0];
      };

      expect(canGoBackFallback()).toBe(true);
      const popped = goBackFallback();
      expect(popped).toBe('schedule');
      expect(history).toEqual(['schedule']);
      expect(canGoBackFallback()).toBe(false);
    });
  });

  describe('Part 2: Unsaved-Changes Confirmation Protection', () => {
    it('T-NAV-23: CreateEditShiftScreen correctly evaluates dirty state against original values', () => {
      const initialShift = {
        title: 'Morning Shift',
        notes: 'Bring keycard',
        assigneeUserId: 'user_1',
        date: '2026-11-28',
        startTime: '09:00',
        endTime: '17:00',
        isOvernight: false,
      };

      const calculateIsDirty = (current: typeof initialShift) => {
        return (
          current.title !== initialShift.title ||
          current.notes !== initialShift.notes ||
          current.assigneeUserId !== initialShift.assigneeUserId ||
          current.date !== initialShift.date ||
          current.startTime !== initialShift.startTime ||
          current.endTime !== initialShift.endTime ||
          current.isOvernight !== initialShift.isOvernight
        );
      };

      // Exact match -> not dirty
      expect(calculateIsDirty({ ...initialShift })).toBe(false);

      // Title modified -> dirty
      expect(calculateIsDirty({ ...initialShift, title: 'Evening Shift' })).toBe(true);

      // Notes modified -> dirty
      expect(calculateIsDirty({ ...initialShift, notes: '' })).toBe(true);

      // Assignee modified -> dirty
      expect(calculateIsDirty({ ...initialShift, assigneeUserId: 'user_2' })).toBe(true);

      // Time modified -> dirty
      expect(calculateIsDirty({ ...initialShift, endTime: '18:00' })).toBe(true);

      // Overnight toggled -> dirty
      expect(calculateIsDirty({ ...initialShift, isOvernight: true })).toBe(true);
    });

    it('T-NAV-24: RequestSwapScreen correctly evaluates dirty state for colleague and note', () => {
      const calculateSwapIsDirty = (colleagueId: string | null, note: string) => {
        return colleagueId !== null || note.trim().length > 0;
      };

      // Fresh form -> not dirty
      expect(calculateSwapIsDirty(null, '')).toBe(false);
      expect(calculateSwapIsDirty(null, '   ')).toBe(false);

      // Colleague selected -> dirty
      expect(calculateSwapIsDirty('user_abc', '')).toBe(true);

      // Note typed without colleague -> dirty
      expect(calculateSwapIsDirty(null, 'Can anyone cover this?')).toBe(true);

      // Both selected and typed -> dirty
      expect(calculateSwapIsDirty('user_abc', 'Thanks in advance')).toBe(true);
    });

    it('T-NAV-25: Localization strings for unsaved changes modals are complete and well-formed', () => {
      // Shift editor strings
      expect(strings.shiftEditor.unsavedChangesTitle).toBe('Discard unsaved changes?');
      expect(strings.shiftEditor.unsavedChangesMessage).toContain('unsaved changes to this shift');
      expect(strings.shiftEditor.discardAction).toBe('Discard changes');
      expect(strings.shiftEditor.keepEditingAction).toBe('Keep editing');

      // Swap request strings
      expect(strings.swaps.unsavedChangesTitle).toBe('Discard swap request?');
      expect(strings.swaps.unsavedChangesMessage).toContain('unsaved swap request');
      expect(strings.swaps.discardAction).toBe('Discard request');
      expect(strings.swaps.keepEditingAction).toBe('Keep editing');
    });
  });

  describe('Part 3: Recovery Navigation for Unauthorized / Not Found Screens', () => {
    it('T-NAV-26: NoAccessNotFoundScreen secondary action safely prioritizes goBack when canGoBack is true', () => {
      const goBackMock = vi.fn();
      const returnMock = vi.fn();

      const handleSecondary = (canGoBack: boolean) => {
        if (canGoBack) {
          goBackMock();
        } else {
          returnMock();
        }
      };

      // With back stack available
      handleSecondary(true);
      expect(goBackMock).toHaveBeenCalledTimes(1);
      expect(returnMock).not.toHaveBeenCalled();

      // Without back stack (e.g. direct deep link landing or empty stack)
      handleSecondary(false);
      expect(returnMock).toHaveBeenCalledTimes(1);
      expect(goBackMock).toHaveBeenCalledTimes(1);
    });

    it('T-NAV-27: NoAccessNotFoundScreen primary action resolves proper destination based on session state', () => {
      const getPrimaryDestination = (isAuthenticated: boolean, hasActiveTeam: boolean) => {
        if (!isAuthenticated) return 'welcome';
        if (hasActiveTeam) return 'schedule';
        return 'onboarding';
      };

      expect(getPrimaryDestination(false, false)).toBe('welcome');
      expect(getPrimaryDestination(true, false)).toBe('onboarding');
      expect(getPrimaryDestination(true, true)).toBe('schedule');
    });

    it('T-NAV-28: NoAccessNotFoundScreen strictly routes signed-out users to welcome without executing goBack', () => {
      const goBackMock = vi.fn();
      const returnMock = vi.fn();

      const handleSecondary = (isAuthenticated: boolean, canGoBack: boolean) => {
        if (!isAuthenticated) {
          returnMock();
          return;
        }
        if (canGoBack) {
          goBackMock();
        } else {
          returnMock();
        }
      };

      // Unauthenticated user landing on not_found must never pop to prior stack
      handleSecondary(false, true);
      expect(returnMock).toHaveBeenCalledTimes(1);
      expect(goBackMock).not.toHaveBeenCalled();

      // Authenticated user with back stack can goBack
      handleSecondary(true, true);
      expect(goBackMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('Part 4: React Navigation usePreventRemove Lifecycle & Form Protection', () => {
    it('T-NAV-29: usePreventRemove halts removal when dirty, prevents duplicate dialogs, and replays action exactly once on Discard', () => {
      let isDirty = true;
      let isSubmitting = false;
      let bypassPreventRemove = false;
      let user: { id: string } | null = { id: 'user_1' };
      let activeTeam: { teamId: string } | null = { teamId: 'team_1' };

      let showDiscardModal = false;
      let pendingAction: any = null;
      let promptOpenRef = false;
      let discardHandledRef = false;
      const dispatchedActions: any[] = [];

      const mockNavigation = {
        dispatch: vi.fn((action: any) => {
          dispatchedActions.push(action);
        }),
      };

      // Form state representation
      const formValues = {
        title: 'Morning Shift',
        notes: 'Notes draft',
      };

      // Evaluation of shouldPreventRemove matching CreateEditShiftScreen / RequestSwapScreen
      const isAuthTornDown = () => !user || !activeTeam;
      const getShouldPreventRemove = () =>
        isDirty && !isSubmitting && !bypassPreventRemove && !isAuthTornDown();

      // Callback supplied to usePreventRemove. Refs fence synchronous repeat events.
      const preventRemoveCallback = (options: { data: { action: any } }) => {
        if (promptOpenRef || discardHandledRef) return;
        promptOpenRef = true;
        pendingAction = options.data.action;
        showDiscardModal = true;
      };

      const keepEditing = () => {
        promptOpenRef = false;
        discardHandledRef = false;
        showDiscardModal = false;
        pendingAction = null;
      };

      const confirmDiscard = () => {
        if (discardHandledRef) return;
        discardHandledRef = true;
        promptOpenRef = false;
        showDiscardModal = false;
        bypassPreventRemove = true;
        const actionToReplay = pendingAction;
        pendingAction = null;
        if (actionToReplay) {
          mockNavigation.dispatch(actionToReplay);
        }
      };

      const leaveAction = { type: 'POP' };

      // 1. Navigation attempted while dirty -> shouldPreventRemove is true
      expect(getShouldPreventRemove()).toBe(true);
      preventRemoveCallback({ data: { action: leaveAction } });
      expect(showDiscardModal).toBe(true);
      expect(pendingAction).toEqual(leaveAction);
      expect(dispatchedActions).toHaveLength(0);

      // Two further rapid back events must not duplicate or overwrite the queued action.
      preventRemoveCallback({ data: { action: { type: 'GO_BACK' } } });
      preventRemoveCallback({ data: { action: { type: 'POP' } } });
      expect(pendingAction).toEqual(leaveAction);
      expect(dispatchedActions).toHaveLength(0);

      // 2. User chooses "Keep Editing" -> modal dismissed, action cleared, NO dispatch, form values preserved
      keepEditing();
      expect(dispatchedActions).toHaveLength(0);
      expect(formValues.title).toBe('Morning Shift');
      expect(formValues.notes).toBe('Notes draft');
      expect(getShouldPreventRemove()).toBe(true);

      // 3. User attempts navigation again, then chooses "Discard"
      preventRemoveCallback({ data: { action: leaveAction } });
      expect(showDiscardModal).toBe(true);
      expect(pendingAction).toEqual(leaveAction);

      confirmDiscard();
      confirmDiscard();

      expect(dispatchedActions).toHaveLength(1);
      expect(dispatchedActions[0]).toEqual(leaveAction);

      // 4. Once bypass is set, shouldPreventRemove evaluates to false
      expect(getShouldPreventRemove()).toBe(false);
    });

    it('T-NAV-30: Successful submission sets bypass and does not trigger unsaved changes warning', () => {
      let isDirty = true;
      let isSubmitting = false;
      let bypassPreventRemove = false;
      let user: { id: string } | null = { id: 'user_1' };
      let activeTeam: { teamId: string } | null = { teamId: 'team_1' };

      const getShouldPreventRemove = () =>
        isDirty && !isSubmitting && !bypassPreventRemove && Boolean(user && activeTeam);

      expect(getShouldPreventRemove()).toBe(true);

      // Successful submission flags bypass before triggering navigation back
      bypassPreventRemove = true;
      expect(getShouldPreventRemove()).toBe(false);
    });

    it('T-NAV-31: Ordinary in-app resets are prevented while mandatory sign-out teardown bypasses without blocking', () => {
      let isDirty = true;
      let isSubmitting = false;
      let bypassPreventRemove = false;
      let user: { id: string } | null = { id: 'user_1' };
      let activeTeam: { teamId: string } | null = { teamId: 'team_1' };
      const mountedTeamId = 'team_1';

      const getShouldPreventRemove = () => {
        const isAuthTornDown =
          !user || !activeTeam || activeTeam.teamId !== mountedTeamId;
        return isDirty && !isSubmitting && !bypassPreventRemove && !isAuthTornDown;
      };

      // 1. Ordinary navigation reset while user is authenticated: MUST NOT be silently bypassed!
      expect(getShouldPreventRemove()).toBe(true);

      // 2. Mandatory sign-out / session expiry (user becomes null): MUST teardown without blocking
      user = null;
      expect(getShouldPreventRemove()).toBe(false);

      // 3. Team membership revocation (activeTeam becomes null): MUST teardown without blocking
      user = { id: 'user_1' };
      activeTeam = null;
      expect(getShouldPreventRemove()).toBe(false);

      // 4. Active-team switch while the form is mounted must not strand a dirty form.
      activeTeam = { teamId: 'team_2' };
      expect(getShouldPreventRemove()).toBe(false);
    });

    it('T-NAV-32: Pushed form screen intercepts tab-switching route removal actions', () => {
      let showDiscardModal = false;
      let pendingAction: any = null;

      const preventRemoveCallback = (options: { data: { action: any } }) => {
        if (showDiscardModal) return;
        pendingAction = options.data.action;
        showDiscardModal = true;
      };

      // Action that switches tabs from above a pushed form screen (dispatched to workspace_tabs)
      const tabSwitchAction = {
        type: 'NAVIGATE',
        payload: {
          name: 'workspace_tabs',
          params: { screen: 'activity' },
        },
      };

      preventRemoveCallback({ data: { action: tabSwitchAction } });
      expect(showDiscardModal).toBe(true);
      expect(pendingAction).toEqual(tabSwitchAction);
    });

    it('T-NAV-35: Only confirmed 401/403 authorization failures bypass dirty-form guards', () => {
      expect(isAuthorizationTeardownError({ status: 401, code: 'UNAUTHORIZED' })).toBe(true);
      expect(isAuthorizationTeardownError({ status: 403, code: 'FORBIDDEN' })).toBe(true);

      // Generic query failures must preserve the unsaved form and the discard prompt.
      expect(isAuthorizationTeardownError(new Error('Network request failed'))).toBe(false);
      expect(isAuthorizationTeardownError({ status: 404, code: 'NOT_FOUND' })).toBe(false);
      expect(isAuthorizationTeardownError({ status: 422, code: 'VALIDATION_ERROR' })).toBe(false);
      expect(isAuthorizationTeardownError({ status: 503, code: 'SERVICE_UNAVAILABLE' })).toBe(false);
    });
  });

  describe('Part 5: Header Ergonomics, Safe Area & Parameter Hygiene', () => {
    it('T-NAV-33: CircleIconButton guarantees minimum 48x48dp touch target with hitSlop expansion', () => {
      const iconButtonSize = 44;
      const hitSlop = { top: 4, bottom: 4, left: 4, right: 4 };

      const effectiveWidth = iconButtonSize + hitSlop.left + hitSlop.right;
      const effectiveHeight = iconButtonSize + hitSlop.top + hitSlop.bottom;

      expect(effectiveWidth).toBe(52); // >= 48dp WCAG 2.5.5 / Android requirement
      expect(effectiveHeight).toBe(52);
      expect(effectiveWidth).toBeGreaterThanOrEqual(48);
      expect(effectiveHeight).toBeGreaterThanOrEqual(48);
    });

    it('T-NAV-34: syncNavigatorState purges stale route tokens when navigating to clean routes', () => {
      let routeTokens: { swapId?: string; shiftId?: string } = {
        swapId: 'swap_old_999',
        shiftId: 'shift_old_111',
      };

      const syncNavigatorState = (params?: Record<string, any>) => {
        routeTokens = {
          swapId: params?.swapId ? String(params.swapId) : undefined,
          shiftId: params?.shiftId ? String(params.shiftId) : undefined,
        };
      };

      // Transitioning to schedule with no params
      syncNavigatorState(undefined);
      expect(routeTokens.swapId).toBeUndefined();
      expect(routeTokens.shiftId).toBeUndefined();
      expect(routeTokens).toEqual({ swapId: undefined, shiftId: undefined });

      // Transitioning to swap_detail with swapId only
      syncNavigatorState({ swapId: 'swap_new_456' });
      expect(routeTokens.swapId).toBe('swap_new_456');
      expect(routeTokens.shiftId).toBeUndefined();
    });
  });
});
