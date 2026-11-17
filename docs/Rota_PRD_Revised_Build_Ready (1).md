# **Rota: Product Requirements Document (PRD)**

| Field | Value |
| :---- | :---- |
| Document | PRD.md (revised from live audit) |
| Product | Rota, a mobile shift-scheduling app for small teams |
| Status | **Revised build-ready specification — owner decisions remain open where explicitly marked.** Nothing described here is built, deployed, or verified. |
| Date | 23 October 2026 |
| Scope | Task A (Rota) of the graduation assessment: shared rules (2.1), backend standard (2.2), Rota brief and requirements (2.3), deliverables, interview questions |
| Out of scope | Task B (the second app). Only the shared rules that also bind Task A are used. |
| Next step | Confirm the open questions in Section 21, then begin Phase P0. |

# **Document control and reading guide**

**Source of truth.** The supplied graduation assessment and task brief (BR-xx). This PRD uses the supplied task assessment and task brief as source material. Where they are silent, this PRD labels the proposed decision or assumption.

**Verification limits.** Source limitation: the supplied assessment text was flattened, so original page layout and any attachments could not be verified. Task B is out of scope and was not used.

**Label legend.** Every requirement, rule, and decision carries one label.

| Label | Meaning |
| :---- | :---- |
| \[ASSIGNMENT\] | Required by the assessment. Each has an AR-xx ID, traced in section 22\. |
| \[PROPOSED\] | A product or technical decision you gave me where the assessment is silent. Not an assessment requirement. |
| \[ASSUMPTION\] | Added by me to make the design complete. Reason given. Listed in section 18\. |
| \[OPTIONAL\] | An improvement outside required scope. |
| \[OPEN-Q\] | Needs your confirmation or verification. Listed in section 21\. |
| \[UNVERIFIED\] | A provider or platform fact I did not check against current official documentation. Must be verified in Phase 0\. |

**ID scheme.**

| Prefix | Use |
| :---- | :---- |
| AR-xx | Assessment requirement (assigned by this PRD, section 22\) |
| BR-xx | Requirement from your task brief that the assessment text does not contain |
| FR-xxx | Functional requirement (section 5\) |
| NFR-xxx | Non-functional requirement (section 7\) |
| AC-xxx-n | Acceptance criterion |
| T-xxx | Test (section 14\) |
| P0 to P12 | Implementation phase (section 19\) |
| A-xx, OQ-xx, R-xx | Assumption, open question, risk |

**Deliverables.** Every deliverable named here is *planned*. None exists yet.

# **Revision notes**

This revision applies the accepted corrections from the live PRD audit (lapses L-01 through L-35). The audit was a text review only; it did not execute Prisma validation, provider checks, migrations, tests, or load tests. New requirements and proposed behavior remain design decisions until implemented and verified. OQ-06, OQ-08, and OQ-09 require owner confirmation; OQ-10 is conditional on provider verification.

# **Table of contents**

1. Product Summary  
2. Problem Statement  
3. Goals and Non-Goals  
4. User Personas  
5. Functional Requirements  
6. Background Processing Pipeline  
7. Technical Requirements  
8. Authentication and Security  
9. Business Model  
10. API Design  
11. Prisma Data Model  
12. Mobile Screens and Navigation  
13. Error Handling and Failure Scenarios  
14. Testing and Acceptance Criteria  
15. Success Metrics  
16. Performance Targets and Load-Testing Plan  
17. Required Documentation and Submission Evidence  
18. Assumptions and Proposed Decisions  
19. Phased Roadmap  
20. Risks and Trade-offs  
21. Open Questions  
22. Requirement Traceability Matrix

# **1\. Product Summary**

Rota is a mobile app that helps small teams, such as restaurants, clinics, and retail stores, run their shift schedule. An owner creates a team, invites staff, and publishes shifts. Staff see their shifts, ask a colleague to take a shift, and get notified about changes. The business pays a monthly subscription priced per staff member (per seat).

## **1.1 Core capabilities**

| \# | Capability | Assessment ref |
| :---- | :---- | :---- |
| 1 | Sign up, log in, log out, invite members by email or link | AR-18 |
| 2 | Role-based permissions: Owner, Manager, Staff | AR-19 |
| 3 | Shift calendar and a paginated activity feed | AR-20 |
| 4 | Shift swap requests with manager approval | AR-21 |
| 5 | Seat-based subscriptions with upgrades, downgrades, seat changes, proration | AR-22 |
| 6 | Push notifications for shift changes, swaps, approvals, billing | AR-23 |
| 7 | User settings synced across devices and obeyed by the server | AR-24 |
| 8 | Offline viewing of upcoming shifts | AR-25 |

## **1.2 Locked stack**

| Layer | Choice | Label |
| :---- | :---- | :---- |
| Mobile | React Native with Expo, built in Antigravity, Android development build via EAS Build | AR-01, AR-07 |
| Backend | Node.js with Express and TypeScript | AR-02, choice is \[PROPOSED\] |
| Database | PostgreSQL with Prisma | AR-02, Prisma is \[PROPOSED\] |
| Cache, rate limits, locks | Redis | AR-03 |
| Jobs | BullMQ on Redis | AR-04 |
| Payments | Flutterwave (API v3) in test mode | AR-05, [OPEN-Q] OQ-02 |
| Validation | Zod on every server request | AR-06 |
| Server state | TanStack Query | AR-32 |
| Client state | Zustand (justified in 7.9) | AR-33 |
| Long lists | FlashList | AR-28 |
| Token storage | expo-secure-store | AR-38 |
| Email | Resend (test mode) | [PROPOSED] |
| Error tracking | Sentry (app and server) | AR-16 |
| Load testing | k6 | AR-17 |

Any other tool named in this PRD (for example a date library or a password-hashing library) is an [ASSUMPTION] and is flagged where it appears. Provider capabilities and limits remain [UNVERIFIED] until confirmed in Phase P0.

## **1.3 Scope boundaries**

* **In scope:** everything in the table above, the nine backend system-design topics (pooling, replication, sharding, caching, rate limiting, queues, idempotency, observability, load testing), and all Task A deliverables.  
* **Out of scope:** Task B, store publishing, iOS builds, free trials, automatic refunds, open shift giveaways. (Note: whether swaps are structured as one-way takeovers or two-way trades is left explicitly unresolved under [OPEN-Q] OQ-08). See 3.3.

# **2\. Problem Statement**

## **2.1 The user problem (framing from the assessment brief, not user research)**

Small teams build rotas in spreadsheets and group chats. This causes four recurring failures.

23. **Schedule drift.** A shift changes in a chat. Half the team never sees it.  
24. **Swap chaos.** Staff trade shifts by message. Managers learn about it late or never. Two people can claim the same shift.  
25. **Silent changes.** A staff member cannot tell what changed, when, or who changed it.  
26. **Notification noise.** A message at 2am about a swap for next week wakes someone up.

## **2.2 The business problem**

A schedule tool for a team has to charge fairly as the team grows and shrinks. Teams add a hire mid-month. Charging a full month for a partial month loses customers. Failing to charge for added seats loses revenue. Rota needs per-seat pricing with fair proration that the server calculates and the ledger proves.

## **2.3 The engineering problem**

The assessment treats Rota as a test of **depth**: authentication, money, notifications, and data that stays correct. The product must therefore hold up under these conditions.

| Condition | What must stay true |
| :---- | :---- |
| A user taps "Pay" twice or the network drops | The team is charged once |
| The provider sends the same webhook three times | The ledger gains one entry |
| A Staff user calls the delete endpoint directly | The server refuses |
| A user guesses another team's IDs | The server shows nothing |
| New activity arrives while a user scrolls | No item is repeated or skipped |
| A user sets quiet hours on one device | The server obeys them for every device |
| A user is offline | They still see their upcoming shifts, with an honest "last updated" time |

# **3\. Goals and Non-Goals**

## **3.1 Goals**

| ID | Goal | Measure (detail in section 15\) |
| :---- | :---- | :---- |
| G-1 | Every mandatory assessment requirement is implemented and traceable to a test or evidence | 100% of AR-xx rows have a passing test or a stored artifact |
| G-2 | Authorization is enforced on the server for every role and every team route | 0 failures in the permission and isolation suites |
| G-3 | Money is correct and auditable | At least 13 proration cases (T-PRO-01 to T-PRO-13) pass. T-PRO-14 to T-PRO-19 are guard tests. Duplicate webhooks create 0 extra ledger rows. Subscription state rebuilds from the ledger. |
| G-4 | The activity feed is correct and fast at volume | Cursor pagination test passes with identical timestamps. Query under 50 ms after indexing at 10,000+ rows. |
| G-5 | Staff always see their upcoming shifts | Offline render works with a visible last-updated time |
| G-6 | Notifications respect user settings server-side | Quiet-hours test suite passes, including a time-zone and DST case |
| G-7 | The backend demonstrates the system-design standard | Pooling, read/write routing, caching, two-database sharding simulation, and a 200-user load test with before/after numbers |
| G-8 | The deliverables can be reviewed in under 10 minutes | Repo, build link, backend URL, docs, video, all linked in SUBMISSION.md |

## **3.2 Success criteria summary**

Success means a reviewer can install the Android build, create a team, pay in test mode, invite a second person, publish a shift, run a swap through three approvals, receive a push notification, go offline and still see shifts, and read the evidence for every claim above.

## **3.3 Non-goals**

| Non-goal | Why |
| :---- | :---- |
| Task B app | Separate assignment |
| Open shift giveaways (broadcast to all) | [PROPOSED] out of scope for v1 (whether swaps are one-way takeover or two-way trade is unresolved under [OPEN-Q] OQ-08) |
| Free trial, automatic refunds | \[PROPOSED\] policy for v1 |
| Ownership transfer, multiple owners | \[ASSUMPTION\] keeps RBAC simple |
| Recurring shifts, shift templates, availability submission, time clock, payroll | Not in the assessment |
| In-app chat | Not in the assessment |
| iOS build, App Store or Play Store publishing | The assessment says Android is enough and publishing is not required |
| Languages other than English | \[PROPOSED\] English first; the language setting stays extensible |
| Admin web dashboard | Not in the assessment |
| Offline writes (creating or editing shifts offline) | Assessment requires offline *viewing* only |
| Email verification for password sign-up | In-scope for Phase 3 via FR-005a (MagicLinkToken reuse; restrictions on unverified accounts tracked under OQ-AUTH-02) |
| Production-scale sharding | Only the two-database simulation is required (see 7.8) |

# **4\. User Personas**

## **4.1 Personas**

|  | Owner | Manager | Staff |
| :---- | :---- | :---- | :---- |
| **Example** | Ngozi runs a 12-person café | Tunde manages the evening shift | Kemi is a part-time barista |
| **Goal** | Keep the team scheduled and billing under control | Publish and adjust shifts quickly, settle swaps | Know exactly when she works and swap when life happens |
| **Pain** | Pays for seats she does not use; cannot see what changed | Hears about swaps in chat, after the fact | Misses a schedule change; gets pinged at night |
| **Needs from Rota** | Billing, seats, invites, full control | Shift editing, swap decisions | Clear calendar, simple swap request, notification control |
| **Device habit** | Phone, sometimes tablet | Phone during shifts | Phone, often with weak signal |

## **4.2 Permission matrix**

The server enforces every row. Hiding a button is not enforcement (AR-43).

Y allowed, N refused (HTTP 403), Self only for the caller's own record, Party only if the caller is the named party. A user who is not a member of the team receives 404 for every team route (see FR-033).

| Action | Owner | Manager | Staff | Label |
| :---- | :---- | :---- | :---- | :---- |
| Create a team (caller becomes Owner) | Y | Y | Y | \[ASSUMPTION\] any signed-in user |
| View roster | Y | Y | Y | \[ASSUMPTION\] |
| Invite members (email or link), revoke invite | Y | N | N | \[ASSUMPTION\] assessment says "an owner invites" |
| Change a member's role (Staff or Manager) | Y | N | N | \[ASSUMPTION\] |
| Remove a member | Y | N | N | \[ASSUMPTION\] |
| View all team shifts (calendar) | Y | Y | Y | \[ASSUMPTION\] |
| Create shift | Y | Y | N | AR-19 |
| Edit shift | Y | Y | N | AR-19 |
| Delete shift | Y | Y | **N** | \[ASSUMPTION\] for Manager; Staff refusal is AR-43 |
| View activity feed | Y | Y | Y | \[ASSUMPTION\] team-wide feed |
| Request a swap for own shift | Y | Y | Y | \[ASSUMPTION\] any member with a future shift |
| Accept or decline a swap sent to me | Party | Party | Party | \[PROPOSED\] |
| Cancel my own swap request | Party | Party | Party | \[ASSUMPTION\] |
| Approve or reject a swap | Y | Y | N | AR-21; approver must not be the requester or the target (\[ASSUMPTION\]) |
| View subscription, ledger, plans | Y | N | N | \[ASSUMPTION\] |
| Choose plan, checkout, change seats, cancel | Y | N | N | AR-22 ("Owner manages billing") |
| Edit own settings, devices, password | Self | Self | Self | AR-24 |
| Log out of all devices | Self | Self | Self | AR-40 |

## **4.3 Key user journeys**

| ID | Journey | Steps (summary) |
| :---- | :---- | :---- |
| J-1 | Owner onboarding | Sign up, create team, choose plan, pay in test checkout, see team become active |
| J-2 | Invite by email | Owner enters email and role, invitee taps email link, app opens on the invite, invitee signs up, lands in the right team |
| J-3 | Invite by link | Owner generates link, shares it, one person opens it and joins |
| J-4 | Publish a shift | Manager picks assignee and time, saves, assignee gets a push, feed shows the entry |
| J-5 | Swap | Staff picks a shift and a colleague, colleague accepts, manager approves, shift moves, everyone is notified |
| J-6 | Offline check | Staff opens the app in a tunnel, sees upcoming shifts with "Updated 3h ago" |
| J-7 | Seat change mid-month | Owner adds three seats, sees a server-computed quote, pays, seats become available |
| J-8 | Failed renewal | Renewal fails, Owner is notified, grace period runs, access is restricted if unpaid |
| J-9 | Quiet hours | Staff sets quiet hours on phone; a non-urgent swap notification waits until morning on every device |
| J-10 | Lost device | User logs out of all devices; stolen refresh tokens stop working |

# **5\. Functional Requirements**

Each feature below lists purpose, user flow, requirements (with unique FR-xxx IDs), failure states, dependencies, and measurable acceptance criteria. The Source column gives the AR-xx or BR-xx ID for requirements that come from the assessment or the task brief (BR-xx).

## **5.1 Authentication**

**Purpose.** Let people create accounts with any valid email and password or Continue with Google, verify their email address, recover access securely via password reset, and maintain authenticated sessions on several devices without leaking tokens, credentials, or account existence.

**User flow.**

27. **New user registration:** 
    - A user can register using **any valid email address** (not restricted to Gmail) and a password, or select **Continue with Google**.
    - The registration form requires **Full name**, **Email address**, **Password**, and **Confirm password**.
    - The **Confirm password** field allows the user to re-enter their password to catch mismatches before submission. Password confirmation is strictly client/API form-validation; it is never stored as a separate database field or credential.
    - Upon submission, the server validates fields with Zod, hashes the password with Argon2id, generates an email verification token, and enqueues a verification email via the BullMQ `emails` queue.
    - If the user arrived with an invite link token, the invite context is preserved throughout registration.
28. **Continue with Google (OAuth):**
    - Users can authenticate with Google as a distinct option.
    - The mobile client presents Google Sign-In, obtaining a Google ID token.
    - The server verifies the Google ID token cryptographically, extracts user identity (`sub`, `email`, `displayName`, `email_verified`).
    - Handles successful authentication, user cancellation, provider network/handshake errors, and secure account linking: an existing password account is **never** automatically linked to a Google account solely because an email address matches, unless identity-provider verification and explicit user-consented account-linking rules permit it.
29. **Email verification:**
    - On registration, a verification link containing a secure, single-use, expiring token is delivered to the user's email address via the background `emails` queue.
    - Tapping the verification link calls the server verification endpoint, marking `emailVerifiedAt = now()` on the `User` record in the directory database.
    - Users can request a new verification link via a resend endpoint. Expired, already-used, or invalid tokens return a clear error.
    - Restrictions on unverified accounts (e.g. whether unverified accounts can create teams or accept invites immediately or remain in a pending-verification state) remain an unresolved decision recorded as an open question (`OQ-AUTH-02`).
30. **Returning user login:**
    - Log in with email and password or Continue with Google.
    - The server validates credentials, enforces sliding-window rate limiting in Redis, and creates an authenticated session.
    - Success returns a short-lived access token (15 min), a rotating refresh token (30 days absolute), and the user's profile.
    - Failure returns generic `401 INVALID_CREDENTIALS` without revealing whether the email address exists in the directory database.
31. **Forgot Password and Password Reset:**
    - The login screen includes a visible **"Forgot password?"** link.
    - The user enters their email address on the password recovery screen.
    - The server always returns a safe, generic `202 ACCEPTED` confirmation response regardless of whether the email address is registered, preventing email enumeration.
    - If the account exists, the server generates a cryptographically secure 256-bit random reset token, stores its SHA-256 hash in `PasswordResetToken` (valid for 30 minutes, single-use, invalidating any earlier unused reset tokens for that user), and enqueues a reset email via BullMQ.
    - If a Google-only account (without a password hash) requests a password reset, the server returns the identical generic 202 response to the client; the background job dispatches an email explaining that the account authenticates via Google Sign-In, without silently creating a password credential.
    - The emailed link deep-links to the reset screen (`rota://reset-password/<token>`).
    - The user enters a new password and re-enters it in **Confirm new password**. The client validates matching before submission; the server validates matching and password policy (10 to 128 characters).
    - Submitting a valid token updates `passwordHash` (hashed with Argon2id), marks the reset token as used, sets `emailVerifiedAt`, revokes all active refresh token families for the user, and increments `authEpoch` to immediately invalidate all outstanding JWT access tokens.
    - Submitting an expired, invalid, already-used, or revoked token returns `400 TOKEN_INVALID`.
    - Following successful reset, a success confirmation is displayed with a direct navigation path back to login.
32. **Session lifecycle & Logout:**
    - Access tokens expire after 15 minutes; the client refreshes silently using the refresh token with a single in-flight mutex.
    - Log out revokes the current refresh token family, clears push device tokens, and wipes tokens from `expo-secure-store`.
    - Log out of all devices revokes all refresh token families, removes all push tokens, and increments `authEpoch`.

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-001 | Sign up with any valid email address, password, and display name. Form validation requires Full name, Email, Password, and Confirm password. Confirm password is used for form matching validation only and must not be stored separately. Server validates payload with Zod. | [ASSIGNMENT] | AR-18, AR-37 |
| FR-002 | Password length 10 to 128 characters. Server hashes with Argon2id with salt. Plaintext passwords and Confirm passwords are never logged or stored. Password complexity rules beyond length/Argon2id are tracked as an open question (`OQ-AUTH-01`). | [ASSUMPTION] | none |
| FR-003 | Emails are trimmed and lower-cased before storage and lookup. Emails are unique across the global directory. | [ASSUMPTION] | none |
| FR-004 | Log in with email and password. Success returns an access token (15 min), a refresh token (30 days absolute), and the user's profile. Failed login returns generic `401 INVALID_CREDENTIALS` without leaking account existence. | [ASSIGNMENT] | AR-18, AR-39 |
| FR-005 | Continue with Google authentication is provided as a separate sign-in method (`POST /v1/auth/google`). Server cryptographically validates Google ID token. Handles successful sign-in, user cancellation, provider errors, and secure account linking: accounts are never automatically linked solely on matching email address unless IDP verification and account-linking rules explicitly permit it. | [ASSIGNMENT] | AR-37 |
| FR-005a| Email verification: Upon registration, a verification link with a secure, expiring token is enqueued via BullMQ `emails` queue. Tokens are stored in the directory `MagicLinkToken` table (distinguished via `ev_` prefix, 24-hour expiration, and single-use `usedAt` marking). Calling `POST /v1/auth/verify-email/confirm` marks `emailVerifiedAt` in the directory database without issuing sessions. `POST /v1/auth/verify-email/request` allows resending verification. Restrictions on unverified accounts are tracked under open question `OQ-AUTH-02`. | [ASSIGNMENT] | AR-18 |
| FR-006 | The app stores access and refresh tokens exclusively in `expo-secure-store`. `AsyncStorage` must never hold auth tokens. | [ASSIGNMENT] | AR-38 |
| FR-007 | Access token is a signed JWT with claims `sub`, `sid` (token family), `epoch`, `iat`, `exp` (HS256, secret ≥ 32 random bytes). | [ASSUMPTION] | AR-39 |
| FR-008 | Refresh token rotates: each use returns a new refresh token and marks the previous one used. Reuse outside the 10s leeway returns `401 REFRESH_REUSED`, revokes the whole token family, and logs a security event. | [ASSIGNMENT] | AR-39 |
| FR-008a| A used refresh token presented again within 10 seconds from the same `deviceId`, while its successor is unused, receives a replacement token. The successor is revoked; family remains valid. Any other reuse revokes the family. | [ASSUMPTION] | AR-39 |
| FR-009 | The client refreshes with a single in-flight request mutex to prevent concurrent refresh races from triggering family revocation. | [ASSUMPTION] | AR-39 |
| FR-010 | Log out revokes the current token family, unregisters the device push token, and purges `expo-secure-store`. | [ASSIGNMENT] | AR-18 |
| FR-011 | Log out of all devices revokes all refresh token families for the user, increments `authEpoch` (rejecting older access tokens on subsequent requests), and clears push device registrations. | [ASSIGNMENT] | AR-40 |
| FR-012 | Password reset request (`POST /v1/auth/password-reset/request`) accepts an email address and always returns generic `202 ACCEPTED` for both registered and unregistered emails to prevent email enumeration. | [ASSUMPTION] | AR-42 |
| FR-013 | Password reset token: 256-bit cryptographically secure random value, stored as SHA-256 hash in `PasswordResetToken`, single-use, expires in 30 minutes. A new request invalidates earlier unused tokens for that user. Rate limited per IP and email. | [ASSIGNMENT] | AR-42 |
| FR-014 | Confirming a password reset (`POST /v1/auth/password-reset/confirm`) requires token, new password, and confirm new password (validated to match and satisfy password policy). On success, hashes new password with Argon2id, marks token used, sets `emailVerifiedAt`, revokes all refresh token families, and increments `authEpoch`. Google-only accounts attempting recovery do not receive a silently created password. | [ASSUMPTION] | AR-42 |
| FR-015 | Sign-up with an already registered email returns generic `409 EMAIL_UNAVAILABLE`, protected by strict Redis sliding-window rate limits. | [ASSUMPTION] | none |
| FR-016 | Auth endpoints are strictly rate limited in Redis per IP and per email/account (sliding-window limits detailed in Section 8.4). | [ASSIGNMENT] | AR-13, AR-45 |
| FR-017 | Invitation retention and server validation: Users arriving through an invitation link retain its token context throughout registration or login. After authentication, the server validates the invitation and accepts it only if the authenticated identity matches the invited identity (email match for email invites, or valid unexpired token for link invites). | [ASSIGNMENT] | AR-41 |

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| Wrong password or unknown email | 401 INVALID_CREDENTIALS, identical timing-safe response for unknown email |
| Password and Confirm Password mismatch | Form-level validation blocks submission; API rejects with 400 BAD_REQUEST |
| Password policy violation (< 10 chars, > 128 chars) | 400 BAD_REQUEST with field error detail |
| Email already registered | 409 EMAIL_UNAVAILABLE with generic message |
| Rate limit exceeded | 429 TOO_MANY_REQUESTS with Retry-After header |
| Access token expired | 401 TOKEN_EXPIRED; app refreshes once using mutex, retries original call |
| Refresh token reused outside grace | 401 REFRESH_REUSED; family revoked; app logs security event and signs out |
| Reset or verification token invalid, expired, or used | 400 TOKEN_INVALID without distinguishing cause |
| Email provider unreachable | Job enqueued with exponential backoff and DLQ; client receives normal 202/201 response |
| Google authentication cancelled or failed | Client displays cancellation or provider error banner without creating partial account |
| Google account linking conflict | 409 ACCOUNT_LINK_REQUIRED; automatic linking on email match without verification is blocked |

**Dependencies.** Directory tables `User`, `RefreshToken`, `PasswordResetToken`, `MagicLinkToken`, `Device`. Redis for rate limits and `authEpoch` cache. BullMQ `emails` queue for verification and reset emails. Deep links `rota://verify-email/<token>` and `rota://reset-password/<token>`.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-AUTH-1 | Replaying a used refresh token outside 10s leeway returns 401 REFRESH_REUSED and the whole token family is revoked. Tested. |
| AC-AUTH-2 | After log out of all devices, an access token issued before the call is rejected within one request due to authEpoch mismatch. Tested. |
| AC-AUTH-3 | A password reset token works exactly once. A second attempt returns 400 TOKEN_INVALID. A token older than 30 minutes returns 400. Tested. |
| AC-AUTH-4 | A static code scan confirms zero token read or write operations through AsyncStorage. |
| AC-AUTH-5 | 11 login attempts from one IP inside 15 minutes: the 11th returns 429. Tested. |
| AC-AUTH-6 | Registration form enforces matching Password and Confirm Password; Confirm Password is not persisted to the database. Tested. |
| AC-AUTH-7 | Password reset request returns identical generic 202 for registered and non-existent emails. Tested. |
| AC-AUTH-8 | Google OAuth sign-in securely validates token and refuses automatic account linking on unverified email match. Tested. |

## **5.2 Team management and invitations**

**Purpose.** Provide post-authentication onboarding for users without a team, allow Owners to create and manage teams, issue and accept invitations with identity validation, and keep seat limits strictly enforced on the server.

**User flow.**

32. **Post-authentication onboarding gate:**
    - After successful registration or login, if the authenticated user has no existing team membership, they are presented with two primary actions:
      1. **Create a team**
      2. **Join with an invitation**
    - If the user authenticated via an invite link, the onboarding gate is bypassed: the invite context is validated immediately on the server, and upon acceptance the user is placed into that team.
33. **Creating a team:**
    - The authenticated user enters a team name (2 to 60 characters).
    - The server creates the team and assigns the creator the **Owner** role.
    - **Initial Owner membership invariant:** A team must never be left without its initial Owner membership. On the tenant shard, the `Team` and initial `Membership` (role `OWNER`) are created within a single atomic database transaction.
    - The server then writes the directory `UserTeam` pointer. Cross-database consistency between the tenant shard and global directory is handled via sequenced writes and idempotent reconciliation.
34. **Inviting staff (Owner only):**
    - The Owner opens "Invite", selects the role (**Manager** or **Staff**), and either enters an email address or generates a shareable link.
    - Server verifies remaining seat capacity before creating the invite: active members plus pending invites must be below the plan's seat limit.
35. **Accepting an invitation:**
    - The invitee opens the invite deep link (`rota://invite/<token>`).
    - If unauthenticated, the user registers or logs in; the invite token context is preserved throughout authentication.
    - Once authenticated, the server validates the invitation token. For email-targeted invites, the server accepts the invitation **only if the authenticated user's email matches the invited email**.
    - Acceptance re-checks seat capacity under a transaction locking the subscription row, creates the `Membership` (Manager or Staff) on the tenant shard, and writes the `UserTeam` directory pointer.

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-018 | Create team with a name of 2 to 60 characters. The creator becomes the Owner. To prevent an orphaned team without an Owner, `Team` and initial `Membership` (`role: OWNER`) are created atomically inside a single database transaction on the tenant shard. | [ASSIGNMENT] | AR-18 |
| FR-018a| Cross-database consistency on team creation: Because `Team` and `Membership` reside on the tenant shard (`hash(teamId) % 2`) while `UserTeam` resides on the global directory database, an ordinary ACID transaction cannot span both databases. Creation is sequenced: shard atomic transaction first, followed by an idempotent write to `UserTeam` on the directory database with automated retry/reconciliation. | [ASSIGNMENT] | AR-69, NFR-019 |
| FR-019 | A new team starts in subscription state `NO_SUBSCRIPTION` (see FR-101 and `OQ-07`); its seat limit is zero until billing activates a plan. | [ASSUMPTION] | none |
| FR-020 | Established role taxonomy consists strictly of `Owner`, `Manager`, and `Staff`. Server-side authorization guards enforce role permissions on every request. Note: Multiple-team membership, last-used-team persistence, automatic routing to a previously used team, and team-switching functionality are explicitly **not** added as requirements. | [ASSIGNMENT] | AR-19 |
| FR-021 | Only the Owner creates invites. Each invite specifies an established role (`Manager` or `Staff`). | [ASSUMPTION] | AR-18 |
| FR-022 | Email invite: Server stores the invite on the tenant shard; a BullMQ job emails a link. Accepting requires the authenticated user's email to match the invite's email (`403 INVITE_EMAIL_MISMATCH` if mismatched) and marks `emailVerifiedAt`. | [ASSIGNMENT] | AR-18, AR-41 |
| FR-023 | Link invite: Owner generates a single-use shareable link. A link invite reserves one seat and has no pre-assigned email address. | [ASSUMPTION] | AR-18 |
| FR-024 | Invite tokens are 256-bit random values prefixed with `<teamId>.<secret>` for shard routing. Only the SHA-256 hash of the secret is stored. Invites expire after 7 days. | [ASSUMPTION] | AR-41 |
| FR-025 | Seat check on invite creation: Active members plus pending invites must be strictly less than the subscription seat limit. If capacity is exhausted, the server rejects with `409 SEAT_LIMIT_REACHED`. | [ASSIGNMENT] | AR-55 |
| FR-026 | Seat check on invite acceptance: Acceptance re-checks seat capacity inside a database transaction on the shard that locks the subscription row. Accepting an already-accepted invite by the same user returns the existing membership. | [ASSIGNMENT] | AR-55 |
| FR-027 | Invite link retention: Deep link preserves invite token through registration or login. Server validates the invite and assigns the user to the correct team and role upon authentication. | [ASSIGNMENT] | AR-41 |
| FR-028 | Revoking or expiring an invite frees its reserved seat immediately. | [ASSUMPTION] | AR-55 |
| FR-029 | The Owner can change a member's role between `Staff` and `Manager`. The `Owner` role cannot be reassigned or transferred. | [ASSUMPTION] | AR-19 |
| FR-030 | The Owner can remove a member. Removal is refused if the member has upcoming shifts (`409 MEMBER_HAS_UPCOMING_SHIFTS`). Removal cancels the member's pending swaps and frees a seat. | [ASSUMPTION] | none |
| FR-031 | Invite creation, preview, and acceptance are rate limited in Redis (limits in 8.4). | [ASSIGNMENT] | AR-45 |
| FR-032 | Roster endpoint returns members with role and display name. Cached in Redis and invalidated on membership change. | [ASSIGNMENT] | AR-70 |

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| User without a team authenticates | Directed to Onboarding Gate ("Create a team" or "Join with an invitation") |
| Starter team with 5 members invites a 6th | 409 SEAT_LIMIT_REACHED |
| Two invite creations race for the last seat | Exactly one succeeds; the other gets 409 SEAT_LIMIT_REACHED |
| Invite expired, revoked, or already used | 410 INVITE_UNAVAILABLE |
| Email mismatch on email invite acceptance | 403 INVITE_EMAIL_MISMATCH |
| Team is restricted (pre-payment OQ-07 or grace expiry) | Invite creation returns 402 TEAM_RESTRICTED |
| Directory write fails after shard team creation | Retry worker reconciles UserTeam directory record; shard transaction guarantees Owner membership |

**Dependencies.** `Team`, `Membership`, `Invite`, `Subscription` on tenant shard. `UserTeam`, `User` on directory database. Redis roster cache and rate limits. BullMQ `emails` queue. Deep link `rota://invite/<token>`.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-TEAM-1 | On Starter with 5 seats used, POST invites returns 409 SEAT_LIMIT_REACHED. Tested. |
| AC-TEAM-2 | 10 parallel invite creations with one free seat produce exactly one invite; all others receive 409 SEAT_LIMIT_REACHED. Tested. |
| AC-TEAM-3 | An invite link opened on a device with the app installed shows the invited team's name within 3 seconds. Demonstrated in the demo video. |
| AC-TEAM-4 | After accepting an invite, the user's active membership equals the invited team and role. Tested. |
| AC-TEAM-5 | Team creation atomically creates the Team and Owner Membership on the tenant shard, preventing orphaned teams. Tested. |
| AC-TEAM-6 | Accepting an email invite with a different authenticated email address returns 403 INVITE_EMAIL_MISMATCH. Tested. |

## **5.3 Role-based access control**

