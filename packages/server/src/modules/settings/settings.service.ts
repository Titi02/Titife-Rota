/**
 * Rota Server — User Settings, Devices & Password Service
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.9 (FR-128 to FR-139), Section 10.2 & Section 10.4
 */

import { PrismaClient as DirectoryPrismaClient } from '../../db/generated/directory/index.js';
import { getDirectoryClient } from '../../db/client.js';
import { SettingsError } from './settings.errors.js';
import {
  ChangePasswordInput,
  RegisterDeviceInput,
  UpdateSettingsInput,
  isValidIanaTimeZone,
  isValidQuietHoursWindow,
} from './settings.schemas.js';
import { hashPassword, verifyPassword } from '../auth/password.service.js';

export interface CanonicalSettingsResponse {
  timeZone: { value: string; updatedAt: string };
  language: { value: string; updatedAt: string };
  theme: { value: 'LIGHT' | 'DARK' | 'SYSTEM'; updatedAt: string };
  quietHours: {
    enabled: boolean;
    start: string;
    end: string;
    updatedAt: string;
  };
  notify: {
    shifts: { enabled: boolean; updatedAt: string };
    swaps: { enabled: boolean; updatedAt: string };
    billing: { enabled: boolean; updatedAt: string };
  };
}

export interface SettingsServiceDependencies {
  directoryPrisma?: DirectoryPrismaClient | (() => DirectoryPrismaClient);
}

function formatSettingsResponse(raw: any): CanonicalSettingsResponse {
  return {
    timeZone: {
      value: raw.timeZone || 'UTC',
      updatedAt: (raw.timeZoneUpdatedAt ? new Date(raw.timeZoneUpdatedAt) : new Date()).toISOString(),
    },
    language: {
      value: raw.language || 'en',
      updatedAt: (raw.languageUpdatedAt ? new Date(raw.languageUpdatedAt) : new Date()).toISOString(),
    },
    theme: {
      value: (raw.theme as 'LIGHT' | 'DARK' | 'SYSTEM') || 'SYSTEM',
      updatedAt: (raw.themeUpdatedAt ? new Date(raw.themeUpdatedAt) : new Date()).toISOString(),
    },
    quietHours: {
      enabled: Boolean(raw.quietHoursEnabled),
      start: raw.quietHoursStart || '22:00',
      end: raw.quietHoursEnd || '07:00',
      updatedAt: (raw.quietHoursUpdatedAt ? new Date(raw.quietHoursUpdatedAt) : new Date()).toISOString(),
    },
    notify: {
      shifts: {
        enabled: raw.notifyShifts !== false,
        updatedAt: (raw.notifyShiftsUpdatedAt ? new Date(raw.notifyShiftsUpdatedAt) : new Date()).toISOString(),
      },
      swaps: {
        enabled: raw.notifySwaps !== false,
        updatedAt: (raw.notifySwapsUpdatedAt ? new Date(raw.notifySwapsUpdatedAt) : new Date()).toISOString(),
      },
      billing: {
        enabled: raw.notifyBilling !== false,
        updatedAt: (raw.notifyBillingUpdatedAt ? new Date(raw.notifyBillingUpdatedAt) : new Date()).toISOString(),
      },
    },
  };
}

export class SettingsService {
  private readonly getPrisma: () => DirectoryPrismaClient;

  constructor(deps?: SettingsServiceDependencies) {
    if (typeof deps?.directoryPrisma === 'function') {
      this.getPrisma = deps.directoryPrisma;
    } else if (deps?.directoryPrisma) {
      this.getPrisma = () => deps.directoryPrisma as DirectoryPrismaClient;
    } else {
      this.getPrisma = () => {
        const client = getDirectoryClient();
        if (!client) {
          throw new SettingsError('DATABASE_UNAVAILABLE', 'Directory database client is unavailable', 503);
        }
        return client;
      };
    }
  }

