-- Enforce bounded lock timeout
SET lock_timeout = '3000ms';

-- CreateTable
CREATE TABLE IF NOT EXISTS "ProviderTransactionClaim" (
    "providerTransactionId" TEXT NOT NULL,
    "paymentAttemptId" TEXT NOT NULL,
    "shardIndex" INTEGER NOT NULL,
    "teamId" TEXT NOT NULL,
    "claimedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMPTZ(3),
    "resolution" TEXT,

    CONSTRAINT "ProviderTransactionClaim_pkey" PRIMARY KEY ("providerTransactionId"),
    CONSTRAINT "ProviderTransactionClaim_shardIndex_check" CHECK ("shardIndex" IN (0, 1))
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProviderTransactionClaim_paymentAttemptId_idx" ON "ProviderTransactionClaim"("paymentAttemptId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProviderTransactionClaim_teamId_idx" ON "ProviderTransactionClaim"("teamId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ProviderTransactionClaim_claimedAt_idx" ON "ProviderTransactionClaim"("claimedAt");
