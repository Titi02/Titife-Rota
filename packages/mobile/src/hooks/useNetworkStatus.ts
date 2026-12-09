/**
 * Rota Mobile — Offline Network Status & Foreground Refocus Hooks
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md AR-25, FR-141, FR-143
 */

import { useEffect, useRef, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';

export interface NetworkStatusState {
  isOffline: boolean;
  isConnected: boolean;
}

/** Default minimum interval (15 seconds) between foreground refresh triggers to prevent network thrashing. */
export const DEFAULT_FOREGROUND_THROTTLE_MS = 15000;

/**
 * Coordinated foreground throttle registry across mounted hooks and scopes.
 * Maps throttle keys (e.g. `__global__` or `team:<teamId>:<screen>`) to the last execution timestamp.
 */
const foregroundThrottleRegistry = new Map<string, number>();

/**
 * Resets the foreground refresh throttle state across all scopes or for a specific scope prefix.
 * Call this upon account/user sign-in, sign-out, or active team switching
 * so that new contexts can immediately refresh upon return to foreground.
 */
export function resetForegroundThrottle(scope?: string): void {
  if (scope) {
    for (const key of foregroundThrottleRegistry.keys()) {
      if (key === scope || key.startsWith(`${scope}:`)) {
        foregroundThrottleRegistry.delete(key);
      }
    }
  } else {
    foregroundThrottleRegistry.clear();
  }
}

export interface ForegroundThrottleOptions {
  throttleMs?: number;
  scope?: string;
  /** When false (e.g. unfocused tab), foreground resume callbacks are skipped to prevent burst refetches. */
  enabled?: boolean;
}

// Single shared NetInfo subscription fan-out so mounted screens and hooks never attach
// redundant native NetInfo listeners or trigger duplicate NetInfo.fetch() bridge calls.
let sharedIsConnected = true;
const networkListeners = new Set<(connected: boolean) => void>();
let sharedNetInfoUnsubscribe: (() => void) | null = null;
let sharedNetInfoSubscribed = false;

function broadcastNetworkState(connected: boolean): void {
  if (sharedIsConnected === connected) return;
  sharedIsConnected = connected;
  for (const listener of networkListeners) {
    listener(connected);
  }
}

function attachSharedNetInfo(): void {
  if (sharedNetInfoSubscribed) return;
  sharedNetInfoSubscribed = true;

  try {
    // Lazy require prevents native NetInfo bridge errors in pure Node test runners
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const NetInfo = require('@react-native-community/netinfo').default;
    if (NetInfo && typeof NetInfo.addEventListener === 'function') {
      sharedNetInfoUnsubscribe = NetInfo.addEventListener(
        (state: { isConnected?: boolean | null; isInternetReachable?: boolean | null }) => {
          const connected = state.isConnected !== false && state.isInternetReachable !== false;
          broadcastNetworkState(connected);
        }
      );
    }
    if (NetInfo && typeof NetInfo.fetch === 'function') {
      void NetInfo.fetch()
        .then((state: { isConnected?: boolean | null; isInternetReachable?: boolean | null }) => {
          const connected = state.isConnected !== false && state.isInternetReachable !== false;
          broadcastNetworkState(connected);
        })
        .catch(() => {
          // Leave optimistic default true if fetch fails
        });
    }
  } catch {
    // Non-native runtime
  }
}

function detachSharedNetInfoIfUnused(): void {
  if (networkListeners.size > 0 || !sharedNetInfoSubscribed) return;
  sharedNetInfoSubscribed = false;
  if (sharedNetInfoUnsubscribe) {
    try {
      sharedNetInfoUnsubscribe();
    } catch {
      // ignore cleanup error
    }
    sharedNetInfoUnsubscribe = null;
  }
}

export function getNetworkSubscriptionStatsForTesting(): {
  listenerCount: number;
  isSubscribed: boolean;
} {
  return {
    listenerCount: networkListeners.size,
    isSubscribed: sharedNetInfoSubscribed,
  };
}

export function resetSharedNetworkStatusForTesting(): void {
  networkListeners.clear();
  detachSharedNetInfoIfUnused();
  sharedIsConnected = true;
}

/**
 * Tracks device connectivity via a single shared `@react-native-community/netinfo`
 * subscription with safe fallback when running in non-native test environments.
 */
export function useNetworkStatus(): NetworkStatusState {
  const [isConnected, setIsConnected] = useState<boolean>(sharedIsConnected);

  useEffect(() => {
    const listener = (connected: boolean) => setIsConnected(connected);
    networkListeners.add(listener);
    attachSharedNetInfo();
    setIsConnected(sharedIsConnected);

    return () => {
      networkListeners.delete(listener);
      detachSharedNetInfoIfUnused();
    };
  }, []);

  return {
    isConnected,
    isOffline: !isConnected,
  };
}

/**
 * Triggers a callback when the app returns to the `active` foreground state.
 * Ref-stabilized to prevent re-attaching listeners on every render, and coordinated
 * across mounted hooks via a shared throttle registry to prevent duplicate network calls.
 * Calling resetForegroundThrottle() clears the throttle state for immediate refresh.
 */
export function useAppForegroundEffect(
  onForeground: () => void,
  optionsOrThrottleMs?: number | ForegroundThrottleOptions
): void {
  const throttleMs =
    typeof optionsOrThrottleMs === 'number'
      ? optionsOrThrottleMs
      : optionsOrThrottleMs?.throttleMs ?? DEFAULT_FOREGROUND_THROTTLE_MS;
  const scope = typeof optionsOrThrottleMs === 'object' ? optionsOrThrottleMs?.scope : undefined;
  const enabled =
    typeof optionsOrThrottleMs === 'object' && optionsOrThrottleMs?.enabled !== undefined
      ? optionsOrThrottleMs.enabled
      : true;

  const callbackRef = useRef(onForeground);
  callbackRef.current = onForeground;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const instanceTriggerRef = useRef<number>(0);

  useEffect(() => {
    let lastState: string = AppState.currentState ?? 'active';
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (lastState !== 'active' && nextState === 'active') {
        if (!enabledRef.current) {
          lastState = nextState;
          return;
        }
        const now = Date.now();
        const registryKey = scope || '__global__';
        const lastScopedTrigger = foregroundThrottleRegistry.get(registryKey) ?? 0;
        const lastTrigger = Math.max(instanceTriggerRef.current, lastScopedTrigger);

        if (now - lastTrigger >= throttleMs) {
          instanceTriggerRef.current = now;
          foregroundThrottleRegistry.set(registryKey, now);
          callbackRef.current();
        }
      }
      lastState = nextState;
    });

    return () => {
      subscription.remove();
    };
  }, [throttleMs, scope]);
}
