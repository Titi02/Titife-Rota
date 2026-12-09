# Google Profile Confirmation — Verification

**Date:** 2026-12-02
**Status:** IMPLEMENTED + SCRATCH-VALIDATED + **LIVE DIRECTORY MIGRATION APPLIED AND VERIFIED** (`rota_directory`, 2026-12-02). INT-7 not started.
**Approach:** Option A — nullable `User.profileCompletedAt`, single `displayName` persistence, `PATCH /v1/me/profile`.

---

## 1. Changed Files

### Backend (`packages/server`)

| File | Change |
|---|---|
| `prisma/directory/schema.prisma` | Added `profileCompletedAt DateTime? @db.Timestamptz(3)` to `User` |
| `prisma/directory/migrations/20261201000000_user_profile_completion/migration.sql` | New additive migration (add column + backfill) |
| `src/db/generated/directory/**` | Regenerated Prisma client (`npm run prisma:generate`) |
| `src/modules/auth/auth.service.ts` | `register` marks `profileCompletedAt`; `loginWithGoogle` creates new users with `displayName:''`/`profileCompletedAt:null` (no Google name); `issueSessionForUser` returns `profileComplete` |
| `src/middleware/auth.middleware.ts` | `AuthenticatedUser.profileCompletedAt` populated |
| `src/modules/teams/teams.schemas.ts` | `completeProfileSchema` (permissive first/last name validation + 60-char combined bound) |
| `src/modules/teams/teams.service.ts` | `completeProfile` (atomic compare-and-set), `assertProfileComplete`, `createTeam`/`acceptInvite` guards, `getCurrentUserProfile` returns `profileComplete` |
| `src/modules/teams/teams.controller.ts` | `completeProfile` handler |
| `src/routes/me.ts` | `PATCH /profile` route |
| `src/__tests__/testUtils.ts` | In-memory harness defaults `profileCompletedAt` (mirrors backfill); `update`/`updateMany` handle `displayName`/`profileCompletedAt` and conditional completion |
| `src/__tests__/google-auth.test.ts` | New-Google-account assertions updated |
| `src/__tests__/auth.test.ts` | Register assertion updated (`profileComplete: true`) |
| `src/__tests__/dev-seed.test.ts` | Fixture marked profile-complete |
| `src/__tests__/profile-completion.test.ts` | New suite (8 tests), including concurrent no-overwrite |
| `src/__tests__/integration/profile-scratch.integration.test.ts` | Scratch-DB validation suite (6 tests; run only with explicit env + approved scratch DB) |

### Mobile (`packages/mobile`)

| File | Change |
|---|---|
| `src/services/sessionStorage.ts` | `StoredUserProfile.profileComplete`; `loadStoredSession` defaults missing flag to `true` (backward compat) |
| `src/services/authApi.ts` | `profileComplete` mapped in session/me responses; new `completeProfile()` API fn |
| `src/utils/validation.ts` | `validateProfileName` (permissive) |
| `src/strings/en.ts` | `completeProfile` strings block |
| `src/navigation/navigationState.ts` | `complete_profile` screen name |
| `src/context/AuthContext.tsx` | `completeProfile` callback; routes incomplete users to `complete_profile` (auth + restore); resumes invitation → team → onboarding |
| `src/navigation/AppNavigator.tsx` | `ProfileStack` tier before onboarding/workspace |
| `src/screens/CompleteProfileScreen.tsx` | New screen |
| `src/__tests__/completeProfile.test.ts` | New suite (7 tests), including incomplete-session restore with preserved invitation token |
| `src/__tests__/batch2NavigationSession.test.ts`, `src/__tests__/sessionSecurity.test.ts` | Fixtures / session and invite-intent coverage updated |

---

## 2. Exact Migration SQL

File: `packages/server/prisma/directory/migrations/20261201000000_user_profile_completion/migration.sql`

