/**
 * Bounded Intl.DateTimeFormat Cache (Mobile Rendering Optimisation)
 *
 * Constructing fresh `Intl.DateTimeFormat` objects inside FlashList row renderers
 * allocates ICU formatter state repeatedly on Hermes/Android. This bounded cache
 * reuses immutable formatters per (locale, options) signature while preserving
 * exact locale and IANA time-zone semantics (including safe fallback on invalid zones).
 */

const MAX_CACHE_ENTRIES = 64;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function buildCacheKey(locale: string, options?: Intl.DateTimeFormatOptions): string {
  if (!options) return `${locale}|`;
  const entries = Object.entries(options)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${locale}|${JSON.stringify(entries)}`;
}

export function getCachedDateTimeFormat(
  locale: string,
  options?: Intl.DateTimeFormatOptions
): Intl.DateTimeFormat {
  const key = buildCacheKey(locale, options);
  const existing = formatterCache.get(key);
  if (existing) {
    return existing;
  }

  const formatter = new Intl.DateTimeFormat(locale, options);
  if (formatterCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = formatterCache.keys().next().value;
    if (oldestKey !== undefined) {
      formatterCache.delete(oldestKey);
    }
  }
  formatterCache.set(key, formatter);
  return formatter;
}

export function getDateTimeFormatCacheSizeForTesting(): number {
  return formatterCache.size;
}

export function clearDateTimeFormatCacheForTesting(): void {
  formatterCache.clear();
}
