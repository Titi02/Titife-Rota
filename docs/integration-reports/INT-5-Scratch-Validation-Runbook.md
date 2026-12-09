# INT-5 Scratch Database Validation Runbook

**Status:** EXECUTED 2026-12-01 under conditional approval — **COMPLETE**. This document is retained as the approved plan; the corrected as-run commands, results, and evidence are recorded in [`INT-5-Final-Verification.md`](./INT-5-Final-Verification.md).  
**Date prepared:** 2026-11-30 17:18:42 +01:00  
**Last aligned to DB-verified inventory:** 2026-12-01  
**Scope:** Windows CMD-compatible, fail-fast, scratch-only validation of the two approved outstanding directory migrations (`auth_otp_hardening`, `notifications_push_ticket`) against a scratch replica of the current applied baseline. No live database was migrated.

## 0. Hard Guardrails (must hold for every command)

- **Do not execute sections 4–11 until explicitly approved.** This document itself authorizes no DB creation, restore, migration, service start/stop, or DB-mutating test.
- **No live database migration.** `prisma migrate deploy` is run only against scratch URLs. Live `rota_directory`, `rota_shard_0`, `rota_shard_1` are read by `pg_dump` only; they are never schema-mutated.
- **No Git mutations, dependency installs, APK/EAS builds, actual payment transactions, paid infrastructure.**
- **No secrets printed.** Never `type .env`, never `echo` a full connection URL/password. All URL handling uses environment variables and Node assertions that print only booleans/counts.
- **Flutterwave permanently in test mode; Paystack discontinued/inactive.** No excluded Paystack/provider migration may be applied, copied into a scratch package, or re-added to migration history.
- **No port 3001. Backend port 3000 only if ever needed (not needed for this runbook).**
- **Scratch-only targets.** Every destructive/migration command verifies the exact scratch database name before running. No `DROP`/migration command may target `rota_directory`, `rota_shard_0`, `rota_shard_1`.
- **Fail-fast.** After every command: `if errorlevel 1 exit /b 1` (CMD).
- **CMD-compatible.** Execution blocks are CMD batch syntax. Save this file's command blocks as a UTF-8 `.cmd` file and run from `cmd.exe` (not PowerShell). In an interactive CMD prompt, replace `%%` with `%` in `for` variables.
- **No `prisma migrate dev`, `prisma migrate reset`, or `prisma db push`.** Only `prisma migrate deploy` with a temporary schema + temporary migrations package.

## 1. Database / Target Inventory (credentials redacted)

| Logical target | Live env var | Live DB (verified) | Scratch DB name (unique) | Scratch env var |
|---|---|---|---|---|
| Directory | `DIRECTORY_DATABASE_URL` | `rota_directory` | `rota_scratch_20261130_int5_directory` | `SCRATCH_DIRECTORY_DATABASE_URL` |
| Shard 0 | `SHARD_0_DATABASE_URL` | `rota_shard_0` | `rota_scratch_20261130_int5_shard0` | `SCRATCH_SHARD_0_DATABASE_URL` |
| Shard 1 | `SHARD_1_DATABASE_URL` | `rota_shard_1` | `rota_scratch_20261130_int5_shard1` | `SCRATCH_SHARD_1_DATABASE_URL` |

Read-only inspection on 2026-11-30 confirmed all three live DBs exist and their `_prisma_migrations` history matches the filesystem checksums (see `INT-5-Progress.md` §2). If any scratch name already exists, STOP and choose a new unique suffix (for example `_v2`) everywhere before proceeding.

**Prisma env note:** the directory schema reads `DIRECTORY_DATABASE_URL`; both shard schemas read `SHARD_DATABASE_URL`. Section 8 intentionally rebinds those variables to scratch URLs for the remainder of the CMD session. Do not reuse that session for live operations.

## 2. Migration Classification / Apply Matrix (DB-reconciled)

### 2.1 Directory migrations

| Migration | Live DB status | Class | INT-5 scratch action |
|---|---|---|---|
| `20261025000000_init_directory` | **Applied** (2026-10-28) | Baseline | Restored baseline; verify present; no reapply. |
| `20261113220000_webhook_event_leasing` | **Applied** (2026-11-13) | Baseline/webhook ops | Restored baseline; verify present; no reapply. |
| `20261124120000_add_google_sub_to_user` | **Applied** (2026-11-24) | Auth identity (Google) | Restored baseline; verify present; no reapply. |
| `20261124153000_rename_magic_link_to_email_verification` | **Applied** (2026-11-24) | Historical auth rename | Restored baseline; verify present; no reapply. Historical file retained. |
| `20261125140000_provider_transaction_claim` | **Applied** (2026-11-25) | Flutterwave claim table | Restored baseline; verify present; no reapply. |
| `20261125220000_add_provider_to_transaction_claim` | **NOT applied** | **Paystack/provider-sensitive** | **EXCLUDE PERMANENTLY.** Never copy into scratch package. |
| `20261126220000_auth_otp_hardening` | **NOT applied** | **Authentication/OTP — approved outstanding** | **APPLY in scratch.** |
| `20261127130000_notifications_push_ticket` | **NOT applied** | **Notification/device — approved outstanding** | **APPLY in scratch.** |

