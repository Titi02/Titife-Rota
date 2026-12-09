import crypto from 'node:crypto';

export interface JwtPayload {
  sub: string;
  sid: string;
  epoch: number;
  iat: number;
  exp: number;
}

export interface SignJwtOptions {
  expiresInSeconds?: number; // Defaults to 15 minutes (900 seconds)
}

export interface VerifyAccessTokenOptions {
  /** Used only by the narrowly constrained refresh retry identity check. */
  allowExpired?: boolean;
}

/**
 * Encodes an object or buffer to URL-safe base64 string without padding.
 */
function base64UrlEncode(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64url');
}

/**
 * Decodes a URL-safe base64 string to Buffer.
 */
function base64UrlDecode(input: string): Buffer {
  return Buffer.from(input, 'base64url');
}

/**
 * Signs a JWT with the HS256 algorithm using Node.js built-in crypto.
 * Conforms to PRD FR-007 (HS256, claims: sub, sid, epoch, iat, exp).
 */
export function signAccessToken(
  payload: Omit<JwtPayload, 'iat' | 'exp'>,
  secret: string,
  options?: SignJwtOptions
): string {
  if (!secret || secret.length < 32) {
    throw new Error('[FATAL] JWT_SECRET must be at least 32 characters long.');
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  const expiresIn = options?.expiresInSeconds ?? 15 * 60; // 15 minutes default

  const header = {
    alg: 'HS256',
    typ: 'JWT',
  };

  const fullPayload: JwtPayload = {
    ...payload,
    iat: nowSeconds,
    exp: nowSeconds + expiresIn,
  };

  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const dataToSign = `${headerB64}.${payloadB64}`;

  const signature = crypto.createHmac('sha256', secret).update(dataToSign).digest();
  const signatureB64 = base64UrlEncode(signature);

  return `${dataToSign}.${signatureB64}`;
}

/**
 * Verifies and decodes an HS256 JWT using timing-safe signature comparison.
 * Strictly enforces alg === 'HS256' and checks expiration.
 */
export function verifyAccessToken(
  token: string,
  secret: string,
  options?: VerifyAccessTokenOptions
): JwtPayload {
  if (!token || typeof token !== 'string') {
    throw new Error('TOKEN_MALFORMED: Missing or invalid token format');
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('TOKEN_MALFORMED: Token must contain exactly 3 dot-separated parts');
  }

  const [headerB64, payloadB64, signatureB64] = parts;

  // 1. Decode and verify header
  let header: { alg?: string; typ?: string };
  try {
    const headerJson = base64UrlDecode(headerB64).toString('utf8');
    header = JSON.parse(headerJson);
  } catch {
    throw new Error('TOKEN_MALFORMED: Invalid header encoding');
  }

  if (header.alg !== 'HS256') {
    throw new Error(`TOKEN_INVALID_ALGORITHM: Unsupported algorithm '${header.alg}', only HS256 is permitted`);
  }

  // 2. Compute expected HMAC signature
  const dataToSign = `${headerB64}.${payloadB64}`;
  const expectedSignature = crypto.createHmac('sha256', secret).update(dataToSign).digest();
  const actualSignature = base64UrlDecode(signatureB64);

  // 3. Timing-safe signature comparison
  if (expectedSignature.length !== actualSignature.length || !crypto.timingSafeEqual(expectedSignature, actualSignature)) {
    throw new Error('TOKEN_INVALID_SIGNATURE: Signature verification failed');
  }

  // 4. Decode and validate payload structure
  let payloadRaw: unknown;
  try {
    const payloadJson = base64UrlDecode(payloadB64).toString('utf8');
    payloadRaw = JSON.parse(payloadJson);
  } catch {
    throw new Error('TOKEN_MALFORMED: Invalid payload encoding');
  }

  if (typeof payloadRaw !== 'object' || payloadRaw === null || Array.isArray(payloadRaw)) {
    throw new Error('TOKEN_MALFORMED: Payload must be a non-null object');
  }

  const payload = payloadRaw as Partial<JwtPayload>;

  // Strict claim validation (S-04)
  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
    throw new Error('TOKEN_MALFORMED: Missing or invalid sub claim (must be non-empty string)');
  }

  if (typeof payload.sid !== 'string' || payload.sid.trim().length === 0) {
    throw new Error('TOKEN_MALFORMED: Missing or invalid sid claim (must be non-empty string)');
  }

  if (
    typeof payload.epoch !== 'number' ||
    !Number.isInteger(payload.epoch) ||
    payload.epoch < 0
  ) {
    throw new Error('TOKEN_MALFORMED: Missing or invalid epoch claim (must be non-negative integer)');
  }

  if (
    typeof payload.iat !== 'number' ||
    !Number.isFinite(payload.iat) ||
    payload.iat <= 0
  ) {
    throw new Error('TOKEN_MALFORMED: Missing or invalid iat claim (must be positive number)');
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('TOKEN_MALFORMED: Missing or invalid exp claim (must be number)');
  }

  // 5. Expiration check. Refresh-retry proof may use the just-expired access token
  // from the same server-issued session; signature, claims and epoch are still enforced.
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!options?.allowExpired && payload.exp <= nowSeconds) {
    throw new Error('TOKEN_EXPIRED: Access token has expired');
  }

  return payload as JwtPayload;
}

/**
 * Generates an opaque, cryptographically secure random token (256-bit entropy).
 */
export function generateOpaqueToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

/**
 * Hashes an opaque token using SHA-256 for persistent database storage.
 * Enforces PRD FR-006 & FR-013 (raw token secrets are NEVER stored in database).
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

/**
 * Timing-safe string comparison.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}
