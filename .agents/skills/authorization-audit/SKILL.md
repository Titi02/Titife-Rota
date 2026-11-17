---
name: authorization-audit
description: >-
  Operational runbook for verifying role-based access control and tenant isolation across all 35 API endpoints.
  Use when conducting authorization security audits, testing Owner/Manager/Staff permissions,
  and validating cross-team isolation barriers.
---

# Authorization and Access Control Audit Skill

This skill provides step-by-step procedures for auditing RBAC and tenant isolation against the API Matrix defined in PRD Section 10.4.

---

## 1. Role Permission Matrix (`AR-19`, `Section 10.4`)

Every endpoint must be tested against all three roles:

| Resource & Action | Allowed Roles | Forbidden Roles (Must Return 403) |
| :--- | :--- | :--- |
| **Billing & Plan Management** (`/subscription/*`, `/billing/*`) | Owner | Manager, Staff |
| **Team Settings & Destruction** (`DELETE /teams/:id`) | Owner | Manager, Staff |
| **Shift Management** (`POST/PUT/DELETE /shifts`) | Owner, Manager | Staff |
| **Swap Approval** (`POST /swaps/:id/approve`, `reject`) | Owner, Manager | Staff |
| **Swap Request Submission** (`POST /swaps`) | Owner, Manager, Staff | Non-members |
| **Personal Settings** (`PUT /user/settings`) | Authenticated User | Unauthenticated (401) |

---

## 2. Automated RBAC Audit Procedure

### Test Suite Execution (`T-ISO-01` to `T-ISO-09`)
For each of the 35 API routes, create a parameterized test verifying the response matrix:

```typescript
describe('RBAC Route Audit: POST /v1/teams/:teamId/shifts', () => {
  it('allows Manager to create a shift (201)', async () => {
    const res = await request(app)
      .post(`/v1/teams/${teamId}/shifts`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(validShiftPayload);
    expect(res.status).toBe(201);
  });

  it('allows Owner to create a shift (201)', async () => {
    const res = await request(app)
      .post(`/v1/teams/${teamId}/shifts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send(validShiftPayload);
    expect(res.status).toBe(201);
  });

  it('forbids Staff from creating a shift (403)', async () => {
    const res = await request(app)
      .post(`/v1/teams/${teamId}/shifts`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send(validShiftPayload);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('FORBIDDEN');
  });
});
```

---

## 3. Cross-Tenant Boundary Testing (`T-ISO-10`)

### Verification Procedure
1. Create two isolated teams: `Team A` (on Shard 0) and `Team B` (on Shard 1).
2. Authenticate as a Manager of `Team A`.
3. Attempt to access or modify resources belonging to `Team B`:
   - `GET /v1/teams/:teamBId/shifts` -> Must return `403 FORBIDDEN` or `404 NOT_FOUND`.
   - `POST /v1/teams/:teamBId/shifts` -> Must return `403 FORBIDDEN`.
   - `POST /v1/teams/:teamBId/subscription/checkout` -> Must return `403 FORBIDDEN`.
4. Assert that no information about `Team B`'s data or members is leaked in error bodies.

---

## 4. Billing Restriction Gate Audit (`AR-56`, `FR-082`)

Verify that when a team transitions to `RESTRICTED` status (after the 3-day grace period):
1. Shift creation returns `402 TEAM_RESTRICTED`.
2. Swap creation returns `402 TEAM_RESTRICTED`.
3. Member invites return `402 TEAM_RESTRICTED`.
4. Only billing endpoints remain accessible to the Owner to resolve payment.
