# Rota Sharding Specification & Operational Runbook

- **Authoritative Specification:** [`docs/Rota_PRD_Revised_Build_Ready (1).md`](docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) Section 7.8, Section 11, `AR-69`
- **Version:** 2.0 (Cloud Beta Verified)
- **Status:** Validated via Automated Shard Routing Tests (`router.test.ts`), Dual-Shard Migrations, and Live Cross-Shard Isolation Tests

---

## 1. Overview & Architectural Purpose

Rota uses a **three-database PostgreSQL architecture** consisting of one **Global Directory Database** and two **Tenant Shard Databases**.

In frontline scheduling systems, shift records, swap requests, activity logs, and notification outbox rows grow continuously per team. Horizontally partitioning all team-scoped tables across two independent PostgreSQL databases distributes write I/O and connection pools while enforcing physical database-level isolation between tenants.

```mermaid
flowchart TD
    Client["Client / API Request"] --> Gateway["Express API / Shard Router"]

    subgraph DirectoryTier["Global Directory Tier (rota-directory)"]
        DirDB[("Directory Database (Users, UserSettings, RefreshTokens, OTPs, UserTeam, Devices, Webhooks)")]
    end

    subgraph ShardTier["Horizontally Partitioned Tenant Tier"]
        Shard0DB[("Shard 0 (rota-shard-0 via rota_app: hash % 2 == 0)")]
        Shard1DB[("Shard 1 (rota-shard-1 via rota_app: hash % 2 == 1)")]
    end

    Gateway -->|"Auth, Settings & Global Lookups"| DirDB
    Gateway -->|"hash(teamId) % 2 == 0"| Shard0DB
    Gateway -->|"hash(teamId) % 2 == 1"| Shard1DB
```

---

## 2. Why `team_id` Is the Shard Key

Choosing the shard key determines which queries stay local to a single database and which require cross-shard fan-out:

- **Query Locality:** Almost every operational query in Rota — calendar shifts, overlap exclusion constraints (`btree_gist`), shift swaps, team roster, invitations, activity feed pagination, subscriptions, billing ledger entries, and team notifications — is scoped to a single `teamId`. Placing all of a team's tables on one shard means 100% of team operations execute locally with standard ACID transactions, zero cross-shard JOINs, and zero distributed two-phase commits (`2PC`).
- **Tenant Isolation:** Separating teams physically across independent PostgreSQL databases ensures a query bug or connection spike on one shard cannot read or mutate teams residing on the other shard.
- **Comparison with Alternative Keys:**
  - **`user_id` (rejected):** A single shift or swap involves multiple users (requester, colleague, manager), and a team schedule view reads all staff in a workspace. Sharding by `user_id` would force scatter-gather queries across every shard just to render one team's weekly schedule or verify shift overlaps.
  - **`shift_id` (rejected):** Shifts for the same team and employee would scatter across shards, breaking PostgreSQL `btree_gist` overlap exclusion (`no_overlapping_active_shifts`), team calendar range queries, and per-team billing/activity locality.

---

## 3. Partitioning Strategy & Routing Logic

### 3.1 The Mathematical Shard Algorithm
All shard routing is deterministic and stateless, implemented in [`packages/shared/src/router.ts`](packages/shared/src/router.ts):

$$\text{ShardIndex} = \text{MD5}(\text{normalizedTeamId})[0..3] \pmod 2$$

Where:
- `normalizedTeamId = teamId.trim().toLowerCase()`
- MD5 outputs 16 bytes; the first 4 bytes are read as an unsigned 32-bit big-endian integer (`readUInt32BE(0)`).
- `% 2` yields `0` or `1`.

```typescript
import crypto from 'node:crypto';

export const SHARD_COUNT = 2 as const;
export type ShardIndex = 0 | 1;

export function resolveTeamShard(teamId: string): ShardIndex {
  if (typeof teamId !== 'string') {
    throw new TypeError(`Expected teamId to be a string, received ${typeof teamId}`);
  }
  const normalized = teamId.trim().toLowerCase();
  if (normalized.length === 0) {
    throw new Error('teamId cannot be empty');
  }
  const hash = crypto.createHash('md5').update(normalized).digest();
  return (hash.readUInt32BE(0) % SHARD_COUNT) as ShardIndex;
}
```

### 3.2 Invariants Enforced
1. **Case-Insensitive Determinism:** Uppercase, lowercase, or whitespace-padded UUID strings always resolve to the same shard index.
2. **Stateless `O(1)` Resolution:** The API resolves the target shard in memory without a database round-trip.

