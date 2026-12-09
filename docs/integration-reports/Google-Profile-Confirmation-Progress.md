# Google Profile Confirmation — Progress

**Status:** SCRATCH-VALIDATED + **LIVE DIRECTORY MIGRATION APPLIED AND VERIFIED** (8/8 migrations in `rota_directory`, 2026-12-02). **STOPPED before INT-7.**
**Date:** 2026-12-02
**Objective:** Mandatory manual name entry for first-time Google-authenticated users (Option A), with a nullable `User.profileCompletedAt` field and `PATCH /v1/me/profile`.

---

## Guardrails Observed

- Only the approved backup + scratch-database validation was executed.
- No live database mutation, no live migration, no shard migration, no shard access, no service start/stop, no dependency installs, no Git mutations, no APK builds.
- Flutterwave remained in test mode; no payments or notifications were triggered.
- Paystack migrations remained excluded.
- The scratch database, backup, scripts, logs, and evidence were preserved.
- INT-7 was not started.

---

## Phase A — Database Design (COMPLETE)

- `User.profileCompletedAt DateTime? @db.Timestamptz(3)` added to the Directory `User` model (`packages/server/prisma/directory/schema.prisma`).
- One additive Directory migration created: `packages/server/prisma/directory/migrations/20261201000000_user_profile_completion/migration.sql`.
  - `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "profileCompletedAt" TIMESTAMPTZ(3);`
  - Backfills every pre-existing user as complete: `UPDATE "User" SET "profileCompletedAt" = "createdAt" WHERE "profileCompletedAt" IS NULL;`
- Existing names, accounts, memberships, and auth records are preserved (the backfill touches only the new column).
- Prisma client regenerated (`npm run prisma:generate`).

### Backfill semantics

| User type | `displayName` | `profileCompletedAt` |
|---|---|---|
| Existing (email/password or Google), post-migration | preserved | backfilled to `createdAt` (complete) |
| New email/password registration | user-supplied | `now()` (complete) |
| New Google registration | `''` (empty) | `null` (incomplete) |

## Phase B — Backend (COMPLETE)

- **`PATCH /v1/me/profile`** (`routes/me.ts` → `teams.controller.completeProfile` → `teams.service.completeProfile`).
  - Accepts `{ firstName, lastName }`; both trimmed and validated (non-empty, Unicode/hyphen/apostrophe, combined ≤ 60) via `completeProfileSchema` (`teams.schemas.ts`).
  - Persists combined `displayName = "First Last"` + `profileCompletedAt = now()`.
  - **Concurrency-safe compare-and-set:** updates only while `profileCompletedAt IS NULL`; repeat/concurrent submissions return the already confirmed name and never overwrite it.
- `profileComplete` returned in auth session responses (`issueSessionForUser`) and `GET /v1/me` (`getCurrentUserProfile`).
- New Google accounts are created with `displayName: ''` and `profileCompletedAt: null` — no Google name or email-prefix fallback (`auth.service.ts`).
- Subsequent Google sign-ins never touch `displayName` or `profileCompletedAt`.
- `AuthenticatedUser` (auth middleware) carries `profileCompletedAt`.
- **Server-side enforcement:** `createTeam` and `acceptInvite` reject incomplete users with `403 PROFILE_INCOMPLETE` (`assertProfileComplete`).
- Incomplete users can still complete their profile, refresh, read `GET /v1/me`, and sign out.

## Phase C — Mobile Screen (COMPLETE)

- New `packages/mobile/src/screens/CompleteProfileScreen.tsx`:
  - Heading "Complete your profile", description "Enter the name your colleagues know you by."
  - First name / Last name fields — start empty, required, editable, never prefilled.
  - Email address — read-only with a "Verified by Google" indicator.
  - Supporting text "Your name will appear on team schedules and staff records."
  - Primary "Continue" button disabled until both names valid; loading state; duplicate-submission guard; values preserved on failure.
  - Dark mode, keyboard-safe scroll, accessibility labels, larger-font support, and a safe "Sign out" action.
- New strings block `strings.completeProfile` (`strings/en.ts`).
- New permissive validator `validateProfileName` (`utils/validation.ts`), mirroring the server rule.

## Phase D — Navigation (COMPLETE)

- New `complete_profile` screen and `ProfileStack` tier inserted **before** onboarding/invite/workspace (`navigationState.ts`, `AppNavigator.tsx`).
- `applyAuthenticatedSession` and the session-restore path route `!profileComplete` users to `complete_profile` before any other destination (invitation, onboarding, workspace).
- `AuthContext.completeProfile` calls the API, persists the updated user, then resumes: invitation → team → onboarding.
- Pending invitations are preserved throughout authentication, profile completion, and restoration.
- Incomplete users cannot bypass via navigation or protected API (server-side 403 + client tier).

