/**
 * Rota Mobile — Push Notification Service & Device Lifecycle Manager
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.8 (FR-111 to FR-127), Section 6.1-6.4
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 10.2 (AR-38, Device Registry)
 * - packages/server/src/modules/notifications/ (Notification categories, channels & payload contracts)
 *
 * Invariants:
 * 1. Zero Mobile Secrets: No Firebase service-account private keys or secret hashes in client code.
 * 2. Non-blocking Permissions: Denied permissions never throw or prevent authentication/login.
 * 3. Shared Device Hygiene: Tokens are unregistered upon logout and reassigned cleanly on user switch.
 * 4. Duplicate Listener Prevention: Subscriptions and registrations are idempotent and single-flighted.
 * 5. Headless Test Isolation: Uses a driver pattern allowing 100% test coverage in Vitest without native crashes.
 */

import { Platform } from 'react-native';
import type * as ExpoNotificationsModule from 'expo-notifications';
import { getOrCreateDeviceId } from './sessionStorage';
import { registerDevice, unregisterDevice } from './settingsApi';
import type { StructuredApiError } from './apiClient';
import type { ScreenName } from '../navigation/navigationState';
import { indigo } from '../theme/colors';

export const EAS_PROJECT_ID = '7a12c961-ef30-4044-aaa6-d0765e895977';
export const APP_VERSION = '1.0.0';

export type NotificationCategory = 'SHIFTS' | 'SWAPS' | 'BILLING';

export interface AndroidChannelConfig {
  id: string;
  name: string;
  importance: number;
  sound?: string;
  vibrationPattern?: number[];
  lightColor?: string;
  description?: string;
}

export const NOTIFICATION_CHANNELS: readonly AndroidChannelConfig[] = [
  {
    id: 'shifts',
    name: 'Shifts & Schedules',
    importance: 4, // AndroidImportance.HIGH
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    lightColor: indigo[600],
    description: 'Notifications for shift assignments, updates, and cancellations',
  },
  {
    id: 'swaps',
    name: 'Shift Swaps',
    importance: 4, // AndroidImportance.HIGH
    sound: 'default',
    vibrationPattern: [0, 250, 250, 250],
    lightColor: indigo[600],
    description: 'Notifications for shift swap requests and status changes',
  },
  {
    id: 'billing',
    name: 'Billing & Subscription',
    importance: 3, // AndroidImportance.DEFAULT
    sound: 'default',
    description: 'Notifications regarding invoices, plan changes, and grace period notices',
  },
  {
    id: 'default',
    name: 'General Notifications',
    importance: 3, // AndroidImportance.DEFAULT
    sound: 'default',
    description: 'General workspace announcements and activity alerts',
  },
] as const;

export interface NotificationPermissionResult {
  granted: boolean;
  canAskAgain: boolean;
  status: string;
}

export interface ValidatedNotificationPayload {
  category?: NotificationCategory;
  type?: string;
  teamId?: string;
  shiftId?: string;
  swapId?: string;
  targetScreen: ScreenName;
  navigationParams?: Record<string, string | undefined>;
}

export interface DeviceRegistrationResult {
  success: boolean;
  token?: string | null;
  deviceId?: string;
  reason?:
    | 'ALREADY_REGISTERED'
    | 'PERMISSION_DENIED'
    | 'TOKEN_UNAVAILABLE'
    | 'SERVER_REGISTRATION_FAILED'
    | 'PLATFORM_UNSUPPORTED'
    | 'UNKNOWN_ERROR';
  error?: StructuredApiError | string;
}

/**
 * Driver abstraction to isolate expo-notifications native bindings for Vitest unit tests.
 */
export interface NotificationDriver {
  isAvailable(): boolean;
  setNotificationHandler(handler: unknown): void;
  setNotificationChannelAsync(channelId: string, channel: Record<string, unknown>): Promise<unknown>;
  getPermissionsAsync(): Promise<NotificationPermissionResult>;
  requestPermissionsAsync(): Promise<NotificationPermissionResult>;
  getExpoPushTokenAsync(options: { projectId: string }): Promise<{ data: string }>;
  addNotificationResponseReceivedListener(
    listener: (response: { notification?: { request?: { content?: { data?: unknown } } } }) => void
  ): { remove: () => void };
}