### 3.3 Verified Shard Distribution Simulation
Executing the real `resolveTeamShard()` function ([`packages/shared/src/router.ts`](packages/shared/src/router.ts)) across **1,000 reproducible synthetic UUIDs** (`00000000-0000-4000-8000-000000000001` through `00000000-0000-4000-8000-000000001000`) produces:

| Shard | Team Count (Sample = 1,000) | Share |
| :--- | :---: | :---: |
| **Shard 0** | `486` | `48.6%` |
| **Shard 1** | `514` | `51.4%` |

Sample deterministic mappings from the same run:
- `00000000-0000-4000-8000-000000000001` → Shard `1`
- `00000000-0000-4000-8000-000000000006` → Shard `0`

> **Note:** This 1,000-UUID simulation is illustrative of key-hash uniformity only. Balanced team counts do **not** prove balanced production CPU, storage, or query workload (see Section 7).

---

## 4. Database Role Separation & Schema Topology

### 4.1 Directory Database (`packages/server/prisma/directory/schema.prisma`)
The Global Directory stores cross-tenant identity, session, preference, and global deduplication tables:
- `User`: Global identity, normalized email, Argon2id password hash, `authEpoch`, email verification and profile completion state.
- `UserSettings`: Per-user IANA time zone, language, theme, Quiet Hours window, and notification category preferences.
- `EmailVerificationToken` & `PasswordResetToken`: HMAC-SHA256 OTP challenges and single-use `pra_` reset grant hashes.
- `RefreshToken`: Rotating opaque session families (`familyId`), SHA-256 token hashes, expiration, and revocation state.
- `UserTeam`: Lightweight routing pointers mapping which teams a user belongs to and their role.
- `Device` & `PushTicket`: Registered Expo push tokens, device status, and push delivery receipts.
- `WebhookEvent` & `ProviderTransactionClaim`: Composite webhook deduplication logs and durable payment claim locks.

### 4.2 Tenant Shards (`packages/server/prisma/shard/schema.prisma`)
Each shard holds autonomous team-scoped data with zero cross-shard foreign keys:
- `Team`, `Membership`, `Invite`
- `Shift` (soft-deleted via `deletedAt`, optimistic `version`, `btree_gist` overlap exclusion)
- `SwapRequest`, `ActivityRecord`
- `Plan`, `Subscription`, `BillingQuote`, `PaymentAttempt`, `LedgerEntry` (append-only triggers + `rota_app` permissions), `IdempotencyRecord`
- `NotificationLog` (transactional outbox with atomic `FOR UPDATE SKIP LOCKED` leases)

---

## 5. Shard Client Management & Cross-Team Isolation

Prisma singletons are managed in [`packages/server/src/db/client.ts`](packages/server/src/db/client.ts) (`getDirectoryClient()`, `getShard0Client()`, `getShard1Client()`), which also enforces connection pool bounds (`enforceDatabasePoolLimits`).

### 5.1 Request Routing & `requireTeamMember` Enforcement
In [`packages/server/src/middleware/team.middleware.ts`](packages/server/src/middleware/team.middleware.ts), `createTeamMiddleware()` resolves the shard client inline and validates membership before any team handler runs:

```typescript
const getShardClient = deps?.getShardClientForTeam ?? ((teamId: string) => {
  const shardIdx = resolveTeamShard(teamId);
  return shardIdx === 0 ? getShard0Client() : getShard1Client();
});
```

On every `/v1/teams/:teamId/*` request, `requireTeamMember`:
1. Validates `req.user` (`401 UNAUTHORIZED`) and `req.params.teamId` (`400 INVALID_TEAM_ID`).
2. Resolves `shardClient` via `resolveTeamShard(teamId)` (`503 DATABASE_UNAVAILABLE` if unavailable).
3. Queries `shardClient.membership.findUnique({ where: { teamId_userId: { teamId, userId: req.user.id } } })`.
4. Rejects non-members with **`404 TEAM_NOT_FOUND`** (`Team not found or you are not an active member`), avoiding disclosure of whether a `teamId` exists on either shard.
5. Attaches `req.teamId`, `req.membership`, `req.shardClient`, and `req.userRole` for downstream `enforceActiveSubscription` (`402 TEAM_RESTRICTED`) and `requireRole` (`403 FORBIDDEN`).

### 5.2 Verification of Cross-Shard Isolation
Live PostgreSQL integration tests ([`packages/server/src/__tests__/integration/notification-live.integration.test.ts`](packages/server/src/__tests__/integration/notification-live.integration.test.ts)) verify:
- Claiming a Shard 1 record on Shard 0 returns `NOT_FOUND`.
- Submitting a mismatched `teamId` against a valid record on another shard is rejected with `SHARD_OR_TEAM_MISMATCH`.

---

## 6. Deployed Neon Cloud Topology

In the live cloud beta environment (co-located with Render Frankfurt `eu-central-1`):

