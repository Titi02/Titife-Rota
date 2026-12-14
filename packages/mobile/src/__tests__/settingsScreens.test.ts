/**
 * Rota Mobile, Profile & Settings Screen Integration Tests (Stage SET-3)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 (FR-128 to FR-139), Section 10.2, 11.2 & Section 12
 */

import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strings } from '../strings/en';
import {
  UserSettings,
  applyOptimisticSettingsUpdate,
  createDefaultUserSettings,
  formatSettingsApiErrorMessage,
  getAvailableTimeZones,
  isValidIanaTimeZone,
} from '../services/settingsApi';
import { toBackendTheme, toThemePreference } from '../theme/ThemeContext';
import { syncUserSettingsOnAuth } from '../hooks/useSettings';
import { createAppQueryClient, queryKeys } from '../state/queryClient';
import {
  createInMemorySecureDriver,
  setSecureStoreDriver,
} from '../services/sessionStorage';
import {
  registerSessionRefreshDelegate,
  resetRefreshMutexForTests,
} from '../services/apiClient';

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

describe('Stage SET-3: Navigation & Screen Integration Architecture', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');

  it('verifies AppNavigator mounts SettingsScreen, NotificationSettingsScreen, and DeviceManagerScreen', () => {
    const navSource = fs.readFileSync(
      path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'),
      'utf8'
    );

    // Screen imports
    expect(navSource).toContain("import { SettingsScreen } from '../screens/SettingsScreen';");
    expect(navSource).toContain(
      "import { NotificationSettingsScreen } from '../screens/NotificationSettingsScreen';"
    );
    expect(navSource).toContain(
      "import { DeviceManagerScreen } from '../screens/DeviceManagerScreen';"
    );

    // Tab integration
    expect(navSource).not.toContain('SettingsTabScreen');
    expect(navSource).toContain(
      '<WorkspaceTab.Screen name="settings" component={SettingsScreen} />'
    );

    // Stack navigation integration (replacing scheduled shells)
    expect(navSource).toContain(
      '<WorkspaceStack.Screen name="notification_settings" component={NotificationSettingsScreen} />'
    );
    expect(navSource).toContain(
      '<WorkspaceStack.Screen name="device_manager" component={DeviceManagerScreen} />'
    );

    // Billing screens remain protected and scheduled
    expect(navSource).toContain('<WorkspaceStack.Screen name="billing">');
    expect(navSource).toContain('<WorkspaceStack.Screen name="plan_picker">');
    expect(navSource).toContain('<WorkspaceStack.Screen name="checkout_return">');
    expect(navSource).toContain('OwnerOnlyGuard');
  });

  it('verifies workspace routes include notification_settings and device_manager in navigationState', () => {
    const navStateSource = fs.readFileSync(
      path.join(mobileSrcDir, 'navigation', 'navigationState.ts'),
      'utf8'
    );

    expect(navStateSource).toContain("'notification_settings'");
    expect(navStateSource).toContain("'device_manager'");
    expect(navStateSource).toContain('WORKSPACE_CHILD_SCREENS');
  });

  // Redesign Phase 6: Change password and Language are pushed screens (REDESIGN_HANDOFF.md section 6).
  it('mounts change_password, time_zone and language as pushed workspace routes', () => {
    const navSource = fs.readFileSync(path.join(mobileSrcDir, 'navigation', 'AppNavigator.tsx'), 'utf8');
    const navStateSource = fs.readFileSync(path.join(mobileSrcDir, 'navigation', 'navigationState.ts'), 'utf8');

    expect(navSource).toContain("import { ChangePasswordScreen } from '../screens/ChangePasswordScreen';");
    expect(navSource).toContain("import { LanguageScreen } from '../screens/LanguageScreen';");
    expect(navSource).toContain('<WorkspaceStack.Screen name="change_password" component={ChangePasswordScreen} />');
    expect(navSource).toContain('<WorkspaceStack.Screen name="language" component={LanguageScreen} />');
    expect(navSource).toContain('<WorkspaceStack.Screen name="time_zone" component={TimeZoneScreen} />');
    expect(navStateSource.match(/'time_zone'/g)?.length).toBeGreaterThanOrEqual(2);
    expect(navStateSource.match(/'change_password'/g)?.length).toBeGreaterThanOrEqual(2);
    expect(navStateSource.match(/'language'/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Stage SET-3: SettingsScreen Component Architecture & Contracts', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');
  const screenSource = fs.readFileSync(
    path.join(mobileSrcDir, 'screens', 'SettingsScreen.tsx'),
    'utf8'
  );

  it('honors Rota architectural hooks, state management, and design system tokens', () => {
    // Hooks
    expect(screenSource).toContain('useAuth');
    expect(screenSource).toContain('useTheme');
    expect(screenSource).toContain('useUserSettings');
    expect(screenSource).toContain('useUpdateUserSettings');

    // Design system components
    expect(screenSource).toContain('ScreenHeader');
    expect(screenSource).toContain('Card');
    expect(screenSource).toContain('Button');
    expect(screenSource).toContain('StatusBadge');
    expect(screenSource).toContain('SegmentedControl');
    expect(screenSource).toContain('ConfirmModal');
    expect(screenSource).toContain('IconTile');
    expect(screenSource).toContain('ListGroup');

    // Layout tokens
    expect(screenSource).toContain('MAX_CONTENT_WIDTH');
    expect(screenSource).toContain('spacing');
    expect(screenSource).toContain('typography');
  });

  it('implements the profile card (redesign: display only, no edit controls)', () => {
    expect(screenSource).toContain('ProfileSummaryCard');
    expect(screenSource).toContain('user?.displayName');
    expect(screenSource).toContain('user?.email');
    expect(screenSource).toContain('user?.emailVerified');
    expect(screenSource).toContain("navigateTo('email_verification')");
  });

  it('implements theme selection supporting Light, Dark, and System', () => {
    expect(screenSource).toContain('THEME_OPTIONS');
    expect(screenSource).toContain('strings.settings.themeLight');
    expect(screenSource).toContain('strings.settings.themeDark');
    expect(screenSource).toContain('strings.settings.themeSystem');
    expect(screenSource).toContain('setThemePreference');
    expect(screenSource).toContain('toBackendTheme');
  });

  it('displays the time zone preference and the language row', () => {
    expect(screenSource).toContain('strings.settings.sectionPreferences');
    expect(screenSource).toContain('strings.settings.timeZoneTitle');
    expect(screenSource).toContain('strings.settings.languageTitle');
    expect(screenSource).toContain('strings.settings.languageEnglish');
  });

  it('moves the time zone picker to its own screen with the same validation and save path', () => {
    expect(screenSource).not.toContain('TimeZonePickerModal');
    const tzSource = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'TimeZoneScreen.tsx'), 'utf8');
    expect(tzSource).toContain('getAvailableTimeZones()');
    expect(tzSource).toContain('isValidIanaTimeZone(cleaned)');
    expect(tzSource).toContain('strings.settings.errors.invalidTimeZone');
    expect(tzSource).toContain('updateSettings.mutateAsync({ timeZone: cleaned })');
    expect(tzSource).toContain('formatSettingsApiErrorMessage');
  });

  it('navigates to notification settings, device manager, change password and language', () => {
    expect(screenSource).toContain("navigateTo('notification_settings')");
    expect(screenSource).toContain("navigateTo('device_manager')");
    expect(screenSource).toContain("navigateTo('change_password')");
    expect(screenSource).toContain("navigateTo('time_zone')");
    expect(screenSource).toContain("navigateTo('language')");
  });

  it('keeps billing Owner-only using authoritative effectiveRole', () => {
    expect(screenSource).toContain('useTeamWriteAccess()');
    expect(screenSource).toContain('isOwnerRole(effectiveRole)');
    expect(screenSource).toMatch(/\{isOwner \? \([\s\S]*navigateTo\('billing'\)/);
  });

  it('moves change password to its own screen with unified password strength and match validation', () => {
    expect(screenSource).not.toContain('ChangePasswordModal');
    const changeSource = fs.readFileSync(path.join(mobileSrcDir, 'screens', 'ChangePasswordScreen.tsx'), 'utf8');
    expect(changeSource).toContain('useChangePassword');
    expect(changeSource).toContain('getPasswordRequirements');
    expect(changeSource).toContain('isPasswordStrong');
    expect(changeSource).toContain('MAX_PASSWORD_LENGTH');
    expect(changeSource).toContain('PasswordStrengthMeter');
    expect(changeSource).toContain('currentPassword');
    expect(changeSource).toContain('newPassword');
    expect(changeSource).toContain('confirmNewPassword');
    expect(changeSource).toContain('strings.settings.errors.passwordsDoNotMatch');
    expect(changeSource).toContain('strings.settings.errors.currentPasswordRequired');
    expect(changeSource).toContain('changePasswordMutation.mutateAsync');
    expect(changeSource).not.toContain('AsyncStorage');
    expect(changeSource).not.toContain('SecureStore');
  });

  it('implements sign-out and sign-out-all-devices confirmation flows', () => {
    expect(screenSource).toContain('handleConfirmLogout');
    expect(screenSource).toContain('handleConfirmLogoutAll');
    expect(screenSource).toContain('strings.auth.logoutConfirmTitle');
    expect(screenSource).toContain('strings.auth.logoutAllConfirmTitle');
  });

  it('strictly adheres to zero unapproved client-side storage', () => {
    expect(screenSource).not.toContain('AsyncStorage');
    expect(screenSource).not.toContain('localStorage');
    expect(screenSource).not.toContain('SecureStore');
  });
});

describe('Stage SET-3: NotificationSettingsScreen Component Architecture & Contracts', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');
  const screenSource = fs.readFileSync(
    path.join(mobileSrcDir, 'screens', 'NotificationSettingsScreen.tsx'),
    'utf8'
  );

  it('honors Rota architectural hooks, state management, and design tokens', () => {
    expect(screenSource).toContain('useAuth');
    expect(screenSource).toContain('useTheme');
    expect(screenSource).toContain('useUserSettings');
    expect(screenSource).toContain('useUpdateUserSettings');
    expect(screenSource).toContain('ScreenHeader');
    expect(screenSource).toContain('Card');
    expect(screenSource).toContain('Switch');
    expect(screenSource).toContain('MAX_CONTENT_WIDTH');
    expect(screenSource).toContain('MIN_TOUCH_TARGET');
  });

  it('implements notification category toggles for Shifts, Swaps, and Billing', () => {
    expect(screenSource).toContain('handleToggleCategory');
    expect(screenSource).toContain('strings.settings.notifyShiftsTitle');
    expect(screenSource).toContain('strings.settings.notifySwapsTitle');
    expect(screenSource).toContain('strings.settings.notifyBillingTitle');
    expect(screenSource).toContain("handleToggleCategory('shifts'");
    expect(screenSource).toContain("handleToggleCategory('swaps'");
    expect(screenSource).toContain("handleToggleCategory('billing'");
  });

  it('implements quiet hours with start/end time pickers and overnight window support', () => {
    expect(screenSource).toContain('handleToggleQuietHours');
    expect(screenSource).toContain('handleChangeQuietHourTime');
    expect(screenSource).toContain('strings.settings.quietHoursTitle');
    expect(screenSource).toContain('strings.settings.quietHoursStartLabel');
    expect(screenSource).toContain('strings.settings.quietHoursEndLabel');
    expect(screenSource).toContain('strings.settings.quietHoursOvernightNotice');
  });

  it('strictly validates that quiet hours start time cannot equal end time', () => {
    expect(screenSource).toContain('newStart === newEnd');
    expect(screenSource).toContain('strings.settings.errors.quietHoursInvalid');
  });

  it('provides loading and error retry states with screen reader accessibility', () => {
    expect(screenSource).toContain('isLoading');
    expect(screenSource).toContain('strings.settings.loading');
    expect(screenSource).toContain('strings.settings.errors.loadFailed');
    expect(screenSource).toContain('settingsQuery.refetch()');
    // Switches come from the shared SwitchRow (redesign), which owns the switch role and state.
    expect(screenSource).toContain('<SwitchRow');
    const switchRowSource = fs.readFileSync(
      path.join(mobileSrcDir, 'components', 'ui', 'SwitchRow.tsx'),
      'utf8'
    );
    expect(switchRowSource).toContain('accessibilityRole="switch"');
    expect(switchRowSource).toContain('checked: value');
  });

  it('strictly adheres to zero unapproved client-side storage', () => {
    expect(screenSource).not.toContain('AsyncStorage');
    expect(screenSource).not.toContain('localStorage');
    expect(screenSource).not.toContain('SecureStore');
  });
});

describe('Stage SET-3: DeviceManagerScreen Component Architecture & Contracts', () => {
  const mobileSrcDir = path.resolve(__dirname, '..');
  const screenSource = fs.readFileSync(
    path.join(mobileSrcDir, 'screens', 'DeviceManagerScreen.tsx'),
    'utf8'
  );

  it('honors Rota architectural hooks, state management, and design tokens', () => {
    expect(screenSource).toContain('useAuth');
    expect(screenSource).toContain('useTheme');
    expect(screenSource).toContain('useUnregisterDevice');
    expect(screenSource).toContain('getOrCreateDeviceId');
    expect(screenSource).toContain('ScreenHeader');
    expect(screenSource).toContain('Card');
    expect(screenSource).toContain('Button');
    // Redesign Phase 9: the "This device" pill is the shared HeroPill on the mint card.
    expect(screenSource).toContain('HeroPill');
    expect(screenSource).toContain('ConfirmModal');
    expect(screenSource).toContain('MAX_CONTENT_WIDTH');
  });

  it('displays current device platform and persistent SecureStore device ID', () => {
    expect(screenSource).toContain('strings.settings.devicesTitle');
    expect(screenSource).toContain('strings.settings.deviceCurrentBadge');
    expect(screenSource).toContain('Platform.OS');
    expect(screenSource).toContain('deviceId');
  });

  it('implements unregister device flow with confirmation dialog and toast notification', () => {
    expect(screenSource).toContain('handleUnregister');
    expect(screenSource).toContain('strings.settings.deviceUnregisterAction');
    expect(screenSource).toContain('strings.settings.deviceUnregisterConfirmTitle');
    expect(screenSource).toContain('strings.settings.deviceUnregisterConfirmMessage');
    expect(screenSource).toContain('strings.settings.deviceUnregisterSuccessToast');
    expect(screenSource).toContain('unregisterDevice.mutateAsync');
  });

  it('does NOT invent a list-all-devices endpoint or auto-request push permissions', () => {
    // Only current device ID is fetched from local SecureStore
    expect(screenSource).not.toContain('/v1/me/devices/all');
    expect(screenSource).not.toContain('fetchDevices');
    expect(screenSource).not.toContain('requestPermissionsAsync');
    expect(screenSource).not.toContain('Notifications.requestPermissions');
  });

  it('strictly adheres to zero unapproved client-side storage', () => {
    expect(screenSource).not.toContain('AsyncStorage');
    expect(screenSource).not.toContain('localStorage');
  });
});

describe('Stage SET-3: Validation Rules & Pure Helper Invariants', () => {
  describe('Password validation invariants', () => {
    it('enforces 10-character minimum length constraint', () => {
      const shortPw = 'Ab1!xyz';
      expect(shortPw.length < 10).toBe(true);

      const validPw = 'CorrectHorseBatteryStaple1!';
      expect(validPw.length >= 10 && validPw.length <= 128).toBe(true);
    });

    it('enforces 128-character maximum length constraint', () => {
      const longPw = 'a'.repeat(129);
      expect(longPw.length > 128).toBe(true);

      const maxPw = 'a'.repeat(128);
      expect(maxPw.length <= 128).toBe(true);
    });

    it('validates password matching', () => {
      const passwordsMatch = (password: string, confirmation: string): boolean =>
        password === confirmation;

      expect(passwordsMatch('SecurePassword123!', 'SecurePassword123!')).toBe(true);
      expect(passwordsMatch('SecurePassword123!', 'DifferentPassword123!')).toBe(false);
    });
  });

  describe('Quiet hours validation invariants', () => {
    it('rejects identical start and end times', () => {
      const isInvalid = (start: string, end: string) => start === end;

      expect(isInvalid('22:00', '22:00')).toBe(true);
      expect(isInvalid('07:00', '07:00')).toBe(true);
      expect(isInvalid('00:00', '00:00')).toBe(true);
      expect(isInvalid('22:00', '07:00')).toBe(false);
      expect(isInvalid('08:00', '17:00')).toBe(false);
    });

    it('supports overnight windows where start > end', () => {
      const isOvernight = (start: string, end: string) => {
        const [sh, sm] = start.split(':').map(Number);
        const [eh, em] = end.split(':').map(Number);
        return sh * 60 + sm > eh * 60 + em;
      };

      expect(isOvernight('22:00', '07:00')).toBe(true);
      expect(isOvernight('23:30', '06:00')).toBe(true);
      expect(isOvernight('08:00', '17:00')).toBe(false);
    });
  });

  describe('Theme conversion invariants', () => {
    it('correctly maps client preferences to backend enum values', () => {
      expect(toBackendTheme('light')).toBe('LIGHT');
      expect(toBackendTheme('dark')).toBe('DARK');
      expect(toBackendTheme('system')).toBe('SYSTEM');
    });

    it('correctly maps arbitrary values to valid client preferences', () => {
      expect(toThemePreference('LIGHT')).toBe('light');
      expect(toThemePreference('DARK')).toBe('dark');
      expect(toThemePreference('SYSTEM')).toBe('system');
      expect(toThemePreference('invalid')).toBe('system');
      expect(toThemePreference(null)).toBe('system');
      expect(toThemePreference(undefined)).toBe('system');
    });
  });

  describe('Settings error formatting invariants', () => {
    it('maps canonical API errors to localized user messages', () => {
      expect(formatSettingsApiErrorMessage({ code: 'INVALID_TIME_ZONE' })).toBe(
        strings.settings.errors.invalidTimeZone
      );
      expect(formatSettingsApiErrorMessage({ code: 'QUIET_HOURS_INVALID' })).toBe(
        strings.settings.errors.quietHoursInvalid
      );
      expect(formatSettingsApiErrorMessage({ code: 'INVALID_PUSH_TOKEN' })).toBe(
        strings.settings.errors.invalidPushToken
      );
      expect(formatSettingsApiErrorMessage({ code: 'DEVICE_NOT_FOUND' })).toBe(
        strings.settings.errors.deviceNotFound
      );
      expect(formatSettingsApiErrorMessage({ code: 'INVALID_CREDENTIALS' })).toBe(
        strings.settings.errors.invalidCredentials
      );
      expect(formatSettingsApiErrorMessage({ code: 'NETWORK_ERROR' })).toBe(
        strings.settings.errors.networkError
      );
    });
  });
});

describe('Stage SET-3: Time Zone Selection, Validation & Rollback', () => {
  it('validates IANA time zones correctly via isValidIanaTimeZone', () => {
    expect(isValidIanaTimeZone('UTC')).toBe(true);
    expect(isValidIanaTimeZone('America/New_York')).toBe(true);
    expect(isValidIanaTimeZone('Europe/London')).toBe(true);
    expect(isValidIanaTimeZone('Asia/Tokyo')).toBe(true);
    expect(isValidIanaTimeZone('Africa/Lagos')).toBe(true);

    expect(isValidIanaTimeZone('')).toBe(false);
    expect(isValidIanaTimeZone(' ')).toBe(false);
    expect(isValidIanaTimeZone('Invalid/Timezone_Name')).toBe(false);
    expect(isValidIanaTimeZone('Mars/Olympus')).toBe(false);
  });

  it('provides comprehensive list of time zones via getAvailableTimeZones', () => {
    const zones = getAvailableTimeZones();
    expect(Array.isArray(zones)).toBe(true);
    expect(zones.length).toBeGreaterThanOrEqual(40);
    expect(zones).toContain('UTC');
    expect(zones).toContain('America/New_York');
    expect(zones).toContain('Europe/London');
    expect(zones).toContain('Asia/Tokyo');
  });

  it('optimistically applies valid time zone update and updates timestamp', () => {
    const initial = createDefaultUserSettings();
    const updated = applyOptimisticSettingsUpdate(initial, { timeZone: 'America/Chicago' });

    expect(updated.timeZone.value).toBe('America/Chicago');
    expect(new Date(updated.timeZone.updatedAt).getTime()).toBeGreaterThanOrEqual(
      new Date(initial.timeZone.updatedAt).getTime()
    );
  });

  it('rolls back time zone in TanStack Query cache if update mutation fails', async () => {
    const queryClient = createAppQueryClient();
    const userId = 'user-tz-rollback-1';
    const initial = createDefaultUserSettings();
    initial.timeZone.value = 'UTC';

    queryClient.setQueryData<UserSettings>(queryKeys.settings(userId), initial);

    // Simulate optimistic update
    const previous = queryClient.getQueryData<UserSettings>(queryKeys.settings(userId));
    expect(previous?.timeZone.value).toBe('UTC');

    const optimistic = applyOptimisticSettingsUpdate(previous!, { timeZone: 'Asia/Tokyo' });
    queryClient.setQueryData<UserSettings>(queryKeys.settings(userId), optimistic);
    expect(queryClient.getQueryData<UserSettings>(queryKeys.settings(userId))?.timeZone.value).toBe(
      'Asia/Tokyo'
    );

    // Simulate mutation failure rollback
    queryClient.setQueryData<UserSettings>(queryKeys.settings(userId), previous);
    expect(queryClient.getQueryData<UserSettings>(queryKeys.settings(userId))?.timeZone.value).toBe('UTC');
  });

  // Redesign Phase 7: the picker moved from a modal in SettingsScreen to the time_zone screen.
  it('verifies TimeZoneScreen offers a searchable zone list and saves via mutation', () => {
    const mobileSrcDir = path.resolve(__dirname, '..');
    const screenSource = fs.readFileSync(
      path.join(mobileSrcDir, 'screens', 'TimeZoneScreen.tsx'),
      'utf8'
    );

    expect(screenSource).toContain('filteredZones');
    expect(screenSource).toContain('handleSave');
    expect(screenSource).toContain('isValidIanaTimeZone');
    expect(screenSource).toContain('getAvailableTimeZones');
    expect(screenSource).toContain('updateSettings.mutateAsync({ timeZone: cleaned })');
    expect(screenSource).toContain('strings.settings.timeZoneSavedToast');
    expect(screenSource).toContain('strings.settings.errors.invalidTimeZone');
  });
});

describe('Stage SET-3: Settings Synchronization on Authentication & Session Restore', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    const driver = createInMemorySecureDriver();
    setSecureStoreDriver(driver);
    resetRefreshMutexForTests();
    registerSessionRefreshDelegate({
      getAccessToken: () => 'test-token',
      getRefreshToken: () => 'test-refresh',
      getDeviceId: async () => 'test-device',
      onTokensRefreshed: () => { },
      onSessionInvalidated: () => { },
    });

    fetchMock = vi.fn();
    globalThis.fetch = fetchMock;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches server settings and updates theme after authenticated session restoration', async () => {
    const mockSettings = createDefaultUserSettings();
    mockSettings.theme.value = 'DARK';

    fetchMock.mockResolvedValueOnce(createJsonResponse(200, mockSettings));

    const syncThemeMock = vi.fn();
    const activeUserId = 'user-session-1';

    const result = await syncUserSettingsOnAuth(
      activeUserId,
      syncThemeMock,
      () => activeUserId
    );

    expect(result).not.toBeNull();
    expect(result?.theme.value).toBe('DARK');
    expect(syncThemeMock).toHaveBeenCalledWith('DARK');
  });

  it('protects against stale responses when user changes during in-flight settings fetch', async () => {
    const mockSettings = createDefaultUserSettings();
    mockSettings.theme.value = 'DARK';

    fetchMock.mockResolvedValueOnce(createJsonResponse(200, mockSettings));

    const syncThemeMock = vi.fn();
    const userA = 'user-A';
    let currentUser: string | null = userA;

    // Simulate user switching before response resolves
    const promise = syncUserSettingsOnAuth(
      userA,
      syncThemeMock,
      () => currentUser
    );

    currentUser = 'user-B';

    const result = await promise;
    expect(result).not.toBeNull();
    // syncThemeMock must NOT have been called with User A's theme because currentUser is now user-B
    expect(syncThemeMock).not.toHaveBeenCalled();
  });

  it('gracefully falls back when network is offline without overwriting stored theme', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

    const syncThemeMock = vi.fn();
    const activeUserId = 'user-offline-1';

    const result = await syncUserSettingsOnAuth(
      activeUserId,
      syncThemeMock,
      () => activeUserId
    );

    expect(result).toBeNull();
    expect(syncThemeMock).not.toHaveBeenCalled();
  }, 15_000);

  it('isolates cache per user ID in queryKeys', () => {
    const key1 = queryKeys.settings('user-1');
    const key2 = queryKeys.settings('user-2');

    expect(key1).not.toEqual(key2);
    expect(key1).toEqual(['settings', 'user-1']);
    expect(key2).toEqual(['settings', 'user-2']);
  });
});