**Purpose.** Make the server the only authority on who can do what, and make teams invisible to each other.

**User flow.** There is no separate screen. Every request passes through the same chain: authenticate, resolve membership for the team in the path, check the role against a central policy, then run a query scoped by team ID.

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-033 | A request for a team the caller is not a member of returns 404 NOT\_FOUND, not 403, so team existence does not leak. | \[ASSUMPTION\] | AR-44 |
| FR-034 | A member with an insufficient role receives 403 FORBIDDEN. | \[ASSIGNMENT\] | AR-43 |
| FR-035 | A single policy map (action \-\> allowed roles) is the only place permissions are defined. Handlers call it. | \[ASSUMPTION\] | AR-43 |
| FR-036 | Every database query on team data includes the team ID taken from the verified path, never from the request body. Object IDs from another team return 404\. | \[ASSIGNMENT\] | AR-44 |
| FR-037 | Role changes take effect on the next request. Roles are not cached beyond a single request. | \[ASSUMPTION\] | AR-43 |
| FR-038 | The mobile app hides actions a role cannot use, but the server rejects them regardless. | \[ASSIGNMENT\] | AR-43 |
| FR-039 | Team isolation uses application-level team-ID scoping in a repository layer. PostgreSQL row-level security is \[OPTIONAL\] defense in depth. | \[ASSIGNMENT\] allows either | AR-44 |
| FR-040 | Sharding does not weaken isolation. The shard is chosen from the team ID, and the repository still filters by team ID inside the shard. | \[ASSUMPTION\] | AR-44, AR-69 |

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| Staff calls DELETE .../shifts/:id with Postman | 403 FORBIDDEN; shift unchanged; attempt logged |
| User A calls a shift ID that belongs to Team B | 404 |
| Valid token, malformed team ID | 400 VALIDATION\_ERROR |

**Dependencies.** Membership, policy module, repository layer, shard router.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-RBAC-1 | Staff DELETE shift returns 403 and the shift still exists (test T-PERM-01). |
| AC-RBAC-2 | A table-driven test iterates every (action, role) pair in the policy map and asserts allow or deny. T-PERM-01 to T-PERM-16 are named spot checks; T-PERM-17 covers the complete matrix. |
| AC-RBAC-3 | A cross-team read, update, and delete of a shift, swap, invite, subscription, and activity record all return 404 (T-ISO-01 to T-ISO-10). |
| AC-RBAC-4 | A route inventory test fails the build if any /v1/teams/:teamId/\* route lacks the membership guard. |

## **5.4 Shift scheduling and calendar**

**Purpose.** Give Owners and Managers a reliable way to publish shifts and give everyone a clear calendar.

**User flow.**

36. Manager opens the Schedule tab and sees the week or month calendar.  
37. Manager taps a day, picks an assignee, start, end, optional title and notes, saves.  
38. The shift appears for everyone. The assignee receives a push. The activity feed records it.  
39. Manager edits or deletes a shift. Affected people are notified. Pending swaps on that shift are cancelled.

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-041 | Create shift fields: assignee (active member), startsAt, endsAt (UTC), optional title (60 characters), optional notes (500 characters). | \[ASSUMPTION\] fields | AR-20 |
| FR-042 | Creating a shift publishes it. There is no draft state. | \[ASSUMPTION\] | AR-20 |
| FR-043 | endsAt must be after startsAt. Maximum length 24 hours. A new shift cannot start in the past. | \[ASSUMPTION\] | none |
| FR-044 | The server blocks overlapping shifts for one assignee in one team with a database constraint. Violation returns 409 SHIFT\_OVERLAP. | \[ASSUMPTION\] | none |
| FR-045 | Editing a shift uses a version check. A stale version returns 409 STALE\_VERSION. | \[ASSUMPTION\] | none |
| FR-046 | Deleting a shift is a soft delete (deletedAt). Activity records stay. | \[ASSUMPTION\] | none |
| FR-047 | Create, edit, and delete require Owner or Manager. | \[ASSIGNMENT\] | AR-19 |
| FR-048 | Every shift change writes an activity record in the same database transaction. | \[ASSUMPTION\] | AR-20 |
| FR-049 | Calendar endpoint takes from and to (maximum window 42 days) and returns all team shifts in the window. | \[ASSUMPTION\] | AR-20 |
| FR-050 | The app shows week and month views. A "My shifts" filter shows only the caller's shifts. Calendar widget choice is an \[ASSUMPTION\] (react-native-calendars). | \[ASSUMPTION\] | AR-20 |
| FR-051 | Times are stored in UTC and displayed in the user's saved time zone. | \[ASSUMPTION\] | AR-24 |
| FR-052 | Calendar windows are cached in Redis with a TTL and explicit invalidation on every shift change (7.7). | \[ASSIGNMENT\] | AR-70 |
| FR-053 | The "upcoming shifts" endpoint returns the caller's shifts with endsAt \>= now, ordered by start, at most 100 over the next 60 days, plus the server time. | \[ASSUMPTION\] | AR-25 |

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| Overlapping shift | 409 SHIFT\_OVERLAP with the conflicting shift ID |
| Assignee not in team | 422 ASSIGNEE\_NOT\_MEMBER |
| Edit after another manager edited | 409 STALE\_VERSION; app reloads the shift |
| Team restricted | 402 TEAM\_RESTRICTED |
| Calendar fetch fails | Error state with retry; cached data stays visible if present |

**Dependencies.** Shift, ActivityRecord, Membership, Redis calendar cache, notifications queue.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-SHIFT-1 | Two overlapping shifts for one assignee cannot both be saved, even under 10 parallel requests (T-SHIFT-02). |
| AC-SHIFT-2 | After a shift edit, the next calendar read shows the change (no stale cache) (T-CACHE-02). |
| AC-SHIFT-3 | Creating a shift creates exactly one activity record, or neither if the shift insert fails (T-SHIFT-04). |
| AC-SHIFT-4 | A shift stored as 2026-11-02T08:00:00Z shows as 09:00 for a user in Africa/Lagos (T-SHIFT-05). |

## **5.5 Activity feed**

**Known limit:** a row that commits late can appear after a page was fetched, even when its timestamp sorts before the cursor. Pull-to-refresh and foreground refetch repair the visible feed. The acceptance claim applies to a settled dataset.

**Purpose.** Show what changed, when, and by whom, without repeats or gaps, even while the feed changes.

**User flow.**

40. User opens the Activity tab. A loading skeleton shows. The newest 20 items appear.  
41. The user scrolls. Near the end of the list the next page loads.  
42. The user pulls down to refresh. The list resets to the newest page.  
43. At the last item the list shows "You're all caught up".

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-054 | Activity types: shift created, updated, deleted; swap requested, accepted, declined, approved, rejected, cancelled, expired. | \[ASSIGNMENT\] | AR-20 |
| FR-055 | The feed uses server-side cursor pagination on (createdAt, id). | \[ASSIGNMENT\] | AR-26 |
| FR-056 | Order is createdAt DESC, id DESC. The id breaks ties between equal timestamps. | \[ASSIGNMENT\] | AR-26 |
| FR-057 | The cursor is an opaque base64url string of {v, t, id}. The server validates it with Zod. A bad cursor returns 400 INVALID\_CURSOR. | \[ASSUMPTION\] | AR-26 |
| FR-058 | createdAt is stored with millisecond precision so the cursor round-trips exactly through JavaScript dates. | \[ASSUMPTION\] | AR-26 |
| FR-059 | Page size defaults to 20 and has a maximum of 50\. The server fetches limit \+ 1 rows to know if more exist. | \[ASSUMPTION\] | AR-26 |
| FR-060 | A composite index (teamId, createdAt DESC, id DESC) supports the query. | \[ASSIGNMENT\] | AR-27 |
| FR-061 | Evidence includes EXPLAIN ANALYZE output before and after the index on 10,000+ rows. | \[ASSIGNMENT\] | AR-27 |
| FR-062 | A seed script creates at least 10,000 activity records for the demo and load-test team. | \[ASSIGNMENT\] | AR-31 |
| FR-063 | The app uses infinite scroll with FlashList and pull to refresh. | \[ASSIGNMENT\] | AR-28 |
| FR-064 | The app shows loading, empty, end-of-list, and error states (details below). | \[ASSIGNMENT\] | AR-29 |
| FR-065 | The app prevents duplicate page requests during fast scrolling (details below). | \[ASSIGNMENT\] | AR-30 |
| FR-066 | The feed is visible to all team members. | \[ASSUMPTION\] | AR-20 |
| FR-067 | Activity records are immutable and are created in the same transaction as the change they describe. | \[ASSUMPTION\] | AR-20 |
| FR-068 | The first page of the feed is cached for a short TTL and invalidated when a new record is written (7.7). | \[ASSUMPTION\] | AR-71 |

**Why cursor pagination beats offset for a changing feed.** Offset says "skip 20, take 20". If three new items arrive at the top while the user reads page 1, every item shifts down by three. Page 2 then repeats three items. When rows are deleted, items are skipped. A cursor says "give me 20 items older than this one". New items at the top do not move that position. The database also does less work: offset must read and discard all skipped rows, while the cursor jumps straight to the index position. The test suite includes a case that inserts rows between page requests and proves offset duplicates while the cursor does not (T-FEED-04).

**UI states.**

| State | Behavior |
| :---- | :---- |
| Initial loading | Skeleton rows |
| Empty | Illustration and "No activity yet" |
| Loading next page | Spinner in the list footer |
| End of list | Footer text "You're all caught up"; no further requests |
| First-page error | Full-screen error with Retry |
| Next-page error | Inline footer "Couldn't load more. Tap to retry"; list stays |
| Offline | Banner; cached pages stay visible if present (feed is not persisted across app restarts) |

**Duplicate-request prevention.**

44. onEndReached calls fetchNextPage only when hasNextPage && \!isFetchingNextPage.  
45. onEndReachedThreshold is set so the trigger fires once per approach to the end.  
46. TanStack Query deduplicates identical in-flight query keys.  
47. The client removes items with repeated IDs when merging pages.  
48. Pull to refresh trims cached pages to the first page, then refetches only that page.

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| Malformed or tampered cursor | 400 INVALID\_CURSOR |
| Cursor from another team | Server ignores the team in the cursor; the path team is used; no leak |
| Shard unreachable | 503 SHARD\_UNAVAILABLE for that team only |

**Dependencies.** ActivityRecord, index migration, seed script, FlashList, TanStack Query useInfiniteQuery.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-FEED-1 | Walking all pages of 10,000+ records returns each record exactly once with no gaps (T-FEED-01). |
| AC-FEED-2 | With 50 records sharing one timestamp, paging by 20 returns all 50 once (T-FEED-02). |
| AC-FEED-3 | Inserting 3 rows between page 1 and page 2 causes no repeats (T-FEED-04). |
| AC-FEED-4 | With the index, the feed query executes in under 50 ms on 10,000+ rows, and the plan shows an index scan (evidence file). |
| AC-FEED-5 | Fast scrolling to the end sends at most one request per page (mobile test T-FEED-07). |

## **5.6 Shift swaps**

**Purpose.** Let staff submit shift swap requests safely, with manager approval, and without double submissions.

**Swap shape and approval workflow.** The assessment requires that staff submit swap requests and Managers approve or reject them ([ASSIGNMENT] AR-21). However, the assessment does not define whether the exchange is a **one-way shift takeover** (giving a shift away) or a **two-way shift trade** (trading shift for shift). This PRD leaves the swap model explicitly unresolved ([OPEN-Q] OQ-08). For architectural and testing planning, this PRD specifies a **provisional working baseline** ([PROPOSED - PROVISIONAL BASELINE, UNRESOLVED]): a staff member asks a named colleague to take one of their shifts; the colleague accepts or declines; a manager approves or rejects. Only then does the shift change assignee. This baseline is provisional only and is neither an assessment requirement nor a confirmed owner decision.

**User flow.**

49. Requester opens one of their future shifts and taps "Request swap". The shift instantly shows "Swap requested" and the button disables.  
50. The colleague gets a push. They accept or decline.  
51. On accept, managers get a push. A manager approves or rejects.  
52. On approval, the shift moves to the colleague. Both get a push.

**State machine.**

| From | Event | To | Who may trigger | Notes |
| :---- | :---- | :---- | :---- | :---- |
| (none) | Request | PENDING_COLLEAGUE | Requester | Requester must be the shift's assignee |
| PENDING_COLLEAGUE | Accept | PENDING_MANAGER | Target colleague |  |
| PENDING_COLLEAGUE | Decline | DECLINED | Target colleague | Terminal |
| PENDING_COLLEAGUE | Cancel | CANCELLED | Requester | Terminal |
| PENDING_MANAGER | Approve | APPROVED | Owner or Manager (not requester, not target) | Shift assignee changes in the same transaction. Terminal. |
| PENDING_MANAGER | Reject | REJECTED | Owner or Manager (not requester, not target) | Terminal |
| PENDING_MANAGER | Cancel | CANCELLED | Requester | Terminal |
| PENDING_* | Shift edited, reassigned, or deleted | CANCELLED | System | Reason SHIFT_CHANGED |
| PENDING_* | Shift start time passes | EXPIRED | System sweeper | Terminal |

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-069 | Swap requests with manager approval are supported. | [ASSIGNMENT] | AR-21 |
| FR-070 | Provisional working baseline: the swap is structured as a one-way takeover with colleague accept or decline before manager approval. The model remains unresolved pending assessment confirmation. | [OPEN-Q] OQ-08, [PROPOSED - PROVISIONAL BASELINE] | none |
| FR-071 | The target must be an active member of the same team and not the requester. At request time, the server also checks that the target has no overlapping shift and returns 409 SHIFT\_OVERLAP; approval re-checks. | \[ASSUMPTION\] | none |
| FR-072 | The server rejects a request if an active swap already exists for the shift. A partial unique index enforces this. | \[ASSIGNMENT\] duplicate prevention | AR-21 |
| FR-073 | Swap requests carry an Idempotency-Key. A repeat of the same key returns the first result. | \[ASSIGNMENT\] | AR-21, AR-34 |
| FR-074 | The set of eligible approvers (Owners and Managers minus requester and target) must not be empty, otherwise 409 NO\_ELIGIBLE\_APPROVER. | \[ASSUMPTION\] | none |
| FR-075 | Approval runs in one transaction: status change, assignee change, activity records, overlap check for the target. If the target now overlaps another shift, the server returns 409 SHIFT\_OVERLAP. | \[ASSUMPTION\] | none |
| FR-076 | Status changes use a conditional update (WHERE status \= expected). Two simultaneous decisions cannot both win; the loser gets 409 INVALID\_STATE. | \[ASSUMPTION\] | none |
| FR-077 | Editing, reassigning, or deleting a shift cancels its active swap with reason SHIFT\_CHANGED and notifies the parties. | \[ASSUMPTION\] | none |
| FR-078 | A sweeper job marks swaps EXPIRED once the shift has started. The server also refuses decisions on shifts that have started. | \[ASSUMPTION\] | none |
| FR-079 | The app applies an optimistic update on "Request swap": the shift shows "Swap requested" and the button disables. On server error the label reverts and an error message shows. | \[ASSIGNMENT\] | AR-34 |
| FR-080 | Every transition writes an activity record and enqueues notifications. | \[ASSUMPTION\] | AR-20, AR-23 |
| FR-081 | Lists: "My swaps" (sent and received) for everyone; "To review" for Owner and Manager. | \[ASSUMPTION\] | none |
| FR-082 | Swap actions are refused while the team is restricted (billing). | \[ASSUMPTION\] | AR-56 |

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| Duplicate request (double tap, retry, second device) | Same result as the first, or 409 SWAP\_ALREADY\_PENDING |
| Colleague accepts after requester cancelled | 409 INVALID\_STATE |
| Manager approves after shift was edited | Swap is already CANCELLED; 409 INVALID\_STATE |
| Network fails during request | Optimistic label rolls back; retry reuses the same idempotency key |
| Target has an overlapping shift at approval time | 409 SHIFT\_OVERLAP; manager may reject |

**Dependencies.** SwapRequest, Shift, ActivityRecord, IdempotencyRecord, notifications queue, maintenance queue.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-SWAP-1 | 20 parallel identical requests with one idempotency key create one swap (T-SWAP-02). |
| AC-SWAP-2 | 20 parallel requests with different keys for the same shift create one swap and 19 conflicts (T-SWAP-03). |
| AC-SWAP-3 | Every allowed and disallowed state transition in the table has a test (T-SWAP-04 to T-SWAP-14). |
| AC-SWAP-4 | A simulated 500 on "Request swap" restores the previous UI state within 300 ms of the error (mobile test T-SWAP-15). |
| AC-SWAP-5 | A manager cannot approve their own request (T-SWAP-09). |

## **5.7 Subscriptions and seat-based billing**

**Purpose.** Charge teams fairly per seat, let them change plan and seats mid-cycle, and keep an auditable record of every cent.

**User flow.**

53. Owner opens Billing, picks a plan, and sees the price.  
54. The app opens Flutterwave's hosted checkout (Standard API v3, `POST /v3/payments`) in test mode. The Owner pays.  
55. The server marks the team active **only after server-side transaction verification (`GET /v3/transactions/{id}/verify`)**. Neither a client redirect nor a webhook claim alone activates subscriptions. The app polls until it sees "Active".  
56. Mid-cycle, the Owner adds seats or upgrades. The app shows a server-computed quote. The Owner confirms and pays the prorated amount.  
57. Downgrades are scheduled for the end of the period. Cancellation stops renewal but keeps access until the period ends.  
58. If a renewal fails, the Owner is notified, a grace period runs, and access becomes restricted if unpaid.

Plans, formulas, and lifecycle detail are in sections 7 (rules), 9 (business model), and 6 (pipelines).

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-083 | Plan prices (cents): Starter 2000, Team 5000, Business 12000. Seats included: 5, 15, 40. Extra seat: not available, 300, 200 per month. | [ASSIGNMENT] | AR-57 |
| FR-084 | Seat limit = included seats + purchased extra seats. Starter has no extra seats. | [ASSIGNMENT] | AR-55, AR-57 |
| FR-085 | Seats in use = active Managers and Staff + pending invites. The Owner is not counted (OWNER_COUNTS_AS_SEAT = false), pending owner confirmation in OQ-06. | [ASSUMPTION] see OQ-06 | AR-55 |
| FR-086 | The Team plan has no mandatory cap on extra seats. Any cap is a configuration value enforced server-side. | [PROPOSED] | AR-57 |
| FR-087 | The server computes every price and every proration. The client sends only plan and extra-seat counts. | [ASSIGNMENT] | AR-48 |
| FR-088 | A quote endpoint returns the exact prorated amount, credit, and breakdown before the Owner confirms. | [ASSUMPTION] | AR-48 |
| FR-089 | Payments go through Flutterwave's hosted checkout (Standard API v3) in test mode. | [ASSIGNMENT] | AR-05, AR-51 |
| FR-090 | The app never decides that a payment succeeded, and the server never activates or renews a subscription based solely on checkout redirect or webhook claims. The server must verify the transaction with Flutterwave (GET /v3/transactions/{id}/verify), confirming status is successful, tx_ref matches, currency matches, and amount matches expected cents exactly. | [ASSIGNMENT] | AR-51 |
| FR-091 | Upgrades and seat additions charge the prorated amount immediately. | [ASSIGNMENT] | AR-22, AR-48 |
| FR-092 | Plan downgrades take effect at the end of the current period. Nothing is charged or refunded when the downgrade is requested. | [ASSIGNMENT] | AR-58 |
| FR-093 | Removing seats is allowed if the new seat limit is at least seats in use. The unused portion becomes a credit applied to the next renewal. No cash refund. | [ASSUMPTION] | AR-22, AR-50 |
| FR-094 | A downgrade is refused if seats in use exceed the new plan's seat limit (409 SEAT_LIMIT_EXCEEDED). | [ASSUMPTION] | AR-55 |
| FR-094a | While a downgrade is scheduled, seat checks use the lower of the current limit and scheduled limit. At renewal, the server rechecks. If seats in use exceed the target limit, it cancels the scheduled change and notifies the Owner. | [ASSUMPTION] | AR-55 |
| FR-095 | Two or more changes in one period are supported. Each uses the state in effect at the time of the change. | [ASSIGNMENT] | AR-50 |
| FR-096 | Renewal charges the monthly total of the plan and extra seats in effect after pending changes, less any available credit. | [ASSUMPTION] | AR-22 |
| FR-097 | Cancellation sets "cancel at period end". Access continues until the period ends. Then the team becomes CANCELED (restricted). | [PROPOSED] | none |
| FR-098 | No free trial and no automatic refunds in v1. | [PROPOSED] | none |
| FR-099 | A failed renewal starts a grace period. At the end of the grace period access is restricted. The Owner is notified. | [ASSIGNMENT] for "a set number of days" | AR-56 |
| FR-100 | The grace period is 3 days. | [PROPOSED], from your task brief (BR-01). The assessment text says only "a set number of days". | BR-01 |
| FR-101 | Restricted mode is read-only for every role. The Owner can still reach billing and pay. | [ASSUMPTION] | AR-56 |
| FR-102 | Seat limits are enforced on the server at invite creation, invite acceptance, seat reduction, and downgrade. | [ASSIGNMENT] | AR-55 |
| FR-103 | Webhooks are signature-verified via the verif-hash header compared against the server secret hash in constant time, stored with composite event deduplication (event:data.id), ignored if duplicate, and processed in a background job. | [ASSIGNMENT] | AR-52 |
| FR-104 | Every payment request carries an idempotency key. Every payment attempt carries a unique providerReference (tx_ref) persisted in the database. | [ASSIGNMENT] | AR-53 |
| FR-105 | A ledger table records every charge, credit, and refund. Rows are never edited or deleted. Corrections are new rows. | [ASSIGNMENT] | AR-54 |
| FR-106 | Subscription state can be rebuilt from the ledger. | [ASSIGNMENT] | AR-54 |
| FR-107 | Subscription, payment status, credit balance, and webhook idempotency records are never cached. | [ASSIGNMENT] | AR-12 |
| FR-108 | The server checks that the Flutterwave verified amount matches the expected amount exactly. Underpayments (AMOUNT_MISMATCH_UNDERPAYMENT) are rejected and activate nothing. Overpayments (AMOUNT_MISMATCH_OVERPAYMENT) are rejected from automated activation, flagged, and held for manual review. No subscription is activated on an amount mismatch. | [ASSUMPTION] | AR-51 |
| FR-109 | Plan prices stay in USD cents. Account-specific test currency support and tokenized recurring charges remain unresolved until verified in Phase P0. | [OPEN-Q] OQ-02 | AR-57 |
| FR-110 | The billing screen shows plan, seats used and limit, status, next renewal date, scheduled changes, grace end (if any), and ledger history. | [ASSUMPTION] | AR-22 |

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| User taps Pay twice | One charge (idempotency key) |
| Response lost after payment | Retry returns the stored result; no second charge |
| Same webhook arrives 3 times | One ledger entry; 2 duplicates ignored (event:data.id dedupe) |
| Webhook signature invalid | 401; nothing stored as valid; logged |
| Webhook arrives before the payment record is visible | Job retries with backoff |
| Paid amount differs from expected (underpayment) | Flag AMOUNT_MISMATCH_UNDERPAYMENT; no activation; alert |
| Paid amount differs from expected (overpayment) | Flag AMOUNT_MISMATCH_OVERPAYMENT; hold for manual review; no automated activation; alert |
| Transaction reference or currency mismatch | Flag VERIFICATION_FAILED; no activation; alert |
| Provider checkout abandoned | Payment attempt marked ABANDONED by sweeper after calling Flutterwave verify by reference; no change to team |
| Renewal fails | PAST_DUE, grace timer, notifications |
| Grace ends unpaid | RESTRICTED |
| Downgrade requested with too many members | 409 SEAT_LIMIT_EXCEEDED |
| Owner changes plan while a renewal is processing | 409 BILLING_BUSY (Redis lock) |

**Dependencies.** Subscription, PaymentAttempt, LedgerEntry, WebhookEvent, IdempotencyRecord, Redis locks, webhooks, billing, and notifications queues, provider test account.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-SUB-1 | At least 12 proration unit tests pass, covering every case the assessment lists (section 14.3). |
| AC-SUB-2 | A Starter-to-Team upgrade on day 11 of a 30-day period quotes 2000 cents, matching the assessment example (T-PRO-01). |
| AC-SUB-3 | Replaying one webhook 3 times creates one ledger entry (T-WH-03). |
| AC-SUB-4 | An invalid signature returns 401 and creates no valid event (T-WH-01). |
| AC-SUB-5 | Updating or deleting a ledger row raises a database error (T-LEDGER-01). |
| AC-SUB-6 | A function that replays the ledger returns the same plan, seats, and period as the stored subscription for every test scenario (T-LEDGER-04). |
| AC-SUB-7 | A Starter team cannot invite a 6th person (T-SEAT-01). |
| AC-SUB-8 | A failed renewal restricts the team exactly 3 days after failure, and the Owner receives the defined notifications (T-GRACE-01 to T-GRACE-04). |

## **5.8 Push notifications**

The Android app defines notification channels shift-urgent (high importance), default, and billing.

**Purpose.** Tell the right person about the right change at a respectful time.

**User flow.**

59. After login the app asks for notification permission, gets an Expo push token, and registers it with the device ID.  
60. An event happens (shift change, swap step, billing event). The request that caused it only enqueues a job.  
61. The job checks the recipient's category switches, quiet hours, and time zone. It sends now, delays until quiet hours end, or skips.  
62. The user taps the notification. The app opens the exact screen.

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-111 | After login the app registers a push token. The server stores it against the user and the device. One user may have several devices. | \[ASSIGNMENT\] | AR-59 |
| FR-112 | If a token is registered under a new user (shared device), the old association is removed. | \[ASSUMPTION\] | AR-59 |
| FR-113 | Notifications are sent only from background jobs, never inside the request that triggered them. | \[ASSIGNMENT\] | AR-60 |
| FR-114 | Notification categories: shift changes, swaps, billing. Each has an on/off switch. | \[ASSIGNMENT\] | AR-63 |
| FR-115 | Billing notifications go to the Owner only. | \[ASSUMPTION\] | AR-23 |
| FR-116 | The send job reads the recipient's settings from the server, checks the category switch and quiet hours in the recipient's time zone, and delays non-urgent notifications until quiet hours end. | \[ASSIGNMENT\] | AR-64, AR-68 |
| FR-117 | A shift cancellation or change affecting a shift starting within the next 2 hours is **urgent** and may bypass quiet hours. A shift notice is also urgent when shiftStart \< earliestNormalDelivery \+ 2 hours, where earliest normal delivery is now if outside quiet hours, or the end of quiet hours otherwise. This extension is an \[ASSUMPTION\] pending owner confirmation. | \[PROPOSED\] | none |
| FR-118 | Ordinary billing reminders respect quiet hours. | \[PROPOSED\] | none |
| FR-119 | Whether the final warning before restriction may bypass quiet hours is not decided. Default: it respects quiet hours. | \[OPEN-Q\] OQ-03 | none |
| FR-120 | A delayed notification is re-checked at send time. It is dropped as obsolete only if the shift is deleted or has ended; the system must not drop a notice merely because the shift has started. Swap notices are checked against the current swap state. | \[ASSUMPTION\] | none |
| FR-121 | When Expo reports a token as no longer valid (ticket error or receipt DeviceNotRegistered), the server deletes it. | \[ASSIGNMENT\] | AR-61 |
| FR-122 | Tapping a notification opens the exact screen it refers to, switching the active team if needed. | \[ASSIGNMENT\] | AR-62 |
| FR-123 | Jobs retry with exponential backoff and move to the failed list after the attempt limit. | \[ASSIGNMENT\] | AR-14 |
| FR-124 | Each notification has a deduplication key so a retried job cannot send twice. | \[ASSUMPTION\] | AR-14 |
| FR-125 | Notification text avoids personal detail beyond what the user needs (no full notes). | \[ASSUMPTION\] | none |
| FR-126 | Each send attempt is logged with job ID, recipient, category, outcome. | \[ASSIGNMENT\] | AR-16 |
| FR-127 | Billing events are also visible in the app (banner and billing screen) even when billing push is off. | \[ASSUMPTION\] | none |

Recipient and event table is in section 6.3.

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| Permission denied | App works without push; settings screen shows how to enable |
| Token invalid | Deleted on first error |
| Expo service error | Job retries with backoff, then failed list |
| User has no devices | Job ends with status SKIPPED\_NO\_DEVICE |
| Notification tapped while signed out | Login first, then route |
| Tapped item deleted or no access | "This item is no longer available" screen |

**Dependencies.** Device, UserSettings, NotificationLog, notifications and push-receipts queues, Expo push service, FCM credentials for the Android development build \[UNVERIFIED\], deep-link routes.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-PUSH-1 | A non-urgent notification created at 23:00 local time with quiet hours 22:00 to 07:00 is scheduled for 07:00 local time (T-NOTIF-01). |
| AC-PUSH-2 | A shift change for a shift starting in 90 minutes is sent during quiet hours (T-NOTIF-04). |
| AC-PUSH-3 | A fake Expo DeviceNotRegistered response deletes the token (T-NOTIF-07). |
| AC-PUSH-4 | A job that fails 5 times lands in the failed list and logs job\_failed\_final (T-JOB-02). |
| AC-PUSH-5 | Tapping a swap notification on a device opens the swap detail screen for the right team (demo video; component test T-NOTIF-09). |
| AC-PUSH-6 | An API request that triggers a notification returns before any Expo call is made (T-NOTIF-08). |

## **5.9 Settings synchronization**

**Purpose.** Keep one source of truth for user settings, apply it on every device, and make the server obey it.

**User flow.**

63. User opens Settings and changes a value (for example quiet hours). The UI updates instantly.  
64. The app sends the change. On failure the UI reverts and shows an error.  
65. On another device, the new value appears when the app opens, returns to the foreground, or regains connection.

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-128 | The server stores: time zone (IANA name), language, theme, quiet hours (enabled, start, end as local HH:mm), and notification switches (shifts, swaps, billing). | \[ASSIGNMENT\] | AR-65 |
| FR-129 | Defaults: time zone from the device at sign-up (validated), language en, theme system, quiet hours off (22:00 to 07:00 when enabled), all switches on. | \[ASSUMPTION\] | AR-65 |
| FR-130 | GET /me/settings returns all settings with a server updatedAt per setting. PATCH /me/settings accepts a partial update. | \[ASSUMPTION\] | AR-65 |
| FR-131 | Each setting has its own updatedAt set by the server. The most recent server write wins. Quiet hours (enabled, start, end) count as one setting. | \[ASSIGNMENT\] | AR-67 |
| FR-132 | Devices refetch settings on launch, on foreground, and on reconnect. | \[ASSIGNMENT\] allows this option | AR-66 |
| FR-133 | The notification job reads settings from the database, never from the client. | \[ASSIGNMENT\] | AR-64, AR-68 |
| FR-134 | Settings changes use optimistic updates with rollback. | \[ASSIGNMENT\] | AR-34 |
| FR-135 | Settings edits made while offline are refused and rolled back with a clear message. | \[ASSUMPTION\] see 5.9 conflict note | AR-34 |
| FR-136 | Quiet hours with start equal to end are rejected (422). Windows that cross midnight are valid. | \[ASSUMPTION\] | AR-64 |
| FR-137 | The app applies the theme immediately. system follows the OS. | \[ASSUMPTION\] | AR-65 |
| FR-138 | UI strings live in resource files so more languages can be added later. English only for v1. | \[PROPOSED\] | AR-65 |
| FR-139 | Changing the time zone applies to display and to quiet-hours evaluation from the next request. | \[ASSUMPTION\] | AR-64 |

**Conflict rule and its weakness (documented per AR-67).** Each setting carries a server-set updatedAt. When two devices change the same setting, the change the server receives last wins. *Weakness:* the rule uses arrival order at the server, not the order in which the user acted. If a user changes a setting on a phone, loses signal, then changes it on a tablet, and the phone's request reaches the server later, the older action wins. Version 1 reduces the risk by refusing offline settings edits (FR-135), so a delayed request cannot be older than its user action by more than one network round trip. The weakness remains for requests stuck in a slow network. Interview answer: with offline edits refused, the phone change fails visibly and the tablet value stands; if offline queuing were added later, a clientEditedAt plus a version check would be needed.

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| Save fails | UI reverts to previous value; toast with reason |
| Invalid time zone string | 422 INVALID\_TIME\_ZONE |
| Offline edit | Blocked with message; value reverts |
| Two devices edit different settings | Both persist (per-setting timestamps) |

