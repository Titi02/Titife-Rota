/**
 * Rota Mobile — User Settings, Devices & Account API Client (Stage SET-2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 (FR-128 to FR-139), Section 10.2, 10.4 & Section 11.2
 */

import { ApiClientResult, StructuredApiError, apiRequest } from './apiClient';
import { strings } from '../strings/en';
import { appQueryClient, queryKeys } from '../state/queryClient';

export interface TimestampedSetting<T> {
  value: T;
  updatedAt: string; // ISO 8601 UTC timestamp
}

export interface QuietHoursSettings {
  enabled: boolean;
  start: string; // HH:mm format
  end: string;   // HH:mm format
  updatedAt: string; // ISO 8601 UTC timestamp
}

export interface NotificationCategorySetting {
  enabled: boolean;
  updatedAt: string; // ISO 8601 UTC timestamp
}

export interface NotificationSettings {
  shifts: NotificationCategorySetting;
  swaps: NotificationCategorySetting;
  billing: NotificationCategorySetting;
}

export interface UserSettings {
  timeZone: TimestampedSetting<string>;
  language: TimestampedSetting<string>;
  theme: TimestampedSetting<'LIGHT' | 'DARK' | 'SYSTEM'>;
  quietHours: QuietHoursSettings;
  notify: NotificationSettings;
}

export interface UpdateSettingsInput {
  timeZone?: string;
  language?: 'en';
  theme?: 'LIGHT' | 'DARK' | 'SYSTEM';
  quietHours?: {
    enabled?: boolean;
    start?: string; // HH:mm
    end?: string;   // HH:mm
  };
  notify?: {
    shifts?: boolean;
    swaps?: boolean;
    billing?: boolean;
  };
}

export interface RegisterDeviceInput {
  expoPushToken?: string | null;
  platform: 'ios' | 'android' | 'web';
  appVersion: string;
}

export interface RegisterDeviceResponse {
  deviceId: string;
}

export interface ChangePasswordInput {
  currentPassword?: string;
  newPassword: string;
}

/**
 * Validates whether a given string is a valid IANA time zone identifier.
 */
export function isValidIanaTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string' || tz.trim().length === 0) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz.trim() });
    return true;
  } catch {
    return false;
  }
}

export const COMMON_TIME_ZONES: readonly string[] = [
  'UTC',
  'Africa/Cairo',
  'Africa/Johannesburg',
  'Africa/Lagos',
  'Africa/Nairobi',
  'America/Anchorage',
  'America/Bogota',
  'America/Buenos_Aires',
  'America/Chicago',
  'America/Denver',
  'America/Halifax',
  'America/Los_Angeles',
  'America/Mexico_City',
  'America/New_York',
  'America/Phoenix',
  'America/Santiago',
  'America/Sao_Paulo',
  'America/Toronto',
  'America/Vancouver',
  'Asia/Bangkok',
  'Asia/Dubai',
  'Asia/Hong_Kong',
  'Asia/Jakarta',
  'Asia/Jerusalem',
  'Asia/Kolkata',
  'Asia/Manila',
  'Asia/Seoul',
  'Asia/Shanghai',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Melbourne',
  'Australia/Perth',
  'Australia/Sydney',
  'Europe/Amsterdam',
  'Europe/Berlin',
  'Europe/Dublin',
  'Europe/Lisbon',
  'Europe/London',
  'Europe/Madrid',
  'Europe/Paris',
  'Europe/Rome',
  'Europe/Stockholm',
  'Europe/Warsaw',
  'Pacific/Auckland',
  'Pacific/Honolulu',
] as const;

export function getAvailableTimeZones(): string[] {
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.supportedValuesOf === 'function') {
      const zones = Intl.supportedValuesOf('timeZone');
      if (Array.isArray(zones) && zones.length > 0) {
        return zones.includes('UTC') ? zones : ['UTC', ...zones];
      }
    }
  } catch {
    // Fallback to COMMON_TIME_ZONES
  }
  return [...COMMON_TIME_ZONES];
}

/**
 * Creates default fallback user settings matching server defaults.
 */
export function createDefaultUserSettings(): UserSettings {
  const now = new Date().toISOString();
  return {
    timeZone: { value: 'UTC', updatedAt: now },
    language: { value: 'en', updatedAt: now },
    theme: { value: 'SYSTEM', updatedAt: now },
    quietHours: {
      enabled: false,
      start: '22:00',
      end: '07:00',
      updatedAt: now,
    },
    notify: {
      shifts: { enabled: true, updatedAt: now },
      swaps: { enabled: true, updatedAt: now },
      billing: { enabled: true, updatedAt: now },
    },
  };
}

