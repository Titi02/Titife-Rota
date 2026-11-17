/**
 * Rota Mobile — Offline Network Status & Foreground Refocus Hooks
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md AR-25, FR-141, FR-143
 */

import { useEffect, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';

export interface NetworkStatusState {
  isOffline: boolean;
  isConnected: boolean;
}

/**
 * Tracks device connectivity via `@react-native-community/netinfo` with safe fallback
 * when running in non-native test environments.
 */
export function useNetworkStatus(): NetworkStatusState {
  const [isConnected, setIsConnected] = useState<boolean>(true);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;

    try {
      // Lazy require prevents native NetInfo bridge errors in pure Node test runners
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const NetInfo = require('@react-native-community/netinfo').default;
      if (NetInfo && typeof NetInfo.addEventListener === 'function') {
        unsubscribe = NetInfo.addEventListener((state: { isConnected?: boolean | null; isInternetReachable?: boolean | null }) => {
          const connected = state.isConnected !== false && state.isInternetReachable !== false;
          setIsConnected(connected);
        });
      }
      if (NetInfo && typeof NetInfo.fetch === 'function') {
        void NetInfo.fetch().then((state: { isConnected?: boolean | null; isInternetReachable?: boolean | null }) => {
          const connected = state.isConnected !== false && state.isInternetReachable !== false;
          setIsConnected(connected);
        }).catch(() => {
          // Leave optimistic default true if fetch fails
        });
      }
    } catch {
      // Non-native runtime
    }

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  return {
    isConnected,
    isOffline: !isConnected,
  };
}

/**
 * Triggers a callback when the app returns to the `active` foreground state.
 */
export function useAppForegroundEffect(onForeground: () => void): void {
  useEffect(() => {
    let lastState: string = AppState.currentState ?? 'active';
    const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (lastState !== 'active' && nextState === 'active') {
        onForeground();
      }
      lastState = nextState;
    });

    return () => {
      subscription.remove();
    };
  }, [onForeground]);
}
