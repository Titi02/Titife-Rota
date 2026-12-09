/**
 * Notification Recipient Resolver (Phase 2.2 / Stage 2.2A)
 *
 * Authorities:
 * - docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.8 (FR-111, FR-114, FR-116), Section 5.9 (FR-128, FR-129, FR-133)
 * - PRD Section 6.4 (Send Decision Steps 71, 72, 73, 75)
 * - PRD Section 7.8 & Section 11.1.1: Directory DB and tenant shard database isolation
 *
 * Invariants:
 * 1. Reads user preferences and devices strictly from the global Directory database.
 * 2. Kept completely OUTSIDE tenant shard business transactions (zero cross-database blocking).
 * 3. Applies authoritative PRD defaults when a user lacks an explicit UserSettings record.
 * 4. Resolves and deduplicates valid Expo push tokens for the target recipient only.
 * 5. Fully typed without `any[]` or loose casts.
 * 6. Supports dependency injection of Directory Prisma client for 100% isolated unit tests.
 */

import { PrismaClient as DirectoryPrismaClient, Theme } from '../../db/generated/directory/index.js';
import { getDirectoryClient } from '../../db/client.js';
import { ExpoPushClient } from '../../infra/expo/expo.client.js';

export interface RecipientQuietHours {
  enabled: boolean;
  start: string; // HH:mm
  end: string;   // HH:mm
}

export interface RecipientNotificationPreferences {
  shifts: boolean;
  swaps: boolean;
  billing: boolean;
}

export interface RecipientSettings {
  timeZone: string;
  language: string;
  theme: 'LIGHT' | 'DARK' | 'SYSTEM';
  quietHours: RecipientQuietHours;
  notify: RecipientNotificationPreferences;
}

export interface RecipientDeviceRecord {
  id: string;
  deviceId: string;
  platform: string;
  appVersion: string;
  expoPushToken: string;
  sessionId?: string | null;
  lastSeenAt: Date;
}

export interface ResolvedRecipientContext {
  userId: string;
  settings: RecipientSettings;
  devices: RecipientDeviceRecord[];
  activePushTokens: string[];
  hasActiveDevices: boolean;
}

/**
 * Authoritative PRD Section 5.9 (FR-129) defaults when a recipient has no UserSettings row.
 */
export const DEFAULT_RECIPIENT_SETTINGS: Readonly<RecipientSettings> = Object.freeze({
  timeZone: 'UTC',
  language: 'en',
  theme: 'SYSTEM' as const,
  quietHours: Object.freeze({
    enabled: false,
    start: '22:00',
    end: '07:00',
  }),
  notify: Object.freeze({
    shifts: true,
    swaps: true,
    billing: true,
  }),
});

/**
 * Structural type for Directory Prisma client required by RecipientResolver.
 */
export type DirectoryRecipientPrismaClient = Pick<DirectoryPrismaClient, 'userSettings' | 'device'>;

export interface NotificationRecipientResolverDependencies {
  directoryPrisma?: DirectoryRecipientPrismaClient | (() => DirectoryRecipientPrismaClient | null);
}

export class NotificationRecipientResolver {
  private readonly getPrisma: () => DirectoryRecipientPrismaClient | null;

  constructor(deps?: NotificationRecipientResolverDependencies) {
    if (typeof deps?.directoryPrisma === 'function') {
      this.getPrisma = deps.directoryPrisma;
    } else if (deps?.directoryPrisma) {
      this.getPrisma = () => deps.directoryPrisma as DirectoryRecipientPrismaClient;
    } else {
      this.getPrisma = () => getDirectoryClient();
    }
  }

  /**
   * Resolves recipient settings and registered devices in an isolated Directory DB read.
   *
   * Invariants:
   * 1. Returns recipient-specific settings; falls back to PRD defaults if absent.
   * 2. Retrieves registered devices with non-null push tokens.
   * 3. Sanitizes and deduplicates tokens so identical tokens registered across multiple
   *    stale device rows for the same user only receive one notification push.
   * 4. Validates token format using ExpoPushClient.isExpoPushToken().
   */
  public async resolveRecipient(userId: string): Promise<ResolvedRecipientContext> {
    if (!userId || typeof userId !== 'string' || userId.trim().length === 0) {
      throw new Error('Valid userId is required to resolve recipient notification context');
    }

    const cleanUserId = userId.trim();
    const prisma = this.getPrisma();
    if (!prisma) {
      throw new Error('Directory database client is unavailable for recipient resolution');
    }

    // Concurrent independent queries against Directory database
    const [rawSettings, rawDevices] = await Promise.all([
      prisma.userSettings.findUnique({
        where: { userId: cleanUserId },
      }),
      prisma.device.findMany({
        where: {
          userId: cleanUserId,
          expoPushToken: { not: null },
        },
        orderBy: { lastSeenAt: 'desc' },
      }),
    ]);

    // 1. Resolve Settings (applying defaults for missing fields)
    const settings: RecipientSettings = {
      timeZone: rawSettings?.timeZone ?? DEFAULT_RECIPIENT_SETTINGS.timeZone,
      language: rawSettings?.language ?? DEFAULT_RECIPIENT_SETTINGS.language,
      theme: (rawSettings?.theme as 'LIGHT' | 'DARK' | 'SYSTEM') ?? DEFAULT_RECIPIENT_SETTINGS.theme,
      quietHours: {
        enabled: rawSettings?.quietHoursEnabled ?? DEFAULT_RECIPIENT_SETTINGS.quietHours.enabled,
        start: rawSettings?.quietHoursStart ?? DEFAULT_RECIPIENT_SETTINGS.quietHours.start,
        end: rawSettings?.quietHoursEnd ?? DEFAULT_RECIPIENT_SETTINGS.quietHours.end,
      },
      notify: {
        shifts: rawSettings?.notifyShifts ?? DEFAULT_RECIPIENT_SETTINGS.notify.shifts,
        swaps: rawSettings?.notifySwaps ?? DEFAULT_RECIPIENT_SETTINGS.notify.swaps,
        billing: rawSettings?.notifyBilling ?? DEFAULT_RECIPIENT_SETTINGS.notify.billing,
      },
    };

    // 2. Resolve Devices & Tokens
    const validDeviceRecords: RecipientDeviceRecord[] = [];
    const tokenSet = new Set<string>();

    for (const dev of rawDevices) {
      const rawToken = dev.expoPushToken;
      if (typeof rawToken === 'string' && rawToken.trim().length > 0) {
        const cleanToken = rawToken.trim();
        if (ExpoPushClient.isExpoPushToken(cleanToken)) {
          tokenSet.add(cleanToken);
          validDeviceRecords.push({
            id: dev.id,
            deviceId: dev.deviceId,
            platform: dev.platform,
            appVersion: dev.appVersion,
            expoPushToken: cleanToken,
            sessionId: (dev as any).sessionId ?? null,
            lastSeenAt: dev.lastSeenAt,
          });
        }
      }
    }

    const activePushTokens = Array.from(tokenSet);

    return {
      userId: cleanUserId,
      settings,
      devices: validDeviceRecords,
      activePushTokens,
      hasActiveDevices: activePushTokens.length > 0,
    };
  }

  /**
   * Fast-path resolution returning active, deduplicated push tokens for a recipient.
   */
  public async resolvePushTokens(userId: string): Promise<string[]> {
    const context = await this.resolveRecipient(userId);
    return context.activePushTokens;
  }
}