**Dependencies.** UserSettings, settings screen, TanStack Query mutation, AppState and NetInfo listeners.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-SET-1 | A change made on device A is visible on device B within one foreground event (demo video; T-SET-05). |
| AC-SET-2 | A forced 500 on save restores the previous value in the UI (T-SET-03). |
| AC-SET-3 | Quiet hours saved on one device cause the server to delay a notification to another device of the same user (T-NOTIF-01 plus T-SET-06). |
| AC-SET-4 | Two changes to the same setting 1 second apart: the later one persists (T-SET-04). |

## **5.10 Offline access to upcoming shifts**

**Purpose.** Staff must see their next shifts without signal, and must know how old that data is.

**User flow.**

66. While online, the app fetches the user's upcoming shifts and saves them on the device.  
67. Offline, the Schedule tab shows the saved list with "Last updated 3 hours ago" and an offline banner.  
68. When the connection returns, the app refetches and updates the label.

| ID | Requirement | Label | Source |
| :---- | :---- | :---- | :---- |
| FR-140 | The app persists the signed-in user's upcoming shifts per team. | \[ASSIGNMENT\] | AR-25, AR-35 |
| FR-141 | The screen shows a visible "last updated" time. The time is the server time returned with the response, not the device clock. | \[ASSIGNMENT\] | AR-35 |
| FR-142 | Online, data older than 15 minutes is refetched in the background. A refetch also runs on app foreground and on reconnect. | \[ASSUMPTION\] | AR-35 |
| FR-143 | Offline, data older than 24 hours is shown with a warning style ("May be out of date"). | \[ASSUMPTION\] | AR-35 |
| FR-144 | Persisted data is limited to upcoming shifts. Tokens, billing, settings secrets, and other teams' data are never persisted. | \[ASSUMPTION\] | AR-38 |
| FR-145 | Persisted data is removed on log out, log out of all devices, and removal from a team. | \[ASSUMPTION\] | AR-40 |
| FR-146 | On hydrate, shifts that have already ended are dropped. | \[ASSUMPTION\] | AR-25 |
| FR-147 | All write actions are disabled offline with a clear message. | \[ASSUMPTION\] | AR-25 |
| FR-148 | A cache version ("buster") discards incompatible persisted data after an app update. | \[ASSUMPTION\] | AR-35 |

**Failure states.**

| Situation | Behavior |
| :---- | :---- |
| No persisted data and offline | Empty state: "Connect to load your shifts" |
| Persisted data is corrupt | Discarded; refetch when online |
| Refetch fails online | Old data stays; label shows last success time; error toast |

**Dependencies.** TanStack Query persistence (PersistQueryClientProvider with an async storage persister, an \[ASSUMPTION\] using AsyncStorage for non-sensitive data), NetInfo, upcoming-shifts endpoint.

**Acceptance criteria.**

| ID | Criterion |
| :---- | :---- |
| AC-OFF-1 | In airplane mode after one online load, the Schedule tab shows upcoming shifts and a last-updated label within 2 seconds of app start (demo video; T-OFF-01). |
| AC-OFF-2 | The label shows the server's serverTime from the last successful fetch (T-OFF-03). |
| AC-OFF-3 | Logging out clears the persisted shifts (T-OFF-04). |
| AC-OFF-4 | A persisted shift whose endsAt has passed is not shown after hydrate (T-OFF-05). |

# **6\. Background Processing Pipeline**

**Webhook recovery:** A maintenance job runs every 2 minutes and re-enqueues RECEIVED webhook events older than 2 minutes. Add T-WH-08: an enqueue failure followed by a provider retry processes the event exactly once.

Rota has no AI feature. This section replaces any "AI pipeline" with the **background processing pipeline**: every slow or unreliable task runs as a BullMQ job (AR-14, AR-04).

## **6.1 Queues**

| Queue | Jobs | Concurrency | Attempts | Backoff | Notes |
| :---- | :---- | :---- | :---- | :---- | :---- |
| webhooks | process-provider-event | 5 | 8 | exponential, base 10 s, jitter | Event row is stored before the job is queued |
| notifications | send-notification (immediate or delayed) | 10 | 5 | exponential, base 5 s, jitter | Delayed jobs implement quiet hours |
| push-receipts | check-receipts (delayed 15 min after send) | 5 | 5 | exponential, base 30 s | Removes invalid tokens |
| emails | send-invite-email, send-magic-link, send-password-reset | 5 | 5 | exponential, base 10 s |  |
| billing | renew-subscription, grace-step, apply-scheduled-change | 2 | 5 | exponential, base 30 s | Deterministic job IDs |
| maintenance | repeatable sweepers (6.7) | 1 | 3 | fixed 60 s |  |

All values are \[ASSUMPTION\] starting points. They are tuned in Phase 10 and recorded in ARCHITECTURE.md.

## **6.2 Job policy**

| Rule | Detail |
| :---- | :---- |
| Retry | Failed jobs retry with exponential backoff and jitter (AR-14) |
| Failed list | After the attempt limit, the job stays in the BullMQ failed set. removeOnComplete {age: 3600, count: 1000} and removeOnFail {age: 604800, count: 5000}. The server logs job\_failed\_final and sends the error to Sentry. |
| Manual replay | A script lists failed jobs and retries chosen ones \[ASSUMPTION\] |
| Idempotent handlers | Every handler can run twice with the same effect (6.8) |
| Deterministic IDs | Jobs that must not duplicate use IDs such as renewal:{teamId}:{periodEnd} |
| Request ID | Each job carries the originating request ID so logs link across the boundary |
| Never in request | Push sends, emails, webhook processing, and renewal charges never run inside an API request |

## **6.3 Events and notification recipients**

| Event | Category | Recipient(s) | Urgent? |
| :---- | :---- | :---- | :---- |
| Shift created for me | shifts | Assignee (not the actor) | No |
| Shift edited or moved | shifts | Old and new assignee | Yes if the shift starts within 2 hours (old or new time) |
| Shift deleted | shifts | Assignee | Yes if it starts within 2 hours |
| Swap requested | swaps | Target colleague | No |
| Colleague accepted | swaps | Eligible approvers (Owner and Managers, minus requester and target) | No |
| Colleague declined | swaps | Requester | No |
| Swap approved | swaps | Requester and target | No |
| Swap rejected | swaps | Requester and target | No |
| Swap cancelled by system (shift changed) | swaps | Requester and target | Yes if the shift starts within 2 hours |
| Payment succeeded, plan or seat change applied | billing | Owner | No |
| Renewal failed (day 0\) | billing | Owner | No |
| Grace reminder (day 1\) | billing | Owner | No |
| Final warning (day 2\) | billing | Owner | \[OPEN-Q\] OQ-03, default No |
| Access restricted (day 3\) | billing | Owner | No |

Rules marked "Yes" follow the 2-hour urgent rule \[PROPOSED\]. The actor never receives a notification about their own action.

## **6.4 Notification send decision**

For each send-notification job:

69. Load the notification log row. If already SENT, stop (idempotency).  
70. Re-check relevance. Drop with status SKIPPED\_OBSOLETE if the shift has started or the swap is no longer pending.  
71. Read the recipient's settings from the database (never from the client).  
72. If the category switch is off, set SKIPPED\_PREFERENCE and stop.  
73. Compute the recipient's local time from their saved IANA time zone.  
74. If quiet hours are on, the time falls inside the window, and the event is not urgent, schedule the same job for the moment quiet hours end (delayed job). Set SCHEDULED and stop.  
75. Load the recipient's device tokens. If none, set SKIPPED\_NO\_DEVICE.  
76. Send through the Expo push service. On ticket errors with DeviceNotRegistered, delete that token.  
77. Store ticket IDs. Queue check-receipts for 15 minutes later.  
78. Set SENT and log the attempt.

Time-zone arithmetic uses a date library (\[ASSUMPTION\], Luxon) so daylight-saving changes are handled. Windows that cross midnight are valid.

## **6.5 Webhook pipeline (payments)**

79. **Receive.** POST /v1/webhooks/flutterwave reads the **raw body** (not parsed JSON).  
80. **Verify.** The server validates the webhook signature by checking the `verif-hash` HTTP header against the secret hash configured in the server environment (`process.env.FLW_SECRET_HASH`) using constant-time string comparison (`crypto.timingSafeEqual`). If the header is missing or does not match, respond 401 immediately, log `webhook_signature_invalid`, and store nothing as valid.  
81. **Deduplicate safely.** Event deduplication and transaction-level idempotency are defined and handled separately. For webhook event deduplication, insert a WebhookEvent row keyed by `(provider, providerEventId)`, where provider is `'flutterwave'` and `providerEventId` is composite `${event}:${data.id}` (or payload event ID if provided) to ensure distinct events for the same transaction (such as charges, refunds, or status updates) are never collapsed. On a unique violation (duplicate delivery of the exact same event), read the existing row: if PROCESSING or PROCESSED, respond 200 and stop; if RECEIVED, or FAILED for more than 60 seconds, re-enqueue and respond 200. Transaction-level idempotency is maintained separately via the unique merchant transaction reference `tx_ref` on PaymentAttempt and database row locks.  
82. **Acknowledge fast.** Enqueue process-provider-event and respond 200 within 2 seconds. If the queue is down, respond 500 so the provider retries (the event row already exists).  
83. **Process (job).** Resolve the payment attempt and team from `data.tx_ref`. Route to the team's shard. Take a Redis lock `lock:billing:{teamId}`; database correctness is enforced by `SELECT ... FOR UPDATE` on the Subscription and PaymentAttempt rows.  
84. **Mandatory server-side verification and exact validation.** Neither a client redirect nor a webhook claim alone authorizes subscription activation or renewal. The worker makes an authenticated server-to-server call to Flutterwave's transaction verification endpoint: `GET https://api.flutterwave.com/v3/transactions/{id}/verify` (using `Bearer FLW_SECRET_KEY`). The worker validates four strict invariants: (1) Status: `response.data.status === 'successful'`. Non-successful statuses abort activation. (2) Reference: `response.data.tx_ref === PaymentAttempt.providerReference`. (3) Currency: `response.data.currency === PaymentAttempt.providerCurrency`. (4) Exact Amount: Parse the major unit decimal amount string without floating-point math (`dollars * 100 + cents`) and compare against `PaymentAttempt.amountCents`. If `verifiedCents < expectedCents` (underpayment), set status = FAILED, `failureCode = AMOUNT_MISMATCH_UNDERPAYMENT`, alert, and stop without activating. If `verifiedCents > expectedCents` (overpayment), do not silently accept or activate: set status = FLAGGED, `failureCode = AMOUNT_MISMATCH_OVERPAYMENT`, alert, and hold access changes for manual operational reconciliation. If exact match, proceed.  
85. **Apply in one transaction.** Update the payment attempt (status SUCCESS, providerAmountMinor, providerTransactionId, verifiedAt), write ledger rows, update the subscription projection, store saved card token if present for future recurring charges. A unique index on `(sourceEventId, kind)` blocks a second ledger row for the same event.  
86. **Notify.** Enqueue billing notifications.  
87. **Finish.** Mark the event PROCESSED. On error, the job retries. After 8 failures the event is FAILED and stays in the failed list.

Events that can arrive out of order (success before the attempt row is visible) cause a retry, not an error.

## **6.6 Renewal and grace pipeline**

| Step | Trigger | Action |
| :---- | :---- | :---- |
| Schedule | Subscription becomes active or renews | Delayed job renewal:{teamId}:{periodEnd} at period end |
| Safety net | maintenance sweeper every 5 min | Finds subscriptions past currentPeriodEnd with no renewal attempt and queues the job (recovers from Redis loss) |
| Apply scheduled changes | Start of renewal job | Apply pending downgrade or seat reduction. Compute total. Subtract available credit. |
| Charge | Renewal job | Create PaymentAttempt (purpose RENEWAL) with an idempotency key tied to the period and a unique tx_ref. Attempt tokenized charge via POST /v3/tokenized-charges using saved card.token [UNVERIFIED OQ-02: whether test mode allows recurring tokenized charges without user redirect; fallback is hosted checkout]. |
| Success | Verified webhook and server verification | Ledger PERIOD_CHARGE, new period, status ACTIVE |
| Failure | Verified webhook or provider error | Ledger marker PAYMENT_FAILED, status PAST_DUE, graceEndsAt = failure time + 3 days, notify Owner (day 0) |
| Day 1 | Delayed grace-step | Reminder to Owner if still PAST_DUE |
| Day 2 | Delayed grace-step | Final warning to Owner if still PAST_DUE |
| Day 3 | Delayed grace-step at graceEndsAt | Status RESTRICTED, notify Owner |
| Recovery | Owner pays through retry-payment | Verified webhook restores ACTIVE and clears grace |
| Cancellation | Period end with cancel flag | No charge. Status CANCELED (restricted). |

The 3-day grace period comes from your task brief (BR-01). Notification days (0, 1, 2, 3\) are an \[ASSUMPTION\] that maps the brief's notifications onto a 3-day window. The day 2 warning leaves 24 hours before restriction.

## **6.7 Maintenance jobs (repeatable)**

| Job | Interval | Action |
| :---- | :---- | :---- |
| Expire invites | 10 min | Mark pending invites past expiry as EXPIRED (frees seats) |
| Expire swaps | 5 min | Mark active swaps for started shifts as EXPIRED |
| Abandon payments | 10 min | For each PENDING attempt older than 1 hour, call the provider verify API. If paid, process as success. If not paid, mark ABANDONED. A success event for an ABANDONED attempt still applies if the amount matches. |
| Re-enqueue stuck notifications | 2 min | Queue PENDING log rows older than 2 minutes |
| Renewal sweeper | 5 min | See 6.6 |
| Ledger integrity check \[OPTIONAL\] | daily | Replay ledger and compare to subscription rows; alert on drift |

## **6.8 Idempotency map**

| Operation | Idempotency mechanism |
| :---- | :---- |
| Payment-creating requests (checkout, change, retry) | Idempotency-Key header stored in IdempotencyRecord with request hash and stored response |
| Swap request | Idempotency-Key plus partial unique index on active swaps per shift |
| Provider webhooks | WebhookEvent unique (provider, providerEventId) |
| Ledger writes from events | Unique (sourceEventId, kind) |
| Renewal charge | Deterministic job ID plus idempotency key derived from team and period |
| Push send | NotificationLog.dedupeKey unique |
| Invite accept | Returns existing membership on repeat |

**Idempotency key rules.** The client generates a UUID v4 per user action and reuses it on retries. The server scopes keys to (teamId, userId, key). Same key with a different request body returns 422 IDEMPOTENCY\_KEY\_REUSED. A repeat while the first is still running returns 409 IDEMPOTENCY\_IN\_PROGRESS. Stored results live at least 24 hours.

## **6.9 Pipeline observability**

Every job attempt logs: queue, job name, job ID, attempt number, request ID, team ID, outcome, duration. Queue depth, failed count, and oldest waiting job age are logged every minute. Failures go to Sentry. See 7.10.

# **7\. Technical Requirements**

## **7.1 Non-functional requirements**

| ID | Requirement | Target | Label |
| :---- | :---- | :---- | :---- |
| NFR-001 | Activity feed query execution time on 10,000+ rows after the index | under 50 ms | \[ASSUMPTION\] target |
| NFR-002 | Activity feed endpoint latency at 200 virtual users with caching on | p95 under 300 ms | \[ASSUMPTION\] target |
| NFR-003 | Load-test error rate at 200 virtual users | under 1% | \[ASSUMPTION\] target |
| NFR-004 | Persisted upcoming shifts render after cold start offline | within 2 s | \[ASSUMPTION\] |
| NFR-005 | Access token lifetime | 15 minutes | \[ASSUMPTION\] ("short-lived" per AR-39) |
| NFR-006 | Refresh token lifetime | 30 days absolute, rotating | \[ASSUMPTION\] |
| NFR-007 | Tokens and secrets stored hashed or in secure storage only | 100% | AR-38, AR-39 |
| NFR-008 | All traffic over HTTPS | 100% | \[ASSUMPTION\] |
| NFR-009 | Zod validation on every request body, query, and path parameter | 100% of routes | AR-06 |
| NFR-010 | No secret in the mobile bundle | 0 | AR-46 |
| NFR-011 | Money is stored as integer cents | no floats anywhere | AR-57 |
| NFR-012 | Timestamps stored in UTC with timestamptz(3) | all tables | \[ASSUMPTION\] |
| NFR-013 | Ledger is append-only, enforced by the database | trigger plus revoked privileges | AR-54 |
| NFR-014 | Job retries use exponential backoff and a failed list | all queues | AR-14 |
| NFR-015 | Webhook acknowledgement time | under 2 s | \[ASSUMPTION\] |
| NFR-016 | Every payment, swap, and webhook operation is idempotent | 100% | AR-15 |
| NFR-017 | Database connection pooling with a justified size | documented, measured | AR-09 |
| NFR-018 | Reads follow read-your-own-writes | 5 s primary pinning after a write | AR-10; 5 s is \[ASSUMPTION\] |
| NFR-019 | Team data routed to one of two PostgreSQL databases by hash of team\_id | all team-scoped tables | AR-69 |
| NFR-020 | Cache-aside with a TTL on every key and explicit invalidation | all cached keys | AR-11 |
| NFR-021 | Never cache subscriptions, payment status, credit balances, or webhook idempotency records | 0 keys | AR-12 |
| NFR-022 | Redis-backed rate limits (not in-memory) | all listed endpoints | AR-13 |
| NFR-023 | Each request logged with request ID, user ID, route, duration, result | 100% | AR-16 |
| NFR-024 | Each job attempt logged | 100% | AR-16 |
| NFR-025 | Sentry on app and server | both | AR-16 |
| NFR-026 | A payment can be traced end to end from logs and ledger by user and time | one documented runbook | AR-16 |
| NFR-027 | Long lists use FlashList | feed and long lists | AR-28 |
| NFR-028 | TypeScript strict mode on app and server | all code | \[ASSUMPTION\] |
| NFR-029 | Automated tests run on every push | CI pipeline | \[ASSUMPTION\] |
| NFR-030 | Database schema changes only through versioned migrations | all changes | \[ASSUMPTION\] |
| NFR-031 | Health endpoints (/healthz, /readyz) report API, both shards, Redis | exposed | \[ASSUMPTION\] |
| NFR-032 | Graceful shutdown drains HTTP and jobs | on SIGTERM | \[ASSUMPTION\] |
| NFR-033 | Server time is authoritative for ordering, expiry, and "last updated" | all features | \[ASSUMPTION\] |
| NFR-034 | UI strings externalized for later localization | all screens | \[PROPOSED\] |

## **7.2 Architecture overview**

flowchart LR  
  subgraph Device\["Android device (Expo / React Native)"\]  
    UI\["Screens \+ FlashList"\]  
    TQ\["TanStack Query (server state \+ persisted shifts)"\]  
    ZS\["Zustand (client state)"\]  
    SS\["expo-secure-store (tokens)"\]  
  end  
  UI \--\> TQ  
  UI \--\> ZS  
  TQ \--\>\|"HTTPS \+ JWT"\| API  
  SS \-.-\> TQ  
  subgraph Backend\["Backend (Node.js, Express, TypeScript)"\]  
    API\["API: Zod, auth, RBAC, rate limit"\]  
    WK\["Workers (BullMQ)"\]  
    RT\["Shard \+ read/write router"\]  
  end  
  API \--\> RT  
  WK \--\> RT  
  API \--\> R\[(Redis: cache, rate limits, locks, queues)\]  
  WK \--\> R  
  RT \--\> S0\[(Shard 0 \+ home/global tables)\]  
  RT \--\> S1\[(Shard 1)\]  
  RT \-.reads.-\> RR\[(Read replica or read connection)\]  
  PAY\["Payment provider (test mode)"\] \--\>\|"signed webhook"\| API  
  API \--\>\|"checkout init"\| PAY  
  WK \--\>\|"push"\| EXPO\["Expo push service"\]  
  WK \--\>\|"email"\| MAIL\["Resend"\]  
  EXPO \--\> Device  
  API \--\> SENTRY\["Sentry"\]  
  WK \--\> SENTRY  
  Device \--\> SENTRY

The final architecture diagram (a planned deliverable, AR-76) is produced from this sketch in Phase 11\.

## **7.3 Component choices and why they fit**

| Component | Choice | Why it fits this assignment |
| :---- | :---- | :---- |
| API framework | Express with TypeScript \[PROPOSED\] | Permitted by the assessment, widely documented, simple middleware chain for auth, Zod, rate limits |
| ORM | Prisma \[PROPOSED\] | Typed queries, migrations, two clients for two shards. Raw SQL is used where Prisma cannot express a feature (exclusion constraint, partial indexes, row comparison). |
| Queue | BullMQ | Named in the assessment; retries, backoff, delayed jobs, failed set |
| Redis use | Cache, rate limits, locks, queues | All four are required by AR-03 |
| Password hashing | Argon2id \[ASSUMPTION\] | Current guidance for password storage |
| Date handling | Luxon \[ASSUMPTION\] | Correct time-zone and DST handling for quiet hours |
| Email | Resend \[PROPOSED\] | Simple API with a test mode. Domain limits must be verified \[UNVERIFIED\]. |
| Push | Expo push service via expo-notifications | Matches the Expo stack; supplies receipts for token cleanup |
| Deep links | expo-linking with scheme rota:// plus HTTPS landing routes | Email clients often do not open custom schemes directly |
| Calendar UI | react-native-calendars \[ASSUMPTION\] | Saves time; swap if it blocks Phase 5 |
| Logging | Pino JSON logs \[ASSUMPTION\] | Structured logs make the payment trace query possible |

## **7.4 Hosting candidates and verification checklist**

You asked for a practical managed setup (backend, PostgreSQL, Redis) but no final provider. These are **candidates**. Every provider fact below is \[UNVERIFIED\] and must be checked against current official documentation in Phase 0 before any infrastructure work. The choice stays \[OPEN-Q\] OQ-01.

| Candidate | Shape | Trade-offs to examine |
| :---- | :---- | :---- |
| A. One platform | API and worker on one app platform with its managed Postgres and managed Redis | Fewest moving parts. Check free-tier limits, sleeping services, whether a second database and a replica are available. |
| B. Split services | App platform for API and worker, serverless Postgres with a pooled connection string, a separate serverless Redis | Good fit for pooling and branching. Check BullMQ compatibility with the Redis service (command support, request limits, polling cost) and Prisma compatibility with the pooler. |
| C. Container host | API, worker, and self-managed or add-on Postgres and Redis on a container platform | Most control (replica, noeviction). Most work. Check costs. |

**Provider verification checklist** (complete for each candidate; all rows start \[UNVERIFIED\]).

| \# | Check | Why it matters |
| :---- | :---- | :---- |
| 1 | Redis eviction policy can be noeviction | Queue data must not be evicted |
| 2 | Redis persistence available | Delayed jobs (quiet hours, grace steps) must survive restarts |
| 3 | Redis supports the commands BullMQ needs (Lua scripts, blocking calls) and the plan's request limits fit queue polling | Queue may fail or run out of free quota |
| 4 | Redis connection limit versus API plus worker connections | Connection exhaustion |
| 5 | PostgreSQL maximum connections and pooler availability | Sets pool size (7.5) |
| 6 | Pooler mode compatible with Prisma (transaction mode needs flags) | Prisma errors with some poolers |
| 7 | Read replica available on the chosen plan | Decides real replica versus a second read connection string |
| 8 | Two separate PostgreSQL databases available | Required for the sharding simulation (AR-69) |
| 9 | btree\_gist extension allowed | Needed for the shift-overlap constraint |
| 10 | Database triggers and privilege revocation allowed | Ledger immutability |
| 11 | Always-on worker process available (no sleeping) | Webhooks and delayed jobs must run when nobody is using the app |
| 12 | HTTPS domain suitable for invite, magic-link, and reset landing routes | Deep links from email |
| 13 | Log retention and search sufficient to answer "what happened to this payment at 3:14 pm" | AR-16 |
| 14 | Resend test mode and domain rules (can it email arbitrary invitees?) | Email invites to real addresses |
| 15 | Flutterwave test account (API v3): account-specific supported test currencies (OQ-02), tokenized recurring charges in test mode (/v3/tokenized-charges, OQ-02), webhook secret hash header (verif-hash), transaction verification endpoint (/v3/transactions/{id}/verify), event identifier stability | Billing design depends on these (OQ-02, 6.5, 6.6) |
| 16 | FCM credentials requirements for Android push in an EAS development build | Push cannot work without them |
| 17 | EAS Build free-tier limits, and whether a development build installs and runs without a dev server for reviewers | Android build deliverable (AR-73) |
| 18 | Total cost of the setup | Student budget |

## **7.5 Connection pooling (AR-09)**

**Connection budget (illustrative until provider limits are verified):** API: 3 processes × 2 clients × pool 5 \= 30 connections; worker: 2 processes × pool 5 \= 10; total steady-state \= 40 per database. During a rolling deployment, budget for 80\. Confirm the database provider's actual connection limit before choosing final process counts and pool sizes; acceptance requires total peak connections to remain below the verified limit.

**Design.** The server holds one Prisma client per target: shard 0 primary, shard 0 read, shard 1 primary, shard 1 read. Each client has a fixed pool. Workers use their own pools.

**Sizing method (to be confirmed by measurement).**

88. Start from the provider's connection limit L for each database server \[UNVERIFIED\]. Reserve 20% for migrations and admin tools. Usable \= 0.8 \* L.  
89. Divide usable connections across all processes that connect (for example API instances plus one worker).  
90. Check demand with Little's law: concurrent queries \= requests per second x average database time per request. Example: 400 requests per second x 15 ms \= 6 concurrent queries.  
91. Choose a pool of roughly 2x the demand with a floor of 5\. Example starting values: API primary pool 10, API read pool 5, worker primary pool 5\.  
92. Measure pool wait time during the 200-user load test. Target: p95 wait under 20 ms. Adjust and record the final number with the reason in ARCHITECTURE.md.

**Why not "open a connection per request".** PostgreSQL accepts a limited number of connections (default 100). Opening one costs time and memory. At the 7pm rush in the assessment's scenario, a pool of about 20 shared connections made requests wait milliseconds instead of failing.

**Use the provider's pooled connection string** (or PgBouncer) when available. Prisma settings for pooled strings go in the connection URL \[UNVERIFIED\].

## **7.6 Read/write routing and read-your-own-writes (AR-10)**

If Redis is unavailable, all reads use the primary and a failed ryw write is ignored; the API remains correct, with reduced read-scaling benefits.

**Rules.**

93. Every write goes to the shard's primary.  
94. After a user's successful write, the server sets Redis key ryw:{userId} with a 5-second TTL (\[ASSUMPTION\] duration, taken from the assessment's scenario).  
95. A read for that user uses the primary while the key exists. Otherwise it uses the read connection.  
96. Reads inside background jobs that affect money, access, or notification decisions always use the primary.  
97. Authorization and seat checks always use the primary.  
98. If the read connection fails, fall back to the primary and log it.

**If no replica is available on the chosen plan.** The read connection string points to the primary or a second connection. The routing code and the 5-second rule still exist and are tested. ARCHITECTURE.md documents what changes in production: real replicas, replication-lag monitoring, and a lag-aware fallback.

**Limit.** The rule protects the user who wrote. Another user may briefly read slightly old data from the replica. This is acceptable for schedules and is documented.

**Evidence.** Unit tests for the routing function (T-RYW-01 to T-RYW-04) and log lines showing db\_target=primary or replica.

## **7.7 Caching (AR-11, AR-12, AR-70)**

Calendar cache key: cal:{teamId}:{calver}:{from}:{to}:{assigneeId-or-all}. Cache only windows aligned to whole UTC days and no longer than 14 days; bypass cache for other windows. Bump calver on every shift and swap-status change. Add T-CACHE-06: request a swap, then read the calendar and verify the new status is returned.

Pattern: **cache-aside**. Read the cache. On a miss, read the database, store with a TTL, return. Invalidate explicitly when data changes. Every key has a TTL and a small random jitter.

**Versioned keys.** Each team has counters calver:{teamId}, feedver:{teamId}, rosterver:{teamId}. Cache keys include the counter value. A write increments the counter, so older keys stop matching immediately and expire by TTL. This gives O(1) invalidation without scanning keys.

| What is cached | Key pattern | TTL | Invalidated when |
| :---- | :---- | :---- | :---- |
| Team roster | roster:{teamId}:{rosterver} | 300 s | Member joins, leaves, role changes (increment rosterver) |
| Shift calendar window | cal:{teamId}:{calver}:{from}:{to} | 120 s | Any shift create, edit, delete, swap approval (increment calver) |
| Activity feed first page | feed:{teamId}:{feedver}:{limit} | 30 s | Any activity record written (increment feedver) |
| User auth epoch | auth:epoch:{userId} | 60 s | Logout all, password reset (delete key) |

**Never cached (AR-12):** active subscriptions, payment status, credit balances, webhook idempotency records. Also never cached: refresh-token state, idempotency records, seat counts used for enforcement, a user's role in a team, and notification settings used by the send job.

**Cache failure.** If Redis is down, the server reads from the database. A cache outage must not cause an API outage.

**Load-test note.** The assessment asks for activity-feed latency "before and after caching" but lists rosters and calendars as the cached data. This PRD adds the feed's first page to the cache \[ASSUMPTION\] so that the required before/after measurement has something to compare. Pages after the first read from the database.

