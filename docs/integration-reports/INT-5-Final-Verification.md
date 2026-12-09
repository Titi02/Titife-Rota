# INT-5 Final Verification — Scratch Database Validation

**Date executed:** 2026-12-01  
**Status:** COMPLETE — awaiting approval (INT-6 not started)  
**Scope:** Validate the two approved outstanding Directory migrations (`20261126220000_auth_otp_hardening`, `20261127130000_notifications_push_ticket`) and run essential database concurrency tests against restorable scratch replicas of the current applied baseline. Shards were restored and verified read-only; no shard migration was applied.

**Approval basis:** Conditional approval authorized read-only live backups, creation/restore of three uniquely named scratch databases, application of exactly the two Directory migrations, schema/data assertions, and scratch-only DB tests. All conditions were met; no interruption was required.

---

## 0. Boundary Compliance

| Boundary | Observed |
|---|---|
| Live migrations / live data mutations | None |
| Shard migrations | None (shards restore-only) |
| Paystack migrations | Permanently excluded; absent from package and history |
| Service start/stop | None |
| Flutterwave transactions / push notifications | None (mocked/injected only) |
| Redis / BullMQ / HTTP server / app workers | Not started in tests |
| Dependencies / builds / paid infrastructure | None |
| Git mutations | None |
| Backups / packages / logs / evidence | Stored outside the repo |
| Cleanup (`dropdb`, `rmdir`, `DELETE` of artifacts) | None; artifacts preserved |
| Backend port 3000 | Not bound |