let activeDriverOverride: NotificationDriver | null = null;
let cachedDefaultDriver: NotificationDriver | null = null;

function getNativeNotificationsModule(): typeof ExpoNotificationsModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-notifications') as typeof ExpoNotificationsModule;
  } catch {
    return null;
  }
}

function createDefaultDriver(): NotificationDriver {
  const nativeModule = getNativeNotificationsModule();

  return {
    isAvailable(): boolean {
      return Boolean(nativeModule && Platform.OS !== 'web');
    },

    setNotificationHandler(handler: unknown): void {
      if (nativeModule && typeof nativeModule.setNotificationHandler === 'function') {
        nativeModule.setNotificationHandler(
          handler as Parameters<typeof nativeModule.setNotificationHandler>[0]
        );
      }
    },

    async setNotificationChannelAsync(
      channelId: string,
      channel: Record<string, unknown>
    ): Promise<unknown> {
      if (
        Platform.OS === 'android' &&
        nativeModule &&
        typeof nativeModule.setNotificationChannelAsync === 'function'
      ) {
        return nativeModule.setNotificationChannelAsync(
          channelId,
          channel as Parameters<typeof nativeModule.setNotificationChannelAsync>[1]
        );
      }
      return null;
    },

    async getPermissionsAsync(): Promise<NotificationPermissionResult> {
      if (nativeModule && typeof nativeModule.getPermissionsAsync === 'function') {
        const res = await nativeModule.getPermissionsAsync();
        return {
          granted: res.granted,
          canAskAgain: res.canAskAgain,
          status: res.status,
        };
      }
      return { granted: false, canAskAgain: false, status: 'unavailable' };
    },

    async requestPermissionsAsync(): Promise<NotificationPermissionResult> {
      if (nativeModule && typeof nativeModule.requestPermissionsAsync === 'function') {
        const res = await nativeModule.requestPermissionsAsync();
        return {
          granted: res.granted,
          canAskAgain: res.canAskAgain,
          status: res.status,
        };
      }
      return { granted: false, canAskAgain: false, status: 'unavailable' };
    },

    async getExpoPushTokenAsync(options: { projectId: string }): Promise<{ data: string }> {
      if (nativeModule && typeof nativeModule.getExpoPushTokenAsync === 'function') {
        return nativeModule.getExpoPushTokenAsync(options);
      }
      throw new Error('Expo Notifications native module is unavailable on this platform.');
    },

    addNotificationResponseReceivedListener(
      listener: (response: { notification?: { request?: { content?: { data?: unknown } } } }) => void
    ): { remove: () => void } {
      if (
        nativeModule &&
        typeof nativeModule.addNotificationResponseReceivedListener === 'function'
      ) {
        return nativeModule.addNotificationResponseReceivedListener(listener as any);
      }
      return { remove: () => {} };
    },
  };
}

export function getNotificationDriver(): NotificationDriver {
  if (activeDriverOverride) return activeDriverOverride;
  if (!cachedDefaultDriver) {
    cachedDefaultDriver = createDefaultDriver();
  }
  return cachedDefaultDriver;
}

export function setNotificationDriverForTesting(driver: NotificationDriver | null): void {
  activeDriverOverride = driver;
}

// In-memory cache for device registration deduplication
let lastRegisteredUserId: string | null = null;
let lastRegisteredPushToken: string | null = null;
let isRegistering = false;

// Global listener subscription references to prevent duplicate listeners
let responseSubscription: { remove: () => void } | null = null;
let isHandlerInitialized = false;

/**
 * Initializes foreground notification presentation behavior.
 * Displays banners, plays sounds, and keeps app state responsive.
 */
export function initializeForegroundNotificationHandler(): void {
  if (isHandlerInitialized) return;
  const driver = getNotificationDriver();
  driver.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  isHandlerInitialized = true;
}

/**
 * Configures Android notification channels (shifts, swaps, billing, default).
 * Mandatory on Android 8.0+ (API 26+) for proper delivery, sound, and user preferences.
 */