### 2.2 Shard migrations (identical on shard 0 and shard 1)

| Migration | Live DB status | Class | INT-5 scratch action |
|---|---|---|---|
| `20261025000000_init_shard` | **Applied** | Baseline | Restored baseline; verify present. |
| `20261029160000_shift_overlap_exclusion_constraint` | **Applied** | Scheduling integrity | Restored baseline; verify present. |
| `20261113220000_payment_credit_reconciliation` | **Applied** | Billing | Restored baseline; verify present. |
| `20261115110000_notification_processing_lease` | **Applied** | Notification | Restored baseline; verify present. |
| `20261125140000_payment_attempt_checkout_url_last_swept_at` | **Applied** | Billing/payment ops | Restored baseline; verify present. |
| `20261125220000_add_provider_to_payment_attempt_and_subscription` | **NOT applied** | **Paystack/provider-sensitive** | **EXCLUDE PERMANENTLY.** Never copy into scratch package. |

### 2.3 Approved apply set and Prisma deploy limitation

`prisma migrate deploy` applies every migration present in the configured `migrations/` folder that is not already recorded in `_prisma_migrations`; it cannot skip a pending migration in the middle of the folder. Therefore:

- Scratch shards are **restore-only**: there are **no approved pending shard migrations**. No shard migration may be applied. The shard scratch deploy in §8 is a no-op consistency check and must report no pending migrations.
- The directory scratch deploy uses a **temporary scratch-only package** containing all applied directory migrations plus the two approved outstanding migrations, **excluding** the Paystack-sensitive directory migration. The temporary package never modifies the original `packages/server/prisma/directory/migrations` directory.
- Expected directory apply: exactly `20261126220000_auth_otp_hardening` and `20261127130000_notifications_push_ticket`.

## 3. Preconditions / Operator Prechecks (CMD)

> Run from repo root: `C:\Users\USER\Desktop\Titife Rota`

Create a working file, for example `int5-scratch.cmd`, and paste blocks in order. Start with:

```cmd
@echo off
cd /d "C:\Users\USER\Desktop\Titife Rota"
if errorlevel 1 exit /b 1
```

### 3.1 PostgreSQL client tools on PATH

The local install is PostgreSQL 16. Adjust `PG_BIN` if the operator's version/path differs.

```cmd
set "PG_BIN=C:\Program Files\PostgreSQL\16\bin"
if exist "%PG_BIN%\psql.exe" set "PATH=%PG_BIN%;%PATH%"

where psql >nul 2>nul
if errorlevel 1 exit /b 1
where pg_dump >nul 2>nul
if errorlevel 1 exit /b 1
where pg_restore >nul 2>nul
if errorlevel 1 exit /b 1
where createdb >nul 2>nul
if errorlevel 1 exit /b 1
where dropdb >nul 2>nul
if errorlevel 1 exit /b 1
where node >nul 2>nul
if errorlevel 1 exit /b 1
if not exist "node_modules\.bin\prisma.cmd" exit /b 1
```

**Expected:** no output, exit 0. If a tool is missing, STOP.

### 3.2 Confirm live env vars are loaded (no values printed)

The operator shell must already have `DIRECTORY_DATABASE_URL`, `SHARD_0_DATABASE_URL`, and `SHARD_1_DATABASE_URL` set by the existing secure environment mechanism. Do not load `.env` by printing it.

```cmd
node -e "console.log('DIRECTORY_DATABASE_URL='+(process.env.DIRECTORY_DATABASE_URL?'set':'missing'));console.log('SHARD_0_DATABASE_URL='+(process.env.SHARD_0_DATABASE_URL?'set':'missing'));console.log('SHARD_1_DATABASE_URL='+(process.env.SHARD_1_DATABASE_URL?'set':'missing'))"
if errorlevel 1 exit /b 1
```

**Expected:** all three `=set`. If any `=missing`, STOP.

### 3.3 Define scratch names / paths

