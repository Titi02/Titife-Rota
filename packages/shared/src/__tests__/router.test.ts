import { describe, it, expect } from 'vitest';
import { resolveTeamShard, SHARD_COUNT } from '../router.js';

describe('resolveTeamShard Router Utility', () => {
  it('exposes locked SHARD_COUNT of 2', () => {
    expect(SHARD_COUNT).toBe(2);
  });

  describe('Independently Verified Test Vectors', () => {
    const verifiedVectors = [
      { id: '00000000-0000-0000-0000-000000000000', expectedShard: 0 },
      { id: '11111111-1111-1111-1111-111111111111', expectedShard: 0 },
      { id: 'ffffffff-ffff-ffff-ffff-ffffffffffff', expectedShard: 1 },
      { id: 'c7a18b24-9f20-4e89-a212-9c16b2e3e501', expectedShard: 1 },
      { id: '12345678-1234-5678-1234-567812345678', expectedShard: 1 },
    ];

    verifiedVectors.forEach(({ id, expectedShard }) => {
      it(`maps ${id} to Shard ${expectedShard}`, () => {
        expect(resolveTeamShard(id)).toBe(expectedShard);
      });
    });
  });

  describe('Normalization & Determinism', () => {
    it('normalizes uppercase and mixed-case UUIDs to identical shard', () => {
      const lower = 'c7a18b24-9f20-4e89-a212-9c16b2e3e501';
      const upper = 'C7A18B24-9F20-4E89-A212-9C16B2E3E501';
      const mixed = 'C7a18B24-9f20-4E89-a212-9C16b2E3e501';

      const shardLower = resolveTeamShard(lower);
      expect(resolveTeamShard(upper)).toBe(shardLower);
      expect(resolveTeamShard(mixed)).toBe(shardLower);
    });

    it('trims leading and trailing whitespace before hashing', () => {
      const raw = 'c7a18b24-9f20-4e89-a212-9c16b2e3e501';
      const padded = '  c7a18b24-9f20-4e89-a212-9c16b2e3e501 \t\n';
      expect(resolveTeamShard(padded)).toBe(resolveTeamShard(raw));
    });

    it('consistently produces the same output over repeated invocations', () => {
      const id = 'c7a18b24-9f20-4e89-a212-9c16b2e3e501';
      const first = resolveTeamShard(id);
      for (let i = 0; i < 100; i++) {
        expect(resolveTeamShard(id)).toBe(first);
      }
    });
  });

  describe('Validation & Error Guards', () => {
    it('throws TypeError for non-string inputs', () => {
      // @ts-expect-error test invalid type runtime guard
      expect(() => resolveTeamShard(null)).toThrow(TypeError);
      // @ts-expect-error test invalid type runtime guard
      expect(() => resolveTeamShard(undefined)).toThrow(TypeError);
      // @ts-expect-error test invalid type runtime guard
      expect(() => resolveTeamShard(12345)).toThrow(TypeError);
      // @ts-expect-error test invalid type runtime guard
      expect(() => resolveTeamShard({})).toThrow(TypeError);
    });

    it('throws Error for empty or whitespace-only teamId', () => {
      expect(() => resolveTeamShard('')).toThrow('teamId cannot be empty');
      expect(() => resolveTeamShard('   ')).toThrow('teamId cannot be empty');
    });
  });
});
