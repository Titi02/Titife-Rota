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
  const { user, syncUserTimeZone } = useAuth();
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

  // Sync theme and timezone with app contexts whenever fresh settings arrive from server
  useEffect(() => {
    if (query.data?.theme?.value) {
      syncFromSettings(query.data.theme.value);
    }
    if (query.data?.timeZone?.value) {
      syncUserTimeZone?.(query.data.timeZone.value);
    }
  }, [query.data?.theme?.value, query.data?.timeZone?.value, syncFromSettings, syncUserTimeZone]);

  return query;
}

/**
 * Mutation hook for partially updating user settings with optimistic UI updates and rollback.
 */
export function useUpdateUserSettings(userIdOverride?: string | null) {
  const queryClient = useQueryClient();
  const { user, syncUserTimeZone } = useAuth();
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

      // Optimistically update theme and timezone if specified
      if (newInput.theme) {
        setThemePreference(toThemePreference(newInput.theme));
      }
      if (newInput.timeZone) {
        syncUserTimeZone?.(newInput.timeZone);
      }

      return { previous };
    },

    onError: (_err, _variables, context) => {
      if (effectiveUserId && context?.previous) {
        const queryKey = queryKeys.settings(effectiveUserId);
        queryClient.setQueryData<UserSettings>(queryKey, context.previous);

        // Roll back theme and timezone if previous existed
        if (context.previous.theme?.value) {
          setThemePreference(toThemePreference(context.previous.theme.value));
        }
        if (context.previous.timeZone?.value) {
          syncUserTimeZone?.(context.previous.timeZone.value);
        }
      }
    },

    onSuccess: (updated) => {
      if (updated?.timeZone?.value) {
        syncUserTimeZone?.(updated.timeZone.value);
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

// Re-export syncUserSettingsOnAuth from settingsApi to eliminate circular dependency
// with AuthContext while maintaining 100% backward compatibility for callers and tests.
export { syncUserSettingsOnAuth } from '../services/settingsApi';

