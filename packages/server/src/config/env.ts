import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z
      .string()
      .default('3000')
      .transform((val) => parseInt(val, 10))
      .refine((port) => port > 0 && port <= 65535, {
        message: 'PORT must be a valid TCP port number (1-65535).',
      })
      .refine((port) => port !== 3001, {
        message: '[FATAL] Port 3001 is reserved for the active portfolio application and cannot be used by Rota.',
      }),
    JWT_SECRET: z
      .string()
      .min(32, { message: 'JWT_SECRET must be at least 32 characters long.' })
      .default('development-jwt-secret-minimum-32-chars-long'),
    REDIS_URL: z.string().optional(),
    ACTIVITY_CACHE_MODE: z.string().optional(),
    CACHE_ENABLED: z.string().optional(),
    REDIS_CONNECT_TIMEOUT_MS: z
      .string()
      .default('2000')
      .transform((val) => parseInt(val, 10)),
    REDIS_COMMAND_TIMEOUT_MS: z
      .string()
      .default('2000')
      .transform((val) => parseInt(val, 10)),
    GOOGLE_CLIENT_ID: z.string().optional(),
    GOOGLE_WEB_CLIENT_ID: z.string().optional(),
    GOOGLE_ANDROID_CLIENT_ID: z.string().optional(),
    GOOGLE_IOS_CLIENT_ID: z.string().optional(),
    DIRECTORY_DATABASE_URL: z.string().optional(),
    SHARD_0_DATABASE_URL: z.string().optional(),
    SHARD_1_DATABASE_URL: z.string().optional(),
    TRUST_PROXY: z.string().default('false'),
    PUBLIC_APP_URL: z.string().url().optional(),
    API_BASE_URL: z.string().url().optional(),
    WORKER_EMBEDDED_MODE: z
      .string()
      .optional()
      .transform((val) => val === 'true'),
    ARGON2_MAX_CONCURRENCY: z
      .string()
      .optional()
      .transform((val) => (val && val.trim() !== '' ? parseInt(val, 10) : 4))
      .refine((val) => Number.isInteger(val) && val >= 1 && val <= 16, {
        message: 'ARGON2_MAX_CONCURRENCY must be an integer between 1 and 16.',
      }),
    DATABASE_POOL_SIZE: z
      .string()
      .optional()
      .transform((val) => (val && val.trim() !== '' ? parseInt(val, 10) : 5))
      .refine((val) => Number.isInteger(val) && val >= 1 && val <= 20, {
        message: 'DATABASE_POOL_SIZE must be an integer between 1 and 20.',
      }),
    BULLMQ_COMPACT_RETENTION: z
      .string()
      .optional()
      .transform((val) => val === 'true'),
    FLW_SECRET_KEY: z
      .string()
      .optional()
      .refine(
        (val) => !val || val.trim() === '' || val.trim().startsWith('FLWSECK_TEST-'),
        {
          message:
            '[FATAL] Only Flutterwave TEST MODE secret keys (starting with FLWSECK_TEST-) are allowed in Rota.',
        }
      ),
    FLW_SECRET_HASH: z.string().optional(),
    FLW_PUBLIC_KEY: z
      .string()
      .optional()
      .refine(
        (val) => !val || val.trim() === '' || val.trim().startsWith('FLWPUBK_TEST-'),
        {
          message:
            '[FATAL] Only Flutterwave TEST MODE public keys (starting with FLWPUBK_TEST-) are allowed in Rota.',
        }
      ),
    FLW_BASE_URL: z.string().default('https://api.flutterwave.com/v3'),
    EMAIL_PROVIDER: z.enum(['gmail_api', 'resend']).optional(),
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default('onboarding@resend.dev'),
    GMAIL_CLIENT_ID: z.string().optional(),
    GMAIL_CLIENT_SECRET: z.string().optional(),
    GMAIL_REFRESH_TOKEN: z.string().optional(),
    GMAIL_SENDER_ADDRESS: z.string().email().optional(),
    EMAIL_SEND_TIMEOUT_MS: z
      .string()
      .default('10000')
      .transform((val) => parseInt(val, 10))
      .refine((val) => val >= 1000 && val <= 30000, {
        message: 'EMAIL_SEND_TIMEOUT_MS must be between 1000 and 30000 milliseconds.',
      }),
    MOCK_EMAIL: z
      .string()
      .optional()
      .transform((val) => val === 'true'),
    AUTH_OTP_PEPPER: z
      .string({
        required_error:
          '[FATAL] AUTH_OTP_PEPPER must be configured as exactly 64 hexadecimal characters.',
      })
      .regex(/^[0-9a-fA-F]{64}$/, {
        message:
          '[FATAL] AUTH_OTP_PEPPER must be configured as exactly 64 hexadecimal characters representing 32 securely generated random bytes.',
      })
      .default(
        process.env.NODE_ENV === 'test'
          ? 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19'
          : (process.env.AUTH_OTP_PEPPER || 'f05e0c5179dd1364d518da151bdbbdcbaf8349bfed0c21c8d81e8d99e5f33b19')
      ),
  })
  .superRefine((data, ctx) => {
    if (data.NODE_ENV === 'production') {
      if (
        !data.JWT_SECRET ||
        data.JWT_SECRET.includes('development') ||
        data.JWT_SECRET.includes('example')
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['JWT_SECRET'],
          message:
            '[FATAL] In production mode, JWT_SECRET must be explicitly set to a unique high-entropy secret and cannot use a development placeholder.',
        });
      }

      const flutterwaveEnabled = Boolean(
        data.FLW_SECRET_KEY?.trim() || data.FLW_PUBLIC_KEY?.trim()
      );
      if (flutterwaveEnabled && !data.FLW_SECRET_HASH?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['FLW_SECRET_HASH'],
          message:
            '[FATAL] In production mode with Flutterwave enabled, FLW_SECRET_HASH must be explicitly configured to a non-empty webhook secret hash.',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

let envFileLoaded = false;
let cachedValidatedEnv: Env | null = null;

/**
 * Resets cached environment resolution state (for unit tests).
 */
export function resetEnvCacheForTesting(): void {
  envFileLoaded = false;
  cachedValidatedEnv = null;
}

/**
 * Discovers and loads root or package .env file into process.env.
 * Supports running from workspace root, packages/server, or arbitrary subdirectories.
 * Caches default discovery once per process so request hot paths never perform repeated sync disk I/O.
 */
export function resolveAndLoadEnv(customCandidates?: string[]): string | null {
  if (!customCandidates && envFileLoaded) {
    return null;
  }
  const envCandidates = customCandidates || [
    path.resolve(process.cwd(), '.env'),
    path.resolve(process.cwd(), '../.env'),
    path.resolve(process.cwd(), '../../.env'),
    path.resolve(__dirname, '../../../../.env'),
    path.resolve(__dirname, '../../../.env'),
    path.resolve(__dirname, '../../.env'),
  ];

  let loadedPath: string | null = null;
  for (const envPath of envCandidates) {
    if (fs.existsSync(envPath)) {
      try {
        if (typeof process.loadEnvFile === 'function') {
          process.loadEnvFile(envPath);
        } else {
          const content = fs.readFileSync(envPath, 'utf8');
          for (const line of content.split('\n')) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const eqIdx = trimmed.indexOf('=');
            if (eqIdx > 0) {
              const key = trimmed.slice(0, eqIdx).trim();
              let val = trimmed.slice(eqIdx + 1).trim();
              if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                val = val.slice(1, -1);
              }
              if (process.env[key] === undefined) {
                process.env[key] = val;
              }
            }
          }
        }
        loadedPath = envPath;
        break;
      } catch {
        throw new Error(`[FATAL] Failed to parse environment file at ${envPath}. Check file syntax.`);
      }
    }
  }
  if (!customCandidates) {
    envFileLoaded = true;
  }
  return loadedPath;
}