**Stampede control \`\[OPTIONAL\]\`.** A short Redis lock per key so only one request rebuilds a hot entry.

## **7.8 Sharding simulation (AR-69)**

The provider reference is \<teamId\>.\<attemptId\> so webhook routing does not rely on provider metadata being echoed. Verify in Phase P0 that the provider echoes the reference in webhooks.

**What the assessment requires.** Two separate PostgreSQL databases. Each team's data routes to a shard by a hash of team\_id. A SHARDING.md explains the shard key, how to handle a very large team, and which queries became harder. This is a **simulation** on two databases, not a production sharded deployment.

**Routing.**

bucket \= uint32(first 4 bytes of SHA-256(teamId)) mod 64  
shard  \= BUCKET\_MAP\[bucket\]        // initial map: bucket mod 2 \-\> shard 0 or shard 1

Using 64 logical buckets (instead of hash mod 2) lets a later change move whole buckets to a new shard \[ASSUMPTION\]. A distribution test hashes 1,000 random team IDs and expects each shard within 45% to 55%.

**Where data lives.**

| Data | Home | Reason |
| :---- | :---- | :---- |
| Team, Membership, Invite, Shift, ActivityRecord, SwapRequest, Subscription, PaymentAttempt, LedgerEntry, IdempotencyRecord, NotificationLog, Plan | The team's shard | Team-scoped; all rows for one team stay together |
| User, auth tokens, Device, UserSettings, UserTeam directory, WebhookEvent | Shard 0 ("home") | A user belongs to many teams on many shards, so user data cannot follow one team |

In production the home tables would live in a separate control database. For the simulation they live on shard 0 under the same schema. The schema is deployed to both databases. Home tables on shard 1 stay unused.

**Consequences and mitigations.**

| Problem | Mitigation |
| :---- | :---- |
| No foreign keys across databases | Team-scoped tables store userId as a plain ID. The application checks existence. A reconciliation job reports orphans. |
| A user's team list spans shards | The UserTeam directory on shard 0 lists (userId, teamId, role, teamName). Writes go to the team shard first, then the directory. A failure leaves a gap that a reconciler repairs. |
| Roster needs user names | Membership.displayName is stored on the team shard when a user joins (names cannot be edited in v1) |
| Invite acceptance starts with only a token | Token prefix holds the team ID, so the router finds the shard |
| Webhook starts with only a provider reference | The provider reference \<teamId\>.\<attemptId\> identifies the team and attempt, then routes. Verify the provider echoes the reference in webhooks during P0. |
| Transactions across shards | None are used. Multi-step flows use ordered writes and compensation. |
| Unique constraints across teams | None required |
| Admin or analytics queries across all teams | Scatter-gather over both shards in application code |
| Schema migrations | Run on both databases; tracked per shard |
| Hot shard | Documented in SHARDING.md: one very large team can overload its shard |

**Very large team plan (for SHARDING.md).** Keep the shard key. Add a team\_shard\_override table so a named large team maps to a dedicated shard. Move its data with a copy, verify, switch, delete sequence. The override table is documented, not required to be built \[OPTIONAL\].

**Why \`team\_id\` is the shard key (interview answer).** Nearly every query is scoped to one team, so one request touches one database. UUIDs hash evenly. It fails when one team is much larger than the rest (hot shard) and for any query that spans teams.

## **7.9 State management (AR-32 to AR-36)**

**Three kinds of state.**

| Kind | Tool | Examples |
| :---- | :---- | :---- |
| Server state | TanStack Query | Shifts, roster, feed, swaps, settings, subscription |
| Client state | Zustand | Active team ID, calendar view mode and selected date, offline banner flag |
| Persisted state | TanStack Query persistence \+ expo-secure-store | Upcoming shifts (AsyncStorage persister), tokens (secure store) |

**Why Zustand \`\[ASSUMPTION\]\` justification (AR-33).**

99. Non-React code needs the active team: the API client and the notification-tap handler read it outside components.  
100. Selector subscriptions avoid re-rendering the whole tree when one value changes.  
101. It is small and needs no provider wrapping.  
102. The client state here is small. Redux-style structure would add code with no gain.

React state alone would force prop drilling or Context for the active team, and Context re-renders every consumer on each change.

**TanStack Query cache times (AR-32).**

| Query | staleTime | gcTime | Refetch triggers | Persisted? | Reason |
| :---- | :---- | :---- | :---- | :---- | :---- |
| My upcoming shifts | 15 min | 7 days | foreground, reconnect, mount when stale | Yes | Matches the 15-minute rule; long gcTime for offline |
| Calendar window | 60 s | 30 min | focus, mutation | No | Shared and changes often |
| Activity feed (infinite) | 30 s | 10 min | pull to refresh, focus | No | Fast-changing, large |
| Roster | 5 min | 30 min | role or invite change | No | Changes rarely |
| Swaps | 30 s | 10 min | focus, mutation, push receipt | No | Time-sensitive |
| Settings | 5 min | 1 day | launch, foreground, reconnect | No | Cross-device sync |
| Subscription, billing, ledger | 0 | 5 min | every focus and mount | **Never** | Money status must be fresh and is never persisted |
| Invite preview | 0 | 1 min | mount | No | One-shot |

**Optimistic updates (AR-34).** Swap request and settings change both follow: cancel in-flight queries for the key, save the previous value, write the optimistic value, send the request, on error restore the saved value and show a message, on settle refetch. Swap mutations carry one idempotency key per user action.

**STATE.md map.** The STATE.md deliverable maps each of the following to storage, lifecycle, sync, and reason.

| Data | Kind | Where | Lifecycle | Sync | Why |
| :---- | :---- | :---- | :---- | :---- | :---- |
| Access token | Secret | Memory, plus secure store | 15 min | Refreshed with refresh token | Short-lived; secure storage |
| Refresh token | Secret | expo-secure-store | Rotated on each use, 30 days max | Server rotation | Never AsyncStorage (AR-38) |
| Device ID | Identifier | expo-secure-store | Install lifetime | Sent on login and device registration | Stable device identity |
| Push token | Server record | Server Device row | Until invalid or logout | Re-registered each launch | Tokens change |
| Active team ID | Client | Zustand, saved to AsyncStorage | Until logout | Local only | Needed outside React |
| Upcoming shifts | Server, persisted | TanStack Query \+ AsyncStorage persister | 7 days or until logout | Refetch on stale, foreground, reconnect | Offline requirement |
| Calendar windows | Server | TanStack Query memory | 30 min | Invalidated on mutations and focus | Fresh enough, not offline |
| Activity feed | Server | TanStack Query memory | 10 min | Pull to refresh | Large, volatile |
| Roster | Server | TanStack Query memory | 30 min | Invalidated on membership change |  |
| Swaps | Server | TanStack Query memory | 10 min | Focus, mutations, push |  |
| Settings | Server (source of truth) | TanStack Query memory | 1 day | Launch, foreground, reconnect | Cross-device (AR-24) |
| Subscription and ledger | Server | TanStack Query memory | 5 min | Always revalidated | Never cached stale (AR-12 spirit) |
| Form drafts | Client | React component state | Screen lifetime | None | Short-lived |
| Calendar view and date | Client | Zustand | Session | None | UI preference |
| Network status | Client | NetInfo into TanStack online manager | Live | Triggers refetch | Offline handling |
| Idempotency key for an action | Client | Mutation variables | One user action | Sent in header | Safe retries |

## **7.10 Observability (AR-16)**

**Request log (every request).** requestId, userId, teamId (if any), method, route (pattern), status, durationMs, result (ok, error code), dbTarget, ipHash. Request IDs are returned in the X-Request-Id response header and in every error body.

**Job log (every attempt).** queue, jobName, jobId, attempt, requestId, teamId, outcome, durationMs, error.

**Payment trace.** Every payment-related log line also carries paymentAttemptId, providerReference, idempotencyKey, and (for webhooks) providerEventId. A runbook query (documented in ARCHITECTURE.md) answers "what happened to this user's payment at 3:14 pm" by joining logs, PaymentAttempt, WebhookEvent, and LedgerEntry for a user and time window. A small script payment-trace prints that timeline \[ASSUMPTION\].

**Redaction.** Logs never contain passwords, tokens, reset or magic or invite secrets, authorization codes, or full webhook payloads.

**Error tracking.** Sentry on the server (including workers) and on the app. Server events include request ID and user ID (no email). \[ASSUMPTION\] Sentry's free plan is enough for the project.

**Log storage.** Searchable logs (host logs or a log drain) must exist for the payment trace. This is checklist item 13\.

# **8\. Authentication and Security**

## **8.1 Token model**

| Token | Form | Lifetime | Storage (device) | Storage (server) | Revocation |
| :---- | :---- | :---- | :---- | :---- | :---- |
| Access | Signed JWT with sub, sid, epoch | 15 min | Memory; secure store for restart | None | authEpoch bump rejects older tokens |
| Refresh | 256-bit random string | 30 days absolute, one use | expo-secure-store | SHA-256 hash in RefreshToken with familyId, usedAt, revokedAt | Reuse revokes family; logout revokes family; logout-all revokes all |
| Magic link | 256-bit random | 10 min, one use | None (email link) | Hash in MagicLinkToken | Used or expired |
| Email verification | 256-bit random (ev_ prefix) | 24 hours, one use | None (email link) | Hash in MagicLinkToken | Used or expired |
| Password reset | 256-bit random | 30 min, one use | None (email link) | Hash in PasswordResetToken | Used, expired, or superseded |
| Invite | \<teamId\>.\<256-bit random\> | 7 days, one use | None | Hash in Invite | Used, revoked, expired |

**Answer to "your access token is stolen" (interview Q3).** The attacker can act as that user until the token expires, at most 15 minutes, unless the user logs out of all devices or resets the password. Those actions raise authEpoch, so the server rejects the old token on the next request. The attacker cannot renew it without the refresh token. If the refresh token was also stolen, the first legitimate refresh or the attacker's refresh triggers reuse detection, which revokes the family.

## **8.2 Refresh rotation sequence**

103. Client sends refresh token R1.  
104. Server hashes it, finds the row, checks not revoked, not used, not expired.  
105. Server marks R1 used, creates R2 in the same family, returns new access token and R2.  
106. If R1 arrives again, the server sees usedAt set, revokes the entire family, logs refresh\_reuse\_detected, returns 401 REFRESH\_REUSED.  
107. The app signs out and clears local data.

## **8.3 Password reset and magic link**

* The request endpoints return the same 202 for any email (FR-012).  
* Tokens are single-use and stored only as hashes.  
* A new request for the same user invalidates older unused tokens.  
* Confirming a reset revokes all refresh tokens and bumps authEpoch.  
* Email links are HTTPS pages on the backend that redirect to rota://reset-password/\<token\> or rota://magic/\<token\>. Tokens are placed in URL fragments, which browsers do not send in HTTP requests. Pages read the fragment and open the app deep link. Responses use Referrer-Policy: no-referrer and Cache-Control: no-store; email click tracking is disabled. Verify with T-SEC-04 that sample access logs contain no token.

## **8.4 Rate limits (Redis) (AR-13, AR-45)**

Strict limits key on account or device; IP limits are flood guards only. Use login IP 200 per 15 minutes and email 5 per 15 minutes; sign-up IP 100 per hour; invite preview/accept IP 200 per hour; refresh IP 600 per hour. Add T-RATE-04: 12 sign-ups with different emails from one IP all succeed.

Rate limits live in Redis using a sliding-window or fixed-window counter (library is an \[ASSUMPTION\], such as rate-limiter-flexible). An in-memory counter is not allowed. Responses use 429 with Retry-After. All numbers are \[ASSUMPTION\] starting values.

| Endpoint group | Key | Limit |
| :---- | :---- | :---- |
| Login | IP | 200 per 15 min |
| Login | email | 5 per 15 min |
| Sign-up | IP | 100 per hour |
| Google OAuth sign-in / signup | IP / account | 60 per hour / 15 per hour |
| Email verification request (resend) | IP / email | 10 per hour / 3 per hour |
| Email verification confirm | IP | 20 per hour |
| Password reset request | IP / email | 10 per hour / 3 per hour |
| Password reset confirm | IP | 10 per hour |
| Refresh | device / IP | 30 per hour / 120 per hour |
| Invite create | user / team | 20 per hour / 50 per day |
| Invite preview and accept | IP | 200 per hour |
| Payment initiation (checkout, change, retry) | user / team | 5 per min and 20 per hour / 30 per day |
| Activity feed and calendar (expensive) | user | 120 per min |
| General API | user / IP | 300 per min / 600 per min |
| Webhook endpoint | IP | 1,000 per min (verif-hash check is the real gate) |

**Redis outage behavior `[ASSUMPTION]`.** Payment initiation and password reset fail closed (503). Other endpoints fail open and log an alert. Documented as a trade-off in SECURITY.md.

**Load-test note.** One test machine sends 200 virtual users from one IP. The per-IP limits would block the test. The load-test environment raises limits through a configuration flag that is **disabled in production**, and the report states this.

## **8.5 Invite deep links**

* Email and link invites use an HTTPS URL on the backend (https://<backend>/i#<token>). The page redirects to rota://invite/<token> and shows an "Open Rota" button and install instructions for people without the app [ASSUMPTION].  
* The app calls the preview endpoint (team name, role) and shows a confirmation screen.  
* If signed out, the app keeps the token in memory, sends the user through sign-up or login, then accepts and sets the active team to the invite's team.  
* Android App Links (verified HTTPS links) are [OPTIONAL].

## **8.6 Secrets and EXPO_PUBLIC_ variables (AR-46)**

Anything in a mobile bundle is public. All payment calls happen on the server. The server alone holds: JWT signing secret, database URLs, Redis URL, Flutterwave secret key (FLW_SECRET_KEY) and webhook secret hash (FLW_SECRET_HASH), email API key, encryption key for the saved payment authorization, Sentry auth token (build time), and the Expo access token (CI).

**Complete list of `EXPO_PUBLIC_` variables.**

| Variable | Value | Why it is safe to expose |
| :---- | :---- | :---- |
| EXPO_PUBLIC_API_BASE_URL | Public backend URL | Anyone can see it by watching network traffic. It grants no access. |
| EXPO_PUBLIC_APP_ENV | development or production label | A label with no secret |
| EXPO_PUBLIC_SENTRY_DSN | Sentry project DSN | A DSN is designed to be public. It only allows sending events. Server-side filters and rate limits limit abuse. |
| EXPO_PUBLIC_EAS_PROJECT_ID | Expo project identifier | Public identifier needed to request a push token. It carries no credentials. |

No payment public key is needed because checkout is started by the server and opened from a returned URL. Any new EXPO_PUBLIC_ variable needs a row in this table. A CI check fails the build if the bundle or .env files contain strings that look like secret keys (for example prefixes such as sk_) or variable names containing SECRET, PRIVATE, or PASSWORD.

## **8.7 SECURITY.md plan: threats and mitigations (AR-47)**

The assessment needs at least 8 threats. This plan lists 16.

| # | Threat | Mitigation | Evidence |
| :---- | :---- | :---- | :---- |
| 1 | Stolen access token | 15-minute lifetime, authEpoch revocation, HTTPS, tokens never logged | T-AUTH-05 |
| 2 | Stolen or replayed refresh token | Rotation, reuse detection, family revoke, secure storage | T-AUTH-02, T-AUTH-03 |
| 3 | Credential stuffing and brute force | Redis rate limits per IP and per email, Argon2id, uniform error messages | T-RATE-01 |
| 4 | Reset or magic-link token theft and replay | Hashed, single-use, short expiry, earlier tokens invalidated | T-AUTH-07, T-AUTH-08 |
| 5 | Staff calling manager endpoints directly (broken function-level access) | Central policy, server-side checks on every route, route-inventory test | T-PERM-01 to T-PERM-16 |
| 6 | Cross-team access by guessing IDs (IDOR) | Team ID from verified path on every query, 404 for foreign objects | T-ISO-01 to T-ISO-10 |
| 7 | Secrets in the app bundle | Only four public variables, all payment calls on server, CI scan | T-SEC-01 |
| 8 | Forged or replayed webhooks | verif-hash constant-time check, mandatory API verification (GET /v3/transactions/{id}/verify), event deduplication (event:data.id), tx_ref and exact amount/currency validation | T-WH-01 to T-WH-05, T-PAY-07, T-PAY-08 |
| 9 | Double charge from retries or double taps | Idempotency keys, unique provider reference, database constraints | T-IDEM-01 to T-IDEM-04 |
| 10 | Seat-limit bypass through race conditions | Transaction with row lock, count inside the lock | T-SEAT-02 |
| 11 | Invite link guessing or abuse | 256-bit token, hashed, expiry, single use, email match for email invites, rate limits | T-INV-01 to T-INV-04 |
| 12 | SQL injection | Prisma parameterization, tagged-template raw queries only, Zod validation | T-SEC-02 (lint and test) |
| 13 | Push notifications reaching the wrong person | Token bound to device, reassigned on new login, deleted on logout | T-NOTIF-10 |
| 14 | Sensitive data in logs | Redaction rules, tests that scan sample logs | T-SEC-03 |
| 15 | Ledger tampering | Database trigger blocks UPDATE and DELETE, privileges revoked for the app role | T-LEDGER-01 to T-LEDGER-03 |
| 16 | Abuse of expensive endpoints | Page-size and window caps, rate limits | T-RATE-02 |

Also documented as known limits: account enumeration at sign-up (FR-015), unverified account restrictions tracked under OQ-AUTH-02 (FR-005a), and a custom-scheme deep link that another app could register (mitigated by single-use short-lived tokens and HTTPS landing pages).

# **9\. Business Model**

## **9.1 Revenue model**

Rota earns a monthly subscription per team. Price depends on the plan, and a team can buy extra seats on the Team and Business plans. There is no free tier, trial, or per-use charge. \[PROPOSED\] (no trial, no automatic refunds).

## **9.2 Plans and prices (AR-57)**

Prices are stored as integer cents. The server is the only source of prices.

| Plan | Monthly price | Cents | Seats included | Extra seat per month | Extra seat cents |
| :---- | :---- | :---- | :---- | :---- | :---- |
| Starter | \$20 | 2000 | Up to 5 | Not available | none |
| Team | \$50 | 5000 | Up to 15 | \$3 | 300 |
| Business | \$120 | 12000 | Up to 40 | \$2 | 200 |

monthlyTotal(plan, extraSeats) \= basePriceCents \+ extraSeats x extraSeatPriceCents

Examples: Team with 3 extra seats \= 5000 \+ 900 \= 5900\. Business with 5 extra seats \= 12000 \+ 1000 \= 13000\. Starter with any extra seats is invalid.

**Currency.** These prices are USD cents. The transaction currency in the provider's test mode is decided after verification (OQ-02). The PRD does not convert to NGN and does not assume an exchange rate.

## **9.3 Seat rules**

| Rule | Detail | Label |
| :---- | :---- | :---- |
| Seat limit | included seats \+ purchased extra seats | AR-55, AR-57 |
| Seats in use | Active memberships (Owner, Managers, Staff) \+ pending unexpired invites | \[ASSUMPTION\] OQ-06 |
| Starter | Hard limit of 5\. No extra seats. | AR-57 |
| Team extra seats | Priced at 300 cents each. No mandatory cap. Any cap is configurable and enforced server-side. | \[PROPOSED\] |
| Business extra seats | Priced at 200 cents each above 40 included | AR-57 |
| Invite | Refused when seats in use equals the seat limit | AR-55 |
| Accept | Re-checked in a transaction holding a lock on the subscription row | \[ASSUMPTION\] |
| Remove seats | Allowed only if new limit is at least seats in use | \[ASSUMPTION\] |
| Downgrade | Refused if seats in use exceed the target plan's seat limit | \[ASSUMPTION\] |
| Enforcement | Server only. The app may show limits but never decides them. | AR-55 |

## **9.4 Policy summary: assessment versus proposal**

| Policy | Value | Label |
| :---- | :---- | :---- |
| Plan prices, seats, extra seat prices | Table above | \[ASSIGNMENT\] |
| Proration implemented on the server | Yes | \[ASSIGNMENT\] |
| Downgrade applies at the end of the period | Yes (assessment scenario states the app would do this) | \[ASSIGNMENT\] |
| Grace period for failed renewals | "A set number of days" | \[ASSIGNMENT\] (number not specified in the supplied text) |
| Grace period length | 3 days | \[PROPOSED\] from the task brief (BR-xx) (BR-01) |
| Owner notifications and restricted access after grace | Required | \[ASSIGNMENT\] |
| No free trial | v1 | \[PROPOSED\] |
| No automatic refunds | v1 | \[PROPOSED\] |
| Cancellation | Stops renewal, access continues to period end | \[PROPOSED\] |
| Seat removal creates a credit used at next renewal | Yes | \[ASSUMPTION\] |
| New team before first payment | Restricted until a plan is paid | \[ASSUMPTION\] OQ-07 |
| Restricted mode | Read-only for all roles; Owner can pay | \[ASSUMPTION\] |

## **9.5 Subscription lifecycle**

| State | Meaning | Access |
| :---- | :---- | :---- |
| NO\_SUBSCRIPTION | Team created, nothing paid yet | Restricted |
| ACTIVE | Paid and within the period | Full |
| PAST\_DUE | Renewal failed, inside the 3-day grace period | Full (grace) |
| RESTRICTED | Grace expired unpaid | Restricted |
| CANCELED | Cancelled and period ended | Restricted |

Flags and fields on an active subscription: cancelAtPeriodEnd, a pending change (plan and extra seats that start at the next period), graceEndsAt.

| From | Event | To |
| :---- | :---- | :---- |
| NO\_SUBSCRIPTION | Verified payment for first checkout | ACTIVE (period starts at the payment time) |
| ACTIVE | Renewal succeeds | ACTIVE (new period) |
| ACTIVE | Renewal fails | PAST\_DUE |
| PAST\_DUE | Payment succeeds within grace | ACTIVE |
| PAST\_DUE | Grace ends unpaid | RESTRICTED |
| RESTRICTED | Verified payment | ACTIVE |
| ACTIVE with cancel flag | Period ends | CANCELED |
| CANCELED | Verified payment for a new checkout | ACTIVE |

RESTRICTED is derived: it holds when the current time is past graceEndsAt while the last charge is unpaid. A sweeper stores the derived value so queries stay simple.

## **9.6 Proration formula and rounding rule (AR-48, AR-49)**

Configuration: MIN\_CHARGE\_CENTS defaults to 0\. If a provider minimum charge is verified in Phase P0, prorations below that minimum are deferred to the next renewal as a ledger charge; do not assume a provider minimum without verification.

**Billing period.** Each period runs from periodStart (inclusive) to periodEnd (exclusive), in UTC dates. The period is one calendar month anchored on the subscription start date, with the day clamped to the month length (31 Jan becomes 28 Feb) \[ASSUMPTION\].

**Inputs.**

| Symbol | Meaning |
| :---- | :---- |
| D | Days in the period (periodEnd \- periodStart in whole days) |
| elapsed | Whole UTC days from periodStart's date to the change's date |
| R | Days remaining, **including the day of the change**: R \= D \- elapsed |
| oldTotal | monthlyTotal of the plan and seats in effect now |
| newTotal | monthlyTotal of the plan and seats after the change |

The change day counts as remaining. In the assessment example the period starts on the 1st, the change happens on the 11th, and 20 of 30 days remain: elapsed \= 10, R \= 20. A change on the first day has R \= D. A change on the last day has R \= 1.

**Formula (integer arithmetic only).**

chargeForNew \= floor(newTotal \* R / D)  
creditForOld \= floor(oldTotal \* R / D)  
net          \= chargeForNew \- creditForOld

**Rounding rule.** Round **down** (floor) each component, as in the assessment's worked example. Do the multiplication first, then an integer division. Never use floating point. Because each part is floored separately, net can differ from the exact value by up to 1 cent. Floored credits favor the business slightly. Floored charges favor the customer slightly.

**Applying \`net\`.**

| Result | Action |
| :---- | :---- |
| net \> 0 | Charge net cents now. The change takes effect when the payment is verified. |
| net \== 0 | No payment. Apply the change at once. |
| net \< 0 | Create a credit of abs(net) cents (ledger PRORATION\_CREDIT). No cash is refunded. The credit applies at the next renewal. Used for seat removal. |

Plan downgrades do not use this formula to charge anything. They are scheduled for the period end (FR-092).

**Worked examples.**

108. **Assessment example.** Starter (5 seats) to Team, 30-day period, change on the 11th, R \= 20. oldTotal \= 2000, newTotal \= 5000. chargeForNew \= floor(5000 x 20 / 30\) \= floor(3333.33) \= 3333. creditForOld \= floor(2000 x 20 / 30\) \= floor(1333.33) \= 1333. net \= 2000 cents (\$20.00).  
109. **Interview question.** Team customer adds 3 extra seats with 12 days left in a 30-day period. oldTotal \= 5000, newTotal \= 5900. chargeForNew \= floor(5900 x 12 / 30\) \= 2360. creditForOld \= floor(5000 x 12 / 30\) \= 2000. net \= 360 cents (\$3.60). This assumes the 3 seats are beyond the 15 included, which is how the assessment prices extra seats.  
110. **Seat removal on the last day.** Team with 3 extra seats removes 1, R \= 1, D \= 30. oldTotal \= 5900, newTotal \= 5600. chargeForNew \= floor(5600 / 30\) \= 186. creditForOld \= floor(5900 / 30\) \= 196. net \= \-10, a credit of 10 cents.

## **9.7 Change rules**

| Change | When it takes effect | Money now | Notes |
| :---- | :---- | :---- | :---- |
| Upgrade to a higher plan | After verified payment | net from the formula | Seats may change in the same request. Both are in newTotal. |
| Add extra seats | After verified payment | net | Seat limit rises only after payment succeeds |
| Remove extra seats | Immediately | Credit of abs(net) | Refused if new limit is below seats in use |
| Downgrade to a lower plan | At period end | 0 | Refused if seats in use exceed the target plan limit. Owner can cancel the scheduled downgrade. |
| Cancel | Period end (stops renewal) | 0 | Access remains until the period ends |
| Two changes in one period | Each applies in turn | Each uses the state in effect when it happens | Covered by tests |

**Quote binding.** A quote stores R, D, totals, and the target state. It expires after 15 minutes \[ASSUMPTION\]. Confirming uses the stored numbers, so the amount charged equals the amount the Owner saw even if the webhook arrives after midnight.

**Concurrency.** Billing changes for one team take a Redis lock lock:billing:{teamId}; database correctness is enforced by SELECT ... FOR UPDATE on the Subscription row. A second change while one is running gets 409 BILLING\_BUSY.

## **9.8 Renewal, credits, and failed renewals**

**Renewal.** At period end the server applies any pending change, computes total \= monthlyTotal(...), subtracts available credit (credit \= min(balance, total)), and charges total \- credit cents. If the result is 0, no payment is made and the period advances.

**Credit balance.** balance \= SUM(creditDeltaCents) over the team's ledger. It is computed from the ledger on demand and never cached (AR-12).

**Failed renewal timeline** (grace of 3 days \[PROPOSED\]).

| Time after failure | State | Owner notification | Access |
| :---- | :---- | :---- | :---- |
| Day 0 | PAST\_DUE | "Payment failed" | Full |
| Day 1 | PAST\_DUE | Reminder | Full |
| Day 2 | PAST\_DUE | Final warning (quiet-hours bypass is \[OPEN-Q\] OQ-03) | Full |
| Day 3 (grace end) | RESTRICTED | "Access restricted" | Restricted |

If the Owner pays during grace, the team returns to ACTIVE with the same period. If a delayed notice would land after restriction because of quiet hours, OQ-03 decides the rule.

**Restricted mode matrix.**

| Capability | Restricted (all roles) | Owner extra |
| :---- | :---- | :---- |
| Sign in, view schedule, calendar, feed, swaps, roster | Allowed (read-only) |  |
| Edit own settings, devices, logout | Allowed |  |
| Create, edit, delete shifts | 402 TEAM\_RESTRICTED |  |
| Request, respond to, decide, cancel swaps | 402 |  |
| Create invites, change roles, remove members | 402 |  |
| Billing screen, checkout, retry payment | Hidden or refused for non-Owners | Allowed |

## **9.9 Ledger design (AR-54)**

The ledger is an append-only table. Every charge, credit, and refund is a row. Nothing is edited or deleted. Corrections are new rows that point to the row they correct (reversesEntryId). The subscription's plan, seats, period, and status can be rebuilt by replaying the rows in order.

**Entry kinds.**

| Kind | amountCents (cash, \+ charged, \- refunded) | creditDeltaCents | Records |
| :---- | :---- | :---- | :---- |
| PERIOD\_CHARGE | Cash actually charged (total minus credit applied) | minus credit applied | New period start and end, plan, seats |
| PRORATION\_CHARGE | net charged | 0 | New plan and seats effective now |
| PRORATION\_CREDIT | 0 | plus abs(net) | New seats effective now |
| REFUND | negative cash | 0 | Manual only in v1 |
| ADJUSTMENT | any | any | Correction; references reversesEntryId |
| PAYMENT\_FAILED | 0 | 0 | Marks grace start |
| PLAN\_CHANGE\_SCHEDULED | 0 | 0 | Pending plan and seats and effective date |
| CANCEL\_REQUESTED | 0 | 0 | Marks cancel flag |

Zero-amount marker rows let the replay see lifecycle events. \[ASSUMPTION\].

Every row stores the plan, extra seats, period start, period end, and effectiveAt that apply **after** the event, so replay needs no other table. Rows created from webhooks store sourceEventId. A unique index on (sourceEventId, kind) blocks duplicates.

**Enforcement.** A database trigger rejects UPDATE, DELETE, and TRUNCATE on the ledger. The application's database role also lacks those privileges. Tests prove both (T-LEDGER-01 to T-LEDGER-03).

**Rebuild.** A pure function rebuildSubscription(ledgerRows) returns {planTier, extraSeats, periodStart, periodEnd, pendingChange, cancelAtPeriodEnd, graceStartedAt, creditBalanceCents}. A test compares it with the stored Subscription row after every scenario (T-LEDGER-04).

## **9.10 Checkout and payment flow**

**Official Flutterwave v3 documentation sources.**
* Standard hosted checkout: `POST https://api.flutterwave.com/v3/payments`
* Transaction verification by ID: `GET https://api.flutterwave.com/v3/transactions/{id}/verify`
* Transaction verification by reference: `GET https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref={tx_ref}`
* Webhook authentication: `verif-hash` HTTP header matching configured secret hash
* Tokenized charges (saved authorizations): `POST https://api.flutterwave.com/v3/tokenized-charges`

**Amount representation and integer-cents conversion rules (no floating-point math).**
* Rota stores all catalogue prices, proration quotes, and ledger amounts as **integer USD cents** (`amountCents`). Floating-point numbers are forbidden in financial calculation (NFR-011).
* Flutterwave API v3 expects payment amounts as **major currency units** (e.g. `20.00` for $20.00 USD).
* Conversion from integer cents to the major unit decimal string is calculated strictly using integer quotient and remainder:
  `dollars = Math.trunc(amountCents / 100); cents = Math.abs(amountCents % 100); majorAmountString = `${dollars}.${cents.toString().padStart(2, '0')}`;` (e.g. `2000` produces `"20.00"`).
* When converting Flutterwave's verified amount response back to integer cents, the server parses the decimal string directly to eliminate IEEE-754 floating-point drift:
  `[d, c = ''] = String(response.data.amount).split('.'); verifiedCents = Number(d) * 100 + Number(c.padEnd(2, '0').slice(0, 2));`

**First payment flow.**

111. Owner picks plan and extra seats. App calls `POST /v1/teams/:teamId/subscription/checkout` with an `Idempotency-Key`.  
112. Server computes the integer cents. It creates a `PaymentAttempt` (`PENDING`, unique `providerReference` = `tx_ref` formatted as `rota_tx_<uuid>`). It formats the major unit amount string and calls `POST https://api.flutterwave.com/v3/payments` with `tx_ref`, `amount`, `currency`, `redirect_url` (`rota://billing/return`), `customer`, and `meta`. Flutterwave returns the hosted checkout URL (`data.link`). Server returns `{ paymentAttemptId, checkoutUrl, reference: tx_ref }`.  
113. The app opens the checkout URL in an in-app browser. The user pays in test mode.  
114. Flutterwave redirects back (deep link `rota://billing/return?status=...&tx_ref=...`). The app does **not** trust this redirect. It displays "Processing payment..." and polls `GET /v1/teams/:teamId/payments/:paymentAttemptId` and `GET /v1/teams/:teamId/subscription`.  
115. Flutterwave delivers an authenticated webhook (`charge.completed`) to `POST /v1/webhooks/flutterwave`. The pipeline in 6.5 verifies the `verif-hash` header against `process.env.FLW_SECRET_HASH` in constant time, records the `WebhookEvent` with composite deduplication, returns 200 within 2 seconds, and enqueues a background job.  
116. The background job executes mandatory server-side verification: `GET https://api.flutterwave.com/v3/transactions/{id}/verify`. It validates: (1) `response.data.status === "successful"`, (2) `response.data.tx_ref === paymentAttempt.providerReference`, (3) `response.data.currency === paymentAttempt.providerCurrency`, and (4) exact amount match (`verifiedCents === paymentAttempt.amountCents`). Underpayments (`AMOUNT_MISMATCH_UNDERPAYMENT`) are rejected. Overpayments (`AMOUNT_MISMATCH_OVERPAYMENT`) are rejected from automated activation, flagged, and held for manual operational review. Only on exact match does the server write ledger rows, update the subscription projection to `ACTIVE`, and store the saved card token.  
117. The app's polling detects the `ACTIVE` subscription and updates the screen.

**Event deduplication vs transaction-level idempotency.**
* **Webhook event deduplication**: Deduplicates individual webhook deliveries on `(provider, providerEventId)` where `providerEventId` is composite `${event}:${data.id}` (or provider event UUID if available). This guarantees duplicate delivery of the same event is ignored while preserving distinct events on the same transaction (e.g. charge, refund, reversal).
* **Transaction idempotency**: Guarded by unique `providerReference` (`tx_ref`) on `PaymentAttempt`, unique index on `(sourceEventId, kind)` on `LedgerEntry`, and database row locks (`SELECT ... FOR UPDATE` on `Subscription` and `PaymentAttempt`). A payment attempt transitions to terminal state and writes to the ledger exactly once.

**Abandoned checkouts and sweeper reconciliation.**
* For each `PENDING` payment attempt older than 1 hour where no webhook arrived, a maintenance sweeper calls `GET https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref={tx_ref}`.
* If Flutterwave reports successful payment with exact amount and currency match, the sweeper processes activation.
* If unpaid, failed, or 404, the sweeper marks the attempt `ABANDONED`.
* If a late webhook arrives for an `ABANDONED` attempt, the worker re-verifies via the verification API; if valid and amounts match exactly, the payment is safely applied.

**Saved payment method and renewals.**
* Renewals and mid-cycle charges attempt repeat debits via Flutterwave tokenized charges (`POST https://api.flutterwave.com/v3/tokenized-charges`) using the stored `card.token`. The token is stored encrypted at rest [ASSUMPTION].
* Whether Flutterwave test mode permits automated recurring token debits without user OTP redirection is [UNVERIFIED] (OQ-02, checklist item 15). If test-mode tokenization requires user authentication, renewals fall back to an Owner-prompted hosted checkout for the amount due.

## **9.11 App store billing note (README section, AR-08)**

The README must explain how Apple and Google in-app purchase rules would affect Rota in production. The assessment says physical goods and real-world services can generally use other processors while many digital subscriptions sold inside an app need the store's billing. Rota sells a business software subscription, so the README must discuss:

* Whether a per-seat business subscription bought in the app counts as a digital subscription under current Apple and Google rules.  
* Options: store billing (difficult for per-seat and proration), purchasing on the web with the app only reading the subscription state, or region-specific link-out exceptions.  
* Fees and review risk.  
* What would change in Rota's code (hide checkout in the app, add receipt validation, or move billing to a web page).

