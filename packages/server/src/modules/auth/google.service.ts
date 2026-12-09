import crypto from 'node:crypto';

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export interface GoogleTokenClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture?: string;
  aud: string;
  iss: string;
  exp: number;
}

export class GoogleTokenVerificationError extends Error {
  public readonly code: string;
  public readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 401) {
    super(message);
    this.name = 'GoogleTokenVerificationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface GoogleJwk extends crypto.JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
  kty: string;
}

interface JwksCacheEntry {
  keysByKid: Map<string, GoogleJwk>;
  fetchedAtMs: number;
  expiresAtMs: number;
}

export type VerifyGoogleIdTokenFn = (
  idToken: string,
  allowedClientIds: string[]
) => Promise<GoogleTokenClaims>;

export interface CreateGoogleVerifierOptions {
  fetchFn?: typeof fetch;
  jwksUrl?: string;
  nowMs?: () => number;
}

/**
 * Resolves configured Google OAuth client IDs from explicit inputs or environment variables.
 * Supports comma-separated GOOGLE_CLIENT_ID plus platform-specific client IDs without duplicates.
 */
export function resolveConfiguredGoogleClientIds(
  sourceEnv: Record<string, string | undefined> = process.env
): string[] {
  // When a backend Web Client ID is configured, restrict audience verification strictly
  // to the intended Web Client ID(s) per Google OIDC backend security standards.
  const webClientIds = [
    sourceEnv.GOOGLE_WEB_CLIENT_ID,
    sourceEnv.GOOGLE_CLIENT_ID,
  ].filter(Boolean);

  if (webClientIds.length > 0) {
    const unique = new Set<string>();
    for (const raw of webClientIds) {
      if (!raw) continue;
      for (const part of raw.split(',')) {
        const trimmed = part.trim();
        if (trimmed.length > 0) {
          unique.add(trimmed);
        }
      }
    }
    return Array.from(unique);
  }

  // Fallback to platform client IDs only if no web client ID was provided
  const rawValues = [
    sourceEnv.GOOGLE_ANDROID_CLIENT_ID,
    sourceEnv.GOOGLE_IOS_CLIENT_ID,
  ];

  const unique = new Set<string>();
  for (const raw of rawValues) {
    if (!raw) continue;
    for (const part of raw.split(',')) {
      const trimmed = part.trim();
      if (trimmed.length > 0) {
        unique.add(trimmed);
      }
    }
  }

  return Array.from(unique);
}

function parseCacheMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 300;
  const match = /max-age=(\d+)/i.exec(cacheControl);
  if (!match) return 300;
  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return 300;
  return Math.min(Math.max(parsed, 60), 3600);
}

function decodeJwtPart<T>(segment: string, label: string): T {
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Malformed JSON object');
    }
    return parsed as T;
  } catch {
    throw new GoogleTokenVerificationError(
      'INVALID_GOOGLE_TOKEN',
      `Malformed Google ID token ${label}.`,
      401
    );
  }
}