```cmd
set "INT5_DATE=20261130"
set "SCRATCH_DIR_DB=rota_scratch_%INT5_DATE%_int5_directory"
set "SCRATCH_SHARD0_DB=rota_scratch_%INT5_DATE%_int5_shard0"
set "SCRATCH_SHARD1_DB=rota_scratch_%INT5_DATE%_int5_shard1"
set "BACKUP_DIR=C:\Users\USER\Desktop\Titife Rota\.tmp\int5-backups-%INT5_DATE%"
set "MIGPKG_DIR=C:\Users\USER\Desktop\Titife Rota\.tmp\int5-migration-packages-%INT5_DATE%"
set "INT5_LOG_DIR=C:\Users\USER\Desktop\Titife Rota\.tmp\int5-logs-%INT5_DATE%"

if not exist "C:\Users\USER\Desktop\Titife Rota\.tmp" mkdir "C:\Users\USER\Desktop\Titife Rota\.tmp"
if errorlevel 1 exit /b 1
if exist "%BACKUP_DIR%" exit /b 1
if exist "%MIGPKG_DIR%" exit /b 1
mkdir "%BACKUP_DIR%"
if errorlevel 1 exit /b 1
mkdir "%MIGPKG_DIR%"
if errorlevel 1 exit /b 1
if not exist "%INT5_LOG_DIR%" mkdir "%INT5_LOG_DIR%"
if errorlevel 1 exit /b 1
```

### 3.4 Derive scratch URLs from live URLs without printing secrets

This preserves host/port/user/password/query parameters and replaces only the database name.

```cmd
for /f "usebackq delims=" %%U in (`node -e "const u=new URL(process.env.DIRECTORY_DATABASE_URL);u.pathname='/%SCRATCH_DIR_DB%';process.stdout.write(u.toString())"`) do set "SCRATCH_DIRECTORY_DATABASE_URL=%%U"
if errorlevel 1 exit /b 1

for /f "usebackq delims=" %%U in (`node -e "const u=new URL(process.env.SHARD_0_DATABASE_URL);u.pathname='/%SCRATCH_SHARD0_DB%';process.stdout.write(u.toString())"`) do set "SCRATCH_SHARD_0_DATABASE_URL=%%U"
if errorlevel 1 exit /b 1

for /f "usebackq delims=" %%U in (`node -e "const u=new URL(process.env.SHARD_1_DATABASE_URL);u.pathname='/%SCRATCH_SHARD1_DB%';process.stdout.write(u.toString())"`) do set "SCRATCH_SHARD_1_DATABASE_URL=%%U"
if errorlevel 1 exit /b 1
```

### 3.5 Hard guards: correct scratch DB name, never equal to live URL

```cmd
node -e "const a=new URL(process.env.SCRATCH_DIRECTORY_DATABASE_URL);if(decodeURIComponent(a.pathname.slice(1))!=='%SCRATCH_DIR_DB%')process.exit(1);if(process.env.SCRATCH_DIRECTORY_DATABASE_URL===process.env.DIRECTORY_DATABASE_URL)process.exit(1)"
if errorlevel 1 exit /b 1

node -e "const a=new URL(process.env.SCRATCH_SHARD_0_DATABASE_URL);if(decodeURIComponent(a.pathname.slice(1))!=='%SCRATCH_SHARD0_DB%')process.exit(1);if(process.env.SCRATCH_SHARD_0_DATABASE_URL===process.env.SHARD_0_DATABASE_URL)process.exit(1)"
if errorlevel 1 exit /b 1

node -e "const a=new URL(process.env.SCRATCH_SHARD_1_DATABASE_URL);if(decodeURIComponent(a.pathname.slice(1))!=='%SCRATCH_SHARD1_DB%')process.exit(1);if(process.env.SCRATCH_SHARD_1_DATABASE_URL===process.env.SHARD_1_DATABASE_URL)process.exit(1)"
if errorlevel 1 exit /b 1

node -e "for(const v of ['SCRATCH_DIRECTORY_DATABASE_URL','SCRATCH_SHARD_0_DATABASE_URL','SCRATCH_SHARD_1_DATABASE_URL']){const n=decodeURIComponent(new URL(process.env[v]).pathname.slice(1));if(!n.includes('scratch')||!n.includes('%INT5_DATE%'))process.exit(1)}"
if errorlevel 1 exit /b 1
```

**Expected:** all exit 0. Any failure means STOP; no database command has run yet.

## 4. Backups of Live DBs — read-only source access

`pg_dump` reads the live DB and writes a local file; it does not mutate schema or data. This step still requires explicit approval because it touches live-configured DBs.

