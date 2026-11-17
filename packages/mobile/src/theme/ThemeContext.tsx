/**
 * Rota Design System — Theme Provider & Hook (Light / Dark / System)
 * Authority: docs/ROTA_DESIGN_SYSTEM.md Section 3.3 & PRD FR-137
 */

import React, {
  createContext,
  useContext,
  useState,
  useMemo,
  useEffect,
  useRef,
  useCallback,
  ReactNode,
} from 'react';
import { useColorScheme } from 'react-native';
import { lightTheme, darkTheme, ThemeTokens } from './colors';
import { getSecureKeyValueDriver } from '../services/sessionStorage';

export type ThemePreference = 'light' | 'dark' | 'system';

export const THEME_STORAGE_KEY_PREFIX = 'rota.theme.user.';
export const THEME_STORAGE_GUEST_KEY = 'rota.theme.guest';

export function toBackendTheme(pref: ThemePreference): 'LIGHT' | 'DARK' | 'SYSTEM' {
  switch (pref) {
    case 'light':
      return 'LIGHT';
    case 'dark':
      return 'DARK';
    case 'system':
    default:
      return 'SYSTEM';
  }
}

export function toThemePreference(val: unknown): ThemePreference {
  if (typeof val === 'string') {
    const lower = val.toLowerCase();
    if (lower === 'light' || lower === 'dark' || lower === 'system') {
      return lower as ThemePreference;
    }
  }
  return 'system';
}

export async function loadStoredThemePreference(
  userId?: string | null
): Promise<ThemePreference | null> {
  try {
    const driver = getSecureKeyValueDriver();
    const key = userId ? `${THEME_STORAGE_KEY_PREFIX}${userId}` : THEME_STORAGE_GUEST_KEY;
    const val = await driver.getItem(key);
    if (val === 'light' || val === 'dark' || val === 'system') {
      return val;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveStoredThemePreference(
  pref: ThemePreference,
  userId?: string | null
): Promise<void> {
  try {
    const driver = getSecureKeyValueDriver();
    const key = userId ? `${THEME_STORAGE_KEY_PREFIX}${userId}` : THEME_STORAGE_GUEST_KEY;
    await driver.setItem(key, pref);
  } catch {
    // Safe silent fallback if storage write fails
  }
}

export async function clearStoredThemePreference(
  userId?: string | null
): Promise<void> {
  try {
    const driver = getSecureKeyValueDriver();
    const key = userId ? `${THEME_STORAGE_KEY_PREFIX}${userId}` : THEME_STORAGE_GUEST_KEY;
    await driver.deleteItem(key);
  } catch {
    // Safe silent fallback
  }
}

export interface ThemeContextValue {
  themePreference: ThemePreference;
  setThemePreference: (pref: ThemePreference) => void;
  resolvedMode: 'light' | 'dark';
  isDark: boolean;
  theme: ThemeTokens;
  activeUserId: string | null;
  setActiveUserId: (userId: string | null) => void;
  syncFromSettings: (backendTheme: 'LIGHT' | 'DARK' | 'SYSTEM' | string) => void;
}

const defaultThemeContext: ThemeContextValue = {
  themePreference: 'system',
  setThemePreference: () => {},
  resolvedMode: 'light',
  isDark: false,
  theme: lightTheme,
  activeUserId: null,
  setActiveUserId: () => {},
  syncFromSettings: () => {},
};

const ThemeContext = createContext<ThemeContextValue>(defaultThemeContext);

export function resolveThemeMode(
  preference: ThemePreference,
  systemScheme: 'light' | 'dark' | null | undefined
): 'light' | 'dark' {
  if (preference === 'light' || preference === 'dark') {
    return preference;
  }
  return systemScheme === 'dark' ? 'dark' : 'light';
}

export function getThemeForMode(mode: 'light' | 'dark'): ThemeTokens {
  return mode === 'dark' ? darkTheme : lightTheme;
}

export interface ThemeProviderProps {
  children: ReactNode;
  initialPreference?: ThemePreference;
}

export const ThemeProvider: React.FC<ThemeProviderProps> = ({
  children,
  initialPreference = 'system',
}) => {
  const systemScheme = useColorScheme();
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(initialPreference);
  const [activeUserId, setActiveUserIdState] = useState<string | null>(null);
  const activeUserIdRef = useRef<string | null>(null);
  activeUserIdRef.current = activeUserId;

  // Hydrate stored theme preference on initial mount
  useEffect(() => {
    let isMounted = true;
    loadStoredThemePreference(activeUserIdRef.current).then((stored) => {
      if (isMounted && stored) {
        setThemePreferenceState(stored);
      }
    });
    return () => {
      isMounted = false;
    };
  }, []);

  const setActiveUserId = useCallback((userId: string | null) => {
    setActiveUserIdState(userId);
    activeUserIdRef.current = userId;

    if (!userId) {
      // User logged out: reset to system theme so previous user's preference never leaks
      setThemePreferenceState('system');
      return;
    }

    // Hydrate stored preference for this specific user
    loadStoredThemePreference(userId).then((stored) => {
      if (activeUserIdRef.current === userId) {
        if (stored) {
          setThemePreferenceState(stored);
        } else {
          setThemePreferenceState('system');
        }
      }
    });
  }, []);

  const setThemePreference = useCallback((pref: ThemePreference) => {
    setThemePreferenceState(pref);
    saveStoredThemePreference(pref, activeUserIdRef.current).catch(() => {});
  }, []);

  const syncFromSettings = useCallback((backendTheme: 'LIGHT' | 'DARK' | 'SYSTEM' | string) => {
    const pref = toThemePreference(backendTheme);
    setThemePreferenceState(pref);
    saveStoredThemePreference(pref, activeUserIdRef.current).catch(() => {});
  }, []);

  const value = useMemo<ThemeContextValue>(() => {
    const resolvedMode = resolveThemeMode(themePreference, systemScheme);
    return {
      themePreference,
      setThemePreference,
      resolvedMode,
      isDark: resolvedMode === 'dark',
      theme: getThemeForMode(resolvedMode),
      activeUserId,
      setActiveUserId,
      syncFromSettings,
    };
  }, [themePreference, systemScheme, activeUserId, setActiveUserId, setThemePreference, syncFromSettings]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

