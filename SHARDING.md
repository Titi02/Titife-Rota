# Rota Sharding Specification & Operational Runbook

**Authoritative Specification:** [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md) Section 7.8, Section 11, `AR-69`  
**Version:** 1.0 (Production Verified)  
**Status:** Validated via Automated Shard Routing Tests (`router.test.ts`), Gate 2B/2C Dual Migrations, and Gate 4C Live Concurrency Isolation Tests

---

## 1. Overview & Architectural Purpose

Rota utilizes a **three-database architecture** consisting of one **Global Directory Database** and two **Tenant Shard Databases**.

In frontline scheduling systems, shift records, clock events, swap requests, and activity logs accumulate exponentially over time. A single monolithic database creates severe I/O bottlenecks and connection saturation. Rota eliminates this bottleneck by horizontally partitioning all team-scoped data across two independent PostgreSQL databases partitioned by team identifier.

```mermaid
flowchart TD
    Client["Client / API Request"] --> Gateway["API Gateway / Shard Router"]

    subgraph DirectoryTier ["Global Directory Tier"]
        DirDB[("Directory Database\n('rota_directory')\n- Users\n- Auth Credentials\n- Refresh Tokens\n- User-Team Pointers\n- Devices")]
    end

    subgraph ShardTier ["Horizontally Partitioned Tenant Tier"]
        Shard0DB[("Tenant Shard 0\n('rota_shard_0')\nhash(teamId) % 2 == 0\n- Teams\n- Shifts\n- Swaps\n- Subscriptions\n- NotificationLogs")]
        Shard1DB[("Tenant Shard 1\n('rota_shard_1')\nhash(teamId) % 2 == 1\n- Teams\n- Shifts\n- Swaps\n- Subscriptions\n- NotificationLogs")]
    end

    Gateway -->|User Auth & Global Lookup| DirDB
    Gateway -->|hash(teamId) % 2 == 0| Shard0DB
    Gateway -->|hash(teamId) % 2 == 1| Shard1DB
```

---

## 2. Partitioning Strategy & Routing Logic

### 2.1 The Mathematical Shard Algorithm
All shard routing is deterministic and stateless, implemented in [`packages/shared/src/router.ts`](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/shared/src/router.ts):

$$\text{ShardIndex} = \text{MD5}(\text{normalizedTeamId})[0..3] \pmod 2$$

Where:
- `normalizedTeamId = teamId.trim().toLowerCase()`
- MD5 digest outputs 16 bytes; the first 4 bytes are read as an unsigned 32-bit big-endian integer (`readUInt32BE(0)`).
- The modulo operation `% 2` yields `0` or `1`.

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

### 2.2 Invariants Enforced
1. **Case-Insensitive Determinism:** `UUID` strings formatted with uppercase or lowercase hex digits always resolve to the exact same shard index.
2. **Uniform Distribution:** Cryptographic MD5 hashing ensures statistically balanced team distribution across Shard 0 and Shard 1 without hot-spot clustering.
3. **Stateless Resolution:** The application router calculates the target shard in $O(1)$ time without making a round-trip database lookup.

---

## 3. Database Role Separation & Schema Topology

### 3.1 Directory Database (`prisma/directory/schema.prisma`)
The Global Directory stores cross-tenant entities and authentication state:
- `User`: Global identity, email, normalized email, password hash, email verification status.
- `RefreshToken`: Cryptographic session families, token hashes, expiration, revocation state (`AR-39`).
- `VerificationToken`: Ephemeral tokens for email verification (`ev_`) and password resets (`pr_`).
- `UserTeam`: Lightweight pointers mapping which teams a user belongs to and their role.
- `Device`: Registered Expo push notification tokens and device active status.
- `WebhookEvent`: Ingested payment provider event logs for event-level deduplication (`AR-15`).

### 3.2 Tenant Shards (`prisma/shard/schema.prisma`)
Each shard holds completely autonomous team data. There are zero cross-shard foreign keys:
- `Team`: Core team entity, owner identifier.
- `Membership`: User role within team (`OWNER`, `MANAGER`, `STAFF`).
- `Invite`: Email and link invitations, single-use token hashes.
- `Shift`: Shift scheduling, assignments, start/end timestamps, exclusion constraints.
- `SwapRequest`: Peer shift-swap requests, states, manager decisions.
- `ActivityRecord`: Keyset-paginated audit trail of team events.
- `Subscription` & `Plan`: Team plan tier, billing anchor, seat count, grace period state.
- `BillingQuote`: Pre-computed integer-cents upgrade/downgrade quotes.
- `PaymentAttempt`: Transaction attempts, Flutterwave transaction references (`tx_ref`).
- `LedgerEntry`: Append-only, trigger-enforced immutable accounting ledger.
- `IdempotencyRecord`: Mutation deduplication records with request/response hashes.
- `NotificationLog`: Outbox records, atomic claim state, lease timestamps, fencing tokens.