```cmd
pg_dump --dbname="%DIRECTORY_DATABASE_URL%" --format=custom --encoding=UTF8 --no-owner --no-privileges --file="%BACKUP_DIR%\directory.backup" 1> "%INT5_LOG_DIR%\backup-directory.log" 2>&1
if errorlevel 1 exit /b 1

pg_dump --dbname="%SHARD_0_DATABASE_URL%" --format=custom --encoding=UTF8 --no-owner --no-privileges --file="%BACKUP_DIR%\shard0.backup" 1> "%INT5_LOG_DIR%\backup-shard0.log" 2>&1
if errorlevel 1 exit /b 1

pg_dump --dbname="%SHARD_1_DATABASE_URL%" --format=custom --encoding=UTF8 --no-owner --no-privileges --file="%BACKUP_DIR%\shard1.backup" 1> "%INT5_LOG_DIR%\backup-shard1.log" 2>&1
if errorlevel 1 exit /b 1
```

### 4.1 Backup integrity verification

```cmd
pg_restore --list "%BACKUP_DIR%\directory.backup" > "%INT5_LOG_DIR%\directory.list.txt"
if errorlevel 1 exit /b 1
pg_restore --list "%BACKUP_DIR%\shard0.backup" > "%INT5_LOG_DIR%\shard0.list.txt"
if errorlevel 1 exit /b 1
pg_restore --list "%BACKUP_DIR%\shard1.backup" > "%INT5_LOG_DIR%\shard1.list.txt"
if errorlevel 1 exit /b 1

for %%F in ("%BACKUP_DIR%\*.backup") do if %%~zF LEQ 0 exit /b 1
for %%F in ("%INT5_LOG_DIR%\directory.list.txt" "%INT5_LOG_DIR%\shard0.list.txt" "%INT5_LOG_DIR%\shard1.list.txt") do if %%~zF LEQ 0 exit /b 1
```

**Expected:** three non-empty `.backup` files and three non-empty `.list.txt` files; exit 0.

## 5. Create Scratch Databases (unique names only)

### 5.1 Refuse to continue if a scratch DB already exists

```cmd
for /f "usebackq delims=" %%N in (`psql "%DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM pg_database WHERE datname IN ('%SCRATCH_DIR_DB%','%SCRATCH_SHARD0_DB%','%SCRATCH_SHARD1_DB%')"`) do set "INT5_EXISTING_DBS=%%N"
if not "%INT5_EXISTING_DBS%"=="0" exit /b 1
```

**Expected:** `INT5_EXISTING_DBS=0`. Otherwise STOP and pick a new date/suffix.

### 5.2 Create

`--maintenance-db` accepts the existing live connection string, so no credentials need to be printed or re-typed.

```cmd
createdb --maintenance-db="%DIRECTORY_DATABASE_URL%" "%SCRATCH_DIR_DB%"
if errorlevel 1 exit /b 1
createdb --maintenance-db="%DIRECTORY_DATABASE_URL%" "%SCRATCH_SHARD0_DB%"
if errorlevel 1 exit /b 1
createdb --maintenance-db="%DIRECTORY_DATABASE_URL%" "%SCRATCH_SHARD1_DB%"
if errorlevel 1 exit /b 1
```

### 5.3 Verify exactly the three scratch DBs exist

```cmd
for /f "usebackq delims=" %%N in (`psql "%DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM pg_database WHERE datname IN ('%SCRATCH_DIR_DB%','%SCRATCH_SHARD0_DB%','%SCRATCH_SHARD1_DB%')"`) do set "INT5_CREATED_DBS=%%N"
if not "%INT5_CREATED_DBS%"=="3" exit /b 1
```

**Expected:** `INT5_CREATED_DBS=3`.

## 6. Restore Backups into Scratch DBs

```cmd
pg_restore --dbname="%SCRATCH_DIRECTORY_DATABASE_URL%" --clean --if-exists --no-owner --no-privileges --exit-on-error "%BACKUP_DIR%\directory.backup" 1> "%INT5_LOG_DIR%\restore-directory.log" 2>&1
if errorlevel 1 exit /b 1

pg_restore --dbname="%SCRATCH_SHARD_0_DATABASE_URL%" --clean --if-exists --no-owner --no-privileges --exit-on-error "%BACKUP_DIR%\shard0.backup" 1> "%INT5_LOG_DIR%\restore-shard0.log" 2>&1
if errorlevel 1 exit /b 1

pg_restore --dbname="%SCRATCH_SHARD_1_DATABASE_URL%" --clean --if-exists --no-owner --no-privileges --exit-on-error "%BACKUP_DIR%\shard1.backup" 1> "%INT5_LOG_DIR%\restore-shard1.log" 2>&1
if errorlevel 1 exit /b 1
```

**Expected:** exit 0 for all three. Non-zero means STOP and inspect the corresponding log (no live DB has been modified).

## 7. Build Temporary Scratch-Only Migration Packages

### 7.1 Package rules

