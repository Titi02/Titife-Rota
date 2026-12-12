/**
 * Rota Dual-Shard Database Migration Runner
 * Orchestrates Prisma migrations across Directory Database, Shard 0, and Shard 1.
 *
 * Implements Phase 3A migration tooling per docs/PHASE_3_PLAN.md Section 9.2.
 */

const fs = require('fs');
const path = require('path');
const cp = require('child_process');

/**
 * 1. Safe Root .env Resolution & Loading
 * Probes root .env relative to script directory, working directory, and package directory.
 * Fails safely with clear errors without swallowing filesystem exceptions.
 */
function resolveAndLoadEnv(customCandidates) {
  const envCandidates = customCandidates || [
    path.resolve(__dirname, '../../../.env'),
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../.env'),
  ];

  let loadedPath = null;
  for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
      try {
        if (typeof process.loadEnvFile === 'function') {
          process.loadEnvFile(envPath);
        }
        loadedPath = envPath;
        break;
      } catch {
        throw new Error(`[FATAL] Failed to parse environment file at ${envPath}. Check file syntax.`);
      }
    }
  }
  return loadedPath;
}

/**
 * 2. Resolve Project-Local Prisma CLI Entrypoint
 * Enforces use of local Prisma CLI (prisma/build/index.js) and eliminates PATH traversal.
 */
function resolvePrismaCli() {
  try {
    return require.resolve('prisma/build/index.js');
  } catch {
    throw new Error(
      '[FATAL] Project-local Prisma CLI entrypoint (prisma/build/index.js) could not be resolved.'
    );
  }
}

/**
 * 3. PostgreSQL URL Validator & Credential Masking
 * Rejects missing, non-PostgreSQL, or unedited example/placeholder credentials.
 * NEVER prints connection strings, passwords, or usernames in error messages.
 */
function validateUrl(key, url, targetName) {
  if (!url || typeof url !== 'string' || url.trim() === '') {
    throw new Error(`[FATAL] ${key} is not configured in environment. Cannot target ${targetName}.`);
  }
  const trimmed = url.trim();

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`[FATAL] ${key} is not a valid PostgreSQL connection URL.`);
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
    throw new Error(`[FATAL] ${key} is not a valid PostgreSQL connection URL.`);
  }

  if (!parsed.hostname || parsed.hostname.trim() === '') {
    throw new Error(`[FATAL] ${key} is missing a valid hostname in connection URL.`);
  }

  const dbName = parsed.pathname.replace(/^\//, '').trim();
  if (!dbName) {
    throw new Error(`[FATAL] ${key} is missing a database name in connection URL.`);
  }

  if (
    trimmed.includes('placeholder') ||
    trimmed.includes('user:password') ||
    trimmed.includes('your_') ||
    trimmed.includes('ep-directory-pooler') ||
    trimmed.includes('ep-shard-0-pooler') ||
    trimmed.includes('ep-shard-1-pooler')
  ) {
    throw new Error(`[FATAL] ${key} contains unedited example credentials or placeholders.`);
  }
}

/**
 * 4. Database Target Definitions
 */
function getTargets() {
  return [
    {
      id: 'directory',
      name: 'Directory Database',
      schema: 'prisma/directory/schema.prisma',
      migrationKey: 'MIGRATION_DIRECTORY_DATABASE_URL',
      key: 'DIRECTORY_DATABASE_URL',
      envVar: 'DIRECTORY_DATABASE_URL',
    },
    {
      id: 'shard0',
      name: 'Shard 0',
      schema: 'prisma/shard/schema.prisma',
      migrationKey: 'MIGRATION_SHARD_0_DATABASE_URL',
      key: 'SHARD_0_DATABASE_URL',
      envVar: 'SHARD_DATABASE_URL',
    },
    {
      id: 'shard1',
      name: 'Shard 1',
      schema: 'prisma/shard/schema.prisma',
      migrationKey: 'MIGRATION_SHARD_1_DATABASE_URL',
      key: 'SHARD_1_DATABASE_URL',
      envVar: 'SHARD_DATABASE_URL',
    },
  ];
}