Current store policy text is \[UNVERIFIED\] and must be checked before the README is written.

# **10\. API Design**

## **10.1 Conventions**

| Topic | Rule |
| :---- | :---- |
| Base path | /v1 |
| Format | JSON, UTF-8. Times are ISO 8601 UTC strings. Money is integer cents. IDs are UUID strings. |
| Auth | Authorization: Bearer \<accessToken\> unless marked public |
| Validation | Zod on body, query, and path params for every route (AR-06). Failures return 400 VALIDATION\_ERROR with field details. |
| Errors | { "error": { "code", "message", "requestId", "details?" } } |
| Request ID | X-Request-Id returned on every response |
| Idempotency | Idempotency-Key: \<uuid\> header on payment-creating and swap-creating requests (6.8) |
| Rate limits | 429 with Retry-After (8.4) |
| Team routes | /v1/teams/:teamId/... pass the membership and role guard. Non-members get 404\. |
| Restricted teams | Mutating team routes return 402 TEAM\_RESTRICTED except Owner billing routes |
| Server time | List responses for shifts include serverTime for "last updated" |

## **10.2 Shared schemas (response shapes)**

| Schema | Fields |
| :---- | :---- |
| User | id, email, displayName, createdAt |
| Team | id, name, myRole, accessState (ACTIVE, GRACE, RESTRICTED, NO\_SUBSCRIPTION) |
| Member | userId, displayName, role, joinedAt |
| Invite | id, channel, email?, role, status, expiresAt, createdAt |
| Shift | id, teamId, assigneeUserId, assigneeName, startsAt, endsAt, title?, notes?, version, activeSwapStatus?, createdAt, updatedAt |
| ActivityItem | id, type, createdAt, actor {userId, name}, shiftId?, swapId?, summary (snapshot of times, names) |
| Swap | id, shiftId, shiftSnapshot {startsAt, endsAt, title}, requesterUserId, targetUserId, status, requesterNote?, decisionReason?, createdAt, updatedAt |
| Settings | timeZone {value, updatedAt}, language {…}, theme {…}, quietHours {enabled, start, end, updatedAt}, notify {shifts {…}, swaps {…}, billing {…}} |
| Plan | tier, monthlyCents, includedSeats, extraSeatCents? |
| Subscription | status, planTier?, extraSeats, seatLimit, seatsUsed, currentPeriodStart?, currentPeriodEnd?, cancelAtPeriodEnd, pendingChange?, graceEndsAt?, creditBalanceCents |
| Quote | quoteId, kind, from, to, periodDays, daysRemaining, chargeNowCents, creditCents, nextRenewalCents, effective (NOW or PERIOD\_END), expiresAt |
| LedgerEntry | id, kind, amountCents, creditDeltaCents, planTier?, extraSeats?, effectiveAt, createdAt, reversesEntryId? |

## **10.3 Key request constraints**

| Field | Constraint |
| :---- | :---- |
| email | valid email, max 254, lower-cased |
| password | 10 to 128 characters |
| displayName | 1 to 60 characters |
| deviceId | UUID generated by the app |
| timeZone | valid IANA name |
| team.name | 2 to 60 characters |
| shift.title / notes | max 60 / max 500 |
| shift.startsAt, endsAt | ISO UTC; end after start; duration at most 24 h; new shift not in the past |
| limit (feed) | integer 1 to 50, default 20 |
| from, to (calendar) | window at most 42 days |
| quietHours.start, end | HH:mm; start not equal to end |
| extraSeats | integer at least 0; Starter must be 0 |
| Idempotency-Key | UUID v4 |

## **10.4**

Add POST /v1/me/password with body { currentPassword?, newPassword }. currentPassword is required only if the account already has a password. On success return 204, revoke other sessions, and increment authEpoch. Endpoint inventory

Role column: public, user (any signed-in user), member (any team member), or named roles. "Idem." marks idempotency behavior. Every route also takes Zod-validated params and returns the shared error format.

**Authentication and account**

| Method and path | Auth / role | Request body | Success response | Error cases | Idem. / limits |
| :---- | :---- | :---- | :---- | :---- | :---- |
| POST /v1/auth/signup | public | {email, password, displayName, deviceId, timeZone?, inviteToken?} | 201 {user, accessToken, refreshToken, teams} | 400 (validation, password policy), 409 EMAIL_UNAVAILABLE, 410 invite invalid, 429 | Sign-up limit; Confirm Password validated client & server, not persisted; for newly registered user without team, teams is strictly [] |
| POST /v1/auth/login | public | {email, password, deviceId} | 200 {user, accessToken, refreshToken, teams} | 400, 401 INVALID_CREDENTIALS, 429 | Login limits; anti-enumeration |
| POST /v1/auth/google | public | {idToken, deviceId, inviteToken?} | 200 / 201 {user, accessToken, refreshToken, teams} | 400, 401 INVALID_GOOGLE_TOKEN, 409 ACCOUNT_LINK_REQUIRED, 429 | Google OAuth sign-in / signup limit |
| POST /v1/auth/verify-email/request | public | {email} | 202 ACCEPTED | 400, 429 | Rate limited; generic safe response |
| POST /v1/auth/verify-email/confirm | public | {token} | 200 {verified: true} | 400 TOKEN_INVALID, 429 | Single-use expiring token |
| POST /v1/auth/refresh | public (refresh token) | {refreshToken, deviceId} | 200 {accessToken, refreshToken} | 401 REFRESH_INVALID, 401 REFRESH_REUSED | Single-use rotating token |
| POST /v1/auth/logout | user | {refreshToken} | 204 | 401 | Repeat is a no-op |
| POST /v1/auth/logout-all | user | {} | 204 | 401 | Repeat is a no-op; increments authEpoch |
| POST /v1/auth/password-reset/request | public | {email} | 202 ACCEPTED | 400, 429 | Reset limits; generic safe anti-enumeration |
| POST /v1/auth/password-reset/confirm | public | {token, newPassword} | 204 | 400 TOKEN_INVALID (expired, reused, policy violation), 429 | Single-use token; invalidates sessions, increments authEpoch |
| GET /v1/me | user | none | 200 {user, teams: Team[]} | 401 | none |
| PUT /v1/me/devices/:deviceId | user | {expoPushToken, platform, appVersion} | 200 {deviceId} | 422 INVALID_PUSH_TOKEN | PUT is idempotent |
| DELETE /v1/me/devices/:deviceId | user | none | 204 | 404 | Repeat is a no-op |
| GET /v1/me/settings | user | none | 200 Settings | 401 | none |
| PATCH /v1/me/settings | user | partial settings | 200 Settings | 422 INVALID_TIME_ZONE, 422 QUIET_HOURS_INVALID | Same values give same result |

**Teams, members, invites**

| Method and path | Auth / role | Request body | Success response | Error cases | Idem. / limits |
| :---- | :---- | :---- | :---- | :---- | :---- |
| POST /v1/teams | user | {name} | 201 {team, membership} | 400, 429 | General limit; atomic shard creation of Team + Owner Membership; idempotent UserTeam directory write |
| GET /v1/teams | user | none | 200 {teams: Team[]} (from directory) | 401 | none; onboarding gate if empty |
| GET /v1/teams/:teamId | member | none | 200 Team | 404 | none |
| GET /v1/teams/:teamId/members | member | none | 200 {members: Member[]} (cached) | 404 | none |
| PATCH /v1/teams/:teamId/members/:userId | Owner | {role: MANAGER or STAFF} | 200 Member | 403, 404, 409 CANNOT_CHANGE_OWNER, 402 | none; role must be MANAGER or STAFF |
| DELETE /v1/teams/:teamId/members/:userId | Owner | none | 204 | 403, 404, 409 CANNOT_REMOVE_OWNER, 409 MEMBER_HAS_UPCOMING_SHIFTS, 402 | none; cancels pending swaps, frees seat |
| POST /v1/teams/:teamId/invites | Owner | {channel: EMAIL or LINK, email?, role: MANAGER or STAFF} | 201 {invite, url} | 403, 402, 409 SEAT_LIMIT_REACHED, 429 | Invite limits; checks seat capacity |
| GET /v1/teams/:teamId/invites | Owner | query status? | 200 {invites} | 403 | none |
| DELETE /v1/teams/:teamId/invites/:inviteId | Owner | none | 204 | 403, 404 | Repeat is a no-op; frees seat |
| GET /v1/invites/:token/preview | public | none | 200 {teamName, role, expiresAt} | 410 INVITE_UNAVAILABLE, 429 | Preview limit |
| POST /v1/invites/accept | user | {token} | 200 {team, membership} | 403 INVITE_EMAIL_MISMATCH, 409 SEAT_LIMIT_REACHED, 410, 429 | Validates authenticated identity matches invite; locks subscription row |

**Shifts, activity**

| Method and path | Auth / role | Request body | Success response | Error cases | Idem. / limits |
| :---- | :---- | :---- | :---- | :---- | :---- |
| GET /v1/teams/:teamId/shifts | member | query from, to, assigneeId? | 200 {shifts, serverTime} (cached) | 400 WINDOW\_TOO\_LARGE, 404 | Expensive-endpoint limit |
| POST /v1/teams/:teamId/shifts | Owner, Manager | {assigneeUserId, startsAt, endsAt, title?, notes?} | 201 Shift | 403, 402, 409 SHIFT\_OVERLAP, 422 ASSIGNEE\_NOT\_MEMBER, 422 SHIFT\_IN\_PAST | none |
| GET /v1/teams/:teamId/shifts/:shiftId | member | none | 200 Shift | 404 | none |
| PATCH /v1/teams/:teamId/shifts/:shiftId | Owner, Manager | {version, assigneeUserId?, startsAt?, endsAt?, title?, notes?} | 200 Shift | 403, 402, 404, 409 STALE\_VERSION, 409 SHIFT\_OVERLAP | Version check |
| DELETE /v1/teams/:teamId/shifts/:shiftId | Owner, Manager | none | 204 | **403 for Staff**, 402, 404 | Repeat returns 404 |
| GET /v1/teams/:teamId/me/shifts/upcoming | member | none | 200 {shifts, serverTime} | 404 | none |
| GET /v1/teams/:teamId/activity | member | query limit?, cursor? | 200 {items, nextCursor, hasMore} | 400 INVALID\_CURSOR, 404 | Expensive-endpoint limit |

**Swaps**

