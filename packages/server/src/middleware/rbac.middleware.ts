import { Request, Response, NextFunction } from 'express';
import { UserRole, toApiRole, DbRole, isValidRole } from '@rota/shared';

declare global {
  namespace Express {
    interface Request {
      userRole?: UserRole;
    }
  }
}

/**
 * Creates an RBAC middleware enforcing authorized application roles (Owner, Manager, Staff).
 * Rejects unauthorized roles with 403 FORBIDDEN per PRD AR-19 and AR-43.
 */
export function requireRole(allowedRoles: UserRole[]) {
  return function rbacMiddleware(req: Request, res: Response, next: NextFunction) {
    if (!req.user) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Authentication required before checking role authorization',
      });
    }

    const currentRole = req.userRole;
    if (!currentRole) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: 'No team role established for this request context',
      });
    }

    if (!isValidRole(currentRole)) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: `Unknown or unmapped role: '${currentRole}'`,
      });
    }

    if (!allowedRoles.includes(currentRole)) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: `Role '${currentRole}' is not permitted to perform this action. Required: ${allowedRoles.join(', ')}`,
      });
    }

    return next();
  };
}

/**
 * Evaluates whether a given database or API role satisfies required allowed roles.
 * Pure function utility for domain authorization logic.
 */
export function checkRolePermission(userRole: UserRole | DbRole, allowedRoles: UserRole[]): boolean {
  try {
    const normalizedRole = userRole.toUpperCase() === userRole ? toApiRole(userRole as DbRole) : (userRole as UserRole);
    return allowedRoles.includes(normalizedRole);
  } catch {
    return false;
  }
}