### Required journeys

1. New Google user → **CompleteProfileScreen** → OnboardingGateScreen.
2. Invited Google user → **CompleteProfileScreen** → InviteLandingScreen.
3. Returning completed user, no team → OnboardingGateScreen.
4. Returning completed user, with team → ScheduleScreen.
5. Returning incomplete user → **CompleteProfileScreen**.

## Phase E — Code Verification (COMPLETE)

- **Three TypeScript checks pass** (`mobile`, `server`, `shared`).
- **Full isolated suite: 86 files / 1,545 tests passed (0 failed, 0 skipped).**
- Server profile tests: `profile-completion.test.ts` (8 tests), including concurrent-submission no-overwrite.
- Mobile profile tests: `completeProfile.test.ts` (7 tests), including incomplete-session restore with a preserved pending invitation token.
- Existing `google-auth`, `auth`, `dev-seed`, `teams-onboarding`, `team-management`, `settings`, `password-reset`, and navigation/session suites pass.

## Phase F — Scratch Migration Validation (EXECUTED AND PASSED)

Executed using the approved INT-5/INT-6 safety procedure against a fresh scratch restore of the live Directory baseline. All checks below used the scratch database only.

### Execution summary

| Step | Result |
|---|---|
| Fresh backup of `rota_directory` | 36,512 bytes; SHA-256 `34721a87abf567e85ef66ca2ce19df6ceadeb0efbf938f48ddfda36090f3c246`; 68 archive entries; `_prisma_migrations` present |
| New scratch database | `rota_scratch_20261201_profile_directory` (created fresh; no INT-5 scratch reuse) |
| Restore | Exit 0; 7 migrations; 42 users; baseline user snapshot equal to live |
| Migration package | Approved Directory migrations only; Paystack excluded |
| Pre-deploy gate | 7 applied, exactly 1 pending (`20261201000000_user_profile_completion`), 0 rolled back, checksums match |
| Deploy | Exit 0, only the new migration applied |
| Post-deploy | 8 finished/active migrations; 0 rolled back; Paystack absent |
| Live post-check | `rota_directory` still 7 migrations, 42 users, no `profileCompletedAt` column, no Paystack migration |

### Validation requirements and evidence

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Fresh backup of current Directory database | PASS — 36,512-byte custom dump, SHA-256 recorded, entries verified | `evidence/02-backup.json`, `backups/profile-directory-2026-12-01T22-15-27-656Z.dump` |
| 2 | Restore into a new uniquely named scratch database | PASS — `rota_scratch_20261201_profile_directory`, restore exit 0 | `evidence/03-restore.json`, `logs/restore.log` |
| 3 | Verify seven existing migration records and checksums | PASS — 7/7 names/checksums matched filesystem; 0 rolled back | `evidence/01-preflight.json`, `evidence/03-restore.json` |
| 4 | Apply only the new profile completion migration | PASS — pre-deploy gate showed exactly one pending migration | `evidence/04-deploy.json`, `logs/deploy.log` |
| 5 | Verify eight completed Directory migrations | PASS — 8 finished/active, 0 rolled back, new checksum matched | `evidence/04-deploy.json` |
| 6 | Preserve and backfill all 42 existing users | PASS — 42/42 baseline users preserved; 0 NULL completion; 0 `createdAt` mismatches | `evidence/06-preservation.json` |
| 7 | Preserve display names and Google identities | PASS — every pre-existing row matched live byte-for-byte after removing the new column | `evidence/06-preservation.json` |
| 8 | New Google users remain incomplete until manual name submission | PASS — new Google user had `displayName=''`, `profileCompletedAt=NULL`, Google subject present; only explicit completion set a name | `logs/service-checks.log`, `evidence/06-preservation.json`, `evidence/07-no-rerun.json` |
| 9 | Email/password users are automatically profile-complete | PASS — registration created a non-null completion timestamp and user-supplied name | `logs/service-checks.log`, `evidence/06-preservation.json` |
| 10 | Concurrent profile submissions cannot overwrite a confirmed name | PASS — two concurrent submissions converged on one persisted name; both responses agreed | `logs/service-checks.log`, `evidence/06-preservation.json` |
| 11 | Session restoration and invitation preservation | PASS — incomplete profile + pending invite token both survived secure-storage restore; existing navigation/session tests retain invite intent across auth transitions; post-completion resume order is invitation → team → onboarding | `packages/mobile/src/__tests__/completeProfile.test.ts`, `logs/full-suite.log` |
| 12 | Incomplete profiles cannot bypass protected operations | PASS — `createTeam` and `acceptInvite` both reject with `403 PROFILE_INCOMPLETE` against scratch DB | `logs/service-checks.log` |
| 13 | Backfill cannot be rerun against newly created incomplete users | PASS — second `prisma migrate deploy` reported "No pending migrations"; migration row stayed 1; new incomplete Google user remained empty/NULL | `evidence/07-no-rerun.json`, `logs/redeploy-no-rerun.log` |
| 14 | Paystack migrations remain excluded | PASS — 0 Paystack rows in scratch history; absent from temporary migration package; absent from live directory | `evidence/04-deploy.json`, `evidence/06-preservation.json`, `evidence/08-postcheck.json` |

