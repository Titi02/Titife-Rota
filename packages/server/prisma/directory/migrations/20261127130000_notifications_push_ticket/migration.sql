-- AlterTable
ALTER TABLE "Device" ADD COLUMN "sessionId" TEXT;

-- CreateTable
CREATE TABLE "PushTicket" (
    "id" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "notificationLogId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "shardIndex" SMALLINT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "expoPushToken" TEXT NOT NULL,
    "sessionId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimGeneration" INTEGER NOT NULL DEFAULT 0,
    "nextCheckAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedBy" VARCHAR(64),
    "leaseExpiresAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushTicket_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PushTicket_ticketId_key" UNIQUE ("ticketId"),
    CONSTRAINT "PushTicket_shardIndex_check" CHECK ("shardIndex" IN (0, 1)),
    CONSTRAINT "PushTicket_status_check" CHECK ("status" IN ('PENDING', 'PROCESSING', 'OK', 'ERROR', 'EXPIRED_UNCHECKED')),
    CONSTRAINT "PushTicket_attempts_check" CHECK ("attempts" >= 0 AND "attempts" <= 3),
    CONSTRAINT "PushTicket_claim_lease_check" CHECK (
        ("status" = 'PROCESSING' AND "claimedBy" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL) OR
        ("status" != 'PROCESSING' AND "claimedBy" IS NULL AND "leaseExpiresAt" IS NULL)
    ),
    CONSTRAINT "PushTicket_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "PushTicket_status_nextCheckAt_idx" ON "PushTicket"("status", "nextCheckAt");
CREATE INDEX "PushTicket_userId_deviceId_idx" ON "PushTicket"("userId", "deviceId");
CREATE INDEX "PushTicket_createdAt_idx" ON "PushTicket"("createdAt");
CREATE INDEX "PushTicket_leaseExpiresAt_idx" ON "PushTicket"("leaseExpiresAt");
CREATE INDEX "Device_userId_sessionId_idx" ON "Device"("userId", "sessionId");
