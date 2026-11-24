/**
 * Rota Mobile — Offline Shift Storage Test Suite
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.10 (FR-140 to FR-148), AR-25, AR-35, AR-38
 * Test Identifiers: AC-OFF-1, AC-OFF-2, AC-OFF-3, AC-OFF-4, T-OFF-01, T-OFF-03, T-OFF-04, T-OFF-05
 */

import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  saveOfflineUpcomingShifts,
  loadOfflineUpcomingShifts,
  clearOfflineShiftsForTeam,
  clearAllOfflineShiftData,
  getOfflineShiftStorageKey,
  resetShiftStorageForTesting,
  setShiftStorageDriverForTesting,
  OFFLINE_SHIFT_CACHE_VERSION,
  ShiftStorageDriver,
} from '../services/offlineShiftStorage';
import type { Shift } from '../types/schedule';

function createMockShift(overrides?: Partial<Shift>): Shift {
  return {
    id: 'shift-uuid-001',
    teamId: 'team-uuid-100',
    assigneeUserId: 'user-uuid-500',
    assigneeName: 'Alex Smith',
    role: 'STAFF',
    startsAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(),
    endsAt: new Date(Date.now() + 10 * 3600 * 1000).toISOString(),
    title: 'Morning Shift',
    notes: 'Please cover register 2',
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Batch 2.B — Persistent Offline Shift Storage', () => {
  beforeEach(() => {
    resetShiftStorageForTesting();
  });

  describe('1. Storage Key Formation & User/Team Isolation (FR-140, FR-144)', () => {
    it('generates deterministic storage keys scoped strictly by user and team', () => {
      const key = getOfflineShiftStorageKey('user-123', 'team-abc');
      expect(key).toBe('rota.offline.shifts.user-123.team-abc');
    });

    it('sanitizes special characters in user and team IDs to conform to SecureStore key rules', () => {
      const key = getOfflineShiftStorageKey('user@domain.com', 'team/beta:1');
      expect(key).not.toMatch(/[@/:]/);
      expect(key).toBe('rota.offline.shifts.user_domain.com.team_beta_1');
    });

    it('enforces complete isolation: User B cannot access User A shifts for the same team', async () => {
      const shiftA = createMockShift({ assigneeUserId: 'user-A', title: 'User A Shift' });
      await saveOfflineUpcomingShifts('user-A', 'team-shared', [shiftA]);

      const resultUserB = await loadOfflineUpcomingShifts('user-B', 'team-shared');
      expect(resultUserB).toBeNull();

      const resultUserA = await loadOfflineUpcomingShifts('user-A', 'team-shared');
      expect(resultUserA).not.toBeNull();
      expect(resultUserA?.shifts).toHaveLength(1);
      expect(resultUserA?.shifts[0].title).toBe('User A Shift');
    });

    it('enforces team isolation: User A cannot access Team 2 shifts when querying Team 1', async () => {
      const shiftTeam1 = createMockShift({ teamId: 'team-1', title: 'Team 1 Shift' });
      await saveOfflineUpcomingShifts('user-A', 'team-1', [shiftTeam1]);

      const resultTeam2 = await loadOfflineUpcomingShifts('user-A', 'team-2');
      expect(resultTeam2).toBeNull();

      const resultTeam1 = await loadOfflineUpcomingShifts('user-A', 'team-1');
      expect(resultTeam1?.shifts).toHaveLength(1);
      expect(resultTeam1?.shifts[0].title).toBe('Team 1 Shift');
    });
  });

  describe('2. Sanitization & Zero Sensitive Data (FR-144, AR-38)', () => {
    it('strictly excludes auth tokens, secrets, or extra fields from persisted records', async () => {
      const dirtyShift = {
        ...createMockShift(),
        accessToken: 'secret-jwt-token-123',
        refreshToken: 'refresh-secret-456',
        passwordHash: 'argon2-hash-value',
        billingCardNumber: '424242424242',
      } as unknown as Shift;

      await saveOfflineUpcomingShifts('user-1', 'team-1', [dirtyShift]);
      const loaded = await loadOfflineUpcomingShifts('user-1', 'team-1');

      expect(loaded).not.toBeNull();
      const savedRecord = loaded?.shifts[0] as unknown as Record<string, unknown>;
      expect(savedRecord.accessToken).toBeUndefined();
      expect(savedRecord.refreshToken).toBeUndefined();
      expect(savedRecord.passwordHash).toBeUndefined();
      expect(savedRecord.billingCardNumber).toBeUndefined();
      expect(savedRecord.id).toBe(dirtyShift.id);
      expect(savedRecord.title).toBe(dirtyShift.title);
    });
  });

  describe('3. Offline Hydration & Expired Shift Pruning (FR-146, AC-OFF-1, AC-OFF-4, T-OFF-01, T-OFF-05)', () => {
    it('restores valid upcoming shifts after cold reopen (AC-OFF-1, T-OFF-01)', async () => {
      const now = Date.now();
      const upcoming1 = createMockShift({
        id: 'shift-1',
        startsAt: new Date(now + 3600 * 1000).toISOString(),
        endsAt: new Date(now + 8 * 3600 * 1000).toISOString(),
      });
      const upcoming2 = createMockShift({
        id: 'shift-2',
        startsAt: new Date(now + 24 * 3600 * 1000).toISOString(),
        endsAt: new Date(now + 32 * 3600 * 1000).toISOString(),
      });

      await saveOfflineUpcomingShifts('user-1', 'team-1', [upcoming1, upcoming2], '2026-11-19T08:00:00Z');

      const hydrated = await loadOfflineUpcomingShifts('user-1', 'team-1', now);
      expect(hydrated).not.toBeNull();
      expect(hydrated?.shifts).toHaveLength(2);
      expect(hydrated?.shifts[0].id).toBe('shift-1');
      expect(hydrated?.shifts[1].id).toBe('shift-2');
      expect(hydrated?.expiredCount).toBe(0);
    });

    it('automatically drops shifts whose endsAt has passed at hydration time (FR-146, AC-OFF-4, T-OFF-05)', async () => {
      const now = Date.now();
      const pastShift = createMockShift({
        id: 'past-shift',
        startsAt: new Date(now - 10 * 3600 * 1000).toISOString(),
        endsAt: new Date(now - 2 * 3600 * 1000).toISOString(), // Ended 2 hours ago
        title: 'Past Shift',
      });
      const activeShift = createMockShift({
        id: 'active-shift',
        startsAt: new Date(now - 1 * 3600 * 1000).toISOString(),
        endsAt: new Date(now + 4 * 3600 * 1000).toISOString(), // Ends in 4 hours
        title: 'Currently Active Shift',
      });
      const futureShift = createMockShift({
        id: 'future-shift',
        startsAt: new Date(now + 12 * 3600 * 1000).toISOString(),
        endsAt: new Date(now + 20 * 3600 * 1000).toISOString(),
        title: 'Future Shift',
      });

      await saveOfflineUpcomingShifts('user-1', 'team-1', [pastShift, activeShift, futureShift]);

      const hydrated = await loadOfflineUpcomingShifts('user-1', 'team-1', now);
      expect(hydrated).not.toBeNull();
      expect(hydrated?.expiredCount).toBe(1);
      expect(hydrated?.shifts).toHaveLength(2);

      const shiftIds = hydrated?.shifts.map((s) => s.id);
      expect(shiftIds).not.toContain('past-shift');
      expect(shiftIds).toContain('active-shift');
      expect(shiftIds).toContain('future-shift');
    });
  });

  describe('4. Honest Server Timestamps & Staleness Warning (FR-141, FR-143, AC-OFF-2, T-OFF-03)', () => {
    it('faithfully preserves backend serverTime independently of client clock (FR-141, AC-OFF-2, T-OFF-03)', async () => {
      const backendServerTime = '2026-11-19T06:45:00.000Z';
      const shift = createMockShift();

      await saveOfflineUpcomingShifts('user-1', 'team-1', [shift], backendServerTime);

      const hydrated = await loadOfflineUpcomingShifts('user-1', 'team-1');
      expect(hydrated?.serverTime).toBe(backendServerTime);
    });

    it('marks data as NOT stale when younger than 24 hours (FR-143)', async () => {
      const shift = createMockShift();
      const serverTime = new Date(Date.now() - 5 * 3600 * 1000).toISOString(); // 5 hours ago

      await saveOfflineUpcomingShifts('user-1', 'team-1', [shift], serverTime);

      const hydrated = await loadOfflineUpcomingShifts('user-1', 'team-1');
      expect(hydrated?.isStale).toBe(false);
    });

    it('flags data with isStale=true when older than 24 hours (FR-143)', async () => {
      const shift = createMockShift();
      const staleServerTime = new Date(Date.now() - 25 * 3600 * 1000).toISOString(); // 25 hours ago

      await saveOfflineUpcomingShifts('user-1', 'team-1', [shift], staleServerTime);

      const hydrated = await loadOfflineUpcomingShifts('user-1', 'team-1');
      expect(hydrated?.isStale).toBe(true);
    });
  });

  describe('5. Logout Invalidation & Cleanup (FR-145, AC-OFF-3, T-OFF-04)', () => {
    it('wipes all persisted offline shifts upon clearAllOfflineShiftData (AC-OFF-3, T-OFF-04)', async () => {
      await saveOfflineUpcomingShifts('user-1', 'team-1', [createMockShift()]);
      await saveOfflineUpcomingShifts('user-1', 'team-2', [createMockShift()]);
      await saveOfflineUpcomingShifts('user-2', 'team-1', [createMockShift()]);

      expect(await loadOfflineUpcomingShifts('user-1', 'team-1')).not.toBeNull();
      expect(await loadOfflineUpcomingShifts('user-1', 'team-2')).not.toBeNull();
      expect(await loadOfflineUpcomingShifts('user-2', 'team-1')).not.toBeNull();

      await clearAllOfflineShiftData();

      expect(await loadOfflineUpcomingShifts('user-1', 'team-1')).toBeNull();
      expect(await loadOfflineUpcomingShifts('user-1', 'team-2')).toBeNull();
      expect(await loadOfflineUpcomingShifts('user-2', 'team-1')).toBeNull();
    });

    it('clears specific team shifts when user is removed from a team (FR-145)', async () => {
      await saveOfflineUpcomingShifts('user-1', 'team-1', [createMockShift()]);
      await saveOfflineUpcomingShifts('user-1', 'team-2', [createMockShift()]);

      await clearOfflineShiftsForTeam('user-1', 'team-1');

      expect(await loadOfflineUpcomingShifts('user-1', 'team-1')).toBeNull();
      expect(await loadOfflineUpcomingShifts('user-1', 'team-2')).not.toBeNull();
    });
  });

  describe('6. Corruption Recovery & Schema Buster (FR-148)', () => {
    it('safely purges corrupt JSON without throwing and returns null', async () => {
      const memoryStore = new Map<string, string>();
      const corruptKey = getOfflineShiftStorageKey('user-corrupt', 'team-1');
      memoryStore.set(corruptKey, '{ bad-json-truncated-syntax ...');

      const mockDriver: ShiftStorageDriver = {
        isAvailable: async () => true,
        getItem: async (key) => memoryStore.get(key) ?? null,
        setItem: async (key, val) => { memoryStore.set(key, val); },
        deleteItem: async (key) => { memoryStore.delete(key); },
      };
      setShiftStorageDriverForTesting(mockDriver);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const result = await loadOfflineUpcomingShifts('user-corrupt', 'team-1');

      expect(result).toBeNull();
      expect(memoryStore.has(corruptKey)).toBe(false); // Corrupted key purged
      warnSpy.mockRestore();
    });

    it('discards incompatible cache when cacheVersion changes (FR-148)', async () => {
      const memoryStore = new Map<string, string>();
      const key = getOfflineShiftStorageKey('user-stale', 'team-1');
      const outdatedPayload = {
        cacheVersion: OFFLINE_SHIFT_CACHE_VERSION + 99,
        userId: 'user-stale',
        teamId: 'team-1',
        serverTime: new Date().toISOString(),
        syncedAtMs: Date.now(),
        shifts: [createMockShift()],
      };
      memoryStore.set(key, JSON.stringify(outdatedPayload));

      const mockDriver: ShiftStorageDriver = {
        isAvailable: async () => true,
        getItem: async (k) => memoryStore.get(k) ?? null,
        setItem: async (k, v) => { memoryStore.set(k, v); },
        deleteItem: async (k) => { memoryStore.delete(k); },
      };
      setShiftStorageDriverForTesting(mockDriver);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const result = await loadOfflineUpcomingShifts('user-stale', 'team-1');

      expect(result).toBeNull();
      expect(memoryStore.has(key)).toBe(false); // Stale version discarded
      warnSpy.mockRestore();
    });

    it('handles storage read/write exceptions gracefully without crashing', async () => {
      const failingDriver: ShiftStorageDriver = {
        isAvailable: async () => true,
        getItem: async () => { throw new Error('Hardware keystore locked'); },
        setItem: async () => { throw new Error('Disk quota exceeded'); },
        deleteItem: async () => {},
      };
      setShiftStorageDriverForTesting(failingDriver);

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      const saveSuccess = await saveOfflineUpcomingShifts('user-1', 'team-1', [createMockShift()]);
      expect(saveSuccess).toBe(false);

      const loadResult = await loadOfflineUpcomingShifts('user-1', 'team-1');
      expect(loadResult).toBeNull();

      warnSpy.mockRestore();
    });
  });
});