export async function initializeAndroidNotificationChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  const driver = getNotificationDriver();

  try {
    for (const channel of NOTIFICATION_CHANNELS) {
      await driver.setNotificationChannelAsync(channel.id, {
        name: channel.name,
        importance: channel.importance,
        sound: channel.sound,
        vibrationPattern: channel.vibrationPattern,
        lightColor: channel.lightColor,
        description: channel.description,
      });
    }
  } catch (err) {
    console.warn('[NOTIFICATIONS] Failed to configure Android notification channels:', err);
  }
}

/**
 * Requests push notification permissions.
 * Safe to call repeatedly; checks existing status before asking user.
 */
export async function requestNotificationPermissions(): Promise<NotificationPermissionResult> {
  const driver = getNotificationDriver();

  try {
    const existing = await driver.getPermissionsAsync();
    if (existing.granted) {
      return existing;
    }

    if (existing.canAskAgain) {
      const requested = await driver.requestPermissionsAsync();
      return requested;
    }

    return existing;
  } catch (err) {
    console.warn('[NOTIFICATIONS] Error requesting push permissions:', err);
    return { granted: false, canAskAgain: false, status: 'error' };
  }
}

/**
 * Retrieves the Expo push token for the current device and project.
 */
export async function getExpoPushToken(
  projectId: string = EAS_PROJECT_ID
): Promise<string | null> {
  const driver = getNotificationDriver();

  try {
    const tokenObj = await driver.getExpoPushTokenAsync({ projectId });
    if (tokenObj?.data && typeof tokenObj.data === 'string' && tokenObj.data.trim().length > 0) {
      return tokenObj.data.trim();
    }
    return null;
  } catch (err) {
    console.warn('[NOTIFICATIONS] Failed to acquire Expo push token:', err);
    return null;
  }
}

/**
 * Registers device with backend (PUT /v1/me/devices/:deviceId) upon authentication.
 *
 * Guarantees:
 * - Does not throw under any circumstances (never breaks login or session restore).
 * - Checks Android channels and runtime permissions.
 * - Deduplicates: skips redundant requests if already registered for the same user and token.
 */
