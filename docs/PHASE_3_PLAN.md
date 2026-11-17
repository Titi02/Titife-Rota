# Rota — Phase 3 Implementation Plan: Authentication, Team Onboarding, RBAC, Invites & Seats

> **DOCUMENTATION & PLANNING DOCUMENT ONLY**  
> Zero application code has been written, modified, or executed for Phase 3. Git has not been initialized. No databases have been contacted or provisioned. Port 3001 remains completely unreferenced and protected. The ongoing infrastructure budget remains strictly **$0.00/month**. This plan provides the complete, authoritative engineering blueprint for Phase 3 implementation once authorized.

---

## 1. Executive Summary & Phase 3 Objectives

Phase 3 transitions Rota from foundational infrastructure (dual-shard database schema, shard routing, and readiness probes completed in Phase 2) to core identity, access control, and team lifecycle management.

### Key Deliverables:
1. **Authentication Options:**
   - Email and password registration supporting **any valid email address** (not restricted to Gmail).
   - Form-level validation requiring **Full name**, **Email address**, **Password**, and **Confirm password** (matching validation only; never stored separately).
   - **Continue with Google** OAuth authentication as a distinct sign-in option with secure account linking rules.
2. **Email Verification:**
   - Secure verification token generation, BullMQ `emails` queue dispatch, verification confirmation, and resend endpoints.
3. **Complete Forgot Password & Password Reset Workflow:**
   - "Forgot password?" entry, generic `202 ACCEPTED` anti-enumeration responses, single-use 30-minute cryptographically secure reset tokens stored hashed, BullMQ email delivery, new password confirmation validation, Argon2id hashing, session invalidation via `authEpoch` bump, and token family revocation.
4. **Session Management & Token Rotation:**
   - Short-lived JWT access tokens (15 min) and rotating refresh token families in `expo-secure-store` with strict reuse detection (`FR-008`, `[ASSIGNMENT]`). The proposed 10-second grace leeway (`FR-008a`, `[ASSUMPTION]`) has no unassumed authoritative requirement supporting it and is strictly flagged as an unresolved implementation decision (`OQ-AUTH-04`) rather than approved behavior; client in-flight mutex (`FR-009`, `R-11`) remains the primary race protection.
5. **Team Onboarding Flow:**
   - Post-authentication onboarding gate for users without a team: **Create a team** and **Join with an invitation**.
   - Deep-link invite retention through authentication with server-side identity match validation.
   - Atomic creation of `Team` and initial `Owner` `Membership` on the tenant shard.
   - Cross-database consistency management between tenant shard and global directory without distributed 2PC.
6. **Server-Side RBAC & Seats:**
   - Established role taxonomy strictly limited to `Owner`, `Manager`, and `Staff`.
   - Centralized server-side authorization policy map and guards.
   - Seat limit enforcement against the team's subscription row on invite creation and acceptance.

---

## 2. Locked Architecture, Governance & Invariants

### 2.1. Hierarchy of Authority & Governance
All Phase 3 work strictly obeys the established project governance hierarchy:
1. **[`AGENTS.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/AGENTS.md):** Governs project-wide agent constraints, non-negotiable invariants, locked stack boundaries, and roadmap gating.
2. **[`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md):** The authoritative product requirements authority for all data models, functional requirements (`FR-xxx`), non-functional criteria (`NFR-xxx`), security invariants, and API contracts.
3. **[`design.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/design.md) & [`docs/ROTA_DESIGN_SYSTEM.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/ROTA_DESIGN_SYSTEM.md):** The binding authorities governing visual design, colour tokens (Indigo/Slate), typography scales, 8pt spatial grid, 48pt touch targets, and UI component conventions.
4. **Conflict Protocol:** Where requirements conflict across specifications, agents and engineers must **never silently choose a solution**; report the conflict immediately for user review and resolution.
5. **Phase 3 Scope Boundary:** Phase 3 implements strictly the **backend API contracts, data models, validation schemas, and automated integration tests**, not the mobile screens themselves. Later mobile phases (Phase P5 for foundation and Phase P9 for screens) must implement actual, functional mobile screens connecting directly to these Phase 3 backend contracts under the binding visual guidance of `design.md` and `docs/ROTA_DESIGN_SYSTEM.md`. Static mockups without live backend integration are strictly prohibited.

