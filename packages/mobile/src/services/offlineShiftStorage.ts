/**
 * Rota Mobile — Hardware-Backed Offline Shift Storage
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.10 (FR-140 to FR-148), AR-25, AR-35, AR-38
 *
 * Invariants:
 * 1. Persistent Local Storage: Stores upcoming shift agenda for offline viewing (AC-OFF-1).
 * 2. Strict User & Team Isolation: Keyed by `${userId}.${teamId}`. Cross-user/team leaks strictly blocked (FR-144).
 * 3. Expired Shift Pruning: Shifts whose `endsAt` has passed are dropped upon hydration (FR-146, AC-OFF-4).
 * 4. Honest Server Timestamps: Retains serverTime from backend, independent of device clock (FR-141, AC-OFF-2).
 * 5. 24-Hour Staleness Warning: Data older than 24 hours flagged with warning state (FR-143).
 * 6. Zero Sensitive Data: Strictly excludes auth tokens, payment info, and passwords (FR-144).
 * 7. Clean Invalidation: Cleared upon logout or user switch (FR-145, AC-OFF-3).
 * 8. Resilient Corruption Recovery: Corrupted JSON or mismatched schema versions purged cleanly (FR-148).
 */

import type * as SecureStoreModule from 'expo-secure-store';
import type { Shift, Role } from '../types/schedule';
import { STALE_OFFLINE_THRESHOLD_MS } from '../utils/dateUtils';

export const OFFLINE_SHIFT_CACHE_VERSION = 1;
export const STORAGE_KEY_PREFIX = 'rota.offline.shifts.';