  /**
   * Retrieves user settings, initialising defaults if no row exists (FR-128, FR-129, FR-130).
   */
  async getSettings(userId: string): Promise<CanonicalSettingsResponse> {
    const prisma = this.getPrisma();
    let record = await prisma.userSettings.findUnique({
      where: { userId },
    });

    if (!record) {
      const now = new Date();
      record = await prisma.userSettings.upsert({
        where: { userId },
        create: {
          userId,
          timeZone: 'UTC',
          timeZoneUpdatedAt: now,
          language: 'en',
          languageUpdatedAt: now,
          theme: 'SYSTEM',
          themeUpdatedAt: now,
          quietHoursEnabled: false,
          quietHoursStart: '22:00',
          quietHoursEnd: '07:00',
          quietHoursUpdatedAt: now,
          notifyShifts: true,
          notifyShiftsUpdatedAt: now,
          notifySwaps: true,
          notifySwapsUpdatedAt: now,
          notifyBilling: true,
          notifyBillingUpdatedAt: now,
        },
        update: {},
      });
    }

    return formatSettingsResponse(record);
  }

  /**
   * Updates partial user settings, maintaining per-setting updatedAt timestamps (FR-130, FR-131, FR-136).
   */
  async updateSettings(userId: string, input: UpdateSettingsInput): Promise<CanonicalSettingsResponse> {
    const prisma = this.getPrisma();

    // 1. Timezone validation (FR-128, FR-139, Section 10.4)
    if (input.timeZone !== undefined) {
      if (!isValidIanaTimeZone(input.timeZone)) {
        throw new SettingsError('INVALID_TIME_ZONE', 'Invalid IANA time zone identifier', 422);
      }
    }

    // 2. Fetch current settings to evaluate quiet-hours delta and defaults
    let current = await prisma.userSettings.findUnique({
      where: { userId },
    });

    const now = new Date();
    const updateData: Record<string, any> = {};

    // 3. Timezone update
    if (input.timeZone !== undefined) {
      updateData.timeZone = input.timeZone.trim();
      updateData.timeZoneUpdatedAt = now;
    }

    // 4. Language update (FR-138)
    if (input.language !== undefined) {
      updateData.language = input.language;
      updateData.languageUpdatedAt = now;
    }

    // 5. Theme update (FR-137)
    if (input.theme !== undefined) {
      updateData.theme = input.theme;
      updateData.themeUpdatedAt = now;
    }

    // 6. Quiet Hours evaluation (FR-136)
    const quietHoursInput = input.quietHours;
    const hasQuietHoursInput =
      quietHoursInput !== undefined ||
      input.quietHoursEnabled !== undefined ||
      input.quietHoursStart !== undefined ||
      input.quietHoursEnd !== undefined;

    if (hasQuietHoursInput) {
      const currentStart = current?.quietHoursStart || '22:00';
      const currentEnd = current?.quietHoursEnd || '07:00';
      const currentEnabled = current?.quietHoursEnabled || false;

      const effectiveStart = quietHoursInput?.start ?? input.quietHoursStart ?? currentStart;
      const effectiveEnd = quietHoursInput?.end ?? input.quietHoursEnd ?? currentEnd;
      const effectiveEnabled = quietHoursInput?.enabled ?? input.quietHoursEnabled ?? currentEnabled;

      if (!isValidQuietHoursWindow(effectiveStart, effectiveEnd)) {
        throw new SettingsError(
          'QUIET_HOURS_INVALID',
          'Quiet hours start time cannot equal end time and must be in valid HH:mm format',
          422
        );
      }

      updateData.quietHoursEnabled = effectiveEnabled;
      updateData.quietHoursStart = effectiveStart;
      updateData.quietHoursEnd = effectiveEnd;
      updateData.quietHoursUpdatedAt = now;
    }

    // 7. Notification category switches evaluation (FR-128, FR-131)
    const notifyInput = input.notify;
    const shiftsFlag = notifyInput?.shifts ?? input.notifyShifts;
    if (shiftsFlag !== undefined) {
      updateData.notifyShifts = shiftsFlag;
      updateData.notifyShiftsUpdatedAt = now;
    }

    const swapsFlag = notifyInput?.swaps ?? input.notifySwaps;
    if (swapsFlag !== undefined) {
      updateData.notifySwaps = swapsFlag;
      updateData.notifySwapsUpdatedAt = now;
    }

    const billingFlag = notifyInput?.billing ?? input.notifyBilling;
    if (billingFlag !== undefined) {
      updateData.notifyBilling = billingFlag;
      updateData.notifyBillingUpdatedAt = now;
    }

    // 8. Commit atomic upsert in Directory database
    const updated = await prisma.userSettings.upsert({
      where: { userId },
      create: {
        userId,
        timeZone: updateData.timeZone ?? 'UTC',
        timeZoneUpdatedAt: updateData.timeZoneUpdatedAt ?? now,
        language: updateData.language ?? 'en',
        languageUpdatedAt: updateData.languageUpdatedAt ?? now,
        theme: updateData.theme ?? 'SYSTEM',
        themeUpdatedAt: updateData.themeUpdatedAt ?? now,
        quietHoursEnabled: updateData.quietHoursEnabled ?? false,
        quietHoursStart: updateData.quietHoursStart ?? '22:00',
        quietHoursEnd: updateData.quietHoursEnd ?? '07:00',
        quietHoursUpdatedAt: updateData.quietHoursUpdatedAt ?? now,
        notifyShifts: updateData.notifyShifts ?? true,
        notifyShiftsUpdatedAt: updateData.notifyShiftsUpdatedAt ?? now,
        notifySwaps: updateData.notifySwaps ?? true,
        notifySwapsUpdatedAt: updateData.notifySwapsUpdatedAt ?? now,
        notifyBilling: updateData.notifyBilling ?? true,
        notifyBillingUpdatedAt: updateData.notifyBillingUpdatedAt ?? now,
      },
      update: updateData,
    });

    return formatSettingsResponse(updated);
  }

