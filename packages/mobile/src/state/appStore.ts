/**
 * Rota Mobile — Client UI State Store (Zustand)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md AR-33 & .agents/rules/mobile-architecture.md
 *
 * Strictly holds localized transient UI state (pending invite context, queued deep links,
 * toast alerts, session expiry notices, and transient route context).
 * Auth secrets/tokens MUST remain strictly in expo-secure-store (sessionStorage.ts).
 */

import { create } from 'zustand';
import type { TabName } from '../navigation/navigationState';
import type { ToastType } from '../components/ui/ToastBanner';

export interface ToastNotice {
  id?: string;
  type: ToastType;
  message: string;
  /** When true, the toast stays visible until explicitly dismissed or resolved. */
  persistent?: boolean;
  /** Optional explicit auto-dismiss override in milliseconds. */
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
  /** Internal timestamp used to deduplicate rapid identical toast calls. */
  shownAtMs?: number;
}

const TOAST_DEDUP_WINDOW_MS = 1500;
let toastSeq = 0;

export type NotFoundReason =
  | 'not_found'
  | 'no_access'
  | 'forbidden'
  | 'invalid_link';

export interface AppUIState {
  activeTab: TabName;
  pendingInviteToken: string | null;
  pendingInviteFlowActive: boolean;
  lastSubmittedResetEmail: string | null;
  sessionNotice: string | null;
  notFoundReason: NotFoundReason;
  notFoundContext: string | null;
  toast: ToastNotice | null;
  /** Team ID whose inactive-subscription warning banner was dismissed for the current session. */
  dismissedSubscriptionBannerTeamId: string | null;

  setActiveTab: (tab: TabName) => void;
  setPendingInviteToken: (token: string | null) => void;
  setPendingInviteFlowActive: (active: boolean) => void;
  setLastSubmittedResetEmail: (email: string | null) => void;
  setSessionNotice: (notice: string | null) => void;
  setNotFoundContext: (reason: NotFoundReason, detail?: string | null) => void;
  showToast: (toast: ToastNotice) => void;
  clearToast: () => void;
  dismissSubscriptionBanner: (teamId: string) => void;
  clearDismissedSubscriptionBanner: (teamId?: string) => void;
  resetTransientState: (options?: {
    preserveSessionNotice?: boolean;
    preserveInviteIntent?: boolean;
  }) => void;
}

export const useAppStore = create<AppUIState>((set) => ({
  activeTab: 'schedule',
  pendingInviteToken: null,
  pendingInviteFlowActive: false,
  lastSubmittedResetEmail: null,
  sessionNotice: null,
  notFoundReason: 'not_found',
  notFoundContext: null,
  toast: null,
  dismissedSubscriptionBannerTeamId: null,

  setActiveTab: (activeTab) => set({ activeTab }),
  setPendingInviteToken: (pendingInviteToken) =>
    set({
      pendingInviteToken:
        pendingInviteToken && pendingInviteToken.trim().length > 0
          ? pendingInviteToken.trim()
          : null,
    }),
  setPendingInviteFlowActive: (pendingInviteFlowActive) =>
    set({ pendingInviteFlowActive }),
  setLastSubmittedResetEmail: (lastSubmittedResetEmail) =>
    set({ lastSubmittedResetEmail }),
  setSessionNotice: (sessionNotice) => set({ sessionNotice }),
  setNotFoundContext: (notFoundReason, notFoundContext = null) =>
    set({ notFoundReason, notFoundContext }),
  showToast: (toast) =>
    set((state) => {
      const normalizedMessage = toast.message?.trim() ?? '';
      if (!normalizedMessage) {
        return state;
      }
      const nowMs = Date.now();
      const prev = state.toast;
      if (
        prev &&
        prev.type === toast.type &&
        prev.message === normalizedMessage &&
        Boolean(prev.persistent) === Boolean(toast.persistent) &&
        typeof prev.shownAtMs === 'number' &&
        nowMs - prev.shownAtMs < TOAST_DEDUP_WINDOW_MS
      ) {
        return state;
      }
      toastSeq += 1;
      return {
        toast: {
          ...toast,
          id: toast.id ?? `toast_${toastSeq}`,
          message: normalizedMessage,
          shownAtMs: nowMs,
        },
      };
    }),
  clearToast: () => set({ toast: null }),
  dismissSubscriptionBanner: (teamId) =>
    set({ dismissedSubscriptionBannerTeamId: teamId || null }),
  clearDismissedSubscriptionBanner: (teamId) =>
    set((state) => {
      if (!teamId || state.dismissedSubscriptionBannerTeamId === teamId) {
        return { dismissedSubscriptionBannerTeamId: null };
      }
      return state;
    }),
  resetTransientState: (options) =>
    set((state) => ({
      activeTab: 'schedule',
      pendingInviteToken: options?.preserveInviteIntent ? state.pendingInviteToken : null,
      pendingInviteFlowActive: options?.preserveInviteIntent
        ? state.pendingInviteFlowActive
        : false,
      lastSubmittedResetEmail: null,
      sessionNotice: options?.preserveSessionNotice ? state.sessionNotice : null,
      notFoundReason: 'not_found',
      notFoundContext: null,
      toast: null,
      dismissedSubscriptionBannerTeamId: null,
    })),
}));

