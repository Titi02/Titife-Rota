import { describe, it, expect, vi } from 'vitest';
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';

const require = createRequire(import.meta.url);
const {
  validateUrl,
  getTargets,
  runDeploy,
  runStatus,
  resolvePrismaCli,
  resolveAndLoadEnv,
} = require('../../scripts/migrate.js');

describe('Database Migration Tooling (Phase 3A)', () => {
  describe('Prisma CLI Local Entrypoint Resolution', () => {
    it('resolves the locally installed Prisma CLI entrypoint without global fallback', () => {
      const cliPath = resolvePrismaCli();
      expect(cliPath).toBeDefined();
      expect(typeof cliPath).toBe('string');
      expect(cliPath).toMatch(/prisma[\\/]build[\\/]index\.js$/);
    });
  });

  describe('PostgreSQL Connection URL Validation & Credential Masking', () => {
    it('rejects missing or empty database URLs', () => {
      expect(() => validateUrl('DIRECTORY_DATABASE_URL', '', 'Directory Database')).toThrow(
        /DIRECTORY_DATABASE_URL is not configured in environment/
      );
      expect(() => validateUrl('SHARD_0_DATABASE_URL', undefined, 'Shard 0')).toThrow(
        /SHARD_0_DATABASE_URL is not configured in environment/
      );
      expect(() => validateUrl('SHARD_1_DATABASE_URL', '   ', 'Shard 1')).toThrow(
        /SHARD_1_DATABASE_URL is not configured in environment/
      );
    });

    it('rejects non-PostgreSQL connection URLs', () => {
      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'mysql://user:pass@localhost:3306/db', 'Directory Database')
      ).toThrow(/not a valid PostgreSQL connection URL/);

      expect(() =>
        validateUrl('SHARD_0_DATABASE_URL', 'https://database.example.com', 'Shard 0')
      ).toThrow(/not a valid PostgreSQL connection URL/);

      expect(() =>
        validateUrl('SHARD_1_DATABASE_URL', 'invalid-connection-string', 'Shard 1')
      ).toThrow(/not a valid PostgreSQL connection URL/);
    });

    it('rejects unedited placeholder and template credentials', () => {
      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'postgresql://user:password@localhost:5432/directory', 'Directory Database')
      ).toThrow(/contains unedited example credentials or placeholders/);

      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'postgresql://placeholder:5432/directory', 'Directory Database')
      ).toThrow(/contains unedited example credentials or placeholders/);

      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'postgresql://your_user:pass@localhost:5432/directory', 'Directory Database')
      ).toThrow(/contains unedited example credentials or placeholders/);

      expect(() =>
        validateUrl(
          'DIRECTORY_DATABASE_URL',
          'postgresql://user:secret@ep-directory-pooler.region.neon.tech/neondb',
          'Directory Database'
        )
      ).toThrow(/contains unedited example credentials or placeholders/);

      expect(() =>
        validateUrl(
          'SHARD_0_DATABASE_URL',
          'postgresql://user:secret@ep-shard-0-pooler.region.neon.tech/neondb',
          'Shard 0'
        )
      ).toThrow(/contains unedited example credentials or placeholders/);

      expect(() =>
        validateUrl(
          'SHARD_1_DATABASE_URL',
          'postgresql://user:secret@ep-shard-1-pooler.region.neon.tech/neondb',
          'Shard 1'
        )
      ).toThrow(/contains unedited example credentials or placeholders/);
    });

    it('rejects PostgreSQL URLs with missing hostname', () => {
      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'postgresql:///rota_directory', 'Directory Database')
      ).toThrow(/DIRECTORY_DATABASE_URL is missing a valid hostname in connection URL/);

      expect(() =>
        validateUrl('SHARD_0_DATABASE_URL', 'postgresql:///rota_shard_0', 'Shard 0')
      ).toThrow(/SHARD_0_DATABASE_URL is missing a valid hostname in connection URL/);

      expect(() =>
        validateUrl('SHARD_1_DATABASE_URL', 'postgresql://', 'Shard 1')
      ).toThrow(/SHARD_1_DATABASE_URL is missing a valid hostname in connection URL/);
    });

    it('rejects PostgreSQL URLs with missing database name', () => {
      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'postgresql://db.example.com', 'Directory Database')
      ).toThrow(/DIRECTORY_DATABASE_URL is missing a database name in connection URL/);

      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'postgresql://db.example.com:5432', 'Directory Database')
      ).toThrow(/DIRECTORY_DATABASE_URL is missing a database name in connection URL/);

      expect(() =>
        validateUrl('SHARD_0_DATABASE_URL', 'postgresql://db.example.com/', 'Shard 0')
      ).toThrow(/SHARD_0_DATABASE_URL is missing a database name in connection URL/);

      expect(() =>
        validateUrl('SHARD_1_DATABASE_URL', 'postgresql://app_user:prod_pass@localhost:5432', 'Shard 1')
      ).toThrow(/SHARD_1_DATABASE_URL is missing a database name in connection URL/);
    });

    it('rejects malformed URLs that cannot be parsed by URL parser', () => {
      expect(() =>
        validateUrl('DIRECTORY_DATABASE_URL', 'postgresql://[invalid-ipv6/db', 'Directory Database')
      ).toThrow(/DIRECTORY_DATABASE_URL is not a valid PostgreSQL connection URL/);

      expect(() =>
        validateUrl('SHARD_0_DATABASE_URL', 'postgres://:5432/rota_shard_0', 'Shard 0')
      ).toThrow(/SHARD_0_DATABASE_URL is not a valid PostgreSQL connection URL/);

      expect(() =>
        validateUrl('SHARD_1_DATABASE_URL', 'postgresql://user:pass@/rota_shard_1', 'Shard 1')
      ).toThrow(/SHARD_1_DATABASE_URL is not a valid PostgreSQL connection URL/);
    });

    it('never leaks connection strings, passwords, or usernames in error messages', () => {
      const sensitivePassword = 'SuperSecretUnmaskedPassword123!';
      const sensitiveUrl = `mysql://admin:${sensitivePassword}@sensitive-host.com:3306/db`;

      try {
        validateUrl('DIRECTORY_DATABASE_URL', sensitiveUrl, 'Directory Database');
        expect.unreachable('Should have thrown validation error');
      } catch (err: unknown) {
        const message = (err as Error).message;
        expect(message).not.toContain(sensitivePassword);
        expect(message).not.toContain('admin');
        expect(message).not.toContain('sensitive-host');
        expect(message).toContain('DIRECTORY_DATABASE_URL is not a valid PostgreSQL connection URL');
      }

      const placeholderSensitiveUrl = `postgresql://user:password@secret-host.internal:5432/db`;
      try {
        validateUrl('SHARD_0_DATABASE_URL', placeholderSensitiveUrl, 'Shard 0');
        expect.unreachable('Should have thrown validation error');
      } catch (err: unknown) {
        const message = (err as Error).message;
        expect(message).not.toContain('secret-host');
        expect(message).toContain('SHARD_0_DATABASE_URL contains unedited example credentials or placeholders');
      }

      const sensitiveMissingDbUrl = `postgresql://admin_user:${sensitivePassword}@sensitive-db.internal:5432`;
      try {
        validateUrl('DIRECTORY_DATABASE_URL', sensitiveMissingDbUrl, 'Directory Database');
        expect.unreachable('Should have thrown validation error');
      } catch (err: unknown) {
        const message = (err as Error).message;
        expect(message).not.toContain(sensitivePassword);
        expect(message).not.toContain('admin_user');
        expect(message).not.toContain('sensitive-db.internal');
        expect(message).toContain('DIRECTORY_DATABASE_URL is missing a database name in connection URL');
      }
    });

    it('accepts valid PostgreSQL URLs with real non-placeholder credentials', () => {
      expect(() =>
        validateUrl(
          'DIRECTORY_DATABASE_URL',
          'postgresql://app_user:prod_pass_987@localhost:5432/rota_directory',
          'Directory Database'
        )
      ).not.toThrow();

      expect(() =>
        validateUrl(
          'SHARD_0_DATABASE_URL',
          'postgres://shard_admin:secure_pass_456@db-host.internal:5432/rota_shard_0',
          'Shard 0'
        )
      ).not.toThrow();
    });
  });

  describe('Target Mapping & Isolation', () => {
    it('defines exactly the 3 distinct database targets with correct schemas and keys', () => {
      const targets = getTargets();
      expect(targets).toHaveLength(3);

      const directoryTarget = targets.find((t: { id: string }) => t.id === 'directory');
      expect(directoryTarget).toBeDefined();
      expect(directoryTarget.schema).toBe('prisma/directory/schema.prisma');
      expect(directoryTarget.key).toBe('DIRECTORY_DATABASE_URL');
      expect(directoryTarget.envVar).toBe('DIRECTORY_DATABASE_URL');

      const shard0Target = targets.find((t: { id: string }) => t.id === 'shard0');
      expect(shard0Target).toBeDefined();
      expect(shard0Target.schema).toBe('prisma/shard/schema.prisma');
      expect(shard0Target.key).toBe('SHARD_0_DATABASE_URL');
      expect(shard0Target.envVar).toBe('SHARD_DATABASE_URL');

      const shard1Target = targets.find((t: { id: string }) => t.id === 'shard1');
      expect(shard1Target).toBeDefined();
      expect(shard1Target.schema).toBe('prisma/shard/schema.prisma');
      expect(shard1Target.key).toBe('SHARD_1_DATABASE_URL');
      expect(shard1Target.envVar).toBe('SHARD_DATABASE_URL');
    });
  });

  describe('Migration Deploy Execution (runDeploy)', () => {
    const validEnv = {
      DIRECTORY_DATABASE_URL: 'postgresql://db_user:real_pass_1@localhost:5432/directory',
      SHARD_0_DATABASE_URL: 'postgresql://db_user:real_pass_2@localhost:5432/shard0',
      SHARD_1_DATABASE_URL: 'postgresql://db_user:real_pass_3@localhost:5432/shard1',
    };

    it('rejects unknown deployment targets', () => {
      expect(() =>
        runDeploy('nonexistent-target', {
          envSource: validEnv,
          execRunner: vi.fn(),
          logger: { log: vi.fn(), error: vi.fn() },
        })
      ).toThrow(/Unknown deployment target: nonexistent-target/);
    });

    it('deploys to directory target with directory schema and DIRECTORY_DATABASE_URL', () => {
      const mockExec = vi.fn();
      runDeploy('directory', {
        envSource: validEnv,
        execRunner: mockExec,
        prismaBin: '/mock/prisma/index.js',
        logger: { log: vi.fn(), error: vi.fn() },
      });

      expect(mockExec).toHaveBeenCalledTimes(1);
      const [execPath, args, options] = mockExec.mock.calls[0];
      expect(execPath).toBe(process.execPath);
      expect(args).toEqual(['/mock/prisma/index.js', 'migrate', 'deploy', '--schema=prisma/directory/schema.prisma']);
      expect(options.env.DIRECTORY_DATABASE_URL).toBe(validEnv.DIRECTORY_DATABASE_URL);
    });

    it('deploys to shard 0 mapping SHARD_0_DATABASE_URL to SHARD_DATABASE_URL', () => {
      const mockExec = vi.fn();
      runDeploy('shard0', {
        envSource: validEnv,
        execRunner: mockExec,
        prismaBin: '/mock/prisma/index.js',
        logger: { log: vi.fn(), error: vi.fn() },
      });

      expect(mockExec).toHaveBeenCalledTimes(1);
      const [, args, options] = mockExec.mock.calls[0];
      expect(args).toEqual(['/mock/prisma/index.js', 'migrate', 'deploy', '--schema=prisma/shard/schema.prisma']);
      expect(options.env.SHARD_DATABASE_URL).toBe(validEnv.SHARD_0_DATABASE_URL);
    });

    it('deploys to shard 1 mapping SHARD_1_DATABASE_URL to SHARD_DATABASE_URL', () => {
      const mockExec = vi.fn();
      runDeploy('shard1', {
        envSource: validEnv,
        execRunner: mockExec,
        prismaBin: '/mock/prisma/index.js',
        logger: { log: vi.fn(), error: vi.fn() },
      });

      expect(mockExec).toHaveBeenCalledTimes(1);
      const [, args, options] = mockExec.mock.calls[0];
      expect(args).toEqual(['/mock/prisma/index.js', 'migrate', 'deploy', '--schema=prisma/shard/schema.prisma']);
      expect(options.env.SHARD_DATABASE_URL).toBe(validEnv.SHARD_1_DATABASE_URL);
    });

    it('executes deploy-all sequentially across Directory -> Shard 0 -> Shard 1', () => {
      const callLog: string[] = [];
      const mockExec = vi.fn().mockImplementation((_exec, args) => {
        callLog.push(args[3]); // '--schema=...'
      });

      runDeploy('all', {
        envSource: validEnv,
        execRunner: mockExec,
        prismaBin: '/mock/prisma/index.js',
        logger: { log: vi.fn(), error: vi.fn() },
      });

      expect(mockExec).toHaveBeenCalledTimes(3);
      expect(callLog).toEqual([
        '--schema=prisma/directory/schema.prisma',
        '--schema=prisma/shard/schema.prisma',
        '--schema=prisma/shard/schema.prisma',
      ]);
    });

    it('stops deploy-all immediately upon first validation failure without executing any migrations', () => {
      const invalidEnv = {
        DIRECTORY_DATABASE_URL: 'postgresql://placeholder:5432/directory', // Invalid!
        SHARD_0_DATABASE_URL: validEnv.SHARD_0_DATABASE_URL,
        SHARD_1_DATABASE_URL: validEnv.SHARD_1_DATABASE_URL,
      };
      const mockExec = vi.fn();

      expect(() =>
        runDeploy('all', {
          envSource: invalidEnv,
          execRunner: mockExec,
          prismaBin: '/mock/prisma/index.js',
          logger: { log: vi.fn(), error: vi.fn() },
        })
      ).toThrow(/DIRECTORY_DATABASE_URL contains unedited example credentials/);

      expect(mockExec).not.toHaveBeenCalled();
    });

    it('stops deploy-all immediately upon execution failure of a target', () => {
      const mockExec = vi.fn().mockImplementation((_exec, args) => {
        if (args[3].includes('directory')) {
          throw new Error('Migration failed on directory database');
        }
      });

      expect(() =>
        runDeploy('all', {
          envSource: validEnv,
          execRunner: mockExec,
          prismaBin: '/mock/prisma/index.js',
          logger: { log: vi.fn(), error: vi.fn() },
        })
      ).toThrow(/Migration failed on directory database/);

      // Verify that shard 0 and shard 1 were never attempted
      expect(mockExec).toHaveBeenCalledTimes(1);
    });
  });

  describe('Migration Status Reporting (runStatus)', () => {
    const validEnv = {
      DIRECTORY_DATABASE_URL: 'postgresql://db_user:real_pass_1@localhost:5432/directory',
      SHARD_0_DATABASE_URL: 'postgresql://db_user:real_pass_2@localhost:5432/shard0',
      SHARD_1_DATABASE_URL: 'postgresql://db_user:real_pass_3@localhost:5432/shard1',
    };

    it('successfully checks all 3 targets when all are valid and configured', () => {
      const mockExec = vi.fn();
      const mockLogger = { log: vi.fn(), error: vi.fn() };

      expect(() =>
        runStatus({
          envSource: validEnv,
          execRunner: mockExec,
          prismaBin: '/mock/prisma/index.js',
          logger: mockLogger,
        })
      ).not.toThrow();

      expect(mockExec).toHaveBeenCalledTimes(3);
    });

    it('checks all targets despite individual failures and returns non-zero at end', () => {
      const partialEnv = {
        DIRECTORY_DATABASE_URL: undefined, // Missing!
        SHARD_0_DATABASE_URL: validEnv.SHARD_0_DATABASE_URL, // Valid
        SHARD_1_DATABASE_URL: 'postgresql://placeholder:5432/shard1', // Invalid placeholder!
      };

      const mockExec = vi.fn();
      const mockLogger = { log: vi.fn(), error: vi.fn() };

      expect(() =>
        runStatus({
          envSource: partialEnv,
          execRunner: mockExec,
          prismaBin: '/mock/prisma/index.js',
          logger: mockLogger,
        })
      ).toThrow(/Migration status check failed or was unconfigured for one or more targets/);

      // Shard 0 was valid, so mockExec should have been called for Shard 0 even though Directory was missing
      expect(mockExec).toHaveBeenCalledTimes(1);

      // mockLogger.error should have recorded errors for Directory and Shard 1
      expect(mockLogger.error).toHaveBeenCalledTimes(2);
      expect(mockLogger.error.mock.calls[0][0]).toContain('DIRECTORY_DATABASE_URL is not configured');
      expect(mockLogger.error.mock.calls[1][0]).toContain('SHARD_1_DATABASE_URL contains unedited example');
    });
  });

  describe('Environment File Loading Safety', () => {
    it('safely attempts candidate paths without throwing unexpected errors if candidates do not exist', () => {
      const nonExistentCandidates = [
        '/tmp/nonexistent-env-path-1/.env',
        '/tmp/nonexistent-env-path-2/.env',
      ];
      const loaded = resolveAndLoadEnv(nonExistentCandidates);
      expect(loaded).toBeNull();
    });

    it('sanitizes environment loading syntax errors without exposing sensitive line content', () => {
      const mockEnvPath = path.resolve(__dirname, 'mock.env');
      const originalLoadEnvFile = process.loadEnvFile;
      const fsExistsSpy = vi.spyOn(fs, 'existsSync').mockReturnValue(true);

      const sensitiveLineSnippet = 'JWT_SECRET=super_secret_unmasked_value_at_line_42';
      process.loadEnvFile = vi.fn().mockImplementation(() => {
        throw new Error(`Parse error: invalid character at ${sensitiveLineSnippet}`);
      });

      try {
        expect(() => resolveAndLoadEnv([mockEnvPath])).toThrow(
          /\[FATAL\] Failed to parse environment file at .* Check file syntax\./
        );

        try {
          resolveAndLoadEnv([mockEnvPath]);
          expect.unreachable('Should have thrown parsing error');
        } catch (err: unknown) {
          const message = (err as Error).message;
          expect(message).not.toContain(sensitiveLineSnippet);
          expect(message).not.toContain('super_secret_unmasked_value');
          expect(message).not.toContain('Parse error');
          expect(message).toContain('Failed to parse environment file');
        }
      } finally {
        process.loadEnvFile = originalLoadEnvFile;
        fsExistsSpy.mockRestore();
      }
    });
  });
});
