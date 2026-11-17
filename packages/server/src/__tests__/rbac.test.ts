import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import {
  toDbRole,
  toApiRole,
  isValidRole,
  isValidDbRole,
  UserRole,
  DbRole,
} from '@rota/shared';
import { requireRole, checkRolePermission } from '../middleware/rbac.middleware.js';

describe('RBAC & Role Normalization (T-ROLE-01 & AR-19)', () => {
  describe('toDbRole Mapping', () => {
    it('correctly maps application roles to database uppercase enum values', () => {
      expect(toDbRole('Owner')).toBe('OWNER');
      expect(toDbRole('Manager')).toBe('MANAGER');
      expect(toDbRole('Staff')).toBe('STAFF');
    });

    it('safely rejects unknown or invalid application role values without defaulting to any role', () => {
      expect(() => toDbRole('Admin' as UserRole)).toThrow(/Unknown application role/);
      expect(() => toDbRole('Superuser' as UserRole)).toThrow(/Unknown application role/);
      expect(() => toDbRole('' as UserRole)).toThrow(/Unknown application role/);
      expect(() => toDbRole('owner' as UserRole)).toThrow(/Unknown application role/); // case-sensitive
    });
  });

  describe('toApiRole Mapping', () => {
    it('correctly maps database uppercase enum values to PascalCase application roles', () => {
      expect(toApiRole('OWNER')).toBe('Owner');
      expect(toApiRole('MANAGER')).toBe('Manager');
      expect(toApiRole('STAFF')).toBe('Staff');
    });

    it('safely rejects unknown or invalid database role values without defaulting to any role', () => {
      expect(() => toApiRole('ADMIN' as DbRole)).toThrow(/Unknown database role/);
      expect(() => toApiRole('SUPERUSER' as DbRole)).toThrow(/Unknown database role/);
      expect(() => toApiRole('' as DbRole)).toThrow(/Unknown database role/);
    });
  });

  describe('Role Validation Helpers', () => {
    it('accurately validates application UserRoles', () => {
      expect(isValidRole('Owner')).toBe(true);
      expect(isValidRole('Manager')).toBe(true);
      expect(isValidRole('Staff')).toBe(true);
      expect(isValidRole('OWNER')).toBe(false);
      expect(isValidRole('Admin')).toBe(false);
    });

    it('accurately validates database DbRoles', () => {
      expect(isValidDbRole('OWNER')).toBe(true);
      expect(isValidDbRole('MANAGER')).toBe(true);
      expect(isValidDbRole('STAFF')).toBe(true);
      expect(isValidDbRole('Owner')).toBe(false);
      expect(isValidDbRole('ADMIN')).toBe(false);
    });

    it('accurately checks role permissions via checkRolePermission utility', () => {
      expect(checkRolePermission('Owner', ['Owner', 'Manager'])).toBe(true);
      expect(checkRolePermission('OWNER', ['Owner', 'Manager'])).toBe(true);
      expect(checkRolePermission('Staff', ['Owner', 'Manager'])).toBe(false);
      expect(checkRolePermission('STAFF', ['Staff'])).toBe(true);
      expect(checkRolePermission('INVALID' as DbRole, ['Owner'])).toBe(false);
    });
  });

  describe('requireRole Middleware Enforcement', () => {
    function createTestApp(userRole?: UserRole, authenticated = true) {
      const app = express();
      app.use(express.json());

      // Mock auth injector
      app.use((req, _res, next) => {
        if (authenticated) {
          req.user = {
            id: 'user-123',
            email: 'test@example.com',
            authEpoch: 0,
            displayName: 'Test User',
          };
          req.userRole = userRole;
        }
        next();
      });

      app.get('/manager-only', requireRole(['Owner', 'Manager']), (_req, res) => {
        res.status(200).json({ ok: true });
      });

      app.delete('/shifts/:id', requireRole(['Owner', 'Manager']), (_req, res) => {
        res.status(204).send();
      });

      return app;
    }

    it('allows access when user holds permitted role (Owner or Manager)', async () => {
      const ownerApp = createTestApp('Owner');
      const managerApp = createTestApp('Manager');

      const res1 = await request(ownerApp).get('/manager-only');
      expect(res1.status).toBe(200);

      const res2 = await request(managerApp).delete('/shifts/shift-1');
      expect(res2.status).toBe(204);
    });

    it('strictly rejects access with 403 FORBIDDEN when user holds Staff role on Manager action (AR-43)', async () => {
      const staffApp = createTestApp('Staff');

      const res = await request(staffApp).delete('/shifts/shift-1');
      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        error: 'FORBIDDEN',
        message: expect.stringContaining("Role 'Staff' is not permitted"),
      });
    });

    it('rejects with 401 UNAUTHORIZED if request is unauthenticated', async () => {
      const unauthApp = createTestApp(undefined, false);

      const res = await request(unauthApp).get('/manager-only');
      expect(res.status).toBe(401);
      expect(res.body).toHaveProperty('error', 'UNAUTHORIZED');
    });

    it('rejects with 403 FORBIDDEN if user has no role established in context', async () => {
      const noRoleApp = createTestApp(undefined, true);

      const res = await request(noRoleApp).get('/manager-only');
      expect(res.status).toBe(403);
      expect(res.body).toHaveProperty('error', 'FORBIDDEN');
    });
  });
});