/**
 * Maps raw backend JSON into strongly-typed UserSettings with robust fallback defaults.
 */
export function normalizeUserSettings(raw: unknown): UserSettings {
  const defaults = createDefaultUserSettings();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }
  const obj = raw as Record<string, any>;

  const themeValue =
    obj.theme?.value === 'LIGHT' || obj.theme?.value === 'DARK' || obj.theme?.value === 'SYSTEM'
      ? obj.theme.value
      : defaults.theme.value;

  const timeRegex = /^([01]\d|2[0-3]):[0-5]\d$/;
  const startVal =
    typeof obj.quietHours?.start === 'string' && timeRegex.test(obj.quietHours.start)
      ? obj.quietHours.start
      : defaults.quietHours.start;
  const endVal =
    typeof obj.quietHours?.end === 'string' && timeRegex.test(obj.quietHours.end)
      ? obj.quietHours.end
      : defaults.quietHours.end;

  return {
    timeZone: {
      value: typeof obj.timeZone?.value === 'string' && obj.timeZone.value.trim()
        ? obj.timeZone.value.trim()
        : defaults.timeZone.value,
      updatedAt: typeof obj.timeZone?.updatedAt === 'string'
        ? obj.timeZone.updatedAt
        : defaults.timeZone.updatedAt,
    },
    language: {
      value: obj.language?.value === 'en' ? 'en' : defaults.language.value,
      updatedAt: typeof obj.language?.updatedAt === 'string'
        ? obj.language.updatedAt
        : defaults.language.updatedAt,
    },
    theme: {
      value: themeValue,
      updatedAt: typeof obj.theme?.updatedAt === 'string'
        ? obj.theme.updatedAt
        : defaults.theme.updatedAt,
    },
    quietHours: {
      enabled: typeof obj.quietHours?.enabled === 'boolean'
        ? obj.quietHours.enabled
        : defaults.quietHours.enabled,
      start: startVal,
      end: endVal,
      updatedAt: typeof obj.quietHours?.updatedAt === 'string'
        ? obj.quietHours.updatedAt
        : defaults.quietHours.updatedAt,
    },
    notify: {
      shifts: {
        enabled: typeof obj.notify?.shifts?.enabled === 'boolean'
          ? obj.notify.shifts.enabled
          : defaults.notify.shifts.enabled,
        updatedAt: typeof obj.notify?.shifts?.updatedAt === 'string'
          ? obj.notify.shifts.updatedAt
          : defaults.notify.shifts.updatedAt,
      },
      swaps: {
        enabled: typeof obj.notify?.swaps?.enabled === 'boolean'
          ? obj.notify.swaps.enabled
          : defaults.notify.swaps.enabled,
        updatedAt: typeof obj.notify?.swaps?.updatedAt === 'string'
          ? obj.notify.swaps.updatedAt
          : defaults.notify.swaps.updatedAt,
      },
      billing: {
        enabled: typeof obj.notify?.billing?.enabled === 'boolean'
          ? obj.notify.billing.enabled
          : defaults.notify.billing.enabled,
        updatedAt: typeof obj.notify?.billing?.updatedAt === 'string'
          ? obj.notify.billing.updatedAt
          : defaults.notify.billing.updatedAt,
      },
    },
  };
}

/**
 * Pure helper to apply optimistic settings updates to cached UserSettings state.
 */
export function applyOptimisticSettingsUpdate(
  current: UserSettings,
  update: UpdateSettingsInput
): UserSettings {
  const now = new Date().toISOString();
  return {
    timeZone: update.timeZone !== undefined
      ? { value: update.timeZone, updatedAt: now }
      : current.timeZone,
    language: update.language !== undefined
      ? { value: update.language, updatedAt: now }
      : current.language,
    theme: update.theme !== undefined
      ? { value: update.theme, updatedAt: now }
      : current.theme,
    quietHours: {
      enabled: update.quietHours?.enabled ?? current.quietHours.enabled,
      start: update.quietHours?.start ?? current.quietHours.start,
      end: update.quietHours?.end ?? current.quietHours.end,
      updatedAt: update.quietHours !== undefined ? now : current.quietHours.updatedAt,
    },
    notify: {
      shifts: update.notify?.shifts !== undefined
        ? { enabled: update.notify.shifts, updatedAt: now }
        : current.notify.shifts,
      swaps: update.notify?.swaps !== undefined
        ? { enabled: update.notify.swaps, updatedAt: now }
        : current.notify.swaps,
      billing: update.notify?.billing !== undefined
        ? { enabled: update.notify.billing, updatedAt: now }
        : current.notify.billing,
    },
  };
}

/**
 * Formats canonical settings API errors into user-friendly localized messages.
 */