export interface PersistedShiftRecord {
  id: string;
  teamId: string;
  assigneeUserId: string;
  assigneeName: string;
  role: Role;
  startsAt: string;
  endsAt: string;
  title?: string;
  notes?: string;
  version?: number;
  activeSwapStatus?: string | null;
  station?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PersistedUpcomingShiftsPayload {
  cacheVersion: number;
  userId: string;
  teamId: string;
  serverTime: string;
  syncedAtMs: number;
  shifts: PersistedShiftRecord[];
}

export interface HydratedShiftsResult {
  shifts: Shift[];
  serverTime: string | null;
  syncedAtMs: number | null;
  isStale: boolean;
  expiredCount: number;
}

export interface ShiftStorageDriver {
  isAvailable(): Promise<boolean>;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/**
 * Fallback volatile store for Node unit test runners and web runtimes.
 */
function createVolatileMemoryStore(): Map<string, string> {
  return new Map<string, string>();
}

let cachedDefaultDriver: ShiftStorageDriver | null = null;
let overrideDriver: ShiftStorageDriver | null = null;
const volatileStore = createVolatileMemoryStore();
const trackedStorageKeys = new Set<string>();

function createDefaultDriver(): ShiftStorageDriver {
  let availabilityPromise: Promise<boolean> | null = null;

  const getSecureStore = (): typeof SecureStoreModule | null => {
    try {
      // Lazy require avoids loading native Expo module shims in Node unit tests
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('expo-secure-store') as typeof SecureStoreModule;
    } catch {
      return null;
    }
  };

  const checkAvailable = async (): Promise<boolean> => {
    const store = getSecureStore();
    if (!store || typeof store.isAvailableAsync !== 'function') {
      return false;
    }
    if (!availabilityPromise) {
      availabilityPromise = store.isAvailableAsync().catch(() => false);
    }
    return availabilityPromise;
  };

  return {
    async isAvailable(): Promise<boolean> {
      return checkAvailable();
    },

    async getItem(key: string): Promise<string | null> {
      const store = getSecureStore();
      if (store && (await checkAvailable())) {
        try {
          const val = await store.getItemAsync(key);
          return val ?? null;
        } catch {
          return volatileStore.get(key) ?? null;
        }
      }
      return volatileStore.get(key) ?? null;
    },

    async setItem(key: string, value: string): Promise<void> {
      trackedStorageKeys.add(key);
      const store = getSecureStore();
      if (store && (await checkAvailable())) {
        try {
          await store.setItemAsync(key, value);
          return;
        } catch {
          volatileStore.set(key, value);
          return;
        }
      }
      volatileStore.set(key, value);
    },

    async deleteItem(key: string): Promise<void> {
      trackedStorageKeys.delete(key);
      volatileStore.delete(key);
      const store = getSecureStore();
      if (store && (await checkAvailable())) {
        try {
          await store.deleteItemAsync(key);
        } catch {
          // Non-blocking
        }
      }
    },
  };
}

export function getShiftStorageDriver(): ShiftStorageDriver {
  if (overrideDriver) return overrideDriver;
  if (!cachedDefaultDriver) {
    cachedDefaultDriver = createDefaultDriver();
  }
  return cachedDefaultDriver;
}

export function setShiftStorageDriverForTesting(driver: ShiftStorageDriver | null): void {
  overrideDriver = driver;
}

export function resetShiftStorageForTesting(): void {
  volatileStore.clear();
  trackedStorageKeys.clear();
  overrideDriver = null;
  cachedDefaultDriver = null;
}

/**
 * Normalizes user and team IDs into valid SecureStore keys containing only `[a-zA-Z0-9._-]`.
 */
export function getOfflineShiftStorageKey(userId: string, teamId: string): string {
  const cleanUser = userId.replace(/[^a-zA-Z0-9._-]/g, '_');
  const cleanTeam = teamId.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${STORAGE_KEY_PREFIX}${cleanUser}.${cleanTeam}`;
}

/**
 * Sanitizes shift records before persisting to ensure zero tokens or financial artifacts are stored.
 */
function sanitizeShiftForPersistence(shift: Shift): PersistedShiftRecord {
  return {
    id: String(shift.id),
    teamId: String(shift.teamId),
    assigneeUserId: String(shift.assigneeUserId),
    assigneeName: String(shift.assigneeName || 'Staff Member'),
    role: (shift.role as Role) || 'STAFF',
    startsAt: String(shift.startsAt),
    endsAt: String(shift.endsAt),
    title: shift.title ? String(shift.title) : undefined,
    notes: shift.notes ? String(shift.notes) : undefined,
    version: typeof shift.version === 'number' ? shift.version : 1,
    activeSwapStatus: shift.activeSwapStatus ?? null,
    station: shift.station ? String(shift.station) : undefined,
    createdAt: shift.createdAt ? String(shift.createdAt) : undefined,
    updatedAt: shift.updatedAt ? String(shift.updatedAt) : undefined,
  };
}

/**
 * Persists user's upcoming shifts for the active team (FR-140).
 * Safe against disk write failures or quota exhaustion.
 */
export async function saveOfflineUpcomingShifts(
  userId: string,
  teamId: string,
  shifts: Shift[],
  serverTime?: string | null
): Promise<boolean> {
  if (!userId?.trim() || !teamId?.trim()) {
    return false;
  }

  const driver = getShiftStorageDriver();
  const key = getOfflineShiftStorageKey(userId.trim(), teamId.trim());

  try {
    const sanitizedShifts = shifts.map(sanitizeShiftForPersistence);
    const payload: PersistedUpcomingShiftsPayload = {
      cacheVersion: OFFLINE_SHIFT_CACHE_VERSION,
      userId: userId.trim(),
      teamId: teamId.trim(),
      serverTime: serverTime || new Date().toISOString(),
      syncedAtMs: Date.now(),
      shifts: sanitizedShifts,
    };

    const serialized = JSON.stringify(payload);
    await driver.setItem(key, serialized);
    return true;
  } catch (err) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn('[OFFLINE_SHIFTS] Failed to save offline upcoming shifts:', err);
    }
    return false;
  }
}

/**
 * Hydrates offline upcoming shifts for the specified user and team.
 * Guarantees:
 * - Drops expired shifts whose `endsAt` has passed (FR-146, AC-OFF-4).
 * - Identifies data older than 24 hours as stale (FR-143).
 * - Purges corrupt data without throwing (Failure state: corrupt discarded).
 * - Verifies user and team match, preventing cross-tenant leakage (FR-144).
 */
export async function loadOfflineUpcomingShifts(
  userId: string,
  teamId: string,
  nowMs: number = Date.now()
): Promise<HydratedShiftsResult | null> {
  if (!userId?.trim() || !teamId?.trim()) {
    return null;
  }

  const driver = getShiftStorageDriver();
  const key = getOfflineShiftStorageKey(userId.trim(), teamId.trim());

  let raw: string | null = null;
  try {
    raw = await driver.getItem(key);
  } catch (err) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn('[OFFLINE_SHIFTS] Read failed:', err);
    }
    return null;
  }

  if (!raw || typeof raw !== 'string' || raw.trim().length === 0) {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn('[OFFLINE_SHIFTS] Corrupt JSON detected; purging entry:', err);
    }
    await driver.deleteItem(key).catch(() => {});
    return null;
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    await driver.deleteItem(key).catch(() => {});
    return null;
  }

  const payload = parsed as Partial<PersistedUpcomingShiftsPayload>;

  // Schema version buster (FR-148)
  if (payload.cacheVersion !== OFFLINE_SHIFT_CACHE_VERSION) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn('[OFFLINE_SHIFTS] Stale cache version detected; purging entry');
    }
    await driver.deleteItem(key).catch(() => {});
    return null;
  }

  // Cross-user or cross-team leak protection (FR-144)
  if (payload.userId !== userId.trim() || payload.teamId !== teamId.trim()) {
    if (typeof __DEV__ !== 'undefined' && __DEV__) {
      console.warn('[OFFLINE_SHIFTS] Identity mismatch in shift cache; purging entry');
    }
    await driver.deleteItem(key).catch(() => {});
    return null;
  }

  const rawShifts = Array.isArray(payload.shifts) ? payload.shifts : [];
  let expiredCount = 0;

  // Drop shifts that have already ended (FR-146, AC-OFF-4)
  const activeShifts: Shift[] = [];
  for (const s of rawShifts) {
    if (!s || typeof s !== 'object') continue;
    const endsAtMs = Date.parse(s.endsAt);
    if (Number.isFinite(endsAtMs) && endsAtMs < nowMs) {
      expiredCount++;
      continue;
    }

    activeShifts.push({
      id: String(s.id),
      teamId: String(s.teamId),
      assigneeUserId: String(s.assigneeUserId || ''),
      assigneeName: String(s.assigneeName || 'Staff Member'),
      role: (s.role as Role) || 'STAFF',
      startsAt: String(s.startsAt),
      endsAt: String(s.endsAt),
      title: s.title ? String(s.title) : undefined,
      notes: s.notes ? String(s.notes) : undefined,
      version: typeof s.version === 'number' ? s.version : 1,
      activeSwapStatus: s.activeSwapStatus ?? null,
      station: s.station ? String(s.station) : undefined,
      createdAt: s.createdAt ? String(s.createdAt) : undefined,
      updatedAt: s.updatedAt ? String(s.updatedAt) : undefined,
    });
  }

  // Calculate staleness against 24-hour threshold (FR-143)
  const syncedAtMs = typeof payload.syncedAtMs === 'number' ? payload.syncedAtMs : null;
  const serverTimeMs = payload.serverTime ? Date.parse(payload.serverTime) : NaN;
  const referenceMs = Number.isFinite(serverTimeMs) ? serverTimeMs : syncedAtMs || nowMs;
  const isStale = nowMs - referenceMs > STALE_OFFLINE_THRESHOLD_MS;

  return {
    shifts: activeShifts,
    serverTime: typeof payload.serverTime === 'string' ? payload.serverTime : null,
    syncedAtMs,
    isStale,
    expiredCount,
  };
}

/**
 * Removes persisted shift data for a specific team (FR-145).
 */
export async function clearOfflineShiftsForTeam(
  userId: string,
  teamId: string
): Promise<void> {
  if (!userId || !teamId) return;
  const driver = getShiftStorageDriver();
  const key = getOfflineShiftStorageKey(userId, teamId);
  await driver.deleteItem(key).catch(() => {});
}

/**
 * Removes all persisted shift data across all teams upon logout or logout-all (FR-145, AC-OFF-3).
 */
export async function clearAllOfflineShiftData(): Promise<void> {
  const driver = getShiftStorageDriver();
  const keysToDelete = Array.from(trackedStorageKeys);

  for (const key of keysToDelete) {
    if (key.startsWith(STORAGE_KEY_PREFIX)) {
      await driver.deleteItem(key).catch(() => {});
    }
  }

  volatileStore.clear();
  trackedStorageKeys.clear();
}
