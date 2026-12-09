import type { Request } from 'express';

export type BearerCredentialResult =
  | { ok: true; token: string }
  | { ok: false; reason: 'missing' | 'ambiguous' | 'malformed' };

/**
 * Reads exactly one Authorization header and extracts its Bearer credential.
 *
 * Node may expose ambiguous headers differently depending on the HTTP stack:
 * - `req.rawHeaders` preserves duplicated header names and casing.
 * - `req.headers.authorization` may be normalized, and can be an array in mocks
 *   or when a proxy supplies multiple values.
 *
 * INT-1 policy: ambiguity is never resolved by choosing a preferred value.
 * Callers must return a controlled 401 before any token verification.
 */
export function readSingleBearerCredential(req: Request): BearerCredentialResult {
  const rawHeaders = (req as Request & { rawHeaders?: string[] }).rawHeaders;
  if (Array.isArray(rawHeaders)) {
    const values: string[] = [];
    for (let index = 0; index < rawHeaders.length - 1; index += 2) {
      if (rawHeaders[index].toLowerCase() === 'authorization') {
        values.push(rawHeaders[index + 1]);
      }
    }

    if (values.length > 1) {
      return { ok: false, reason: 'ambiguous' };
    }
    if (values.length === 1) {
      return parseBearerValue(values[0]);
    }
  }

  const normalized = req.headers.authorization;
  if (Array.isArray(normalized)) {
    return { ok: false, reason: 'ambiguous' };
  }
  if (typeof normalized !== 'string') {
    return { ok: false, reason: 'missing' };
  }

  return parseBearerValue(normalized);
}

function parseBearerValue(value: string): BearerCredentialResult {
  if (typeof value !== 'string') {
    return { ok: false, reason: 'ambiguous' };
  }

  const match = value.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return { ok: false, reason: 'malformed' };
  }

  const token = match[1].trim();
  if (!token) {
    return { ok: false, reason: 'malformed' };
  }

  return { ok: true, token };
}
