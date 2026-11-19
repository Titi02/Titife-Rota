/**
 * Rota Load Testing — Performance Thresholds Configuration
 * Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 16.1 & Section 16.2
 *
 * Requirements & Invariants:
 * - Activity Feed (200 VUs): p95 < 300ms when cached (PRD Section 16.1).
 * - Error Rate: Under 0.1% (rate < 0.001) for unhandled HTTP failures (non-429).
 * - Explicit separation of 429 Rate-Limited responses so they do not pollute system failure metrics.
 */

/**
 * Standard performance thresholds mapped to PRD Section 16.1 targets.
 *
 * NOTE on Error Rate Thresholds:
 * - PRD Section 16.1 states: "Error rate at 200 virtual users under 1% [ASSUMPTION]".
 * - Strict QA standard requirement: An HTTP failure-rate threshold below 0.1% must use `rate<0.001`,
 *   whereas 1% uses `rate<0.01`. Both presets are provided below.
 */

export const ACTIVITY_FEED_THRESHOLDS = {
  // PRD §16.1: Feed endpoint p95 at 200 VUs, cached: under 300ms
  'http_req_duration{endpoint:activity_feed}': ['p(95)<300', 'p(99)<600'],

  // First page (cache-accelerated) target
  'http_req_duration{page:1}': ['p(95)<150', 'p(99)<300'],

  // Subsequent cursor-paginated pages (database index-backed) target
  'http_req_duration{page:2}': ['p(95)<400', 'p(99)<800'],
  'http_req_duration{page:3}': ['p(95)<400', 'p(99)<800'],

  // Strict unhandled HTTP failure rate < 0.1% (excluding deliberate rate-limit 429s)
  'http_req_failed_non_429': ['rate<0.001'],

  // Standard k6 http_req_failed threshold (set to PRD 1% baseline if 429s are included)
  'http_req_failed': ['rate<0.01'],

  // Assertion check pass rate: at least 99.9% of checks must pass
  'checks': ['rate>0.999'],
};

export const UNCACHED_BASELINE_THRESHOLDS = {
  // For Run A (CACHE_ENABLED=false, index present):
  // Target feed query execution is under 50ms (PRD Section 16.1)
  // End-to-end endpoint p95 target for uncached database reads: under 1000ms
  'http_req_duration{endpoint:activity_feed}': ['p(95)<1000', 'p(99)<2000'],
  'http_req_failed_non_429': ['rate<0.001'],
  'checks': ['rate>0.999'],
};

export const MIXED_WORKLOAD_THRESHOLDS = {
  // Aggregate latency thresholds across operations
  'http_req_duration': ['p(95)<500', 'p(99)<1000'],

  // Granular operation thresholds
  'http_req_duration{endpoint:activity_feed}': ['p(95)<300', 'p(99)<600'],
  'http_req_duration{endpoint:roster}': ['p(95)<250', 'p(99)<500'],
  'http_req_duration{endpoint:calendar}': ['p(95)<350', 'p(99)<700'],
  'http_req_duration{endpoint:shift_create}': ['p(95)<600', 'p(99)<1200'],

  // Strict error rate
  'http_req_failed_non_429': ['rate<0.001'],
  'checks': ['rate>0.995'],
};