- Copy `migration_lock.toml` and every approved migration directory (already-applied baseline plus approved outstanding) into the temporary package.
- **Exclude permanently** `20261125220000_add_provider_to_transaction_claim` (directory) and `20261125220000_add_provider_to_payment_attempt_and_subscription` (shard). They contain `paystack` provider check constraints and are incompatible with the Paystack-inactive decision.
- Never modify, move, or delete the original migration directories.
- Expected deploy effect: the package's applied migrations already exist in the restored `_prisma_migrations`, so only the two approved outstanding directory migrations are applied.

### 7.2 Directory temp package

```cmd
set "DIR_PKG=%MIGPKG_DIR%\directory\migrations"
mkdir "%DIR_PKG%"
if errorlevel 1 exit /b 1

copy /Y "packages\server\prisma\directory\migrations\migration_lock.toml" "%DIR_PKG%\migration_lock.toml" >nul
if errorlevel 1 exit /b 1

for %%M in (20261025000000_init_directory 20261113220000_webhook_event_leasing 20261124120000_add_google_sub_to_user 20261124153000_rename_magic_link_to_email_verification 20261125140000_provider_transaction_claim 20261126220000_auth_otp_hardening 20261127130000_notifications_push_ticket) do (
  robocopy "packages\server\prisma\directory\migrations\%%M" "%DIR_PKG%\%%M" /E /NFL /NDL /NJH /NJS /NP >nul
  if errorlevel 8 exit /b 1
)
```

### 7.3 Shard temp package (restore-only consistency check)

```cmd
set "SHARD_PKG=%MIGPKG_DIR%\shard\migrations"
mkdir "%SHARD_PKG%"
if errorlevel 1 exit /b 1

copy /Y "packages\server\prisma\shard\migrations\migration_lock.toml" "%SHARD_PKG%\migration_lock.toml" >nul
if errorlevel 1 exit /b 1

for %%M in (20261025000000_init_shard 20261029160000_shift_overlap_exclusion_constraint 20261113220000_payment_credit_reconciliation 20261115110000_notification_processing_lease 20261125140000_payment_attempt_checkout_url_last_swept_at) do (
  robocopy "packages\server\prisma\shard\migrations\%%M" "%SHARD_PKG%\%%M" /E /NFL /NDL /NJH /NJS /NP >nul
  if errorlevel 8 exit /b 1
)
```

**Robocopy note:** exit codes 0–7 are success/warnings; `>=8` is failure.

### 7.4 Assert excluded migrations are absent and expected files are present

```cmd
if exist "%DIR_PKG%\20261125220000_add_provider_to_transaction_claim" exit /b 1
if exist "%SHARD_PKG%\20261125220000_add_provider_to_payment_attempt_and_subscription" exit /b 1

for %%M in (20261126220000_auth_otp_hardening 20261127130000_notifications_push_ticket) do if not exist "%DIR_PKG%\%%M\migration.sql" exit /b 1
for %%M in (20261025000000_init_shard 20261125140000_payment_attempt_checkout_url_last_swept_at) do if not exist "%SHARD_PKG%\%%M\migration.sql" exit /b 1
```

**Expected:** exit 0.

## 8. Apply Approved Migrations to Scratch DBs Only

### 8.1 Prepare temporary schema files

The temporary schema is needed only so `prisma migrate deploy` can locate its sibling `migrations/` folder and read env var names. `migrate deploy` does not run drift detection or generate a client.

```cmd
copy /Y "packages\server\prisma\directory\schema.prisma" "%MIGPKG_DIR%\directory\schema.prisma" >nul
if errorlevel 1 exit /b 1
copy /Y "packages\server\prisma\shard\schema.prisma" "%MIGPKG_DIR%\shard\schema.prisma" >nul
if errorlevel 1 exit /b 1
```

### 8.2 Deploy directory (expected: exactly the two outstanding approved migrations)

```cmd
set "INT5_LIVE_DIRECTORY_DATABASE_URL=%DIRECTORY_DATABASE_URL%"
set "DIRECTORY_DATABASE_URL=%SCRATCH_DIRECTORY_DATABASE_URL%"

node -e "if(process.env.DIRECTORY_DATABASE_URL===process.env.INT5_LIVE_DIRECTORY_DATABASE_URL)process.exit(1)"
if errorlevel 1 exit /b 1

call "node_modules\.bin\prisma.cmd" migrate deploy --schema="%MIGPKG_DIR%\directory\schema.prisma" 1> "%INT5_LOG_DIR%\deploy-directory.log" 2>&1
if errorlevel 1 exit /b 1
type "%INT5_LOG_DIR%\deploy-directory.log"
```

**Expected in the log:** the two pending migrations `20261126220000_auth_otp_hardening` and `20261127130000_notifications_push_ticket` are applied; all other listed migrations are already applied; the Paystack-sensitive migration is absent.

