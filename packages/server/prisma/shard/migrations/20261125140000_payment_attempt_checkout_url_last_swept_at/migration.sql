-- Enforce bounded lock timeout
SET lock_timeout = '3000ms';

-- AlterTable
ALTER TABLE "PaymentAttempt"
  ADD COLUMN IF NOT EXISTS "checkoutUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "lastSweptAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PaymentAttempt_lastSweptAt_idx" ON "PaymentAttempt"("lastSweptAt");
