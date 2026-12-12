/**
 * Rota Mobile — Pure TypeScript Toast Configuration
 *
 * Shared semantic notification durations and helpers kept independent of
 * React Native UI primitives so unit tests and stores can import them cleanly.
 */

export type ToastType = 'success' | 'info' | 'warning' | 'error';

export const TOAST_DEFAULT_DURATIONS_MS: Readonly<Record<ToastType, number>> = {
  success: 3000,
  info: 4000,
  warning: 5000,
  error: 6000,
} as const;

export function resolveToastDurationMs(type: ToastType, explicitDurationMs?: number): number {
  if (typeof explicitDurationMs === 'number' && Number.isFinite(explicitDurationMs) && explicitDurationMs > 0) {
    return explicitDurationMs;
  }
  return TOAST_DEFAULT_DURATIONS_MS[type];
}
