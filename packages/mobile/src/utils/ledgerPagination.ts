/**
 * Pure Billing Ledger Pagination Helpers (P2-2)
 *
 * Kept free of React Native imports so Vitest can verify multi-page merging,
 * chronological ordering, deduplication, cursor progression, and team isolation
 * directly without RN Flow syntax incompatibilities.
 */

import type { LedgerEntryDto, LedgerHistoryResponseDto } from '../services/billingApi';

export const BILLING_LEDGER_PAGE_SIZE = 50;

export interface MergedLedgerState {
  entries: LedgerEntryDto[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * Extracts the next cursor for TanStack Query `useInfiniteQuery`.
 * Returns `undefined` when no additional pages exist so `hasNextPage` becomes false.
 */
export function getNextLedgerPageParam(
  lastPage: LedgerHistoryResponseDto | undefined | null
): string | undefined {
  if (!lastPage || !lastPage.nextCursor || lastPage.nextCursor.trim() === '') {
    return undefined;
  }
  return lastPage.nextCursor;
}

/**
 * Merges paginated ledger pages in server chronological order (newest `seq` first),
 * deduplicating entries by `id` (falling back to `seq`) to prevent duplicates when
 * new ledger entries are appended between page fetches.
 */
export function mergeLedgerPages(
  pages: ReadonlyArray<LedgerHistoryResponseDto | undefined | null> | undefined | null
): MergedLedgerState {
  if (!pages || pages.length === 0) {
    return { entries: [], nextCursor: null, hasMore: false };
  }

  const seenIds = new Set<string>();
  const seenSeqs = new Set<string>();
  const merged: LedgerEntryDto[] = [];
  let lastValidPage: LedgerHistoryResponseDto | null = null;

  for (const page of pages) {
    if (!page || !Array.isArray(page.entries)) continue;
    lastValidPage = page;
    for (const entry of page.entries) {
      if (!entry) continue;
      if (entry.id && seenIds.has(entry.id)) continue;
      if (entry.seq && seenSeqs.has(entry.seq)) continue;
      if (entry.id) seenIds.add(entry.id);
      if (entry.seq) seenSeqs.add(entry.seq);
      merged.push(entry);
    }
  }

  const nextCursor = lastValidPage?.nextCursor ?? null;
  return {
    entries: merged,
    nextCursor,
    hasMore: Boolean(nextCursor && nextCursor.trim() !== ''),
  };
}