- **Three Separate Neon PostgreSQL Projects:**
  - `rota-directory` (branch `production`, database `neondb`)
  - `rota-shard-0` (branch `production`, database `neondb`)
  - `rota-shard-1` (branch `production`, database `neondb`)
- **Pooled Connections & Connection Limit:**
  - Render connects through Neon pooled endpoints (`-pooler`) with TLS required (`sslmode=require`), PgBouncer mode (`pgbouncer=true`), and `DATABASE_POOL_SIZE=4` (`connection_limit=4` per database, bounding total pooled connections to `4 × 3 = 12` for the single Render web + embedded worker process).
- **Least-Privilege Runtime vs. Migration Roles:**
  - Runtime connections to `rota-shard-0` and `rota-shard-1` authenticate as the restricted **`rota_app`** role (separate credentials per shard, `NOCREATEDB NOCREATEROLE NOINHERIT`, and `UPDATE`/`DELETE`/`TRUNCATE`/`TRIGGER` revoked on `"LedgerEntry"` via [`packages/server/scripts/apply-ledger-role-permissions.sql`](packages/server/scripts/apply-ledger-role-permissions.sql)).
  - Schema migrations run separately under **`neondb_owner`** (using dedicated migration credentials, never exposed in runtime application code or reports).

---

## 7. Hot-Tenant Risks, Trade-offs & Future Resharding

### 7.1 Hot-Tenant & Hot-Shard Risks
Even when `MD5(teamId) % 2` splits team *counts* roughly 50/50 across Shard 0 and Shard 1, **balanced team counts do not guarantee balanced workload**:
- A single disproportionately large or hyperactive team ("whale" tenant) with hundreds of staff, frequent shift edits, and heavy activity-feed polling can saturate CPU, disk I/O, or connection pool slots on its assigned shard while the other shard remains lightly loaded.
- **Verified Mitigations Currently Implemented:**
  - Redis first-page caching on the activity feed (`activity.cache.ts`) reduces repeated database reads for busy teams.
  - Per-IP/route sliding-window rate limiting (`rateLimit.middleware.ts`) caps burst request abuse.
  - Bounded per-database Prisma connection pools (`DATABASE_POOL_SIZE=4` in production) prevent one shard's pool from starving the other shard's pool.
  - Composite keyset pagination index (`activity_team_created_id_idx`) keeps individual feed queries sub-5ms even at 10,000+ rows.
- **Future Architectural Options (Not Implemented in v1):**
  - Moving a hot tenant to a dedicated shard via an explicit Directory `team_shard_map` lookup table.
  - Adopting consistent hashing (virtual ring) if scaling beyond 2 shards so only ~`1/N` of teams remap instead of ~50% under fixed `hash % N`.

### 7.2 Deliberate Design Limitations
1. **No Cross-Team SQL JOINs:** Cross-team queries are forbidden by design; user-to-team lists use Directory `UserTeam` pointers.
2. **No Distributed 2PC Transactions:** Cross-database workflows (e.g., Directory + Shard onboarding or notifications) rely on idempotent writes and recovery sweepers rather than two-phase commit.

---

## 8. Migration Orchestration Runbook

Migrations are managed via [`packages/server/scripts/migrate.js`](packages/server/scripts/migrate.js):

```bash
# Check migration status across all 3 databases (Directory, Shard 0, Shard 1)
npm run --workspace=@rota/server db:migrate:status

# Deploy migrations sequentially to all 3 databases (halts on first error)
npm run --workspace=@rota/server db:migrate:deploy:all

# Target individual databases specifically
npm run --workspace=@rota/server db:migrate:deploy:directory
npm run --workspace=@rota/server db:migrate:deploy:shard0
npm run --workspace=@rota/server db:migrate:deploy:shard1
```

- **Credential Masking:** `migrate.js` never prints connection strings or passwords to logs.
- **Sequential Order:** `db:migrate:deploy:all` deploys Directory → Shard 0 → Shard 1, ensuring both shards share identical Prisma migration history (`packages/server/prisma/shard/migrations`).

---

## 9. Related Documentation

- [`README.md`](README.md) — Project overview, live cloud endpoints, Beta APK link, and setup
- [`ARCHITECTURE.md`](ARCHITECTURE.md) — End-to-end system architecture, auth/RBAC chain, and worker topology
- [`STATE.md`](STATE.md) — Client/server state architecture, entity lifecycles, and source-of-truth matrix
- [`SECURITY.md`](SECURITY.md) — 10-threat security model, tenant isolation, and `rota_app` ledger hardening
- [`LEARNING-LOG.md`](LEARNING-LOG.md) — Graduation interview Q&As (including Q7 on `team_id` sharding) and explain-backs