| Method and path | Auth / role | Request body | Success response | Error cases | Idem. / limits |
| :---- | :---- | :---- | :---- | :---- | :---- |
| POST /v1/teams/:teamId/swaps | member | {shiftId, targetUserId, note?} | 201 Swap | 402, 404, 409 SWAP\_ALREADY\_PENDING, 409 NO\_ELIGIBLE\_APPROVER, 422 NOT\_YOUR\_SHIFT, 422 INVALID\_TARGET | **\`Idempotency-Key\` required**; partial unique index |
| GET /v1/teams/:teamId/swaps | member | query scope: mine or review, status? | 200 {swaps} | 403 for review as Staff | none |
| GET /v1/teams/:teamId/swaps/:swapId | requester, target, Owner, Manager | none | 200 Swap | 404 | none |
| POST /v1/teams/:teamId/swaps/:swapId/respond | target only | {decision: ACCEPT or DECLINE} | 200 Swap | 403, 402, 409 INVALID\_STATE | Conditional update |
| POST /v1/teams/:teamId/swaps/:swapId/cancel | requester only | {} | 200 Swap | 403, 409 INVALID\_STATE | Conditional update |
| POST /v1/teams/:teamId/swaps/:swapId/decision | Owner, Manager (not requester or target) | {decision: APPROVE or REJECT, reason?} | 200 Swap | 403, 402, 409 INVALID\_STATE, 409 SHIFT\_OVERLAP | Conditional update |

**Subscriptions and payments**

| Method and path | Auth / role | Request body | Success response | Error cases | Idem. / limits |
| :---- | :---- | :---- | :---- | :---- | :---- |
| GET /v1/plans | user | none | 200 {plans: Plan\[\]} | 401 | none |
| GET /v1/teams/:teamId/subscription | Owner | none | 200 Subscription (never cached) | 403 | none |
| POST /v1/teams/:teamId/subscription/quote | Owner | {planTier, extraSeats} | 200 Quote | 403, 409 SEAT\_LIMIT\_EXCEEDED, 422 EXTRA\_SEATS\_NOT\_AVAILABLE, 409 NO\_CHANGE | Payment limit |
| POST /v1/teams/:teamId/subscription/checkout | Owner | {planTier, extraSeats} | 201 {paymentAttemptId, checkoutUrl, reference} | 403, 409 ALREADY\_SUBSCRIBED, 409 BILLING\_BUSY, 502 PROVIDER\_ERROR, 429 | **\`Idempotency-Key\` required** |
| POST /v1/teams/:teamId/subscription/change | Owner | {quoteId} | 200 {result: APPLIED, SCHEDULED, or PAYMENT\_REQUIRED, paymentAttemptId?, checkoutUrl?} | 403, 409 QUOTE\_EXPIRED, 409 BILLING\_BUSY, 409 SEAT\_LIMIT\_EXCEEDED, 502, 429 | **\`Idempotency-Key\` required** |
| POST /v1/teams/:teamId/subscription/cancel | Owner | {} | 200 Subscription | 403, 409 NOT\_ACTIVE | Repeat is a no-op |
| POST /v1/teams/:teamId/subscription/retry-payment | Owner | {} | 201 {paymentAttemptId, checkoutUrl} | 403, 409 NOTHING\_DUE, 502, 429 | **\`Idempotency-Key\` required** |
| GET /v1/teams/:teamId/payments/:paymentAttemptId | Owner | none | 200 {status, failureCode?} (never cached) | 403, 404 | none |
| GET /v1/teams/:teamId/billing/ledger | Owner | query limit?, cursor? | 200 {entries, nextCursor} | 403 | none |
| POST /v1/webhooks/flutterwave | verif-hash header | raw Flutterwave JSON | 200 | 401 invalid signature | Composite event-ID dedupe (event:data.id) |

**Public pages and health**

| Method and path | Auth | Purpose |
| :---- | :---- | :---- |
| GET /i/:token, GET /m/:token, GET /r/:token | public | HTML pages that redirect to rota://invite/..., rota://magic/..., rota://reset-password/... |
| GET /healthz | public | Process is up |
| GET /readyz | public | Both shards, Redis reachable |

# **11\. Prisma Data Model**

This is a **proposal** to validate against the assessment, not a locked design. Design decisions are explained below the schema.

## **11.1 Entity relationship overview**

erDiagram  
  USER \|\|--o{ REFRESH\_TOKEN : has  
  USER \|\|--o{ DEVICE : owns  
  USER \|\|--o\| USER\_SETTINGS : has  
  USER \|\|--o{ USER\_TEAM : "directory"  
  TEAM \|\|--o{ MEMBERSHIP : has  
  TEAM \|\|--o{ INVITE : issues  
  TEAM \|\|--o{ SHIFT : schedules  
  TEAM \|\|--o{ ACTIVITY\_RECORD : logs  
  TEAM \|\|--o{ SWAP\_REQUEST : contains  
  TEAM \|\|--o\| SUBSCRIPTION : bills  
  SHIFT \|\|--o{ SWAP\_REQUEST : "subject of"  
  SUBSCRIPTION \|\|--o{ PAYMENT\_ATTEMPT : charges  
  SUBSCRIPTION \|\|--o{ LEDGER\_ENTRY : records  
  SUBSCRIPTION \|\|--o{ BILLING\_QUOTE : quotes  
  PAYMENT\_ATTEMPT \|\|--o{ LEDGER\_ENTRY : produces

Solid lines inside the team group are real foreign keys. Lines from USER to team tables are **not** foreign keys, because they cross databases (see 7.8). Team tables hold a plain userId.

### **11.1.1 Cross-Database Consistency on Team Creation and Membership**

In Rota's dual-database architecture:
- **Global Directory Database:** Holds non-sharded user identities (`User`), credentials, session token families (`RefreshToken`), reset tokens, devices, and the directory routing index (`UserTeam`).
- **Tenant Shards (Shard 0 & Shard 1):** Partitioned by `hash(teamId) % 2`. Hold team-scoped entities: `Team`, `Membership`, `Invite`, `Shift`, `SwapRequest`, and `Subscription`.

**The Cross-Database Consistency Issue:**
When an authenticated user creates a team, records must be written to both the tenant shard (`Team`, `Membership`) and the global directory (`UserTeam`). Because the directory and the tenant shard are physically distinct PostgreSQL databases with independent connection pools:
1. **No Distributed 2PC:** An ordinary ACID database transaction **cannot** span across both databases. Claiming that an ordinary transaction makes both writes atomic is technically false.
2. **Atomic Invariant on Shard:** A team must **never** exist without its initial `Owner` membership. To guarantee this invariant, the server begins an ACID transaction strictly on the designated tenant shard, creating `Team` and `Membership` (`role: OWNER`, `userId: creator.id`) together with the initial `Subscription` (`status: NO_SUBSCRIPTION`). If this shard write fails, the entire transaction rolls back cleanly on the shard, and no orphaned team is created.
3. **Sequenced Directory Write:** Only after the shard transaction successfully commits does the server issue the write to insert the `UserTeam` mapping into the global directory database.
4. **Failure Modes & Reconciliation:**
   - If the directory write fails (e.g. network partition, directory database timeout, or server crash immediately following shard commit), the tenant shard holds the valid `Team` and `Owner` `Membership`, but the directory database lacks the user's team pointer.
   - To resolve this without distributed transactions, the directory write is retried via exponential backoff.
   - Furthermore, an idempotent directory self-healing mechanism is executed during team resolution (`GET /v1/teams`) and shard audits: if a user authenticates and the directory lacks a team mapping that exists on the shard, the directory `UserTeam` record is idempotently repaired.
   - Intra-shard operations are strictly ACID; cross-database consistency between the directory and tenant shard is eventually consistent and self-healing.

## **11.2 Prisma schema**

**Validation status:** this proposed schema has not been validated. Phase P1 is accepted only when prisma validate and a clean migration succeed on both shards. Use multi-line Prisma enums. If the seq BigInt @unique @default(autoincrement()) field is not supported as written, add the sequence using raw SQL (bigserial) and document the migration. (proposed)

One schema file is deployed to both shard databases. "Home" models are used only on shard 0\. "Team" models are used on the shard chosen by team\_id. Two Prisma clients are created with different connection URLs (datasourceUrl override), plus read clients where a replica or second read connection exists.

generator client {  
  provider \= "prisma-client-js"  
}

datasource db {  
  provider \= "postgresql"  
  url      \= env("DATABASE\_URL")  
}

// \---------- Enums \----------  
enum Role               { OWNER MANAGER STAFF }  
enum Theme              { LIGHT DARK SYSTEM }  
enum InviteChannel      { EMAIL LINK }  
enum InviteStatus       { PENDING ACCEPTED REVOKED EXPIRED }  
enum SwapStatus         { PENDING\_COLLEAGUE PENDING\_MANAGER APPROVED REJECTED DECLINED CANCELLED EXPIRED }  
enum ActivityType {  
  SHIFT\_CREATED SHIFT\_UPDATED SHIFT\_DELETED  
  SWAP\_REQUESTED SWAP\_ACCEPTED SWAP\_DECLINED SWAP\_APPROVED SWAP\_REJECTED SWAP\_CANCELLED SWAP\_EXPIRED  
}  
enum PlanTier           { STARTER TEAM BUSINESS }  
enum SubscriptionStatus { NO\_SUBSCRIPTION ACTIVE PAST\_DUE RESTRICTED CANCELED }  
enum PaymentPurpose     { INITIAL\_CHECKOUT RENEWAL PRORATION\_CHARGE RENEWAL\_RETRY }  
enum PaymentStatus      { PENDING SUCCEEDED FAILED ABANDONED AMOUNT\_MISMATCH }  
enum LedgerKind {  
  PERIOD\_CHARGE PRORATION\_CHARGE PRORATION\_CREDIT REFUND ADJUSTMENT  
  PAYMENT\_FAILED PLAN\_CHANGE\_SCHEDULED CANCEL\_REQUESTED  
}  
enum QuoteEffective     { NOW PERIOD\_END }  
enum NotificationCategory { SHIFTS SWAPS BILLING }  
enum NotificationStatus {  
  PENDING SCHEDULED SENT SKIPPED\_PREFERENCE SKIPPED\_NO\_DEVICE SKIPPED\_OBSOLETE FAILED  
}  
enum WebhookStatus      { RECEIVED PROCESSING PROCESSED FAILED }  
enum IdempotencyStatus  { IN\_PROGRESS COMPLETED }

// \=====================================================  
// HOME MODELS (shard 0 only; user-scoped, cross-team)  
// \=====================================================  
model User {  
  emailVerifiedAt DateTime? @db.Timestamptz(3)  
  id           String   @id @default(uuid())  
  email        String   @unique              // stored lower-case  
  passwordHash String?                       // null for magic-link-only accounts  
  displayName  String  
  authEpoch    Int      @default(0)          // bumped on logout-all and password reset  
  createdAt    DateTime @default(now()) @db.Timestamptz(3)  
  updatedAt    DateTime @updatedAt @db.Timestamptz(3)

  refreshTokens RefreshToken\[\]  
  resetTokens   PasswordResetToken\[\]  
  devices       Device\[\]  
  settings      UserSettings?  
  teams         UserTeam\[\]  
}

model MagicLinkToken {  
  id        String    @id @default(uuid())  
  email     String  
  tokenHash String    @unique  
  expiresAt DateTime  @db.Timestamptz(3)  
  usedAt    DateTime? @db.Timestamptz(3)  
  createdAt DateTime  @default(now()) @db.Timestamptz(3)

  @@index(\[email, createdAt\])  
}

model PasswordResetToken {  
  id        String    @id @default(uuid())  
  userId    String  
  tokenHash String    @unique  
  expiresAt DateTime  @db.Timestamptz(3)  
  usedAt    DateTime? @db.Timestamptz(3)  
  createdAt DateTime  @default(now()) @db.Timestamptz(3)  
  user      User      @relation(fields: \[userId\], references: \[id\], onDelete: Cascade)

  @@index(\[userId\])  
}

model RefreshToken {  
  id                  String    @id @default(uuid())  
  userId              String  
  familyId            String                    // one family per login session  
  deviceId            String  
  tokenHash           String    @unique  
  expiresAt           DateTime  @db.Timestamptz(3)   // 30 days absolute  
  usedAt              DateTime? @db.Timestamptz(3)   // set on rotation; reuse \=\> revoke family  
  revokedAt           DateTime? @db.Timestamptz(3)  
  replacedByTokenId   String?  
  createdAt           DateTime  @default(now()) @db.Timestamptz(3)  
  user                User      @relation(fields: \[userId\], references: \[id\], onDelete: Cascade)

  @@index(\[userId\])  
  @@index(\[familyId\])  
}

model Device {  
  id            String   @id @default(uuid())  
  userId        String  
  deviceId      String                          // generated by the app  
  platform      String                          // "android"  
  appVersion    String  
  expoPushToken String?  @unique                // reassigned if a new user signs in on the device  
  lastSeenAt    DateTime @default(now()) @db.Timestamptz(3)  
  createdAt     DateTime @default(now()) @db.Timestamptz(3)  
  updatedAt     DateTime @updatedAt @db.Timestamptz(3)  
  user          User     @relation(fields: \[userId\], references: \[id\], onDelete: Cascade)

  @@unique(\[userId, deviceId\])  
}

model UserSettings {  
  userId                    String   @id  
  timeZone                  String   @default("UTC")        // IANA name  
  timeZoneUpdatedAt         DateTime @default(now()) @db.Timestamptz(3)  
  language                  String   @default("en")  
  languageUpdatedAt         DateTime @default(now()) @db.Timestamptz(3)  
  theme                     Theme    @default(SYSTEM)  
  themeUpdatedAt            DateTime @default(now()) @db.Timestamptz(3)  
  quietHoursEnabled         Boolean  @default(false)  
  quietHoursStart           String   @default("22:00")      // local HH:mm  
  quietHoursEnd             String   @default("07:00")  
  quietHoursUpdatedAt       DateTime @default(now()) @db.Timestamptz(3)  
  notifyShifts              Boolean  @default(true)  
  notifyShiftsUpdatedAt     DateTime @default(now()) @db.Timestamptz(3)  
  notifySwaps               Boolean  @default(true)  
  notifySwapsUpdatedAt      DateTime @default(now()) @db.Timestamptz(3)  
  notifyBilling             Boolean  @default(true)  
  notifyBillingUpdatedAt    DateTime @default(now()) @db.Timestamptz(3)  
  user                      User     @relation(fields: \[userId\], references: \[id\], onDelete: Cascade)  
}

// Directory: lets a user list their teams without scanning shards.  
model UserTeam {  
  userId    String  
  teamId    String                               // plain ID: the Team row lives on another shard  
  role      Role  
  teamName  String  
  createdAt DateTime @default(dbgenerated("clock\_timestamp()")) @db.Timestamptz(3)  
  user      User     @relation(fields: \[userId\], references: \[id\], onDelete: Cascade)

  @@id(\[userId, teamId\])  
  @@index(\[teamId\])  
}

// Global webhook dedupe: provider event IDs are unique across all teams.  
model WebhookEvent {  
  id              String        @id @default(uuid())  
  provider        String        @default("flutterwave")
  providerEventId String        // composite `${event}:${data.id}` (or payload event ID) to prevent collapsing distinct events  
  eventType       String  
  payload         Json  
  signatureValid  Boolean  
  status          WebhookStatus @default(RECEIVED)  
  attempts        Int           @default(0)  
  teamId          String?                         // resolved during processing  
  lastError       String?  
  receivedAt      DateTime      @default(now()) @db.Timestamptz(3)  
  processedAt     DateTime?     @db.Timestamptz(3)

  @@unique([provider, providerEventId])  
  @@index([status, receivedAt])  
}

// \=====================================================  
// TEAM MODELS (on the shard chosen by hash of team\_id)  
// userId columns are plain IDs (no relation to User).  
// \=====================================================  
model Plan {  
  tier           PlanTier @id  
  name           String  
  monthlyCents   Int  
  includedSeats  Int  
  extraSeatCents Int?                                // null: extra seats not available  
}

model Team {  
  id          String   @id @default(uuid())  
  name        String  
  ownerUserId String  
  createdAt   DateTime @default(now()) @db.Timestamptz(3)  
  updatedAt   DateTime @updatedAt @db.Timestamptz(3)

  memberships   Membership\[\]  
  invites       Invite\[\]  
  shifts        Shift\[\]  
  activity      ActivityRecord\[\]  
  swaps         SwapRequest\[\]  
  subscription  Subscription?  
  notifications NotificationLog\[\]  
}

model Membership {  
  id          String   @id @default(uuid())  
  teamId      String  
  userId      String  
  role        Role  
  displayName String                                  // snapshot at join (names are not editable in v1)  
  joinedAt    DateTime @default(now()) @db.Timestamptz(3)  
  team        Team     @relation(fields: \[teamId\], references: \[id\], onDelete: Restrict)

  @@unique(\[teamId, userId\])  
  @@index(\[userId\])  
}

model Invite {  
  id               String        @id @default(uuid())  
  teamId           String  
  channel          InviteChannel  
  email            String?  
  role             Role                                // MANAGER or STAFF only (CHECK)  
  tokenHash        String        @unique  
  status           InviteStatus  @default(PENDING)  
  createdByUserId  String  
  acceptedByUserId String?  
  acceptedAt       DateTime?     @db.Timestamptz(3)  
  expiresAt        DateTime      @db.Timestamptz(3)  
  createdAt        DateTime      @default(now()) @db.Timestamptz(3)  
  team             Team          @relation(fields: \[teamId\], references: \[id\], onDelete: Restrict)

  @@index(\[teamId, status\])  
}

model Shift {  
  id              String    @id @default(uuid())  
  teamId          String  
  assigneeUserId  String  
  startsAt        DateTime  @db.Timestamptz(3)  
  endsAt          DateTime  @db.Timestamptz(3)  
  title           String?  
  notes           String?  
  version         Int       @default(1)  
  createdByUserId String  
  updatedByUserId String  
  deletedAt       DateTime? @db.Timestamptz(3)          // soft delete  
  createdAt       DateTime  @default(now()) @db.Timestamptz(3)  
  updatedAt       DateTime  @updatedAt @db.Timestamptz(3)  
  team            Team      @relation(fields: \[teamId\], references: \[id\], onDelete: Restrict)  
  swaps           SwapRequest\[\]

  @@index(\[teamId, startsAt\])  
  @@index(\[teamId, assigneeUserId, startsAt\])  
}

model ActivityRecord {  
  id            String       @id @default(uuid())  
  teamId        String  
  type          ActivityType  
  actorUserId   String  
  actorName     String                                  // snapshot so history stays readable after removal  
  shiftId       String?                                 // plain ID, kept after shift deletion  
  swapRequestId String?  
  summary       Json                                    // snapshot: times, names, old and new values  
  createdAt     DateTime     @default(now()) @db.Timestamptz(3)  // ms precision: exact cursor round-trip  
  team          Team         @relation(fields: \[teamId\], references: \[id\], onDelete: Restrict)

  // Supports: WHERE teamId \= ? AND (createdAt, id) \< (?, ?) ORDER BY createdAt DESC, id DESC  
  @@index(\[teamId, createdAt(sort: Desc), id(sort: Desc)\], map: "activity\_team\_created\_id\_idx")  
}

model SwapRequest {  
  id                String     @id @default(uuid())  
  teamId            String  
  shiftId           String  
  requesterUserId   String  
  targetUserId      String  
  status            SwapStatus @default(PENDING\_COLLEAGUE)  
  requesterNote     String?  
  decisionReason    String?  
  cancelReason      String?                             // e.g. SHIFT\_CHANGED  
  decidedByUserId   String?  
  targetRespondedAt DateTime?  @db.Timestamptz(3)  
  decidedAt         DateTime?  @db.Timestamptz(3)  
  shiftStartsAt     DateTime   @db.Timestamptz(3)       // snapshot at request time  
  shiftEndsAt       DateTime   @db.Timestamptz(3)  
  shiftTitle        String?  
  version           Int        @default(1)  
  createdAt         DateTime   @default(now()) @db.Timestamptz(3)  
  updatedAt         DateTime   @updatedAt @db.Timestamptz(3)  
  team              Team       @relation(fields: \[teamId\], references: \[id\], onDelete: Restrict)  
  shift             Shift      @relation(fields: \[shiftId\], references: \[id\], onDelete: Restrict)

  @@index(\[teamId, status\])  
  @@index(\[targetUserId, status\])  
  @@index(\[requesterUserId, status\])  
  // Partial unique index (raw SQL): one active swap per shift.  
}

model Subscription {  
  billingAnchorDay Int  
  id                      String             @id @default(uuid())  
  teamId                  String             @unique  
  status                  SubscriptionStatus @default(NO\_SUBSCRIPTION)  
  planTier                PlanTier?  
  extraSeats              Int                @default(0)  
  currentPeriodStart      DateTime?          @db.Timestamptz(3)  
  currentPeriodEnd        DateTime?          @db.Timestamptz(3)  
  cancelAtPeriodEnd       Boolean            @default(false)  
  pendingPlanTier         PlanTier?  
  pendingExtraSeats       Int?  
  pendingEffectiveAt      DateTime?          @db.Timestamptz(3)  
  graceEndsAt             DateTime?          @db.Timestamptz(3)  
  providerCustomerCode    String?  
  providerAuthorizationEnc String?                        // encrypted at rest  
  version                 Int                @default(1)  
  createdAt               DateTime           @default(now()) @db.Timestamptz(3)  
  updatedAt               DateTime           @updatedAt @db.Timestamptz(3)  
  team                    Team               @relation(fields: \[teamId\], references: \[id\], onDelete: Restrict)  
  payments                PaymentAttempt\[\]  
  ledger                  LedgerEntry\[\]  
  quotes                  BillingQuote\[\]

  @@index(\[status, currentPeriodEnd\])  
  @@index(\[graceEndsAt\])  
}

model BillingQuote {  
  id               String         @id @default(uuid())  
  teamId           String  
  subscriptionId   String  
  createdByUserId  String  
  fromPlanTier     PlanTier?  
  fromExtraSeats   Int  
  toPlanTier       PlanTier  
  toExtraSeats     Int  
  periodDays       Int                                    // D  
  daysRemaining    Int                                    // R  
  chargeNowCents   Int  
  creditCents      Int  
  nextRenewalCents Int  
  effective        QuoteEffective  
  expiresAt        DateTime       @db.Timestamptz(3)  
  usedAt           DateTime?      @db.Timestamptz(3)  
  createdAt        DateTime       @default(now()) @db.Timestamptz(3)  
  subscription     Subscription   @relation(fields: \[subscriptionId\], references: \[id\], onDelete: Restrict)

  @@index(\[teamId, createdAt\])  
}

model PaymentAttempt {  
  id                  String         @id @default(uuid())  
  teamId              String  
  subscriptionId      String  
  purpose             PaymentPurpose  
  status              PaymentStatus  @default(PENDING)  
  amountCents         Int                                  // catalogue amount in USD cents  
  providerReference   String         @unique               // unique Flutterwave tx_ref (e.g. rota_tx_<uuid>)  
  providerTransactionId String?                            // Flutterwave transaction data.id  
  providerAmountMinor Int?                                 // as verified from Flutterwave in integer cents  
  providerCurrency    String?                              // as verified from Flutterwave  
  idempotencyKey      String  
  targetPlanTier      PlanTier?  
  targetExtraSeats    Int?  
  periodStart         DateTime?      @db.Timestamptz(3)  
  periodEnd           DateTime?      @db.Timestamptz(3)  
  quoteId             String?  
  failureCode         String?  
  createdAt           DateTime       @default(now()) @db.Timestamptz(3)  
  updatedAt           DateTime       @updatedAt @db.Timestamptz(3)  
  subscription        Subscription   @relation(fields: [subscriptionId], references: [id], onDelete: Restrict)  
  ledger              LedgerEntry[]

  @@unique([teamId, idempotencyKey])  
  @@index([teamId, createdAt])  
  @@index([status, createdAt])  
}

// Append-only. UPDATE, DELETE, TRUNCATE are blocked by a trigger (raw SQL).  
model LedgerEntry {  
  id               String      @id @default(uuid())  
  seq              BigInt      @unique @default(autoincrement())  // replay order  
  teamId           String  
  subscriptionId   String  
  kind             LedgerKind  
  amountCents      Int                                     // cash: \+ charged, \- refunded  
  creditDeltaCents Int         @default(0)                 // \+ adds credit, \- consumes credit  
  grossCents       Int?                                    // renewal total before credit  
  catalogCurrency  String      @default("USD")  
  providerCurrency String?  
  providerAmountMinor Int?  
  planTier         PlanTier?                               // state AFTER the event  
  extraSeats       Int?  
  periodStart      DateTime?   @db.Timestamptz(3)  
  periodEnd        DateTime?   @db.Timestamptz(3)  
  effectiveAt      DateTime    @db.Timestamptz(3)  
  pendingPlanTier  PlanTier?  
  pendingExtraSeats Int?  
  paymentAttemptId String?  
  sourceEventId    String?                                 // webhook provider event ID  
  idempotencyKey   String?  
  reversesEntryId  String?                                 // corrections point at the row they correct  
  note             String?  
  createdAt        DateTime    @default(now()) @db.Timestamptz(3)  
  subscription     Subscription   @relation(fields: \[subscriptionId\], references: \[id\], onDelete: Restrict)  
  payment          PaymentAttempt? @relation(fields: \[paymentAttemptId\], references: \[id\], onDelete: Restrict)

  @@unique(\[sourceEventId, kind\])        // NULL source IDs do not collide in PostgreSQL  
  @@index(\[teamId, seq\])  
  @@index(\[teamId, createdAt\])  
}

model IdempotencyRecord {  
  id             String            @id @default(uuid())  
  teamId         String  
  userId         String  
  key            String  
  method         String  
  path           String  
  requestHash    String  
  status         IdempotencyStatus @default(IN\_PROGRESS)  
  responseStatus Int?  
  responseBody   Json?  
  createdAt      DateTime          @default(now()) @db.Timestamptz(3)  
  expiresAt      DateTime          @db.Timestamptz(3)

  @@unique(\[teamId, userId, key\])  
  @@index(\[expiresAt\])  
}

model NotificationLog {  
  id              String               @id @default(uuid())  
  teamId          String  
  recipientUserId String  
  category        NotificationCategory  
  type            String                                  // e.g. SWAP\_REQUESTED  
  urgent          Boolean              @default(false)  
  dedupeKey       String               @unique  
  status          NotificationStatus   @default(PENDING)  
  scheduledFor    DateTime?            @db.Timestamptz(3)  
  sentAt          DateTime?            @db.Timestamptz(3)  
  attempts        Int                  @default(0)  
  expoTicketIds   String\[\]  
  payload         Json  
  error           String?  
  createdAt       DateTime             @default(now()) @db.Timestamptz(3)  
  updatedAt       DateTime             @updatedAt @db.Timestamptz(3)  
  team            Team                 @relation(fields: \[teamId\], references: \[id\], onDelete: Restrict)

  @@index(\[status, scheduledFor\])  
  @@index(\[recipientUserId, createdAt\])  
}

## **11.3 Raw SQL migrations the Prisma schema cannot express**

These are design snippets for the migration phase, not executed now.

\-- 1\. Extension for the shift overlap constraint  
CREATE EXTENSION IF NOT EXISTS btree\_gist;

\-- 2\. No overlapping live shifts for one assignee in one team  
ALTER TABLE "Shift" ADD CONSTRAINT shift\_no\_overlap  
  EXCLUDE USING gist (  
    "teamId" WITH \=, "assigneeUserId" WITH \=,  
    tstzrange("startsAt", "endsAt", '\[)') WITH &&  
  ) WHERE ("deletedAt" IS NULL);

\-- 3\. Time and size checks  
ALTER TABLE "Shift" ADD CONSTRAINT shift\_time\_order CHECK ("endsAt" \> "startsAt");  
ALTER TABLE "Shift" ADD CONSTRAINT shift\_max\_24h CHECK ("endsAt" \- "startsAt" \<= interval '24 hours');  
ALTER TABLE "Subscription" ADD CONSTRAINT extra\_seats\_nonneg CHECK ("extraSeats" \>= 0);  
ALTER TABLE "Invite" ADD CONSTRAINT invite\_role\_not\_owner CHECK ("role" IN ('MANAGER','STAFF'));

\-- 4\. One active swap per shift (duplicate prevention)  
CREATE UNIQUE INDEX swap\_one\_active\_per\_shift ON "SwapRequest" ("shiftId")  
  WHERE "status" IN ('PENDING\_COLLEAGUE','PENDING\_MANAGER');

\-- 5\. Exactly one Owner per team  
CREATE UNIQUE INDEX membership\_one\_owner ON "Membership" ("teamId") WHERE "role" \= 'OWNER';

\-- 6\. Immutable ledger  
CREATE FUNCTION ledger\_block\_mutation() RETURNS trigger AS \$\$  
BEGIN RAISE EXCEPTION 'LedgerEntry is append-only'; END; \$\$ LANGUAGE plpgsql;  
CREATE TRIGGER ledger\_no\_update\_delete BEFORE UPDATE OR DELETE ON "LedgerEntry"  
  FOR EACH ROW EXECUTE FUNCTION ledger\_block\_mutation();  
CREATE TRIGGER ledger\_no\_truncate BEFORE TRUNCATE ON "LedgerEntry"  
  FOR EACH STATEMENT EXECUTE FUNCTION ledger\_block\_mutation();  
REVOKE UPDATE, DELETE, TRUNCATE ON "LedgerEntry" FROM rota\_app;   \-- application role

## **11.4 Table notes**

| Table | Purpose and key decisions |
| :---- | :---- |
| User | Account and credentials. authEpoch lets logout-all and password reset reject older access tokens. Email is stored lower-case. |
| RefreshToken | Hash only. familyId groups a session. usedAt set on rotation lets the server detect reuse. |
| MagicLinkToken, PasswordResetToken | Hash only, single use, short expiry (10 min for magic link, 24 hr for email verification; both single-use in MagicLinkToken). |
| Device | Links a push token to user and device. One user, many devices. Token is unique so a shared device cannot deliver to two accounts. |
| UserSettings | One row per user. A separate updatedAt per setting supports per-setting last-write-wins. Quiet hours share one timestamp. |
| UserTeam | Directory on the home shard: a user's teams and roles without scanning shards. |
| WebhookEvent | Global dedupe on (provider, providerEventId). Full payload kept for audit. |
| Team, Membership | Team and its members. A partial unique index enforces one Owner. displayName snapshot avoids cross-shard joins. |
| Invite | Hash only. Pending invites count as seats. |
| Shift | Soft-deleted. Exclusion constraint prevents overlap. version supports edit conflict detection. |
| ActivityRecord | Immutable snapshots. No foreign key to shifts or swaps so history survives deletion. Millisecond timestamps. |
| SwapRequest | Holds status and a snapshot of the shift at request time. Partial unique index blocks duplicates. |
| Subscription | Projection of the ledger plus pending change and grace fields. Never cached. |
| BillingQuote | Stores the exact proration numbers shown to the Owner so confirming charges the quoted amount. |
| PaymentAttempt | One row per attempt, unique provider reference, unique (teamId, idempotencyKey). Status can change. |
| LedgerEntry | Append-only record of money and lifecycle. Each row stores the state after the event, which allows rebuilding. |
| IdempotencyRecord | Stores the first response for a key so repeats return it. |
| NotificationLog | One row per notification with a unique dedupe key, status, schedule, and ticket IDs. Doubles as an audit trail and supports re-queuing stuck sends. |
| Plan | Seeded catalogue in cents. A startup check and a test assert the seeded values match the assessment prices. |

## **11.5 Index strategy**

| Index | Table | Columns | Serves |
| :---- | :---- | :---- | :---- |
| activity\_team\_created\_id\_idx | ActivityRecord | (teamId, createdAt DESC, id DESC) | Feed cursor query without a sort step |
| Shift\_teamId\_startsAt\_idx | Shift | (teamId, startsAt) | Calendar window |
| Shift\_teamId\_assigneeUserId\_startsAt\_idx | Shift | (teamId, assigneeUserId, startsAt) | Upcoming shifts, overlap checks |
| shift\_no\_overlap | Shift | gist (teamId, assigneeUserId, range) | Overlap prevention |
| Membership\_teamId\_userId\_key | Membership | unique (teamId, userId) | Membership guard on every request |
| Membership\_userId\_idx | Membership | (userId) | User's memberships |
| swap\_one\_active\_per\_shift | SwapRequest | partial unique (shiftId) | Duplicate prevention |
| SwapRequest\_targetUserId\_status\_idx | SwapRequest | (targetUserId, status) | "Requests for me" |
| Subscription\_status\_currentPeriodEnd\_idx | Subscription | (status, currentPeriodEnd) | Renewal sweeper |
| Subscription\_graceEndsAt\_idx | Subscription | (graceEndsAt) | Grace sweeper |
| LedgerEntry\_sourceEventId\_kind\_key | LedgerEntry | unique (sourceEventId, kind) | Duplicate event protection |
| LedgerEntry\_teamId\_seq\_idx | LedgerEntry | (teamId, seq) | Replay and history |
| WebhookEvent\_provider\_providerEventId\_key | WebhookEvent | unique | Webhook dedupe |
| NotificationLog\_dedupeKey\_key | NotificationLog | unique | Send dedupe |
| NotificationLog\_status\_scheduledFor\_idx | NotificationLog | (status, scheduledFor) | Stuck-send sweeper |
| RefreshToken\_tokenHash\_key | RefreshToken | unique | Token lookup |
| Device\_expoPushToken\_key | Device | unique | One owner per token |

**Feed query (raw SQL through Prisma).**

SELECT id, type, "actorUserId", "actorName", "shiftId", "swapRequestId", summary, "createdAt"  
FROM "ActivityRecord"  
WHERE "teamId" \= \$1  
  AND ("createdAt", id) \< (\$2, \$3)         \-- omitted for the first page  
ORDER BY "createdAt" DESC, id DESC  
LIMIT \$4 \+ 1;

**Evidence plan (AR-27).** Before the index migration: run EXPLAIN (ANALYZE, BUFFERS) on 10,000+ seeded rows and save the plan (expected: sequential scan plus sort). Apply the index migration. Run the same statement again and save the plan (expected: index scan, no sort). Both plans and timings go into ARCHITECTURE.md and the evidence folder. Because small tables can lead the planner to prefer a sequential scan, the seed also adds activity for other teams (at least 50,000 rows total) \[ASSUMPTION\].

## **11.6 Deletion rules**

| Entity | Rule |
| :---- | :---- |
| User | No account deletion in v1 (non-goal). Noted as a privacy limitation in README. |
| Team | No team deletion in v1 (non-goal). Foreign keys use Restrict. |
| Membership | Hard-deleted when removed. Activity keeps actor name snapshots. |
| Shift | Soft delete (deletedAt). Swaps and activity keep their references. |
| Invite | Never deleted; status changes (ACCEPTED, REVOKED, EXPIRED). |
| SwapRequest | Never deleted; terminal statuses. |
| ActivityRecord | Never updated or deleted. |
| LedgerEntry | Never updated or deleted (trigger and revoked privileges). |
| PaymentAttempt, BillingQuote | Never deleted. |
| WebhookEvent | Retained. |
| IdempotencyRecord | Deleted by a sweeper after expiry (at least 24 hours; payment-linked records longer, 7 days). |
| Device | Deleted on logout, logout-all, or invalid-token report. |
| RefreshToken and one-time tokens | Expire; purged after 60 days. |

## **11.7 Tenant isolation**

Every team-scoped repository method requires a teamId argument and puts it in the WHERE clause. Methods that fetch by object ID take (teamId, id), never id alone. A lint rule or code review checklist forbids raw queries on team tables without teamId. Row-level security is \[OPTIONAL\] defense in depth. Isolation tests (T-ISO-01 to T-ISO-10) are the proof.

# **12\. Mobile Screens and Navigation**

## **12.1 Navigation structure**

Root  
├── Auth stack (signed out)  
│   ├── Welcome  
│   ├── Log in (email/password, Continue with Google, "Forgot password?" link)  
│   ├── Sign up (full name, email, password, confirm password)  
│   ├── Email verification pending (resend verification link)  
│   ├── Forgot password (request reset), Reset password (deep link: new password, confirm password)  
│   └── Invite landing (deep link; preserves invite context across authentication)  
└── App (signed in)  
    ├── Post-auth onboarding gate (for users without a team): "Create a team" and "Join with an invitation"  
    └── Tabs (for the active team)  
        ├── Schedule: Week / Month calendar, My shifts filter  
        │   └── Shift detail, Create/Edit shift (Owner, Manager)  
        ├── Activity: infinite feed  
        ├── Swaps: My swaps, To review (Owner, Manager)  
        │   └── Swap detail, Request swap (from shift detail)  
        ├── Team: roster, invites (Owner), roles (Owner)  
        └── Settings: profile, notifications, quiet hours, time zone, language, theme, devices, log out, log out of all devices  
            └── Billing (Owner): plan, seats, status, history, checkout return

## **12.2 Screen inventory**

| Screen | Roles | Data used | Main states |
| :---- | :---- | :---- | :---- |
| Welcome | public | none | default |
| Log in | public | none | idle, submitting, invalid credentials (401), rate limited (429), Google OAuth error/cancelled |
| Sign up | public | none | idle, submitting, field validation errors (mismatch/policy), email unavailable (409) |
| Email verification pending | user | user email | pending verification notice, resend link, resend cooldown, verified toast |
| Forgot password | public | none | idle, submitting, generic 202 accepted confirmation |
| Reset password | public | token from link | idle, submitting, password matching/policy errors, token invalid or expired (400), success |
| Invite landing | public or signed in | invite preview | loading, preview, expired/revoked/used (410), email mismatch (403), seat limit (409) |
| Onboarding gate | user | none | "Create a team", "Join with an invitation", loading, error |
| Create team | user | team name | idle, submitting, validation error, restricted |
| Schedule (calendar) | member | calendar window, upcoming shifts | loading, empty, data, error, offline banner with last-updated |
| Shift detail | member | shift | data, swap status chip, not found |
| Create / edit shift | Owner, Manager | roster, shift | validation errors, overlap error, stale version, restricted |
| Request swap | member | roster, shift | idle, optimistic "Swap requested", rollback error |
| Activity | member | feed pages | loading skeleton, empty, footer loading, end of list, first-page error, next-page error, offline |
| Swaps list | member | swaps | tabs "My swaps" and "To review", empty, error |
| Swap detail | party, Owner, Manager | swap | actions by state and role; invalid state message |
| Roster | member | roster | list, empty |
| Invites | Owner | invites, seats | list, seat-limit message, create by email or link, share |
| Role / remove member | Owner | member | confirm dialogs, upcoming-shifts error |
| Settings | user | settings | saving, rolled back, offline-disabled |
| Notification settings | user | settings | category switches, quiet hours editor |
| Devices | user | local device | registered status, permission help |
| Billing | Owner | subscription, ledger | no plan, active, past due with grace countdown, restricted, canceled, scheduled change, processing |
| Plan picker and quote | Owner | plans, quote | quote loading, quote shown, expired quote, seat-limit error |
| Checkout return | Owner | payment status | processing (poll), succeeded, failed, timeout "Still processing" |
| Restricted banner | all | access state | shown on every tab; Owner gets "Go to Billing" |
| Offline banner | all | network status | shown when offline |
| No access / not found | all | none | shown for tapped notifications or links to missing items |

## **12.3 Deep links**

| Link | Opens | Notes |
| :---- | :---- | :---- |
| rota://invite/\<token\> | Invite landing | From HTTPS page /i/\<token\> |
| rota://magic/\<token\> | Magic link verify | From /m/\<token\>; token never logged |
| rota://reset-password/\<token\> | Reset password | From /r/\<token\> |
| rota://billing/return?ref=\<reference\> | Checkout return | Redirect is not proof of payment |
| rota://teams/\<teamId\>/shifts/\<shiftId\> | Shift detail | Notification target |
| rota://teams/\<teamId\>/swaps/\<swapId\> | Swap detail | Notification target |
| rota://teams/\<teamId\>/billing | Billing | Notification target (Owner) |

**Notification payload.** { type, teamId, route, id }. On tap the app: ensures the user is signed in (else login first), sets the active team, checks the item still exists and the user may see it, then navigates. Missing or forbidden items show the "no longer available" screen.

## **12.4 Cross-cutting UI rules**

* Disallowed actions are hidden by role, but the server is authoritative.  
* Every list has loading, empty, and error states.  
* Writes are disabled offline with an explanation.  
* Optimistic actions disable their button immediately.  
* Times show in the user's saved time zone.  
* Restricted teams show a persistent banner.  
* UI strings come from resource files (FR-138).

# **13\. Error Handling and Failure Scenarios**

## **13.1 Error format**

{ "error": { "code": "SEAT\_LIMIT\_REACHED", "message": "Your plan has no free seats.", "requestId": "req\_…", "details": {} } }

## **13.2 Error catalog**

| Code | HTTP | Meaning | Client behavior |
| :---- | :---- | :---- | :---- |
| VALIDATION\_ERROR | 400 | Zod failure | Show field errors |
| INVALID\_CURSOR | 400 | Bad cursor | Reset feed to first page |
| WINDOW\_TOO\_LARGE | 400 | Calendar window over 42 days | Narrow the window |
| TOKEN\_INVALID | 400 | One-time token wrong, used, or expired | Show "link expired" with a way to request a new one |
| INVALID\_CREDENTIALS | 401 | Wrong email or password | Show generic message |
| TOKEN\_EXPIRED | 401 | Access token expired | Refresh once, retry once |
| REFRESH\_REUSED | 401 | Used refresh token presented | Sign out, clear local data |
| UNAUTHENTICATED | 401 | Missing or bad access token | Refresh or sign out |
| TEAM\_RESTRICTED | 402 | Team is restricted (billing) | Show restricted banner |
| FORBIDDEN | 403 | Role not allowed | Show "not allowed"; log |
| INVITE\_EMAIL\_MISMATCH | 403 | Invite is for another email | Explain and offer switch account |
| NOT\_FOUND | 404 | Missing, or not a member of the team | Show not-found screen |
| SHIFT\_OVERLAP | 409 | Overlapping shift | Show conflict |
| STALE\_VERSION | 409 | Shift changed by someone else | Reload and retry |
| SWAP\_ALREADY\_PENDING | 409 | Active swap exists | Show existing swap |
| NO\_ELIGIBLE\_APPROVER | 409 | No manager can approve | Explain |
| INVALID\_STATE | 409 | Action not allowed in current swap state | Refresh swap |
| SEAT\_LIMIT\_REACHED | 409 | No free seats | Offer upgrade (Owner) |
| SEAT\_LIMIT\_EXCEEDED | 409 | Change would drop seats below use | Explain |
| MEMBER\_HAS\_UPCOMING\_SHIFTS | 409 | Cannot remove yet | Show list |
| BILLING\_BUSY | 409 | Another billing change in progress | Retry in a few seconds |
| QUOTE\_EXPIRED | 409 | Quote older than 15 minutes | Request a new quote |
| EMAIL\_UNAVAILABLE | 409 | Email already registered | Offer login |
| IDEMPOTENCY\_IN\_PROGRESS | 409 | Same key still running | Wait and retry with the same key |
| INVITE\_UNAVAILABLE | 410 | Invite expired, used, or revoked | Explain |
| IDEMPOTENCY\_KEY\_REUSED | 422 | Same key, different request | Developer error; log |
| ASSIGNEE\_NOT\_MEMBER, SHIFT\_IN\_PAST, NOT\_YOUR\_SHIFT, INVALID\_TARGET, INVALID\_TIME\_ZONE, QUIET\_HOURS\_INVALID, EXTRA\_SEATS\_NOT\_AVAILABLE | 422 | Business-rule failure | Show message |
| RATE\_LIMITED | 429 | Limit hit | Back off using Retry-After |
| PROVIDER\_ERROR | 502 | Payment provider failed | Offer retry (same key) |
| SHARD\_UNAVAILABLE, SERVICE\_UNAVAILABLE | 503 | Dependency down | Show retry |
| INTERNAL\_ERROR | 500 | Unexpected | Show generic error with request ID; Sentry event |

## **13.3 Client handling rules**

117. A 401 TOKEN\_EXPIRED triggers one shared refresh (mutex), then one retry of the original request.  
118. A failed refresh signs the user out.  
119. A 402 TEAM\_RESTRICTED updates the access state and shows the banner.  
120. A 429 disables the action until Retry-After passes.  
121. Network errors keep cached data and show a retry affordance.  
122. Optimistic mutations roll back on any error and show a message.  
123. Retried payment or swap requests reuse the same idempotency key.

## **13.4 System failure scenarios**

| Scenario | Expected behavior |
| :---- | :---- |
| Redis unavailable | Reads bypass the cache. Payment initiation and password reset return 503\. Other rate limits fail open with an alert. Queues stop; jobs resume when Redis returns. |
| Shard database unreachable | 503 for teams on that shard. Other shard keeps working. Health check reports it. |
| Read replica or read connection down | Fall back to primary and log. |
| Queue enqueue fails after a write | Notification rows stay PENDING; the sweeper re-queues them. Webhook handler returns 500 so the provider retries (event row already stored). |
| Cross-shard write partly fails (team shard written, directory not) | A reconciler repairs the directory row from the team shard. Logged as directory\_repair. |
| Webhook arrives before the payment record is visible | Job retries with backoff. |
| Webhook delayed for minutes | App shows "Still processing". Team activates when the event is processed. |
| Provider outage during checkout | 502 with retry (same key). No partial state. |
| Payment succeeded but webhook never arrives | For each PENDING attempt older than 1 hour, call Flutterwave verify API by reference (`GET /v3/transactions/verify_by_reference?tx_ref=...`). If paid with exact amount and currency match, process as success; if not paid or 404, mark ABANDONED. A late success event for an ABANDONED attempt applies only if verified directly with Flutterwave and the exact amount and currency match. Verification is mandatory. |
| App killed during checkout | On next launch the app polls the pending payment. |
| Push service error | Retry with backoff, then failed list. |
| Email provider error | Retry with backoff. Link invites remain available. |
| Deadlock or serialization failure | Retry transaction up to 3 times. |
| Clock skew on device | Server time is authoritative for expiry, ordering, and "last updated". |
| Deep link with invalid or used token | "Link no longer valid" screen |
| Notification tapped for deleted shift | "No longer available" screen |
| Persisted offline cache corrupt | Discard and refetch |
| Worker crashes mid-job | BullMQ stalled-job handling retries; handlers are idempotent. |

# **14\. Testing and Acceptance Criteria**

## **Supplementary tests added by the PRD audit**

* **T-AUTH-15:** Refresh retry inside 10-second same-device leeway is accepted; outside the window revokes the family.  
* **T-AUTH-16:** Pre-registration hijack: first magic-link verification of an unverified password-created account clears passwordHash and revokes sessions.  
* **T-SEC-04:** A sample access log contains no invite, magic-link, or reset token.  
* **T-RATE-04:** 12 sign-ups with different emails from one IP all succeed under the flood-guard limit.  
* **T-WH-08:** Webhook enqueue fails once, provider retries, and the event is processed exactly once.  
* **T-PAY-07:** A pending attempt older than one hour is verified as paid and activates the team.  
* **T-PAY-08:** A late success event for an ABANDONED attempt applies only if the amount matches.  
* **T-BILL-01:** Concurrent billing writers remain consistent with Redis unavailable because the Subscription row lock is authoritative.  
* **T-NOTIF-13:** A 06:30 shift changed at 23:00 with quiet hours until 07:00 is delivered immediately under the delivery-guard rule.  
* **T-SEAT-06:** A scheduled downgrade uses the lower seat limit for new invites and cancels at renewal if current usage exceeds the target limit.  
* **T-FEED-09:** A concurrent late-committing activity row may appear after a page; refresh/foreground refetch repairs the feed.  
* **T-CACHE-06:** After a swap request, a calendar read returns the updated swap status.  
* **T-SWAP-17:** A swap request is rejected with SHIFT\_OVERLAP when the target already has an overlapping shift.  
* **T-PRO-20:** A 31 January billing anchor is clamped for four renewals without drifting the anchor day.  
* **T-PERM-17:** A table-driven test covers every action-role pair in the policy map.

## **14.1 Strategy**

| Layer | What it proves | Tools (all \[ASSUMPTION\] unless noted) |
| :---- | :---- | :---- |
| Unit | Pure logic: proration, cursor encode and decode, quiet hours, state machines, ledger replay, shard hash | Vitest or Jest |
| Integration (API \+ real databases) | Permissions, isolation, idempotency, webhooks, constraints, triggers, pagination, caching, queues | Supertest, two real PostgreSQL databases and Redis in containers, BullMQ with a test Redis |
| Mobile component | Optimistic rollback, feed states, duplicate-request guard, offline label, deep-link routing | React Native Testing Library, mocked network |
| Load | Latency before and after caching at 200 users | k6 (AR-17) |
| Manual end-to-end | Real device: push, deep links, offline, checkout in test mode | Scripted checklist, recorded in the demo video |

Rules: tests use two databases so shard routing is exercised everywhere. The provider and Expo push service are faked in automated tests. A final manual run uses the real provider test mode.

## **14.2 Permission and isolation tests (AR-43, AR-44, AR-77)**

**Permission tests.** Each test calls the real endpoint with a real token for the stated role.

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-PERM-01 | Staff DELETE /shifts/:id (direct HTTP call, as with Postman) | 403 FORBIDDEN; shift still exists; log line written |
| T-PERM-02 | Staff POST /shifts | 403 |
| T-PERM-03 | Staff PATCH /shifts/:id | 403 |
| T-PERM-04 | Manager POST /invites | 403 |
| T-PERM-05 | Manager PATCH /members/:userId (role change) | 403 |
| T-PERM-06 | Manager GET /subscription and POST /subscription/checkout | 403 |
| T-PERM-07 | Staff POST /swaps/:id/decision | 403 |
| T-PERM-08 | Staff GET /swaps?scope=review | 403 |
| T-PERM-09 | Manager and Owner DELETE /shifts/:id | 204 |
| T-PERM-10 | Owner changes a Staff member to Manager, then that member can create a shift on the next request | Success (no stale role) |
| T-PERM-11 | Owner demoted Manager can no longer create a shift immediately | 403 |
| T-PERM-12 | A non-target Staff member calls /swaps/:id/respond | 403 |
| T-PERM-13 | A non-requester calls /swaps/:id/cancel | 403 |
| T-PERM-14 | Requester who is a Manager calls /swaps/:id/decision on own swap | 403 |
| T-PERM-15 | Any role without a token | 401 |
| T-PERM-16 | Route inventory: every /v1/teams/:teamId/\* route has the membership guard and a policy entry | Build fails otherwise |

**Isolation tests.** Two teams on different shards; User A in Team A, User B in Team B.

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-ISO-01 | A reads Team B's shift by ID through Team A's path | 404 |
| T-ISO-02 | A reads Team B's shift through Team B's path | 404 |
| T-ISO-03 | A updates and deletes Team B's shift | 404; unchanged |
| T-ISO-04 | A lists Team B's activity feed, roster, calendar, swaps | 404 |
| T-ISO-05 | A reads Team B's subscription and ledger | 404 |
| T-ISO-06 | A passes Team B's shiftId when creating a swap in Team A | 404 or 422; no swap created |
| T-ISO-07 | A passes Team B's user as assigneeUserId | 422 ASSIGNEE\_NOT\_MEMBER |
| T-ISO-08 | A uses Team B's invite ID to revoke | 404 |
| T-ISO-09 | A cursor created in Team B is sent to Team A's feed | Returns only Team A rows |
| T-ISO-10 | Shard routing: 1,000 random team IDs map within 45% to 55% to each shard; the same ID always maps to the same shard | Pass |

## **14.3 Proration tests (AR-50, AR-77)**

All use the formula in 9.6 with integer floor. D is the period length, R days remaining (change day included).

| ID | Case | Inputs | Calculation | Expected |
| :---- | :---- | :---- | :---- | :---- |
| T-PRO-01 | Upgrade (assessment example) | Starter to Team, D=30, R=20 | floor(5000x20/30)=3333; floor(2000x20/30)=1333 | charge **2000** |
| T-PRO-02 | Upgrade mid-period | Team to Business, D=30, R=15 | 6000 \- 2500 | charge **3500** |
| T-PRO-03 | Upgrade on the first day | Starter to Team, D=30, R=30 | 5000 \- 2000 | charge **3000** |
| T-PRO-04 | Upgrade on the last day | Starter to Team, D=30, R=1 | floor(5000/30)=166; floor(2000/30)=66 | charge **100** |
| T-PRO-05 | Add seats | Team 0 to 3 extra, D=30, R=12 | floor(5900x12/30)=2360; floor(5000x12/30)=2000 | charge **360** |
| T-PRO-06 | Add one seat on Business | Business 0 to 1 extra, D=30, R=7 | floor(12200x7/30)=2846; 2800 | charge **46** |
| T-PRO-07 | Remove seats | Team 2 to 0 extra, D=30, R=18 | floor(5000x18/30)=3000; floor(5600x18/30)=3360 | credit **360** |
| T-PRO-08 | Remove seat on the last day | Team 3 to 2 extra, D=30, R=1 | floor(5600/30)=186; floor(5900/30)=196 | credit **10** |
| T-PRO-09 | Downgrade | Team to Starter mid-period | Scheduled for period end | charge **0** now; effective at periodEnd; next renewal 2000 |
| T-PRO-10 | Two changes in one period (upgrade then add seats) | Starter to Team at R=20, then \+3 seats at R=10, D=30 | 2000, then floor(5900x10/30)=1966 minus floor(5000x10/30)=1666 | charges **2000** then **300** |
| T-PRO-11 | Two changes (add seats then remove one) | Team \+3 at R=12, then \-1 at R=6, D=30 | 360, then floor(5600x6/30)=1120 minus floor(5900x6/30)=1180 | charge **360**, credit **60** |
| T-PRO-12 | 31-day period | Starter to Team, D=31, R=16 | floor(80000/31)=2580; floor(32000/31)=1032 | charge **1548** |
| T-PRO-13 | Upgrade Team (3 extra) to Business | D=30, R=15 | floor(12000x15/30)=6000; floor(5900x15/30)=2950 | charge **3050** |
| T-PRO-14 | Starter with extra seats | Starter \+ 1 extra | none | 422 EXTRA\_SEATS\_NOT\_AVAILABLE |
| T-PRO-15 | Downgrade blocked | Team with 20 members to Starter | none | 409 SEAT\_LIMIT\_EXCEEDED |
| T-PRO-16 | No change | Same plan and seats | none | 409 NO\_CHANGE |
| T-PRO-17 | Day counting | Period 1 Jan to 31 Jan (D=30), change on 11 Jan 14:00 UTC | elapsed=10, R=20 | R equals 20 |
| T-PRO-18 | Integer safety | Random totals and R, D | Compare with BigInt result | No float drift |
| T-PRO-19 | Plan catalogue | Seeded Plan rows and code constants | none | Equal 2000, 5000, 12000; 5, 15, 40; none, 300, 200 |

The assessment lists seven required case types (upgrade, downgrade, add seats, remove seats, first day, last day, two changes in one period). T-PRO-01 to T-PRO-13 cover all seven with 13 cases, above the minimum of 8\.

## **14.4 Authentication tests**

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-AUTH-01 | Sign up, log in, log out | Tokens issued, then refresh token revoked |
| T-AUTH-02 | Reuse of a used refresh token | 401 REFRESH\_REUSED |
| T-AUTH-03 | After reuse, the newest token from that family | 401 (family revoked) |
| T-AUTH-04 | Refresh after 30 days | 401 |
| T-AUTH-05 | Access token after logout-all | 401 on next request |
| T-AUTH-06 | Logout-all removes all device push tokens | Rows deleted |
| T-AUTH-07 | Password reset token used twice | Second use 400 |
| T-AUTH-08 | Reset token after 30 minutes; superseded reset token | 400 |
| T-AUTH-09 | Reset revokes all sessions | Old refresh tokens fail |
| T-AUTH-10 | Magic link used twice; expired | 400 |
| T-AUTH-11 | Login with unknown email and wrong password produce the same response | Same body and status |
| T-AUTH-12 | Reset request for unknown email | 202, same body |
| T-AUTH-13 | Concurrent refresh calls from the app client use one request (mobile test) | Single request |
| T-AUTH-14 | Static scan: no AsyncStorage calls handling tokens | 0 findings |

## **14.5 Team, invite, and seat tests**

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-SEAT-01 | Starter team with 5 seats used: create invite | 409 SEAT\_LIMIT\_REACHED |
| T-SEAT-02 | 10 parallel invite creations with one free seat | Exactly one invite is created; all others receive 409 SEAT\_LIMIT\_REACHED |
| T-SEAT-03 | Pending invites count toward seats | Counted |
| T-SEAT-04 | Revoke or expire invite frees a seat | Freed |
| T-SEAT-05 | Remove seats below usage | 409 SEAT\_LIMIT\_EXCEEDED |
| T-INV-01 | Email invite accepted with a different email | 403 INVITE\_EMAIL\_MISMATCH |
| T-INV-02 | Invite used twice; expired; revoked | 410 |
| T-INV-03 | Invite tokens stored hashed (database holds no raw token) | Pass |
| T-INV-04 | Invite creation rate limit | 429 after limit |
| T-INV-05 | Accept routes by token prefix to the right shard | Correct team |
| T-TEAM-01 | Remove member with upcoming shifts | 409 MEMBER\_HAS\_UPCOMING\_SHIFTS |
| T-TEAM-02 | Exactly one Owner per team (constraint) | Second Owner insert fails |

## **14.6 Shift, feed, and cache tests**

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-SHIFT-01 | Create, edit, delete flow by Manager | Success; activity written |
| T-SHIFT-02 | 10 parallel overlapping creates | Exactly one succeeds; others 409 |
| T-SHIFT-03 | Stale version edit | 409 STALE\_VERSION |
| T-SHIFT-04 | Shift insert failure rolls back its activity record | Neither exists |
| T-SHIFT-05 | UTC storage and time-zone display (Africa/Lagos) | 09:00 display for 08:00Z |
| T-SHIFT-06 | Calendar window over 42 days | 400 |
| T-FEED-01 | Walk all pages of 10,000+ records | Each record once; none missing |
| T-FEED-02 | 50 records with identical timestamps, page size 20 | All 50 once |
| T-FEED-03 | Bad cursor | 400 INVALID\_CURSOR |
| T-FEED-04 | Insert 3 rows between page 1 and 2: cursor has no repeats; an offset implementation repeats | Pass (demonstrates why) |
| T-FEED-05 | createdAt round trip through JSON keeps millisecond value | Equal |
| T-FEED-06 | Query plan uses the composite index and has no sort node | Plan assertion |
| T-FEED-07 | Mobile: fast scroll sends one request per page | Single request |
| T-FEED-08 | Mobile: empty, loading, end, first-page error, next-page error states render | Pass |
| T-CACHE-01 | Second calendar read is a cache hit | Hit logged |
| T-CACHE-02 | Shift edit invalidates the calendar cache | Next read shows change |
| T-CACHE-03 | Roster cache invalidated on membership change | Fresh |
| T-CACHE-04 | No key exists for subscription, payment, credit, or webhook data | Key scan finds none |
| T-CACHE-05 | Redis down: reads still succeed | 200 |
| T-RYW-01 | Write sets ryw key with 5 s TTL | Set |
| T-RYW-02 | Read within 5 s uses primary | db\_target=primary |
| T-RYW-03 | Read after 5 s uses read connection | replica |
| T-RYW-04 | Authorization reads always use primary | Primary |

## **14.7 Swap tests**

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-SWAP-01 | Happy path: request, accept, approve | Shift assignee changes; 3 activity records |
| T-SWAP-02 | 20 parallel requests, same idempotency key | One swap; same response |
| T-SWAP-03 | 20 parallel requests, different keys, same shift | One swap; 19 SWAP\_ALREADY\_PENDING |
| T-SWAP-04 | Colleague declines | DECLINED; terminal |
| T-SWAP-05 | Requester cancels in PENDING\_COLLEAGUE | CANCELLED |
| T-SWAP-06 | Requester cancels in PENDING\_MANAGER | CANCELLED |
| T-SWAP-07 | Manager rejects | REJECTED; shift unchanged |
| T-SWAP-08 | Approve before colleague accepts | 409 INVALID\_STATE |
| T-SWAP-09 | Approver is the requester | 403 |
| T-SWAP-10 | Approve and cancel race | One wins; other 409 |
| T-SWAP-11 | Shift edited while swap is active | Swap CANCELLED (SHIFT\_CHANGED) |
| T-SWAP-12 | Shift deleted while swap is active | Swap CANCELLED |
| T-SWAP-13 | Shift starts; sweeper runs | EXPIRED |
| T-SWAP-14 | Target overlaps at approval time | 409 SHIFT\_OVERLAP; swap stays PENDING\_MANAGER |
| T-SWAP-15 | Mobile: simulated 500 restores UI and label within 300 ms | Pass |
| T-SWAP-16 | No eligible approver | 409 NO\_ELIGIBLE\_APPROVER |

## **14.8 Payment, webhook, ledger, and grace tests**

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-WH-01 | Invalid or missing verif-hash header | 401; no event stored as valid |
| T-WH-02 | Valid verif-hash format, but secret hash mismatch | 401 |
| T-WH-03 | Same event sent 3 times | One ledger entry; two duplicate acknowledgements (composite event:data.id dedupe) |
| T-WH-04 | Event arrives before payment attempt is visible | Job retries with backoff, then succeeds |
| T-WH-05 | Paid amount differs from expected (underpayment) | AMOUNT_MISMATCH_UNDERPAYMENT; no activation |
| T-WH-06 | Webhook processed in a job, response under 2 s | Pass |
| T-WH-07 | Job fails 8 times | Event FAILED; job in failed list |
| T-IDEM-01 | Same key and body twice | Same stored response; one provider call |
| T-IDEM-02 | Same key, different body | 422 IDEMPOTENCY_KEY_REUSED |
| T-IDEM-03 | Same key while first is running | 409 IDEMPOTENCY_IN_PROGRESS |
| T-IDEM-04 | Lost response then retry | One charge |
| T-LEDGER-01 | UPDATE on a ledger row | Database error |
| T-LEDGER-02 | DELETE and TRUNCATE | Database error |
| T-LEDGER-03 | Application role lacks UPDATE and DELETE privileges | Confirmed |
| T-LEDGER-04 | Replay ledger equals stored subscription for every scenario | Equal |
| T-LEDGER-05 | Correction is a new row referencing reversesEntryId; balance changes accordingly | Pass |
| T-LEDGER-06 | Duplicate (sourceEventId, kind) insert | Unique violation |
| T-PAY-01 | First checkout: redirect alone does not activate; webhook payload alone does not activate; server-side Flutterwave verification (GET /v3/transactions/{id}/verify) confirming status=successful, tx_ref, currency, and exact amount is required | Pass |
| T-PAY-02 | Upgrade charges net and applies change only after webhook and verification | Pass |
| T-PAY-03 | Renewal applies pending downgrade and credit | Correct amount |
| T-PAY-04 | Renewal with zero amount due | No payment; period advances |
| T-PAY-05 | Two billing changes at once | Second gets BILLING_BUSY |
| T-PAY-06 | Quote older than 15 minutes | QUOTE_EXPIRED |
| T-PAY-07 | Overpayment: verified amount exceeds expected cents | AMOUNT_MISMATCH_OVERPAYMENT; automated activation withheld; flagged for manual review |
| T-PAY-08 | Transaction reference or currency mismatch during verification | VERIFICATION_FAILED; no activation; security alert logged |
| T-PAY-09 | Distinct webhook events for same transaction (e.g. charge vs refund) | Both events recorded distinctly via composite event:data.id dedupe; transaction idempotency preserved |
| T-GRACE-01 | Renewal failure: PAST_DUE, graceEndsAt = failure + 3 days, Owner notified | Pass |
| T-GRACE-02 | Day 1 and day 2 notifications sent | Pass |
| T-GRACE-03 | Day 3: RESTRICTED; writes return 402; reads work | Pass |
| T-GRACE-04 | Payment during grace restores ACTIVE | Pass |
| T-GRACE-05 | Owner can reach billing while restricted | Pass |

## **14.9 Notification, job, and settings tests**

| ID | Test | Expected |
| :---- | :---- | :---- |
| T-NOTIF-01 | Non-urgent event at 23:00 local, quiet hours 22:00 to 07:00 | Scheduled for 07:00 local |
| T-NOTIF-02 | Event at 21:59 and at 22:00 (boundary) | Sent / delayed |
| T-NOTIF-03 | Quiet window crossing midnight evaluated correctly | Pass |
| T-NOTIF-04 | Shift change for a shift starting in 90 minutes | Sent during quiet hours |
| T-NOTIF-05 | Time zone America/New\_York across a daylight-saving change | Correct local end time |
| T-NOTIF-06 | Category switch off | SKIPPED\_PREFERENCE |
| T-NOTIF-07 | Fake Expo DeviceNotRegistered | Token deleted |
| T-NOTIF-08 | API request that triggers a notification makes no Expo call before returning | Pass |
| T-NOTIF-09 | Mobile: tap opens the correct screen; wrong team switches active team; deleted item shows "no longer available" | Pass |
| T-NOTIF-10 | New user signs in on a device that had another user's push token | Token reassigned |
| T-NOTIF-11 | Delayed notification dropped if shift has started | SKIPPED\_OBSOLETE |
| T-NOTIF-12 | Retried job does not send twice (dedupe key) | One send |
| T-JOB-01 | Job retries use increasing delays | Delays grow |
| T-JOB-02 | After attempt limit the job is in the failed list and job\_failed\_final is logged | Pass |
| T-JOB-03 | Stuck PENDING notification is re-queued by the sweeper | Pass |
| T-SET-01 | GET and PATCH /me/settings | Persist |
| T-SET-02 | Invalid time zone; start equals end | 422 |
| T-SET-03 | Mobile: forced 500 on save restores previous UI value | Pass |
| T-SET-04 | Two changes to one setting 1 second apart | Later wins |
| T-SET-05 | Device B shows device A's change after foreground refetch | Pass |
| T-SET-06 | Quiet hours saved on one device delay a notification to another | Pass |
| T-SET-07 | Different settings changed by two devices both persist | Pass |
| T-OFF-01 | Mobile: offline cold start shows persisted shifts and label | Within 2 s |
| T-OFF-02 | Writes disabled offline | Pass |
| T-OFF-03 | Label uses server time from last fetch | Equal |
| T-OFF-04 | Logout clears persisted shifts | Cleared |
| T-OFF-05 | Ended shifts dropped on hydrate | Dropped |
| T-RATE-01 | 11th login in 15 minutes from one IP | 429 |
| T-RATE-02 | Page size above 50 | Clamped or 400 |
| T-VAL-01 | Route inventory: every route declares Zod schemas for body, query, and params; an invalid body returns 400 VALIDATION\_ERROR | Build fails otherwise |
| T-RATE-03 | 6th payment initiation by one user within a minute | 429 |
| T-SEC-01 | Bundle scan finds no secret-like strings; only the four allowed EXPO\_PUBLIC\_ names | Pass |
| T-SEC-02 | No raw SQL on team tables without teamId; raw queries use parameters | Lint passes |
| T-SEC-03 | Sample logs contain no passwords, tokens, or authorization codes | Pass |

## **14.10 Acceptance summary**

A phase is accepted only when: its listed tests pass in CI, its evidence artifacts are stored, and its gate in section 19 is signed off by you. The assessment's required test results are the permission suite, the isolation suite, and the proration suite. Their reports are stored in docs/evidence/tests/ (planned) and linked from README.

# **15\. Success Metrics**

| M-19 | Three first-time testers, without help, join through an invite link, find their shift, and request a swap within 5 minutes each | 3 of 3 testers complete the flow | Moderated usability check | Test notes |
| :---- | :---- | :---- | :---- | :---- |

These measure whether the graduation assessment is met. They are engineering and evidence metrics. Rota has no live users, so adoption metrics are out of scope.

| ID | Metric | Target | How measured | Tool |
| :---- | :---- | :---- | :---- | :---- |
| M-01 | Mandatory requirements with a passing test or stored artifact | 100% of AR-xx rows | Traceability matrix review | Section 22 plus CI report |
| M-02 | Permission tests passing | 16 of 16 (T-PERM) | CI | Test runner |
| M-03 | Isolation tests passing | 10 of 10 (T-ISO) | CI | Test runner |
| M-04 | Proration cases passing | At least 13 cases passing (T-PRO-01 to T-PRO-13); T-PRO-14 to T-PRO-19 are guard tests | CI | Test runner |
| M-05 | Duplicate webhook delivery creates extra ledger rows | 0 | T-WH-03 | Test runner |
| M-06 | Ledger mutation attempts that succeed | 0 | T-LEDGER-01 to 03 | Test runner |
| M-07 | Ledger replay matches stored subscription | 100% of scenarios | T-LEDGER-04 | Test runner |
| M-08 | Feed query execution time on 10,000+ rows after index | under 50 ms | EXPLAIN ANALYZE | PostgreSQL |
| M-09 | Feed endpoint p95 at 200 virtual users, cache on | under 300 ms | Load test | k6 |
| M-10 | Feed endpoint error rate at 200 virtual users | under 1% | Load test | k6 |
| M-11 | Improvement from caching on the feed first page | p95 reduction of at least 30% (\[ASSUMPTION\]); report p50 and p95 before and after | Load test | k6 |
| M-12 | Cold start to visible offline shifts | within 2 s | Device test | Manual timing, demo video |
| M-13 | Event-to-push-accepted time for urgent notifications (online) | p95 under 10 s over a scripted run of 50 events | Notification log timestamps | Logs |
| M-14 | Final job failures that were not retried the configured number of times | 0 | Queue metrics | BullMQ, logs |
| M-15 | Secret-like strings found in the app bundle | 0 | CI scan | Scan script |
| M-16 | Deliverables linked and reachable in SUBMISSION.md | 100% | Manual click-through | Checklist |
| M-17 | Demo video length | 3:00 or less | Video file | Player |
| M-18 | Interview preparation questions answered in LEARNING-LOG | 8 of 8 | Review | Document |

# **16\. Performance Targets and Load-Testing Plan**

## **16.1 Targets**

| Target | Value | Label |
| :---- | :---- | :---- |
| Feed query execution (indexed, 10,000+ rows) | under 50 ms | \[ASSUMPTION\] |
| Feed endpoint p95 at 200 virtual users, cached | under 300 ms | \[ASSUMPTION\] |
| Error rate at 200 virtual users | under 1% | \[ASSUMPTION\] |
| Pool wait p95 during the load test | under 20 ms | \[ASSUMPTION\] |
| Before and after caching reported | Required | AR-71 |
| Scripts and written report in load-tests/ | Required | AR-17 |

The assessment requires the measurement and the report, not specific numbers. The numbers above are project targets, not verified results.

## **16.2 Test design (AR-71)**

| Item | Plan |
| :---- | :---- |
| Tool | k6 |
| Scenario | 200 virtual users load the activity feed at once: ramp 0 to 200 over 30 s, hold 2 min, ramp down |
| Behavior per user | Fetch the first page, then fetch 2 more pages with the returned cursor, with a short think time (0.5 to 1.5 s) \[ASSUMPTION\] |
| Data | One team with at least 10,000 activity records, One Business team with 40 members and at least 10,000 activity records; 200 virtual users share 40 tokens. Rate limits are raised only with a test-only flag, and this is documented in the report. (generated by a setup script, valid for the test duration) |
| Environment | The deployed backend, or an equivalent staging instance. Same instance and data for all runs. Provider terms and free-tier limits are checked first (checklist). |
| Rate limits | Raised through a test-only flag. Disabled in production. Stated in the report. |
| Runs | **A.** Cache disabled (CACHE\_ENABLED=false), index present. **B.** Cache enabled. Optional **C.** No index, cache disabled, to show the index effect. |
| Repeats | Each run repeated 3 times; report the median run \[ASSUMPTION\] |

## **16.3 Metrics captured per run**

| Metric | Source |
| :---- | :---- |
| p50, p90, p95, p99 request duration | k6 summary |
| Requests per second | k6 |
| Error rate and error codes | k6 |
| Cache hit ratio | Server logs |
| Database pool wait p95 and active connections | Server metrics log |
| Query time from database | pg\_stat\_statements if available \[UNVERIFIED\], else server timings |
| CPU and memory of the API instance | Host dashboard if available |

## **16.4 Report template (load-tests/REPORT.md, planned)**

| Run | Cache | Index | p50 | p95 | p99 | RPS | Error rate | Cache hit ratio |
| :---- | :---- | :---- | :---- | :---- | :---- | :---- | :---- | :---- |
| A | off | yes | planned | planned | planned | planned | planned | n/a |
| B | on | yes | planned | planned | planned | planned | planned | planned |
| C (optional) | off | no | planned | planned | planned | planned | planned | n/a |

The report also states the hardware and plan used, the data size, the test date, the raised-limits flag, and one paragraph interpreting the change. It must not claim numbers that were not measured.

## **16.5 Other performance checks**

* EXPLAIN ANALYZE before and after the index (11.5).  
* A pooling check: run the same load with a deliberately tiny pool (for example 2\) and a normal pool to show wait time effects. \[OPTIONAL\]

# **17\. Required Documentation and Submission Evidence**

All items are **planned**. None exists yet. Status for every row is "Planned".

| Deliverable | Planned content | Evidence it is complete | Phase | Source |
| :---- | :---- | :---- | :---- | :---- |
| Public GitHub repository (or linked app and backend repos) | Source, migrations, seeds, tests, load-tests/ | Repository URL opens publicly | P12 | AR-72 |
| Android development build link | EAS Build output installable on Android, plus instructions. A second internal "preview" build for reviewers who cannot run a dev server is \[ASSUMPTION\], to be checked (checklist 17). | Link downloads and installs | P7, P12 | AR-73 |
| Deployed backend URL | Running API and worker, /healthz and /readyz | URL responds; readiness shows both shards and Redis | P1, P12 | AR-74 |
| README.md | What Rota is, stack, setup, env var names, how to run tests and seeds, links to every document, **app store billing section (AR-08, 9.11)**, known limits | Section list checked | P11 | AR-75, AR-08 |
| ARCHITECTURE.md | Components, data flow, pool-size reasoning with measured wait, read/write routing, caching table, queue settings, hosting verification results, EXPLAIN plans, payment-trace runbook | Review | P11 | AR-75 |
| STATE.md | Table of data to storage, lifecycle, sync, reason (7.9) | Every item in 7.9 mapped | P9 | AR-36, AR-75 |
| SECURITY.md | At least 8 threats and mitigations (plan lists 16), EXPO\_PUBLIC\_ table, token model, known limits | Count of threats at least 8 | P11 | AR-47, AR-75 |
| SHARDING.md | Shard key and why, routing, hot shard, very-large-team plan, queries made harder, simulation evidence | Review | P10 | AR-69, AR-75 |
| LEARNING-LOG.md | Answers to the 8 interview questions; explain-back paragraphs in my own words for key decisions (cursor pagination, proration, idempotency, sharding, optimistic updates) | 8 answers present | P12 | AR-75, AR-81; explain-back paragraphs are BR-03 |
| Architecture diagram | Components and data flow (based on 7.2), exported as an image and embedded in README and ARCHITECTURE | File present | P11 | AR-76 |
| Test results | Reports for permissions, isolation, and proration | Files in docs/evidence/tests/ | P3, P8, P11 | AR-77 |
| Load test scripts and report | load-tests/ with k6 scripts and REPORT.md | Folder present; report has measured numbers | P10 | AR-17, AR-78 |
| EXPLAIN ANALYZE evidence | Before and after plans | Files in docs/evidence/explain/ | P4 | AR-27 |
| Seed script | At least 10,000 activity records | Script runs; count query shows 10,000+ | P4 | AR-31 |
| 3-minute demo video | See storyboard below | Length at most 3:00 | P12 | AR-79 |
| LinkedIn post about one decision | One technical decision, with reasoning. Suggested topic: why money is calculated on the server with an immutable ledger, or why the feed uses cursor pagination. Topic is \[ASSUMPTION\]; you choose. | Post URL | P12 | AR-80 |
| SUBMISSION.md | All required links in one file | Links reachable | P12 | BR-02 (the task brief (BR-xx); not in the assessment text) |

## **17.1 Demo video storyboard (3:00 maximum, \[ASSUMPTION\])**

Pre-seed the team. On two devices show: invite-link join; shift publish and push tap; swap through approval; Postman 403 for a forbidden action; airplane mode with upcoming shifts visible. Pre-record the payment step and show it for 10 seconds. Put the evidence tables on screen as text for 15 seconds.

| Time | Shown |
| :---- | :---- |
| 0:00 to 0:15 | Rota overview, roles |
| 0:15 to 0:45 | Owner signs up, creates team, pays in test checkout, team becomes active |
| 0:45 to 1:05 | Invite by link, deep link opens, joins right team |
| 1:05 to 1:35 | Manager publishes a shift; push arrives; tap opens the shift |
| 1:35 to 2:05 | Swap: request (instant UI), accept, approve |
| 2:05 to 2:20 | Staff calls delete endpoint with Postman: 403 |
| 2:20 to 2:35 | Offline: airplane mode, shifts and "last updated" |
| 2:35 to 3:00 | Evidence: tests, EXPLAIN before and after, load-test table |

## **17.2 LEARNING-LOG interview answer outline**

| Question (assessment) | Answer must cover |
| :---- | :---- |
| 1\. Why cursor pagination instead of offset? Show what breaks with offset. | 5.5 explanation and test T-FEED-04 |
| 2\. A Staff user calls delete shift in Postman. What stops them? | Auth chain, policy map, 403, T-PERM-01 |
| 3\. Access token stolen: what can the attacker do and for how long? | 8.1 answer |
| 4\. Team customer adds 3 seats with 12 days left in a 30-day period: calculate the charge. | 360 cents (\$3.60), worked in 9.6 (assumes 3 seats beyond the 15 included) |
| 5\. Provider sends the same webhook three times. | 6.5 dedupe, unique index, T-WH-03 |
| 6\. User changes quiet hours on phone offline, then on tablet. Which wins? | 5.9 conflict note |
| 7\. Why team\_id as shard key? When does it fail? | 7.8 answer |
| 8\. Why are push notifications sent from a job instead of the request? | Slow and unreliable third party, retries, user waits, T-NOTIF-08 |

# **18\. Assumptions and Proposed Decisions**

This table lists every \[ASSUMPTION\] and \[PROPOSED\] item that changes behavior. Assessment requirements are excluded. "Review" means I want your confirmation.

| ID | Label | Decision | Reason | Impact if wrong | Review |
| :---- | :---- | :---- | :---- | :---- | :---- |
| A-01 | OPEN-Q, PROVISIONAL BASELINE | Staff request and manager approval is the assessment requirement (AR-21); one-way takeover vs two-way trade is unresolved (OQ-08). A one-way takeover flow is retained provisionally for P6 planning. | Assessment does not define swap shape; model left explicitly open | Swap state machine, schema, UI, tests change if two-way is required | **Yes (OQ-08)** |
| A-02 | PROPOSED | Open shift giveaways out of scope for v1; two-way trades left unresolved under OQ-08 | Keep scope bounded | Revisit in P6 | No |
| A-03 | PROPOSED | Grace period is 3 days | Your brief (BR-01). The supplied assessment text says "a set number of days". | Change one config value and the tests | **Yes** (confirm against the source document) |
| A-04 | PROPOSED | Downgrades at period end | Your answer; matches assessment scenario | Low | No |
| A-05 | PROPOSED | No free trial, no automatic refunds | Your answer | New states and ledger rows | No |
| A-06 | PROPOSED | Cancellation stops renewal; access to period end | Your answer | Lifecycle changes | No |
| A-07 | PROPOSED | Urgent notification: shift cancel or change within 2 hours of start | Your answer | Tests and rule change | No |
| A-08 | PROPOSED | Ordinary billing reminders respect quiet hours | Your answer | Notification rules | No |
| A-09 | PROPOSED | English only at launch; extensible | Your answer | Localization work later | No |
| A-10 | PROPOSED | Team extra seats uncapped; any cap configurable | Your answer; assessment gives no cap | Add a config value | No |
| A-11 | PROPOSED | Choose magic link, not Google sign-in | Assessment allows either; magic link avoids OAuth setup | Add Google flow later | No |
| A-12 | PROPOSED | Express, Prisma, Resend, Flutterwave default (selected payment provider) | Assessment permits equivalents | Swap libraries | No |
| A-13 | ASSUMPTION | Billing final warning is day 2; restriction notice is day 3 | With a 3-day grace, day 3 is the restriction moment. Warning needs lead time. | Notification schedule | **Yes** |
| A-14 | ASSUMPTION | Proration floors each component (not round half up) | Assessment's worked example says "rounded down" | Penny differences | **Yes** (changes the prior version) |
| A-15 | ASSUMPTION | Change day counts as remaining: R = D - elapsed | Matches the assessment example (20 days left on the 11th of a 30-day period) | Test numbers change | No |
| A-16 | ASSUMPTION | Seat removal creates a credit applied at next renewal; no cash refund | Assessment says refunds add risk; tests need a remove-seats case | Billing rules change | **Yes** |
| A-17 | ASSUMPTION | Credits apply at renewal only, not to mid-cycle charges | Simplicity | Customer fairness | No |
| A-18 | ASSUMPTION | Restricted mode: read-only for all roles; Owner can pay (the prior version stated "Owner billing only") | Locking the Owner out of the schedule while staff can read it is illogical | Access rules | **Yes** |
| A-19 | ASSUMPTION | New team starts NO_SUBSCRIPTION and is restricted until first payment | "No trial" leaves no state before payment | Onboarding flow | **Yes** (OQ-07) |
| A-20 | ASSUMPTION | Seats in use count all roles including the Owner, plus pending invites | Assessment says "sixth person" | Seat math and tests | **Yes** (OQ-06) |
| A-21 | ASSUMPTION | Billing period is one calendar month anchored on start date with day clamping | Needed for D | Proration inputs | No |
| A-22 | ASSUMPTION | Quote valid 15 minutes; confirmation uses stored numbers | Prevents mismatched charges | Table and flow | No |
| A-23 | ASSUMPTION | Ledger has zero-amount marker rows for failure, scheduled change, cancel request; each row stores post-event state | Needed to rebuild state from ledger | Ledger shape | No |
| A-24 | ASSUMPTION | Renewals attempt stored Flutterwave card authorization (/v3/tokenized-charges) [UNVERIFIED OQ-02]; fallback is hosted checkout | Needed for repeat charges without provider plans | Renewal flow | No (verify in P0) |
| A-25 | ASSUMPTION | Feed first page is cached (30 s TTL) | Needed for the required before/after load test | Cache design | No |
| A-26 | ASSUMPTION | Roles are never cached | Immediate permission changes | Slight DB load | No |
| A-27 | ASSUMPTION | 5-second primary pinning after a write | From the assessment scenario | Tunable | No |
| A-28 | ASSUMPTION | 64 logical shard buckets mapped to 2 shards | Allows later rebalancing | Router detail | No |
| A-29 | ASSUMPTION | Home tables live on shard 0 | Two databases only | Simulation vs production | No |
| A-30 | ASSUMPTION | UserTeam directory on shard 0; Membership.displayName snapshot | Avoid cross-shard queries | Consistency repair job | No |
| A-31 | ASSUMPTION | Creating a shift publishes it (no draft state) | Brief says "publishes shifts" but lists no draft feature | Draft state would be new scope | **Yes** |
| A-32 | ASSUMPTION | Manager may delete shifts; Staff may not | Delete is an edit-class action; Staff refusal is explicit | Policy map | **Yes** |
| A-33 | ASSUMPTION | Owner-only invites, role changes, member removal | Assessment says "an owner invites" | Permissions | No |
| A-34 | ASSUMPTION | All members see the full team calendar and feed | Typical rota behavior; assessment silent | Privacy | No |
| A-35 | ASSUMPTION | Any member with a future shift may request a swap | Assessment names Staff but does not forbid others | Permissions | No |
| A-36 | ASSUMPTION | Approver must not be requester or target; no eligible approver blocks the request | Prevents self-approval deadlock | Edge cases | No |
| A-37 | ASSUMPTION | Offline settings edits are refused and rolled back | Keeps the conflict rule simple | Offline queue is extra scope | No |
| A-38 | ASSUMPTION | Offline data stale after 15 min online; warning after 24 h offline | Fills undefined staleness | Tunable | No |
| A-39 | ASSUMPTION | Billing push can be switched off, but billing state shows in app regardless | Assessment requires category toggles | Owner may miss pushes | No |
| A-40 | ASSUMPTION | Access token 15 min, refresh 30 days, JWT HS256, Argon2id | Assessment says "short-lived" | Tunable | No |
| A-41 | ASSUMPTION | HTTPS landing pages for invite, magic link, reset | Custom schemes often fail in email | Backend routes | No |
| A-42 | ASSUMPTION | Rate-limit numbers in 8.4 | Assessment sets no numbers | Tunable | No |
| A-43 | ASSUMPTION | Redis outage: payment and reset fail closed, others fail open | Safety versus availability | Tunable | No |
| A-44 | ASSUMPTION | Queue settings in 6.1 | Starting points | Tune in P10 | No |
| A-45 | ASSUMPTION | Extra tools: Luxon, react-native-calendars, Pino, Vitest or Jest, Supertest | Needed for build and tests | Replaceable | No |
| A-46 | ASSUMPTION | Member removal blocked while the member has upcoming shifts | Avoids orphan shifts | Owner must reassign first | No |
| A-47 | ASSUMPTION | Shifts soft-deleted; activity has no foreign keys to shifts | History must survive deletion | Query filters | No |
| A-48 | ASSUMPTION | Email verification token storage | Superseded by FR-005a | Reuses MagicLinkToken with ev_ prefix; OQ-AUTH-02 | No |
| A-49 | ASSUMPTION | Sign-up reveals "email unavailable" (rate limited) | Usability | Enumeration risk, documented | No |
| A-50 | ASSUMPTION | Seed includes at least 50,000 activity rows in total | Make the index plan meaningful | Seed time | No |
| A-51 | ASSUMPTION | LEARNING-LOG holds the 8 interview answers | Assessment lists the file but not its content | Move answers if you prefer | No |
| A-52 | ASSUMPTION | Android build: development profile, plus a preview profile if needed | Reviewers may lack a dev server | Build plan | No (verify) |

# **19\. Phased Roadmap**

**Effort estimates are focused person-days (`[ASSUMPTION]`), not calendar-time promises.** Availability must be confirmed before committing to milestone dates.

**P0 spikes (resolve high-risk unknowns first):**

* **Spike A — Push:** produce an Android development build, register a push token, and receive a test push on a physical device.  
* **Spike B — Payments:** verify test-mode checkout, webhook signature validation through a tunnel, saved-authorization charge, provider verification API, minimum amount, currency, and whether the provider echoes the reference.  
* Keep the provider capability checklist as a Phase 0 gate; do not assume a feature is available until demonstrated.

**P1 cache invalidation foundation:** implement bumpVersion(teamId, kind) and call it from every relevant write path. P10 enables the cache, rather than retrofitting invalidation.

**Scope cut line (Could items only; never remove or weaken any `AR-xx` requirement):** stampede lock, ledger integrity job, preview build profile, load run C, pool experiment, row-level security, App Links, a separate retry-payment endpoint (fold retry into checkout), and member-role UI polish.

The work is sequenced into small phases. **No mandatory requirement is dropped.** If time runs short, the order below still protects the hardest requirements: money, security, and data correctness come before polish. Each phase ends at a gate that you review before the next phase begins.

**Dependency summary.** P0 gates everything. P1 gates P2 to P10. P2 gates P3. P3 gates P4 and P8. P4 gates P5. P5 gates P6, P7, P9. P7 gates P8's notifications. P8 and P4 feed P10 (data volume). P11 and P12 close the project.

## **P0. Verification and decisions**

| Item | Detail |
| :---- | :---- |
| Objective | Remove unknowns that can force a redesign |
| Scope | Complete the 18-row provider verification checklist (7.4). Close OQ-01, OQ-02, OQ-05, OQ-06, OQ-07. Confirm A-01 (provisional swap baseline, OQ-08), A-13, A-14, A-16, A-18, A-31, A-32. Create accounts for the chosen host, Flutterwave test account, Resend, Sentry, Expo, Firebase (for push credentials). |
| Dependencies | Your answers to open questions |
| Files introduced later | docs/verification.md, .env.example |
| Acceptance | Every checklist row has a result, a source link, and a date. Chosen provider supports two databases, btree_gist, noeviction Redis, always-on worker, and a test-mode currency plan. |
| Tests and evidence | The verification document |
| Gate | You approve the hosting provider, payment provider, and transaction currency decision in writing |

## **P1. Backend foundation and shard router**

| Item | Detail |
| :---- | :---- |
| Objective | A deployed, observable API on two databases |
| Scope | Express and TypeScript; config validation; Zod middleware; error format; request-ID logging; Sentry; Prisma schema and migrations on both shards including raw SQL (11.3); shard router; pools; read/write routing with ryw keys; Redis client; health endpoints; two-database and Redis local setup; CI; first deployment |
| Dependencies | P0 |
| Files introduced later | apps/api/src/{server,config}, apps/api/src/db/{shards,router,pools}, apps/api/src/middleware/\*, prisma/schema.prisma, prisma/migrations/\*, docker-compose.yml, .github/workflows/ci.yml |
| Acceptance | Both shards migrate from scratch. /readyz reports both shards and Redis. Router sends the same team ID to the same shard every time. |
| Tests and evidence | T-ISO-10, T-RYW-01 to T-RYW-04, migration test, deployed /readyz response saved |
| Verify before P2 | CI green; deployed URL reachable; both databases show the schema |

## **P2. Authentication**

| Item | Detail |
| :---- | :---- |
| Objective | Secure sessions on several devices |
| Scope | Sign-up, login, magic link, refresh rotation with reuse detection, logout, logout-all, password reset, authEpoch, emails queue, auth rate limits |
| Dependencies | P1 |
| Files introduced later | apps/api/src/modules/auth/\*, apps/api/src/queues/emails.ts, apps/api/src/lib/rateLimit.ts |
| Acceptance | AC-AUTH-1 to AC-AUTH-5 |
| Tests and evidence | T-AUTH-01 to T-AUTH-12, T-RATE-01 |
| Verify before P3 | Reuse detection and logout-all proven by tests; no raw tokens in the database |

## **P3. Authentication, Team Onboarding, RBAC, Invites, Seats**

| Item | Detail |
| :---- | :---- |
| Objective | Secure authentication, post-auth onboarding gate, server-enforced permissions, and cross-database team isolation |
| Scope | Account registration (any email, Full name, Password, Confirm password form validation), Continue with Google OAuth, email verification lifecycle, login, complete Forgot Password & Password Reset (single-use 30-min hashed tokens, session invalidation via authEpoch), refresh token rotation with reuse detection, post-auth onboarding gate ("Create a team" and "Join with an invitation"), invite context retention through auth, atomic Team and Owner Membership creation on tenant shard, cross-database UserTeam directory consistency, established roles (Owner, Manager, Staff), server-side RBAC policy map and guards, seat limit enforcement. Excludes multiple-team switching, last-used-team persistence, and auto-routing. |
| Dependencies | P2 |
| Files introduced later | packages/server/src/modules/{auth,teams,members,invites}/*, packages/server/src/auth/policy.ts, packages/server/src/queues/emails.ts, packages/server/src/middleware/auth.ts |
| Acceptance | AC-AUTH-1 to AC-AUTH-8, AC-TEAM-1 to AC-TEAM-6, AC-RBAC-1 to AC-RBAC-4 |
| Tests and evidence | T-AUTH-01 to T-AUTH-12, T-RATE-01, T-PERM-01 to T-PERM-16, T-ISO-01 to T-ISO-09, T-SEAT-01 to T-SEAT-05, T-INV-01 to T-INV-05, T-TEAM-01, T-TEAM-02. Permission and isolation test reports saved. |
| Verify before P4 | All authentication, onboarding, permission, and isolation tests green; route inventory test in CI |

## **P4. Shifts, calendar, activity feed**

| Item | Detail |
| :---- | :---- |
| Objective | Correct scheduling data and a correct, fast feed |
| Scope | Shift CRUD with overlap constraint and versioning; activity records written in the same transaction; calendar and upcoming-shifts endpoints; cursor feed; index migration; seed script (10,000+ rows); EXPLAIN ANALYZE before and after |
| Dependencies | P3 |
| Files introduced later | apps/api/src/modules/{shifts,activity}/\*, apps/api/src/lib/cursor.ts, scripts/seed-activity.ts, docs/evidence/explain/\* |
| Acceptance | AC-SHIFT-1, AC-SHIFT-3, AC-SHIFT-4, AC-FEED-1 to AC-FEED-4 |
| Tests and evidence | T-SHIFT-01 to T-SHIFT-06, T-FEED-01 to T-FEED-06; plan files before and after index; seed count output |
| Verify before P5 | Feed returns every record once on 10,000+ rows; plan shows an index scan |

## **P5. Mobile shell, auth, schedule, activity**

| Item | Detail |
| :---- | :---- |
| Objective | A real app on an Android device talking to the deployed backend |
| Scope | Expo app built in Antigravity; navigation; secure-store sessions; API client with single-flight refresh; TanStack Query setup; Zustand store; auth screens; team gate and switcher; invite deep link landing; Schedule (week and month); Activity with FlashList, pull to refresh, all states, duplicate-request guard; restricted and offline banners (UI only) |
| Dependencies | P2, P3, P4 |
| Files introduced later | apps/mobile/app/\*, apps/mobile/src/{api,store,features,components}/\* |
| Acceptance | AC-AUTH-4, AC-FEED-5, AC-TEAM-3, AC-TEAM-4 |
| Tests and evidence | T-AUTH-13, T-AUTH-14, T-FEED-07, T-FEED-08; screen recording on device |
| Verify before P6 | Sign in, switch teams, scroll 10,000+ items on a device without duplicate requests |

## **P6. Shift swaps**

| Item | Detail |
| :---- | :---- |
| Objective | The full swap lifecycle |
| Scope | Swap tables and partial unique index; state machine; idempotency records; approval transaction; sweeper; event hooks for notifications; mobile screens with optimistic request and rollback |
| Dependencies | P4, P5 |
| Files introduced later | apps/api/src/modules/swaps/\*, apps/api/src/lib/idempotency.ts, apps/mobile/src/features/swaps/\* |
| Acceptance | AC-SWAP-1 to AC-SWAP-5 |
| Tests and evidence | T-SWAP-01 to T-SWAP-16, T-IDEM-01 to T-IDEM-03 (shared helper) |
| Verify before P7 | State machine table equals tests; no double swaps under parallel load |

## **P7. Settings, notifications, and the Android development build**

| Item | Detail |
| :---- | :---- |
| Objective | Notifications that obey server-side settings, and a build that can receive them |
| Scope | Settings API and screens with optimistic updates; device registration; notifications and push-receipts queues; recipient rules; quiet hours and urgent rule; token cleanup; deep-link routing from taps; EAS development build with push credentials; AppState and NetInfo refetch |
| Dependencies | P5, P6 |
| Files introduced later | apps/api/src/modules/{settings,devices,notifications}/\*, apps/api/src/queues/notifications.ts, apps/mobile/src/features/settings/\*, eas.json, app.config.ts |
| Acceptance | AC-PUSH-1 to AC-PUSH-6, AC-SET-1 to AC-SET-4 |
| Tests and evidence | T-NOTIF-01 to T-NOTIF-12, T-JOB-01 to T-JOB-03, T-SET-01 to T-SET-07; build link; device video of a push and a tap |
| Verify before P8 | A real push arrives on a physical device and opens the right screen; quiet hours delay proven in a test |

## **P8. Billing, payments, ledger, grace, restriction**

| Item | Detail |
| :---- | :---- |
| Objective | Correct money |
| Scope in order | **8a** pure proration functions and all T-PRO tests (no I/O). **8b** plan catalogue seed, seat model, quotes. **8c** checkout, PaymentAttempt, idempotency, webhook endpoint and job, ledger table with trigger, replay function. **8d** renewals, scheduled changes, cancellation, failed renewal, grace steps, restricted mode. **8e** billing screens, checkout return, polling, banners. |
| Dependencies | P0 (currency and provider facts), P3 (seats), P7 (billing notifications, queues) |
| Files introduced later | apps/api/src/modules/billing/{plans,proration,quotes,checkout,webhooks,ledger,renewals,restriction}/\*, apps/mobile/src/features/billing/\* |
| Acceptance | AC-SUB-1 to AC-SUB-8 |
| Tests and evidence | T-PRO-01 to T-PRO-19, T-WH-01 to T-WH-07, T-IDEM-01 to T-IDEM-04, T-LEDGER-01 to T-LEDGER-06, T-PAY-01 to T-PAY-09, T-GRACE-01 to T-GRACE-05, T-SEAT-01 to T-SEAT-05; one manual test-mode payment recorded; proration test report saved |
| Verify before P9 | All payment tests green; a real test-mode checkout activates a team only after server-side Flutterwave verification (GET /v3/transactions/{id}/verify) and verified webhook; ledger replay equals stored state |

## **P9. Offline access and STATE.md**

| Item | Detail |
| :---- | :---- |
| Objective | Upcoming shifts available offline with an honest label |
| Scope | Query persistence for upcoming shifts only, hydrate filtering, last-updated label from server time, stale and warning rules, cache buster, clear on logout, write-disable offline |
| Dependencies | P5, P7 |
| Files introduced later | apps/mobile/src/lib/persist.ts, apps/mobile/src/features/schedule/OfflineBanner.tsx, STATE.md |
| Acceptance | AC-OFF-1 to AC-OFF-4 |
| Tests and evidence | T-OFF-01 to T-OFF-05; airplane-mode recording; STATE.md |
| Verify before P10 | STATE.md maps every item in 7.9 |

## **P10. System-design evidence**

| Item | Detail |
| :---- | :---- |
| Objective | Prove caching, pooling, routing, and sharding with data |
| Scope | Redis caching for roster, calendar, feed first page with versioned keys; pool tuning; queue tuning; sharding distribution evidence and SHARDING.md; k6 scripts; runs A, B (and C); REPORT.md |
| Dependencies | P1 to P9 (real data volume and endpoints) |
| Files introduced later | apps/api/src/cache/\*, load-tests/\*.js, load-tests/REPORT.md, SHARDING.md, scripts/seed-load-test.ts |
| Acceptance | NFR-001 to NFR-003 recorded; before and after numbers in the report |
| Tests and evidence | T-CACHE-01 to T-CACHE-05, T-RATE-02; k6 outputs; pool wait numbers |
| Verify before P11 | Report contains measured numbers for runs A and B; no cached key for money data |

## **P11. Hardening and documentation**

| Item | Detail |
| :---- | :---- |
| Objective | Everything a reviewer reads is accurate |
| Scope | SECURITY.md, ARCHITECTURE.md, README.md (including the app store billing section), architecture diagram, EXPO\_PUBLIC\_ audit, bundle secret scan in CI, log redaction check, payment-trace runbook and script, Sentry verification on app and server |
| Dependencies | P1 to P10 |
| Files introduced later | README.md, ARCHITECTURE.md, SECURITY.md, docs/diagram.png, scripts/payment-trace.ts |
| Acceptance | At least 8 threats documented; every EXPO\_PUBLIC\_ variable explained; runbook answers a payment question from logs |
| Tests and evidence | T-SEC-01 to T-SEC-03; saved test reports; Sentry event screenshots |
| Verify before P12 | Docs match the code; traceability matrix has no empty cell |

## **P12. Submission**

| Item | Detail |
| :---- | :---- |
| Objective | A reviewable package |
| Scope | Production deployment; final Android build link; 3-minute demo video; LinkedIn post; LEARNING-LOG.md with 8 answers and explain-back paragraphs; SUBMISSION.md with all links |
| Dependencies | P11 |
| Files introduced later | LEARNING-LOG.md, SUBMISSION.md |
| Acceptance | M-16 to M-18; every link opens in a private window |
| Tests and evidence | Link check; final CI run; fresh-install test of the Android build |
| Verify | You approve submission |

# **20\. Risks and Trade-offs**

## **20.1 Risks**

| ID | Risk | Likelihood | Impact | Mitigation |
| :---- | :---- | :---- | :---- | :---- |
| R-02 | Flutterwave test mode lacks repeat charges on a saved token (/v3/tokenized-charges), or account lacks USD test support (OQ-02) | Medium | High | Phase 0 verification. Fallback: hosted checkout for each renewal and change with an Owner-action step. |
| R-03 | Redis host is incompatible with BullMQ or evicts queue keys | Medium | High | Checklist items 1 to 4. Choose a host that allows noeviction. |
| R-04 | Free-tier services sleep, so webhooks and delayed jobs stall | High on some free tiers | High | Checklist item 11. Always-on worker or a paid tier for the demo period. |
| R-05 | Project size exceeds available time | High | High | Phase order, pure-function-first billing, no scope cuts, early review gates |
| R-06 | Cross-shard writes leave the directory out of step | Low | Medium | Ordered writes, reconciler, logged repair |
| R-07 | Email provider limits sending to arbitrary addresses in test mode | Medium | Medium | Verify (item 14). Demo with link invites, or verify a sending domain. |
| R-08 | Android push needs FCM credentials and a development build; Expo Go is unsupported | Medium | High | Start P7 build early; checklist item 16 |
| R-09 | Email verification operational restrictions | Medium | Low | Mitigated by FR-005a (reusing MagicLinkToken with ev_ prefix); restrictions tracked under OQ-AUTH-02 |
| R-10 | Small prorated amounts fall below Flutterwave's minimum charge | Medium | Medium | Verify minimum (item 15). Fallback: carry the amount to the next renewal as a ledger charge. |
| R-11 | Refresh-token race (two parallel refreshes) looks like reuse and signs the user out | Medium | Medium | Client mutex (FR-009); tested |
| R-12 | Load test from one machine and a free tier distorts results | High | Medium | Disclose in the report; raise limits only in the test environment |
| R-13 | Webhook event ID handling collapses distinct events on the same transaction | Low | Medium | Key deduplication on composite providerEventId (event:data.id); checklist item 15 |
| R-14 | Store billing rules prevent in-app checkout in production | High (for a real launch) | Low for this task | README section (AR-08) |
| R-15 | Daylight-saving bugs in quiet hours | Medium | Medium | Luxon and DST tests (T-NOTIF-05) |
| R-16 | Offline cache holds shift data in unencrypted storage | Low | Low | Persist only upcoming shifts; clear on logout. Encrypted storage is [OPTIONAL]. |
| R-17 | One Redis instance serves cache, rate limits, locks, and queues | Medium | High | Documented fail modes (13.4); separate instances in production |
| R-18 | Shift-swap model (one-way takeover vs two-way trade) is unresolved (OQ-08) | Medium | Medium | Staff request and manager approval is preserved (AR-21); one-way provisional baseline is isolated so two-way trades can be accommodated in P6 if confirmed |

## **20.2 Key trade-offs**

| Decision | Chosen | Alternative | Why |
| :---- | :---- | :---- | :---- |
| Authorization | Application-level team scoping plus policy map | PostgreSQL row-level security | Works across two shards without per-transaction session settings. RLS stays optional. |
| Proration rounding | Floor each component | Round half up | Matches the assessment's worked example |
| Settings sync | Refetch on open, foreground, reconnect | WebSockets | Allowed by the assessment; far less moving parts |
| Offline writes | Not supported | Offline queue | Assessment asks only for offline viewing |
| Renewal engine | Own scheduler and ledger | Provider subscription objects | Seat changes and our own proration conflict with provider plans |
| Money truth | Ledger plus projection | Mutable subscription row only | Required auditability and rebuild |
| Pagination | Cursor | Offset | Correct on a changing feed |
| Sharding key | team\_id | user\_id | Nearly every query is team-scoped |
| Notifications | Job per recipient with a log row | Inline send | Reliability, retries, quiet hours delay |
| Shift delete | Soft delete | Hard delete | Swaps and history keep references |

# **21\. Open Questions**

Only unresolved items are listed. Decisions you already made are in section 18\. Each question has a default so work can continue after review.

| ID | Question | Why it matters | Default used in this PRD | Needed by |
| :---- | :---- | :---- | :---- | :---- |
| OQ-01 | Which hosting provider for the API, workers, PostgreSQL (two databases), and Redis? | Redis eviction and persistence, always-on workers, replica availability, free-tier limits | None chosen. Three candidates in 7.4 pending verification. | End of P0 |
| OQ-02 | Which transaction currency does the Flutterwave test account support, and are tokenized recurring charges supported in test mode? | Catalogue stays USD cents. Charging requires an account-supported currency and verified recurring method. Both remain unresolved until P0 verification. | Catalogue stays USD cents. If USD test charging is supported, charge USD; otherwise determine test currency without assuming exchange rates. If tokenized charges fail, fall back to hosted checkout. | End of P0 |
| OQ-03 | May the day 2 final billing warning bypass quiet hours? | A quiet-hours delay could push the warning close to the restriction time | No. It respects quiet hours. The PRD must document whichever rule you pick and apply it consistently. | P7 |
| OQ-05 | Is the grace period exactly 3 days in the source assessment? | The supplied text says only "a set number of days". Your brief says 3. | 3 days, labeled [PROPOSED], one configuration value | P8 |
| OQ-06 | Does the Owner (and each Manager) occupy a seat? | Changes seat counts, the Starter limit, and tests | Yes. All active members count, plus pending invites. | P3 |
| OQ-07 | What can a brand-new team do before its first payment, given no free trial? | Without a rule, onboarding is undefined | Restricted until first payment; the Owner can reach billing | P3 |
| OQ-08 | Which shift-swap model does the assessment require: one-way takeover or two-way trade? | Assessment requires staff to submit swap requests and managers to approve or reject (AR-21), but leaves one-way vs two-way unspecified. | Provisional baseline one-way state machine pending confirmation before Phase P6. Clearly labeled as provisional and not a confirmed decision. | Before P6 |
| OQ-AUTH-01 | Are specific password complexity rules (e.g. uppercase, lowercase, numbers, symbols, zxcvbn entropy score) required beyond length (10 to 128 characters)? | Dictates frontend and Zod password validation schemas. | Baseline is 10 to 128 characters hashed with Argon2id; additional complexity rules remain an open question. | P3 |
| OQ-AUTH-02 | What operational restrictions apply to unverified email accounts before verification link confirmation? | Affects onboarding UX: whether an unverified user can immediately create a team or accept an invite, or is blocked until email verification. | Baseline allows creating team or accepting invite with an unverified banner; strict blocking remains an open decision. | P3 |
| OQ-AUTH-03 | Does repeated failed login trigger an account lockout period in Redis, or rely strictly on sliding-window 429 rate limiting? | Security vs account lockout denial-of-service trade-off. | Baseline is Redis sliding-window 429 rate limiting (5 per 15 min per email); temporary lockout duration remains an open question. | P3 |
| DISCREPANCY-LANG-01 | Should language preference sync to the server (`UserSettings.language`) or remain strictly client-side local preference? | Cross-device preference consistency vs server schema scope. | Default: sync to UserSettings; remains unresolved open discrepancy. | P3, P7 |

# **22\. Requirement Traceability Matrix**

The Assessment reference column maps PRD IDs to the supplied assessment structure; AR IDs are internal traceability IDs, not source-assessment IDs.

Every row traces one assessment requirement (AR) or brief requirement (BR) to its PRD section, phase, test, and evidence. Test IDs are defined in section 14\. Evidence items are planned, not existing. A requirement is complete only when its test passes or its artifact exists.

| ID | Requirement (short) | PRD section / IDs | Phase | Test(s) | Evidence (planned) |
| :---- | :---- | :---- | :---- | :---- | :---- |
| AR-01 | React Native with Expo, built in Antigravity | 1.2, 12 | P5 | Manual device run | App on device; repo |
| AR-02 | Backend (Node.js) with PostgreSQL | 1.2, 7.3, 11 | P1 | T-ISO-10, readiness check | Deployed /readyz |
| AR-03 | Redis for caching, rate limiting, locks | 7.7, 8.4, 9.7 | P1, P10 | T-CACHE-01 to 05, T-RATE-01, T-PAY-05 | Redis key scan, logs |
| AR-04 | Background job queue (BullMQ) | 6.1, 6.2 | P2, P7 | T-JOB-01 to 03 | Queue config in ARCHITECTURE |
| AR-05 | Payments in test mode (Flutterwave API v3) | 9.10, 7.4 | P8 | T-PAY-01 | Test-mode checkout in demo |
| AR-06 | Zod validation on every server request | NFR-009, 10.1 | P1 | T-VAL-01 | CI report |
| AR-07 | Development build via EAS for push | 5.8, 17 | P7 | Manual push on device | Build link; device video |
| AR-08 | README section on store billing rules | 9.11, 17 | P11 | Document review | README section |
| AR-09 | Connection pooling and justified pool size | 7.5, NFR-017 | P1, P10 | Pool wait metric in load test | ARCHITECTURE pool section |
| AR-10 | Read/write routing with read-your-own-writes | 7.6, NFR-018 | P1 | T-RYW-01 to 04 | Logs with db\_target |
| AR-11 | Cache-aside, TTL on every item, explicit invalidation, documented | 7.7, NFR-020 | P10 | T-CACHE-01 to 03 | Cache table in ARCHITECTURE |
| AR-12 | Never cache subscriptions, payment status, credit balances, webhook records | 7.7, FR-107, NFR-021 | P8, P10 | T-CACHE-04 | Key scan output |
| AR-13 | Redis rate limits per user and IP; strict on login, reset, payment, expensive endpoints | 8.4, NFR-022 | P2, P8 | T-RATE-01, T-RATE-03 | Limit configuration |
| AR-14 | Jobs for slow work; exponential backoff; failed list | 6.1, 6.2, NFR-014 | P2, P7 | T-JOB-01 to 03, T-WH-07 | Job logs |
| AR-15 | Idempotency keys; webhook event IDs stored | 6.8, FR-103, FR-104 | P6, P8 | T-IDEM-01 to 04, T-WH-03 | Test reports |
| AR-16 | Request and job logs, Sentry on app and server, payment traceable | 7.10, NFR-023 to 026 | P1, P11 | T-SEC-03, runbook run | Payment-trace output; Sentry events |
| AR-17 | k6 load tests, load-tests/ folder, written report | 16 | P10 | Load runs A and B | REPORT.md |
| AR-18 | Sign up, log in, log out, invite by email or link | 5.1, 5.2 | P2, P3 | T-AUTH-01, T-INV-01 to 05 | Demo |
| AR-19 | Role-based permissions (Owner, Manager, Staff) | 4.2, 5.3 | P3 | T-PERM-01 to 16 | Permission report |
| AR-20 | Shift calendar and paginated activity feed | 5.4, 5.5 | P4, P5 | T-SHIFT-01 to 06, T-FEED-01 to 08 | Demo |
| AR-21 | Swap requests with manager approval | 5.6 | P6 | T-SWAP-01 to 16 | Demo |
| AR-22 | Seat-based plans, upgrades, downgrades, mid-cycle seat changes, proration | 5.7, 9 | P8 | T-PRO-*, T-PAY-*, T-SEAT-\* | Test reports; ledger |
| AR-23 | Push for shift changes, swap requests, approvals | 5.8, 6.3 | P7 | T-NOTIF-01 to 12 | Device video |
| AR-24 | Settings synced across devices and respected by server | 5.9 | P7 | T-SET-01 to 07 | Demo |
| AR-25 | Offline viewing of upcoming shifts | 5.10 | P9 | T-OFF-01 to 05 | Airplane-mode video |
| AR-26 | Cursor pagination on timestamp and ID | 5.5, 11.5 | P4 | T-FEED-01 to 05 | Test report |
| AR-27 | Supporting index and EXPLAIN ANALYZE before and after | 11.5 | P4 | T-FEED-06 | Plan files |
| AR-28 | Infinite scroll with FlashList and pull to refresh | 5.5, 12 | P5 | T-FEED-07, T-FEED-08 | Device recording |
| AR-29 | Loading, empty, end-of-list, error states | 5.5, 12.2 | P5 | T-FEED-08 | Screenshots |
| AR-30 | Prevent duplicate requests on fast scroll | 5.5 | P5 | T-FEED-07 | Test report |
| AR-31 | Seed at least 10,000 activity records | 5.5, 11.5 | P4 | Count query | Seed output |
| AR-32 | TanStack Query for all server data; cache times explained | 7.9 | P5, P9 | T-OFF-03, config review | STATE.md |
| AR-33 | One client-state tool, explained | 7.9 | P5 | Review | STATE.md |
| AR-34 | Optimistic updates with rollback for swaps and settings | 5.6, 5.9 | P6, P7 | T-SWAP-15, T-SET-03 | Test report; video |
| AR-35 | Persist upcoming shifts; visible last-updated time | 5.10 | P9 | T-OFF-01, T-OFF-03 | Demo |
| AR-36 | STATE.md mapping data to storage | 7.9, 17 | P9 | Review | STATE.md |
| AR-37 | Email and password plus Google or magic link | 5.1 | P2 | T-AUTH-10, T-AUTH-01 | Demo |
| AR-38 | Tokens in expo-secure-store, never AsyncStorage | FR-006 | P5 | T-AUTH-14 | Scan output |
| AR-39 | Short-lived access, rotating refresh, reused token rejected | 5.1, 8.1, 8.2 | P2 | T-AUTH-02 to 04 | Test report |
| AR-40 | Log out of all devices | 5.1 | P2 | T-AUTH-05, T-AUTH-06 | Test report |
| AR-41 | Invite deep link lands in the right team | 5.2, 8.5, 12.3 | P3, P5 | T-INV-05, manual | Demo |
| AR-42 | Password reset with single-use expiring token | 5.1 | P2 | T-AUTH-07 to 09 | Test report |
| AR-43 | Server-side permissions; Staff delete shift rejected (test) | 5.3 | P3 | T-PERM-01 | Permission report |
| AR-44 | Team isolation (team ID filter or RLS), with test | 5.3, 11.7 | P3 | T-ISO-01 to 09 | Isolation report |
| AR-45 | Redis rate limits on login, reset, invites, payments | 8.4 | P2, P3, P8 | T-RATE-01, T-INV-04, T-RATE-03 | Limit configuration |
| AR-46 | No secrets in bundle; list every EXPO\_PUBLIC\_ variable and why safe | 8.6 | P11 | T-SEC-01 | Variable table; scan |
| AR-47 | SECURITY.md with 8 threats | 8.7 | P11 | Review | SECURITY.md |
| AR-48 | Proration implemented on the server | 9.6, FR-087 | P8 | T-PRO-01 to 19 | Test report |
| AR-49 | Formula and rounding rule written in docs | 9.6 | P8, P11 | Review | PRD, README |
| AR-50 | At least 8 proration unit tests (named cases) | 14.3 | P8 | T-PRO-01 to 13 | Proration report |
| AR-51 | Flutterwave checkout in test mode; server decides from verified webhook and verification API | 9.10, 6.5 | P8 | T-PAY-01, T-PAY-07, T-PAY-08 | Test report; demo |
| AR-52 | Verify signature (verif-hash); process in job; store event ID (event:data.id); ignore duplicates | 6.5 | P8 | T-WH-01 to 07, T-PAY-09 | Test report |
| AR-53 | Idempotency keys on every payment request | 6.8, FR-104 | P8 | T-IDEM-01 to 04 | Test report |
| AR-54 | Immutable ledger; state rebuildable from ledger | 9.9, 11.3 | P8 | T-LEDGER-01 to 06 | Test report |
| AR-55 | Seat limits enforced on the server | 5.2, 9.3 | P3, P8 | T-SEAT-01 to 05 | Test report |
| AR-56 | Failed renewal: grace period, owner notices, restricted access | 6.6, 9.8 | P8 | T-GRACE-01 to 05 | Test report |
| AR-57 | Exact plan prices in cents | 9.2 | P8 | T-PRO-19 | Test report |
| AR-58 | Downgrades apply at period end | 9.7 | P8 | T-PRO-09 | Test report |
| AR-59 | Register each device's push token; user and device; several devices | 5.8 | P7 | T-NOTIF-10 | Test report |
| AR-60 | Notifications sent from a background job | 5.8, 6.4 | P7 | T-NOTIF-08 | Test report |
| AR-61 | Invalid tokens deleted | 5.8 | P7 | T-NOTIF-07 | Test report |
| AR-62 | Tapping opens the exact screen | 12.3 | P7 | T-NOTIF-09 | Device video |
| AR-63 | Notification types can be turned on and off | 5.8, 5.9 | P7 | T-NOTIF-06 | Test report |
| AR-64 | Quiet hours and time zone enforced on the server | 5.8, 6.4 | P7 | T-NOTIF-01 to 05 | Test report |
| AR-65 | Settings stored on server: quiet hours, time zone, types, language, theme | 5.9 | P7 | T-SET-01 | Test report |
| AR-66 | Settings appear on other devices without reinstall | 5.9 | P7 | T-SET-05 | Demo |
| AR-67 | Conflict rule by server updatedAt; weakness documented | 5.9 | P7 | T-SET-04 | Section 5.9 note |
| AR-68 | Notification job checks quiet hours and time zone; delays non-urgent | 6.4 | P7 | T-NOTIF-01, T-SET-06 | Test report |
| AR-69 | Sharding simulation: two databases, hash of team\_id; SHARDING.md | 7.8 | P1, P10 | T-ISO-10 | SHARDING.md; two-database proof |
| AR-70 | Redis caching for rosters and calendars with invalidation on shift change | 7.7 | P10 | T-CACHE-02, T-CACHE-03 | Test report |
| AR-71 | Load test: 200 users on the feed, before and after caching | 16 | P10 | Runs A and B | REPORT.md |
| AR-72 | Public GitHub repository | 17 | P12 | Link check | Repository URL |
| AR-73 | Android development build download link | 17 | P7, P12 | Fresh-install test | Build link |
| AR-74 | Deployed backend | 17 | P1, P12 | /readyz check | Backend URL |
| AR-75 | README, ARCHITECTURE, STATE, SECURITY, SHARDING, LEARNING-LOG | 17 | P9 to P12 | Review | Files |
| AR-76 | Architecture diagram | 7.2, 17 | P11 | Review | Diagram image |
| AR-77 | Test results for permissions, team isolation, proration | 14, 17 | P3, P8, P11 | Suites | docs/evidence/tests/ |
| AR-78 | Load test report | 16 | P10 | Review | REPORT.md |
| AR-79 | 3-minute demo video | 17.1 | P12 | Length check | Video link |
| AR-80 | LinkedIn post about one decision | 17 | P12 | Link check | Post URL |
| AR-81 | Prepare answers to the 8 interview questions | 17.2 | P12 | Review | LEARNING-LOG.md |
| BR-01 | Grace period of 3 days (from the task brief (BR-xx); not in the supplied assessment text) | FR-100, 6.6, 9.8 | P8 | T-GRACE-01 | Test report |
| BR-02 | SUBMISSION.md with all required links | 17 | P12 | Link check | SUBMISSION.md |
| BR-03 | Explain-back paragraphs in LEARNING-LOG | 17, 17.2 | P12 | Review | LEARNING-LOG.md |

**Not an assessment requirement but recorded for completeness.** Stripe is allowed instead of Paystack or Flutterwave if you can open an account (2.1). Android builds are sufficient; iOS is not required (2.1). A hosted free-tier Redis such as Upstash is acceptable (2.1) but must pass the compatibility checks in 7.4.

*End of revised Rota PRD. The application, migrations, tests, and submission deliverables remain planned until implemented and evidenced. Resolve the open questions in Section 21 before treating the relevant proposed decisions as final.*