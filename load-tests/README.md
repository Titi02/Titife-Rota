# Rota — Phase 4 Load Testing Suite (k6)

**Authority:** `docs/Rota_PRD_Revised_Build_Ready (1).md` Section 16 & Section 22 (`AR-17`, `AR-71`)  
**Target Concurrency:** 200 Concurrent Virtual Users (VUs)  
**Target Backend:** Node.js / Express on **Port 3000 only** (Port 3001 is strictly forbidden)

---

## 1. Overview & Objectives

This directory contains standalone, reproducible [k6](https://k6.io/) load testing scenarios designed to evaluate Rota's API performance, connection pooling, and Redis caching under the graduation assessment's mandated **200 virtual user** concurrency profile.

### Core Goals
1. **Activity Feed Scaling:** Verify that cursor pagination across a team with $\ge 10,000$ activity records maintains p95 latency $< 300\text{ ms}$ when cached (`AR-71`, PRD §16.1).
2. **Before-and-After Comparison:** Provide an identical, reproducible testing harness to compare an uncached run (`CACHE_ENABLED=false`) against a Redis-cached run (`CACHE_ENABLED=true`).
3. **Mixed Production Workload:** Model realistic concurrent usage across activity feed, team roster, shift calendar, and shift creation operations.
4. **Resilience & Metric Integrity:** Verify that the system handles load gracefully, strictly isolating expected HTTP 429 rate limits and HTTP 409 scheduling collisions from true server faults (5xx, timeouts).

---

## 2. Directory Structure

```text
load-tests/
├── README.md                     # This documentation and runbook
├── REPORT.md                     # Measured 200-VU before/after Redis benchmark report
├── config/
│   └── thresholds.js             # Performance targets and SLO definitions
└── scenarios/
    ├── activity-feed.js          # Primary 200 VU activity feed scenario (PRD §16.2)
    └── mixed-workload.js         # Realistic mixed read/write scenario (200 VUs)
```

---

## 3. Workload Specifications

### A. Primary Activity Feed Scenario (`scenarios/activity-feed.js`)
Strictly conforms to PRD Section 16.2:
- **Virtual Users:** 200 concurrent VUs.
- **Stages:**
  - `0s -> 30s`: Ramp-up from 0 to 200 VUs.
  - `30s -> 2m30s` (2 minutes): Steady-state hold at 200 VUs.
  - `2m30s -> 3m00s` (30 seconds): Ramp-down from 200 to 0 VUs.
- **User Iteration Journey:**
  1. `GET /v1/teams/:teamId/activity?limit=20` (Fetch Page 1).
  2. Parse response `{ items, nextCursor, hasMore }`.
  3. Randomized think time between $0.5\text{ s}$ and $1.5\text{ s}$.
  4. `GET /v1/teams/:teamId/activity?limit=20&cursor=<nextCursor1>` (Fetch Page 2 using returned cursor).
  5. Randomized think time between $0.5\text{ s}$ and $1.5\text{ s}$.
  6. `GET /v1/teams/:teamId/activity?limit=20&cursor=<nextCursor2>` (Fetch Page 3 using returned cursor).
  7. Randomized think time between $0.5\text{ s}$ and $1.5\text{ s}$.

### B. Mixed Workload Scenario (`scenarios/mixed-workload.js`)
Models concurrent operational traffic across 200 VUs:
- **50% Activity Feed:** Cursor pagination reads (`GET /v1/teams/:teamId/activity`).
- **25% Team Roster:** Member list retrieval (`GET /v1/teams/:teamId/members`).
- **15% Shift Calendar:** 14-day schedule query (`GET /v1/teams/:teamId/shifts?from=...&to=...`).
- **10% Shift Creation:** Transactional shift inserts (`POST /v1/teams/:teamId/shifts`) with staggered future non-overlapping time windows ($720\text{ h}$ to $4,320\text{ h}$ in the future, 30–150 days out).

---

## 4. Threshold Definitions & PRD Targets

Performance thresholds are defined in `config/thresholds.js` based on PRD Section 16.1:

| Metric / Scenario | Threshold | PRD Source / Rationale |
| :--- | :--- | :--- |
| **Activity Feed p95 (Cached)** | `p(95) < 300ms` | PRD §16.1 Target (Feed endpoint p95 at 200 VUs, cached) |
| **Activity Feed p99 (Cached)** | `p(99) < 600ms` | Tail latency ceiling |
| **First-Page Cache Read** | `p(95) < 150ms` | High-throughput Redis cache-hit target |
| **Activity Feed p95 (Uncached)** | `p(95) < 1000ms` | Direct PostgreSQL indexed query target |
| **Unhandled HTTP Failures** | `rate < 0.001` | Strict QA standard ($< 0.1\%$ failure rate for non-429 responses) |
| **Aggregate HTTP Failures** | `rate < 0.01` | PRD §16.1 Target ($< 1\%$ error rate at 200 VUs) |
| **Check Assertions** | `rate > 0.999` | $\ge 99.9\%$ of schema/status checks must pass |

---

## 5. Metric Accounting & Isolation Rules

To preserve absolute mathematical rigor during evaluation, custom metrics are isolated as follows:

### A. HTTP 429 Rate Limiting Isolation (`rate_limit_hits` vs `http_req_failed_non_429`)
- **Metric Isolation:** Expected HTTP 429 throttling is tracked independently via `rate_limit_hits` (`Rate`).
- **Denominator Integrity:** HTTP 429 responses are **completely excluded** from the denominator of `http_req_failed_non_429` (i.e., `httpReqFailedNon429.add(0)` is *not* called on 429).
- **Rationale:** Calling `add(0)` on 429 would treat rate-limited requests as successes, artificially diluting the true failure rate denominator. Bypassing `add()` entirely guarantees that `http_req_failed_non_429` measures only true server failures (5xx, unexpected 4xx, timeouts) divided by non-throttled requests against the strict `rate < 0.001` ($< 0.1\%$) threshold.
- **Business Operations:** 429 responses are **never** counted towards `operationsCompleted`.

### B. Shift Collision Accounting (`shift_collision_hits` vs `operationsCompleted`)
- **Metric Isolation:** HTTP 409 responses (`SHIFT_OVERLAP`) are tracked independently via `shift_collision_hits` (`Rate`).
- **Failure Classification:** Because 409 reflects expected PostgreSQL exclusion constraint enforcement rather than a server fault, it records `httpReqFailedNon429.add(0)`.
- **Business Operations:** An HTTP 409 is **never** counted in `operationsCompleted`. The `operationsCompleted` counter is incremented **strictly upon HTTP 201 Created** for shift creations, and HTTP 200 OK for reads.

---

## 6. Authentication, Fail-Fast Configuration & Safety Controls

Both scenarios implement strict init-context validation via `validateAndLoadConfig()` that executes **before any virtual user spawns and before any HTTP request reaches the network**.

### Fail-Fast Rules
1. **No Dummy Fallback Credentials:** All hardcoded fallback tokens (e.g. `'sample-loadtest-jwt-token'`) and placeholder IDs have been completely eradicated.
2. **Mandatory Configuration:** If `TEAM_ID`, `AUTH_TOKENS`/`AUTH_TOKEN`, or `ASSIGNEE_ID` are missing, empty, or contain known placeholder substrings (such as `'your-'`, `'sample-'`, `'replace-'`, `'dummy-'`), the script throws an `Error` and terminates k6 immediately.
3. **Secret Masking:** To protect credentials, error messages and console logs print only token counts and character lengths (e.g., `length: 142`), never the actual token strings or secrets.

### Environment Variables
| Variable | Required | Description | Example |
| :--- | :--- | :--- | :--- |
| `BASE_URL` | No | Target API base URL (Default: `http://localhost:3000`) | `http://localhost:3000` |
| `TEAM_ID` | **Yes** | Isolated disposable test team ID | `01912345-6789-7abc-def0-123456789abc` |
| `AUTH_TOKENS` | **Yes\*** | JSON array or comma-separated list of valid JWT tokens | `'["token1","token2"]'` |
| `AUTH_TOKEN` | **Yes\*** | Single valid JWT token (alternative to `AUTH_TOKENS`) | `eyJhbGciOi...` |
| `ASSIGNEE_ID` | **Yes\*\***| Target member user ID for shift assignment | `01912345-6789-7abc-def0-987654321def` |
| `CACHE_ENABLED` | No | Controls server cache comparison tagging (Default: `true`) | `false` |

*\* At least one of `AUTH_TOKENS` or `AUTH_TOKEN` must be supplied.*  
*\*\* Required for `mixed-workload.js`.*

---

## 7. Data Isolation & Cleanup Procedures

To satisfy graduation safety and reproducibility standards:
- **Dedicated Test Team:** Tests must run **exclusively** against a disposable test team created specifically for load testing. Never use production or development team accounts.
- **Seeded Activity Records:** The test team must be pre-populated with $\ge 10,000$ `ActivityRecord` rows using an isolated database seed script.
- **Shift Staggering:** Shift creations in `mixed-workload.js` are staggered between $30$ and $150$ days into the future (`startTime` offset: `720 + ((VU * 24 + ITER * 8) % 3600)` hours).
- **Post-Test Shift Cleanup:** Following a test run, remove all load-test shifts from the team shard database:
  ```sql
  -- Run against the appropriate team shard database (determined by hash(team_id) % 2)
  DELETE FROM "Shift"
  WHERE "teamId" = 'YOUR_TEST_TEAM_ID'
    AND "startsAt" >= NOW() + INTERVAL '25 days';
  ```

---

## 8. Before-and-After Performance Comparison Protocol

The graduation assessment requires verifiable evidence comparing system performance with and without optimizations (`AR-71`).

### Measured Benchmark Report
> **Verified Results Available:** Empirical before-and-after 200-VU measurements across 6 runs (3 uncached, 3 Redis-cached) are recorded in [`REPORT.md`](REPORT.md).

### Execution Protocol
Server cache behaviour is controlled on the **backend server process** via `ACTIVITY_CACHE_MODE` (`none` vs. `redis`) and `CACHE_ENABLED`, while the **k6 client** uses `-e CACHE_ENABLED=false|true` solely to select the corresponding threshold preset (`UNCACHED_BASELINE_THRESHOLDS` vs. `ACTIVITY_FEED_THRESHOLDS`).

```bash
# -------------------------------------------------------------
# RUN A: Uncached Baseline (Server: ACTIVITY_CACHE_MODE=none)
# -------------------------------------------------------------
# 1. Start the Rota backend server on Port 3000 with caching disabled:
#    ACTIVITY_CACHE_MODE=none CACHE_ENABLED=false npm run --workspace=@rota/server dev
# 2. Warm up with 10 VUs for 30s
# 3. Execute 3 k6 runs (pass CACHE_ENABLED=false to select uncached k6 thresholds):
k6 run -e BASE_URL=http://localhost:3000 \
       -e TEAM_ID=01912345-6789-7abc-def0-123456789abc \
       -e CACHE_ENABLED=false \
       -e AUTH_TOKENS='["jwt-token-1","jwt-token-2"]' \
       load-tests/scenarios/activity-feed.js

# -------------------------------------------------------------
# RUN B: Cached Configuration (Server: ACTIVITY_CACHE_MODE=redis)
# -------------------------------------------------------------
# 1. Start the Rota backend server on Port 3000 with Redis caching enabled:
#    ACTIVITY_CACHE_MODE=redis CACHE_ENABLED=true REDIS_URL=redis://127.0.0.1:6379 npm run --workspace=@rota/server dev
# 2. Warm up with 10 VUs for 30s
# 3. Execute 3 k6 runs (pass CACHE_ENABLED=true to select cached k6 thresholds):
k6 run -e BASE_URL=http://localhost:3000 \
       -e TEAM_ID=01912345-6789-7abc-def0-123456789abc \
       -e CACHE_ENABLED=true \
       -e AUTH_TOKENS='["jwt-token-1","jwt-token-2"]' \
       load-tests/scenarios/activity-feed.js
```

### Metrics Recorded in Comparison Report ([`REPORT.md`](REPORT.md))
See [`REPORT.md`](REPORT.md) for the complete 6-run empirical dataset (medians, p50/p90/p95/p99, per-page latencies, throughput, error rates, and bottleneck analysis).

---

## 9. Prerequisites for Future Execution

Before executing these scripts:
1. **Tooling:** Install `k6` on the test runner machine (`winget install k6` or official binary).
2. **Infrastructure:** Start PostgreSQL (directory + shard databases) and Redis.
3. **Database Seeding:** Populate the test team with 40 members and $\ge 10,000$ `ActivityRecord` entries via seed script.
4. **Backend:** Launch Rota backend listening on **Port 3000 only**.
5. **Approval:** Await user authorization before executing any load test.