```sql
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "profileCompletedAt" TIMESTAMPTZ(3);

UPDATE "User" SET "profileCompletedAt" = "createdAt" WHERE "profileCompletedAt" IS NULL;
```

Additive and non-destructive: adds one nullable column and backfills pre-existing users as profile-complete without modifying any existing name, account, membership, or auth record.

---

## 3. Backend Behavior Summary

| Flow | Result |
|---|---|
| New Google sign-in | user created with `displayName = ''`, `profileCompletedAt = null`, `profileComplete = false` |
| Returning Google sign-in | `displayName`/`profileCompletedAt` never overwritten |
| New email/password registration | `profileCompletedAt = now()`, `profileComplete = true` |
| `PATCH /v1/me/profile` | validates, sets `displayName = "First Last"`, stamps `profileCompletedAt`; conditional update is idempotent and concurrency-safe |
| Concurrent `PATCH /v1/me/profile` | first submission persists; later submissions match zero rows and return the confirmed name unchanged |
| `GET /v1/me` + auth session | include `profileComplete` |
| `POST /v1/teams` / `POST /v1/invites/accept` (incomplete user) | `403 PROFILE_INCOMPLETE` |
| Incomplete user (refresh / GET me / logout / complete) | allowed |

---

## 4. Code Test Results

- **Three TypeScript checks:** `mobile`, `server`, `shared` — all pass.
- **Full isolated suite:** 86 files / **1,545 tests passed**, 0 failed, 0 skipped.
- New coverage:
  - `profile-completion.test.ts` (8): completion, idempotency/no-overwrite, concurrent no-overwrite, empty/whitespace/over-length rejection, apostrophe/hyphen/Unicode, `createTeam` 403, `acceptInvite` 403, incomplete user reads own profile.
  - `completeProfile.test.ts` (7): `validateProfileName` rules, session persist/restore of incomplete profile, preserved pending invitation token, pre-feature backward-compat default.
  - `profile-scratch.integration.test.ts` (6, scratch-only): new Google incomplete state + repeat sign-in restore, email/password completion, explicit completion persistence, concurrent no-overwrite, protected-operation 403s, one-time backfill/no-rerun state.

---

## 5. Scratch Migration Validation — PASSED

Executed against `rota_scratch_20261201_profile_directory`, restored from a fresh live Directory backup. Live was not migrated.

| Check | Result |
|---|---|
| Backup | 36,512-byte custom dump; SHA-256 `34721a87abf567e85ef66ca2ce19df6ceadeb0efbf938f48ddfda36090f3c246` |
| Restore baseline | 7 migrations, 42 users, snapshot equal to live |
| Pre-deploy pending set | exactly `20261201000000_user_profile_completion` |
| Deploy | exit 0; only new migration applied |
| Post-deploy history | 8 finished/active migrations; 0 rolled back; Paystack absent |
| Existing user backfill | 42/42 preserved; 0 NULL completion; 0 `createdAt` mismatches |
| Existing rows | all pre-existing user rows match live byte-for-byte excluding the new column |
| New Google user | `displayName=''`, `profileCompletedAt=NULL`, Google subject present |
| Email/password user | profile-complete with user-supplied name |
| Concurrency | two concurrent submissions persisted one agreed name, no overwrite |
| No-rerun | second deploy reported "No pending migrations"; new incomplete user stayed empty/NULL |
| Session/invite | incomplete session and pending invite token both restored; invite intent retained for post-completion resume |
| Protected operations | `createTeam` and `acceptInvite` returned `403 PROFILE_INCOMPLETE` |
| Live post-check | `rota_directory`: 7 migrations, 42 users, no `profileCompletedAt`, no Paystack migration |

