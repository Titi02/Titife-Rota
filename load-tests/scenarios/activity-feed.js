/**
 * Rota Load Testing — Activity Feed 200 Virtual Users Scenario
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 16.1 & Section 16.2 (AR-17, AR-71)
 *
 * Workload Specification:
 * - 200 Virtual Users (VUs)
 * - Stage 1 (Ramp-up): 0 to 200 VUs over 30s
 * - Stage 2 (Steady State): Hold 200 VUs for 2m
 * - Stage 3 (Ramp-down): 200 to 0 VUs over 30s
 * - Total Duration: 3m
 *
 * User Journey per Iteration:
 * 1. Fetch first page of team activity feed (GET /v1/teams/:teamId/activity?limit=20)
 * 2. Validate response structure { items, nextCursor, hasMore }
 * 3. Pause for randomized think time (0.5s – 1.5s)
 * 4. Fetch second page using nextCursor
 * 5. Pause for randomized think time (0.5s – 1.5s)
 * 6. Fetch third page using nextCursor
 * 7. Pause for randomized think time (0.5s – 1.5s)
 *
 * Strict Isolation & Invariants:
 * - Backend port: 3000 only. Never use port 3001.
 * - Fail-fast on missing or placeholder credentials/team ID before sending HTTP requests.
 * - Authenticate via 40 pre-seeded member tokens shared across 200 VUs (PRD §16.2).
 * - Distinguish expected HTTP 429 rate-limited responses from unhandled server errors.
 * - HTTP 429 responses are excluded from the denominator of http_req_failed_non_429.
 */

import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';
import { ACTIVITY_FEED_THRESHOLDS, UNCACHED_BASELINE_THRESHOLDS } from '../config/thresholds.js';

// Custom Metrics
const httpReqFailedNon429 = new Rate('http_req_failed_non_429');
const rateLimitHits = new Rate('rate_limit_hits');
const activityPagesFetched = new Counter('activity_pages_fetched');

const page1Duration = new Trend('activity_feed_p1_duration', true);
const page2Duration = new Trend('activity_feed_p2_duration', true);
const page3Duration = new Trend('activity_feed_p3_duration', true);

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

  return { baseUrl, teamId, tokens };
}

const { baseUrl: BASE_URL, teamId: TEAM_ID, tokens: tokenPool } = validateAndLoadConfig();
const PAGE_LIMIT = __ENV.LIMIT || '20';
const IS_UNCACHED_RUN = __ENV.CACHE_ENABLED === 'false';

export const options = {
  scenarios: {
    activity_feed_200_vus: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 200 }, // Ramp-up 0 -> 200 VUs
        { duration: '2m', target: 200 },  // Steady-state hold at 200 VUs
        { duration: '30s', target: 0 },   // Ramp-down 200 -> 0 VUs
      ],
      gracefulRampDown: '15s',
    },
  },
  thresholds: IS_UNCACHED_RUN ? UNCACHED_BASELINE_THRESHOLDS : ACTIVITY_FEED_THRESHOLDS,
};

function getRandomThinkTime() {
  // PRD §16.2: Think time between 0.5s and 1.5s
  return Math.random() * 1.0 + 0.5;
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

function processResponse(res, pageNum, trendMetric) {
  trendMetric.add(res.timings.duration);

  const isRateLimited = res.status === 429;
  const isOk = res.status === 200;

  // 1. Separate tracking of expected HTTP 429 responses
  if (isRateLimited) {
    rateLimitHits.add(1);
    // Exclude 429 from httpReqFailedNon429 so expected throttling neither
    // counts as an unhandled server error nor dilutes the system error rate denominator.
  } else {
    rateLimitHits.add(0);
    // Record true HTTP failures (5xx, unhandled 4xx, timeouts)
    httpReqFailedNon429.add(res.status >= 400 ? 1 : 0);
  }

  check(res, {
    [`page ${pageNum}: status is 200 or 429`]: (r) => r.status === 200 || r.status === 429,
    [`page ${pageNum}: has JSON header`]: (r) => {
      const ct = r.headers['Content-Type'] || r.headers['content-type'] || '';
      return ct.includes('application/json');
    },
  });

  // 2. Only count genuine 200 OK responses as successful page fetches (never 429)
  if (isOk) {
    activityPagesFetched.add(1);
    try {
      const body = JSON.parse(res.body);
      const hasValidItems = Array.isArray(body.items);
      const hasValidHasMore = typeof body.hasMore === 'boolean';

      check(body, {
        [`page ${pageNum}: items array exists`]: () => hasValidItems,
        [`page ${pageNum}: hasMore is boolean`]: () => hasValidHasMore,
      });

      return {
        nextCursor: body.nextCursor || null,
        hasMore: Boolean(body.hasMore),
      };
    } catch {
      return { nextCursor: null, hasMore: false };
    }
  }

  return { nextCursor: null, hasMore: false };
}

export default function () {
  const token = resolveVuToken();
  const headers = buildHeaders(token);

  // -------------------------------------------------------------
  // STEP 1: Fetch First Page (Cache Target: p95 < 150ms / overall < 300ms)
  // -------------------------------------------------------------
  const p1Url = `${BASE_URL}/v1/teams/${encodeURIComponent(TEAM_ID)}/activity?limit=${PAGE_LIMIT}`;
  const p1Res = http.get(p1Url, {
    headers,
    tags: {
      endpoint: 'activity_feed',
      page: '1',
      cache_expected: IS_UNCACHED_RUN ? 'false' : 'true',
    },
  });

  const p1Result = processResponse(p1Res, 1, page1Duration);

  sleep(getRandomThinkTime());

  // -------------------------------------------------------------
  // STEP 2: Fetch Second Page (Cursor-paginated DB index target)
  // -------------------------------------------------------------
  if (p1Result.nextCursor && p1Result.hasMore) {
    const p2Url = `${BASE_URL}/v1/teams/${encodeURIComponent(TEAM_ID)}/activity?limit=${PAGE_LIMIT}&cursor=${encodeURIComponent(p1Result.nextCursor)}`;
    const p2Res = http.get(p2Url, {
      headers,
      tags: {
        endpoint: 'activity_feed',
        page: '2',
        cache_expected: 'false',
      },
    });

    const p2Result = processResponse(p2Res, 2, page2Duration);

    sleep(getRandomThinkTime());

    // -----------------------------------------------------------
    // STEP 3: Fetch Third Page (Cursor-paginated DB index target)
    // -----------------------------------------------------------
    if (p2Result.nextCursor && p2Result.hasMore) {
      const p3Url = `${BASE_URL}/v1/teams/${encodeURIComponent(TEAM_ID)}/activity?limit=${PAGE_LIMIT}&cursor=${encodeURIComponent(p2Result.nextCursor)}`;
      const p3Res = http.get(p3Url, {
        headers,
        tags: {
          endpoint: 'activity_feed',
          page: '3',
          cache_expected: 'false',
        },
      });

      processResponse(p3Res, 3, page3Duration);

      sleep(getRandomThinkTime());
    }
  }
}