export function createGoogleIdTokenVerifier(
  options?: CreateGoogleVerifierOptions
): VerifyGoogleIdTokenFn {
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const jwksUrl = options?.jwksUrl ?? GOOGLE_JWKS_URL;
  const getNowMs = options?.nowMs ?? (() => Date.now());

  let jwksCache: JwksCacheEntry | null = null;
  let inFlightJwksFetch: Promise<JwksCacheEntry> | null = null;

  async function loadJwks(forceRefresh = false): Promise<JwksCacheEntry> {
    const now = getNowMs();
    if (!forceRefresh && jwksCache && now < jwksCache.expiresAtMs) {
      return jwksCache;
    }

    if (inFlightJwksFetch) {
      return inFlightJwksFetch;
    }

    inFlightJwksFetch = (async () => {
      if (typeof fetchFn !== 'function') {
        throw new GoogleTokenVerificationError(
          'GOOGLE_AUTH_UNAVAILABLE',
          'HTTP client unavailable for Google key verification.',
          503
        );
      }

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
      // Approved JWKS timeout budget: 3,500ms (fails fast if cert endpoint is unreachable)
      const timeoutId = controller
        ? setTimeout(() => {
          controller.abort();
        }, 3500)
        : undefined;

      try {
        const res = await fetchFn(jwksUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller?.signal,
        });

        if (!res.ok) {
          throw new GoogleTokenVerificationError(
            'GOOGLE_AUTH_UNAVAILABLE',
            `Unable to fetch Google signing keys (HTTP ${res.status}).`,
            503
          );
        }

        const body = (await res.json()) as { keys?: unknown };
        if (!body || !Array.isArray(body.keys)) {
          throw new GoogleTokenVerificationError(
            'GOOGLE_AUTH_UNAVAILABLE',
            'Invalid Google signing key response.',
            503
          );
        }

        const keysByKid = new Map<string, GoogleJwk>();
        for (const item of body.keys) {
          if (!item || typeof item !== 'object') continue;
          const jwk = item as GoogleJwk;
          if (typeof jwk.kid === 'string' && jwk.kid.length > 0 && jwk.kty === 'RSA') {
            keysByKid.set(jwk.kid, jwk);
          }
        }

        if (keysByKid.size === 0) {
          throw new GoogleTokenVerificationError(
            'GOOGLE_AUTH_UNAVAILABLE',
            'No RSA signing keys returned by Google.',
            503
          );
        }

        const maxAgeSec = parseCacheMaxAgeSeconds(res.headers?.get?.('cache-control') ?? null);
        const fetchedAtMs = getNowMs();
        const entry: JwksCacheEntry = {
          keysByKid,
          fetchedAtMs,
          expiresAtMs: fetchedAtMs + maxAgeSec * 1000,
        };
        jwksCache = entry;
        return entry;
      } catch (err) {
        if (err instanceof GoogleTokenVerificationError) {
          throw err;
        }
        throw new GoogleTokenVerificationError(
          'GOOGLE_AUTH_UNAVAILABLE',
          'Google authentication verification service is temporarily unreachable.',
          503
        );
      } finally {
        if (timeoutId) {
          clearTimeout(timeoutId);
        }
        inFlightJwksFetch = null;
      }
    })();

    return inFlightJwksFetch;
  }

  return async function verifyGoogleIdToken(
    idToken: string,
    allowedClientIds: string[]
  ): Promise<GoogleTokenClaims> {
    if (allowedClientIds.length === 0) {
      throw new GoogleTokenVerificationError(
        'GOOGLE_AUTH_UNAVAILABLE',
        'Google Sign-In is not configured on this server.',
        503
      );
    }

    const parts = idToken.trim().split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Invalid Google ID token format.',
        401
      );
    }

    const [headerB64, payloadB64, signatureB64] = parts;
    const header = decodeJwtPart<{ alg?: unknown; kid?: unknown }>(headerB64, 'header');
    if (header.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length === 0) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token uses an unsupported algorithm or missing key ID.',
        401
      );
    }

    let jwks = await loadJwks(false);
    let jwk = jwks.keysByKid.get(header.kid);
    if (!jwk && getNowMs() - jwks.fetchedAtMs >= 30_000) {
      jwks = await loadJwks(true);
      jwk = jwks.keysByKid.get(header.kid);
    }

    if (!jwk) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token signing key could not be verified.',
        401
      );
    }

    let signatureVerified = false;
    try {
      const publicKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
      const signatureBuf = Buffer.from(signatureB64, 'base64url');
      signatureVerified = crypto.verify(
        'RSA-SHA256',
        Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
        publicKey,
        signatureBuf
      );
    } catch {
      signatureVerified = false;
    }

    if (!signatureVerified) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token signature verification failed.',
        401
      );
    }

    const payload = decodeJwtPart<Record<string, unknown>>(payloadB64, 'payload');
    const nowSec = Math.floor(getNowMs() / 1000);

    if (typeof payload.iss !== 'string' || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token issuer is invalid.',
        401
      );
    }

    if (typeof payload.aud !== 'string' || !allowedClientIds.includes(payload.aud)) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token audience does not match this application.',
        401
      );
    }

    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token has expired.',
        401
      );
    }

    if (typeof payload.nbf === 'number' && payload.nbf > nowSec + 60) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token is not active yet.',
        401
      );
    }

    if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token missing subject identifier.',
        401
      );
    }

    if (typeof payload.email !== 'string' || payload.email.trim().length === 0) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google ID token missing verified email address.',
        401
      );
    }

    if (payload.email_verified !== true) {
      throw new GoogleTokenVerificationError(
        'INVALID_GOOGLE_TOKEN',
        'Google account email address must be verified before signing in.',
        401
      );
    }

    const normalizedEmail = payload.email.trim().toLowerCase();
    const rawName =
      typeof payload.name === 'string' && payload.name.trim().length > 0
        ? payload.name.trim()
        : normalizedEmail.split('@')[0] || 'Rota User';
    const displayName = rawName.slice(0, 60);

    return {
      sub: payload.sub.trim(),
      email: normalizedEmail,
      emailVerified: true,
      name: displayName,
      picture: typeof payload.picture === 'string' ? payload.picture : undefined,
      aud: payload.aud,
      iss: payload.iss,
      exp: payload.exp,
    };
  };
}

export const defaultVerifyGoogleIdToken = createGoogleIdTokenVerifier();