export function loadEnv(customEnv?: Record<string, string | undefined>): Env {
  const isDefaultRuntimeCall = customEnv === undefined && process.env.NODE_ENV !== 'test';
  if (isDefaultRuntimeCall && cachedValidatedEnv) {
    return cachedValidatedEnv;
  }

  // If customEnv is not provided and not in test mode, ensure the environment file is resolved once
  if (isDefaultRuntimeCall) {
    resolveAndLoadEnv();
  }

  const sourceEnv = customEnv ?? process.env;
  const effectiveEnv: Record<string, string | undefined> = { ...sourceEnv };

  // Support legacy or alternate JWT_ACCESS_SECRET alias if JWT_SECRET is not explicitly provided
  if (!effectiveEnv.JWT_SECRET && effectiveEnv.JWT_ACCESS_SECRET) {
    effectiveEnv.JWT_SECRET = effectiveEnv.JWT_ACCESS_SECRET;
  }

  const result = envSchema.safeParse(effectiveEnv);
  if (!result.success) {
    const errorMessages = result.error.errors.map((e) => e.message).join('; ');
    throw new Error(`Environment validation failed: ${errorMessages}`);
  }
  if (isDefaultRuntimeCall) {
    cachedValidatedEnv = result.data;
  }
  return result.data;
}

