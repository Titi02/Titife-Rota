import crypto from 'node:crypto';

export const SHARD_COUNT = 2 as const;
export type ShardIndex = 0 | 1;

/**
 * Deterministically resolves the shard index (0 or 1) for a given team ID.
 * Follows the locked PRD contract: MD5(teamId.trim().toLowerCase())[0..3] % 2
 */
export function resolveTeamShard(teamId: string): ShardIndex {
  if (typeof teamId !== 'string') {
    throw new TypeError(`Expected teamId to be a string, received ${typeof teamId}`);
  }
  const normalized = teamId.trim().toLowerCase();
  if (normalized.length === 0) {
    throw new Error('teamId cannot be empty');
  }
  const hash = crypto.createHash('md5').update(normalized).digest();
  return (hash.readUInt32BE(0) % SHARD_COUNT) as ShardIndex;
}