  /**
   * Registers or updates a push notification device for the user (Section 10.4, Section 11.2, Threat 13).
   * Reassigns tokens previously attached to another user or device.
   * Preserves existing tokens when expoPushToken is omitted (undefined).
   * Binds device record to server-authoritative sessionId for session fencing.
   */
  async registerDevice(
    userId: string,
    deviceId: string,
    input: RegisterDeviceInput,
    sessionId?: string
  ): Promise<{ deviceId: string }> {
    const prisma = this.getPrisma();

    if (!sessionId || typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new SettingsError(
        'UNAUTHORIZED',
        'Authoritative session identity is required for device registration',
        401
      );
    }

    let token: string | null = null;
    if (input.expoPushToken !== undefined && input.expoPushToken !== null) {
      const trimmed = input.expoPushToken.trim();
      if (trimmed.length === 0) {
        throw new SettingsError('INVALID_PUSH_TOKEN', 'Expo push token cannot be an empty string', 422);
      }
      token = trimmed;
    }

    const runInTx = async (tx: any) => {
      // 1. Validate session existence and revocation status
      if (tx.refreshToken?.findFirst) {
        const currentToken = await tx.refreshToken.findFirst({
          where: { familyId: sessionId },
          select: { createdAt: true, revokedAt: true },
          orderBy: { createdAt: 'asc' },
        });
        if (!currentToken) {
          throw new SettingsError('UNAUTHORIZED', 'Invalid or unauthenticated session', 401);
        }
        if (currentToken.revokedAt) {
          throw new SettingsError('SESSION_REVOKED', 'Authenticated session has been revoked', 401);
        }

        // 2. Server-authoritative session ordering: protect against delayed in-flight registrations from older sessions
        const existing = await tx.device.findUnique({
          where: {
            userId_deviceId: {
              userId,
              deviceId,
            },
          },
        });

        if (existing?.sessionId && existing.sessionId !== sessionId) {
          const existingSession = await tx.refreshToken.findFirst({
            where: { familyId: existing.sessionId },
            select: { createdAt: true },
            orderBy: { createdAt: 'asc' },
          });

          if (
            existingSession &&
            currentToken.createdAt.getTime() < existingSession.createdAt.getTime()
          ) {
            // Stale in-flight registration from an older session: suppress overwrite of newer registration
            return { deviceId };
          }
        }
      }

      // 3. Token reassignment: if token is already registered to another user or device, detach it
      if (token) {
        await tx.device.updateMany({
          where: {
            expoPushToken: token,
            NOT: {
              userId,
              deviceId,
            },
          },
          data: {
            expoPushToken: null,
          },
        });
      }

      const now = new Date();
      const updateData: any = {
        platform: input.platform,
        appVersion: input.appVersion,
        lastSeenAt: now,
        sessionId,
        ...(input.expoPushToken !== undefined ? { expoPushToken: token } : {}),
      };

      const createData: any = {
        userId,
        deviceId,
        platform: input.platform,
        appVersion: input.appVersion,
        expoPushToken: token,
        lastSeenAt: now,
        sessionId,
      };

      await tx.device.upsert({
        where: {
          userId_deviceId: {
            userId,
            deviceId,
          },
        },
        create: createData,
        update: updateData,
      });

      return { deviceId };
    };

    if (typeof (prisma as any).$transaction === 'function') {
      return await (prisma as any).$transaction(runInTx);
    } else {
      return await runInTx(prisma);
    }
  }