export function formatSettingsApiErrorMessage(error: unknown): string {
  if (!error || typeof error !== 'object') {
    return strings.settings.errors.unexpected;
  }

  const err = error as Partial<StructuredApiError>;
  switch (err.code) {
    case 'INVALID_TIME_ZONE':
      return strings.settings.errors.invalidTimeZone;
    case 'QUIET_HOURS_INVALID':
      return strings.settings.errors.quietHoursInvalid;
    case 'INVALID_PUSH_TOKEN':
      return strings.settings.errors.invalidPushToken;
    case 'DEVICE_NOT_FOUND':
      return strings.settings.errors.deviceNotFound;
    case 'INVALID_CREDENTIALS':
      return strings.settings.errors.invalidCredentials;
    case 'NETWORK_ERROR':
      return strings.settings.errors.networkError;
    case 'RATE_LIMITED':
    case 'TOO_MANY_REQUESTS':
      if (typeof err.retryAfterSeconds === 'number' && err.retryAfterSeconds > 0) {
        return `Too many requests. Please wait ${err.retryAfterSeconds} seconds.`;
      }
      return strings.settings.errors.rateLimited;
    case 'VALIDATION_ERROR':
      return err.message || strings.settings.errors.saveFailed;
    default:
      return err.message || strings.settings.errors.unexpected;
  }
}

/**
 * 1. GET /v1/me/settings
 * Retrieves user settings with per-setting updatedAt timestamps.
 */
export async function fetchUserSettings(): Promise<ApiClientResult<UserSettings>> {
  const res = await apiRequest<unknown>('/v1/me/settings', {
    method: 'GET',
    auth: true,
  });

  if (!res.success || !res.data) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'SETTINGS_LOAD_FAILED',
        message: strings.settings.errors.loadFailed,
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeUserSettings(res.data),
  };
}

/**
 * 2. PATCH /v1/me/settings
 * Partially updates user settings.
 */
export async function updateUserSettings(
  input: UpdateSettingsInput
): Promise<ApiClientResult<UserSettings>> {
  const res = await apiRequest<unknown>('/v1/me/settings', {
    method: 'PATCH',
    auth: true,
    body: input,
  });

  if (!res.success || !res.data) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'SETTINGS_UPDATE_FAILED',
        message: strings.settings.errors.saveFailed,
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: normalizeUserSettings(res.data),
  };
}

/**
 * 3. PUT /v1/me/devices/:deviceId
 * Registers or updates a device push token.
 */
export async function registerDevice(
  deviceId: string,
  input: RegisterDeviceInput
): Promise<ApiClientResult<RegisterDeviceResponse>> {
  if (!deviceId || !deviceId.trim()) {
    return {
      success: false,
      error: {
        code: 'INVALID_DEVICE_ID',
        message: 'A valid device ID is required.',
        isUnavailable: false,
      },
    };
  }

  const path = `/v1/me/devices/${encodeURIComponent(deviceId.trim())}`;
  const res = await apiRequest<RegisterDeviceResponse>(path, {
    method: 'PUT',
    auth: true,
    body: input,
  });

  if (!res.success || !res.data) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'DEVICE_REGISTRATION_FAILED',
        message: strings.settings.errors.unexpected,
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
    data: res.data,
  };
}

/**
 * 4. DELETE /v1/me/devices/:deviceId
 * Unregisters a device from receiving push notifications.
 */
export async function unregisterDevice(deviceId: string): Promise<ApiClientResult<void>> {
  if (!deviceId || !deviceId.trim()) {
    return {
      success: false,
      error: {
        code: 'INVALID_DEVICE_ID',
        message: 'A valid device ID is required.',
        isUnavailable: false,
      },
    };
  }

  const path = `/v1/me/devices/${encodeURIComponent(deviceId.trim())}`;
  const res = await apiRequest<void>(path, {
    method: 'DELETE',
    auth: true,
  });

  if (!res.success) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'DEVICE_UNREGISTRATION_FAILED',
        message: strings.settings.errors.unexpected,
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
  };
}

/**
 * 5. POST /v1/me/password
 * Changes the authenticated user's password and revokes other sessions.
 */
export async function changeAccountPassword(
  input: ChangePasswordInput
): Promise<ApiClientResult<void>> {
  const res = await apiRequest<void>('/v1/me/password', {
    method: 'POST',
    auth: true,
    body: input,
  });

  if (!res.success) {
    return {
      success: false,
      status: res.status,
      error: res.error ?? {
        code: 'PASSWORD_CHANGE_FAILED',
        message: strings.settings.errors.unexpected,
        status: res.status,
        isUnavailable: false,
      },
    };
  }

  return {
    success: true,
    status: res.status,
  };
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