Evidence root: `C:\Users\USER\Documents\google-profile-20261201\`

- `evidence/01-preflight.json`
- `evidence/02-backup.json`
- `evidence/03-restore.json`
- `evidence/04-deploy.json`
- `evidence/06-preservation.json`
- `evidence/07-no-rerun.json`
- `evidence/08-postcheck.json`
- `logs/restore.log`, `logs/deploy.log`, `logs/service-checks.log`, `logs/redeploy-no-rerun.log`, `logs/full-suite.log`, and three typecheck logs
- Scratch database retained: `rota_scratch_20261201_profile_directory`

Row-count reconciliation is documented in `Google-Profile-Confirmation-Progress.md`; only scratch test users/sessions/tokens account for the deltas.

---

## 6. Phase G — Live Directory Migration (EXECUTED AND VERIFIED)

Applied `20261201000000_user_profile_completion` to the live local Directory database `rota_directory` using the controlled INT-6 procedure and the scratch-validated temporary package. No manual backfill SQL was run; no shard was accessed or migrated; no service was started/stopped; no dependency installs, Git mutations, or APK builds occurred.

| Check | Result |
|---|---|
| **Migration execution** | Prisma `migrate deploy` exit **0**; applied **only** `20261201000000_user_profile_completion`; “All migrations have been successfully applied.” |
| Execution window | 2026-12-02T07:44:05.536Z → 2026-12-02T07:44:20.240Z |
| Target database | `current_database()` = `rota_directory` (confirmed before and after) |
| Pre-deploy pending set | exactly `20261201000000_user_profile_completion` (8 in package; Paystack excluded) |
| **Final Directory migration count** | **8** applied, **0 failed**, **0 rolled back** (`prisma migrate status`: “Database schema is up to date!”) |
| **Migration checksum** | `6f308f5bbab13022c1632de51a78b8d321c44e87138c53d8ea0e2f4a9bba53a2` — matches source, temporary package, and scratch-validated evidence |
| Column shape | `User.profileCompletedAt` = `timestamp with time zone`, nullable `YES`, precision `3` |
| **Existing user data preservation** | 42 users before/after; **0 NULL** completions; **0** `createdAt` mismatches; all pre-existing user rows byte-for-byte unchanged excluding the new column; only table delta is `_prisma_migrations` 7→8 |
| **Backup verification** | `backups\live-directory-2026-12-02T07-43-34-203Z.dump` — 36,512 bytes, SHA-256 `bdd333370ff6fc2ae5cfb2cb9ae2ea05483c72a7bbd3efe7296e3af2b36a3fc9`, 68 entries, `User` + `_prisma_migrations` present, `pg_dump` exit 0, checksum re-verified intact |
| **Paystack exclusion** | 0 Paystack migration rows in live history; excluded from temporary package; no unexpected pending migrations |
| **Final TypeScript checks** | `@rota/mobile`, `@rota/server`, `@rota/shared` `tsc --noEmit` — all pass (no `error TS…`) |

Evidence root: `C:\Users\USER\Documents\google-profile-live-20261202\`

- `evidence/01-preflight.json`
- `evidence/02-backup.json`
- `evidence/03-live-migration.json`
- `evidence/04-postmigration.json`
- `evidence/05-postcheck.json`
- `logs/backup.log`, `logs/live-deploy.log`, `logs/migrate-status.log`, `logs/typecheck-mobile.log`, `logs/typecheck-server.log`, `logs/typecheck-shared.log`

The scratch-validation evidence root `C:\Users\USER\Documents\google-profile-20261201\` and all prior INT-5/INT-6 evidence are preserved and untouched.

---

## 7. Remaining Requirement

1. **INT-7 physical testing** — not started; awaiting explicit approval.
2. **Deployment ordering** — live application code that reads `profileCompletedAt` must only be deployed now that the live migration is complete (satisfied).
3. No restore/reset was performed; the backup is retained for rollback safety.

---

## 8. Restrictions Honored

No shard access/migrations, no service start/stop, no dependency installs, no Git mutations, no APK builds, no external payment/notification requests, no unrelated code changes. Flutterwave test mode only. The live migration was applied to `rota_directory` only; INT-7 not started.
