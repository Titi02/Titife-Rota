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
    vibrationPattern: [0, 250, 250, 250],
    lightColor: indigo[600],
    description: 'Notifications for shift assignments, updates, and cancellations',
  },
  {
    id: 'swaps',
    name: 'Shift Swaps',
    importance: 4, // AndroidImportance.HIGH
    vibrationPattern: [0, 250, 250, 250],
    lightColor: indigo[600],
    description: 'Notifications for shift swap requests and status changes',
  },
  {
    id: 'billing',
    name: 'Billing & Subscription',
    importance: 3, // AndroidImportance.DEFAULT
    description: 'Notifications regarding invoices, plan changes, and grace period notices',
  },
  {
    id: 'default',
    name: 'General Notifications',
    importance: 3, // AndroidImportance.DEFAULT
    description: 'General workspace announcements and activity alerts',
  },
] as const;

export interface NotificationPermissionResult {
  granted: boolean;
  canAskAgain: boolean;
  status: string;
}

export interface ValidatedNotificationPayload {
  notificationLogId?: string;
  category?: NotificationCategory;
  type?: string;
  teamId?: string;
  shiftId?: string;
  swapId?: string;
  recipientUserId?: string;
  sentAt?: string;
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
  addNotificationReceivedListener?(
    listener: (notification: { request?: { content?: { data?: unknown } } }) => void
  ): { remove: () => void };
  getLastNotificationResponseAsync(): Promise<{
    notification?: { request?: { content?: { data?: unknown } } };
  } | null>;
  dismissAllNotificationsAsync?(): Promise<void>;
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
      return { remove: () => { } };
    },

    addNotificationReceivedListener(
      listener: (notification: { request?: { content?: { data?: unknown } } }) => void
    ): { remove: () => void } {
      if (
        nativeModule &&
        typeof nativeModule.addNotificationReceivedListener === 'function'
      ) {
        return nativeModule.addNotificationReceivedListener(listener as any);
      }
      return { remove: () => { } };
    },

    async getLastNotificationResponseAsync(): Promise<{
      notification?: { request?: { content?: { data?: unknown } } };
    } | null> {
      if (
        nativeModule &&
        typeof nativeModule.getLastNotificationResponseAsync === 'function'
      ) {
        return nativeModule.getLastNotificationResponseAsync();
      }
      return null;
    },

    async dismissAllNotificationsAsync(): Promise<void> {
      if (
        nativeModule &&
        typeof nativeModule.dismissAllNotificationsAsync === 'function'
      ) {
        try {
          await nativeModule.dismissAllNotificationsAsync();
        } catch {
          // Non-blocking
        }
      }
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
let pendingRegistrationUserId: string | null = null;
let currentSessionGeneration = 0;

export function bumpSessionGeneration(): number {
  currentSessionGeneration++;
  // Clear cached registration state on every session boundary (logout, wipe, account switch)
  // so re-authenticating as the same or another user always re-binds Device.sessionId cleanly.
  lastRegisteredUserId = null;
  lastRegisteredPushToken = null;
  pendingRegistrationUserId = null;
  return currentSessionGeneration;
}

export function getCurrentSessionGeneration(): number {
  return currentSessionGeneration;
}

// Global listener subscription references to prevent duplicate listeners
let responseSubscription: { remove: () => void } | null = null;
let receivedSubscription: { remove: () => void } | null = null;
let isHandlerInitialized = false;

/** Maximum age of a notification payload accepted for tap/foreground routing (7 days, P2-5). */
export const NOTIFICATION_PAYLOAD_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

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
 * Phase 1: Unconditional Device Session Registration.
 * Guarantees that a Device record is created or updated in the Directory DB for the active session,
 * regardless of whether push notification permissions are granted or denied (BUG-021).
 */
export async function syncDeviceRecord(
  userId: string,
  options?: { expoPushToken?: string | null }
): Promise<DeviceRegistrationResult> {
  if (!userId || !userId.trim()) {
    return { success: false, reason: 'UNKNOWN_ERROR', error: 'Missing userId for registration' };
  }

  const initialGen = currentSessionGeneration;
  try {
    const deviceId = await getOrCreateDeviceId();
    const platform = Platform.OS === 'android' ? 'android' : Platform.OS === 'ios' ? 'ios' : 'web';

    const res = await registerDevice(deviceId, {
      platform,
      appVersion: APP_VERSION,
      expoPushToken: options?.expoPushToken,
    });

    if (initialGen !== currentSessionGeneration) {
      return { success: false, reason: 'UNKNOWN_ERROR', error: 'Session generation expired' };
    }

    if (!res.success) {
      console.warn('[NOTIFICATIONS] Backend device session registration failed:', res.error?.message);
      return {
        success: false,
        reason: 'SERVER_REGISTRATION_FAILED',
        deviceId,
        error: res.error,
      };
    }

    return {
      success: true,
      deviceId,
      token: options?.expoPushToken ?? null,
    };
  } catch (err) {
    console.warn('[NOTIFICATIONS] Unexpected error in syncDeviceRecord:', err);
    return {
      success: false,
      reason: 'UNKNOWN_ERROR',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Registers device with backend (PUT /v1/me/devices/:deviceId) upon authentication.
 *
 * Guarantees:
 * - Two-Phase Registration: Phase 1 unconditionally creates/updates Device record (BUG-021).
 * - Phase 2 requests notification permissions and syncs push token if available.
 * - Non-blocking: Denied permissions never throw or prevent login/session restore.
 * - Deduplicates: skips redundant requests if already registered for the same user and token.
 * - Fenced: Drops stale asynchronous responses if session generation changed in flight.
 */
export async function registerDeviceNotifications(
  userId: string
): Promise<DeviceRegistrationResult> {
  if (!userId || !userId.trim()) {
    return { success: false, reason: 'UNKNOWN_ERROR', error: 'Missing userId for registration' };
  }

  if (isRegistering) {
    // Queue the latest userId so rapid account switches on a shared device
    // always complete registration once the in-flight call exits.
    pendingRegistrationUserId = userId;
    return { success: false, reason: 'UNKNOWN_ERROR', error: 'Registration already in flight' };
  }

  if (lastRegisteredUserId === userId && lastRegisteredPushToken) {
    return {
      success: true,
      token: lastRegisteredPushToken,
      deviceId: await getOrCreateDeviceId(),
      reason: 'ALREADY_REGISTERED',
    };
  }

  isRegistering = true;
  const initialGen = currentSessionGeneration;

  try {
    // 1. Phase 1: Unconditional Device Session Sync (BUG-021)
    const deviceSync = await syncDeviceRecord(userId);
    if (!deviceSync.success && deviceSync.reason === 'SERVER_REGISTRATION_FAILED') {
      console.warn('[NOTIFICATIONS] Initial device session sync warning:', deviceSync.error);
    }

    if (initialGen !== currentSessionGeneration) {
      return { success: false, reason: 'UNKNOWN_ERROR', error: 'Session generation expired' };
    }

    // 2. Configure Android notification channels (no custom sound warning - BUG-013)
    await initializeAndroidNotificationChannels();

    // 3. Phase 2: Check & Request Push Permissions
    const permission = await requestNotificationPermissions();
    if (!permission.granted) {
      return {
        success: false,
        reason: 'PERMISSION_DENIED',
        deviceId: deviceSync.deviceId,
        error: `Notification permission status: ${permission.status}`,
      };
    }

    // 4. Acquire Expo Push Token
    const pushToken = await getExpoPushToken();
    if (!pushToken) {
      return {
        success: false,
        reason: 'TOKEN_UNAVAILABLE',
        deviceId: deviceSync.deviceId,
        error: 'Unable to retrieve valid Expo push token on this environment',
      };
    }

    if (initialGen !== currentSessionGeneration) {
      return { success: false, reason: 'UNKNOWN_ERROR', error: 'Session generation expired' };
    }

    const deviceId = deviceSync.deviceId ?? (await getOrCreateDeviceId());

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

    if (initialGen !== currentSessionGeneration) {
      return { success: false, reason: 'UNKNOWN_ERROR', error: 'Session generation expired' };
    }

    if (!res.success) {
      console.warn('[NOTIFICATIONS] Backend device registration failed:', res.error?.message);
      return {
        success: false,
        reason: 'SERVER_REGISTRATION_FAILED',
        deviceId,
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
    const queuedUserId = pendingRegistrationUserId;
    pendingRegistrationUserId = null;
    if (queuedUserId && queuedUserId !== lastRegisteredUserId) {
      void registerDeviceNotifications(queuedUserId);
    }
  }
}

/**
 * Unregisters device token from backend (DELETE /v1/me/devices/:deviceId) on logout.
 * Clears local registration cache so subsequent logins on shared devices re-register cleanly.
 * When expectedUserId is provided, ensures delayed cleanup cannot affect a newer session (AUTH-001).
 * Clears active notification tray banners on device.
 */
export async function unregisterDeviceNotifications(expectedUserId?: string): Promise<void> {
  bumpSessionGeneration();

  if (expectedUserId && lastRegisteredUserId && lastRegisteredUserId !== expectedUserId) {
    // Newer session belonging to a different user is already active; do not deregister!
    return;
  }

  lastRegisteredUserId = null;
  lastRegisteredPushToken = null;

  try {
    const driver = getNotificationDriver();
    if (typeof driver.dismissAllNotificationsAsync === 'function') {
      await driver.dismissAllNotificationsAsync().catch(() => {});
    }
  } catch {
    // Non-blocking
  }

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
  if (receivedSubscription) {
    receivedSubscription.remove();
    receivedSubscription = null;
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

  const rawId = obj.notificationLogId ?? obj.id;
  const notificationLogId =
    typeof rawId === 'string' && rawId.trim().length > 0 ? rawId.trim() : undefined;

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

  const rawRecipient = obj.recipientUserId ?? obj.recipientId ?? obj.userId;
  const recipientUserId =
    typeof rawRecipient === 'string' && rawRecipient.trim().length > 0
      ? rawRecipient.trim()
      : undefined;

  const rawSentAt = obj.sentAt ?? obj.createdAt;
  const sentAt =
    typeof rawSentAt === 'string' && rawSentAt.trim().length > 0
      ? rawSentAt.trim()
      : undefined;

  // Remote actionable notifications (with notificationLogId) strictly require valid recipient identity & timestamp
  if (notificationLogId) {
    if (!recipientUserId || typeof recipientUserId !== 'string' || recipientUserId.trim().length === 0) {
      return null;
    }
    if (!sentAt) {
      return null;
    }
  }

  // Enforce 7-day TTL and reject malformed/excessively future-dated timestamps (P2-5)
  if (sentAt) {
    const timestamp = new Date(sentAt).getTime();
    if (!Number.isFinite(timestamp)) {
      return null;
    }
    const ageMs = Date.now() - timestamp;
    if (ageMs > NOTIFICATION_PAYLOAD_MAX_AGE_MS || ageMs < -60 * 1000) {
      return null;
    }
  }

  // Determine target screen and parameters
  if (swapId) {
    return {
      notificationLogId,
      category: category ?? 'SWAPS',
      type,
      teamId,
      swapId,
      ...(recipientUserId ? { recipientUserId } : {}),
      ...(sentAt ? { sentAt } : {}),
      targetScreen: 'swap_detail',
      navigationParams: { swapId, teamId },
    };
  }

  if (category === 'SWAPS') {
    return {
      notificationLogId,
      category,
      type,
      teamId,
      ...(recipientUserId ? { recipientUserId } : {}),
      ...(sentAt ? { sentAt } : {}),
      targetScreen: 'swaps',
      navigationParams: { teamId },
    };
  }

  if (shiftId) {
    return {
      notificationLogId,
      category: category ?? 'SHIFTS',
      type,
      teamId,
      shiftId,
      ...(recipientUserId ? { recipientUserId } : {}),
      ...(sentAt ? { sentAt } : {}),
      targetScreen: 'shift_detail',
      navigationParams: { shiftId, teamId },
    };
  }

  if (category === 'SHIFTS') {
    return {
      notificationLogId,
      category,
      type,
      teamId,
      ...(recipientUserId ? { recipientUserId } : {}),
      ...(sentAt ? { sentAt } : {}),
      targetScreen: 'schedule',
      navigationParams: { teamId },
    };
  }

  if (category === 'BILLING') {
    return {
      notificationLogId,
      category,
      type,
      teamId,
      ...(recipientUserId ? { recipientUserId } : {}),
      ...(sentAt ? { sentAt } : {}),
      targetScreen: 'billing',
      navigationParams: { teamId },
    };
  }

  if (type?.toLowerCase().includes('setting') || (obj.category as string)?.toUpperCase() === 'SETTINGS') {
    return {
      notificationLogId,
      category,
      type,
      teamId,
      ...(recipientUserId ? { recipientUserId } : {}),
      ...(sentAt ? { sentAt } : {}),
      targetScreen: 'notification_settings',
      navigationParams: { teamId },
    };
  }

  // Fallback for unclassified notifications with valid team context
  if (teamId) {
    return {
      notificationLogId,
      category,
      type,
      teamId,
      ...(recipientUserId ? { recipientUserId } : {}),
      ...(sentAt ? { sentAt } : {}),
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
  onNotificationTap: (payload: ValidatedNotificationPayload) => void,
  onNotificationReceived?: (payload: ValidatedNotificationPayload) => void
): () => void {
  initializeForegroundNotificationHandler();

  if (responseSubscription) {
    responseSubscription.remove();
    responseSubscription = null;
  }
  if (receivedSubscription) {
    receivedSubscription.remove();
    receivedSubscription = null;
  }

  const driver = getNotificationDriver();

  responseSubscription = driver.addNotificationResponseReceivedListener((response) => {
    const rawData = response?.notification?.request?.content?.data;
    const validated = parseAndValidateNotificationPayload(rawData);
    if (validated) {
      onNotificationTap(validated);
    } else if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn('[NOTIFICATIONS] Received notification tap with unroutable payload');
    }
  });

  if (onNotificationReceived && typeof driver.addNotificationReceivedListener === 'function') {
    receivedSubscription = driver.addNotificationReceivedListener((notification) => {
      const rawData = notification?.request?.content?.data;
      const validated = parseAndValidateNotificationPayload(rawData);
      if (validated) {
        onNotificationReceived(validated);
      }
    });
  }

  return () => {
    if (responseSubscription) {
      responseSubscription.remove();
      responseSubscription = null;
    }
    if (receivedSubscription) {
      receivedSubscription.remove();
      receivedSubscription = null;
    }
  };
}

/**
 * Retrieves and validates the initial notification response that launched the app from a killed/closed state.
 * Returns null if the app was not launched by tapping a notification or if the payload is invalid/missing.
 */
export async function getInitialNotificationResponseAsync(): Promise<ValidatedNotificationPayload | null> {
  const driver = getNotificationDriver();
  try {
    const response = await driver.getLastNotificationResponseAsync();
    if (!response) {
      return null;
    }
    const rawData = response?.notification?.request?.content?.data;
    return parseAndValidateNotificationPayload(rawData);
  } catch (err) {
    console.warn('[NOTIFICATIONS] Error checking initial notification response:', err);
    return null;
  }
}

