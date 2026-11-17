/**
 * Rota Mobile — Settings API, State Management & Theme Tests (Stage SET-2)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9, Section 10.2, 10.4, 11.2 & Section 12
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  registerSessionRefreshDelegate,
  resetRefreshMutexForTests,
} from '../services/apiClient';
import {
  ChangePasswordInput,
  RegisterDeviceInput,
  UpdateSettingsInput,
  UserSettings,
  applyOptimisticSettingsUpdate,
  changeAccountPassword,
  createDefaultUserSettings,
  fetchUserSettings,
  formatSettingsApiErrorMessage,
  normalizeUserSettings,
  registerDevice,
  unregisterDevice,
  updateUserSettings,
} from '../services/settingsApi';
import {
  clearStoredThemePreference,
  loadStoredThemePreference,
  resolveThemeMode,
  saveStoredThemePreference,
  toBackendTheme,
  toThemePreference,
} from '../theme/ThemeContext';
import {
  createInMemorySecureDriver,
  setSecureStoreDriver,
} from '../services/sessionStorage';
import { createAppQueryClient, queryKeys } from '../state/queryClient';
import { strings } from '../strings/en';

function createJsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {}
): Response {
  const normalizedHeaders = new Headers({
    'content-type': 'application/json',
    ...headers,
  });
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: normalizedHeaders,
  });
}

function makeMockUserSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  const defaults = createDefaultUserSettings();
  return {
    ...defaults,
    ...overrides,
  };
}

describe('Stage SET-2: Mobile Settings API, State & Theme Integration', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const mockAccessToken = 'test-access-token-123';
  const mockRefreshToken = 'test-refresh-token-456';
  const mockDeviceId = 'device-uuid-test-999';

  beforeEach(() => {
    vi.restoreAllMocks();
    resetRefreshMutexForTests();
    setSecureStoreDriver(createInMemorySecureDriver());

    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    registerSessionRefreshDelegate({
      getAccessToken: () => mockAccessToken,
      getRefreshToken: () => mockRefreshToken,
      getDeviceId: async () => mockDeviceId,
      onTokensRefreshed: vi.fn(),
      onSessionInvalidated: vi.fn(),
    });
  });

  afterEach(() => {
    resetRefreshMutexForTests();
    setSecureStoreDriver(null);
    vi.restoreAllMocks();
  });

  describe('1. API Request Formation & Bearer Authentication', () => {
    it('sends GET /v1/me/settings with Bearer token and parses canonical response', async () => {
      const serverPayload = {
        timeZone: { value: 'Europe/London', updatedAt: '2026-11-13T10:00:00.000Z' },
        language: { value: 'en', updatedAt: '2026-11-13T10:00:00.000Z' },
        theme: { value: 'DARK', updatedAt: '2026-11-13T10:00:00.000Z' },
        quietHours: {
          enabled: true,
          start: '23:00',
          end: '07:30',
          updatedAt: '2026-11-13T10:00:00.000Z',
        },
        notify: {
          shifts: { enabled: true, updatedAt: '2026-11-13T10:00:00.000Z' },
          swaps: { enabled: false, updatedAt: '2026-11-13T10:00:00.000Z' },
          billing: { enabled: true, updatedAt: '2026-11-13T10:00:00.000Z' },
        },
      };

      fetchMock.mockResolvedValueOnce(createJsonResponse(200, serverPayload));

      const res = await fetchUserSettings();

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, req] = fetchMock.mock.calls[0];
      expect(url).toContain('/v1/me/settings');
      expect(req.method).toBe('GET');
      expect(req.headers['Authorization']).toBe(`Bearer ${mockAccessToken}`);
      expect(req.headers['Accept']).toBe('application/json');

      expect(res.success).toBe(true);
      expect(res.data?.timeZone.value).toBe('Europe/London');
      expect(res.data?.theme.value).toBe('DARK');
      expect(res.data?.quietHours.enabled).toBe(true);
      expect(res.data?.quietHours.start).toBe('23:00');
      expect(res.data?.quietHours.end).toBe('07:30');
      expect(res.data?.notify.swaps.enabled).toBe(false);
    });

    it('sends PATCH /v1/me/settings with partial payload and Bearer token', async () => {
      const updatePayload: UpdateSettingsInput = {
        timeZone: 'America/New_York',
        theme: 'LIGHT',
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '06:00',
        },
      };

      const serverUpdatedResponse = {
        timeZone: { value: 'America/New_York', updatedAt: '2026-11-13T10:05:00.000Z' },
        language: { value: 'en', updatedAt: '2026-11-13T10:00:00.000Z' },
        theme: { value: 'LIGHT', updatedAt: '2026-11-13T10:05:00.000Z' },
        quietHours: {
          enabled: true,
          start: '22:00',
          end: '06:00',
          updatedAt: '2026-11-13T10:05:00.000Z',
        },
        notify: {
          shifts: { enabled: true, updatedAt: '2026-11-13T10:00:00.000Z' },
          swaps: { enabled: true, updatedAt: '2026-11-13T10:00:00.000Z' },
          billing: { enabled: true, updatedAt: '2026-11-13T10:00:00.000Z' },
        },
      };

      fetchMock.mockResolvedValueOnce(createJsonResponse(200, serverUpdatedResponse));

      const res = await updateUserSettings(updatePayload);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, req] = fetchMock.mock.calls[0];
      expect(url).toContain('/v1/me/settings');
      expect(req.method).toBe('PATCH');
      expect(req.headers['Authorization']).toBe(`Bearer ${mockAccessToken}`);
      expect(JSON.parse(req.body)).toEqual(updatePayload);

      expect(res.success).toBe(true);
      expect(res.data?.timeZone.value).toBe('America/New_York');
      expect(res.data?.theme.value).toBe('LIGHT');
      expect(res.data?.quietHours.start).toBe('22:00');
    });

    it('omits Authorization header when session delegate returns null', async () => {
      registerSessionRefreshDelegate({
        getAccessToken: () => null,
        getRefreshToken: () => null,
        getDeviceId: async () => mockDeviceId,
        onTokensRefreshed: vi.fn(),
        onSessionInvalidated: vi.fn(),
      });

      fetchMock.mockResolvedValueOnce(
        createJsonResponse(401, { error: 'UNAUTHORIZED', message: 'Authentication required' })
      );

      const res = await fetchUserSettings();

      const [, req] = fetchMock.mock.calls[0];
      expect(req.headers['Authorization']).toBeUndefined();
      expect(res.success).toBe(false);
      expect(res.status).toBe(401);
    });
  });

  describe('2. Response Normalization & Fallbacks', () => {
    it('normalizes empty or null responses into valid defaults', () => {
      const normalized = normalizeUserSettings(null);
      expect(normalized.timeZone.value).toBe('UTC');
      expect(normalized.language.value).toBe('en');
      expect(normalized.theme.value).toBe('SYSTEM');
      expect(normalized.quietHours.enabled).toBe(false);
      expect(normalized.quietHours.start).toBe('22:00');
      expect(normalized.quietHours.end).toBe('07:00');
      expect(normalized.notify.shifts.enabled).toBe(true);
      expect(normalized.notify.swaps.enabled).toBe(true);
      expect(normalized.notify.billing.enabled).toBe(true);
    });

    it('sanitizes invalid theme values to SYSTEM fallback', () => {
      const normalized = normalizeUserSettings({
        theme: { value: 'UNKNOWN_THEME' },
      });
      expect(normalized.theme.value).toBe('SYSTEM');
    });

    it('sanitizes invalid quiet hours time strings to standard defaults', () => {
      const normalized = normalizeUserSettings({
        quietHours: {
          start: '99:99',
          end: 'invalid',
        },
      });
      expect(normalized.quietHours.start).toBe('22:00');
      expect(normalized.quietHours.end).toBe('07:00');
    });
  });

  describe('3. User-Specific Query Cache Isolation', () => {
    it('generates distinct query keys per user ID', () => {
      expect(queryKeys.settings('user-alice')).toEqual(['settings', 'user-alice']);
      expect(queryKeys.settings('user-bob')).toEqual(['settings', 'user-bob']);
      expect(queryKeys.devices('user-alice')).toEqual(['devices', 'user-alice']);
    });

    it('prevents user A settings from colliding with or mutating user B settings', () => {
      const queryClient = createAppQueryClient();

      const aliceSettings = makeMockUserSettings({
        theme: { value: 'DARK', updatedAt: '2026-11-13T10:00:00.000Z' },
        timeZone: { value: 'Europe/Paris', updatedAt: '2026-11-13T10:00:00.000Z' },
      });

      const bobSettings = makeMockUserSettings({
        theme: { value: 'LIGHT', updatedAt: '2026-11-13T10:00:00.000Z' },
        timeZone: { value: 'America/Chicago', updatedAt: '2026-11-13T10:00:00.000Z' },
      });

      queryClient.setQueryData(queryKeys.settings('user-alice'), aliceSettings);
      queryClient.setQueryData(queryKeys.settings('user-bob'), bobSettings);

      // Verify complete isolation
      expect(queryClient.getQueryData<UserSettings>(queryKeys.settings('user-alice'))?.theme.value).toBe('DARK');
      expect(queryClient.getQueryData<UserSettings>(queryKeys.settings('user-bob'))?.theme.value).toBe('LIGHT');

      // Update Alice's cache
      queryClient.setQueryData<UserSettings>(queryKeys.settings('user-alice'), (prev) =>
        prev ? { ...prev, theme: { value: 'SYSTEM', updatedAt: '2026-11-13T10:10:00.000Z' } } : prev
      );

      // Bob's cache remains untouched
      expect(queryClient.getQueryData<UserSettings>(queryKeys.settings('user-alice'))?.theme.value).toBe('SYSTEM');
      expect(queryClient.getQueryData<UserSettings>(queryKeys.settings('user-bob'))?.theme.value).toBe('LIGHT');
    });

    it('clears all cached settings on logout / appQueryClient.clear()', () => {
      const queryClient = createAppQueryClient();
      queryClient.setQueryData(queryKeys.settings('user-alice'), makeMockUserSettings());

      expect(queryClient.getQueryData(queryKeys.settings('user-alice'))).toBeDefined();

      queryClient.clear();

      expect(queryClient.getQueryData(queryKeys.settings('user-alice'))).toBeUndefined();
    });
  });

  describe('4. Optimistic Updates & Rollback Helper', () => {
    it('applies partial optimistic updates and sets independent timestamps', () => {
      const base = makeMockUserSettings({
        timeZone: { value: 'UTC', updatedAt: '2026-11-13T09:00:00.000Z' },
        theme: { value: 'LIGHT', updatedAt: '2026-11-13T09:00:00.000Z' },
      });

      const updated = applyOptimisticSettingsUpdate(base, {
        theme: 'DARK',
      });

      // Modified field is updated
      expect(updated.theme.value).toBe('DARK');
      expect(new Date(updated.theme.updatedAt).getTime()).toBeGreaterThan(
        new Date(base.theme.updatedAt).getTime()
      );

      // Untouched fields retain their prior state and timestamps
      expect(updated.timeZone.value).toBe('UTC');
      expect(updated.timeZone.updatedAt).toBe(base.timeZone.updatedAt);
      expect(updated.quietHours.enabled).toBe(base.quietHours.enabled);
    });

    it('rolls back to previous snapshot on mutation failure', () => {
      const queryClient = createAppQueryClient();
      const initial = makeMockUserSettings({
        timeZone: { value: 'UTC', updatedAt: '2026-11-13T09:00:00.000Z' },
      });

      const key = queryKeys.settings('user-1');
      queryClient.setQueryData(key, initial);

      // Simulate onMutate: snapshot and apply optimistic update
      const snapshot = queryClient.getQueryData<UserSettings>(key);
      const optimistic = applyOptimisticSettingsUpdate(snapshot!, { timeZone: 'Asia/Tokyo' });
      queryClient.setQueryData(key, optimistic);

      expect(queryClient.getQueryData<UserSettings>(key)?.timeZone.value).toBe('Asia/Tokyo');

      // Simulate onError: rollback to snapshot
      queryClient.setQueryData(key, snapshot);

      expect(queryClient.getQueryData<UserSettings>(key)?.timeZone.value).toBe('UTC');
    });
  });

  describe('5. Theme Persistence, SYSTEM Behavior & User Isolation', () => {
    it('converts between client ThemePreference and backend enum correctly', () => {
      expect(toBackendTheme('light')).toBe('LIGHT');
      expect(toBackendTheme('dark')).toBe('DARK');
      expect(toBackendTheme('system')).toBe('SYSTEM');

      expect(toThemePreference('LIGHT')).toBe('light');
      expect(toThemePreference('DARK')).toBe('dark');
      expect(toThemePreference('SYSTEM')).toBe('system');
      expect(toThemePreference('unknown')).toBe('system');
    });

    it('persists theme preference per user and prevents cross-user leakage', async () => {
      // User Alice prefers dark
      await saveStoredThemePreference('dark', 'user-alice');
      // User Bob prefers light
      await saveStoredThemePreference('light', 'user-bob');

      expect(await loadStoredThemePreference('user-alice')).toBe('dark');
      expect(await loadStoredThemePreference('user-bob')).toBe('light');

      // New user Carol has no saved preference (defaults to null -> system)
      expect(await loadStoredThemePreference('user-carol')).toBeNull();

      // Clear Alice's preference
      await clearStoredThemePreference('user-alice');
      expect(await loadStoredThemePreference('user-alice')).toBeNull();
      // Bob's preference is preserved
      expect(await loadStoredThemePreference('user-bob')).toBe('light');
    });

    it('resolves SYSTEM theme reactively based on device colorScheme', () => {
      expect(resolveThemeMode('system', 'dark')).toBe('dark');
      expect(resolveThemeMode('system', 'light')).toBe('light');
      expect(resolveThemeMode('system', null)).toBe('light');
      expect(resolveThemeMode('system', undefined)).toBe('light');

      // Explicit light or dark overrides systemScheme
      expect(resolveThemeMode('light', 'dark')).toBe('light');
      expect(resolveThemeMode('dark', 'light')).toBe('dark');
    });
  });

  describe('6. Canonical Error Code Mapping', () => {
    it('maps INVALID_TIME_ZONE to localized error message', () => {
      const msg = formatSettingsApiErrorMessage({ code: 'INVALID_TIME_ZONE' });
      expect(msg).toBe(strings.settings.errors.invalidTimeZone);
    });

    it('maps QUIET_HOURS_INVALID to localized error message', () => {
      const msg = formatSettingsApiErrorMessage({ code: 'QUIET_HOURS_INVALID' });
      expect(msg).toBe(strings.settings.errors.quietHoursInvalid);
    });

    it('maps INVALID_PUSH_TOKEN to localized error message', () => {
      const msg = formatSettingsApiErrorMessage({ code: 'INVALID_PUSH_TOKEN' });
      expect(msg).toBe(strings.settings.errors.invalidPushToken);
    });

    it('maps DEVICE_NOT_FOUND to localized error message', () => {
      const msg = formatSettingsApiErrorMessage({ code: 'DEVICE_NOT_FOUND' });
      expect(msg).toBe(strings.settings.errors.deviceNotFound);
    });

    it('maps INVALID_CREDENTIALS to localized error message', () => {
      const msg = formatSettingsApiErrorMessage({ code: 'INVALID_CREDENTIALS' });
      expect(msg).toBe(strings.settings.errors.invalidCredentials);
    });

    it('maps RATE_LIMITED with retryAfterSeconds to specific delay message', () => {
      const msg = formatSettingsApiErrorMessage({ code: 'RATE_LIMITED', retryAfterSeconds: 45 });
      expect(msg).toBe('Too many requests. Please wait 45 seconds.');
    });

    it('maps NETWORK_ERROR to localized offline/network message', () => {
      const msg = formatSettingsApiErrorMessage({ code: 'NETWORK_ERROR' });
      expect(msg).toBe(strings.settings.errors.networkError);
    });
  });

  describe('7. Password & Device Management API Contracts', () => {
    it('registerDevice sends PUT /v1/me/devices/:deviceId with payload', async () => {
      const deviceId = 'phone-device-uuid-1';
      const input: RegisterDeviceInput = {
        expoPushToken: 'ExponentPushToken[mock-token-xyz]',
        platform: 'android',
        appVersion: '1.2.0',
      };

      fetchMock.mockResolvedValueOnce(createJsonResponse(200, { deviceId }));

      const res = await registerDevice(deviceId, input);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, req] = fetchMock.mock.calls[0];
      expect(url).toContain(`/v1/me/devices/${deviceId}`);
      expect(req.method).toBe('PUT');
      expect(req.headers['Authorization']).toBe(`Bearer ${mockAccessToken}`);
      expect(JSON.parse(req.body)).toEqual(input);

      expect(res.success).toBe(true);
      expect(res.data?.deviceId).toBe(deviceId);
    });

    it('registerDevice rejects empty deviceId prior to network dispatch', async () => {
      const res = await registerDevice('   ', {
        expoPushToken: 'token',
        platform: 'ios',
        appVersion: '1.0.0',
      });

      expect(res.success).toBe(false);
      expect(res.error?.code).toBe('INVALID_DEVICE_ID');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('unregisterDevice sends DELETE /v1/me/devices/:deviceId and handles 204 No Content', async () => {
      const deviceId = 'phone-device-uuid-2';
      fetchMock.mockResolvedValueOnce(createJsonResponse(204, null));

      const res = await unregisterDevice(deviceId);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, req] = fetchMock.mock.calls[0];
      expect(url).toContain(`/v1/me/devices/${deviceId}`);
      expect(req.method).toBe('DELETE');
      expect(req.headers['Authorization']).toBe(`Bearer ${mockAccessToken}`);

      expect(res.success).toBe(true);
    });

    it('changeAccountPassword sends POST /v1/me/password and handles 204 No Content', async () => {
      const input: ChangePasswordInput = {
        currentPassword: 'old-password-1234',
        newPassword: 'new-secure-password-5678',
      };

      fetchMock.mockResolvedValueOnce(createJsonResponse(204, null));

      const res = await changeAccountPassword(input);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, req] = fetchMock.mock.calls[0];
      expect(url).toContain('/v1/me/password');
      expect(req.method).toBe('POST');
      expect(req.headers['Authorization']).toBe(`Bearer ${mockAccessToken}`);
      expect(JSON.parse(req.body)).toEqual(input);

      expect(res.success).toBe(true);
    });
  });
});