  /**
   * Unregisters a device by deviceId for the authenticated user (Section 10.4).
   * Fenced against stale logout requests using authoritative sessionId.
   */
  async unregisterDevice(userId: string, deviceId: string, sessionId?: string): Promise<void> {
    const prisma = this.getPrisma();

    if (!sessionId || typeof sessionId !== 'string' || sessionId.trim().length === 0) {
      throw new SettingsError(
        'UNAUTHORIZED',
        'Authoritative session identity is required for device unregistration',
        401
      );
    }

    const runInTx = async (tx: any) => {
      // 1. Validate session existence and revocation status
      if (tx.refreshToken?.findFirst) {
        const currentToken = await tx.refreshToken.findFirst({
          where: { familyId: sessionId },
          select: { createdAt: true, revokedAt: true },
          orderBy: { createdAt: 'asc' },
        });
        if (!currentToken) {
          throw new SettingsError('UNAUTHORIZED', 'Invalid or unauthenticated session', 401);
        }
        if (currentToken.revokedAt) {
          throw new SettingsError('SESSION_REVOKED', 'Authenticated session has been revoked', 401);
        }
      }

      const existing = await tx.device.findUnique({
        where: {
          userId_deviceId: {
            userId,
            deviceId,
          },
        },
      });

      if (!existing) {
        throw new SettingsError('DEVICE_NOT_FOUND', 'Device registration not found', 404);
      }

      // Session fencing: If a newer session has already registered on this physical device,
      // do not let a delayed deregistration request from an older session wipe the active registration.
      if (existing.sessionId && existing.sessionId !== sessionId) {
        if (tx.refreshToken?.findFirst) {
          const [incomingSession, existingSession] = await Promise.all([
            tx.refreshToken.findFirst({
              where: { familyId: sessionId },
              select: { createdAt: true },
              orderBy: { createdAt: 'asc' },
            }),
            tx.refreshToken.findFirst({
              where: { familyId: existing.sessionId },
              select: { createdAt: true },
              orderBy: { createdAt: 'asc' },
            }),
          ]);

          if (
            incomingSession &&
            existingSession &&
            incomingSession.createdAt.getTime() < existingSession.createdAt.getTime()
          ) {
            return; // Discard stale deregistration from older session
          }
        }
        return; // Mismatched newer session on this device
      }

      // Exact-session deletion: strictly requires matching userId, deviceId, AND sessionId
      await tx.device.deleteMany({
        where: {
          userId,
          deviceId,
          sessionId,
        },
      });
    };

    if (typeof (prisma as any).$transaction === 'function') {
      await (prisma as any).$transaction(runInTx);
    } else {
      await runInTx(prisma);
    }
  }

  /**
   * Changes account password, revoking other sessions and incrementing authEpoch (Section 10.4, Threat 1, 2).
   */
  async changePassword(userId: string, input: ChangePasswordInput, currentFamilyId?: string): Promise<void> {
    const prisma = this.getPrisma();

    const user = await prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new SettingsError('UNAUTHORIZED', 'User not found', 401);
    }

    // If account has an existing passwordHash, currentPassword is required and verified
    if (user.passwordHash !== null) {
      if (!input.currentPassword) {
        throw new SettingsError('VALIDATION_ERROR', 'Current password is required', 400);
      }

      const valid = await verifyPassword(user.passwordHash, input.currentPassword);
      if (!valid) {
        throw new SettingsError('INVALID_CREDENTIALS', 'Current password is incorrect', 401);
      }
    }

    const newPasswordHash = await hashPassword(input.newPassword);

    // Bump authEpoch to invalidate all existing access tokens across sessions
    await prisma.user.update({
      where: { id: userId },
      data: {
        passwordHash: newPasswordHash,
        authEpoch: { increment: 1 },
      },
    });

    // Revoke all other refresh token families for this user
    await prisma.refreshToken.updateMany({
      where: {
        userId,
        ...(currentFamilyId ? { familyId: { not: currentFamilyId } } : {}),
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }
}

export const defaultSettingsService = new SettingsService();

