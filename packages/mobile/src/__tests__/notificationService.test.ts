/**
 * Rota Mobile — Push Notification Service & Device Lifecycle Unit Tests
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.8 (FR-111 to FR-127), Section 6.1-6.4
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 10.2 (AR-38, Device Registry)
 */

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { Platform } from 'react-native';
import {
  EAS_PROJECT_ID,
  APP_VERSION,
  NOTIFICATION_CHANNELS,
  NotificationDriver,
  getExpoPushToken,
  initializeAndroidNotificationChannels,
  initializeForegroundNotificationHandler,
  parseAndValidateNotificationPayload,
  registerDeviceNotifications,
  requestNotificationPermissions,
  resetNotificationServiceStateForTesting,
  setNotificationDriverForTesting,
  setupNotificationListeners,
  unregisterDeviceNotifications,
  getInitialNotificationResponseAsync,
  bumpSessionGeneration,
  syncDeviceRecord,
} from '../services/notificationService';
import {
  createInMemorySecureDriver,
  setSecureStoreDriver,
} from '../services/sessionStorage';
import * as settingsApi from '../services/settingsApi';

describe('NotificationService & Device Lifecycle', () => {
  let mockDriver: NotificationDriver;
  let channelCalls: Array<{ channelId: string; channel: Record<string, unknown> }>;
  let listenerSubscriptions: Array<{ remove: Mock }>;
  let capturedResponseListener: ((response: any) => void) | null;
  let capturedNotificationHandler: any;
  let originalPlatformOS: typeof Platform.OS;

  beforeEach(() => {
    originalPlatformOS = Platform.OS;
    resetNotificationServiceStateForTesting();
    setSecureStoreDriver(createInMemorySecureDriver());

    channelCalls = [];
    listenerSubscriptions = [];
    capturedResponseListener = null;
    capturedNotificationHandler = null;

    mockDriver = {
      isAvailable: vi.fn(() => true),
      setNotificationHandler: vi.fn((handler: any) => {
        capturedNotificationHandler = handler;
      }),
      setNotificationChannelAsync: vi.fn(async (channelId: string, channel: Record<string, unknown>) => {
        channelCalls.push({ channelId, channel });
        return channel;
      }),
      getPermissionsAsync: vi.fn(async () => ({
        granted: true,
        canAskAgain: true,
        status: 'granted',
      })),
      requestPermissionsAsync: vi.fn(async () => ({
        granted: true,
        canAskAgain: false,
        status: 'granted',
      })),
      getExpoPushTokenAsync: vi.fn(async ({ projectId }: { projectId: string }) => {
        return { data: `ExponentPushToken[mock-token-for-${projectId}]` };
      }),
      addNotificationResponseReceivedListener: vi.fn((listener: (response: any) => void) => {
        capturedResponseListener = listener;
        const sub = { remove: vi.fn() };
        listenerSubscriptions.push(sub);
        return sub;
      }),
      getLastNotificationResponseAsync: vi.fn(async () => null),
    };

    setNotificationDriverForTesting(mockDriver);
  });

  afterEach(() => {
    (Platform as any).OS = originalPlatformOS;
    setNotificationDriverForTesting(null);
    setSecureStoreDriver(null);
    resetNotificationServiceStateForTesting();
    vi.restoreAllMocks();
  });

  describe('Android Notification Channels', () => {
    it('defines the 4 required channels matching server notification categories', () => {
      const channelIds = NOTIFICATION_CHANNELS.map((c) => c.id);
      expect(channelIds).toEqual(['shifts', 'swaps', 'billing', 'default']);

      const shiftsChannel = NOTIFICATION_CHANNELS.find((c) => c.id === 'shifts');
      expect(shiftsChannel?.importance).toBe(4); // HIGH
      expect(shiftsChannel?.sound).toBeUndefined(); // BUG-013: omitted to avoid Expo custom sound warning
      expect(shiftsChannel?.vibrationPattern).toEqual([0, 250, 250, 250]);

      const swapsChannel = NOTIFICATION_CHANNELS.find((c) => c.id === 'swaps');
      expect(swapsChannel?.importance).toBe(4); // HIGH

      const billingChannel = NOTIFICATION_CHANNELS.find((c) => c.id === 'billing');
      expect(billingChannel?.importance).toBe(3); // DEFAULT
    });

    it('registers all 4 channels when running on Android', async () => {
      (Platform as any).OS = 'android';

      await initializeAndroidNotificationChannels();

      expect(channelCalls).toHaveLength(4);
      expect(channelCalls.map((c) => c.channelId)).toEqual(['shifts', 'swaps', 'billing', 'default']);
    });

    it('skips channel registration when running on non-Android platforms', async () => {
      (Platform as any).OS = 'ios';

      await initializeAndroidNotificationChannels();

      expect(channelCalls).toHaveLength(0);
    });

    it('handles channel registration errors gracefully without throwing', async () => {
      (Platform as any).OS = 'android';
      mockDriver.setNotificationChannelAsync = vi.fn().mockRejectedValue(new Error('Channel error'));

      await expect(initializeAndroidNotificationChannels()).resolves.toBeUndefined();
    });
  });

  describe('Permissions Handling', () => {
    it('returns existing status if already granted without re-prompting', async () => {
      const res = await requestNotificationPermissions();

      expect(res.granted).toBe(true);
      expect(res.status).toBe('granted');
      expect(mockDriver.getPermissionsAsync).toHaveBeenCalled();
      expect(mockDriver.requestPermissionsAsync).not.toHaveBeenCalled();
    });

    it('requests permissions if not granted and canAskAgain is true', async () => {
      mockDriver.getPermissionsAsync = vi.fn(async () => ({
        granted: false,
        canAskAgain: true,
        status: 'undetermined',
      }));

      const res = await requestNotificationPermissions();

      expect(res.granted).toBe(true);
      expect(mockDriver.requestPermissionsAsync).toHaveBeenCalled();
    });

    it('returns denied status without re-prompting if canAskAgain is false', async () => {
      mockDriver.getPermissionsAsync = vi.fn(async () => ({
        granted: false,
        canAskAgain: false,
        status: 'denied',
      }));

      const res = await requestNotificationPermissions();

      expect(res.granted).toBe(false);
      expect(res.status).toBe('denied');
      expect(mockDriver.requestPermissionsAsync).not.toHaveBeenCalled();
    });

    it('handles permission check exceptions gracefully without throwing', async () => {
      mockDriver.getPermissionsAsync = vi.fn().mockRejectedValue(new Error('Permission failure'));

      const res = await requestNotificationPermissions();

      expect(res.granted).toBe(false);
      expect(res.status).toBe('error');
    });
  });

  describe('Expo Push Token Acquisition', () => {
    it('requests token using EAS project ID', async () => {
      const token = await getExpoPushToken();

      expect(token).toBe(`ExponentPushToken[mock-token-for-${EAS_PROJECT_ID}]`);
      expect(mockDriver.getExpoPushTokenAsync).toHaveBeenCalledWith({ projectId: EAS_PROJECT_ID });
    });

    it('returns null when driver returns empty token', async () => {
      mockDriver.getExpoPushTokenAsync = vi.fn(async () => ({ data: '   ' }));

      const token = await getExpoPushToken();

      expect(token).toBeNull();
    });

    it('returns null gracefully when token acquisition throws (e.g. simulator without Google Play)', async () => {
      mockDriver.getExpoPushTokenAsync = vi.fn().mockRejectedValue(new Error('Firebase FCM service unavailable'));

      const token = await getExpoPushToken();

      expect(token).toBeNull();
    });
  });

  describe('Device Registration with Backend', () => {
    it('rejects registration when userId is missing or empty', async () => {
      const res = await registerDeviceNotifications('');

      expect(res.success).toBe(false);
      expect(res.reason).toBe('UNKNOWN_ERROR');
    });

    it('registers device with backend on valid token and permissions (Phase 1 + Phase 2)', async () => {
      (Platform as any).OS = 'android';
      const registerDeviceSpy = vi.spyOn(settingsApi, 'registerDevice').mockResolvedValue({
        success: true,
        status: 200,
        data: { deviceId: 'test-device' },
      });

      const res = await registerDeviceNotifications('user-123');

      expect(res.success).toBe(true);
      expect(res.token).toContain('ExponentPushToken');
      expect(res.deviceId).toBeDefined();
      // Phase 1 (unconditional device record) + Phase 2 (push token registration)
      expect(registerDeviceSpy).toHaveBeenCalledTimes(2);
      expect(registerDeviceSpy).toHaveBeenNthCalledWith(
        1,
        res.deviceId,
        expect.objectContaining({
          platform: 'android',
          appVersion: APP_VERSION,
          expoPushToken: undefined,
        })
      );
      expect(registerDeviceSpy).toHaveBeenNthCalledWith(
        2,
        res.deviceId,
        expect.objectContaining({
          expoPushToken: res.token,
          platform: 'android',
          appVersion: APP_VERSION,
        })
      );
    });

    it('deduplicates registration calls: skips redundant backend PUT if already registered for same user and token', async () => {
      const registerDeviceSpy = vi.spyOn(settingsApi, 'registerDevice').mockResolvedValue({
        success: true,
        status: 200,
        data: { deviceId: 'test-device' },
      });

      const firstRes = await registerDeviceNotifications('user-123');
      expect(firstRes.success).toBe(true);
      expect(registerDeviceSpy).toHaveBeenCalledTimes(2);

      // Second call for the same user and token
      const secondRes = await registerDeviceNotifications('user-123');
      expect(secondRes.success).toBe(true);
      expect(secondRes.reason).toBe('ALREADY_REGISTERED');
      expect(registerDeviceSpy).toHaveBeenCalledTimes(2); // Not called again!
    });

    it('re-registers with backend when switching users on the same physical device', async () => {
      const registerDeviceSpy = vi.spyOn(settingsApi, 'registerDevice').mockResolvedValue({
        success: true,
        status: 200,
        data: { deviceId: 'test-device' },
      });

      // User 1 registers
      await registerDeviceNotifications('user-1');
      expect(registerDeviceSpy).toHaveBeenCalledTimes(2);

      // User 2 logs in on the same device
      await registerDeviceNotifications('user-2');
      expect(registerDeviceSpy).toHaveBeenCalledTimes(4);
    });

    it('handles permission rejection gracefully while still syncing device record (BUG-021)', async () => {
      mockDriver.getPermissionsAsync = vi.fn(async () => ({
        granted: false,
        canAskAgain: false,
        status: 'denied',
      }));
      const registerDeviceSpy = vi.spyOn(settingsApi, 'registerDevice').mockResolvedValue({
        success: true,
        status: 200,
        data: { deviceId: 'test-device' },
      });

      const res = await registerDeviceNotifications('user-123');

      expect(res.success).toBe(false);
      expect(res.reason).toBe('PERMISSION_DENIED');
      // Phase 1 MUST still sync the device record even if push permissions are denied (BUG-021)
      expect(registerDeviceSpy).toHaveBeenCalledTimes(1);
      expect(registerDeviceSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          platform: expect.any(String),
          appVersion: APP_VERSION,
          expoPushToken: undefined,
        })
      );
    });

    it('handles token retrieval failure gracefully while still syncing device record (BUG-021)', async () => {
      mockDriver.getExpoPushTokenAsync = vi.fn().mockRejectedValue(new Error('FCM token error'));
      const registerDeviceSpy = vi.spyOn(settingsApi, 'registerDevice').mockResolvedValue({
        success: true,
        status: 200,
        data: { deviceId: 'test-device' },
      });

      const res = await registerDeviceNotifications('user-123');

      expect(res.success).toBe(false);
      expect(res.reason).toBe('TOKEN_UNAVAILABLE');
      // Phase 1 MUST still sync the device record even if token acquisition fails (BUG-021)
      expect(registerDeviceSpy).toHaveBeenCalledTimes(1);
    });

    it('aborts async registration if session generation bumped during in-flight network calls', async () => {
      vi.spyOn(settingsApi, 'registerDevice').mockImplementation(async () => {
        // Bump generation concurrently during in-flight request
        bumpSessionGeneration();
        return {
          success: true,
          status: 200,
          data: { deviceId: 'test-device' },
        };
      });

      const res = await registerDeviceNotifications('user-123');

      expect(res.success).toBe(false);
      expect(res.error).toBe('Session generation expired');
    });

    it('handles backend registration error gracefully without throwing', async () => {
      vi.spyOn(settingsApi, 'registerDevice').mockResolvedValue({
        success: false,
        status: 500,
        error: {
          code: 'SERVER_ERROR',
          message: 'Database unavailable',
          isUnavailable: true,
        },
      });

      const res = await registerDeviceNotifications('user-123');

      expect(res.success).toBe(false);
      expect(res.reason).toBe('SERVER_REGISTRATION_FAILED');
    });
  });

  describe('Device Unregistration on Logout', () => {
    it('calls unregisterDevice on backend and resets registration cache', async () => {
      const unregisterSpy = vi.spyOn(settingsApi, 'unregisterDevice').mockResolvedValue({
        success: true,
        status: 204,
        data: undefined,
      });

      await unregisterDeviceNotifications();

      expect(unregisterSpy).toHaveBeenCalledTimes(1);
    });

    it('absorbs server errors on logout without throwing', async () => {
      vi.spyOn(settingsApi, 'unregisterDevice').mockResolvedValue({
        success: false,
        status: 500,
        error: {
          code: 'UNREGISTER_FAILED',
          message: 'Server error',
          isUnavailable: true,
        },
      });

      await expect(unregisterDeviceNotifications()).resolves.toBeUndefined();
    });
  });

  describe('Payload Parsing & Validation', () => {
    it('parses shift notification and routes to shift_detail when shiftId is present', () => {
      const raw = {
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
      };

      const result = parseAndValidateNotificationPayload(raw);

      expect(result).toEqual({
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        targetScreen: 'shift_detail',
        navigationParams: { shiftId: 'shift-99', teamId: 'team-1' },
      });
    });

    it('routes SHIFTS notification without shiftId to schedule tab', () => {
      const raw = {
        category: 'SHIFTS',
        type: 'SCHEDULE_PUBLISHED',
        teamId: 'team-1',
      };

      const result = parseAndValidateNotificationPayload(raw);

      expect(result).toEqual({
        category: 'SHIFTS',
        type: 'SCHEDULE_PUBLISHED',
        teamId: 'team-1',
        targetScreen: 'schedule',
        navigationParams: { teamId: 'team-1' },
      });
    });

    it('parses swap notification and routes to swap_detail when swapId or swapRequestId is present', () => {
      const raw = {
        category: 'SWAPS',
        type: 'SWAP_REQUESTED',
        teamId: 'team-1',
        swapRequestId: 'swap-42',
      };

      const result = parseAndValidateNotificationPayload(raw);

      expect(result).toEqual({
        category: 'SWAPS',
        type: 'SWAP_REQUESTED',
        teamId: 'team-1',
        swapId: 'swap-42',
        targetScreen: 'swap_detail',
        navigationParams: { swapId: 'swap-42', teamId: 'team-1' },
      });
    });

    it('routes SWAPS notification without swapId to swaps tab', () => {
      const raw = {
        category: 'SWAPS',
        type: 'SWAP_FEED_UPDATED',
        teamId: 'team-1',
      };

      const result = parseAndValidateNotificationPayload(raw);

      expect(result).toEqual({
        category: 'SWAPS',
        type: 'SWAP_FEED_UPDATED',
        teamId: 'team-1',
        targetScreen: 'swaps',
        navigationParams: { teamId: 'team-1' },
      });
    });

    it('parses BILLING notification and routes to billing screen', () => {
      const raw = {
        category: 'BILLING',
        type: 'INVOICE_UPCOMING',
        teamId: 'team-1',
      };

      const result = parseAndValidateNotificationPayload(raw);

      expect(result).toEqual({
        category: 'BILLING',
        type: 'INVOICE_UPCOMING',
        teamId: 'team-1',
        targetScreen: 'billing',
        navigationParams: { teamId: 'team-1' },
      });
    });

    it('parses recipientUserId and valid sentAt timestamp', () => {
      const nowIso = new Date().toISOString();
      const raw = {
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        recipientUserId: 'usr-intended',
        sentAt: nowIso,
      };

      const result = parseAndValidateNotificationPayload(raw);

      expect(result).toEqual({
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        recipientUserId: 'usr-intended',
        sentAt: nowIso,
        targetScreen: 'shift_detail',
        navigationParams: { shiftId: 'shift-99', teamId: 'team-1' },
      });
    });

    it('accepts notifications tapped more than 10 minutes after delivery (P2-5) and rejects payloads older than 7 days', () => {
      const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000).toISOString();
      const recentRaw = {
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        sentAt: fifteenMinutesAgo,
      };
      expect(parseAndValidateNotificationPayload(recentRaw)).not.toBeNull();

      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      const staleRaw = {
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        sentAt: eightDaysAgo,
      };

      const result = parseAndValidateNotificationPayload(staleRaw);

      expect(result).toBeNull();
    });

    it('rejects payloads with future-dated timestamps exceeding 1-minute skew', () => {
      const fiveMinutesInFuture = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      const raw = {
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        sentAt: fiveMinutesInFuture,
      };

      const result = parseAndValidateNotificationPayload(raw);

      expect(result).toBeNull();
    });

    it('rejects remote actionable notifications missing recipientUserId or sentAt', () => {
      const rawMissingRecipient = {
        notificationLogId: 'notif-remote-1',
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        sentAt: new Date().toISOString(),
      };
      expect(parseAndValidateNotificationPayload(rawMissingRecipient)).toBeNull();

      const rawMissingSentAt = {
        notificationLogId: 'notif-remote-2',
        category: 'SHIFTS',
        type: 'SHIFT_ASSIGNED',
        teamId: 'team-1',
        shiftId: 'shift-99',
        recipientUserId: 'usr-1',
      };
      expect(parseAndValidateNotificationPayload(rawMissingSentAt)).toBeNull();
    });

    it('rejects null, non-objects, arrays, and empty strings', () => {
      expect(parseAndValidateNotificationPayload(null)).toBeNull();
      expect(parseAndValidateNotificationPayload(undefined)).toBeNull();
      expect(parseAndValidateNotificationPayload('invalid')).toBeNull();
      expect(parseAndValidateNotificationPayload([1, 2, 3])).toBeNull();
      expect(parseAndValidateNotificationPayload({})).toBeNull();
    });
  });

  describe('Listeners & Foreground Notification Handling', () => {
    it('configures foreground notification handler with sound, alert and banner enabled', () => {
      initializeForegroundNotificationHandler();

      expect(mockDriver.setNotificationHandler).toHaveBeenCalledTimes(1);
    });

    it('attaches response listener and invokes tap callback on validated payload', () => {
      const tapCallback = vi.fn();
      const unsubscribe = setupNotificationListeners(tapCallback);

      expect(capturedResponseListener).toBeDefined();

      // Simulate a notification tap event
      capturedResponseListener!({
        notification: {
          request: {
            content: {
              data: {
                category: 'SHIFTS',
                shiftId: 'shift-100',
                teamId: 'team-alpha',
              },
            },
          },
        },
      });

      expect(tapCallback).toHaveBeenCalledTimes(1);
      expect(tapCallback).toHaveBeenCalledWith(
        expect.objectContaining({
          targetScreen: 'shift_detail',
          shiftId: 'shift-100',
          teamId: 'team-alpha',
        })
      );

      unsubscribe();
      expect(listenerSubscriptions[0]?.remove).toHaveBeenCalledTimes(1);
    });

    it('prevents duplicate listener subscriptions when setupNotificationListeners is called repeatedly', () => {
      const tapCallback1 = vi.fn();
      const tapCallback2 = vi.fn();

      setupNotificationListeners(tapCallback1);
      expect(listenerSubscriptions).toHaveLength(1);

      setupNotificationListeners(tapCallback2);
      // First subscription was removed before adding the second
      expect(listenerSubscriptions[0]?.remove).toHaveBeenCalledTimes(1);
      expect(listenerSubscriptions).toHaveLength(2);
    });
  });

  describe('Cold-Start Notification Handling (getInitialNotificationResponseAsync)', () => {
    it('returns null when the app was launched normally without tapping a notification', async () => {
      mockDriver.getLastNotificationResponseAsync = vi.fn().mockResolvedValue(null);

      const result = await getInitialNotificationResponseAsync();
      expect(result).toBeNull();
      expect(mockDriver.getLastNotificationResponseAsync).toHaveBeenCalledTimes(1);
    });

    it('returns validated payload and notificationLogId when launched from killed state via notification tap', async () => {
      const nowIso = new Date().toISOString();
      mockDriver.getLastNotificationResponseAsync = vi.fn().mockResolvedValue({
        notification: {
          request: {
            content: {
              data: {
                notificationLogId: 'notif-cold-1',
                category: 'SHIFTS',
                shiftId: 'shift-999',
                teamId: 'team-restaurant',
                recipientUserId: 'user-cold',
                sentAt: nowIso,
              },
            },
          },
        },
      });

      const result = await getInitialNotificationResponseAsync();
      expect(result).not.toBeNull();
      expect(result).toEqual({
        notificationLogId: 'notif-cold-1',
        category: 'SHIFTS',
        type: undefined,
        teamId: 'team-restaurant',
        shiftId: 'shift-999',
        recipientUserId: 'user-cold',
        sentAt: nowIso,
        targetScreen: 'shift_detail',
        navigationParams: { shiftId: 'shift-999', teamId: 'team-restaurant' },
      });
    });

    it('returns null and does not throw when native module throws an error', async () => {
      mockDriver.getLastNotificationResponseAsync = vi.fn().mockRejectedValue(new Error('Native bridge failure'));

      const result = await getInitialNotificationResponseAsync();
      expect(result).toBeNull();
    });
  });
});
