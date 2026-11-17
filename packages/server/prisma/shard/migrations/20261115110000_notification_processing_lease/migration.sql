-- Rota Dual-Shard Database Migration: Notification Processing Leases (Option A)
-- Authority: docs/Rota_PRD_Revised_Build_Ready (1).md Section 5.8 & Section 6.4 (Send Decision)
-- Targets: Shard Databases (Shard 0 & Shard 1)
--
-- NOTE: This migration is prepared but UNAPPLIED.
-- Do not run or deploy without explicit authorization.

-- 1. Enforce bounded lock timeout to prevent queueing behind concurrent transactions
SET lock_timeout = '3000ms';

-- 2. Safely add 'PROCESSING' to NotificationStatus enum
-- AlterEnum
ALTER TYPE "NotificationStatus" ADD VALUE IF NOT EXISTS 'PROCESSING';

-- 3. Add execution lease and ownership columns to NotificationLog
-- AlterTable
ALTER TABLE "NotificationLog"
  ADD COLUMN IF NOT EXISTS "claimedBy" VARCHAR(64),
  ADD COLUMN IF NOT EXISTS "leaseExpiresAt" TIMESTAMPTZ(3);

-- 4. Create composite index for atomic claiming and expired lease recovery sweeps
-- CreateIndex
CREATE INDEX IF NOT EXISTS "NotificationLog_status_leaseExpiresAt_idx"
  ON "NotificationLog"("status", "leaseExpiresAt");
