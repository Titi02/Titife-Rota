# Security and Access Control Rules

**Authority:** PRD Sections 1.2, 5.1, 5.2, 7.3, 8, 10.4  
**Scope:** Applies to authentication, session tokens, passwords, RBAC authorization, webhook security, and secrets.

---

## 1. Authentication & Token Management

- **Password Hashing (`FR-002`):** Passwords (10 to 128 characters) must be hashed using Argon2id with recommended memory and iteration parameters. Passwords must never be logged or exposed in error messages.
- **Token Rotation & Family Revocation (`FR-008`, `FR-008a`, `AR-39`):**
  - Access tokens: Short-lived (15 minutes), signed JWT with `sub`, `sid` (token family), `epoch`, and `exp`.
  - Refresh tokens: Stored hashed, single-use, rotated on each refresh.
  - Concurrency Grace Leeway (`FR-008a`): A used refresh token presented again within 10 seconds from the same `deviceId` while its successor is unused receives a replacement; the successor is revoked and the family stays intact.
  - Reuse Revocation: Any other presentation of an expired/used refresh token outside the leeway indicates compromise: immediately revoke the entire token family, log a security event, and require fresh login.

---

## 2. Webhook Authentication & Rate Limiting

- **Header Authentication (`Section 6.5`, `Section 8.2`):**
  - Incoming Flutterwave webhooks at `POST /v1/webhooks/flutterwave` must supply the `verif-hash` header.
  - Validate `verif-hash` against `process.env.FLW_SECRET_HASH` using timing-safe string comparison:
    ```typescript
    import crypto from 'node:crypto';

    function isValidWebhookSignature(headerHash: string | undefined, secretHash: string): boolean {
      if (!headerHash) return false;
      const headerBuf = Buffer.from(headerHash, 'utf8');
      const secretBuf = Buffer.from(secretHash, 'utf8');
      if (headerBuf.length !== secretBuf.length) return false;
      return crypto.timingSafeEqual(headerBuf, secretBuf);
    }
    ```
  - Unauthenticated requests must be rejected immediately (`401 UNAUTHORIZED`) before parsing or queueing payloads.
- **Endpoint Rate Limiting (`AR-13`, `AR-45`, `FR-016`):**
  - Strict Redis-backed sliding-window rate limits on `/auth/login`, `/auth/signup`, `/auth/refresh`, `/auth/magic-link`, and `/webhooks/flutterwave`.

---

## 3. Role-Based Access Control (RBAC) & Tenant Isolation

- **Role Taxonomy (`AR-19`):**
  - **Owner:** Manages billing, plans, seat scaling, team settings, and all Manager capabilities (`AR-22`).
  - **Manager:** Creates/edits shifts, invites staff, approves/rejects shift swap requests (`AR-21`).
  - **Staff:** Views upcoming shifts, submits shift swap requests to colleagues, updates personal settings.
- **Team Scoping & Isolation (`Section 10.4`):**
  - Every team-scoped query and mutation must enforce authorization checks matching the active user's `team_id` and role.
  - Accessing resources belonging to another team returns `404 NOT_FOUND` or `403 FORBIDDEN` without leaking entity existence.

---

## 4. Secrets Management (`NFR-010`)

- **Environment Separation:**
  - `FLW_SECRET_KEY`, `FLW_SECRET_HASH`, `JWT_SECRET`, database connection strings, and Redis credentials reside exclusively in server environment variables.
  - Never import or expose server configuration files into the React Native / Expo codebase.