### 8.3 Shard deploy is a no-op (no approved pending shard migration)

```cmd
set "INT5_LIVE_SHARD0_DATABASE_URL=%SHARD_0_DATABASE_URL%"
set "SHARD_DATABASE_URL=%SCRATCH_SHARD_0_DATABASE_URL%"

node -e "if(process.env.SHARD_DATABASE_URL===process.env.INT5_LIVE_SHARD0_DATABASE_URL)process.exit(1)"
if errorlevel 1 exit /b 1

call "node_modules\.bin\prisma.cmd" migrate deploy --schema="%MIGPKG_DIR%\shard\schema.prisma" 1> "%INT5_LOG_DIR%\deploy-shard0.log" 2>&1
if errorlevel 1 exit /b 1
type "%INT5_LOG_DIR%\deploy-shard0.log"

set "INT5_LIVE_SHARD1_DATABASE_URL=%SHARD_1_DATABASE_URL%"
set "SHARD_DATABASE_URL=%SCRATCH_SHARD_1_DATABASE_URL%"

node -e "if(process.env.SHARD_DATABASE_URL===process.env.INT5_LIVE_SHARD1_DATABASE_URL)process.exit(1)"
if errorlevel 1 exit /b 1

call "node_modules\.bin\prisma.cmd" migrate deploy --schema="%MIGPKG_DIR%\shard\schema.prisma" 1> "%INT5_LOG_DIR%\deploy-shard1.log" 2>&1
if errorlevel 1 exit /b 1
type "%INT5_LOG_DIR%\deploy-shard1.log"
```

**Expected in both shard logs:** `No pending migrations to apply.` If either log reports a pending migration, **STOP** — the approved shard set is empty, so a pending migration means the scratch baseline is wrong or an excluded migration was copied.

> **Session warning:** sections 8.2–8.3 rebind `DIRECTORY_DATABASE_URL` / `SHARD_DATABASE_URL` to scratch targets for the rest of this CMD session. Do not reuse this session for live operations. Close the window when finished.

## 9. Verification Checks (scratch DBs only)

### 9.1 Migration history assertions

```cmd
for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM _prisma_migrations WHERE rolled_back_at IS NOT NULL"`) do set "INT5_DIR_ROLLED_BACK=%%N"
if not "%INT5_DIR_ROLLED_BACK%"=="0" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name IN ('20261126220000_auth_otp_hardening','20261127130000_notifications_push_ticket') AND finished_at IS NOT NULL AND rolled_back_at IS NULL"`) do set "INT5_DIR_OUTSTANDING=%%N"
if not "%INT5_DIR_OUTSTANDING%"=="2" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name='20261125220000_add_provider_to_transaction_claim'"`) do set "INT5_DIR_PAYSTACK=%%N"
if not "%INT5_DIR_PAYSTACK%"=="0" exit /b 1

psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -c "SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at FROM _prisma_migrations ORDER BY started_at"
if errorlevel 1 exit /b 1
```

Repeat the shard assertions explicitly for each shard (no delayed expansion required):

```cmd
for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_0_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM _prisma_migrations WHERE rolled_back_at IS NOT NULL"`) do set "INT5_SHARD0_ROLLED_BACK=%%N"
if not "%INT5_SHARD0_ROLLED_BACK%"=="0" exit /b 1
for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_0_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name='20261125220000_add_provider_to_payment_attempt_and_subscription'"`) do set "INT5_SHARD0_PAYSTACK=%%N"
if not "%INT5_SHARD0_PAYSTACK%"=="0" exit /b 1
psql "%SCRATCH_SHARD_0_DATABASE_URL%" -c "SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at FROM _prisma_migrations ORDER BY started_at"
if errorlevel 1 exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_1_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM _prisma_migrations WHERE rolled_back_at IS NOT NULL"`) do set "INT5_SHARD1_ROLLED_BACK=%%N"
if not "%INT5_SHARD1_ROLLED_BACK%"=="0" exit /b 1
for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_1_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM _prisma_migrations WHERE migration_name='20261125220000_add_provider_to_payment_attempt_and_subscription'"`) do set "INT5_SHARD1_PAYSTACK=%%N"
if not "%INT5_SHARD1_PAYSTACK%"=="0" exit /b 1
psql "%SCRATCH_SHARD_1_DATABASE_URL%" -c "SELECT migration_name, finished_at IS NOT NULL AS finished, rolled_back_at FROM _prisma_migrations ORDER BY started_at"
if errorlevel 1 exit /b 1
```

**Expected directory history (7 rows, none rolled back):** init_directory, webhook_event_leasing, add_google_sub_to_user, rename_magic_link_to_email_verification, provider_transaction_claim, auth_otp_hardening, notifications_push_ticket.  
**Expected shard history (5 rows each, none rolled back):** init_shard, shift_overlap_exclusion_constraint, payment_credit_reconciliation, notification_processing_lease, payment_attempt_checkout_url_last_swept_at.  
**Must be absent everywhere:** `20261125220000_add_provider_to_transaction_claim`, `20261125220000_add_provider_to_payment_attempt_and_subscription`.

### 9.2 Schema/constraint/index assertions (exact counts)

> SQL identifiers such as `"User"` are passed as `\"User\"` inside the CMD-quoted `-c` argument. If your shell mangles the backslash escape, save the SQL into a `.sql` file and run `psql ... -f file.sql` instead; do not simplify the query in a way that drops quoted CamelCase identifiers.