All sensitive artifacts live under `C:\Users\USER\AppData\Local\Temp\opencode\int5-20261201\`:

```
backups/   directory.dump, shard0.dump, shard1.dump (+ list.txt)
packages/  directory/ (two approved migrations only), shard/ (reference only)
logs/      backup, restore, deploy, schema-diff, scratch-tests logs
evidence/  01…10 JSON snapshots
scripts/   lib.js and 01…10 execution scripts
```

Credentials were never printed: connection URLs from `.env` were decomposed into libpq variables (`PGHOST/PGPORT/PGUSER/PGPASSWORD/PGDATABASE`), only libpq-safe parameters (`sslmode`, `connect_timeout`, `application_name`, `options`) were forwarded, and all captured output was redacted before storage.

---

## 1. Corrected Execution Runbook (as-run)

### 1.1 Preflight — read-only

1. Load `.env` via `process.loadEnvFile`; parse each URL into libpq variables.
2. Assert `current_database()` equals the expected live name.
3. Read `_prisma_migrations`, `provider` columns, and constraint presence.
4. Confirm no scratch database already exists.

**Result:** `rota_directory`, `rota_shard_0`, `rota_shard_1` reachable; 5 applied / 0 rolled-back migrations each; no live `provider` columns; no `WebhookEvent_provider_check`; 0 pre-existing scratch databases.

### 1.2 Backups — read-only, outside repo

1. `pg_dump --format=custom --encoding=UTF8 --no-owner --no-privileges`.
2. Verify non-zero size, `_prisma_migrations` presence, and `pg_restore --list`.
3. Record SHA-256.

| Target | Bytes | SHA-256 (prefix) | Archive entries | Integrity |
|---|---:|---|---:|---|
| Directory | 30,330 | `9597668eed37e236` | 56 | Valid |
| Shard 0 | 46,514 | `5b329313c0191904` | 110 | Valid |
| Shard 1 | 810,796 | `9a3f5746c37d0427` | 110 | Valid |

### 1.3 Scratch creation + restore

1. `createdb` three uniquely named databases:
   - `rota_scratch_20261201_int5_directory`
   - `rota_scratch_20261201_int5_shard0`
   - `rota_scratch_20261201_int5_shard1`
2. Before each restore, assert `current_database()` equals the exact scratch name and reject live names.
3. `pg_restore --exit-on-error --dbname <scratch_name> <dump>`.
4. Verify migration names, filesystem SHA-256 checksums, completion, and row counts against live.

**Result:** all three restores exited 0; 5 migrations each with matching checksums; row counts equal to live (Directory 7 tables, each shard 10 tables).

### 1.4 Temporary migration package (outside repo)

1. Copy `prisma/directory` structure including only the two approved migration folders; omit the Paystack migrations.
2. Pre-deploy gate: applied = 5, pending set exactly `20261126220000_auth_otp_hardening,20261127130000_notifications_push_ticket`, 0 rolled back, checksums match, package contains no excluded migration.
3. Capture token snapshots before deploy.

### 1.5 Directory deploy — scratch only

1. Re-assert `current_database()` on the scratch target immediately before deploy.
2. Run `prisma migrate deploy` with the temporary package and scratch connection string.
3. Verify history, columns, constraints, indexes, foreign-key actions, excluded objects, and data preservation.

**Result:** exit 0; history 7 rows, all finished/active; both new checksums recorded; `PushTicket` and token-hardening columns/constraints/indexes present; excluded Paystack objects absent; baseline `WebhookEvent.provider` retained; row counts unchanged.

### 1.6 Shard verification — restore-only

1. Compare history (5 / 5) and checksums.
2. Assert exclusion constraint, `btree_gist`, checkout/notification columns and indexes, `PROCESSING` enum.
3. Assert absence of excluded provider columns.
4. Count foreign keys and orphan rows.
5. Compare row counts and expected schema drift to the known live baseline.

**Result:** all checks passed on both shards; drift limited to the six known `updatedAt DROP DEFAULT` statements per shard.

### 1.7 Schema drift check — Directory

1. `prisma migrate diff` scratch database → datamodel.
2. Also diff live pre-migration database to quantify the outstanding delta.

**Result:** post-deploy diff reduced from 36 statements to 3 known baseline artifacts; datamodel `Device` index added to match the applied migration.

### 1.8 Scratch-only tests

1. Refactor the existing claim harness to env-driven scratch URLs and strict guards.
2. Add a scratch validation suite that uses real Prisma transactions on scratch databases.
3. Skip unless `INT5_SCRATCH_TESTS=true`; re-assert `current_database()` after connect; reject live URLs.
4. Mock Expo receipts; make no Flutterwave network call; start no Redis/queue/server/worker.
5. Run with a scratch-only Vitest config outside the repo (the root config excludes integration tests).
6. Compare live databases to the preflight baseline afterwards.

---

## 2. Directory Deploy Evidence

**Target:** `rota_scratch_20261201_int5_directory` (asserted via `current_database()` before deploy).  
**Deploy window:** `2026-12-01T19:44:36.869Z` → `2026-12-01T19:44:41.482Z`, exit code 0.

Applied history (7):

| Migration | Checksum (prefix) | Finished | Rolled back |
|---|---|---:|---:|
| `20261025000000_init_directory` | `c3c915c7c5724c38` | Yes | No |
| `20261113220000_webhook_event_leasing` | `429222d5c9880ac7` | Yes | No |
| `20261124120000_add_google_sub_to_user` | `c5de33b8ad5b56dd` | Yes | No |
| `20261124153000_rename_magic_link_to_email_verification` | `04ab51a1b0c88374` | Yes | No |
| `20261125140000_provider_transaction_claim` | `4e1240a8f065df41` | Yes | No |
| `20261126220000_auth_otp_hardening` | `632553d33e34b0ac` | Yes | No |
| `20261127130000_notifications_push_ticket` | `f17832e3e04135ef` | Yes | No |

Schema verification:

| Object | Verified state |
|---|---|
| `PushTicket` table | Present, 18 columns |
| `Device.sessionId` | Present, nullable |
| `EmailVerificationToken.attempts` | `integer NOT NULL DEFAULT 0` |
| `PasswordResetToken.attempts` | `integer NOT NULL DEFAULT 0` |
| `PasswordResetToken.purpose` | `varchar NOT NULL DEFAULT 'OTP_CHALLENGE'` |
| Constraints | 8 (`PushTicket_*`, `chk_*`) |
| Indexes | 7 (`Device_userId_sessionId_idx`, `PushTicket_*`, `idx_*_active`) |
| `PushTicket.userId` FK | `ON UPDATE CASCADE ON DELETE CASCADE` |
| `ProviderTransactionClaim.provider` | Absent (Paystack-only) |
| `WebhookEvent.provider` | Retained (baseline column) |
| `WebhookEvent_provider_check` | Absent |

Data preservation: all 7 Directory tables equal to live (`User` 42, `RefreshToken` 33, `EmailVerificationToken` 2, `PasswordResetToken` 2, `ProviderTransactionClaim` 2, `Device` 0, `WebhookEvent` 0). Token hardening: 2 email tokens (0 required expiry rewrite), 2 reset tokens (0 expiry rewrites), `purpose` default verified.

Evidence: `evidence/06-directory-deploy-verified.json`; log `logs/deploy-directory-first-run.log`.

---

## 3. Shard Restore-Only Verification

No migration was applied to either shard.

| Check | Shard 0 | Shard 1 |
|---|---|---|
| Applied migrations | 5 | 5 |
| Rolled back | 0 | 0 |
| Checksums vs filesystem | All match | All match |
| Excluded Paystack migration | Absent | Absent |
| `no_overlapping_active_shifts` | Present | Present |
| `btree_gist` | Present | Present |
| Checkout URL + `lastSweptAt` + index | Present | Present |
| Notification lease columns + index | Present | Present |
| `PROCESSING` enum | Present | Present |
| Excluded provider columns | 0 | 0 |
| Foreign keys / orphans | 12 / 0 | 12 / 0 |
| Row counts vs live | Equal | Equal |
| Schema drift | 6 known `updatedAt DROP DEFAULT` | 6 known `updatedAt DROP DEFAULT` |

Shard 0 data verified equal with the empty baseline (all 10 tables 0); Shard 1 preserved its existing 10,006 activity rows, 41 memberships, 4 shifts, 2 teams, 5 invites, 2 subscriptions, 1 payment attempt, and 1 ledger entry.

Evidence: `evidence/07-shard-verification.json`.

---

## 4. Schema Drift

Post-deploy Directory diff (`evidence/08-directory-schema-diff.json`):

```
ALTER TABLE "Device"    ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "PushTicket" ALTER COLUMN "updatedAt" DROP DEFAULT;
ALTER TABLE "User"      ALTER COLUMN "updatedAt" DROP DEFAULT;
```

These three statements are the known pre-existing baseline deviation and are unrelated to the two applied migrations. The live pre-migration diff contained 36 statements, all accounted for by the applied objects. `@@index([userId, sessionId])` was added to `Device` in `packages/server/prisma/directory/schema.prisma` so the datamodel matches the applied index; this is a documentation alignment only.

---

## 5. Scratch-Only Test Results

**Command:** `node scripts/09-run-scratch-tests.js` (Vitest 3.2.7, scratch-only config outside the repo, `INT5_SCRATCH_TESTS=true`).  
**Result:** 2 files, **15 tests passed, 0 failed, 0 skipped** (5.09 s first full pass; 5.32 s confirmation rerun, also 15/15).

| # | Scenario | Assertion | Result |
|---:|---|---|---|
| 1 | OTP correct challenge (concurrent) | One success, one `TOKEN_INVALID`, one `RESET_GRANT` | Pass |
| 2 | OTP wrong attempts (concurrent) | `attempts = MAX_ATTEMPTS`, token burned, zero grants | Pass |
| 3 | Email OTP replay | Replay rejected, `usedAt`/`emailVerifiedAt` set once | Pass |
| 4 | Receipt claiming / device-session isolation | Each ticket claimed once, only exact device+session token cleared | Pass |
| 5 | Seat capacity (Team row lock) | Exactly one addition consumes last seat; next evaluation denied | Pass |
| 6 | Shift overlap | One concurrent create wins; DB exclusion rejects direct overlap | Pass |
| 7 | Swap approval (row lock) | One approval, `version = 2`, shift reassigned once, one activity row | Pass |
| 8 | Payment dedup (claim registry) | `NEWLY_CLAIMED` → `SAME_ATTEMPT_RETRY` / `CONFLICTING_OWNERSHIP`, persisted | Pass |
| 9–15 | Existing claim harness scenarios | Cross-shard exclusion, same-attempt idempotency, split-commit recovery, conflicting hold, unresolved retry, checkout URL persistence, ambiguous commit recovery | Pass |

Harness hardening:

- Removed all hardcoded `rota_test_*` targets from the claim harness.
- Targets supplied only through `INT5_SCRATCH_{DIRECTORY,SHARD0,SHARD1}_URL`.
- Skipped unless `INT5_SCRATCH_TESTS=true`.
- Name equality enforced against the exact scratch database names.
- Live URL rejection and `current_database()` assertions immediately after connecting.
- Expo receipts mocked; Flutterwave not called; no Redis/BullMQ/server/worker.

Fixture correction: the first attempt used a non-hex pepper and the auth module refused to start (`AUTH_OTP_PEPPER must be a 64-character hex string`). The fixture was changed to a 64-character hex constant; no product code changed.

Evidence: `logs/scratch-tests.log`.

---

## 6. Post-Test Isolation

Compared with the preflight baseline (`evidence/10-post-test-isolation.json`):

| Database | Migrations unchanged | Row counts unchanged | Rolled-back rows |
|---|---|---|---|
| `rota_directory` | Yes | Yes | 0 |
| `rota_shard_0` | Yes | Yes | 0 |
| `rota_shard_1` | Yes | Yes | 0 |

Test artifacts remain only in scratch databases: Directory 12 users / 9 devices / 9 push tickets / 3 provider claims; Shard 0 9 teams / 30 memberships / 6 shifts / 3 swaps / 6 activity rows; Shard 1 none. No live data was written.

---

## 7. Preserved Artifacts

- Scratch databases: `rota_scratch_20261201_int5_directory`, `rota_scratch_20261201_int5_shard0`, `rota_scratch_20261201_int5_shard1`.
- Backups: `...\backups\*.dump` plus `pg_restore --list` output.
- Temporary migration package: `...\packages\directory` (two approved migrations only).
- Logs: backup, restore, deploy, schema diff, scratch tests.
- Evidence JSON: preflight, backups, creation, restore, pre-deploy, deploy, shard verification, schema diff, post-test isolation.

No cleanup command was run.

---

## 8. Deviations and Residual Notes

1. The schema-documentation-only `Device` index was added to the Prisma datamodel; no database was altered by this change.
2. The preflight script's stored `active` flag for `rolled_back_at IS NULL` was mis-parsed; identity comparison uses name + checksum + finished and separately asserts zero rolled-back rows. All live rows are finished with `rolled_back_at` null.
3. Schema drift on `updatedAt` (3 Directory objects, 6 Shard objects) predates INT-5 and is unchanged.
4. Scratch databases intentionally contain test rows from the validation run; they must not be reused as pristine fixtures without a fresh restore.

---

## 9. Sign-Off Checklist

| Criterion | Status |
|---|---|
| Read-only backups verified | Yes |
| Three uniquely named scratch DBs created and restored | Yes |
| Only approved Directory migrations applied | Yes |
| Excluded Paystack migrations absent | Yes |
| Shards restored without migration | Yes |
| History / checksum / schema / FK / index / data verification | Yes |
| OTP atomicity and replay protection validated | Yes |
| Device/session receipt isolation validated | Yes |
| Payment deduplication validated | Yes |
| Seat-capacity, shift-overlap, swap-approval concurrency validated | Yes |
| Live databases unchanged after tests | Yes |
| Artifacts preserved, no cleanup | Yes |
| INT-6 started | No — blocked pending approval |

**INT-5 is complete.** Next step requires explicit approval to proceed to INT-6.
