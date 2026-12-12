/**
 * Pure policy logic for bounded screen-focus & reconnect refetches (P1-4).
 * Kept free of React Native / Navigation imports so it executes cleanly in Vitest.
 */

export interface FocusRefetchDecisionInput {
  enabled: boolean;
  isFocused: boolean;
  wasFocused: boolean;
  isOffline: boolean;
  wasOffline: boolean;
  nowMs: number;
  lastRunAtMs: number;
  cooldownMs: number;
}

/**
 * Determines whether an automatic focus-entry or offline->online recovery refetch
 * should execute while honoring cooldown and offline guards.
 */
export function shouldTriggerFocusRefetch(input: FocusRefetchDecisionInput): boolean {
  if (!input.enabled || input.isOffline || !input.isFocused) {
    return false;
  }

  const enteredFocus = !input.wasFocused;
  const reconnectedWhileFocused = input.wasOffline && !input.isOffline;

  if (!enteredFocus && !reconnectedWhileFocused) {
    return false;
  }

  return input.nowMs - input.lastRunAtMs >= input.cooldownMs;
}