export async function registerDeviceNotifications(
  userId: string
): Promise<DeviceRegistrationResult> {
  if (!userId || !userId.trim()) {
    return { success: false, reason: 'UNKNOWN_ERROR', error: 'Missing userId for registration' };
  }

  if (isRegistering) {
    return { success: false, reason: 'UNKNOWN_ERROR', error: 'Registration already in flight' };
  }

  isRegistering = true;
  try {
    await initializeAndroidNotificationChannels();

    const permission = await requestNotificationPermissions();
    if (!permission.granted) {
      return {
        success: false,
        reason: 'PERMISSION_DENIED',
        error: `Notification permission status: ${permission.status}`,
      };
    }

    const pushToken = await getExpoPushToken();
    if (!pushToken) {
      return {
        success: false,
        reason: 'TOKEN_UNAVAILABLE',
        error: 'Unable to retrieve valid Expo push token on this environment',
      };
    }

    const deviceId = await getOrCreateDeviceId();

    // Deduplication check: avoid redundant server writes
    if (lastRegisteredUserId === userId && lastRegisteredPushToken === pushToken) {
      return {
        success: true,
        token: pushToken,
        deviceId,
        reason: 'ALREADY_REGISTERED',
      };
    }

    const platform = Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : 'web';

    const res = await registerDevice(deviceId, {
      expoPushToken: pushToken,
      platform,
      appVersion: APP_VERSION,
    });

    if (!res.success) {
      console.warn('[NOTIFICATIONS] Backend device registration failed:', res.error?.message);
      return {
        success: false,
        reason: 'SERVER_REGISTRATION_FAILED',
        error: res.error,
      };
    }

    lastRegisteredUserId = userId;
    lastRegisteredPushToken = pushToken;

    return {
      success: true,
      token: pushToken,
      deviceId,
    };
  } catch (err) {
    console.warn('[NOTIFICATIONS] Unexpected error in registerDeviceNotifications:', err);
    return {
      success: false,
      reason: 'UNKNOWN_ERROR',
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    isRegistering = false;
  }
}

/**
 * Unregisters device token from backend (DELETE /v1/me/devices/:deviceId) on logout.
 * Clears local registration cache so subsequent logins on shared devices re-register cleanly.
 */
export async function unregisterDeviceNotifications(): Promise<void> {
  lastRegisteredUserId = null;
  lastRegisteredPushToken = null;

  try {
    const deviceId = await getOrCreateDeviceId();
    const res = await unregisterDevice(deviceId);
    if (!res.success) {
      console.warn('[NOTIFICATIONS] Failed to unregister device from server on logout:', res.error?.message);
    }
  } catch (err) {
    // Non-blocking: logout must always succeed even if unregister network call fails
    console.warn('[NOTIFICATIONS] Error during device unregistration on logout:', err);
  }
}

/**
 * Resets in-memory registration state (useful for test isolation).
 */
export function resetNotificationServiceStateForTesting(): void {
  lastRegisteredUserId = null;
  lastRegisteredPushToken = null;
  isRegistering = false;
  isHandlerInitialized = false;
  if (responseSubscription) {
    responseSubscription.remove();
    responseSubscription = null;
  }
}

/**
 * Strictly parses and validates incoming push notification payload data before navigation.
 * Defends against malformed payloads, injection, and empty strings.
 */
export function parseAndValidateNotificationPayload(
  raw: unknown
): ValidatedNotificationPayload | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const obj = raw as Record<string, unknown>;

  const teamId = typeof obj.teamId === 'string' && obj.teamId.trim().length > 0
    ? obj.teamId.trim()
    : undefined;

  let category: NotificationCategory | undefined;
  if (typeof obj.category === 'string') {
    const upper = obj.category.trim().toUpperCase();
    if (upper === 'SHIFTS' || upper === 'SWAPS' || upper === 'BILLING') {
      category = upper as NotificationCategory;
    }
  }

  const type = typeof obj.type === 'string' && obj.type.trim().length > 0
    ? obj.type.trim()
    : undefined;

  const shiftId = typeof obj.shiftId === 'string' && obj.shiftId.trim().length > 0
    ? obj.shiftId.trim()
    : undefined;

  const rawSwapId = obj.swapId ?? obj.swapRequestId;
  const swapId = typeof rawSwapId === 'string' && rawSwapId.trim().length > 0
    ? rawSwapId.trim()
    : undefined;

  // Determine target screen and parameters
  if (swapId) {
    return {
      category: category ?? 'SWAPS',
      type,
      teamId,
      swapId,
      targetScreen: 'swap_detail',
      navigationParams: { swapId, teamId },
    };
  }

  if (category === 'SWAPS') {
    return {
      category,
      type,
      teamId,
      targetScreen: 'swaps',
      navigationParams: { teamId },
    };
  }

  if (shiftId) {
    return {
      category: category ?? 'SHIFTS',
      type,
      teamId,
      shiftId,
      targetScreen: 'shift_detail',
      navigationParams: { shiftId, teamId },
    };
  }

  if (category === 'SHIFTS') {
    return {
      category,
      type,
      teamId,
      targetScreen: 'schedule',
      navigationParams: { teamId },
    };
  }

  if (category === 'BILLING') {
    return {
      category,
      type,
      teamId,
      targetScreen: 'billing',
      navigationParams: { teamId },
    };
  }

  // Fallback for unclassified notifications with valid team context
  if (teamId) {
    return {
      category,
      type,
      teamId,
      targetScreen: 'schedule',
      navigationParams: { teamId },
    };
  }

  return null;
}

/**
 * Sets up the notification response listener (tap on notification banner).
 * Automatically cleans up any previously registered listener to prevent duplicates.
 *
 * @param onNotificationTap Callback invoked when a validated notification is tapped by the user.
 * @returns Cleanup function to unsubscribe when unmounted.
 */
export function setupNotificationListeners(
  onNotificationTap: (payload: ValidatedNotificationPayload) => void
): () => void {
  initializeForegroundNotificationHandler();

  if (responseSubscription) {
    responseSubscription.remove();
    responseSubscription = null;
  }

  const driver = getNotificationDriver();

  responseSubscription = driver.addNotificationResponseReceivedListener((response) => {
    const rawData = response?.notification?.request?.content?.data;
    const validated = parseAndValidateNotificationPayload(rawData);
    if (validated) {
      onNotificationTap(validated);
    } else {
      console.warn('[NOTIFICATIONS] Received notification tap with unroutable payload:', rawData);
    }
  });

  return () => {
    if (responseSubscription) {
      responseSubscription.remove();
      responseSubscription = null;
    }
  };
}
