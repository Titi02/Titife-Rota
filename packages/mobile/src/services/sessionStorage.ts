/**
 * Rota Mobile — Hardware-Backed Secure Session Storage
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md FR-006, AR-38, AC-AUTH-4
 *
 * Strictly stores authentication tokens and sensitive session artifacts in
 * expo-secure-store (Android Keystore / iOS Keychain). Never uses AsyncStorage
 * or browser localStorage for credentials or tokens.
 */

import type * as SecureStoreModule from 'expo-secure-store';
import type * as CryptoModule from 'expo-crypto';
import type { TeamAccessState, UserRole } from '../utils/roles';

export const SECURE_STORE_KEYS = {
  ACCESS_TOKEN: 'rota.auth.accessToken',
  REFRESH_TOKEN: 'rota.auth.refreshToken',
  USER_PROFILE: 'rota.auth.userProfile',
  TEAMS_SUMMARY: 'rota.auth.teamsSummary',
  ACTIVE_TEAM_ID: 'rota.auth.activeTeamId',
  DEVICE_ID: 'rota.auth.deviceId',
  PENDING_INVITE_TOKEN: 'rota.auth.pendingInviteToken',
} as const;

export interface StoredUserProfile {
  id: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
  profileComplete: boolean;
}

export interface StoredTeamSummary {
  teamId: string;
  teamName: string;
  role: UserRole;
  accessState: TeamAccessState;
  status?: 'active' | 'restricted' | 'grace' | 'no_subscription';
}

export interface StoredSessionData {
  accessToken: string | null;
  refreshToken: string | null;
  user: StoredUserProfile | null;
  teams: StoredTeamSummary[];
  activeTeamId: string | null;
}

export interface SecureKeyValueDriver {
  isAvailable(): Promise<boolean>;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
  generateUuid(): string;
}

/**
 * Fallback RFC 4122 v4 UUID generator using native Web/Expo CSPRNG or getRandomBytes.
 */
function generateUuidV4Fallback(getBytes: (len: number) => Uint8Array): string {
  const bytes = getBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Process-scoped volatile memory fallback strictly when native SecureStore is
 * unavailable (e.g., web runtime or Node test runner without native keychain).
 * Tokens remain volatile in RAM and never touch AsyncStorage or localStorage.
 */
function createVolatileMemoryStore(): Map<string, string> {
  return new Map<string, string>();
}

let cachedDefaultDriver: SecureKeyValueDriver | null = null;
let overrideDriver: SecureKeyValueDriver | null = null;

function createDefaultDriver(): SecureKeyValueDriver {
  const volatileFallback = createVolatileMemoryStore();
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

  const getCrypto = (): typeof CryptoModule | null => {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      return require('expo-crypto') as typeof CryptoModule;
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
          return volatileFallback.get(key) ?? null;
        }
      }
      return volatileFallback.get(key) ?? null;
    },

    async setItem(key: string, value: string): Promise<void> {
      const store = getSecureStore();
      if (store && (await checkAvailable())) {
        await store.setItemAsync(key, value);
        return;
      }
      volatileFallback.set(key, value);
    },

    async deleteItem(key: string): Promise<void> {
      volatileFallback.delete(key);
      const store = getSecureStore();
      if (store && (await checkAvailable())) {
        await store.deleteItemAsync(key).catch(() => { });
      }
    },

    generateUuid(): string {
      const expoCrypto = getCrypto();
      if (expoCrypto && typeof expoCrypto.randomUUID === 'function') {
        try {
          return expoCrypto.randomUUID();
        } catch {
          // fall through
        }
      }
      if (
        typeof globalThis.crypto !== 'undefined' &&
        typeof globalThis.crypto.randomUUID === 'function'
      ) {
        return globalThis.crypto.randomUUID();
      }
      if (expoCrypto && typeof expoCrypto.getRandomBytes === 'function') {
        return generateUuidV4Fallback((n) => expoCrypto.getRandomBytes(n));
      }
      throw new Error('[SECURITY] Cryptographic UUID generator unavailable on this platform');
    },
  };
}

export function getSecureKeyValueDriver(): SecureKeyValueDriver {
  return getDriver();
}

function getDriver(): SecureKeyValueDriver {
  if (overrideDriver) return overrideDriver;
  if (!cachedDefaultDriver) {
    cachedDefaultDriver = createDefaultDriver();
  }
  return cachedDefaultDriver;
}

/**
 * Allows Vitest suites to inject an isolated in-memory SecureStore driver.
 */
export function setSecureStoreDriver(driver: SecureKeyValueDriver | null): void {
  overrideDriver = driver;
}

export function createInMemorySecureDriver(): SecureKeyValueDriver {
  const map = new Map<string, string>();
  let seq = 0;
  return {
    async isAvailable() {
      return true;
    },
    async getItem(key) {
      return map.get(key) ?? null;
    },
    async setItem(key, value) {
      map.set(key, value);
    },
    async deleteItem(key) {
      map.delete(key);
    },
    generateUuid() {
      seq += 1;
      const tail = seq.toString(16).padStart(12, '0');
      return `00000000-0000-4000-8000-${tail}`;
    },
  };
}

