-- Additive performance indexes verified by EXPLAIN (ANALYZE, BUFFERS) in ROTA_PERFORMANCE_LATENCY_AUDIT.md.
-- Strictly non-destructive (CREATE INDEX IF NOT EXISTS); preserves all existing rows and triggers.

-- 1. Partial index for active (non-deleted) shift calendar window queries (FR-049)
CREATE INDEX IF NOT EXISTS "Shift_active_teamId_startsAt_endsAt_idx"
  ON "Shift" ("teamId", "startsAt", "endsAt")
  WHERE "deletedAt" IS NULL;

-- 2. Active swap lookup per shift batch in ShiftService.fetchActiveSwapStatusMap
CREATE INDEX IF NOT EXISTS "SwapRequest_teamId_shiftId_status_idx"
  ON "SwapRequest" ("teamId", "shiftId", "status");

-- 3. Active swap listing ordered by createdAt DESC (eliminates in-memory Sort node)
CREATE INDEX IF NOT EXISTS "SwapRequest_teamId_status_createdAt_idx"
  ON "SwapRequest" ("teamId", "status", "createdAt" DESC);

-- 4. Active pending payment check per team in BillingService.checkActivePendingPayment
CREATE INDEX IF NOT EXISTS "PaymentAttempt_teamId_status_createdAt_idx"
  ON "PaymentAttempt" ("teamId", "status", "createdAt" DESC);

-- 5. Active non-expired pending invite seat reservation lookup
CREATE INDEX IF NOT EXISTS "Invite_teamId_status_expiresAt_idx"
  ON "Invite" ("teamId", "status", "expiresAt");
