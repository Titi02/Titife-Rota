/**
 * Lightweight Built-In HTTP Gzip Compression Middleware (zero external dependencies).
 *
 * Compresses JSON, JavaScript, and text responses >= thresholdBytes (default 1024 B)
 * when the client advertises `Accept-Encoding: gzip`, skipping tiny responses like
 * `/healthz` and `/readyz` to avoid unnecessary CPU overhead.
 */

import zlib from 'node:zlib';
import type { Request, Response, NextFunction } from 'express';

export interface CompressionOptions {
  thresholdBytes?: number;
  level?: number;
}

const COMPRESSIBLE_CONTENT_TYPE = /^(application\/(json|javascript)|text\/)/i;

export function createCompressionMiddleware(options?: CompressionOptions) {
  const thresholdBytes = options?.thresholdBytes ?? 1024;
  const level = options?.level ?? zlib.constants.Z_BEST_SPEED;

  return function gzipCompressionMiddleware(req: Request, res: Response, next: NextFunction) {
    const acceptEncoding = String(req.headers['accept-encoding'] || '');
    if (req.method === 'HEAD' || !/\bgzip\b/i.test(acceptEncoding)) {
      return next();
    }

    const originalEnd = res.end.bind(res) as (...args: any[]) => Response;
    const originalWrite = res.write.bind(res) as (...args: any[]) => boolean;
    const chunks: Buffer[] = [];
    let streamingFallback = false;

    const appendChunk = (chunk: unknown, encoding?: BufferEncoding): void => {
      if (chunk === undefined || chunk === null) return;
      if (Buffer.isBuffer(chunk)) {
        chunks.push(chunk);
      } else if (typeof chunk === 'string') {
        chunks.push(Buffer.from(chunk, encoding || 'utf8'));
      } else if (chunk instanceof Uint8Array) {
        chunks.push(Buffer.from(chunk));
      }
    };

    res.write = ((chunk: any, encoding?: any, cb?: any): boolean => {
      if (streamingFallback) {
        return originalWrite(chunk, encoding, cb);
      }
      const enc = typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined;
      appendChunk(chunk, enc);
      const callback = typeof encoding === 'function' ? encoding : cb;
      if (typeof callback === 'function') {
        callback();
      }
      return true;
    }) as typeof res.write;

    res.end = ((chunk?: any, encoding?: any, cb?: any): Response => {
      const enc = typeof encoding === 'string' ? (encoding as BufferEncoding) : undefined;
      const callback = typeof encoding === 'function' ? encoding : cb;

      if (streamingFallback) {
        return originalEnd(chunk, encoding, cb);
      }

      if (chunk !== undefined && typeof chunk !== 'function') {
        appendChunk(chunk, enc);
      }

      const body = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      const contentType = String(res.getHeader('Content-Type') || '');
      const alreadyEncoded = Boolean(res.getHeader('Content-Encoding'));
      const statusCode = res.statusCode;

      if (
        alreadyEncoded ||
        statusCode === 204 ||
        statusCode === 304 ||
        body.length < thresholdBytes ||
        !COMPRESSIBLE_CONTENT_TYPE.test(contentType)
      ) {
        return originalEnd(body, callback);
      }

      try {
        const compressed = zlib.gzipSync(body, { level });
        if (compressed.length >= body.length) {
          return originalEnd(body, callback);
        }
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Length', String(compressed.length));
        const existingVary = res.getHeader('Vary');
        if (!existingVary) {
          res.setHeader('Vary', 'Accept-Encoding');
        } else if (!String(existingVary).toLowerCase().includes('accept-encoding')) {
          res.setHeader('Vary', `${String(existingVary)}, Accept-Encoding`);
        }
        return originalEnd(compressed, callback);
      } catch {
        streamingFallback = true;
        return originalEnd(body, callback);
      }
    }) as typeof res.end;

    return next();
  };
}
