import { Request, Response, NextFunction } from 'express';
import { PrismaClient as DirectoryPrismaClient } from '../db/generated/directory/index.js';
import { verifyAccessToken } from '../modules/auth/token.service.js';
import { getDirectoryClient } from '../db/client.js';
import { loadEnv } from '../config/env.js';
import { readSingleBearerCredential } from './authorizationHeader.js';

export interface AuthenticatedUser {
  id: string;
  email: string;
  authEpoch: number;
  displayName: string;
  profileCompletedAt: Date | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      tokenFamilyId?: string;
    }
  }
}

export interface AuthMiddlewareDependencies {
  jwtSecret?: string;
  prisma?: DirectoryPrismaClient;
}

export function createAuthMiddleware(deps?: AuthMiddlewareDependencies) {
  const jwtSecret = deps?.jwtSecret ?? (loadEnv().JWT_SECRET || 'development-jwt-secret-minimum-32-chars-long');

  return async function authenticate(req: Request, res: Response, next: NextFunction) {
    const credential = readSingleBearerCredential(req);
    if (!credential.ok) {
      const message =
        credential.reason === 'ambiguous'
          ? 'Ambiguous Authorization header: exactly one Bearer credential is required'
          : 'Missing or malformed Authorization header with Bearer token';
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message,
      });
    }

    const token = credential.token;

    let payload;
    try {
      payload = verifyAccessToken(token, jwtSecret);
    } catch (err: unknown) {
      const message = (err as Error).message;
      if (message.includes('TOKEN_EXPIRED')) {
        return res.status(401).json({
          error: 'TOKEN_EXPIRED',
          message: 'Access token has expired',
        });
      }
      return res.status(401).json({
        error: 'TOKEN_INVALID',
        message: 'Invalid access token signature or format',
      });
    }

    const prisma = deps?.prisma ?? getDirectoryClient();
    if (!prisma) {
      return res.status(503).json({
        error: 'DATABASE_UNAVAILABLE',
        message: 'Directory database is unavailable',
      });
    }

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        authEpoch: true,
        displayName: true,
        profileCompletedAt: true,
      },
    });

    if (!user) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'User no longer exists',
      });
    }

    // Invalidation check via authEpoch bump (FR-011, AC-AUTH-2)
    if (user.authEpoch !== payload.epoch) {
      return res.status(401).json({
        error: 'TOKEN_EXPIRED',
        message: 'Session has been invalidated due to account security event or logout-all',
      });
    }

    req.user = {
      id: user.id,
      email: user.email,
      authEpoch: user.authEpoch,
      displayName: user.displayName,
      profileCompletedAt: user.profileCompletedAt,
    };
    req.tokenFamilyId = payload.sid;

    return next();
  };
}

export const defaultAuthMiddleware = createAuthMiddleware();