### 2.2. Core Technical Invariants
All Phase 3 work strictly complies with [`AGENTS.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/AGENTS.md) and the approved specification [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md):

- **Default Port 3000 & Port 3001 Invariant:** Server defaults to `PORT=3000`. If `PORT=3001` is provided, startup must immediately abort with error code 1 before binding. Port 3001 is strictly reserved for the user's active portfolio application and must never be accessed, probed, or modified.
- **Dual-Database Sharding (`AR-69`):** Global directory database (`DIRECTORY_DATABASE_URL`) holds users, credentials, session tokens, devices, and `UserTeam` directory pointers. Tenant shards (`SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`) hold teams, memberships, invites, shifts, and subscriptions, partitioned by `hash(teamId) % 2`. `SHARD_DATABASE_URL` is exclusively a temporary, per-command Prisma CLI target for the shared shard schema (`prisma/shard/schema.prisma`), mapped dynamically per child process during migration execution. Note that cloud connection pooling (`DIRECT_URL_*`) is illustrative only until Prisma schemas are configured with `directUrl` in Phase P0; local development connections are direct and unpooled.
- **Zero Mobile Secrets (`NFR-010`):** `JWT_SECRET`, database URLs, Redis credentials, and OAuth secrets reside strictly on the server.
- **Secure Token Storage (`FR-006`):** Mobile client stores tokens exclusively in `expo-secure-store`. `AsyncStorage` must never hold auth tokens.
- **Integer Cents Only (`NFR-011`):** All financial attributes (plans, quotes, seat charges) use integer cents (`amountCents`); zero floating-point arithmetic.
- **Strict Anti-Requirements (Item 10):** Multiple-team membership, last-used-team persistence, automatic routing to a previously used team, and team-switching functionality are **not** added as requirements.

---

## 3. Comprehensive Authentication Specification

```
                                  [Registration / Sign-In]
                                              |
                   +--------------------------+--------------------------+
                   |                                                     |
        [Email & Password]                                      [Continue with Google]
                   |                                                     |
         (Validate Zod Schema)                                  (Verify Google ID Token)
         (Confirm Password Match)                                        |
                   |                                                     |
         (Hash Argon2id Salt)                                            |
                   |                                                     |
       [Insert User in Directory]                              [Check Existing User]
                   |                                                     |
   +---------------+---------------+                     +---------------+---------------+
   |                               |                     |                               |
[Enqueue Email Verification] [Create Session]     [Match Found]                    [No Match]
(BullMQ emails queue)        (JWT + RefreshToken)        |                               |
                                           (Check Secure Account Linking)    [Create User in Directory]
                                                         |                               |
                                           [Issue Session Tokens]            [Issue Session Tokens]
                                                         |                               |
                                                         +---------------+---------------+
                                                                         |
                                                            [Check User Team Membership]
                                                                         |
                                              +--------------------------+--------------------------+
                                              |                                                     |
                                       [Has No Team]                                         [Has Active Team]
                                              |                                                     |
                                  [Post-Auth Onboarding Gate]                                [Navigate to Tabs]
                                  - "Create a team" (Owner)
                                  - "Join with an invitation" (Staff/Manager)
```

### 3.1. Email and Password Registration
- **Email Universality:** Users can register using **any valid email address** (RFC 5322 compliant, lowercased and trimmed), not restricted to Gmail.
- **Form Fields:**
  1. `displayName` (Full name, 2 to 60 characters).
  2. `email` (Valid email string, trimmed and lower-cased).
  3. `password` (10 to 128 characters per `FR-002`).
  4. `confirmPassword` (Matching password validation field).
- **Confirm Password Invariant:**
  - `confirmPassword` is strictly a form-validation mechanism to detect typos before submission.
  - The client UI validates `password === confirmPassword` before sending.
  - The server Zod schema enforces `.refine(data => data.password === data.confirmPassword, { message: "Passwords do not match", path: ["confirmPassword"] })`.
  - **Confirm Password is never persisted** to the database, never hashed, and never stored in any separate credential field.
- **Password Hashing:** Passwords are hashed using Argon2id with cryptographically secure parameters (minimum memory 64MB, iterations 3, parallelism 1, random 16-byte salt). Plaintext passwords are never logged (`FR-002`).
- **Validation and Error States:**
  - `400 BAD_REQUEST`: Missing required fields, invalid email format, password < 10 or > 128 chars, or password mismatch.
  - `409 EMAIL_UNAVAILABLE`: Email already registered in the directory database (returns generic message with strict Redis rate limits to mitigate enumeration).
  - `429 TOO_MANY_REQUESTS`: Rate limit exceeded (100 per hour per IP).
  - `201 CREATED`: User created, verification email queued, session tokens and team memberships returned (`201 { user, accessToken, refreshToken, teams: [] }`). For a newly registered user with no team membership, `teams` is strictly an empty array `[]`. If registered with a valid invite token, `teams` contains the newly joined team membership.

### 3.2. Continue with Google Authentication
- **OAuth Flow:** Mobile client invokes native Google Sign-In, obtaining a cryptographically signed Google ID Token.
- **Server Verification (`POST /v1/auth/google`):**
  - Server verifies ID Token signature using Google's public keys (`google-auth-library` or `jose`).
  - Validates audience matches configured Google OAuth Client IDs, issuer is `https://accounts.google.com` or `accounts.google.com`, and token is not expired.
  - Extracts verified payload: `sub` (Google user ID), `email`, `email_verified`, `name`.
- **Cancellation & Provider Error Handling:**
  - User cancellation in the Google dialog is handled cleanly by the client without dispatching an API call or creating orphan state.
  - Google API network or handshake failures return `401 INVALID_GOOGLE_TOKEN` or `502 BAD_GATEWAY` with an actionable client error banner.
  - If `GOOGLE_CLIENT_ID` is omitted or unconfigured on the server, `POST /v1/auth/google` returns `503 SERVICE_UNAVAILABLE` with `{ error: { code: 'GOOGLE_AUTH_UNAVAILABLE', message: 'Google authentication is not configured on this server.' } }`.
- **Secure Account-Linking Rules:**
  - If a user with the same email already exists as a password account:
    - **Do NOT automatically link accounts** solely because the email strings match unless the identity-provider verification rules explicitly permit it and user consent is confirmed.
    - If Google's `email_verified` claim is `true`, linking is permitted only if configured by policy; otherwise, the API returns `409 ACCOUNT_LINK_REQUIRED` instructing the user to sign in with their existing password first and link Google from settings.
  - If no existing user matches: creates a new `User` record with `passwordHash = null` and `emailVerifiedAt = now()` (since Google verified the email address).

### 3.3. Email Verification Flow & Token Storage Model
- **Token Storage Decision (Reusing `MagicLinkToken`):**
  - Rather than creating an unapproved additional database table, email verification leverages the existing `MagicLinkToken` model in `packages/server/prisma/directory/schema.prisma` (`id`, `email`, `tokenHash`, `expiresAt`, `usedAt`, `createdAt`).
  - **Lifecycle & Compatibility:** `MagicLinkToken` already encapsulates the exact fields required: target recipient email, unique token hash, expiration timestamp, and single-use `usedAt` tracking.
  - **Token-Purpose Isolation & Distinction from Magic-Link Login:**
    1. **Strict Token-Purpose Validation & Prefixing:** The raw unhashed verification token secret is generated with a dedicated `ev_` prefix followed by 32 cryptographically secure random bytes in hex (e.g. `ev_<hex64>`), whereas magic-link login tokens use `ml_` (e.g. `ml_<hex64>`).
       - `POST /v1/auth/verify-email/confirm` **must reject malformed tokens and tokens without the `ev_` prefix with `400 TOKEN_INVALID` before database lookup**.
       - If a magic-login endpoint is implemented later, it must independently enforce the `ml_` prefix.
       - Prefix validation alone does **not** replace checking expiry, single use, and the correct token purpose. The endpoint must hash the valid-format token (`sha256(token)`), verify that the matching `MagicLinkToken` record exists, is unexpired (`expiresAt > now()`), and has not been used (`usedAt === null`), then mark the email verified (`User.emailVerifiedAt = now()`) and the token used (`MagicLinkToken.usedAt = now()`).
    2. **Validity Window:** Email verification tokens have a 24-hour expiration (`expiresAt = now() + 24 hours`), whereas magic-link login tokens have a short 10-minute validity (`FR-005`).
    3. **Dedicated Endpoint Behavior:** The confirm endpoint `POST /v1/auth/verify-email/confirm` strictly marks `User.emailVerifiedAt = now()` and sets `MagicLinkToken.usedAt = now()`. It does **not** issue session tokens or modify password hashes, maintaining clean separation of concerns without requiring schema migrations.
- **Verification Delivery via Queue:**
  - Job dispatched to BullMQ `emails` queue with recipient email, display name, and verification deep link (`rota://verify-email/<token>`).
- **Endpoints:**
  - `POST /v1/auth/verify-email/confirm`: Body `{ token }`. Validates token format and explicit `ev_` prefix before database lookup (rejecting tokens without `ev_` prefix or malformed tokens with `400 TOKEN_INVALID`). Hashes the token, verifies matching `MagicLinkToken` record exists, is unexpired, and `usedAt` is null. Updates `User.emailVerifiedAt = now()`, marks `usedAt = now()`. Returns `200 { verified: true }`.
  - `POST /v1/auth/verify-email/request`: Body `{ email }`. Resends verification link. Rate limited to 3 per hour per email and 10 per hour per IP. Returns generic `202 ACCEPTED`.
- **Pending Verification State & Open Decision (`OQ-AUTH-02`):**
  - If an account is unverified, client shows a non-blocking verification reminder banner.
  - Operational restrictions on unverified accounts (e.g. whether unverified users can immediately create teams or accept invites, or are blocked until verification) remain an open question (`OQ-AUTH-02`).

### 3.4. Login & Session Management
- **Email/Password Login (`POST /v1/auth/login`):**
  - Body: `{ email, password, deviceId }`.
  - Email trimmed and lowercased.
  - Server queries `User` from directory database.
  - Password verified using `argon2.verify(user.passwordHash, password)`.
  - Timing-safe error response: If user is not found or password verification fails, server returns generic `401 INVALID_CREDENTIALS`. Password hashing is simulated on dummy hash if user is absent to prevent timing-based user enumeration.
  - Rate limiting in Redis: 5 attempts per 15 minutes per email, 200 per 15 minutes per IP (`8.4`).
- **Session Tokens (`FR-007`, `FR-008`, `FR-008a`, `OQ-AUTH-04`):**
  - Access Token: JWT signed with `HS256`, 15-minute expiration, claims:
    - `sub`: user ID
    - `sid`: token family ID (UUID)
    - `epoch`: user's current `authEpoch`
    - `iat`, `exp`
  - Refresh Token: 256-bit random value, stored as SHA-256 hash in `RefreshToken` table with `familyId`, `deviceId`, 30-day absolute expiration.
  - Rotation: Each refresh (`POST /v1/auth/refresh`) issues a new refresh token and marks the previous one used.
  - **Authoritative Rotation Requirement (`FR-008`, PRD Section 8.2 `[ASSIGNMENT]`):**
    - The confirmed project requirement is that each refresh use returns a new refresh token and marks the previous one used.
    - Any presentation of an already-used refresh token revokes the entire token family (`revokedAt = now()`), returns `401 REFRESH_REUSED`, logs `refresh_reuse_detected`, and forces client logout.
    - The baseline defense against mobile network refresh races is the client-side in-flight request mutex (`FR-009`, Risk `R-11`).
  - **Absence of Authoritative Requirement for 10-Second Grace Leeway (`FR-008a` `[ASSUMPTION]`, `OQ-AUTH-04`):**
    - An exhaustive audit of the authoritative PRD reveals that **no unassumed requirement exists supporting the 10-second grace period**:
      1. While `FR-008` (marked `[ASSIGNMENT]`) mentions "Reuse outside the 10s leeway returns 401 REFRESH_REUSED...", its supporting architectural reference `AR-39` defines only "Short-lived access, rotating refresh, reused token rejected" without authorizing any leeway.
      2. The operational definition of the 10-second leeway resides exclusively in `FR-008a`, which is explicitly tagged `[ASSUMPTION]`.
      3. Crucially, the authoritative, binding step-by-step sequence in PRD Section 8.2 (step 106) states unconditionally: *"If R1 arrives again, the server sees usedAt set, revokes the entire family, logs refresh_reuse_detected, returns 401 REFRESH_REUSED."* Step 106 provides zero grace window.
    - Consequently, the proposed 10-second grace period is **not approved project behavior** and is formally classified as an **unresolved implementation decision (`OQ-AUTH-04`)**.
    - **Implementation Stance:** Phase 3 backend implementation will strictly enforce immediate token family revocation upon any reuse attempt (Section 8.2 baseline). The proposed leeway cannot be implemented unless explicitly approved by the user during implementation review.
  - Storage: Mobile client stores tokens strictly in `expo-secure-store`. `AsyncStorage` is audited to ensure zero token storage (`FR-006`, `AC-AUTH-4`).
- **Logout Workflows (`FR-010`, `FR-011`):**
  - `POST /v1/auth/logout`: Revokes current token family, unregisters device push token, wipes `expo-secure-store`.
  - `POST /v1/auth/logout-all`: Revokes all refresh token families for user, increments `User.authEpoch` (invalidating all prior JWT access tokens on next request), unregisters all push tokens.

### 3.5. Complete Forgot Password & Password Reset Workflow

```
[Login Screen] --> Tap "Forgot password?"
                         |
           [Password Recovery Screen] --> Enter Email
                         |
           [POST /v1/auth/password-reset/request]
                         |
           (Always return 202 ACCEPTED - Anti-enumeration)
                         |
            +------------+------------+
            |                         |
     [User Exists?]            [User Not Found]
            |                         |
   +--------+--------+          (Do Nothing)
   |                 |
[Has Password]  [Google-Only]
   |                 |
(Generate Token) (Enqueue Email: "Account uses Google Sign-In")
(Store Hash)
(Enqueue Reset Link via BullMQ)
   |
[Email Delivered: rota://reset-password/<token>]
   |
[Reset Screen Opened in App]
   - Enter New Password
   - Enter Confirm New Password
   - Client validates match & length (10-128)
   |
[POST /v1/auth/password-reset/confirm]
   - Validates token hash, single-use, expiry (< 30 min)
   - Validates newPassword === confirmNewPassword
   - Hashes newPassword with Argon2id
   - Marks reset token used
   - Sets emailVerifiedAt = now()
   - Revokes all refresh token families
   - Increments User.authEpoch
   |
[Return 204 No Content] --> Client shows Success Screen --> Navigate to Login
```

- **Detailed Step-by-Step Flow:**
  1. **Entry Point:** Login screen displays a visible **"Forgot password?"** text link below the password input.
  2. **Email Entry Screen:** Clean screen prompting the user to enter their registered email address.
  3. **Anti-Enumeration Response:** Calling `POST /v1/auth/password-reset/request` always returns `202 ACCEPTED` with `{ "message": "If that email is registered, password reset instructions have been sent." }` regardless of whether the email exists.
  4. **Token Generation & Security:**
     - 256-bit cryptographically secure random token (`crypto.randomBytes(32).toString('hex')`).
     - Stored as a SHA-256 hash in `PasswordResetToken` in the directory database.
     - Single-use (`usedAt` timestamp).
     - Expires in strictly 30 minutes (`expiresAt = now() + 30 minutes`).
     - Invalidation on new request: Any existing unused reset tokens for that `userId` have their `expiresAt` set to `now()`, ensuring only the latest token is active.
  5. **Email Delivery via Queue:** BullMQ `emails` queue dispatches an email containing the deep link `rota://reset-password/<token>` via an HTTPS landing URL with token in fragment (`https://api.rota.app/r#<token>`).
  6. **Google-Only Account Handling:** If an account authenticates exclusively via Google OAuth (`passwordHash === null`), the server does **not** silently create a password. Instead, the background job sends an email advising the user that their account was created with Google Sign-In.
  7. **Reset Screen & Validation:**
     - Deep link opens the Reset Password screen in the mobile app with token in memory.
     - Form presents: **New password** and **Confirm new password**.
     - Validation: Password must meet policy (10 to 128 characters), and `newPassword === confirmNewPassword`.
  8. **Confirmation Endpoint (`POST /v1/auth/password-reset/confirm`):**
     - Payload: `{ token, newPassword, confirmPassword }`.
     - Validates token hash exists, `usedAt` is null, and `expiresAt > now()`.
     - Hashes `newPassword` with Argon2id.
     - Database transaction updates `User.passwordHash`, sets `PasswordResetToken.usedAt = now()`, sets `User.emailVerifiedAt = now()`, revokes all active `RefreshToken` records for the user, and increments `User.authEpoch` by 1.
  9. **Error Handling:** Expired, used, malformed, or missing tokens return `400 TOKEN_INVALID` with zero disclosure of whether the token expired or was already used.
  10. **Session Revocation:** All existing active sessions across all devices are immediately invalidated because `authEpoch` increment causes any outstanding JWTs to be rejected on their next API request.
  11. **Rate Limiting:** Request endpoint rate limited to 3 requests per hour per email and 10 per hour per IP. Confirm endpoint rate limited to 10 per hour per IP.
  12. **Success & Redirection:** App renders a clear success confirmation state and directs the user back to the login screen with the email pre-filled.

---

## 4. Team Onboarding Flow After Authentication

### 4.1. Post-Authentication Onboarding Gate
For users who complete authentication (either via Email/Password or Continue with Google):
- The server checks whether the user has any existing `UserTeam` directory records.
- **If user has NO team:** The mobile app directs the user to the **Post-Auth Onboarding Gate** screen displaying two clear actions:
  1. **Create a team** (leads to Team Creation form).
  2. **Join with an invitation** (leads to enter invite code / link screen).
- **If user HAS an active team:** The app navigates directly to the main tab navigation for that team.
- **Strict Anti-Requirement (Item 10):** Do **not** add multiple-team membership, last-used-team persistence, automatic routing to a previously used team, or team-switching functionality as new requirements. Rota v1 onboarding scope focuses on single active team membership.

### 4.2. Deep-Link Invitation Retention & Server Validation
- When a user opens an invite link (`rota://invite/<token>`):
  - If the user is unauthenticated, the invite token is held in transient memory (Zustand auth store).
  - The user proceeds through registration or login.
  - Upon successful authentication, the app detects the pending invite token and invokes `POST /v1/invites/accept`.
- **Server Identity Validation:**
  - For **Email Invites** (`channel: EMAIL`): The server verifies that the authenticated user's email address matches the invite's target email address. If mismatched, the server rejects the request with `403 INVITE_EMAIL_MISMATCH`.
  - For **Link Invites** (`channel: LINK`): The server verifies that the invite token is valid, unexpired, and in `PENDING` status.
- **Seat Capacity Re-check:** Acceptance locks the subscription row on the tenant shard and verifies active members + pending invites < seat limit (`AC-TEAM-2`).

### 4.3. Team Creation & Initial Owner Membership Invariant
- **Action:** Authenticated user submits `POST /v1/teams` with `{ name }` (2 to 60 characters).
- **Creator Role:** The creator is assigned the `Owner` role.
- **Initial Owner Membership Invariant:** A team must **never** be left without an initial Owner membership.
  - On the designated tenant shard (`resolveTeamShard(teamId)`), the server begins an ACID database transaction:
    ```typescript
    await shardPrisma.$transaction(async (tx) => {
      // 1. Create Team record
      const team = await tx.team.create({
        data: { id: teamId, name: trimmedName, ownerUserId: user.id }
      });
      // 2. Create initial Owner Membership
      await tx.membership.create({
        data: { teamId: team.id, userId: user.id, role: 'OWNER', displayName: user.displayName }
      });
      // 3. Create initial Subscription in NO_SUBSCRIPTION state
      await tx.subscription.create({
        data: { teamId: team.id, tier: 'STARTER', status: 'NO_SUBSCRIPTION', seatLimit: 0 }
      });
    });
    ```
  - This guarantees that if anything fails on the shard, the team is rolled back cleanly.

### 4.4. Established Role Taxonomy, Role Normalization & Server Enforcement
- **Established Roles:** Exclusively `Owner`, `Manager`, and `Staff`.
- **Database vs. API Role Normalization:**
  - **Tenant Database Roles:** The PostgreSQL database schema on tenant shards (`packages/server/prisma/shard/schema.prisma`) strictly defines uppercase enum values: `OWNER`, `MANAGER`, and `STAFF`.
  - **API & Application Roles:** The application domain layer and shared package (`packages/shared/src/roles.ts`) define PascalCase roles: `Owner`, `Manager`, and `Staff`.
  - **Explicit Bidirectional Mapping:** Implement explicit, typed bidirectional mapping at the database/API boundary:
    ```typescript
    export function toDbRole(role: UserRole): Role {
      switch (role) {
        case 'Owner': return 'OWNER';
        case 'Manager': return 'MANAGER';
        case 'Staff': return 'STAFF';
        default: throw new Error(`Unknown application role: ${role}`);
      }
    }

    export function toApiRole(role: Role): UserRole {
      switch (role) {
        case 'OWNER': return 'Owner';
        case 'MANAGER': return 'Manager';
        case 'STAFF': return 'Staff';
        default: throw new Error(`Unknown database role: ${role}`);
      }
    }
    ```
  - **Safe Rejection Invariant:** Any unknown or unmapped role value must be rejected safely (throwing a typed validation/authorization error). **Never silently default an unknown role to a more privileged role (or any role).**
  - **Mapping Tests (`T-ROLE-01` [Supplementary (Internal)]):** The test suite must include internal unit tests verifying the bidirectional mapping for every valid role and confirming that unknown/invalid values throw errors and are safely rejected (supporting PRD §4.2, §5.3, `AR-19`).
- **Server Authorization Authority:** All role permissions are enforced by server-side middleware (`requireRole(['OWNER', 'MANAGER'])`), never relying on client-side state.
- **Permission Matrix Summary:**
  - `Owner`: Full access to team settings, billing, plan modifications, invites, shift management, and member role assignment.
  - `Manager`: Create, edit, and delete shifts; review and approve/reject shift swap requests; issue invites. Cannot access billing or reassign Owner role.
  - `Staff`: View upcoming shifts and calendar; request shift swaps with colleagues; update personal settings. Rejection of Staff delete shift returns `403 FORBIDDEN` (`T-PERM-01`).

---

## 5. Shard & Directory Data Architecture & Cross-Database Consistency

### 5.1. Database Partitioning Structure
- **Global Directory Database (`DIRECTORY_DATABASE_URL`):**
  - Tables: `User`, `UserTeam`, `RefreshToken`, `PasswordResetToken`, `MagicLinkToken`, `Device`, `UserSettings`, `WebhookEvent`.
- **Tenant Shards (`SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`):**
  - Partitioned by `hash(teamId) % 2` using deterministic `resolveTeamShard(teamId)`.
  - Tables: `Team`, `Membership`, `Invite`, `Shift`, `SwapRequest`, `ActivityRecord`, `Subscription`, `BillingQuote`, `PaymentAttempt`, `LedgerEntry`.

### 5.2. The Cross-Database Consistency Issue (Item 12)
Because `Team` and `Membership` reside on the tenant shard while `UserTeam` resides on the global directory:
1. **No Distributed 2PC:** PostgreSQL cannot execute an ACID transaction across separate databases without distributed 2PC. We explicitly reject claiming that an ordinary transaction makes both writes atomic.
2. **Sequenced Execution Pattern:**
   - **Step 1 (Shard ACID Transaction):** Create `Team` + `Membership(role: OWNER)` + `Subscription(NO_SUBSCRIPTION)` atomically on the resolved tenant shard.
   - **Step 2 (Directory Write):** Insert `UserTeam` record (`userId`, `teamId`, `role: OWNER`, `teamName`) into the directory database.
3. **Failure Scenarios & Self-Healing Reconciliation:**
   - If Step 1 fails: Entire shard transaction rolls back. Client receives error. Zero state written.
   - If Step 2 fails (network timeout, directory DB blip after Step 1 commits):
     - The tenant shard holds a valid team with its owner membership, but directory `UserTeam` is missing.
     - **Mitigation 1 (In-Memory Retry):** Immediate retry with exponential backoff in the API handler.
     - **Mitigation 2 (Reconciliation Hook):** During `GET /v1/teams` or login, the server queries the tenant shards for memberships belonging to `user.id`. If a confirmed membership exists on a shard but is missing from `UserTeam`, the directory record is idempotently repaired.
     - This guarantees eventual consistency between the directory index and the authoritative shard data.

---

## 6. API Endpoints Specification & Zod Validation Schemas

### 6.1. Endpoints Inventory

| Method & Path | Auth Level | Request Body | Success Response | Error Codes | Rate Limit |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `POST /v1/auth/signup` | Public | `{ email, password, confirmPassword, displayName, deviceId, inviteToken? }` | `201 { user, accessToken, refreshToken, teams }` | `400`, `409 EMAIL_UNAVAILABLE`, `429` | 100/hr (IP); for newly registered user without team, `teams` is strictly `[]` |
| `POST /v1/auth/login` | Public | `{ email, password, deviceId }` | `200 { user, accessToken, refreshToken, teams }` | `400`, `401 INVALID_CREDENTIALS`, `429` | 5/15m (email), 200/15m (IP); `teams` is `[]` if user has no team |
| `POST /v1/auth/google` | Public | `{ idToken, deviceId, inviteToken? }` | `200/201 { user, accessToken, refreshToken, teams }` | `400`, `401 INVALID_GOOGLE_TOKEN`, `409 ACCOUNT_LINK_REQUIRED`, `429` | 60/hr (IP), 15/hr (account); `teams` is `[]` if user has no team |
| `POST /v1/auth/verify-email/request` | Public | `{ email }` | `202 { message }` | `400`, `429` | 3/hr (email), 10/hr (IP) |
| `POST /v1/auth/verify-email/confirm` | Public | `{ token }` | `200 { verified: true }` | `400 TOKEN_INVALID`, `429` | 20/hr (IP) |
| `POST /v1/auth/password-reset/request`| Public | `{ email }` | `202 { message }` | `400`, `429` | 3/hr (email), 10/hr (IP) |
| `POST /v1/auth/password-reset/confirm`| Public | `{ token, newPassword, confirmPassword }` | `204 No Content` | `400 TOKEN_INVALID`, `429` | 10/hr (IP) |
| `POST /v1/auth/refresh` | Public | `{ refreshToken, deviceId }` | `200 { accessToken, refreshToken }` | `401 REFRESH_INVALID`, `401 REFRESH_REUSED` | 30/hr (device), 120/hr (IP) |
| `POST /v1/auth/logout` | Authenticated | `{ refreshToken }` | `204 No Content` | `401` | General limit |
| `POST /v1/auth/logout-all` | Authenticated | `{}` | `204 No Content` | `401` | General limit |
| `POST /v1/teams` | Authenticated | `{ name }` | `201 { team, membership }` | `400`, `429` | 20/hr (user) |
| `GET /v1/teams` | Authenticated | None | `200 { teams: Team[] }` | `401` | General limit |
| `POST /v1/invites/accept` | Authenticated | `{ token }` | `200 { team, membership }` | `403 INVITE_EMAIL_MISMATCH`, `409 SEAT_LIMIT_REACHED`, `410 INVITE_UNAVAILABLE` | 200/hr (IP) |
| `POST /v1/teams/:teamId/invites` | Owner | `{ channel: EMAIL|LINK, email?, role: MANAGER|STAFF }` | `201 { invite, url }` | `402`, `403`, `409 SEAT_LIMIT_REACHED`, `429` | 20/hr (team) |

### 6.2. Zod Validation Schemas
```typescript
import { z } from 'zod';

export const signupSchema = z.object({
  displayName: z.string().trim().min(2).max(60),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(10).max(128),
  confirmPassword: z.string().min(10).max(128),
  deviceId: z.string().uuid(),
  inviteToken: z.string().optional(),
}).refine(data => data.password === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"]
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
  deviceId: z.string().uuid(),
});

export const verifyEmailConfirmSchema = z.object({
  token: z.string().startsWith('ev_', { message: "Invalid verification token format: must start with ev_" }).min(35).max(128),
});

export const passwordResetRequestSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
});

export const passwordResetConfirmSchema = z.object({
  token: z.string().min(32).max(128),
  newPassword: z.string().min(10).max(128),
  confirmPassword: z.string().min(10).max(128),
}).refine(data => data.newPassword === data.confirmPassword, {
  message: "Passwords do not match",
  path: ["confirmPassword"]
});

export const createTeamSchema = z.object({
  name: z.string().trim().min(2).max(60),
});
```

---

## 7. Redis Caching, Rate Limiting & Queue Topology

### 7.1. Sliding-Window Rate Limits (Redis)
All rate limits use Redis sliding-window sorted sets (`zadd`, `zremrangebyscore`, `zcard`, `pexpire`):
- Fail-open/closed behavior (`Section 8.4`): Password reset and payment endpoints fail closed (`503 SERVICE_UNAVAILABLE`) if Redis is unreachable. Other endpoints fail open and log an alert.

### 7.2. BullMQ `emails` Queue Topology
- **Queue Name:** `emails`
- **Job Types:**
  1. `email-verification`: Payload `{ userId, email, displayName, token }`.
  2. `password-reset`: Payload `{ userId, email, displayName, token }`.
  3. `google-account-notice`: Payload `{ email, displayName }`.
  4. `team-invitation`: Payload `{ teamId, teamName, email, inviterName, role, token }`.
- **Worker Configuration:**
  - Max retries: 5 with exponential backoff (`delay: 1000`, `backoff: { type: 'exponential', delay: 2000 }`).
  - Dead Letter Queue (DLQ): Exhausted jobs move to failed state and log detailed diagnostics without exposing raw token secrets.

---

## 8. Forecasted File Manifest for Phase 3

When authorized to implement Phase 3, exactly the following files will be introduced or updated:

```
packages/server/
├── package.json                          [ANTICIPATED MODIFICATION: Add argon2, jsonwebtoken/@types/jsonwebtoken, ioredis, bullmq, google-auth-library]
├── src/
│   ├── config/
│   │   └── env.ts                            [ANTICIPATED MODIFICATION: Extend envSchema with JWT_SECRET, REDIS_URL, GOOGLE_CLIENT_ID; preserve default port 3000 and port 3001 fatal rejection]
│   ├── modules/
│   │   ├── auth/
│   │   │   ├── auth.controller.ts            [NEW: Signup, Login, Google, Reset, Verify handlers]
│   │   │   ├── auth.service.ts               [NEW: Token rotation, Argon2id, OAuth validation]
│   │   │   ├── auth.schemas.ts               [NEW: Zod validation schemas with confirm password matching]
│   │   │   └── token.service.ts              [NEW: JWT signing, refresh family management, timing-safe hashing]
│   │   ├── teams/
│   │   │   ├── teams.controller.ts           [NEW: Team creation, onboarding gate resolution]
│   │   │   ├── teams.service.ts              [NEW: Atomic shard creation, directory reconciliation]
│   │   │   └── teams.schemas.ts              [NEW: Team name validation schema]
│   │   └── invites/
│   │       ├── invites.controller.ts         [NEW: Create, preview, accept invite handlers]
│   │       ├── invites.service.ts            [NEW: Seat check under subscription lock, identity match validation]
│   │       └── invites.schemas.ts            [NEW: Invite creation and acceptance schemas]
│   ├── middleware/
│   │   ├── auth.middleware.ts                [NEW: JWT extraction, authEpoch check, session attachment]
│   │   ├── rbac.middleware.ts                [NEW: Central policy map check, requireRole, requireMembership]
│   │   └── rateLimit.middleware.ts           [NEW: Redis sliding-window limiter middleware]
│   ├── queues/
│   │   └── emails.queue.ts                   [NEW: BullMQ emails queue producer and worker dispatcher]
│   ├── app.ts                                [MODIFIED: Mount /v1/auth, /v1/teams, /v1/invites routers]
│   └── __tests__/
│       ├── auth.test.ts                      [NEW: Tests for signup, confirm password, login, rate limits]
│       ├── password-reset.test.ts            [NEW: Tests for 202 anti-enumeration, single-use, 30-min expiry]
│       ├── google-auth.test.ts               [NEW: Tests for OAuth verification and account linking]
│       ├── teams.test.ts                     [NEW: Tests for atomic shard creation, initial Owner, cross-db sync]
│       ├── rbac.test.ts                      [NEW: Role authorization matrix tests across Owner, Manager, Staff]
│       └── invites.test.ts                   [NEW: Seat enforcement and email match validation tests]
└── package-lock.json                     [ANTICIPATED MODIFICATION: Updated lockfile upon npm install of Phase 3 packages]
```

> **Important Note on Dependency & Configuration Manifest:**  
> The modifications to `packages/server/package.json`, `package-lock.json`, and `packages/server/src/config/env.ts` are **anticipated Phase 3 implementation changes** to be executed only when implementation is formally authorized. None of these files has been modified during this documentation and planning pass.
> 
> **Planned `env.ts` Schema Additions:**
> - `JWT_SECRET`: `z.string().min(32, { message: 'JWT_SECRET must be at least 32 characters long.' }).default('development-jwt-secret-minimum-32-chars-long')` (minimum 32 bytes for HS256 per `FR-007`).
>   - **Production Invariant Guard:** In `loadEnv()`, a Zod `.superRefine` rule enforces that when `NODE_ENV === 'production'`, `JWT_SECRET` must be explicitly provided in the environment and must NOT contain `'development'` or `'example'`. A missing or development placeholder secret in production immediately triggers a fatal validation failure before socket binding.
>   - **Legacy Compatibility:** In `loadEnv()`, supports `customEnv?.JWT_SECRET ?? process.env.JWT_SECRET ?? process.env.JWT_ACCESS_SECRET`.
>   - **Opaque Refresh Tokens:** Refresh tokens are 256-bit opaque random tokens (`crypto.randomBytes(32).toString('hex')`) stored strictly as SHA-256 hashes (`RefreshToken.tokenHash`) in the directory database (`FR-006`); zero JWT verification applies to refresh tokens, and no `JWT_REFRESH_SECRET` is added.
> - `REDIS_URL`: `z.string().optional()` (defaults to `redis://localhost:6379` in local development; strictly optional at startup to permit in-memory Vitest unit tests without requiring a running Redis daemon).
> - `GOOGLE_CLIENT_ID`: `z.string().optional()` (optional at startup; if unset on the server, `POST /v1/auth/google` returns `503 SERVICE_UNAVAILABLE` with `{ error: { code: 'GOOGLE_AUTH_UNAVAILABLE', message: 'Google authentication is not configured on this server.' } }`).
> - Preserves all existing invariants: `NODE_ENV` enum, default `PORT=3000`, fatal rejection of `PORT=3001` before socket binding, and optional canonical database URLs (`DIRECTORY_DATABASE_URL`, `SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`).
> 
> All planned libraries (`argon2`, `jsonwebtoken`, `ioredis`, `bullmq`, `google-auth-library`) are open-source and free, strictly conforming to the locked technology stack and the ongoing **$0.00/month** infrastructure budget constraint.

---

## 9. Testing & Acceptance Matrix (Phase 3 Gate)

### 9.1. Architectural Separation: Unit Tests vs. Live-Service Integration Tests

To maintain scientific rigor and prevent false confidence:
- **Mock-Based Unit Tests (`Unit (Mock)`):**
  - **Scope:** Verify pure domain logic in memory: Zod schema parsing, form mismatch validation, password length & complexity policy, Argon2id hashing algorithms, dummy password verification execution path (`T-AUTH-11`), token prefix checks (`ev_` vs `ml_` in `T-AUTH-12-PURPOSE` [Supplementary (Internal)]), JWT signing and claims verification, and role bidirectional normalization (`toDbRole`/`toApiRole` in `T-ROLE-01` [Supplementary (Internal)]).
  - **Crucial Boundary Disclaimer:** In-memory mocks **do NOT prove** real PostgreSQL multi-row ACID transactions, foreign key constraints, row locks (`SELECT ... FOR UPDATE`), partial-failure rollbacks, cross-database recovery or reconciliation, Redis atomic sliding-window sorted set execution, or Redis/BullMQ engine compatibility.
- **Live-Service Integration Tests (`Integration (Local DB/Redis)`):**
  - **Scope:** Execute against live local PostgreSQL databases (`DIRECTORY_DATABASE_URL`, `SHARD_0_DATABASE_URL`, `SHARD_1_DATABASE_URL`) and a live local Redis instance (`REDIS_URL`).
  - **Verification:** Authoritatively verify multi-row shard ACID transactions (`Team` + `Membership` + `Subscription`), subscription row locks preventing seat over-allocation (`T-SEAT-01`, `T-SEAT-02`), cross-database partial-failure recovery via directory reconciliation (`T-TEAM-03` [Supplementary (Internal)]), Redis sliding-window key expiration (`T-RATE-01`), rate-limiter outage fail-open/fail-closed behaviors (`T-RATE-OUTAGE` [Supplementary (Internal)]), and BullMQ email job execution.

### 9.2. Verification & Migration Commands

#### A. Standard Build & Test Commands
```powershell
# 1. Run all unit and integration tests via Vitest
npm run test

# 2. Run TypeScript strict typecheck across all workspace packages
npm run typecheck

# 3. Generate Prisma clients and compile TypeScript project
npm run build

# 4. Validate Prisma schema integrity
npm run --workspace=@rota/server prisma:validate
```

#### B. Proposed Dual-Shard Database Migration Architecture & Script Design

> **Important Implementation Gate Notice:**  
> The migration runner (`packages/server/scripts/migrate.js`) and npm commands documented below are **planned designs only** for Phase 3 implementation. Neither the script file nor the package scripts have been added yet, strictly preserving the read-only planning gate.

To avoid complex inline shell escaping in `package.json`, ensure cross-platform compatibility across Windows PowerShell, CMD, macOS, and Linux, and guarantee strict tenant isolation, all migration operations will be orchestrated by a dedicated Node script (`packages/server/scripts/migrate.js`).

##### 1. Planned Package Scripts (for `packages/server/package.json`)
```json
{
  "db:migrate:deploy:directory": "node scripts/migrate.js deploy directory",
  "db:migrate:deploy:shard0": "node scripts/migrate.js deploy shard0",
  "db:migrate:deploy:shard1": "node scripts/migrate.js deploy shard1",
  "db:migrate:deploy:all": "node scripts/migrate.js deploy all",
  "db:migrate:status": "node scripts/migrate.js status"
}
```

##### 2. Architectural Specification for `packages/server/scripts/migrate.js`

1. **Explicit Root `.env` Discovery & Safe Loading:**
   - **Path Resolution:** Resolves the intended root `.env` explicitly whether launched from the repository root or from `packages/server` by probing:
     1. `path.resolve(__dirname, '../../../.env')` (root `.env` relative to `scripts/`)
     2. `path.resolve(process.cwd(), '.env')` (working directory fallback)
     3. `path.resolve(__dirname, '../.env')` (`packages/server/.env` fallback)
   - **Non-Swallowing Error Handling:** If a `.env` file is discovered, loads it via Node 24 native `process.loadEnvFile(envPath)`. If loading throws an unrecoverable syntax/read error, halts with `[FATAL] Failed to parse .env file: <message>`. If no `.env` exists and required database variables are missing from ambient process memory, reports specifically which variable is missing without printing connection secrets.
2. **Project-Local Prisma CLI Resolution:**
   - **Verified Package Metadata:** `node_modules/prisma/package.json` specifies `version: 6.19.3` (`^6.4.0`), `main: "build/index.js"`, and `bin: { prisma: "build/index.js" }`.
   - **Direct Node Invocation:** Resolves the entrypoint via Node module resolution: `const prismaBin = require.resolve('prisma/build/index.js');`.
   - Invokes via Node directly (`child_process.execFileSync(process.execPath, [prismaBin, 'migrate', ...])`), completely bypassing shell `.cmd` wrapper lookups, PATH traversal, and eliminating any risk of executing a global Prisma binary.
3. **Independent Target URL Validation & Secret Masking:**
   - Validates each database target independently before invoking Prisma:
     - Required variable exists and is non-empty.
     - Valid connection scheme matching `/^postgres(ql)?:\/\//i`.
     - Rejects unedited example credentials and template placeholders (e.g. contains `'placeholder'`, `'user:password'`, `'your_'`, or matches `.env.example` templates).
   - **Zero Secret Disclosure:** Error messages identify strictly the variable key name and target name (e.g. `[FATAL] SHARD_0_DATABASE_URL is not configured or contains placeholder credentials. Cannot migrate Shard 0.`), never logging connection strings, hosts, or passwords.
4. **Strict Schema Variable Isolation:**
   - **Directory:** Passes strictly `env: { ...process.env, DIRECTORY_DATABASE_URL: url }` against `prisma/directory/schema.prisma`.
   - **Shard 0:** Injects strictly `SHARD_0_DATABASE_URL` into `env: { ...process.env, SHARD_DATABASE_URL: shard0Url }` against `prisma/shard/schema.prisma`.
   - **Shard 1:** Injects strictly `SHARD_1_DATABASE_URL` into `env: { ...process.env, SHARD_DATABASE_URL: shard1Url }` against `prisma/shard/schema.prisma`.
   - Never falls back to another target's database URL.
5. **Sequential Deploy-All Execution:**
   - Sequentially executes migrations: Directory Database → Shard 0 → Shard 1.
   - Halts immediately on the first migration error, preventing partial schema drift.
6. **Continuous Multi-Target Status Inspection:**
   - Inspects Directory, Shard 0, and Shard 1 status in sequence.
   - If any target URL is unconfigured, invalid, or fails, logs `[ERROR] <KEY> is unconfigured or invalid. Cannot inspect <Target>.`, marks `hasError = true`, and continues so that the status of other configured databases remains visible.
   - Exits with non-zero code `1` if any target could not be checked or failed.
7. **Preservation of Invariants:**
   - Preserves $0/month budget, all unresolved product/auth questions (`OQ-01`, `OQ-02`, `OQ-03`, `OQ-06`, `OQ-07`, `OQ-08`, `OQ-AUTH-01`, `OQ-AUTH-02`, `OQ-AUTH-04`), and strict prohibition on port 3001.

##### 3. Reference Implementation Blueprint for `packages/server/scripts/migrate.js`
```javascript
// packages/server/scripts/migrate.js (PLANNED DESIGN - NOT YET CREATED)
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

// 1. Explicit Root .env Discovery (Repository Root or cwd)
const envCandidates = [
  path.resolve(__dirname, '../../../.env'),
  path.resolve(process.cwd(), '.env'),
  path.resolve(__dirname, '../.env')
];
for (const envPath of envCandidates) {
  if (fs.existsSync(envPath)) {
    try {
      process.loadEnvFile(envPath);
      break;
    } catch (err) {
      console.error(`[FATAL] Error loading environment file at ${envPath}: ${err.message}`);
      process.exit(1);
    }
  }
}

// 2. Resolve Project-Local Prisma CLI Entrypoint
let prismaBin;
try {
  prismaBin = require.resolve('prisma/build/index.js');
} catch {
  console.error('[FATAL] Project-local Prisma CLI entrypoint (prisma/build/index.js) could not be resolved.');
  process.exit(1);
}

// 3. PostgreSQL URL Validator (Zero Secret Disclosure)
function validateUrl(key, url, targetName) {
  if (!url || typeof url !== 'string' || url.trim() === '') {
    throw new Error(`[FATAL] ${key} is not configured in environment. Cannot target ${targetName}.`);
  }
  if (!/^postgres(ql)?:\/\//i.test(url.trim())) {
    throw new Error(`[FATAL] ${key} is not a valid PostgreSQL connection URL.`);
  }
  if (url.includes('placeholder') || url.includes('user:password') || url.includes('your_')) {
    throw new Error(`[FATAL] ${key} contains unedited example credentials.`);
  }
}

const action = process.argv[2]; // 'deploy' | 'status'
const target = process.argv[3]; // 'directory' | 'shard0' | 'shard1' | 'all'

const targets = [
  { id: 'directory', name: 'Directory Database', schema: 'prisma/directory/schema.prisma', key: 'DIRECTORY_DATABASE_URL', envVar: 'DIRECTORY_DATABASE_URL' },
  { id: 'shard0', name: 'Shard 0', schema: 'prisma/shard/schema.prisma', key: 'SHARD_0_DATABASE_URL', envVar: 'SHARD_DATABASE_URL' },
  { id: 'shard1', name: 'Shard 1', schema: 'prisma/shard/schema.prisma', key: 'SHARD_1_DATABASE_URL', envVar: 'SHARD_DATABASE_URL' }
];

if (action === 'deploy') {
  const selected = targets.filter(t => target === 'all' || t.id === target);
  if (selected.length === 0) {
    console.error(`[FATAL] Unknown deployment target: ${target}. Must be 'directory', 'shard0', 'shard1', or 'all'.`);
    process.exit(1);
  }
  for (const t of selected) {
    const url = process.env[t.key];
    validateUrl(t.key, url, t.name);
    console.log(`[MIGRATE] Deploying migrations to ${t.name}...`);
    cp.execFileSync(process.execPath, [prismaBin, 'migrate', 'deploy', `--schema=${t.schema}`], {
      stdio: 'inherit',
      env: { ...process.env, [t.envVar]: url }
    });
  }
} else if (action === 'status') {
  let hasError = false;
  for (const t of targets) {
    console.log(`\n=== ${t.name.toUpperCase()} STATUS ===`);
    const url = process.env[t.key];
    try {
      validateUrl(t.key, url, t.name);
      cp.execFileSync(process.execPath, [prismaBin, 'migrate', 'status', `--schema=${t.schema}`], {
        stdio: 'inherit',
        env: { ...process.env, [t.envVar]: url }
      });
    } catch (err) {
      console.error(err.message);
      hasError = true;
    }
  }
  if (hasError) {
    console.error('\n[FATAL] Migration status check failed or was unconfigured for one or more targets.');
    process.exit(1);
  }
} else {
  console.error(`[FATAL] Unknown action: ${action}. Must be 'deploy' or 'status'.`);
  process.exit(1);
}
```

### 9.3. Comprehensive Test Mapping Table

| PRD Test ID | Intended Test File | Test Type | Test Description & Required Assertion | Exit Gate |
| :--- | :--- | :--- | :--- | :--- |
| `T-AUTH-01` | `src/__tests__/auth.test.ts` | Unit & Integration | **Sign up, log in, log out:** Full name, Email, Password, Confirm Password validated; `201 { user, accessToken, refreshToken, teams: [] }` returned; Confirm Password not stored in DB; logging out revokes refresh token. | Mandatory |
| `T-AUTH-02` | `src/__tests__/auth.test.ts` | Unit & Integration | **Refresh token reuse detection:** Reusing an already-used refresh token returns `401 REFRESH_REUSED`, revokes entire token family (`revokedAt = now()`), and logs `refresh_reuse_detected`. | Mandatory |
| `T-AUTH-03` | `src/__tests__/auth.test.ts` | Unit & Integration | **Post-reuse family revocation:** After reuse detection, attempting to use the newest token from that revoked family returns `401 REFRESH_INVALID` or `401 REFRESH_REUSED`. | Mandatory |
| `T-AUTH-04` | `src/__tests__/auth.test.ts` | Unit & Integration | **Refresh token expiration:** Presenting a refresh token older than 30 days absolute lifetime returns `401 REFRESH_INVALID`. | Mandatory |
| `T-AUTH-05` | `src/__tests__/auth.test.ts` | Unit & Integration | **Logout-all session invalidation:** `POST /v1/auth/logout-all` increments `User.authEpoch`; prior access tokens rejected with `401 TOKEN_EXPIRED` on next API call. | Mandatory |
| `T-AUTH-06` | `src/__tests__/auth.test.ts` | Integration (Local DB) | **Logout-all push token cleanup:** `POST /v1/auth/logout-all` removes all rows belonging to user from directory `Device` table. | Mandatory |
| `T-AUTH-07` | `src/__tests__/password-reset.test.ts` | Unit & Integration | **Password reset single use:** Reset token can only be redeemed once; second redemption attempt returns `400 TOKEN_INVALID`. | Mandatory |
| `T-AUTH-08` | `src/__tests__/password-reset.test.ts` | Unit & Integration | **Password reset expiration & supersession:** Reset token presented after 30 minutes, or an earlier token superseded by a newer reset request, returns `400 TOKEN_INVALID`. | Mandatory |
| `T-AUTH-09` | `src/__tests__/password-reset.test.ts` | Unit & Integration | **Password reset revokes all sessions:** Successful reset updates `passwordHash` (Argon2id), sets `emailVerifiedAt = now()`, revokes all refresh token families, and increments `authEpoch`. | Mandatory |
| `T-AUTH-10` | `src/__tests__/auth.test.ts` | Unit & Integration | **Email verification single-use & expiry:** Submitting an expired `ev_` token (> 24 hrs) or an already-used token returns `400 TOKEN_INVALID` without mutating user status. | Mandatory |
| `T-AUTH-11` | `src/__tests__/auth.test.ts` | Unit (Mock) | **Login anti-enumeration & dummy verification:** Login with nonexistent email or wrong password returns identical generic `401 INVALID_CREDENTIALS` and executes dummy Argon2id path to mitigate timing attacks. | Mandatory |
| `T-AUTH-12` | `src/__tests__/password-reset.test.ts` | Unit & Integration | **Password reset anti-enumeration:** `POST /v1/auth/password-reset/request` returns identical generic `202 ACCEPTED` response for both existing and nonexistent emails. | Mandatory |
| `T-AUTH-12-PURPOSE` | `src/__tests__/auth.test.ts` | Unit (Mock) | **Token-purpose isolation:** Submitting a valid-format `ml_` magic-login token to `POST /v1/auth/verify-email/confirm` returns `400 TOKEN_INVALID` before DB lookup and preserves unverified status. Supports `FR-005a` token isolation. | Supplementary (Internal) |
| `T-AUTH-13` | *Mobile P5 Scope* | Client Integration | **Client refresh mutex:** Concurrent refresh calls from mobile app client use single in-flight request mutex (`FR-009`, `R-11`). Verified in Phase P5. | Phase P5 (Deferred) |
| `T-AUTH-14` | *Mobile P5 Scope* | Static Code Scan | **Secure token storage scan:** Static AST scan confirms zero `AsyncStorage` calls handling auth tokens; `expo-secure-store` used exclusively (`FR-006`, `AR-38`). Verified in Phase P5. | Phase P5 (Deferred) |
| `T-AUTH-15` | `src/__tests__/auth.test.ts` | Unit & Integration | **Refresh 10s grace leeway test (conditional):** If `OQ-AUTH-04` is approved, verifies same-device retry within 10s receives replacement; if strict baseline is confirmed, verifies any reuse immediately revokes family. | Informational (`OQ-AUTH-04`) |
| `T-AUTH-16` | `src/__tests__/auth.test.ts` | Unit & Integration | **Pre-registration hijack defense:** First verification of an unverified account via verified magic link clears untrusted `passwordHash` and revokes outstanding sessions. | Mandatory |
| `T-AUTH-GOOGLE` | `src/__tests__/google-auth.test.ts` | Unit & Integration | **Continue with Google:** Valid Google ID token authenticates/creates user; cancellation handled; unverified account linking blocked (`409 ACCOUNT_LINK_REQUIRED`). Supports PRD §5.1, §8.1, `AR-37`. | Supplementary (Internal) |
| `T-ROLE-01` | `src/__tests__/rbac.test.ts` | Unit (Mock) | **Role bidirectional mapping & safe rejection:** `toDbRole` and `toApiRole` correctly map `Owner`, `Manager`, `Staff` to/from `OWNER`, `MANAGER`, `STAFF`; unknown/invalid values throw error and are safely rejected, never defaulting to a privileged role. Supports PRD §4.2, §5.3, `AR-19`. | Supplementary (Internal) |
| `T-RATE-01` | `src/__tests__/auth.test.ts` | Integration (Redis) | **Auth Redis sliding-window rate limiting:** 11th login attempt from single IP within 15 minutes returns `429 TOO_MANY_REQUESTS` with `Retry-After` header. | Mandatory |
| `T-RATE-02` | *Feed Test Suite* | Integration (HTTP) | **Feed/query page size clamping:** Feed or schedule query requesting page size above 50 is clamped to 50 or rejected with `400 BAD_REQUEST`. Deferred to Phase P4/P10 per PRD §14.12, §21 (line 3132). | Phase P4/P10 (Deferred) |
| `T-RATE-OUTAGE` | `src/__tests__/auth.test.ts` | Integration (Redis) | **Rate limiter outage fail-open/closed behavior:** When Redis is disconnected, general routes fail open with warning; sensitive routes (`password-reset/confirm`) fail closed (`503 SERVICE_UNAVAILABLE`). Supports PRD §8.4. | Supplementary (Internal) |
| `T-RATE-04` | `src/__tests__/auth.test.ts` | Integration (Redis) | **Flood guard threshold:** 12 sign-ups with different emails from one IP all succeed under flood-guard limit. | Mandatory |
| `T-TEAM-01` | `src/__tests__/teams.test.ts` | Integration (Local DB) | **Member deletion shift constraint:** Attempting to remove a member with upcoming shifts is rejected with `409 MEMBER_HAS_UPCOMING_SHIFTS`. | Mandatory |
| `T-TEAM-02` | `src/__tests__/teams.test.ts` | Integration (Local DB) | **Single Owner constraint:** Tenant database enforces exactly one Owner per team; attempting to insert a second Owner returns database constraint violation. | Mandatory |
| `T-TEAM-03` | `src/__tests__/teams.test.ts` | Integration (Local DB) | **Directory reconciliation under partial failure:** When Step 1 commits on shard but Step 2 directory write fails, reconciliation hook on `GET /v1/teams` or login queries tenant shards and idempotently repairs missing `UserTeam` pointer. Supports PRD §7.8, §8.1. | Supplementary (Internal) |
| `T-PERM-01` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Staff DELETE shift rejection:** Staff role attempting `DELETE /shifts/:id` returns `403 FORBIDDEN`; shift remains intact; security log line written (`AC-RBAC-1`). | Mandatory |
| `T-PERM-02` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Staff POST shift rejection:** Staff role attempting `POST /shifts` returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-03` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Staff PATCH shift rejection:** Staff role attempting `PATCH /shifts/:id` returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-04` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Manager POST invites rejection:** Manager role attempting `POST /invites` returns `403 FORBIDDEN` (Owner-only in Rota). | Mandatory |
| `T-PERM-05` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Manager PATCH member role rejection:** Manager role attempting `PATCH /members/:userId` (role change) returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-06` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Manager billing access rejection:** Manager role attempting `GET /subscription` or `POST /subscription/checkout` returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-07` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Staff swap decision rejection:** Staff role attempting `POST /swaps/:id/decision` returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-08` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Staff swap review scope rejection:** Staff role attempting `GET /swaps?scope=review` returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-09` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Manager and Owner DELETE shift authorization:** Manager or Owner calling `DELETE /shifts/:id` succeeds with `204 No Content`. | Mandatory |
| `T-PERM-10` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Role promotion immediate effect:** Owner promotes Staff to Manager; member can create a shift on next immediate request without stale role caching. | Mandatory |
| `T-PERM-11` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Role demotion immediate effect:** Owner demotes Manager to Staff; member can no longer create a shift immediately (`403 FORBIDDEN`). | Mandatory |
| `T-PERM-12` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Non-target Staff swap response rejection:** Staff member who is not the target of a swap calling `/swaps/:id/respond` returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-13` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Non-requester swap cancellation rejection:** Non-requester calling `/swaps/:id/cancel` returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-14` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Manager self-swap decision rejection:** Requester who is also a Manager calling `/swaps/:id/decision` on their own swap request returns `403 FORBIDDEN`. | Mandatory |
| `T-PERM-15` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Unauthenticated request rejection:** Any request to protected team route without a valid token returns `401 UNAUTHORIZED`. | Mandatory |
| `T-PERM-16` | `src/__tests__/rbac.test.ts` | Unit (Mock) | **Route policy inventory enforcement:** Build/test validates that every `/v1/teams/:teamId/*` endpoint has the membership guard and an entry in the centralized policy map. | Mandatory |
| `T-PERM-17` | `src/__tests__/rbac.test.ts` | Unit & Integration | **Complete table-driven RBAC matrix:** Table-driven test iterates every `(action, role)` pair in the centralized policy map and asserts correct allow/deny (`AC-RBAC-2`). | Mandatory |
| `T-ISO-01` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team shift ID read rejection:** Member A reads Team B's shift by ID through Team A's path; returns `404 NOT_FOUND`. | Mandatory |
| `T-ISO-02` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team path traversal read rejection:** Member A reads Team B's shift directly through Team B's path; returns `404 NOT_FOUND`. | Mandatory |
| `T-ISO-03` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team shift mutation rejection:** Member A attempts update or delete on Team B's shift; returns `404 NOT_FOUND`; Team B shift remains unchanged. | Mandatory |
| `T-ISO-04` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team collections listing rejection:** Member A lists Team B's activity feed, roster, calendar, or swaps; returns `404 NOT_FOUND`. | Mandatory |
| `T-ISO-05` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team subscription & ledger rejection:** Member A attempts to read Team B's subscription or ledger; returns `404 NOT_FOUND`. | Mandatory |
| `T-ISO-06` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team swap shiftId injection rejection:** Member A passes Team B's `shiftId` when creating a swap in Team A; returns `404` or `422`; no swap created. | Mandatory |
| `T-ISO-07` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team assignee injection rejection:** Member A passes Team B user as `assigneeUserId`; returns `422 ASSIGNEE_NOT_MEMBER`. | Mandatory |
| `T-ISO-08` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team invite revocation rejection:** Member A uses Team B's invite ID to attempt revocation; returns `404 NOT_FOUND`. | Mandatory |
| `T-ISO-09` | `src/__tests__/rbac.test.ts` | Integration (Local DB) | **Cross-team cursor injection rejection:** Cursor created in Team B sent to Team A's feed; returns only Team A rows without cross-team leakage. | Mandatory |
| `T-ISO-10` | `src/__tests__/router.test.ts`| Unit (Deterministic) | **Shard routing distribution:** Shard routing maps 1,000 team IDs within 45%-55% distribution; identical ID always maps to same shard (verified in P1). | Mandatory |
| `T-SEAT-01` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Starter tier seat capacity rejection:** Starter team with 5 seats used attempting to create 6th invite returns `409 SEAT_LIMIT_REACHED` (`AC-SUB-7`). | Mandatory |
| `T-SEAT-02` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Parallel invite creation race under row lock:** 10 parallel invite creations with 1 free seat; transaction row lock ensures exactly 1 succeeds and 9 receive `409 SEAT_LIMIT_REACHED`. | Mandatory |
| `T-SEAT-03` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Pending invite seat occupancy:** Pending invites count toward occupied seats alongside active memberships. | Mandatory |
| `T-SEAT-04` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Seat release on revocation or expiry:** Revoking or expiring an invite immediately frees the seat for new invites. | Mandatory |
| `T-SEAT-05` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Seat reduction below usage rejection:** Attempting to reduce seats below current active usage returns `409 SEAT_LIMIT_EXCEEDED`. | Mandatory |
| `T-INV-01` | `src/__tests__/invites.test.ts`| Unit & Integration | **Email invite identity match enforcement:** Accepting email invite with mismatched user email rejected with `403 INVITE_EMAIL_MISMATCH`. | Mandatory |
| `T-INV-02` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Invite single use, expiry, and revocation:** Invite used twice, expired past validity, or revoked by Owner returns `410 INVITE_UNAVAILABLE`. | Mandatory |
| `T-INV-03` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Hashed invite token storage:** Invite tokens stored strictly as SHA-256 hashes in `Invite.tokenHash`; raw token secret never exists in database. | Mandatory |
| `T-INV-04` | `src/__tests__/invites.test.ts`| Integration (Redis) | **Invite creation rate limiting:** Team exceeding 20 invite creations per hour rejected with `429 TOO_MANY_REQUESTS`. | Mandatory |
| `T-INV-05` | `src/__tests__/invites.test.ts`| Integration (Local DB) | **Shard routing by token prefix:** Acceptance endpoint routes by token prefix to the correct tenant shard database. | Mandatory |

---

### 9.4. Resolution of Previously Missing Test Coverage Areas

Based on the Phase 3 pre-implementation read-only audit, four critical test coverage gaps were identified in earlier planning drafts. Each is resolved and mapped below with explicit verification requirements:

1. **Invitation-Token Lifecycle (`T-INV-02`, `T-INV-03`, `T-INV-05`):**
   - *Previous Gap:* Earlier drafts tested only seat capacity (`T-SEAT-01`) and email match (`T-INV-01`), omitting the full lifecycle state machine and cryptographic storage requirements of the invitation token itself.
   - *Intended Test File:* `packages/server/src/__tests__/invites.test.ts`
   - *Test Type:* Integration (Local DB)
   - *Required Assertions:*
     - **Hashed Storage (`T-INV-03`):** Query tenant database after invite creation; assert `Invite.tokenHash` stores a 64-character SHA-256 hex string and the raw unhashed token secret does not exist anywhere in database columns or logs.
     - **Status Transitions & Single-Use (`T-INV-02`):** Accepting a pending invite marks `status = 'ACCEPTED'` and sets `usedAt = now()`. A second acceptance attempt with the same token must be rejected with `410 INVITE_UNAVAILABLE`.
     - **Expiration Lifecycle (`T-INV-02`):** An invite token presented after `expiresAt < now()` (e.g. 7-day link expiration) must be rejected with `410 INVITE_UNAVAILABLE` without modifying team memberships.
     - **Revocation Lifecycle (`T-INV-02`):** When an Owner revokes an invite (`status = 'REVOKED'`), subsequent presentation by the recipient must be rejected with `410 INVITE_UNAVAILABLE`.
     - **Shard Routing by Token Prefix (`T-INV-05`):** Invite token incorporates a deterministic prefix resolving to the correct shard (`resolveTeamShard(teamId)`), ensuring the acceptance endpoint locates the target team without scanning all shards.

2. **Verification-Token Expiry and Single Use (`T-AUTH-10`):**
   - *Previous Gap:* Prior test drafts verified happy-path confirmation (`POST /v1/auth/verify-email/confirm`) and token-purpose format isolation (`ev_` prefix), but did not explicitly test token expiration, repeated redemption, or uniform error disclosure under `T-AUTH-10`. (Note: `T-AUTH-14` is strictly reserved for the mobile `AsyncStorage` static code scan, deferred to Phase P5).
   - *Intended Test File:* `packages/server/src/__tests__/auth.test.ts`
   - *Test Type:* Unit (Mock) & Integration (Local DB)
   - *Required Assertions:*
     - **Expired Token Rejection:** Submitting a token where `expiresAt < now()` (past 24-hour validity window) must return `400 TOKEN_INVALID`; `User.emailVerifiedAt` must remain `null`.
     - **Single-Use Enforcement:** First redemption of valid `ev_` token succeeds with `200 { verified: true }` and sets `MagicLinkToken.usedAt = now()`. A second redemption attempt must return `400 TOKEN_INVALID` and leave the original `usedAt` unchanged.
     - **Uniform Anti-Enumeration Disclosure:** Expired tokens, already-used tokens, malformed tokens, and nonexistent token hashes must all return identical `400 TOKEN_INVALID` status and response payload, preventing token-state probing.

3. **Rate-Limit Outage Behavior (Redis Fail-Open vs. Fail-Closed) (`T-RATE-OUTAGE` [Supplementary (Internal)]):**
   - *Previous Gap:* Prior testing focused exclusively on the 429 threshold when Redis is operational (`T-RATE-01`), omitting system behavior when Redis experiences a connection failure, network partition, or crash. Note that authoritative PRD `T-RATE-02` is strictly feed/query page-size clamping above 50 rows (deferred to Phase P4/P10). This internal supplementary test (`T-RATE-OUTAGE`) directly verifies the fail-open/fail-closed behavior mandated by PRD Section 8.4.
   - *Intended Test File:* `packages/server/src/__tests__/auth.test.ts`
   - *Test Type:* Integration (Redis Mock / Disconnect)
   - *Required Assertions:*
     - **Simulated Redis Outage:** Disconnect or mock failure on `ioredis` client emitting `'error'` event without reconnecting.
     - **General Route Fail-Open:** Public/general routes (e.g. `GET /v1/teams`, signup IP flood guard) must **fail open**: log an alert (`logger.warn('Rate limit service unreachable; failing open')`) and allow the request through to prevent full system outages during transient cache downtime.
     - **Sensitive Route Fail-Closed:** High-security routes (`POST /v1/auth/password-reset/confirm`, checkout/payments) must **fail closed**: return `503 SERVICE_UNAVAILABLE` with `{ error: 'SERVICE_UNAVAILABLE', message: 'Rate limit service unavailable' }` and a `Retry-After: 30` header, strictly preventing unthrottled brute-force or race conditions during Redis downtime (`Section 8.4`).

4. **Directory Reconciliation Under Simulated Partial Failure (`T-TEAM-03` [Supplementary (Internal)]):**
   - *Previous Gap:* Standard team creation tests validated the happy path where shard and directory writes both succeed (`T-TEAM-01`, `T-TEAM-02`), but omitted verifying the recovery mechanism when Step 1 (tenant shard transaction) commits while Step 2 (directory `UserTeam` write) fails. This internal supplementary test (`T-TEAM-03`) directly verifies cross-database eventual consistency and self-healing reconciliation supporting PRD Section 7.8 and Section 8.1.
   - *Intended Test File:* `packages/server/src/__tests__/teams.test.ts`
   - *Test Type:* Integration (Local DB)
   - *Required Assertions:*
     - **Simulated Partial Failure Setup:** Directly insert a valid `Team`, `Membership(role: 'OWNER')`, and `Subscription` on tenant `shard_0`, intentionally skipping the `UserTeam` insert on `directory` (simulating a crash or network partition after shard commit).
     - **Reconciliation Trigger:** Authenticate as the newly created team Owner and issue `GET /v1/teams` (or log in).
     - **Eventual Consistency Restoration:** Verify that the reconciliation hook detects the shard membership, returns `200` with the team present, and idempotently inserts the missing `UserTeam` record into the global directory database.
     - **Cross-Database Audit:** Query `directoryPrisma.userTeam.findUnique(...)` to assert that the repaired record matches `userId`, `teamId`, `teamName`, and `role: 'OWNER'`, proving self-healing resilience without distributed 2PC.

---

## 10. Open Questions & Unresolved Decisions Tracker

In strict compliance with [`AGENTS.md`](file:///c:/Users/USER/Desktop/Titife%20Rota/AGENTS.md), existing open questions are preserved and zero unapproved defaults have been invented:

1. **`OQ-01` (Hosting Provider):** Render, Railway, Fly.io remain unselected candidates. Deferred to Phase P0.
2. **`OQ-02` (Currency & Recurring Debits):** Catalogue prices remain integer USD cents. Test currency support and recurring charges via saved tokens remain unresolved until Phase P0.
3. **`OQ-03` (Quiet Hours Billing Warning):** Day 2 warning quiet-hours bypass remains unresolved.
4. **Confirmation on `OQ-04`:** Confirmed that `OQ-04` was **not** added.
5. **`OQ-05` (Grace Period Duration):** Exactly 3-day grace period is confirmed as project invariant (`BR-01`, `FR-100`).
6. **`OQ-06` (Owner/Manager Seat Occupancy):** Whether Owner and Managers occupy seats remains an open question; configurable counting logic maintained (`OWNER_COUNTS_AS_SEAT`).
7. **`OQ-07` (Pre-Payment Onboarding):** Brand-new team restriction to billing screens until first payment remains an open question.
8. **`OQ-08` (Shift-Swap Model):** Whether swaps are structured as one-way takeovers or two-way trades is undecided. The one-way colleague-acceptance sequence is a provisional baseline only.
9. **`DISCREPANCY-LANG-01` (Language Preference Sync):** Whether language preference syncs to server `UserSettings` or remains local preference remains open.
10. **`OQ-AUTH-01` (Password Complexity):** Whether specific character complexity rules (uppercase, numbers, symbols, zxcvbn score) are required beyond 10-128 chars and Argon2id remains an open decision.
11. **`OQ-AUTH-02` (Unverified Account Restrictions):** What exact operational restrictions apply to unverified accounts before email verification is confirmed remains an open decision.
12. **`OQ-AUTH-03` (Account Lockout Policy):** Whether repeated failed logins trigger an account lockout duration in Redis or rely strictly on sliding-window 429 rate limiting remains an open decision.
13. **`OQ-AUTH-04` (Refresh Token Grace Leeway vs. Strict Revocation):** Whether to adopt the 10-second grace period for the same `deviceId` (`FR-008a`, `[ASSUMPTION]`) or enforce strict immediate family revocation upon any presentation of a used token (Section 8.2 baseline) remains an open implementation decision. `FR-008` (marked `[ASSIGNMENT]`) mentions leeway in passing, but its supporting reference `AR-39` specifies only that reused tokens are rejected without grace. The leeway mechanism is defined exclusively in `FR-008a` (`[ASSUMPTION]`) and conflicts directly with the unconditional revocation rule in PRD Section 8.2 (step 106). No unassumed authoritative requirement supports the leeway; primary protection against parallel refresh races remains the client-side single in-flight request mutex (`FR-009`, Risk `R-11`).
