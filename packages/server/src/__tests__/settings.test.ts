/**
 * Unit & Integration Tests: User Settings, Devices & Account API (Stage SET-1)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 (FR-128 to FR-139), Section 10.4 & Section 11.2
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.js';
import { createAuthMiddleware } from '../middleware/auth.middleware.js';
import { createMeRouter } from '../routes/me.js';
import { SettingsService } from '../modules/settings/settings.service.js';
import { createSettingsController } from '../modules/settings/settings.controller.js';
import { signAccessToken } from '../modules/auth/token.service.js';
import { hashPassword, verifyPassword } from '../modules/auth/password.service.js';

interface TestDbState {
  users: Map<string, any>;
  userSettings: Map<string, any>;
  devices: Map<string, any>;
  refreshTokens: Map<string, any>;
}

function createTestDirectoryPrisma() {
  const state: TestDbState = {
    users: new Map(),
    userSettings: new Map(),
    devices: new Map(),
    refreshTokens: new Map(),
  };

  const prismaMock: any = {
    async $transaction(fnOrArray: any) {
      if (typeof fnOrArray === 'function') {
        return await fnOrArray(prismaMock);
      }
      if (Array.isArray(fnOrArray)) {
        return await Promise.all(fnOrArray);
      }
      return null;
    },

    user: {
      async findUnique({ where }: any) {
        if (where.id) {
          return state.users.get(where.id) ?? null;
        }
        if (where.email) {
          for (const u of state.users.values()) {
            if (u.email === where.email) return u;
          }
        }
        return null;
      },
      async update({ where, data }: any) {
        const u = state.users.get(where.id);
        if (!u) throw new Error('User not found');
        const updated = { ...u, ...data };
        if (data.authEpoch && typeof data.authEpoch === 'object' && 'increment' in data.authEpoch) {
          updated.authEpoch = (u.authEpoch || 0) + data.authEpoch.increment;
        }
        state.users.set(where.id, updated);
        return updated;
      },
    },

    userSettings: {
      async findUnique({ where }: any) {
        return state.userSettings.get(where.userId) ?? null;
      },
      async upsert({ where, create, update }: any) {
        const existing = state.userSettings.get(where.userId);
        const record = existing ? { ...existing, ...update } : { ...create };
        state.userSettings.set(where.userId, record);
        return record;
      },
    },

    device: {
      async findUnique({ where }: any) {
        const key = `${where.userId_deviceId.userId}:${where.userId_deviceId.deviceId}`;
        return state.devices.get(key) ?? null;
      },
      async upsert({ where, create, update }: any) {
        const key = `${where.userId_deviceId.userId}:${where.userId_deviceId.deviceId}`;
        const existing = state.devices.get(key);
        const record = existing ? { ...existing, ...update } : { ...create };
        state.devices.set(key, record);
        return record;
      },
      async delete({ where }: any) {
        const key = `${where.userId_deviceId.userId}:${where.userId_deviceId.deviceId}`;
        const existing = state.devices.get(key);
        if (!existing) throw new Error('Device not found');
        state.devices.delete(key);
        return existing;
      },
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const [key, dev] of state.devices.entries()) {
          const matchToken = !where.expoPushToken || dev.expoPushToken === where.expoPushToken;
          let matchNot = true;
          if (where.NOT) {
            if (dev.userId === where.NOT.userId && dev.deviceId === where.NOT.deviceId) {
              matchNot = false;
            }
          }
          if (matchToken && matchNot) {
            state.devices.set(key, { ...dev, ...data });
            count++;
          }
        }
        return { count };
      },
      async deleteMany({ where }: any) {
        let count = 0;
        for (const [key, dev] of state.devices.entries()) {
          if (!where.userId || dev.userId === where.userId) {
            state.devices.delete(key);
            count++;
          }
        }
        return { count };
      },
    },

    refreshToken: {
      async updateMany({ where, data }: any) {
        let count = 0;
        for (const [id, rt] of state.refreshTokens.entries()) {
          const matchUser = !where.userId || rt.userId === where.userId;
          let matchFamily = true;
          if (where.familyId && typeof where.familyId === 'object' && 'not' in where.familyId) {
            matchFamily = rt.familyId !== where.familyId.not;
          } else if (where.familyId) {
            matchFamily = rt.familyId === where.familyId;
          }
          const matchNotRevoked = where.revokedAt === null ? rt.revokedAt === null : true;

          if (matchUser && matchFamily && matchNotRevoked) {
            state.refreshTokens.set(id, { ...rt, ...data });
            count++;
          }
        }
        return { count };
      },
    },
  };

  return {
    prisma: prismaMock,
    state,
    reset: () => {
      state.users.clear();
      state.userSettings.clear();
      state.devices.clear();
      state.refreshTokens.clear();
    },
  };
}

describe('Stage SET-1: Backend User Settings, Devices & Account API', () => {
  const jwtSecret = '0123456789abcdef0123456789abcdef0123456789abcdef';
  const db = createTestDirectoryPrisma();

  function buildApp() {
    const authMiddleware = createAuthMiddleware({
      jwtSecret,
      prisma: db.prisma,
    });
    const settingsService = new SettingsService({
      directoryPrisma: db.prisma,
    });
    const settingsController = createSettingsController(settingsService);

    return createApp({
      meRouter: createMeRouter({ settingsController, authMiddleware }),
    });
  }

  function authHeader(userId: string, sid: string = 'fam-1', epoch: number = 0) {
    const token = signAccessToken({ sub: userId, sid, epoch }, jwtSecret);
    return `Bearer ${token}`;
  }

  beforeEach(() => {
    db.reset();
  });

  describe('1. Authentication Guards', () => {
    const app = buildApp();

    it('returns 401 UNAUTHORIZED on GET /v1/me/settings without token', async () => {
      const res = await request(app).get('/v1/me/settings');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('returns 401 UNAUTHORIZED on PATCH /v1/me/settings without token', async () => {
      const res = await request(app).patch('/v1/me/settings').send({ theme: 'DARK' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('returns 401 UNAUTHORIZED on PUT /v1/me/devices/:deviceId without token', async () => {
      const res = await request(app)
        .put('/v1/me/devices/dev-1')
        .send({ platform: 'android', appVersion: '1.0.0' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('returns 401 UNAUTHORIZED on DELETE /v1/me/devices/:deviceId without token', async () => {
      const res = await request(app).delete('/v1/me/devices/dev-1');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });

    it('returns 401 UNAUTHORIZED on POST /v1/me/password without token', async () => {
      const res = await request(app)
        .post('/v1/me/password')
        .send({ newPassword: 'new-valid-password-123' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('UNAUTHORIZED');
    });
  });

  describe('2. GET /v1/me/settings', () => {
    const app = buildApp();
    const userId = 'user-settings-test-1';

    beforeEach(() => {
      db.state.users.set(userId, {
        id: userId,
        email: 'ada@example.com',
        displayName: 'Ada Lovelace',
        authEpoch: 0,
        emailVerifiedAt: new Date(),
      });
    });

    it('returns canonical default settings when no UserSettings row exists (FR-128, FR-129)', async () => {
      const res = await request(app)
        .get('/v1/me/settings')
        .set('Authorization', authHeader(userId));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        timeZone: {
          value: 'UTC',
          updatedAt: expect.any(String),
        },
        language: {
          value: 'en',
          updatedAt: expect.any(String),
        },
        theme: {
          value: 'SYSTEM',
          updatedAt: expect.any(String),
        },
        quietHours: {
          enabled: false,
          start: '22:00',
          end: '07:00',
          updatedAt: expect.any(String),
        },
        notify: {
          shifts: {
            enabled: true,
            updatedAt: expect.any(String),
          },
          swaps: {
            enabled: true,
            updatedAt: expect.any(String),
          },
          billing: {
            enabled: true,
            updatedAt: expect.any(String),
          },
        },
      });

      // Assert created in DB
      expect(db.state.userSettings.get(userId)).toBeDefined();
      expect(db.state.userSettings.get(userId).timeZone).toBe('UTC');
    });

    it('returns existing user settings mapped to canonical nested structure (Section 10.2)', async () => {
      const tzTime = new Date('2026-10-01T12:00:00.000Z');
      const qhTime = new Date('2026-10-02T14:00:00.000Z');

      db.state.userSettings.set(userId, {
        userId,
        timeZone: 'Europe/London',
        timeZoneUpdatedAt: tzTime,
        language: 'en',
        languageUpdatedAt: tzTime,
        theme: 'DARK',
        themeUpdatedAt: tzTime,
        quietHoursEnabled: true,
        quietHoursStart: '23:00',
        quietHoursEnd: '06:00',
        quietHoursUpdatedAt: qhTime,
        notifyShifts: true,
        notifyShiftsUpdatedAt: tzTime,
        notifySwaps: false,
        notifySwapsUpdatedAt: tzTime,
        notifyBilling: true,
        notifyBillingUpdatedAt: tzTime,
      });

      const res = await request(app)
        .get('/v1/me/settings')
        .set('Authorization', authHeader(userId));

      expect(res.status).toBe(200);
      expect(res.body.timeZone.value).toBe('Europe/London');
      expect(res.body.timeZone.updatedAt).toBe(tzTime.toISOString());
      expect(res.body.theme.value).toBe('DARK');
      expect(res.body.quietHours).toEqual({
        enabled: true,
        start: '23:00',
        end: '06:00',
        updatedAt: qhTime.toISOString(),
      });
      expect(res.body.notify.swaps.enabled).toBe(false);
    });
  });

  describe('3. PATCH /v1/me/settings Validation & Isolation', () => {
    const app = buildApp();
    const userId = 'user-settings-patch-1';

    beforeEach(() => {
      db.state.users.set(userId, {
        id: userId,
        email: 'grace@example.com',
        displayName: 'Grace Hopper',
        authEpoch: 0,
      });

      const initialTime = new Date('2026-10-01T10:00:00.000Z');
      db.state.userSettings.set(userId, {
        userId,
        timeZone: 'UTC',
        timeZoneUpdatedAt: initialTime,
        language: 'en',
        languageUpdatedAt: initialTime,
        theme: 'SYSTEM',
        themeUpdatedAt: initialTime,
        quietHoursEnabled: false,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
        quietHoursUpdatedAt: initialTime,
        notifyShifts: true,
        notifyShiftsUpdatedAt: initialTime,
        notifySwaps: true,
        notifySwapsUpdatedAt: initialTime,
        notifyBilling: true,
        notifyBillingUpdatedAt: initialTime,
      });
    });

    it('rejects invalid IANA time zone identifier with 422 INVALID_TIME_ZONE (FR-128, Section 10.4)', async () => {
      const res = await request(app)
        .patch('/v1/me/settings')
        .set('Authorization', authHeader(userId))
        .send({ timeZone: 'Invalid/NonExistent_Zone' });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('INVALID_TIME_ZONE');
    });

    it('rejects quiet hours when start equals end with 422 QUIET_HOURS_INVALID (FR-136)', async () => {
      const res = await request(app)
        .patch('/v1/me/settings')
        .set('Authorization', authHeader(userId))
        .send({
          quietHours: {
            enabled: true,
            start: '08:00',
            end: '08:00',
          },
        });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('QUIET_HOURS_INVALID');
    });

    it('accepts overnight quiet hours window crossing midnight (FR-136)', async () => {
      const res = await request(app)
        .patch('/v1/me/settings')
        .set('Authorization', authHeader(userId))
        .send({
          quietHours: {
            enabled: true,
            start: '23:30',
            end: '06:15',
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.quietHours.enabled).toBe(true);
      expect(res.body.quietHours.start).toBe('23:30');
      expect(res.body.quietHours.end).toBe('06:15');
    });

    it('updates only provided settings and sets independent updatedAt timestamps (FR-131)', async () => {
      const initialSettings = db.state.userSettings.get(userId);
      const oldTime = initialSettings.timeZoneUpdatedAt.toISOString();

      const res = await request(app)
        .patch('/v1/me/settings')
        .set('Authorization', authHeader(userId))
        .send({
          theme: 'DARK',
          notify: {
            swaps: false,
          },
        });

      expect(res.status).toBe(200);
      expect(res.body.theme.value).toBe('DARK');
      expect(new Date(res.body.theme.updatedAt).getTime()).toBeGreaterThan(
        new Date(oldTime).getTime()
      );
      expect(res.body.notify.swaps.enabled).toBe(false);
      expect(new Date(res.body.notify.swaps.updatedAt).getTime()).toBeGreaterThan(
        new Date(oldTime).getTime()
      );

      // Untouched settings keep old timestamps
      expect(res.body.timeZone.value).toBe('UTC');
      expect(res.body.timeZone.updatedAt).toBe(oldTime);
      expect(res.body.quietHours.updatedAt).toBe(oldTime);
      expect(res.body.notify.shifts.updatedAt).toBe(oldTime);
    });

    it('rejects unsupported language choices in v1 (FR-138)', async () => {
      const res = await request(app)
        .patch('/v1/me/settings')
        .set('Authorization', authHeader(userId))
        .send({ language: 'fr' });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });
  });

  describe('4. PUT /v1/me/devices/:deviceId (Registration & Reassignment)', () => {
    const app = buildApp();
    const user1Id = 'user-device-test-1';
    const user2Id = 'user-device-test-2';

    beforeEach(() => {
      db.state.users.set(user1Id, { id: user1Id, email: 'user1@example.com', authEpoch: 0 });
      db.state.users.set(user2Id, { id: user2Id, email: 'user2@example.com', authEpoch: 0 });
    });

    it('registers or updates a device for the authenticated user (Section 10.4)', async () => {
      const res = await request(app)
        .put('/v1/me/devices/device-uuid-101')
        .set('Authorization', authHeader(user1Id))
        .send({
          platform: 'android',
          appVersion: '1.2.0',
          expoPushToken: 'ExponentPushToken[mock-token-aaa]',
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ deviceId: 'device-uuid-101' });

      const stored = db.state.devices.get(`${user1Id}:device-uuid-101`);
      expect(stored).toBeDefined();
      expect(stored.platform).toBe('android');
      expect(stored.appVersion).toBe('1.2.0');
      expect(stored.expoPushToken).toBe('ExponentPushToken[mock-token-aaa]');
    });

    it('reassigns push token when a new user signs in on the same device token (Section 11.2 & Threat 13)', async () => {
      const sharedToken = 'ExponentPushToken[shared-device-token]';

      // 1. User 1 registers device
      await request(app)
        .put('/v1/me/devices/phone-user-1')
        .set('Authorization', authHeader(user1Id))
        .send({
          platform: 'android',
          appVersion: '1.0.0',
          expoPushToken: sharedToken,
        });

      expect(db.state.devices.get(`${user1Id}:phone-user-1`).expoPushToken).toBe(sharedToken);

      // 2. User 2 registers device with same token
      const res2 = await request(app)
        .put('/v1/me/devices/phone-user-2')
        .set('Authorization', authHeader(user2Id))
        .send({
          platform: 'android',
          appVersion: '1.0.0',
          expoPushToken: sharedToken,
        });

      expect(res2.status).toBe(200);

      // User 2 now owns the push token
      expect(db.state.devices.get(`${user2Id}:phone-user-2`).expoPushToken).toBe(sharedToken);
      // User 1's device token is detached (set to null)
      expect(db.state.devices.get(`${user1Id}:phone-user-1`).expoPushToken).toBeNull();
    });

    it('rejects empty string push token with 422 INVALID_PUSH_TOKEN', async () => {
      const res = await request(app)
        .put('/v1/me/devices/device-uuid-bad')
        .set('Authorization', authHeader(user1Id))
        .send({
          platform: 'android',
          appVersion: '1.0.0',
          expoPushToken: '   ',
        });

      expect(res.status).toBe(422);
      expect(res.body.error).toBe('INVALID_PUSH_TOKEN');

      const res2 = await request(app)
        .put('/v1/me/devices/device-uuid-bad-2')
        .set('Authorization', authHeader(user1Id))
        .send({
          platform: 'android',
          appVersion: '1.0.0',
          expoPushToken: '',
        });

      expect(res2.status).toBe(422);
      expect(res2.body.error).toBe('INVALID_PUSH_TOKEN');
    });
  });

  describe('5. DELETE /v1/me/devices/:deviceId', () => {
    const app = buildApp();
    const userId = 'user-device-delete-1';
    const otherUserId = 'user-device-delete-2';

    beforeEach(() => {
      db.state.users.set(userId, { id: userId, email: 'del@example.com', authEpoch: 0 });
      db.state.users.set(otherUserId, { id: otherUserId, email: 'other@example.com', authEpoch: 0 });

      db.state.devices.set(`${userId}:device-to-delete`, {
        userId,
        deviceId: 'device-to-delete',
        platform: 'android',
        appVersion: '1.0.0',
      });

      db.state.devices.set(`${otherUserId}:other-device`, {
        userId: otherUserId,
        deviceId: 'other-device',
        platform: 'android',
        appVersion: '1.0.0',
      });
    });

    it('deletes registered device and returns 204 No Content', async () => {
      const res = await request(app)
        .delete('/v1/me/devices/device-to-delete')
        .set('Authorization', authHeader(userId));

      expect(res.status).toBe(204);
      expect(db.state.devices.get(`${userId}:device-to-delete`)).toBeUndefined();
    });

    it('returns 404 DEVICE_NOT_FOUND when deleting non-existent device', async () => {
      const res = await request(app)
        .delete('/v1/me/devices/non-existent-device')
        .set('Authorization', authHeader(userId));

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('DEVICE_NOT_FOUND');
    });

    it('enforces tenant boundary: user cannot delete another user device', async () => {
      const res = await request(app)
        .delete('/v1/me/devices/other-device')
        .set('Authorization', authHeader(userId));

      expect(res.status).toBe(404);
      expect(res.body.error).toBe('DEVICE_NOT_FOUND');
      // Other user device remains intact
      expect(db.state.devices.get(`${otherUserId}:other-device`)).toBeDefined();
    });
  });

  describe('6. POST /v1/me/password', () => {
    const app = buildApp();
    const userId = 'user-pwd-test-1';
    const googleUserId = 'user-pwd-google-1';

    beforeEach(async () => {
      const pwdHash = await hashPassword('original-secure-password-123');

      db.state.users.set(userId, {
        id: userId,
        email: 'pass@example.com',
        passwordHash: pwdHash,
        authEpoch: 2,
      });

      // Google-only account (passwordHash === null)
      db.state.users.set(googleUserId, {
        id: googleUserId,
        email: 'google@example.com',
        passwordHash: null,
        authEpoch: 0,
      });

      // Seed refresh token families for user 1
      db.state.refreshTokens.set('rt-current', {
        id: 'rt-current',
        userId,
        familyId: 'current-family-id',
        revokedAt: null,
      });
      db.state.refreshTokens.set('rt-other', {
        id: 'rt-other',
        userId,
        familyId: 'other-device-family-id',
        revokedAt: null,
      });
    });

    it('rejects password update when currentPassword is missing on password account (Section 10.4)', async () => {
      const res = await request(app)
        .post('/v1/me/password')
        .set('Authorization', authHeader(userId, 'current-family-id', 2))
        .send({
          newPassword: 'Brand-new-password-456!',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('rejects password update with incorrect currentPassword (401 INVALID_CREDENTIALS)', async () => {
      const res = await request(app)
        .post('/v1/me/password')
        .set('Authorization', authHeader(userId, 'current-family-id', 2))
        .send({
          currentPassword: 'wrong-current-password',
          newPassword: 'Brand-new-password-456!',
        });

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('INVALID_CREDENTIALS');
    });

    it('rejects newPassword that is shorter than 10 characters (Section 10.3)', async () => {
      const res = await request(app)
        .post('/v1/me/password')
        .set('Authorization', authHeader(userId, 'current-family-id', 2))
        .send({
          currentPassword: 'original-secure-password-123',
          newPassword: 'short',
        });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe('VALIDATION_ERROR');
    });

    it('successfully updates password, increments authEpoch, and revokes other sessions (Section 10.4, Threats 1 & 2)', async () => {
      const res = await request(app)
        .post('/v1/me/password')
        .set('Authorization', authHeader(userId, 'current-family-id', 2))
        .send({
          currentPassword: 'original-secure-password-123',
          newPassword: 'Brand-new-password-456!',
        });

      expect(res.status).toBe(204);

      // Verify user in DB
      const updatedUser = db.state.users.get(userId);
      expect(updatedUser.authEpoch).toBe(3); // Bumped from 2 to 3
      const isNewMatch = await verifyPassword(updatedUser.passwordHash, 'Brand-new-password-456!');
      expect(isNewMatch).toBe(true);

      // Verify other session refresh token is revoked
      const otherRt = db.state.refreshTokens.get('rt-other');
      expect(otherRt.revokedAt).toBeDefined();

      // Current session refresh token remains unrevoked
      const currentRt = db.state.refreshTokens.get('rt-current');
      expect(currentRt.revokedAt).toBeNull();
    });

    it('allows Google-only user to set initial password without currentPassword (Section 10.4)', async () => {
      const res = await request(app)
        .post('/v1/me/password')
        .set('Authorization', authHeader(googleUserId, 'fam-google', 0))
        .send({
          newPassword: 'Initial-secure-password-789!',
        });

      expect(res.status).toBe(204);

      const user = db.state.users.get(googleUserId);
      expect(user.authEpoch).toBe(1);
      const isMatch = await verifyPassword(user.passwordHash, 'Initial-secure-password-789!');
      expect(isMatch).toBe(true);
    });
  });
});

