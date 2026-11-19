/**
 * Rota — Unit & Automated Tests for Activity Feed Seed Generator (Batch 3.B)
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Sections 5.5, 11.5 & Section 16 (AR-31)
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveTeamShard, ShardIndex } from '@rota/shared/router';
import {
  ALL_CANONICAL_ACTIVITY_TYPES,
  DEFAULT_BATCH_SIZE,
  DEFAULT_SEED_COUNT,
  DEFAULT_SPAN_DAYS,
  SEED_BATCH_TAG,
  ActivitySeedActor,
  ActivitySeedDependencies,
  ActivitySeedSafetyError,
  cleanupSeedActivityRecords,
  computeSeedDistribution,
  createMulberry32,
  deterministicUuid,
  generateDeterministicActivityRecords,
  getDefaultSeedActors,
  seedActivityRecords,
  validateActivitySeedSafety,
} from '../db/activitySeed.js';
import { parseActivityCliArgs } from '../../scripts/seed-activity.js';

// Deterministic test team IDs:
// Team 0 routes to Shard 0 (hash % 2 === 0)
// Team 1 routes to Shard 1 (hash % 2 === 1)
const TEST_TEAM_SHARD_0 = '00000000-0000-4000-8000-000000000006';
const TEST_TEAM_SHARD_1 = '00000000-0000-4000-8000-000000000001';

interface MockActivityRecord {
  id: string;
  teamId: string;
  type: string;
  actorUserId: string;
  actorName: string;
  shiftId: string | null;
  swapRequestId: string | null;
  summary: Record<string, unknown>;
  createdAt: Date;
}

function createMockShardPrisma() {
  const teams = new Map<string, any>();
  const activityRecords = new Map<string, MockActivityRecord>();

  return {
    teams,
    activityRecords,
    client: {
      team: {
        async findUnique({ where }: any) {
          return teams.get(where.id) ?? null;
        },
      },
      activityRecord: {
        async findMany({ where, select }: any) {
          let list = Array.from(activityRecords.values()).filter((r) => {
            if (where?.teamId && r.teamId !== where.teamId) return false;
            if (where?.id?.in && !where.id.in.includes(r.id)) return false;
            return true;
          });
          if (select?.id) {
            return list.map((r) => ({ id: r.id }));
          }
          return list;
        },
        async createMany({ data }: any) {
          let inserted = 0;
          for (const item of data) {
            if (!activityRecords.has(item.id)) {
              activityRecords.set(item.id, {
                ...item,
                createdAt: item.createdAt instanceof Date ? item.createdAt : new Date(item.createdAt),
              });
              inserted++;
            }
          }
          return { count: inserted };
        },
        async count({ where }: any) {
          const list = Array.from(activityRecords.values()).filter((r) => {
            if (where?.teamId && r.teamId !== where.teamId) return false;
            if (where?.summary?.path && where?.summary?.equals) {
              const pathKey = where.summary.path[0];
              if (r.summary[pathKey] !== where.summary.equals) return false;
            }
            return true;
          });
          return list.length;
        },
        async deleteMany({ where }: any) {
          let deleted = 0;
          for (const [id, r] of Array.from(activityRecords.entries())) {
            let matches = true;
            if (where?.teamId && r.teamId !== where.teamId) matches = false;
            if (where?.summary?.path && where?.summary?.equals) {
              const pathKey = where.summary.path[0];
              if (r.summary[pathKey] !== where.summary.equals) matches = false;
            }
            if (matches) {
              activityRecords.delete(id);
              deleted++;
            }
          }
          return { count: deleted };
        },
      },
    } as any,
  };
}

describe('Batch 3.B: Activity Feed 10,000-Record Seed Generator', () => {
  let validDevEnv: Record<string, string>;

  beforeEach(() => {
    validDevEnv = {
      NODE_ENV: 'development',
      ALLOW_DEV_SEED: 'true',
      SHARD_0_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/rota_shard_0',
      SHARD_1_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/rota_shard_1',
    };
  });

  describe('1. Deterministic Record Generation & Uniformity', () => {
    it('produces identical records on repeated executions with the same options', () => {
      const records1 = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 100,
        randomSeed: 12345,
      });

      const records2 = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 100,
        randomSeed: 12345,
      });

      expect(records1).toHaveLength(100);
      expect(records2).toHaveLength(100);
      expect(records1).toEqual(records2);
    });

    it('produces different deterministic sets when randomSeed or teamId changes', () => {
      const setA = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 50,
        randomSeed: 1,
      });

      const setB = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 50,
        randomSeed: 2,
      });

      const setC = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_1,
        count: 50,
        randomSeed: 1,
      });

      expect(setA[0].id).not.toEqual(setB[0].id);
      expect(setA[0].id).not.toEqual(setC[0].id);
    });

    it('generates 10,000 unique RFC 4122 v4 UUID identifiers without collisions', () => {
      const records = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 10000,
        randomSeed: 42,
      });

      expect(records).toHaveLength(10000);
      const idSet = new Set(records.map((r) => r.id));
      expect(idSet.size).toBe(10000);

      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
      for (let i = 0; i < 50; i++) {
        expect(records[i].id).toMatch(uuidRegex);
      }
    });
  });

  describe('2. Canonical Activity Types & Realistic Distribution', () => {
    it('covers all 10 canonical activity types in the 10,000-record set', () => {
      const records = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 10000,
      });

      const distribution = computeSeedDistribution(records);

      for (const canonicalType of ALL_CANONICAL_ACTIVITY_TYPES) {
        expect(
          distribution.typeDistribution[canonicalType],
          `Activity type ${canonicalType} must be represented in seed`
        ).toBeGreaterThan(0);
      }

      // Verify realistic shift vs swap weight balance
      const shiftEvents =
        distribution.typeDistribution.SHIFT_CREATED +
        distribution.typeDistribution.SHIFT_UPDATED +
        distribution.typeDistribution.SHIFT_DELETED;

      const swapEvents =
        distribution.typeDistribution.SWAP_REQUESTED +
        distribution.typeDistribution.SWAP_ACCEPTED +
        distribution.typeDistribution.SWAP_DECLINED +
        distribution.typeDistribution.SWAP_APPROVED +
        distribution.typeDistribution.SWAP_REJECTED +
        distribution.typeDistribution.SWAP_CANCELLED +
        distribution.typeDistribution.SWAP_EXPIRED;

      expect(shiftEvents + swapEvents).toBe(10000);
      expect(shiftEvents).toBeGreaterThan(3000);
      expect(swapEvents).toBeGreaterThan(4000);
    });

    it('uses valid actor references across all records', () => {
      const customActors: ActivitySeedActor[] = [
        { id: 'user-01', name: 'Chef Mario' },
        { id: 'user-02', name: 'Sous Luigi' },
      ];

      const records = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 200,
        actors: customActors,
      });

      for (const record of records) {
        expect(['user-01', 'user-02']).toContain(record.actorUserId);
        expect(['Chef Mario', 'Sous Luigi']).toContain(record.actorName);
      }
    });
  });

  describe('3. Timestamp Ordering, Precision & Tie-Breaking Clusters', () => {
    it('spans approximately 90 days with millisecond timestamp precision', () => {
      const refDate = new Date('2026-10-29T12:00:00.000Z');
      const spanDays = 90;

      const records = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 5000,
        spanDays,
        referenceDate: refDate,
      });

      const distribution = computeSeedDistribution(records);
      const oldestMs = new Date(distribution.oldestTimestamp).getTime();
      const newestMs = new Date(distribution.newestTimestamp).getTime();
      const rangeDays = (newestMs - oldestMs) / (24 * 3600 * 1000);

      expect(rangeDays).toBeGreaterThan(80);
      expect(rangeDays).toBeLessThanOrEqual(91);

      // Verify records are strictly sorted descending: createdAt DESC, id DESC
      for (let i = 0; i < records.length - 1; i++) {
        const t1 = records[i].createdAt.getTime();
        const t2 = records[i + 1].createdAt.getTime();
        expect(t1).toBeGreaterThanOrEqual(t2);
        if (t1 === t2) {
          expect(records[i].id.localeCompare(records[i + 1].id)).toBeGreaterThan(0);
        }
      }
    });

    it('includes a deliberate cluster of 50 records sharing identical timestamp (T-FEED-02)', () => {
      const records = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 1000,
        includeTimestampClusters: true,
      });

      const distribution = computeSeedDistribution(records);
      expect(distribution.clusterCount).toBeGreaterThanOrEqual(50);

      // Group by timestamp to find the exact 50-item cluster
      const timestampMap = new Map<number, typeof records>();
      for (const rec of records) {
        const t = rec.createdAt.getTime();
        const existing = timestampMap.get(t) || [];
        existing.push(rec);
        timestampMap.set(t, existing);
      }

      const clusters = Array.from(timestampMap.values()).filter((arr) => arr.length === 50);
      expect(clusters.length).toBeGreaterThanOrEqual(1);

      // Ensure the clustered records have distinct IDs and are tie-broken by id DESC
      const cluster = clusters[0];
      const uniqueIds = new Set(cluster.map((c) => c.id));
      expect(uniqueIds.size).toBe(50);

      for (let i = 0; i < cluster.length - 1; i++) {
        expect(cluster[i].id.localeCompare(cluster[i + 1].id)).toBeGreaterThan(0);
      }
    });
  });

  describe('4. Tenant Isolation & Shard Routing', () => {
    it('scopes all records strictly to the requested teamId', () => {
      const records = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_1,
        count: 500,
      });

      for (const record of records) {
        expect(record.teamId).toBe(TEST_TEAM_SHARD_1);
        expect(record.summary.isSeed).toBe(true);
        expect(record.summary.seedBatch).toBe(SEED_BATCH_TAG);
      }
    });

    it('routes teams accurately to Shard 0 or Shard 1 via resolveTeamShard', () => {
      const safety0 = validateActivitySeedSafety({
        teamId: TEST_TEAM_SHARD_0,
        env: validDevEnv,
        dryRun: true,
      });
      expect(safety0.shardIndex).toBe(0);
      expect(safety0.targetDatabase).toBe('rota_shard_0');

      const safety1 = validateActivitySeedSafety({
        teamId: TEST_TEAM_SHARD_1,
        env: validDevEnv,
        dryRun: true,
      });
      expect(safety1.shardIndex).toBe(1);
      expect(safety1.targetDatabase).toBe('rota_shard_1');
    });
  });

  describe('5. Safety Controls & Environment Rejection', () => {
    it('rejects execution when NODE_ENV is production', () => {
      expect(() =>
        validateActivitySeedSafety({
          teamId: TEST_TEAM_SHARD_0,
          env: { ...validDevEnv, NODE_ENV: 'production' },
          confirmDev: true,
        })
      ).toThrowError(/strictly prohibited when NODE_ENV=production/);
    });

    it('rejects execution when ALLOW_DEV_SEED is missing or not true', () => {
      expect(() =>
        validateActivitySeedSafety({
          teamId: TEST_TEAM_SHARD_0,
          env: { ...validDevEnv, ALLOW_DEV_SEED: 'false' },
          confirmDev: true,
        })
      ).toThrowError(/ALLOW_DEV_SEED=true/);

      expect(() =>
        validateActivitySeedSafety({
          teamId: TEST_TEAM_SHARD_0,
          env: { ...validDevEnv, ALLOW_DEV_SEED: undefined },
          confirmDev: true,
        })
      ).toThrowError(/ALLOW_DEV_SEED=true/);
    });

    it('rejects mutating execution when --confirm-dev is missing and dryRun=false', () => {
      expect(() =>
        validateActivitySeedSafety({
          teamId: TEST_TEAM_SHARD_0,
          env: validDevEnv,
          confirmDev: false,
          dryRun: false,
        })
      ).toThrowError(/pass the explicit --confirm-dev argument/);
    });

    it('permits dry-run execution without --confirm-dev', () => {
      expect(() =>
        validateActivitySeedSafety({
          teamId: TEST_TEAM_SHARD_0,
          env: validDevEnv,
          confirmDev: false,
          dryRun: true,
        })
      ).not.toThrow();
    });

    it('rejects non-UUID teamId formats', () => {
      expect(() =>
        validateActivitySeedSafety({
          teamId: 'invalid-team-id',
          env: validDevEnv,
          dryRun: true,
        })
      ).toThrowError(/not a valid UUID v4 format/);

      expect(() =>
        validateActivitySeedSafety({
          teamId: '',
          env: validDevEnv,
          dryRun: true,
        })
      ).toThrowError(/--team-id is required/);
    });

    it('rejects remote cloud hosts (render, neon, supabase, railway, aws)', () => {
      const cloudHosts = [
        'postgresql://user:pass@ep-pooler.neon.tech/rota_shard_0',
        'postgresql://user:pass@db.supabase.co:5432/rota_shard_0',
        'postgresql://user:pass@dpg-xxx.render.com/rota_shard_0',
        'postgresql://user:pass@containers.railway.app/rota_shard_0',
      ];

      for (const cloudUrl of cloudHosts) {
        expect(() =>
          validateActivitySeedSafety({
            teamId: TEST_TEAM_SHARD_0,
            env: { ...validDevEnv, SHARD_0_DATABASE_URL: cloudUrl },
            confirmDev: true,
          })
        ).toThrowError(/targets non-loopback host/);
      }
    });

    it('rejects URLs containing unedited placeholder fragments', () => {
      expect(() =>
        validateActivitySeedSafety({
          teamId: TEST_TEAM_SHARD_0,
          env: {
            ...validDevEnv,
            SHARD_0_DATABASE_URL: 'postgresql://user:password@localhost:5432/rota_shard_0',
          },
          confirmDev: true,
        })
      ).toThrowError(/unedited placeholder fragment/);
    });

    it('rejects unexpected database names', () => {
      expect(() =>
        validateActivitySeedSafety({
          teamId: TEST_TEAM_SHARD_0,
          env: {
            ...validDevEnv,
            SHARD_0_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/production_app',
          },
          confirmDev: true,
        })
      ).toThrowError(/targets database 'production_app', expected 'rota_shard_0'/);
    });
  });

  describe('6. Dry-Run Safety & Zero DB Mutation Guarantee', () => {
    it('performs full calculation in dry-run mode with zero database writes', async () => {
      const mockShard = createMockShardPrisma();
      const deps: ActivitySeedDependencies = {
        getShardClient: () => mockShard.client,
      };

      const result = await seedActivityRecords(deps, {
        teamId: TEST_TEAM_SHARD_0,
        count: 500,
        dryRun: true,
        env: validDevEnv,
      });

      expect(result.dryRun).toBe(true);
      expect(result.requestedCount).toBe(500);
      expect(result.generatedCount).toBe(500);
      expect(result.insertedCount).toBe(0);
      expect(mockShard.activityRecords.size).toBe(0);
    });
  });

  describe('7. Batch Chunking & Idempotent Insertion', () => {
    it('inserts records in safe batches of ~1,000 and skips duplicates on rerun', async () => {
      const mockShard = createMockShardPrisma();
      // Pre-seed team record on target shard
      mockShard.teams.set(TEST_TEAM_SHARD_0, {
        id: TEST_TEAM_SHARD_0,
        name: 'Alpha Kitchen',
        memberships: [
          { userId: 'user-01', displayName: 'Chef Mario' },
          { userId: 'user-02', displayName: 'Cook Luigi' },
        ],
      });

      const cacheInvalidateSpy = vi.fn();
      const deps: ActivitySeedDependencies = {
        getShardClient: () => mockShard.client,
        invalidateCache: cacheInvalidateSpy,
      };

      // 1. Initial seed of 2,500 records with batchSize: 1000 -> 3 batches (1000, 1000, 500)
      const run1 = await seedActivityRecords(deps, {
        teamId: TEST_TEAM_SHARD_0,
        count: 2500,
        batchSize: 1000,
        confirmDev: true,
        env: validDevEnv,
      });

      expect(run1.dryRun).toBe(false);
      expect(run1.insertedCount).toBe(2500);
      expect(run1.batchCount).toBe(3);
      expect(run1.skippedExistingCount).toBe(0);
      expect(mockShard.activityRecords.size).toBe(2500);
      expect(cacheInvalidateSpy).toHaveBeenCalledWith(TEST_TEAM_SHARD_0);

      // 2. Second run with the same options must detect existing records and insert 0 duplicates
      const run2 = await seedActivityRecords(deps, {
        teamId: TEST_TEAM_SHARD_0,
        count: 2500,
        batchSize: 1000,
        confirmDev: true,
        env: validDevEnv,
      });

      expect(run2.insertedCount).toBe(0);
      expect(run2.skippedExistingCount).toBe(2500);
      expect(mockShard.activityRecords.size).toBe(2500);
    });
  });

  describe('8. Isolated Cleanup Guarantee', () => {
    it('purges only seed-generated records and leaves legitimate activity intact', async () => {
      const mockShard = createMockShardPrisma();
      mockShard.teams.set(TEST_TEAM_SHARD_0, { id: TEST_TEAM_SHARD_0, name: 'Alpha Kitchen' });

      // Add a legitimate existing activity record created by user actions
      mockShard.activityRecords.set('legit-real-user-event-1', {
        id: 'legit-real-user-event-1',
        teamId: TEST_TEAM_SHARD_0,
        type: 'SHIFT_CREATED',
        actorUserId: 'real-user-1',
        actorName: 'Real Manager',
        shiftId: 'shift-1',
        swapRequestId: null,
        summary: { title: 'Authentic Live Shift' },
        createdAt: new Date(),
      });

      // Add seed records
      const seedRecords = generateDeterministicActivityRecords({
        teamId: TEST_TEAM_SHARD_0,
        count: 100,
      });
      for (const rec of seedRecords) {
        mockShard.activityRecords.set(rec.id, rec as any);
      }

      expect(mockShard.activityRecords.size).toBe(101);

      const deps: ActivitySeedDependencies = {
        getShardClient: () => mockShard.client,
      };

      // 1. Dry-run cleanup: previews eligible records without deletion
      const preview = await cleanupSeedActivityRecords(deps, {
        teamId: TEST_TEAM_SHARD_0,
        dryRun: true,
        env: validDevEnv,
      });

      expect(preview.dryRun).toBe(true);
      expect(preview.eligibleCount).toBe(100);
      expect(preview.deletedCount).toBe(0);
      expect(mockShard.activityRecords.size).toBe(101);

      // 2. Actual cleanup: deletes the 100 seed records
      const cleanup = await cleanupSeedActivityRecords(deps, {
        teamId: TEST_TEAM_SHARD_0,
        confirmDev: true,
        env: validDevEnv,
      });

      expect(cleanup.dryRun).toBe(false);
      expect(cleanup.deletedCount).toBe(100);
      expect(mockShard.activityRecords.size).toBe(1);

      // Verify legitimate non-seed row survives
      const surviving = mockShard.activityRecords.get('legit-real-user-event-1');
      expect(surviving).toBeDefined();
      expect(surviving?.summary.title).toBe('Authentic Live Shift');
    });
  });

  describe('9. CLI Argument Parser', () => {
    it('parses options accurately with defaults', () => {
      const args1 = parseActivityCliArgs([
        '--team-id=11111111-2222-4333-8444-555555555555',
        '--count=5000',
        '--batch-size=500',
        '--span-days=60',
        '--dry-run',
      ]);

      expect(args1.teamId).toBe('11111111-2222-4333-8444-555555555555');
      expect(args1.count).toBe(5000);
      expect(args1.batchSize).toBe(500);
      expect(args1.spanDays).toBe(60);
      expect(args1.dryRun).toBe(true);
      expect(args1.cleanup).toBe(false);
      expect(args1.confirmDev).toBe(false);

      const args2 = parseActivityCliArgs(['--cleanup', '--confirm-dev', '--help']);
      expect(args2.cleanup).toBe(true);
      expect(args2.confirmDev).toBe(true);
      expect(args2.help).toBe(true);
      expect(args2.count).toBe(DEFAULT_SEED_COUNT);
    });
  });
});