```cmd
for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='EmailVerificationToken' AND column_name='attempts'"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="1" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='PasswordResetToken' AND column_name IN ('attempts','purpose')"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="2" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='Device' AND column_name='sessionId'"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="1" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='PushTicket'"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="1" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM pg_constraint WHERE conname IN ('chk_email_verification_attempts','chk_password_reset_attempts','chk_password_reset_purpose','PushTicket_status_check','PushTicket_attempts_check','PushTicket_claim_lease_check')"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="6" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM pg_indexes WHERE schemaname='public' AND indexname IN ('idx_email_verification_active','idx_password_reset_active','PushTicket_status_nextCheckAt_idx','PushTicket_userId_deviceId_idx','PushTicket_createdAt_idx','PushTicket_leaseExpiresAt_idx','Device_userId_sessionId_idx')"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="7" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='ProviderTransactionClaim' AND column_name='provider'"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="0" exit /b 1
```

Shard assertions (repeat once with each scratch shard URL):

```cmd
for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_0_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='PaymentAttempt' AND column_name='checkoutUrl'"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="1" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_0_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='PaymentAttempt' AND column_name='lastSweptAt'"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="1" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_0_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='NotificationLog' AND column_name IN ('claimedBy','leaseExpiresAt')"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="2" exit /b 1

for /f "usebackq delims=" %%N in (`psql "%SCRATCH_SHARD_0_DATABASE_URL%" -tAc "SELECT COUNT(*) FROM information_schema.columns WHERE table_name IN ('PaymentAttempt','Subscription') AND column_name='provider'"`) do set "INT5_CHK=%%N"
if not "%INT5_CHK%"=="0" exit /b 1
```

**Expected:** every `INT5_CHK` equals the stated value; excluded provider columns absent.

### 9.3 Data preservation spot checks

Compare live vs scratch counts using the same query on both targets. The `auth_otp_hardening` migration intentionally expires currently-unexpired verification/reset tokens but does not change row counts; `PushTicket` is a new empty table.

Example for the directory (run once with `%INT5_LIVE_DIRECTORY_DATABASE_URL%`, once with `%SCRATCH_DIRECTORY_DATABASE_URL%`, and compare):

```cmd
psql "%SCRATCH_DIRECTORY_DATABASE_URL%" -c "SELECT 'User' AS t, COUNT(*) FROM \"User\" UNION ALL SELECT 'RefreshToken', COUNT(*) FROM \"RefreshToken\" UNION ALL SELECT 'EmailVerificationToken', COUNT(*) FROM \"EmailVerificationToken\" UNION ALL SELECT 'PasswordResetToken', COUNT(*) FROM \"PasswordResetToken\" UNION ALL SELECT 'Device', COUNT(*) FROM \"Device\" UNION ALL SELECT 'WebhookEvent', COUNT(*) FROM \"WebhookEvent\" UNION ALL SELECT 'ProviderTransactionClaim', COUNT(*) FROM \"ProviderTransactionClaim\" ORDER BY t"
if errorlevel 1 exit /b 1
```

Example for each shard:

```cmd
psql "%SCRATCH_SHARD_0_DATABASE_URL%" -c "SELECT 'Team' AS t, COUNT(*) FROM \"Team\" UNION ALL SELECT 'Membership', COUNT(*) FROM \"Membership\" UNION ALL SELECT 'Invite', COUNT(*) FROM \"Invite\" UNION ALL SELECT 'Shift', COUNT(*) FROM \"Shift\" UNION ALL SELECT 'SwapRequest', COUNT(*) FROM \"SwapRequest\" UNION ALL SELECT 'Subscription', COUNT(*) FROM \"Subscription\" UNION ALL SELECT 'PaymentAttempt', COUNT(*) FROM \"PaymentAttempt\" UNION ALL SELECT 'LedgerEntry', COUNT(*) FROM \"LedgerEntry\" UNION ALL SELECT 'NotificationLog', COUNT(*) FROM \"NotificationLog\" ORDER BY t"
if errorlevel 1 exit /b 1
```

