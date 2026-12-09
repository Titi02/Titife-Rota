import { describe, it, expect, vi, beforeEach } from 'vitest';
import { SettingsService } from '../../modules/settings/settings.service.js';

describe('SettingsService Device Session Fencing & Token Hygiene', () => {
  let mockPrisma: any;
  let service: SettingsService;
  let deviceStore: Map<string, any>;
  let sessionStore: Map<string, { createdAt: Date; revokedAt: Date | null }>;

  beforeEach(() => {
    deviceStore = new Map();
    sessionStore = new Map();

    sessionStore.set('session-1', { createdAt: new Date('2026-11-27T10:00:00.000Z'), revokedAt: null });
    sessionStore.set('session-2', { createdAt: new Date('2026-11-27T11:00:00.000Z'), revokedAt: null });
    sessionStore.set('session-revoked', { createdAt: new Date('2026-11-27T09:00:00.000Z'), revokedAt: new Date('2026-11-27T09:30:00.000Z') });

    mockPrisma = {
      $transaction: vi.fn(async (cb: any) => cb(mockPrisma)),
      refreshToken: {
        findFirst: vi.fn(async ({ where }: { where: { familyId: string } }) => {
          const sess = sessionStore.get(where.familyId);
          if (!sess) return null;
          return {
            familyId: where.familyId,
            createdAt: sess.createdAt,
            revokedAt: sess.revokedAt,
          };
        }),
      },
      device: {
        findUnique: vi.fn(async ({ where }: { where: { userId_deviceId: { userId: string; deviceId: string } } }) => {
          const key = `${where.userId_deviceId.userId}:${where.userId_deviceId.deviceId}`;
          return deviceStore.get(key) ?? null;
        }),
        upsert: vi.fn(async ({ where, create, update }: any) => {
          const key = `${where.userId_deviceId.userId}:${where.userId_deviceId.deviceId}`;
          const existing = deviceStore.get(key);
          const record = existing ? { ...existing, ...update } : { ...create };
          deviceStore.set(key, record);
          return record;
        }),
        updateMany: vi.fn(async ({ where, data }: any) => {
          let count = 0;
          for (const [key, dev] of deviceStore.entries()) {
            if (dev.expoPushToken === where.expoPushToken) {
              if (where.NOT && dev.userId === where.NOT.userId && dev.deviceId === where.NOT.deviceId) {
                continue;
              }
              deviceStore.set(key, { ...dev, ...data });
              count++;
            }
          }
          return { count };
        }),
        delete: vi.fn(async ({ where }: any) => {
          const key = `${where.userId_deviceId.userId}:${where.userId_deviceId.deviceId}`;
          deviceStore.delete(key);
          return {};
        }),
        deleteMany: vi.fn(async ({ where }: any) => {
          const key = `${where.userId}:${where.deviceId}`;
          const dev = deviceStore.get(key);
          if (dev) {
            if (!where.sessionId || dev.sessionId === where.sessionId) {
              deviceStore.delete(key);
              return { count: 1 };
            }
          }
          return { count: 0 };
        }),
      },
    };

    service = new SettingsService({
      directoryPrisma: () => mockPrisma,
    });
  });

  it('preserves existing expoPushToken when input.expoPushToken is undefined', async () => {
    // 1. Initial registration with push token and session-1
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[active-token]',
    }, 'session-1');

    const initial = deviceStore.get('user-1:device-1');
    expect(initial.expoPushToken).toBe('ExponentPushToken[active-token]');
    expect(initial.sessionId).toBe('session-1');

    // 2. Subsequent unconditional device check where expoPushToken is omitted (undefined)
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.1',
    }, 'session-1');

    const updated = deviceStore.get('user-1:device-1');
    expect(updated.appVersion).toBe('1.0.1');
    expect(updated.expoPushToken).toBe('ExponentPushToken[active-token]'); // PRESERVED!
  });

  it('sets expoPushToken to null when explicitly passed null', async () => {
    // Initial registration with token
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[active-token]',
    }, 'session-1');

    // Explicit revocation: expoPushToken = null
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: null,
    }, 'session-1');

    const updated = deviceStore.get('user-1:device-1');
    expect(updated.expoPushToken).toBeNull();
  });

  it('unregisters device when sessionId matches active session', async () => {
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[token]',
    }, 'session-1');

    expect(deviceStore.has('user-1:device-1')).toBe(true);

    // Matching session unregisters
    await service.unregisterDevice('user-1', 'device-1', 'session-1');
    expect(deviceStore.has('user-1:device-1')).toBe(false);
  });

  it('protects newer session against delayed deregistration request from older session', async () => {
    // Session 1 registers
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[old-token]',
    }, 'session-1');

    // User logs in again, creating Session 2 on the same physical device
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[new-token]',
    }, 'session-2');

    expect(deviceStore.get('user-1:device-1').sessionId).toBe('session-2');
    expect(deviceStore.get('user-1:device-1').expoPushToken).toBe('ExponentPushToken[new-token]');

    // Delayed logout request from Session 1 arrives
    await service.unregisterDevice('user-1', 'device-1', 'session-1');

    // Fencing ensures Session 2 registration and token are 100% PRESERVED!
    expect(deviceStore.has('user-1:device-1')).toBe(true);
    expect(deviceStore.get('user-1:device-1').sessionId).toBe('session-2');
    expect(deviceStore.get('user-1:device-1').expoPushToken).toBe('ExponentPushToken[new-token]');
  });

  it('suppresses delayed registration from an older session when a newer session is active', async () => {
    // Newer session (session-2, 11:00) registers first
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[session2-token]',
    }, 'session-2');

    expect(deviceStore.get('user-1:device-1').sessionId).toBe('session-2');

    // Delayed in-flight registration from older session (session-1, 10:00) arrives
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[stale-token]',
    }, 'session-1');

    // Newer session-2 registration and token are untouched!
    expect(deviceStore.get('user-1:device-1').sessionId).toBe('session-2');
    expect(deviceStore.get('user-1:device-1').expoPushToken).toBe('ExponentPushToken[session2-token]');
  });

  it('rejects registration attempt from a revoked session with 401 SESSION_REVOKED', async () => {
    await expect(
      service.registerDevice('user-1', 'device-1', {
        platform: 'android',
        appVersion: '1.0.0',
        expoPushToken: 'ExponentPushToken[revoked-token]',
      }, 'session-revoked')
    ).rejects.toThrowError(expect.objectContaining({ code: 'SESSION_REVOKED', status: 401 }));
  });

  it('rejects device registration and unregistration when sessionId is missing with 401 UNAUTHORIZED', async () => {
    await expect(
      service.registerDevice('user-1', 'device-1', {
        platform: 'android',
        appVersion: '1.0.0',
      }, '' as any)
    ).rejects.toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED', status: 401 }));

    await expect(
      service.registerDevice('user-1', 'device-1', {
        platform: 'android',
        appVersion: '1.0.0',
      }, undefined)
    ).rejects.toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED', status: 401 }));

    await expect(
      service.unregisterDevice('user-1', 'device-1', undefined)
    ).rejects.toThrowError(expect.objectContaining({ code: 'UNAUTHORIZED', status: 401 }));
  });

  it('preserves immutable session ordering across refresh-token rotation', async () => {
    // Session 1 is created at 10:00 (root token)
    // Session 2 is created at 11:00 (root token)
    // Even if Session 1 rotates tokens at 11:30, findFirst with orderBy: { createdAt: 'asc' } returns root (10:00)
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[s2]',
    }, 'session-2');

    // Stale Session 1 tries to register using rotated token credentials
    await service.registerDevice('user-1', 'device-1', {
      platform: 'android',
      appVersion: '1.0.0',
      expoPushToken: 'ExponentPushToken[s1-rotated]',
    }, 'session-1');

    // Registration remains session-2 because root createdAt for session-1 (10:00) < session-2 (11:00)
    expect(deviceStore.get('user-1:device-1').sessionId).toBe('session-2');
    expect(deviceStore.get('user-1:device-1').expoPushToken).toBe('ExponentPushToken[s2]');
  });
});
