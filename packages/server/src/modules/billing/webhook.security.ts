/**
 * Flutterwave Webhook Security & Raw Body Middleware
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 6.5 & Section 9.10
 */

import crypto from 'node:crypto';
import express, { Request, Response, NextFunction } from 'express';

/**
 * Constant-time comparison of received webhook signature against server secret hash.
 * Hashes both values with SHA-256 to guarantee identical fixed-length (32-byte) buffers,
 * preventing timing side-channel attacks and RangeErrors on length mismatches.
 *
 * @param receivedHeader Value of 'verif-hash' HTTP request header
 * @param configuredSecret Value of process.env.FLW_SECRET_HASH
 * @returns boolean indicating whether the signatures match
 */
export function verifyFlutterwaveSignature(
  receivedHeader: string | undefined | null,
  configuredSecret: string | undefined | null
): boolean {
  if (!receivedHeader || typeof receivedHeader !== 'string' || receivedHeader.trim() === '') {
    return false;
  }
  if (!configuredSecret || typeof configuredSecret !== 'string' || configuredSecret.trim() === '') {
    return false;
  }

  // SHA-256 digest produces exactly 32 bytes for both operands
  const digestA = crypto.createHash('sha256').update(receivedHeader.trim()).digest();
  const digestB = crypto.createHash('sha256').update(configuredSecret.trim()).digest();

  return crypto.timingSafeEqual(digestA, digestB);
}

export interface RawBodyOptions {
  limit?: string | number;
}

/**
 * Narrowly scoped middleware that preserves the exact raw incoming request bytes
 * as a Buffer without double-parsing or affecting global Express routes.
 */
export function rawBodyMiddleware(options?: RawBodyOptions) {
  const parser = express.raw({
    type: '*/*',
    limit: options?.limit ?? '1mb',
  });

  return (req: Request, res: Response, next: NextFunction): void => {
    parser(req, res, (err: unknown) => {
      if (err) {
        const errorObj = err as { type?: string; status?: number };
        if (errorObj.type === 'entity.too.large' || errorObj.status === 413) {
          res.status(413).json({
            error: 'PAYLOAD_TOO_LARGE',
            message: 'Webhook request payload exceeds size limit',
          });
          return;
        }
        next(err);
        return;
      }

      if (Buffer.isBuffer(req.body)) {
        (req as Request & { rawBody?: Buffer }).rawBody = req.body;
      }
      next();
    });
  };
}

