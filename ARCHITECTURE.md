# Rota System Architecture

**Authoritative Specification:** [`docs/Rota_PRD_Revised_Build_Ready (1).md`](file:///c:/Users/USER/Desktop/Titife%20Rota/docs/Rota_PRD_Revised_Build_Ready%20%281%29.md)  
**Version:** 1.0 (Production Build-Ready)  
**Status:** Verified via Automated Unit, Integration, and Dual-Shard Concurrency Test Suites

---

## 1. System Overview

**Rota** is a high-reliability, mobile-first shift-scheduling, shift-swap, and seat-based billing platform designed for small-to-medium frontline operations (restaurants, medical clinics, retail stores).

The architecture is built upon a **dual-database horizontally sharded relational model** combined with **deterministic outbox queues, row-level concurrency leases, and an append-only financial ledger**. It enforces strict zero-trust boundaries: zero client secrets, zero financial floating-point math, zero unverified webhook execution, and zero cross-tenant database leakage.

```mermaid
flowchart TD
    subgraph ClientLayer ["Mobile Client (React Native 0.88 / Expo SDK 58)"]
        UI["Mobile Screens (Indigo/Slate UI)"]
        State["State Management (Zustand + TanStack Query v5)"]
        Storage["Secure Storage (expo-secure-store)"]
        UI --> State
        State --> Storage
    end

    subgraph APILayer ["Backend API Gateway (Express 4 / Node.js)"]
        MW["Middleware (RateLimit, Helmet, CORS, Auth, Zod Validation)"]
        Router["Tenant Shard Router (MD5 Hash Routing)"]
        Controllers["Controllers & Service Modules (Auth, Shifts, Swaps, Billing, Notifs)"]
        MW --> Router --> Controllers
    end

    subgraph DataLayer ["Database Tier (PostgreSQL 16 / Prisma ORM)"]
        DirectoryDB[("Directory Database\n(Users, Auth Tokens, Device Registry, Team Pointers)")]
        Shard0DB[("Tenant Shard 0\n(Teams, Shifts, Swaps, Billing, NotificationLog)")]
        Shard1DB[("Tenant Shard 1\n(Teams, Shifts, Swaps, Billing, NotificationLog)")]
    end

    subgraph AsyncLayer ["Background Worker & Cache Tier (Redis 7+ / BullMQ)"]
        RedisCache[("Redis 7+\n(Rate Limits, Idempotency Locks, Query Caches)")]
        BullMQQueue["BullMQ Queues\n('notifications', 'webhooks')"]
        Workers["Background Workers\n(Notification Claim Worker, Outbox Recovery, Webhook Worker)"]
        RedisCache --- BullMQQueue
        BullMQQueue --> Workers
    end

    subgraph ExternalServices ["External Providers (Zero-Trust Integration)"]
        ExpoPush["Expo Push Notification Relay"]
        Flutterwave["Flutterwave API v3 (Payments in Test Mode)"]
    end

    ClientLayer <-->|HTTPS / REST API| APILayer
    Controllers <--> DirectoryDB
    Controllers <--> Shard0DB
    Controllers <--> Shard1DB
    Controllers <--> RedisCache
    Controllers --> BullMQQueue
    Workers <--> Shard0DB
    Workers <--> Shard1DB
    Workers <--> DirectoryDB
    Workers --> ExpoPush
    Controllers <-->|Server-Side Verify| Flutterwave
```

---

## 2. Technology Stack & Component Architecture

| Component Layer | Technology Selection | Architectural Rationale & Reference |
| :--- | :--- | :--- |
| **Mobile Runtime** | React Native 0.88 with Expo (SDK 58), EAS Build | Standardized Android development builds, native notification handling (`AR-01`, `AR-07`). |
| **Mobile State** | TanStack Query v5, Zustand | TanStack Query for server cache invalidation; Zustand for active team/user session state (`AR-32`, `AR-33`). |
| **Mobile Lists** | Shopify FlashList | Recycled virtualized rendering ensuring 60fps scrolling on shift feeds and rosters (`AR-28`). |
| **Secure Token Storage**| `expo-secure-store` | Hardware-backed keychain/keystore. `AsyncStorage` is strictly prohibited from storing tokens (`FR-006`, `AR-38`). |
| **Backend Framework** | Node.js (v20+ / v22+), Express 4, TypeScript | Strict type safety, asynchronous non-blocking event loop (`AR-02`). |
| **Request Validation** | Zod v3 | Strict schema validation on 100% of HTTP inputs before reaching controllers (`AR-06`). |
| **Database & ORM** | Dual PostgreSQL 16 Instances, Prisma ORM v6 | Relational consistency, foreign key cascades, `btree_gist` exclusion constraints, Prisma multi-schema (`AR-02`, `AR-69`). |
| **Distributed Caching**| Redis (ioredis v6) | Sub-millisecond sliding-window rate limiting, distributed lock primitives, and roster caching (`AR-03`). |
| **Background Processing**| BullMQ (v6) on Redis | Persistent job queues, exponential backoff, dead-letter tracking, and attempt-aware job IDs (`AR-04`, `AR-14`). |
| **Payment Gateway** | Flutterwave API v3 | Hosted test-mode checkout with server-side signature verification and transactional verification (`AR-05`). |
| **Password Security** | Argon2id | Memory-hard password hashing ($argon2id$) with timing-safe dummy verify for anti-enumeration (`AR-18`, `T-AUTH-11`). |

---

## 3. High-Level Request & Data Flows

### 3.1 Authentication & Token Rotation Flow
1. **Registration / Login:** The client sends credentials over HTTPS. Password verified via Argon2id (with timing-safe dummy hash execution on user-not-found).
2. **Token Issuance:** Backend issues an ephemeral JWT access token (15-minute TTL, HS256) and an opaque refresh token (30-day TTL) stored in `DirectoryDB.RefreshToken`.
3. **Token Rotation:** On refresh, the existing refresh token is atomically revoked, and a replacement token is issued in the same cryptographic `familyId`.
4. **Strict Reuse Detection:** If an already-revoked refresh token is presented, the backend instantly revokes the entire `familyId`, invalidating all sessions across all devices (`AR-39`).

### 3.2 Dual-Shard Multi-Tenant Routing Flow
1. Team-scoped requests contain `teamId` in the path (e.g., `/v1/teams/:teamId/shifts`).
2. The `resolveTeamShard(teamId)` routing middleware executes:
   $$\text{ShardIndex} = \text{MD5}(\text{teamId}.\text{trim}().\text{toLowerCase}())[0..3] \pmod 2$$
3. If `0`, query routes to `rota_shard_0`; if `1`, query routes to `rota_shard_1`.
4. Tenant isolation is mathematically enforced; cross-shard queries are structurally impossible.

```mermaid
sequenceDiagram
    autonumber
    actor Staff as Staff User
    participant Mobile as Mobile App
    participant Gateway as API Gateway (Express)
    participant Router as Shard Router
    participant Shard0 as Shard 0 (PostgreSQL)
    participant Shard1 as Shard 1 (PostgreSQL)

    Staff->>Mobile: Open Team Schedule
    Mobile->>Gateway: GET /v1/teams/{teamId}/shifts
    Note over Gateway: Authenticate JWT (DirectoryDB)<br/>Validate UUID params (Zod)
    Gateway->>Router: resolveTeamShard(teamId)
    alt Hash % 2 == 0
        Router->>Shard0: Execute Prisma Query
        Shard0-->>Gateway: Shift Records
    else Hash % 2 == 1
        Router->>Shard1: Execute Prisma Query
        Shard1-->>Gateway: Shift Records
    end
    Gateway-->>Mobile: 200 OK (JSON Shift Array)
    Mobile-->>Staff: Render Shifts in FlashList
```

---

## 4. Shift Scheduling & Concurrency Fencing

### 4.1 Shift Overlap Exclusion (`btree_gist`)
To eliminate double-booking race conditions where two managers assign the same employee overlapping shifts simultaneously, the shard databases enforce a native PostgreSQL exclusion constraint:

```sql
ALTER TABLE "Shift"
ADD CONSTRAINT "no_overlapping_active_shifts"
EXCLUDE USING gist (
  "teamId" WITH =,
  "assigneeUserId" WITH =,
  tstzrange("startsAt", "endsAt", '[)') WITH &&
)
WHERE ("deletedAt" IS NULL);
```
- PostgreSQL serializes conflicting inserts at the storage engine level.
- Prisma translates exclusion violations into deterministic HTTP 409 `SHIFT_OVERLAP_CONFLICT` errors.

### 4.2 Shift-Swap State Machine
Shift swaps follow a two-tier approval workflow (`AR-21`):
1. **Requester (Staff):** Initiates swap (`PENDING_COLLEAGUE`).
2. **Target (Colleague):** Accepts (`PENDING_MANAGER`) or declines (`DECLINED`).
3. **Manager:** Approves (`APPROVED`) or rejects (`REJECTED`).
4. **Atomic Reassignment:** Upon manager approval, the shift's `assigneeUserId` is atomically updated to the target colleague, recording an immutable `ActivityRecord` entry.

---

## 5. Background Notification Engine & Lease Fencing

To satisfy **Option A: Explicit Processing Leases and Fencing Tokens** (`AR-04`, `AR-14`, `AR-60`), the notification engine decouples outbox persistence from dispatch:

```mermaid
stateDiagram-v2
    [*] --> PENDING: Shift/Swap Created (PostgreSQL)
    PENDING --> PROCESSING: FOR UPDATE SKIP LOCKED Claim
    PROCESSING --> PROCESSING: Heartbeat Lease Renewal (every 10s)
    PROCESSING --> SENT: Expo Push Success
    PROCESSING --> PENDING: Transient Error (Backoff Delay)
    PROCESSING --> FAILED: Max Attempts Reached (>= 5)
    SENT --> [*]
    FAILED --> [*]
```

### 5.1 Atomic PostgreSQL Claim (`FOR UPDATE SKIP LOCKED`)
Workers claim notifications using atomic CTE queries:
```sql
WITH candidate AS (
  SELECT id FROM "NotificationLog"
  WHERE "status" = 'PENDING'
     OR ("status" = 'PROCESSING' AND "leaseExpiresAt" <= NOW())
  ORDER BY "urgent" DESC, "createdAt" ASC
  LIMIT 1
  FOR UPDATE SKIP LOCKED
)
UPDATE "NotificationLog" n
SET "status" = 'PROCESSING',
    "claimedBy" = $1,
    "leaseExpiresAt" = NOW() + INTERVAL '30 seconds',
    "attempts" = n."attempts" + 1
FROM candidate
WHERE n.id = candidate.id
RETURNING n.*;
```

### 5.2 Deterministic Attempt-Aware Job IDs
BullMQ deduplication uses attempt-aware, colon-free hexadecimal job IDs:
$$\text{jobId} = \text{"notif\_"} + \text{SHA256}(\text{dedupeKey} + \text{":"} + \text{attemptCount})$$
- **Generation Protection:** Prevents a retained `completed` or `failed` job in Redis from blocking new delivery attempts after lease expiration or crash recovery.
- **Deduplication:** Prevents duplicate concurrent enqueue sweeps belonging to the same generation.

### 5.3 Lease Heartbeat Renewal & Crash Recovery
- **Heartbeat:** Long-running dispatches call `renewNotificationLease()` to push `leaseExpiresAt` forward, preventing sweepers from stealing in-flight dispatches.
- **Outbox Recovery Sweeper:** Periodically scans both shards for stranded `PROCESSING` rows where `leaseExpiresAt <= NOW()`. Expired rows below 5 attempts are re-enqueued; rows with `attempts >= 5` are dead-lettered to `FAILED`.

---

## 6. Financial Integrity & Immutable Billing Ledger

### 6.1 Pure Integer Cents (`NFR-011`, `AR-57`)
- Floating-point numbers are prohibited in all billing calculations.
- All monetary amounts are stored and calculated as integer USD cents (`amountCents`).
- Formatted display strings use integer math: `Math.trunc(cents / 100) + "." + String(cents % 100).padStart(2, '0')`.

### 6.2 Zero-Trust Flutterwave v3 Ingestion
- Webhooks verify HMAC-SHA256 signature (`verif-hash`) against `FLW_SECRET_HASH`.
- **Mandatory Verification Call:** Webhook payload alone never activates subscriptions. The server independently queries `GET /v3/transactions/{id}/verify`.
- Invariants checked: `status === "successful"`, `tx_ref` matches, currency matches, and `amount` matches authorized quote exactly. Underpayments and overpayments are rejected (`AMOUNT_MISMATCH`).

### 6.3 Append-Only Billing Ledger (`AR-54`, `NFR-013`)
The shard database enforces an append-only ledger via PostgreSQL triggers:
```sql
CREATE OR REPLACE FUNCTION ledger_block_mutation()
RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'LedgerEntry is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_no_update_delete
BEFORE UPDATE OR DELETE ON "LedgerEntry"
FOR EACH ROW EXECUTE FUNCTION ledger_block_mutation();

CREATE TRIGGER ledger_no_truncate
BEFORE TRUNCATE ON "LedgerEntry"
FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_mutation();
```
- Subscription balance and state can always be reconstructed by replaying the immutable ledger.

---

## 7. Connection Pooling Budget & Read-Your-Own-Writes

### 7.1 Connection Pool Budget (`DATABASE_POOL_SIZE = 5`)
To ensure operation within $0 free-tier cloud database limits (typically 20 max connections per database):
- Each Node process connects to **three** databases: Directory, Shard 0, Shard 1.
- Connection budget: **5 connections per database per process** ($5 \times 3 = 15$ total connections).
- Leaves headroom for administrative migrations and backup connections.

### 7.2 Read-Your-Own-Writes (RYW) Pinning (`AR-10`)
- After any mutation (`POST`, `PUT`, `PATCH`, `DELETE`), the backend sets a client cookie / header: `x-rota-ryw-until = Date.now() + 5000`.
- All reads occurring within 5 seconds of a mutation are pinned directly to the primary database, bypassing read replicas to prevent replication lag anomalies.

---

## 8. Security Boundaries & Zero Mobile Secrets

1. **Zero Mobile Secrets (`NFR-010`):**
   - The React Native bundle contains zero payment secrets (`FLW_SECRET_KEY`), zero webhook secrets (`FLW_SECRET_HASH`), and zero database credentials.
   - All external provider interactions are initiated and finalized server-side.
2. **Anti-Enumeration Protections:**
   - Auth endpoints return identical generic error envelopes (`401 INVALID_CREDENTIALS`).
   - Non-existent emails trigger a dummy Argon2id verification to normalize response latency and neutralize timing attacks (`T-AUTH-11`).
3. **HTTP Security Standards:**
   - Helmet security headers (HSTS, CSP, X-Frame-Options).
   - Strict CORS origin whitelisting (`CLIENT_URL`).
   - Redis sliding-window rate limiters on auth, invite, and payment routes (`AR-13`, `AR-45`).