**Expected:** scratch counts equal live counts at backup time; no data loss. **Do not run application traffic against live DBs during validation**, or counts will diverge for reasons unrelated to migrations.

## 10. Essential Scratch-Only DB Tests (separate execution approval)

> These tests are listed for completeness; they are not executed by this runbook. They require their own approval and must bind only to scratch URLs. No Flutterwave calls, no live DBs, no service start unless required by the isolated harness.

| Test | Scope | Expected |
|---|---|---|
| OTP attempt limits + atomic reset-grant consumption | `EmailVerificationToken`/`PasswordResetToken` `attempts`, single-use grant consume | attempt increment/limit enforced; grant consumed exactly once under concurrency simulation. |
| Device registration + session isolation | `Device` upsert, `sessionId`, unique(`userId`,`deviceId`), user/session fencing | same user/device upsert isolated by session rules; no cross-session leak. |
| Notification receipt claiming + invalid token removal | `PushTicket` claim/lease/status transitions; invalid token cleanup | claim is atomic/fenced; invalid token removal targets exact intended rows only. |
| Concurrent payment verification + duplicate prevention | `PaymentAttempt`/`ProviderTransactionClaim` idempotency/locks | no duplicate settlement/claim under concurrency. |
| Concurrent seat-capacity enforcement | membership/invite/subscription seat limits | no over-allocation under concurrent accepts/invites. |
| Shift overlap + concurrent swap approval | shift exclusion constraint; swap approval concurrency | overlapping shifts rejected; concurrent swap approvals cannot double-approve/conflict. |

**Schema-drift limitation:** the Paystack/provider migration is permanently excluded, so scratch shards intentionally lack `PaymentAttempt.provider` and `Subscription.provider`. The worktree `Subscription.provider` schema field was removed during INT-5 cleanup to match the applied DB. Any test path that requires provider columns must be skipped and documented; do not apply the excluded migration to make a test pass.

## 11. Recovery / Cleanup

- On failure: **do not touch live DBs.** Preserve `%BACKUP_DIR%`, `%MIGPKG_DIR%`, and `%INT5_LOG_DIR%` for diagnosis.
- **If any step after §8.2 fails, close the CMD window and restart in a fresh shell.** Section 8 intentionally rebinds `DIRECTORY_DATABASE_URL` / `SHARD_DATABASE_URL` to scratch targets; continuing in that session risks using scratch URLs where a live URL is expected (or vice versa).
- Drop scratch DBs only after evidence is captured, and only when names still match the scratch pattern:

```cmd
if /I not "%SCRATCH_DIR_DB%"=="rota_scratch_%INT5_DATE%_int5_directory" exit /b 1
if /I not "%SCRATCH_SHARD0_DB%"=="rota_scratch_%INT5_DATE%_int5_shard0" exit /b 1
if /I not "%SCRATCH_SHARD1_DB%"=="rota_scratch_%INT5_DATE%_int5_shard1" exit /b 1

dropdb --if-exists --maintenance-db="%INT5_LIVE_DIRECTORY_DATABASE_URL%" "%SCRATCH_DIR_DB%"
if errorlevel 1 exit /b 1
dropdb --if-exists --maintenance-db="%INT5_LIVE_DIRECTORY_DATABASE_URL%" "%SCRATCH_SHARD0_DB%"
if errorlevel 1 exit /b 1
dropdb --if-exists --maintenance-db="%INT5_LIVE_DIRECTORY_DATABASE_URL%" "%SCRATCH_SHARD1_DB%"
if errorlevel 1 exit /b 1
```

- Remove only temporary migration packages after evidence is captured:

```cmd
rmdir /S /Q "%MIGPKG_DIR%"
if errorlevel 1 exit /b 1
```

- **Preserve** `%BACKUP_DIR%` and `%INT5_LOG_DIR%` until INT-5 signoff/approval.
- Remove any local INT-5 regression logs from the repo root (for example `.tmp-int5-*.log`) after they are referenced in the progress report.

## 12. Approval Gate

**STOP.** Do not execute any command in sections 4–11 until the user explicitly approves:

1. this runbook, and
2. the exact approved apply set:
   - Directory: `20261126220000_auth_otp_hardening`, `20261127130000_notifications_push_ticket`
   - Shard 0/1: **none**
   - Permanently excluded: `20261125220000_add_provider_to_transaction_claim`, `20261125220000_add_provider_to_payment_attempt_and_subscription`

After approval, execute only the approved steps, record evidence in `docs/integration-reports/INT-5-Progress.md`, and produce `docs/integration-reports/INT-5-Final-Verification.md`. Do not begin INT-6.
