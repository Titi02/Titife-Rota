# INT-6 Progress — Controlled Live Database Migration

**Status:** **COMPLETE** — both approved Directory migrations applied to live `rota_directory` and verified. INT-7 not started.
**Date:** 2026-12-01
**Objective:** Apply the two INT-5-validated migrations to the live development `rota_directory` database:
- `20261126220000_auth_otp_hardening`
- `20261127130000_notifications_push_ticket`

No shard migrations are authorized. Paystack migrations remain permanently excluded.

**Artifact root (durable, private, outside the repo and Windows temp):** `C:\Users\USER\Documents\int6-20261201\`

```
backups/    fresh pg_dump archives of all three live databases
logs/       typecheck, schema-diff, deploy logs
evidence/   01-preflight.json, 02-backups.json, 03-prepare.json, 04-deploy-verified.json, 05-verify.json
scripts/    lib.js, 01-preflight.js, 02-backup.js, 03-prepare.js, 04-deploy.js, 05-verify.js
packages/   temporary directory migration package (approved migrations only)
```

---

## Guardrails Observed

- Live `rota_directory` is the only migration target; no shard migration is run.
- Paystack migrations (`20261125220000_add_provider_to_transaction_claim`, `20261125220000_add_provider_to_payment_attempt_and_subscription`) are excluded from the package and must remain absent from history.
- No historical migration file modified; no manual edit to `_prisma_migrations`.
- `current_database()` is asserted against `rota_directory` immediately before deploy.
- Flutterwave remains in test mode; no payments, no push notifications, no service start/stop, no port 3001, no Git mutations, no dependency installs, no destructive cleanup.
- INT-5 scratch databases, backups, and evidence are preserved untouched.

---

## Phase A — Preflight (COMPLETE)

| # | Check | Result |
|---:|---|---|
| 1 | Live histories unchanged since INT-5 | Directory 5, Shard0 5, Shard1 5; name/checksum/finished identical to INT-5 post-test isolation; 0 rolled back |
| 2 | Approved checksums match scratch-validated | `auth_otp_hardening` `632553d3…`, `notifications_push_ticket` `f17832e3…` — both match |
| 3 | Exact pending set | `20261126220000_auth_otp_hardening`, `20261127130000_notifications_push_ticket` (exactly two) |
| 4 | Paystack migrations excluded | Not in live history |
| 5 | No traffic / workers writing | 0 non-own connections on all three databases |
| 6 | Three TypeScript checks | `mobile`, `server`, `shared` — all `tsc --noEmit` passed (0 errors) |
| 7 | Prisma clients match intended schema | `schema.prisma` already declares `Device.sessionId`, `PushTicket`, `attempts`, `purpose`; live pre-migration diff = 36 statements (matches INT-5 baseline) |
| 8 | Atomic single-use reset-grant test | Covered by INT-5 scratch suite; reconfirmed green (15/15) |

Evidence: `evidence/01-preflight.json`, `logs/typecheck.log`, `logs/preflight-schema-diff-live.sql`.

---

## Phase B — Fresh Backups (COMPLETE)

Backups written to `C:\Users\USER\Documents\int6-20261201\backups\` (durable, private, outside the repo and Windows temp).

| Target | Bytes | SHA-256 (prefix) | Archive entries | `_prisma_migrations` |
|---|---:|---|---:|---|
| `rota_directory` | 30,330 | `462c033b33ae147f` | 56 | Yes |
| `rota_shard_0` | 46,514 | `39b9d7bd61af17e0` | 110 | Yes |
| `rota_shard_1` | 810,796 | `e6608722fac1a649` | 110 | Yes |

Byte sizes are identical to the INT-5 backups (30,330 / 46,514 / 810,796), corroborating that no live data changed between INT-5 and INT-6. `pg_restore --list` succeeded for all three archives.

Evidence: `evidence/02-backups.json`.

### Recovery procedure (documented before migration)

The only migration applied is additive and non-destructive (`ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`, `CREATE TABLE`), and a fresh backup of every database exists. In the unlikely event of a post-migration problem, recovery is:

1. **Directory rollback** — restore the fresh Directory backup to a scratch recovery database, confirm it contains the 5-migration pre-deploy state, and (only with approval) `pg_restore --clean --if-exists --exit-on-error --dbname rota_directory <directory.dump>`. This removes `PushTicket`, `Device.sessionId`, the `attempts`/`purpose` columns, and the two migration rows, returning the schema to the pre-deploy baseline. **Note:** the two migrations are additive and idempotent, so rollback is only needed if verification fails; no destructive rollback is performed automatically.
2. **Shard recovery** — shards are not migrated; their backups exist solely as a safety snapshot and would be restored the same way if ever needed.
3. **No automatic rollback** — any rollback requires explicit approval and is executed manually.

The backups, INT-5 scratch databases, and all INT-5 evidence are preserved.

---

## Phase C — Controlled Migration (COMPLETE)

Pre-deploy gate (all passed): live directory applied = 5, pending exactly the two approved names, 0 rolled back, package checksums match applied history, Paystack migration absent from package.

| Item | Result |
|---|---|
| Target asserted | `current_database() = rota_directory` (live); scratch names refused |
| Command | `prisma migrate deploy --schema <temp-package>/schema.prisma` |
| Started / finished (UTC) | `2026-12-01T20:46:45.979Z` / `2026-12-01T20:46:55.792Z` |
| Exit code | 0 |
| Migrations applied | `20261126220000_auth_otp_hardening`, `20261127130000_notifications_push_ticket` |
| History after | 7 rows, all finished/active, 0 rolled back |
| Paystack migration | Absent |

Evidence: `evidence/03-prepare.json`, `evidence/04-deploy-verified.json`, `logs/deploy-directory.log`.

## Phase D — Post-Migration Verification (COMPLETE)

| Check | Result |
|---|---|
| Directory completed migrations | 7 (0 failed, 0 rolled back) |
| Shard 0 completed migrations | 5 (0 failed, 0 rolled back) |
| Shard 1 completed migrations | 5 (0 failed, 0 rolled back) |
| OTP fields | `EmailVerificationToken.attempts`, `PasswordResetToken.attempts`, `PasswordResetToken.purpose`, `Device.sessionId` present |
| Constraints | 8 (`chk_*`, `PushTicket_*`) |
| Indexes | 7 (`idx_*_active`, `PushTicket_*`, `Device_userId_sessionId_idx`) |
| `PushTicket` table | Present (18 columns) |
| `PushTicket.userId` FK | `ON UPDATE CASCADE ON DELETE CASCADE` |
| Data preservation (Directory) | Equal to preflight and INT-5 baseline (7 tables) |
| Data preservation (Shard 0 / Shard 1) | Equal to preflight and INT-5 baseline (10 tables each) |
| Google accounts / auth records | `User` 42, `googleSub` 1, `RefreshToken` 33 — unchanged |
| Token hardening only | `attempts` all 0; `purpose` all `OTP_CHALLENGE`; 0 tokens expired (none unexpired+unused) |
| Paystack migrations | Absent from all three histories |
| Post-deploy schema drift | 3 known `updatedAt DROP DEFAULT` statements only |

Evidence: `evidence/05-verify.json`, `evidence/06-post-deploy-schema-diff.json`, `logs/post-deploy-schema-diff-directory.sql`.

## Completion Summary

| Item | Result |
|---|---|
| Live migrations applied | 2 (Directory only) |
| Shard migrations applied | 0 |
| Live data changed | Only additive schema + intentional token-hardening (0 tokens rewritten) |
| Typechecks | mobile / server / shared — all passed |
| Backups preserved | 3 fresh archives (durable, private) |
| INT-5 artifacts preserved | Untouched |

**INT-6 is complete.** INT-7 will not begin without approval.