/**
 * Returns or creates a persistent UUID v4 deviceId in SecureStore (PRD Section 10.3).
 */
export async function getOrCreateDeviceId(): Promise<string> {
  const driver = getDriver();
  const existing = await driver.getItem(SECURE_STORE_KEYS.DEVICE_ID);
  if (existing && existing.trim().length > 0) {
    return existing.trim();
  }
  const generated = driver.generateUuid();
  await driver.setItem(SECURE_STORE_KEYS.DEVICE_ID, generated);
  return generated;
}

export async function saveSessionTokens(
  accessToken: string,
  refreshToken: string
): Promise<void> {
  const driver = getDriver();
  await Promise.all([
    driver.setItem(SECURE_STORE_KEYS.ACCESS_TOKEN, accessToken),
    driver.setItem(SECURE_STORE_KEYS.REFRESH_TOKEN, refreshToken),
  ]);
}

export async function saveSessionMetadata(meta: {
  user: StoredUserProfile | null;
  teams: StoredTeamSummary[];
  activeTeamId: string | null;
}): Promise<void> {
  const driver = getDriver();
  const ops: Promise<void>[] = [];

  if (meta.user) {
    ops.push(driver.setItem(SECURE_STORE_KEYS.USER_PROFILE, JSON.stringify(meta.user)));
  } else {
    ops.push(driver.deleteItem(SECURE_STORE_KEYS.USER_PROFILE));
  }

  ops.push(driver.setItem(SECURE_STORE_KEYS.TEAMS_SUMMARY, JSON.stringify(meta.teams)));

  if (meta.activeTeamId) {
    ops.push(driver.setItem(SECURE_STORE_KEYS.ACTIVE_TEAM_ID, meta.activeTeamId));
  } else {
    ops.push(driver.deleteItem(SECURE_STORE_KEYS.ACTIVE_TEAM_ID));
  }

  await Promise.all(ops);
}

export async function loadStoredSession(): Promise<StoredSessionData> {
  const driver = getDriver();
  const [accessToken, refreshToken, rawUser, rawTeams, activeTeamId] = await Promise.all([
    driver.getItem(SECURE_STORE_KEYS.ACCESS_TOKEN),
    driver.getItem(SECURE_STORE_KEYS.REFRESH_TOKEN),
    driver.getItem(SECURE_STORE_KEYS.USER_PROFILE),
    driver.getItem(SECURE_STORE_KEYS.TEAMS_SUMMARY),
    driver.getItem(SECURE_STORE_KEYS.ACTIVE_TEAM_ID),
  ]);

  let user: StoredUserProfile | null = null;
  if (rawUser) {
    try {
      const parsed = JSON.parse(rawUser);
      if (parsed && typeof parsed.id === 'string' && typeof parsed.email === 'string') {
        user = {
          id: parsed.id,
          email: parsed.email,
          displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
          emailVerified: Boolean(parsed.emailVerified),
          // Pre-feature sessions have no flag; those users were already complete.
          profileComplete: parsed.profileComplete === false ? false : true,
        };
      }
    } catch {
      user = null;
    }
  }

  let teams: StoredTeamSummary[] = [];
  if (rawTeams) {
    try {
      const parsed = JSON.parse(rawTeams);
      if (Array.isArray(parsed)) {
        teams = parsed as StoredTeamSummary[];
      }
    } catch {
      teams = [];
    }
  }

  return {
    accessToken,
    refreshToken,
    user,
    teams,
    activeTeamId,
  };
}

export async function clearSessionStorage(options?: { clearDeviceId?: boolean }): Promise<void> {
  const driver = getDriver();
  const deletes: Promise<void>[] = [
    driver.deleteItem(SECURE_STORE_KEYS.ACCESS_TOKEN),
    driver.deleteItem(SECURE_STORE_KEYS.REFRESH_TOKEN),
    driver.deleteItem(SECURE_STORE_KEYS.USER_PROFILE),
    driver.deleteItem(SECURE_STORE_KEYS.TEAMS_SUMMARY),
    driver.deleteItem(SECURE_STORE_KEYS.ACTIVE_TEAM_ID),
  ];

  if (options?.clearDeviceId) {
    deletes.push(driver.deleteItem(SECURE_STORE_KEYS.DEVICE_ID));
  }

  await Promise.all(deletes);
}

export async function savePendingInviteToken(token: string | null): Promise<void> {
  const driver = getDriver();
  if (token && token.trim().length > 0) {
    await driver.setItem(SECURE_STORE_KEYS.PENDING_INVITE_TOKEN, token.trim());
  } else {
    await driver.deleteItem(SECURE_STORE_KEYS.PENDING_INVITE_TOKEN);
  }
}

export async function loadPendingInviteToken(): Promise<string | null> {
  return getDriver().getItem(SECURE_STORE_KEYS.PENDING_INVITE_TOKEN);
}

