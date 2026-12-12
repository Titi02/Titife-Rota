/**
 * Mobile Payment Remediation Behavioral Regression Suite (P2-2 & P2-7)
 *
 * Scope note: These tests verify pure TypeScript behavioral logic (ledger
 * pagination merging, deduplication, cursor progression, team isolation,
 * query-key scoping, and entitlement state normalization) under Vitest without
 * React Native rendering. Rendered mobile UI verification remains covered by
 * physical-device testing.
 */

import { describe, it, expect } from 'vitest';
import {
  BILLING_LEDGER_PAGE_SIZE,
  getNextLedgerPageParam,
  mergeLedgerPages,
} from '../utils/ledgerPagination';
import {
  billingQueryKeys,
  type LedgerEntryDto,
  type LedgerHistoryResponseDto,
} from '../services/billingApi';
import {
  accessStateToBannerStatus,
  normalizeTeamAccessState,
} from '../utils/roles';

function makeEntry(seq: number, overrides: Partial<LedgerEntryDto> = {}): LedgerEntryDto {
  return {
    id: `led-${seq}`,
    seq: String(seq),
    kind: seq % 2 === 0 ? 'PAYMENT' : 'CHARGE',
    amountCents: 2000,
    creditDeltaCents: 0,
    planTier: 'STARTER',
    extraSeats: 0,
    effectiveAt: '2026-12-10T00:00:00.000Z',
    createdAt: '2026-12-10T00:00:00.000Z',
    reversesEntryId: null,
    ...overrides,
  };
}

describe('P2-2: Mobile Billing Ledger Pagination', () => {
  it('merges pages beyond 50 entries in chronological order and tracks nextCursor accurately', () => {
    const page1Entries = Array.from({ length: BILLING_LEDGER_PAGE_SIZE }, (_, i) =>
      makeEntry(100 - i)
    );
    const page2Entries = Array.from({ length: 25 }, (_, i) => makeEntry(50 - i));

    const page1: LedgerHistoryResponseDto = {
      entries: page1Entries,
      nextCursor: '51',
    };
    const page2: LedgerHistoryResponseDto = {
      entries: page2Entries,
      nextCursor: null,
    };

    expect(getNextLedgerPageParam(page1)).toBe('51');
    expect(getNextLedgerPageParam(page2)).toBeUndefined();

    const merged = mergeLedgerPages([page1, page2]);
    expect(merged.entries).toHaveLength(75);
    expect(merged.entries[0].seq).toBe('100');
    expect(merged.entries[49].seq).toBe('51');
    expect(merged.entries[50].seq).toBe('50');
    expect(merged.entries[74].seq).toBe('26');
    expect(merged.hasMore).toBe(false);
    expect(merged.nextCursor).toBeNull();
  });

  it('deduplicates overlapping entries by id and seq across page fetches', () => {
    const page1: LedgerHistoryResponseDto = {
      entries: [makeEntry(10), makeEntry(9), makeEntry(8)],
      nextCursor: '8',
    };
    // Simulate concurrent insert shifting overlap on page 2
    const page2: LedgerHistoryResponseDto = {
      entries: [
        makeEntry(8), // duplicate id & seq
        makeEntry(7, { id: 'led-7-alias', seq: '8' }), // duplicate seq with different id
        makeEntry(7),
        makeEntry(6),
      ],
      nextCursor: '6',
    };

    const merged = mergeLedgerPages([page1, page2]);
    expect(merged.entries.map((e) => e.seq)).toEqual(['10', '9', '8', '7', '6']);
    expect(merged.hasMore).toBe(true);
    expect(merged.nextCursor).toBe('6');
  });

  it('handles empty or undefined page arrays safely', () => {
    expect(mergeLedgerPages(undefined)).toEqual({
      entries: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(mergeLedgerPages([{ entries: [], nextCursor: null }])).toEqual({
      entries: [],
      nextCursor: null,
      hasMore: false,
    });
    expect(getNextLedgerPageParam({ entries: [], nextCursor: '' })).toBeUndefined();
  });

  it('isolates ledger pagination cache keys per team so team switching resets history', () => {
    const keyTeamA = billingQueryKeys.ledger('team-alpha');
    const keyTeamB = billingQueryKeys.ledger('team-beta');
    expect(keyTeamA).not.toEqual(keyTeamB);
    expect(keyTeamA).toContain('team-alpha');
    expect(keyTeamB).toContain('team-beta');
  });
});

describe('P2-7: Entitlement Synchronization State Normalization', () => {
  it('maps authoritative subscription statuses to consistent banner and access states', () => {
    expect(normalizeTeamAccessState('ACTIVE')).toBe('ACTIVE');
    expect(normalizeTeamAccessState('PAST_DUE')).toBe('GRACE');
    expect(normalizeTeamAccessState('CANCELED')).toBe('RESTRICTED');
    expect(normalizeTeamAccessState('NO_SUBSCRIPTION')).toBe('NO_SUBSCRIPTION');

    expect(accessStateToBannerStatus('ACTIVE')).toBe('active');
    expect(accessStateToBannerStatus('PAST_DUE')).toBe('grace');
    expect(accessStateToBannerStatus('RESTRICTED')).toBe('restricted');
    expect(accessStateToBannerStatus('NO_SUBSCRIPTION')).toBe('no_subscription');
  });
});
