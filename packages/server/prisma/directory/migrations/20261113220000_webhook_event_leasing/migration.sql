-- AlterTable
ALTER TABLE "WebhookEvent" ADD COLUMN "claimedBy" VARCHAR(64),
ADD COLUMN "leaseExpiresAt" TIMESTAMPTZ(3),
ADD COLUMN "nextAttemptAt" TIMESTAMPTZ(3),
ADD COLUMN "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "WebhookEvent_status_nextAttemptAt_leaseExpiresAt_idx" ON "WebhookEvent"("status", "nextAttemptAt", "leaseExpiresAt");

