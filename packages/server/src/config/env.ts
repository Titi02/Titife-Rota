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
    RESEND_API_KEY: z.string().optional(),
    EMAIL_FROM: z.string().default('onboarding@resend.dev'),
    MOCK_EMAIL: z
      .string()
      .optional()
      .transform((val) => val === 'true'),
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
    }
  });

export type Env = z.infer<typeof envSchema>;

/**
 * Discovers and loads root or package .env file into process.env.
 * Supports running from workspace root, packages/server, or arbitrary subdirectories.
 */
export function resolveAndLoadEnv(customCandidates?: string[]): string | null {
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
  return loadedPath;
}

export function loadEnv(customEnv?: Record<string, string | undefined>): Env {
  // If customEnv is not provided and not in test mode, ensure the environment file is resolved and loaded
  if (customEnv === undefined && process.env.NODE_ENV !== 'test') {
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
  return result.data;
}