---

## 4. Shard Client Management & Request Routing

Prisma clients are managed as singletons in [`packages/server/src/db/client.ts`](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/src/db/client.ts):

- `getDirectoryClient()`: Returns the client targeting `DIRECTORY_DATABASE_URL`.
- `getShard0Client()`: Returns the client targeting `SHARD_0_DATABASE_URL`.
- `getShard1Client()`: Returns the client targeting `SHARD_1_DATABASE_URL`.

### 4.1 Routing Middleware
Express route handlers resolve the appropriate client dynamically via middleware:

```typescript
export function getShardClientForTeam(teamId: string) {
  const shardIndex = resolveTeamShard(teamId);
  return shardIndex === 0 ? getShard0Client() : getShard1Client();
}
```

If an incoming request specifies a `teamId` in its path or body, all subsequent queries within that request are pinned to that shard client.

---

## 5. Verification of Cross-Shard Isolation

During **Phase 2.2B Gate 4C Live Integration Testing**, cross-shard isolation was validated against live PostgreSQL databases:

```text
✓ strictly enforces shard and tenant isolation barriers on real PostgreSQL databases
```

### Verified Test Assertions:
1. **Targeting Shard 0 with Shard 1 Record ID:**
   When an operation on `rota_shard_0` attempted to claim a notification created on `rota_shard_1`, the query returned `NOT_FOUND`. Shard 0 had zero visibility into Shard 1 rows.
2. **Mismatched Team Identification:**
   When a claim attempted to execute against a valid record on Shard 1 using a `teamId` that belonged to Shard 0, the atomic conditional update rejected the mutation with `SHARD_OR_TEAM_MISMATCH`.
3. **Database-Level Boundaries:**
   Because each shard is physically separated by connection strings (`rota_shard_0` vs. `rota_shard_1`), SQL injection or logic bugs in one tenant's queries can never access or modify data residing on the other shard.

---

## 6. Migration Orchestration Runbook

Migrations are managed via the dedicated runner script [`packages/server/scripts/migrate.js`](file:///c:/Users/USER/Desktop/Titife%20Rota/packages/server/scripts/migrate.js):

### 6.1 Available Commands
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

### 6.2 Migration Safety Invariants
1. **Strict Credential Masking:** Connection strings and passwords are never printed to terminal logs or error messages during migrations.
2. **Sequential Rollout:** `deploy:all` executes in strict dependency order:
   $$\text{Directory Database} \longrightarrow \text{Tenant Shard 0} \longrightarrow \text{Tenant Shard 1}$$
3. **Identical Schema Verification:** Shard 0 and Shard 1 use the exact same migration history (`packages/server/prisma/shard/migrations`). Gate 2B and Gate 2C verified identical schema checksums across both tenant shards.

---

## 7. Architectural Trade-offs & Limitations

### What This Sharding Model Solves:
- **I/O Parallelism:** High-write tables (`Shift`, `NotificationLog`, `ActivityRecord`) are distributed across multiple storage volumes.
- **Connection Bound Relief:** Connection pool budgets are divided per database, preventing bulk activity in one team from consuming all backend connections.
- **Blast Radius Reduction:** An outage or maintenance window affecting Shard 0 leaves Shard 1 operations completely unaffected.

### Deliberate Design Limitations:
1. **No Cross-Team SQL JOINs:**
   - The architecture strictly forbids cross-team queries. By definition, frontline teams (e.g., two distinct clinics or restaurants) operate in total isolation. Aggregation across teams is done asynchronously via event collectors if ever required.
2. **Distributed Transactions Avoidance:**
   - There are no distributed two-phase commits ($2\text{PC}$).
   - Cross-database workflows (such as creating a user in the Directory and adding them to a Team on Shard 0) use the **Transactional Outbox Pattern** and idempotent recovery sweepers.
3. **Re-Sharding Horizon:**
   - Partitioning by `hash % 2` supports horizontal scaling up to tens of thousands of teams. If re-sharding to $N > 2$ shards is required in the future, consistent hashing (virtual ring) or an explicit `team_shard_map` table in the Directory Database can be introduced without client-facing changes.
