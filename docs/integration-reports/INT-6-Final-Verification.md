# INT-6 Final Verification — Controlled Live Database Migration

**Date executed:** 2026-12-01
**Status:** COMPLETE — awaiting any follow-on approval (INT-7 not started)
**Objective:** Apply the two INT-5-validated migrations to the live development Directory database `rota_directory`:
- `20261126220000_auth_otp_hardening`
- `20261127130000_notifications_push_ticket`

No shard migrations were authorized or applied. Paystack migrations remain permanently excluded.

**Artifact root (durable, private, outside the repo and Windows temp):** `C:\Users\USER\Documents\int6-20261201\`

```
backups/    int6-directory-*.dump, int6-shard0-*.dump, int6-shard1-*.dump
logs/       typecheck.log, preflight-schema-diff-live.sql, deploy-directory.log, post-deploy-schema-diff-directory.sql
evidence/   01-preflight.json, 02-backups.json, 03-prepare.json, 04-deploy-verified.json, 05-verify.json, 06-post-deploy-schema-diff.json
scripts/    lib.js, 01-preflight.js, 02-backup.js, 03-prepare.js, 04-deploy.js, 05-verify.js, 06-post-deploy-schema-diff.js
packages/   directory (temporary migration package, approved migrations only)
```

---

## 0. Boundary Compliance

| Boundary | Observed |
|---|---|
| Live migrations | Directory only: 2 additive migrations |
| Shard migrations | None |
| Paystack migrations | Excluded from package and history |
| Historical migration files / `_prisma_migrations` edits | None |
| `current_database()` guard before write | `rota_directory` asserted |
| Flutterwave | Test mode, no transactions |
| Push notifications | None sent |
| Service start/stop | None |
| Git mutations / dependency installs / APK builds | None |
| Port 3001 | Not bound |
| Destructive cleanup / automatic rollback | None |
| INT-5 scratch DBs, backups, evidence | Preserved untouched |

---

## 1. Phase A — Preflight (PASSED)

| # | Check | Result |
|---:|---|---|
| 1 | Live histories unchanged since INT-5 | Directory 5, Shard0 5, Shard1 5; name/checksum/finished identical to INT-5 post-test isolation; 0 rolled back |
| 2 | Approved checksums match scratch-validated | `auth_otp_hardening` `632553d33e34b0ac2…`, `notifications_push_ticket` `f17832e3e04135ef…` — both match INT-5 evidence |
| 3 | Exact pending set | exactly `20261126220000_auth_otp_hardening`, `20261127130000_notifications_push_ticket` |
| 4 | Paystack migrations excluded | Not in live history |
| 5 | No traffic / workers writing | 0 non-own connections on all three databases |
| 6 | Three TypeScript checks | `mobile`, `server`, `shared` — `tsc --noEmit` all passed (0 errors) |
| 7 | Prisma clients match intended schema | `schema.prisma` declares `Device.sessionId`, `PushTicket`, `attempts`, `purpose`; live pre-migration diff = 36 statements (matches INT-5) |
| 8 | Atomic single-use reset-grant test | Covered by INT-5 scratch suite; reconfirmed 15/15 green |

Evidence: `evidence/01-preflight.json`, `logs/typecheck.log`, `logs/preflight-schema-diff-live.sql`.

---

## 2. Phase B — Fresh Backups (PASSED)

Stored in `C:\Users\USER\Documents\int6-20261201\backups\` (durable, private, outside the repo and Windows temp).

| Target | Bytes | SHA-256 (prefix) | Archive entries | `_prisma_migrations` |
|---|---:|---|---:|---|
| `rota_directory` | 30,330 | `462c033b33ae147f` | 56 | Yes |
| `rota_shard_0` | 46,514 | `39b9d7bd61af17e0` | 110 | Yes |
| `rota_shard_1` | 810,796 | `e6608722fac1a649` | 110 | Yes |

Byte sizes are identical to the INT-5 backups, corroborating no live data changed between INT-5 and INT-6. `pg_restore --list` succeeded for all archives.

Evidence: `evidence/02-backups.json`.

### Recovery procedure

The applied migrations are additive and idempotent (`ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE TABLE`), and every database has a fresh backup. If verification had failed, recovery would be a manual, approval-gated `pg_restore --clean --if-exists --exit-on-error --dbname rota_directory <directory.dump>` (plus shard restores if ever needed). No automatic or destructive rollback was performed.

---

## 3. Phase C — Controlled Migration (SUCCESS)

**Target asserted:** `current_database() = rota_directory`; scratch names and any non-`rota_directory` URL refused.
**Command:** `prisma migrate deploy --schema <temp-package>/schema.prisma`
**Window:** `2026-12-01T20:46:45.979Z` → `2026-12-01T20:46:55.792Z`, exit code 0.

Applied migrations:

```
20261126220000_auth_otp_hardening
20261127130000_notifications_push_ticket
```

Directory history after deploy (7, all finished/active, 0 rolled back):

| Migration | Checksum (prefix) |
|---|---|
| `20261025000000_init_directory` | `c3c915c7c5` |
| `20261113220000_webhook_event_leasing` | `429222d5c9` |
| `20261124120000_add_google_sub_to_user` | `c5de33b8ad` |
| `20261124153000_rename_magic_link_to_email_verification` | `04ab51a1b0` |
| `20261125140000_provider_transaction_claim` | `4e1240a8f0` |
| `20261126220000_auth_otp_hardening` | `632553d33e` |
| `20261127130000_notifications_push_ticket` | `f17832e3e0` |

Evidence: `evidence/03-prepare.json`, `evidence/04-deploy-verified.json`, `logs/deploy-directory.log`.

---

## 4. Phase D — Post-Migration Verification (PASSED)

| Check | Result |
|---|---|
| Directory completed migrations | 7 (0 failed, 0 rolled back) |
| Shard 0 completed migrations | 5 (0 failed, 0 rolled back) |
| Shard 1 completed migrations | 5 (0 failed, 0 rolled back) |
| OTP fields | `EmailVerificationToken.attempts`, `PasswordResetToken.attempts`, `PasswordResetToken.purpose`, `Device.sessionId` |
| Constraints | 8 (`chk_email_verification_attempts`, `chk_password_reset_attempts`, `chk_password_reset_purpose`, `PushTicket_status_check`, `PushTicket_attempts_check`, `PushTicket_claim_lease_check`, `PushTicket_shardIndex_check`, `PushTicket_userId_fkey`) |
| Indexes | 7 (`idx_email_verification_active`, `idx_password_reset_active`, `PushTicket_status_nextCheckAt_idx`, `PushTicket_userId_deviceId_idx`, `PushTicket_createdAt_idx`, `PushTicket_leaseExpiresAt_idx`, `Device_userId_sessionId_idx`) |
| `PushTicket` table | Present (18 columns) |
| `PushTicket.userId` FK | `ON UPDATE CASCADE ON DELETE CASCADE` |
| Data preservation (Directory) | Equal to INT-6 preflight and INT-5 baseline (7 tables) |
| Data preservation (Shard 0) | Equal to preflight and INT-5 baseline (10 tables) |
| Data preservation (Shard 1) | Equal to preflight and INT-5 baseline (10 tables) |
| Google accounts / auth records | `User` 42 (incl. 1 `googleSub`), `RefreshToken` 33 — unchanged |
| Token hardening only | `attempts` all 0; `purpose` all `OTP_CHALLENGE`; 0 tokens expired (no unexpired+unused tokens in dataset) |
| Paystack migrations | Absent from all three histories |
| Post-deploy schema drift | Exactly 3 known `updatedAt DROP DEFAULT` statements (`Device`, `PushTicket`, `User`) — identical to INT-5 |

The only data change was the intended `auth_otp_hardening` invalidation of unexpired, unused legacy tokens; this dataset contained zero such tokens, so no token rows were rewritten. `EmailVerificationToken` and `PasswordResetToken` row counts are unchanged (2 each).

Evidence: `evidence/05-verify.json`, `evidence/06-post-deploy-schema-diff.json`, `logs/post-deploy-schema-diff-directory.sql`.

---

## 5. Data Preservation Detail

| Table | Pre-deploy | Post-deploy |
|---|---:|---:|
| `User` | 42 | 42 |
| `RefreshToken` | 33 | 33 |
| `EmailVerificationToken` | 2 | 2 |
| `PasswordResetToken` | 2 | 2 |
| `Device` | 0 | 0 |
| `WebhookEvent` | 0 | 0 |
| `ProviderTransactionClaim` | 2 | 2 |

Shard tables (both shards) were byte-for-byte unchanged in row count; Shard 1 retained its 10,006 activity records, 41 memberships, 4 shifts, 2 subscriptions, 5 invites, 1 payment attempt, and 1 ledger entry.

---

## 6. Outstanding Blockers / Notes

- **None.** No unrelated historical schema differences were modified (the 3 `updatedAt DROP DEFAULT` statements remain, as authorized).
- **Google profile confirmation remains deferred** (unchanged scope).
- **INT-7** is blocked pending explicit approval.

---

## 7. Sign-Off Checklist

| Criterion | Status |
|---|---|
| Preflight complete | Yes |
| Fresh backups of all three live DBs (durable, private) | Yes |
| Backup integrity + SHA-256 recorded | Yes |
| Recovery procedure documented before migration | Yes |
| `current_database()` asserted before write | Yes |
| Only the two approved Directory migrations applied | Yes |
| No shard / Paystack migrations | Yes |
| No failed or rolled-back records | Yes |
| OTP fields, constraints, indexes, PushTicket, Device.sessionId | Yes |
| FK actions + data preservation verified | Yes |
| Google accounts + auth records preserved | Yes |
| Only expected token-hardening changes | Yes |
| Typechecks passed (3/3) | Yes |
| INT-5 artifacts preserved | Yes |
| INT-7 started | No |

**INT-6 is complete.**
