/**
 * Shared predicate for identifying real authorization teardown signals.
 *
 * Dirty-form guards may bypass only on a confirmed 401/403 (or equivalent
 * UNAUTHORIZED/FORBIDDEN code). Network failures, validation errors and other
 * generic query errors must not silently discard unsaved form data.
 */
export function isAuthorizationTeardownError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const candidate = error as { status?: unknown; code?: unknown };
  return (
    candidate.status === 401 ||
    candidate.status === 403 ||
    candidate.code === 'UNAUTHORIZED' ||
    candidate.code === 'FORBIDDEN'
  );
}
