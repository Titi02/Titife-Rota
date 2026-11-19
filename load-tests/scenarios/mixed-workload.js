/**
 * Rota Load Testing — Mixed Workload 200 Virtual Users Scenario
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 16 (AR-17, AR-71)
 *
 * Workload Specification:
 * - 200 Concurrent Virtual Users across realistic operation weights:
 *   - 50% Activity Feed Retrieval (Read-heavy, cache & cursor pagination)
 *   - 25% Team Roster Inspection (Read-heavy, Redis roster cache)
 *   - 15% Shift Calendar Window Query (Read-heavy, 14-day window)
 *   - 10% Shift Creation by Manager/Owner (Write-heavy, transactional + audit log)
 *
 * Stage Profile:
 * - Warm-up / Ramp-up: 0 to 200 VUs over 45s
 * - Steady-state Hold: 200 VUs for 2m
 * - Cool-down / Ramp-down: 200 to 0 VUs over 30s
 * - Total Duration: 3m 15s
 *
 * Invariants & Safety:
 * - Backend port: 3000 only. Never use port 3001.
 * - Fail-fast on missing or placeholder credentials/team/assignee IDs.
 * - Zero Flutterwave or billing payment transactions during load test.
 * - Distinguishes expected 429 rate limits from unhandled HTTP errors.
 * - Excludes 429 responses from the http_req_failed_non_429 denominator.
 * - Separately measures expected 409 SHIFT_OVERLAP collisions; does not count them
 *   as server errors or as successful business operations.
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { MIXED_WORKLOAD_THRESHOLDS } from '../config/thresholds.js';

// Custom Metrics
const httpReqFailedNon429 = new Rate('http_req_failed_non_429');
const rateLimitHits = new Rate('rate_limit_hits');
const shiftCollisionHits = new Rate('shift_collision_hits');

const feedDuration = new Trend('mixed_feed_duration', true);
const rosterDuration = new Trend('mixed_roster_duration', true);
const calendarDuration = new Trend('mixed_calendar_duration', true);
const shiftCreateDuration = new Trend('mixed_shift_create_duration', true);

const operationsCompleted = new Counter('mixed_operations_completed');

// Configuration & Fail-Fast Validation (No dummy fallback credentials allowed)
function validateAndLoadConfig() {
  const baseUrl = (__ENV.BASE_URL || 'http://localhost:3000').trim();

  const teamId = (__ENV.TEAM_ID || '').trim();
  if (!teamId) {
    throw new Error(
      'FAIL-FAST: Missing required TEAM_ID environment variable. ' +
      'Please supply the target team ID populated with >= 10,000 activity records.'
    );
  }
  if (teamId.includes('placeholder') || teamId.includes('dummy') || teamId === 'sample') {
    throw new Error('FAIL-FAST: TEAM_ID cannot be a placeholder.');
  }

  const assigneeId = (__ENV.ASSIGNEE_ID || '').trim();
  if (!assigneeId) {
    throw new Error(
      'FAIL-FAST: Missing required ASSIGNEE_ID environment variable. ' +
      'An explicit test member ID belonging to the target team is required for shift creation.'
    );
  }
  if (assigneeId.includes('placeholder') || assigneeId.includes('dummy') || assigneeId === 'sample') {
    throw new Error('FAIL-FAST: ASSIGNEE_ID cannot be a placeholder.');
  }

  let tokens = [];
  if (__ENV.AUTH_TOKENS) {
    try {
      tokens = JSON.parse(__ENV.AUTH_TOKENS);
    } catch {
      tokens = __ENV.AUTH_TOKENS.split(',').map((t) => t.trim()).filter(Boolean);
    }
  } else if (__ENV.AUTH_TOKEN) {
    const single = __ENV.AUTH_TOKEN.trim();
    if (single) {
      tokens = [single];
    }
  }

  if (!tokens || tokens.length === 0) {
    throw new Error(
      'FAIL-FAST: Missing required AUTH_TOKENS or AUTH_TOKEN environment variable. ' +
      'Load tests must not execute against a server without explicit, pre-seeded member credentials.'
    );
  }

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (typeof t !== 'string' || !t.trim()) {
      throw new Error(`FAIL-FAST: Token at index ${i} is empty.`);
    }
    const lower = t.toLowerCase();
    if (lower.includes('sample') || lower.includes('placeholder') || lower.includes('dummy')) {
      throw new Error(
        `FAIL-FAST: Token at index ${i} appears to be an obvious placeholder. ` +
        'Real pre-seeded JWT tokens are required for load testing.'
      );
    }
  }

  return { baseUrl, teamId, assigneeId, tokens };
}

const {
  baseUrl: BASE_URL,
  teamId: TEAM_ID,
  assigneeId: ASSIGNEE_ID,
  tokens: tokenPool,
} = validateAndLoadConfig();

export const options = {
  scenarios: {
    mixed_workload_200_vus: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '45s', target: 200 }, // Ramp-up to 200 VUs
        { duration: '2m', target: 200 },  // Steady-state hold
        { duration: '30s', target: 0 },   // Cool-down
      ],
      gracefulRampDown: '15s',
    },
  },
  thresholds: MIXED_WORKLOAD_THRESHOLDS,
};

function getRandomThinkTime() {
  return Math.random() * 1.0 + 0.5; // 0.5s – 1.5s
}

function resolveVuToken() {
  const vuIndex = (__VU > 0 ? __VU - 1 : 0) % tokenPool.length;
  return tokenPool[vuIndex];
}

function buildHeaders(token) {
  return {
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${token}`,
  };
}

function recordResponse(res, endpointName, trendMetric, isSuccess, isExpectedCollision = false) {
  trendMetric.add(res.timings.duration);

  const isRateLimited = res.status === 429;

  // 1. Separate tracking of expected HTTP 429 responses
  if (isRateLimited) {
    rateLimitHits.add(1);
    // Exclude 429 from httpReqFailedNon429 denominator so expected throttling
    // neither counts as a server error nor dilutes the system error rate denominator.
  } else {
    rateLimitHits.add(0);

    // 2. Unhandled failure accounting
    // True successes (200/201) and expected business collisions (409 SHIFT_OVERLAP)
    // are not server errors. Only genuine faults (5xx, unhandled 4xx, timeouts) count as 1.
    if (isSuccess || isExpectedCollision) {
      httpReqFailedNon429.add(0);
    } else {
      httpReqFailedNon429.add(1);
    }
  }

  // 3. Expected shift collision tracking (recorded separately from server errors)
  if (endpointName === 'shift_create') {
    shiftCollisionHits.add(isExpectedCollision ? 1 : 0);
  }

  // 4. Successful business operations accounting
  // Only genuine business successes increment operationsCompleted (never 409 and never 429)
  if (isSuccess) {
    operationsCompleted.add(1);
  }

  check(res, {
    [`${endpointName}: valid response`]: () => isSuccess || isExpectedCollision || isRateLimited,
  });
}

export default function () {
  const token = resolveVuToken();
  const headers = buildHeaders(token);

  // Random operation selection according to workload distribution
  const rand = Math.random();

  if (rand < 0.50) {
    // -----------------------------------------------------------
    // OPERATION A (50%): Activity Feed Pagination
    // -----------------------------------------------------------
    const url = `${BASE_URL}/v1/teams/${encodeURIComponent(TEAM_ID)}/activity?limit=20`;
    const res = http.get(url, {
      headers,
      tags: { endpoint: 'activity_feed' },
    });

    recordResponse(res, 'activity_feed', feedDuration, res.status === 200, false);
  } else if (rand < 0.75) {
    // -----------------------------------------------------------
    // OPERATION B (25%): Team Roster Inspection
    // -----------------------------------------------------------
    const url = `${BASE_URL}/v1/teams/${encodeURIComponent(TEAM_ID)}/members`;
    const res = http.get(url, {
      headers,
      tags: { endpoint: 'roster' },
    });

    recordResponse(res, 'roster', rosterDuration, res.status === 200, false);
  } else if (rand < 0.90) {
    // -----------------------------------------------------------
    // OPERATION C (15%): Shift Calendar Window Query (14 days)
    // -----------------------------------------------------------
    const now = new Date();
    const from = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
    const to = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000).toISOString();

    const url = `${BASE_URL}/v1/teams/${encodeURIComponent(TEAM_ID)}/shifts?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
    const res = http.get(url, {
      headers,
      tags: { endpoint: 'calendar' },
    });

    recordResponse(res, 'calendar', calendarDuration, res.status === 200, false);
  } else {
    // -----------------------------------------------------------
    // OPERATION D (10%): Shift Creation by Owner / Manager
    // -----------------------------------------------------------
    // Generate future slot partitioned across future 6 months.
    // Conforms strictly to PRD FR-041/FR-043 (future start, length <= 24h, title <= 60 chars).
    const nowMs = Date.now();
    const slotOffsetHours = 720 + ((__VU * 24 + __ITER * 8) % 3600); // Stagger across future 150 days
    const startTime = new Date(nowMs + slotOffsetHours * 60 * 60 * 1000);
    const endTime = new Date(startTime.getTime() + 8 * 60 * 60 * 1000); // 8-hour duration

    const payload = JSON.stringify({
      assigneeUserId: ASSIGNEE_ID,
      startsAt: startTime.toISOString(),
      endsAt: endTime.toISOString(),
      title: `Load Test Shift VU-${__VU}`,
      notes: 'Generated by k6 mixed-workload load test',
    });

    const url = `${BASE_URL}/v1/teams/${encodeURIComponent(TEAM_ID)}/shifts`;
    const res = http.post(url, payload, {
      headers,
      tags: { endpoint: 'shift_create' },
    });

    const isCreated = res.status === 201;
    const isOverlapCollision = res.status === 409;

    // 201 Created is true business success.
    // 409 SHIFT_OVERLAP is an expected business collision (neither a server failure nor a created shift).
    recordResponse(res, 'shift_create', shiftCreateDuration, isCreated, isOverlapCollision);
  }

  sleep(getRandomThinkTime());
}