/**
 * Resolves the database URL for a migration target.
 * Prefers dedicated owner-role `MIGRATION_*_DATABASE_URL` when set so runtime
 * credentials (`DIRECTORY_DATABASE_URL`, `SHARD_*_DATABASE_URL`) can use a
 * restricted least-privilege role (`rota_app`).
 */
function resolveTargetUrl(targetDef, envSource) {
  if (targetDef.migrationKey && envSource[targetDef.migrationKey] && envSource[targetDef.migrationKey].trim() !== '') {
    return {
      url: envSource[targetDef.migrationKey],
      sourceKey: targetDef.migrationKey,
    };
  }
  return {
    url: envSource[targetDef.key],
    sourceKey: targetDef.key,
  };
}

/**
 * 5. Run Migration Deploy
 * Deploys migrations to specified target ('directory' | 'shard0' | 'shard1' | 'all').
 * Deploy-all runs sequentially: Directory -> Shard 0 -> Shard 1, halting on first failure.
 */
function runDeploy(target, options = {}) {
  const targets = options.targets || getTargets();
  const execRunner = options.execRunner || cp.execFileSync;
  const envSource = options.envSource || process.env;
  const prismaBin = options.prismaBin || resolvePrismaCli();
  const logger = options.logger || console;

  const selected = targets.filter((t) => target === 'all' || t.id === target);
  if (selected.length === 0) {
    throw new Error(
      `[FATAL] Unknown deployment target: ${target}. Must be 'directory', 'shard0', 'shard1', or 'all'.`
    );
  }

  for (const t of selected) {
    const { url, sourceKey } = resolveTargetUrl(t, envSource);
    validateUrl(sourceKey, url, t.name);

    if (logger.log) {
      logger.log(`[MIGRATE] Deploying migrations to ${t.name} (using ${sourceKey})...`);
    }

    execRunner(process.execPath, [prismaBin, 'migrate', 'deploy', `--schema=${t.schema}`], {
      stdio: 'inherit',
      env: { ...envSource, [t.envVar]: url },
    });
  }
}

/**
 * 6. Run Migration Status
 * Checks migration status across all 3 targets.
 * Continues checking all targets even if one fails/is unconfigured, and returns non-zero at end.
 */
function runStatus(options = {}) {
  const targets = options.targets || getTargets();
  const execRunner = options.execRunner || cp.execFileSync;
  const envSource = options.envSource || process.env;
  const prismaBin = options.prismaBin || resolvePrismaCli();
  const logger = options.logger || console;

  let hasError = false;

  for (const t of targets) {
    if (logger.log) {
      logger.log(`\n=== ${t.name.toUpperCase()} STATUS ===`);
    }

    const { url, sourceKey } = resolveTargetUrl(t, envSource);
    try {
      validateUrl(sourceKey, url, t.name);
      execRunner(process.execPath, [prismaBin, 'migrate', 'status', `--schema=${t.schema}`], {
        stdio: 'inherit',
        env: { ...envSource, [t.envVar]: url },
      });
    } catch (err) {
      if (logger.error) {
        logger.error(err.message);
      }
      hasError = true;
    }
  }

  if (hasError) {
    throw new Error(
      '[FATAL] Migration status check failed or was unconfigured for one or more targets.'
    );
  }
}

/**
 * CLI Main Dispatcher
 */
function main() {
  try {
    resolveAndLoadEnv();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const action = process.argv[2]; // 'deploy' | 'status'
  const target = process.argv[3]; // 'directory' | 'shard0' | 'shard1' | 'all'

  try {
    if (action === 'deploy') {
      runDeploy(target);
    } else if (action === 'status') {
      runStatus();
    } else {
      console.error(
        `[FATAL] Unknown action: ${action}. Usage: node scripts/migrate.js [deploy <target>|status]`
      );
      process.exit(1);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  resolveAndLoadEnv,
  resolvePrismaCli,
  validateUrl,
  getTargets,
  resolveTargetUrl,
  runDeploy,
  runStatus,
  main,
};
