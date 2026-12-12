/**
 * Rota Mobile — Bounded Screen-Focus, Reconnect & Visible-Screen Refetch Helper (P1-4)
 *
 * Refreshes active screens when:
 * 1. They regain navigation focus (false -> true),
 * 2. The device transitions from offline -> online while focused, or
 * 3. An optional bounded polling interval elapses while the screen stays focused,
 *    online, and the app is in the active foreground state.
 *
 * All triggers respect offline state and a per-hook cooldown to stay gentle on
 * Render free-tier compute and Redis rate limits.
 */

import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import {
  shouldTriggerFocusRefetch,
  type FocusRefetchDecisionInput,
} from '../utils/focusRefetchPolicy';

export { shouldTriggerFocusRefetch, type FocusRefetchDecisionInput };

export interface UseFocusRefetchOptions {
  enabled?: boolean;
  isOffline?: boolean;
  /** Minimum milliseconds between automatic refetches. Defaults to 15s. */
  cooldownMs?: number;
  /**
   * Optional bounded interval (ms) for refreshing continuously visible screens
   * while focused, online, and foregrounded (e.g. when push notifications are disabled).
   */
  refetchIntervalMs?: number;
}

export function useFocusRefetch(
  callback: () => void | Promise<unknown>,
  options?: UseFocusRefetchOptions
): void {
  const isFocused = useIsFocused();
  const wasFocusedRef = useRef<boolean>(isFocused);
  const lastRunAtRef = useRef<number>(0);
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  const enabled = options?.enabled ?? true;
  const isOffline = options?.isOffline ?? false;
  const cooldownMs = options?.cooldownMs ?? 15_000;
  const refetchIntervalMs = options?.refetchIntervalMs;
  const wasOfflineRef = useRef<boolean>(isOffline);

  useEffect(() => {
    const wasFocused = wasFocusedRef.current;
    const wasOffline = wasOfflineRef.current;
    wasFocusedRef.current = isFocused;
    wasOfflineRef.current = isOffline;

    const nowMs = Date.now();
    if (
      !shouldTriggerFocusRefetch({
        enabled,
        isFocused,
        wasFocused,
        isOffline,
        wasOffline,
        nowMs,
        lastRunAtMs: lastRunAtRef.current,
        cooldownMs,
      })
    ) {
      return;
    }

    lastRunAtRef.current = nowMs;
    void callbackRef.current();
  }, [isFocused, enabled, isOffline, cooldownMs]);

  useEffect(() => {
    if (!enabled || isOffline || !isFocused || !refetchIntervalMs || refetchIntervalMs <= 0) {
      return;
    }

    let appState: string = AppState.currentState ?? 'active';
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      appState = nextState ?? 'active';
    });

    const intervalId = setInterval(() => {
      if (appState !== 'active') return;
      const nowMs = Date.now();
      if (nowMs - lastRunAtRef.current < cooldownMs) return;
      lastRunAtRef.current = nowMs;
      void callbackRef.current();
    }, refetchIntervalMs);

    return () => {
      clearInterval(intervalId);
      appStateSub.remove();
    };
  }, [enabled, isOffline, isFocused, refetchIntervalMs, cooldownMs]);
}