### Scratch service checks

`packages/server/src/__tests__/integration/profile-scratch.integration.test.ts` ran against the scratch DB with real Prisma transactions and services. Google ID-token verification and email dispatch were mocked; no HTTP server, Redis, queue, or app worker was started.

- 6/6 tests passed.
- Covered: new Google incomplete state + repeat sign-in session restoration, email/password completion, explicit profile completion persistence, concurrent no-overwrite, protected-operation 403s, and one-time backfill/no-rerun state.

### Row-count reconciliation

The migration and test flow produced only expected scratch-test deltas:

| Table | Live | Scratch | Reconciliation |
|---|---:|---:|---|
| `User` | 42 | 47 | 42 baseline rows preserved + 5 scratch test users |
| `RefreshToken` | 33 | 40 | +7 sessions created by scratch tests |
| `EmailVerificationToken` | 2 | 3 | +1 registration verification token |
| `UserSettings` | 42 | 46 | +4 settings rows for scratch test users |
| `_prisma_migrations` | 7 | 8 | +1 approved profile-completion migration |
| `UserTeam` | 41 | 41 | unchanged |
| `Device`, `PasswordResetToken`, `ProviderTransactionClaim`, `PushTicket`, `WebhookEvent` | unchanged | unchanged | unchanged |

### Preserved artifacts

- Root: `C:\Users\USER\Documents\google-profile-20261201\`
- Backup: `backups/profile-directory-2026-12-01T22-15-27-656Z.dump`
- Evidence: `01-preflight.json`, `02-backup.json`, `03-restore.json`, `04-deploy.json`, `06-preservation.json`, `07-no-rerun.json`, `08-postcheck.json`
- Logs: restore, deploy, service checks, no-rerun deploy, full suite, and all three typechecks
- Scripts: `01-preflight.js` through `08-postcheck.js`, plus `lib.js`
- Scratch database: `rota_scratch_20261201_profile_directory` (retained, 8 migrations)
- INT-5 scratch databases remain untouched and were not used.

## Phase G — Live Directory Migration (EXECUTED AND VERIFIED)

- Scratch validation completed and passed, then the live migration was authorized and applied.
- **Migration executed:** `20261201000000_user_profile_completion` via Prisma `migrate deploy` (exit 0, only that migration applied; “All migrations have been successfully applied”), 2026-12-02T07:44:05.536Z → 07:44:20.240Z.
- **Final live Directory state:** 8 applied migrations, 0 failed, 0 rolled back; `prisma migrate status` reports “Database schema is up to date!”.
- **Checksum:** `6f308f5bbab13022c1632de51a78b8d321c44e87138c53d8ea0e2f4a9bba53a2` (source = package = scratch evidence).
- **Column:** `User.profileCompletedAt` `timestamp with time zone`, nullable `YES`, precision `3`.
- **Data preservation:** 42 users before/after, 0 NULL completions, 0 `createdAt` mismatches, pre-existing rows byte-for-byte unchanged excluding the new column; only `_prisma_migrations` count changed (7→8).
- **Backup:** `backups\live-directory-2026-12-02T07-43-34-203Z.dump`, 36,512 bytes, SHA-256 `bdd333370ff6fc2ae5cfb2cb9ae2ea05483c72a7bbd3efe7296e3af2b36a3fc9`, checksum re-verified intact.
- **Paystack:** excluded — 0 rows in live history, absent from the temporary package.
- **TypeScript:** mobile, server, and shared typechecks all pass.
- Evidence root: `C:\Users\USER\Documents\google-profile-live-20261202\` (evidence 01–05, logs, scripts, backups).
- Scratch root `C:\Users\USER\Documents\google-profile-20261201\` and prior INT-5/INT-6 evidence preserved untouched.
- **INT-7 not started** — awaiting explicit approval.

```sql
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "profileCompletedAt" TIMESTAMPTZ(3);

UPDATE "User" SET "profileCompletedAt" = "createdAt" WHERE "profileCompletedAt" IS NULL;
```
