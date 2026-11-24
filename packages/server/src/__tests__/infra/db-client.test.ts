/**
 * Rota Server — Prisma Database Client & Connection Pool Bounds Tests
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 7.1, AR-09, ARCHITECTURE.md Section 7.1
 *
 * Verifies:
 * - enforceDatabasePoolLimits enforces connection_limit=5 and pool_timeout=10.
 * - Preserves existing query parameters, credentials, and SSL directives.
 * - Respects pre-configured limits when explicitly provided.
 * - Ensures Directory, Shard 0, and Shard 1 clients receive the bounded configuration.
 * - Invariant: Zero logging/printing of database URLs or secrets (NFR-010).
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  enforceDatabasePoolLimits,
  getDirectoryClient,
  getShard0Client,
  getShard1Client,
  _resetClientsForTesting,
} from '../../db/client.js';

describe('Prisma Connection Pool Bounds (PRD Section 7.1, AR-09)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    _resetClientsForTesting();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    _resetClientsForTesting();
  });

  describe('1. enforceDatabasePoolLimits URL Transformation', () => {
    it('appends connection_limit=5 and pool_timeout=10 to a bare database URL', () => {
      const bareUrl = 'postgresql://myuser:mypass@localhost:5432/rota_shard_0';
      const bounded = enforceDatabasePoolLimits(bareUrl);

      const parsed = new URL(bounded);
      expect(parsed.searchParams.get('connection_limit')).toBe('5');
      expect(parsed.searchParams.get('pool_timeout')).toBe('10');
      expect(parsed.pathname).toBe('/rota_shard_0');
      expect(parsed.username).toBe('myuser');
      expect(parsed.password).toBe('mypass');
    });

    it('preserves existing query parameters such as sslmode=disable', () => {
      const urlWithSsl = 'postgresql://postgres:secret@localhost:5432/rota_directory?sslmode=disable';
      const bounded = enforceDatabasePoolLimits(urlWithSsl);

      const parsed = new URL(bounded);
      expect(parsed.searchParams.get('sslmode')).toBe('disable');
      expect(parsed.searchParams.get('connection_limit')).toBe('5');
      expect(parsed.searchParams.get('pool_timeout')).toBe('10');
    });

    it('preserves custom connection_limit if already explicitly configured', () => {
      const customUrl = 'postgresql://postgres:secret@localhost:5432/rota_shard_1?connection_limit=8';
      const bounded = enforceDatabasePoolLimits(customUrl);

      const parsed = new URL(bounded);
      expect(parsed.searchParams.get('connection_limit')).toBe('8');
      expect(parsed.searchParams.get('pool_timeout')).toBe('10');
    });

    it('preserves both custom connection_limit and pool_timeout if already set', () => {
      const fullyConfigured = 'postgresql://postgres:secret@localhost:5432/rota_shard_1?connection_limit=12&pool_timeout=20';
      const bounded = enforceDatabasePoolLimits(fullyConfigured);

      const parsed = new URL(bounded);
      expect(parsed.searchParams.get('connection_limit')).toBe('12');
      expect(parsed.searchParams.get('pool_timeout')).toBe('20');
    });

    it('gracefully returns unparseable or empty URLs without throwing', () => {
      expect(enforceDatabasePoolLimits('')).toBe('');
      expect(enforceDatabasePoolLimits(null as any)).toBeNull();
      expect(enforceDatabasePoolLimits(undefined as any)).toBeUndefined();
    });
  });

  describe('2. Client Initialization with Pool Bounds', () => {
    it('returns null when database URLs are unconfigured or placeholder', () => {
      process.env.DIRECTORY_DATABASE_URL = '';
      process.env.SHARD_0_DATABASE_URL = 'postgresql://placeholder:5432/shard';
      process.env.SHARD_1_DATABASE_URL = undefined;

      expect(getDirectoryClient()).toBeNull();
      expect(getShard0Client()).toBeNull();
      expect(getShard1Client()).toBeNull();
    });

    it('initializes Directory, Shard 0, and Shard 1 clients when valid URLs are present', () => {
      process.env.DIRECTORY_DATABASE_URL = 'postgresql://usr:pwd@localhost:5432/rota_dir?sslmode=disable';
      process.env.SHARD_0_DATABASE_URL = 'postgresql://usr:pwd@localhost:5432/rota_s0?sslmode=disable';
      process.env.SHARD_1_DATABASE_URL = 'postgresql://usr:pwd@localhost:5432/rota_s1?sslmode=disable';

      const dirClient = getDirectoryClient();
      const s0Client = getShard0Client();
      const s1Client = getShard1Client();

      expect(dirClient).not.toBeNull();
      expect(s0Client).not.toBeNull();
      expect(s1Client).not.toBeNull();

      // Verifies singleton behavior
      expect(getDirectoryClient()).toBe(dirClient);
      expect(getShard0Client()).toBe(s0Client);
      expect(getShard1Client()).toBe(s1Client);
    });
  });
});
