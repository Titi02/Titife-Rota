/**
 * Authoritative user roles and permission guards (AR-19).
 */

export type UserRole = 'Owner' | 'Manager' | 'Staff';
export type DbRole = 'OWNER' | 'MANAGER' | 'STAFF';

export const USER_ROLES: readonly UserRole[] = ['Owner', 'Manager', 'Staff'] as const;
export const DB_ROLES: readonly DbRole[] = ['OWNER', 'MANAGER', 'STAFF'] as const;

export function isValidRole(role: string): role is UserRole {
  return USER_ROLES.includes(role as UserRole);
}

export function isValidDbRole(role: string): role is DbRole {
  return DB_ROLES.includes(role as DbRole);
}

/**
 * Maps application UserRole ('Owner' | 'Manager' | 'Staff') to database DbRole ('OWNER' | 'MANAGER' | 'STAFF').
 * Safely rejects any unknown role value. Never silently defaults to any role.
 */
export function toDbRole(role: UserRole | string): DbRole {
  switch (role) {
    case 'Owner':
      return 'OWNER';
    case 'Manager':
      return 'MANAGER';
    case 'Staff':
      return 'STAFF';
    default:
      throw new Error(`[FATAL] Unknown application role: '${role}'. Cannot map to database role.`);
  }
}

/**
 * Maps database DbRole ('OWNER' | 'MANAGER' | 'STAFF') to application UserRole ('Owner' | 'Manager' | 'Staff').
 * Safely rejects any unknown database role value. Never silently defaults to any role.
 */
export function toApiRole(role: DbRole | string): UserRole {
  switch (role) {
    case 'OWNER':
      return 'Owner';
    case 'MANAGER':
      return 'Manager';
    case 'STAFF':
      return 'Staff';
    default:
      throw new Error(`[FATAL] Unknown database role: '${role}'. Cannot map to application role.`);
  }
}
