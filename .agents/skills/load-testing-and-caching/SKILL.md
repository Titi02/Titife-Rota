---
name: load-testing-and-caching
description: >-
  Operational runbook for conducting k6 load tests, monitoring database connection pool wait metrics, and validating Redis cache behavior.
  Use when writing k6 scripts, measuring API latency targets, tuning PostgreSQL connection pools,
  and testing Redis caching invalidation under load.
---

# Load Testing and Caching Skill

This skill provides step-by-step procedures for executing performance and load tests using k6 (`AR-17`) and validating Redis caching behavior according to PRD Section 16.

---

## 1. k6 Load Testing Workflow (`AR-17`, `Section 16`)

### Performance Targets
- Read endpoints (calendar, feed): p95 latency under 200 ms at peak load (`NFR-001`).
- Write endpoints (shift create, swap submit): p95 latency under 500 ms at peak load (`NFR-002`).
- Error rate under 0.1% excluding intentional rate-limiting 429 responses.

### Test Execution Procedure
1. Install k6 CLI on the test environment.
2. Prepare synthetic authentication credentials for 50 distinct test users across Shard 0 and Shard 1.
3. Execute the k6 scenario script:
   ```bash
   k6 run tests/load/k6-peak-load.js --out json=reports/load-test-results.json
   ```
4. Verify results against PRD performance thresholds:
   ```javascript
   export const options = {
     stages: [
       { duration: '1m', target: 20 },  // ramp-up
       { duration: '3m', target: 100 }, // peak load
       { duration: '1m', target: 0 },   // ramp-down
     ],
     thresholds: {
       'http_req_duration{type:read}': ['p(95)<200'],
       'http_req_duration{type:write}': ['p(95)<500'],
       'http_req_failed': ['rate<0.001'],
     },
   };
   ```

---

## 2. Database Connection Pool Monitoring (`AR-09`, `NFR-017`)

During load test execution:
1. Query PostgreSQL connection metrics on both Shards:
   ```sql
   SELECT count(*), state FROM pg_stat_activity WHERE datname = current_database() GROUP BY state;
   ```
2. Monitor application metrics for pool wait times (`pool_wait_duration_ms`).
3. Assert that pool wait time remains below 50 ms and that connection exhaustion errors (`TimeoutError: Timed out fetching a new connection from the pool`) are zero.

---

## 3. Redis Caching & Invalidation Validation

### Caching Test Procedure
1. Seed upcoming shift roster for a test team.
2. Benchmark `GET /v1/teams/:teamId/shifts`:
   - First request: Cache MISS, loads from PostgreSQL, populates Redis cache (TTL 300s).
   - Second request: Cache HIT, response time < 20 ms.
3. Trigger a mutation: `POST /v1/teams/:teamId/shifts`.
4. Assert that the cache key for that team/month is immediately invalidated.
5. Re-fetch `GET /v1/teams/:teamId/shifts` and verify that updated shift data is returned (cache MISS, then fresh HIT).

---

## 4. Rate Limiting Verification Under Load (`AR-13`, `FR-016`)

1. Execute burst test on `/auth/login` (limit: 5 attempts per IP per minute).
2. Assert that attempts 1 through 5 succeed or return valid auth codes.
3. Assert that attempt 6 returns `429 TOO_MANY_REQUESTS` with a `Retry-After` header.
