import { describe, it, expect } from 'vitest';
import { loadEnv } from '../config/env.js';

describe('Environment Configuration & Validation (Phase 3A)', () => {
  describe('JWT Secret Safeguards', () => {
    it('defaults to safe minimum 32-character development secret in development mode', () => {
      const env = loadEnv({ NODE_ENV: 'development' });
      expect(env.JWT_SECRET).toBe('development-jwt-secret-minimum-32-chars-long');
      expect(env.JWT_SECRET.length).toBeGreaterThanOrEqual(32);
    });

    it('rejects JWT_SECRET shorter than 32 characters', () => {
      expect(() =>
        loadEnv({
          NODE_ENV: 'development',
          JWT_SECRET: 'too-short-secret',
        })
      ).toThrow(/JWT_SECRET must be at least 32 characters long/);
    });

    it('rejects development placeholder JWT_SECRET in production mode', () => {
      expect(() =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'development-jwt-secret-minimum-32-chars-long',
        })
      ).toThrow(/In production mode, JWT_SECRET must be explicitly set to a unique high-entropy secret/);
    });

    it('rejects example placeholder JWT_SECRET in production mode', () => {
      expect(() =>
        loadEnv({
          NODE_ENV: 'production',
          JWT_SECRET: 'your_jwt_secret_min_32_characters_long_example',
        })
      ).toThrow(/In production mode, JWT_SECRET must be explicitly set to a unique high-entropy secret/);
    });

    it('accepts valid high-entropy JWT_SECRET in production mode', () => {
      const validSecret = 'c7f9e8a1d2b34567890abcdef1234567890abcdef1234567890abcdef12345';
      const env = loadEnv({
        NODE_ENV: 'production',
        JWT_SECRET: validSecret,
      });
      expect(env.JWT_SECRET).toBe(validSecret);
    });

    it('falls back to JWT_ACCESS_SECRET alias if JWT_SECRET is not provided', () => {
      const aliasSecret = 'custom-alias-secret-minimum-32-chars-long-for-testing';
      const env = loadEnv({
        NODE_ENV: 'development',
        JWT_ACCESS_SECRET: aliasSecret,
      });
      expect(env.JWT_SECRET).toBe(aliasSecret);
    });

    it('prefers JWT_SECRET over JWT_ACCESS_SECRET alias if both are provided', () => {
      const primarySecret = 'primary-jwt-secret-minimum-32-characters-long';
      const aliasSecret = 'alias-jwt-secret-minimum-32-characters-long';
      const env = loadEnv({
        NODE_ENV: 'development',
        JWT_SECRET: primarySecret,
        JWT_ACCESS_SECRET: aliasSecret,
      });
      expect(env.JWT_SECRET).toBe(primarySecret);
    });
  });

  describe('Port Configuration & Safety Invariant', () => {
    it('defaults PORT to 3000 when unspecified', () => {
      const env = loadEnv({});
      expect(env.PORT).toBe(3000);
    });

    it('allows valid override ports', () => {
      const env = loadEnv({ PORT: '4000' });
      expect(env.PORT).toBe(4000);
    });

    it('strictly rejects PORT=3001 to protect portfolio application invariant', () => {
      expect(() => loadEnv({ PORT: '3001' })).toThrow(
        /Port 3001 is reserved for the active portfolio application/
      );
    });

    it('rejects non-numeric and out-of-range ports', () => {
      expect(() => loadEnv({ PORT: 'not-a-port' })).toThrow(/valid TCP port number/);
      expect(() => loadEnv({ PORT: '0' })).toThrow(/valid TCP port number/);
      expect(() => loadEnv({ PORT: '70000' })).toThrow(/valid TCP port number/);
    });
  });

  describe('Optional Configurations & Decoupled Startup', () => {
    it('allows startup without GOOGLE_CLIENT_ID (email/password readiness independent of Google)', () => {
      const env = loadEnv({});
      expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
    });

    it('retains GOOGLE_CLIENT_ID when provided', () => {
      const env = loadEnv({ GOOGLE_CLIENT_ID: 'google-client-id-123.apps.googleusercontent.com' });
      expect(env.GOOGLE_CLIENT_ID).toBe('google-client-id-123.apps.googleusercontent.com');
    });

    it('allows startup without REDIS_URL', () => {
      const env = loadEnv({});
      expect(env.REDIS_URL).toBeUndefined();
    });

    it('retains REDIS_URL when provided', () => {
      const env = loadEnv({ REDIS_URL: 'rediss://default:secret@redis.example.com:6379' });
      expect(env.REDIS_URL).toBe('rediss://default:secret@redis.example.com:6379');
    });

    it('allows server startup without database URLs configured (readiness endpoint reports unconfigured)', () => {
      const env = loadEnv({});
      expect(env.DIRECTORY_DATABASE_URL).toBeUndefined();
      expect(env.SHARD_0_DATABASE_URL).toBeUndefined();
      expect(env.SHARD_1_DATABASE_URL).toBeUndefined();
    });

    it('retains database URLs when configured', () => {
      const env = loadEnv({
        DIRECTORY_DATABASE_URL: 'postgresql://postgres:pass@localhost:5432/directory',
        SHARD_0_DATABASE_URL: 'postgresql://postgres:pass@localhost:5432/shard0',
        SHARD_1_DATABASE_URL: 'postgresql://postgres:pass@localhost:5432/shard1',
      });
      expect(env.DIRECTORY_DATABASE_URL).toBe('postgresql://postgres:pass@localhost:5432/directory');
      expect(env.SHARD_0_DATABASE_URL).toBe('postgresql://postgres:pass@localhost:5432/shard0');
      expect(env.SHARD_1_DATABASE_URL).toBe('postgresql://postgres:pass@localhost:5432/shard1');
    });
  });
});
