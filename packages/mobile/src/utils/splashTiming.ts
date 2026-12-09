/**
 * Rota Mobile, Branded Splash Timing Contract (BUG-051)
 *
 * Pure timing resolver shared between RotaSplash and regression tests.
 * - Standard: 900 ms minimum display, compressed intro finishing at 560 ms, 220 ms exit fade (1,120 ms total).
 * - Reduced motion: 500 ms minimum display with all branded elements immediately visible (opacity 1), 120 ms exit fade.
 */

export const ROTA_SPLASH_TIMING = {
  defaultMinDurationMs: 900,
  reducedMotionMinDurationMs: 500,
  exitFadeMs: 220,
  reducedMotionExitFadeMs: 120,
  intro: {
    logoDelayMs: 0,
    logoDurationMs: 380,
    wordDelayMs: 100,
    wordDurationMs: 320,
    tagDelayMs: 180,
    tagDurationMs: 320,
    footDelayMs: 260,
    footDurationMs: 300,
  },
} as const;

export function resolveRotaSplashTiming(options: {
  minDurationMs?: number;
  reducedMotion: boolean;
  animate?: boolean;
}) {
  const requestedMinMs = Math.max(
    0,
    options.minDurationMs ?? ROTA_SPLASH_TIMING.defaultMinDurationMs
  );
  const effectiveMinMs = options.reducedMotion
    ? Math.min(requestedMinMs, ROTA_SPLASH_TIMING.reducedMotionMinDurationMs)
    : requestedMinMs;
  const exitDurationMs = options.reducedMotion
    ? ROTA_SPLASH_TIMING.reducedMotionExitFadeMs
    : ROTA_SPLASH_TIMING.exitFadeMs;
  const isAnimated = (options.animate ?? true) && !options.reducedMotion;
  const introCompleteMs = isAnimated
    ? Math.max(
        ROTA_SPLASH_TIMING.intro.logoDelayMs + ROTA_SPLASH_TIMING.intro.logoDurationMs,
        ROTA_SPLASH_TIMING.intro.wordDelayMs + ROTA_SPLASH_TIMING.intro.wordDurationMs,
        ROTA_SPLASH_TIMING.intro.tagDelayMs + ROTA_SPLASH_TIMING.intro.tagDurationMs,
        ROTA_SPLASH_TIMING.intro.footDelayMs + ROTA_SPLASH_TIMING.intro.footDurationMs
      )
    : 0;

  return {
    effectiveMinMs,
    exitDurationMs,
    isAnimated,
    introCompleteMs,
    holdDurationMs: Math.max(0, effectiveMinMs - introCompleteMs),
    totalMinDurationMs: effectiveMinMs + exitDurationMs,
  };
}
