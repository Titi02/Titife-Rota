/**
 * Rota Mobile — TanStack Query Settings Hooks & State Management (Stage SET-2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md AR-32 & .agents/rules/mobile-architecture.md
 */

import { useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { useTheme, toThemePreference } from '../theme/ThemeContext';
import { appQueryClient, queryKeys } from '../state/queryClient';
import {
  ChangePasswordInput,
  RegisterDeviceInput,
  RegisterDeviceResponse,
  UpdateSettingsInput,
  UserSettings,
  applyOptimisticSettingsUpdate,
  changeAccountPassword,
  fetchUserSettings,
  registerDevice,
  unregisterDevice,
  updateUserSettings,
} from '../services/settingsApi';

export interface UseUserSettingsOptions {
  userId?: string | null;
  enabled?: boolean;
}

/**
 * User-scoped query hook for fetching and caching user settings.
 * Automatically synchronizes theme preference with ThemeContext.
 */
export function useUserSettings(options?: UseUserSettingsOptions) {
  const { user } = useAuth();
  const { syncFromSettings } = useTheme();
  const effectiveUserId = options?.userId !== undefined ? options.userId : user?.id ?? null;

  const query = useQuery<UserSettings>({
    queryKey: queryKeys.settings(effectiveUserId ?? ''),
    queryFn: async () => {
      if (!effectiveUserId) {
        throw new Error('No authenticated user ID available for settings query.');
      }
      const res = await fetchUserSettings();
      if (!res.success || !res.data) {
        throw res.error;
      }
      return res.data;
    },
    enabled: Boolean(effectiveUserId) && (options?.enabled ?? true),
    staleTime: 60 * 1000,
    gcTime: 15 * 60 * 1000,
  });

  // Sync theme with ThemeContext whenever fresh settings arrive from server
  useEffect(() => {
    if (query.data?.theme?.value) {
      syncFromSettings(query.data.theme.value);
    }
  }, [query.data?.theme?.value, syncFromSettings]);

  return query;
}

/**
 * Mutation hook for partially updating user settings with optimistic UI updates and rollback.
 */
export function useUpdateUserSettings(userIdOverride?: string | null) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const { setThemePreference } = useTheme();
  const effectiveUserId = userIdOverride !== undefined ? userIdOverride : user?.id ?? null;

  return useMutation<UserSettings, unknown, UpdateSettingsInput, { previous?: UserSettings }>({
    mutationFn: async (input: UpdateSettingsInput) => {
      const res = await updateUserSettings(input);
      if (!res.success || !res.data) {
        throw res.error;
      }
      return res.data;
    },

    onMutate: async (newInput: UpdateSettingsInput) => {
      if (!effectiveUserId) return {};

      const queryKey = queryKeys.settings(effectiveUserId);
      await queryClient.cancelQueries({ queryKey });

      const previous = queryClient.getQueryData<UserSettings>(queryKey);

      if (previous) {
        const optimistic = applyOptimisticSettingsUpdate(previous, newInput);
        queryClient.setQueryData<UserSettings>(queryKey, optimistic);
      }

      // Optimistically update theme if specified
      if (newInput.theme) {
        setThemePreference(toThemePreference(newInput.theme));
      }

      return { previous };
    },

    onError: (_err, _variables, context) => {
      if (effectiveUserId && context?.previous) {
        const queryKey = queryKeys.settings(effectiveUserId);
        queryClient.setQueryData<UserSettings>(queryKey, context.previous);

        // Roll back theme if previous existed
        if (context.previous.theme?.value) {
          setThemePreference(toThemePreference(context.previous.theme.value));
        }
      }
    },

    onSettled: () => {
      if (effectiveUserId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.settings(effectiveUserId) });
      }
    },
  });
}

/**
 * Mutation hook for changing account password and revoking other device sessions.
 */
export function useChangePassword() {
  return useMutation<void, unknown, ChangePasswordInput>({
    mutationFn: async (input: ChangePasswordInput) => {
      const res = await changeAccountPassword(input);
      if (!res.success) {
        throw res.error;
      }
    },
  });
}

/**
 * Mutation hook for registering a device push token.
 */
export function useRegisterDevice(userIdOverride?: string | null) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const effectiveUserId = userIdOverride !== undefined ? userIdOverride : user?.id ?? null;

  return useMutation<
    RegisterDeviceResponse,
    unknown,
    { deviceId: string; input: RegisterDeviceInput }
  >({
    mutationFn: async ({ deviceId, input }) => {
      const res = await registerDevice(deviceId, input);
      if (!res.success || !res.data) {
        throw res.error;
      }
      return res.data;
    },

    onSettled: () => {
      if (effectiveUserId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.devices(effectiveUserId) });
      }
    },
  });
}

/**
 * Mutation hook for unregistering a device.
 */
export function useUnregisterDevice(userIdOverride?: string | null) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const effectiveUserId = userIdOverride !== undefined ? userIdOverride : user?.id ?? null;

  return useMutation<void, unknown, string>({
    mutationFn: async (deviceId: string) => {
      const res = await unregisterDevice(deviceId);
      if (!res.success) {
        throw res.error;
      }
    },

    onSettled: () => {
      if (effectiveUserId) {
        queryClient.invalidateQueries({ queryKey: queryKeys.devices(effectiveUserId) });
      }
    },
  });
}

/**
 * Synchronizes user settings from server in background after sign in, session restore, or user switch.
 * Updates TanStack Query cache and ThemeContext, protecting against stale responses across user switches.
 */
export async function syncUserSettingsOnAuth(
  userId: string,
  syncFromSettings: (backendTheme: string) => void,
  currentUserIdGetter: () => string | null | undefined
): Promise<UserSettings | null> {
  if (!userId) return null;
  try {
    const data = await appQueryClient.fetchQuery<UserSettings>({
      queryKey: queryKeys.settings(userId),
      queryFn: async () => {
        const res = await fetchUserSettings();
        if (!res.success || !res.data) {
          throw res.error;
        }
        return res.data;
      },
      staleTime: 60 * 1000,
    });

    // Guard against stale responses if active user changed while request was in-flight
    if (currentUserIdGetter() === userId && data?.theme?.value) {
      syncFromSettings(data.theme.value);
    }
    return data;
  } catch {
    // Offline or network error: gracefully fall back to local SecureStore preference
    return null;
  }
}

