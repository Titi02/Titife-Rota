/**
 * Unit Tests: Notification Recipient Resolver (Stage 2.2A)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.8 (FR-111, FR-114, FR-116), Section 5.9 (FR-128, FR-129, FR-133)
 * - PRD Section 6.4 (Send Decision Steps 71, 72, 73, 75)
 * - 100% isolated unit tests with mock Prisma client; zero external database connections.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  NotificationRecipientResolver,
  DEFAULT_RECIPIENT_SETTINGS,
} from '../../modules/notifications/recipient.resolver.js';

describe('NotificationRecipientResolver (Stage 2.2A Foundation)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('resolves explicit user settings and active registered devices', async () => {
    const mockUserSettings = {
      userId: 'user-barista',
      timeZone: 'Africa/Lagos',
      language: 'en',
      theme: 'DARK',
      quietHoursEnabled: true,
      quietHoursStart: '23:00',
      quietHoursEnd: '06:00',
      notifyShifts: true,
      notifySwaps: false,
      notifyBilling: false,
    };

    const mockDevices = [
      {
        id: 'dev-1',
        userId: 'user-barista',
        deviceId: 'phone-android-1',
        platform: 'android',
        appVersion: '1.0.0',
        expoPushToken: 'ExponentPushToken[barista-android-token]',
        sessionId: 'session-barista-123',
        lastSeenAt: new Date('2026-11-15T09:00:00.000Z'),
      },
    ];

    const mockPrisma: any = {
      userSettings: {
        findUnique: vi.fn().mockResolvedValue(mockUserSettings),
      },
      device: {
        findMany: vi.fn().mockResolvedValue(mockDevices),
      },
    };

    const resolver = new NotificationRecipientResolver({
      directoryPrisma: mockPrisma,
    });

    const result = await resolver.resolveRecipient('user-barista');

    expect(result.userId).toBe('user-barista');
    expect(result.settings.timeZone).toBe('Africa/Lagos');
    expect(result.settings.theme).toBe('DARK');
    expect(result.settings.quietHours).toEqual({
      enabled: true,
      start: '23:00',
      end: '06:00',
    });
    expect(result.settings.notify).toEqual({
      shifts: true,
      swaps: false,
      billing: false,
    });

    expect(result.hasActiveDevices).toBe(true);
    expect(result.activePushTokens).toEqual(['ExponentPushToken[barista-android-token]']);
    expect(result.devices.length).toBe(1);
    expect(result.devices[0].sessionId).toBe('session-barista-123');

    expect(mockPrisma.userSettings.findUnique).toHaveBeenCalledWith({
      where: { userId: 'user-barista' },
    });
    expect(mockPrisma.device.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-barista',
        expoPushToken: { not: null },
      },
      orderBy: { lastSeenAt: 'desc' },
    });
  });

  it('falls back to PRD defaults when user has no UserSettings row (FR-129)', async () => {
    const mockPrisma: any = {
      userSettings: {
        findUnique: vi.fn().mockResolvedValue(null), // No row in DB
      },
      device: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const resolver = new NotificationRecipientResolver({
      directoryPrisma: mockPrisma,
    });

    const result = await resolver.resolveRecipient('user-new');

    expect(result.userId).toBe('user-new');
    expect(result.settings.timeZone).toBe(DEFAULT_RECIPIENT_SETTINGS.timeZone); // 'UTC'
    expect(result.settings.theme).toBe('SYSTEM');
    expect(result.settings.quietHours.enabled).toBe(false);
    expect(result.settings.quietHours.start).toBe('22:00');
    expect(result.settings.quietHours.end).toBe('07:00');
    expect(result.settings.notify.shifts).toBe(true);
    expect(result.settings.notify.swaps).toBe(true);
    expect(result.settings.notify.billing).toBe(true);
    expect(result.hasActiveDevices).toBe(false);
    expect(result.activePushTokens).toEqual([]);
  });

  it('deduplicates identical tokens across multiple device records', async () => {
    const mockDevices = [
      {
        id: 'dev-1',
        userId: 'user-barista',
        deviceId: 'phone-android-1',
        platform: 'android',
        appVersion: '1.0.0',
        expoPushToken: 'ExponentPushToken[shared-token-12345678901234567890]',
        lastSeenAt: new Date('2026-11-15T09:00:00.000Z'),
      },
      {
        id: 'dev-2',
        userId: 'user-barista',
        deviceId: 'phone-android-old',
        platform: 'android',
        appVersion: '0.9.0',
        expoPushToken: 'ExponentPushToken[shared-token-12345678901234567890]', // Identical token
        lastSeenAt: new Date('2026-11-10T09:00:00.000Z'),
      },
    ];

    const mockPrisma: any = {
      userSettings: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      device: {
        findMany: vi.fn().mockResolvedValue(mockDevices),
      },
    };

    const resolver = new NotificationRecipientResolver({
      directoryPrisma: mockPrisma,
    });

    const result = await resolver.resolveRecipient('user-barista');

    // Token set should deduplicate to exactly 1 token
    expect(result.activePushTokens).toEqual([
      'ExponentPushToken[shared-token-12345678901234567890]',
    ]);
    expect(result.hasActiveDevices).toBe(true);
    expect(result.devices.length).toBe(2);
  });

  it('filters out malformed or non-Expo push tokens', async () => {
    const mockDevices = [
      {
        id: 'dev-1',
        userId: 'user-barista',
        deviceId: 'phone-valid',
        platform: 'android',
        appVersion: '1.0.0',
        expoPushToken: 'ExponentPushToken[valid-token-12345678901234567890]',
        lastSeenAt: new Date(),
      },
      {
        id: 'dev-2',
        userId: 'user-barista',
        deviceId: 'phone-invalid',
        platform: 'android',
        appVersion: '1.0.0',
        expoPushToken: 'bad-token', // Malformed, not an Expo token
        lastSeenAt: new Date(),
      },
    ];

    const mockPrisma: any = {
      userSettings: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      device: {
        findMany: vi.fn().mockResolvedValue(mockDevices),
      },
    };

    const resolver = new NotificationRecipientResolver({
      directoryPrisma: mockPrisma,
    });

    const tokens = await resolver.resolvePushTokens('user-barista');

    expect(tokens).toEqual(['ExponentPushToken[valid-token-12345678901234567890]']);
  });

  it('enforces recipient isolation and queries solely for the designated recipient', async () => {
    const mockPrisma: any = {
      userSettings: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      device: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };

    const resolver = new NotificationRecipientResolver({
      directoryPrisma: mockPrisma,
    });

    await resolver.resolveRecipient('user-target-only');

    expect(mockPrisma.userSettings.findUnique).toHaveBeenCalledWith({
      where: { userId: 'user-target-only' },
    });
    expect(mockPrisma.device.findMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-target-only',
        expoPushToken: { not: null },
      },
      orderBy: { lastSeenAt: 'desc' },
    });
  });

  it('rejects with descriptive error if userId is missing or empty', async () => {
    const resolver = new NotificationRecipientResolver({
      directoryPrisma: {} as any,
    });

    await expect(resolver.resolveRecipient('')).rejects.toThrow(
      'Valid userId is required'
    );
    await expect(resolver.resolveRecipient('   ')).rejects.toThrow(
      'Valid userId is required'
    );
    await expect(resolver.resolveRecipient(null as any)).rejects.toThrow(
      'Valid userId is required'
    );
  });

  it('rejects if directory database client is unavailable', async () => {
    const resolver = new NotificationRecipientResolver({
      directoryPrisma: () => null,
    });

    await expect(resolver.resolveRecipient('user-1')).rejects.toThrow(
      'Directory database client is unavailable'
    );
  });
});
