-- 1. Required PostgreSQL extension for exclusion constraints
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('OWNER', 'MANAGER', 'STAFF');

-- CreateEnum
CREATE TYPE "InviteChannel" AS ENUM ('EMAIL', 'LINK');

-- CreateEnum
CREATE TYPE "InviteStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SwapStatus" AS ENUM ('PENDING_COLLEAGUE', 'PENDING_MANAGER', 'APPROVED', 'REJECTED', 'DECLINED', 'CANCELLED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ActivityType" AS ENUM ('SHIFT_CREATED', 'SHIFT_UPDATED', 'SHIFT_DELETED', 'SWAP_REQUESTED', 'SWAP_ACCEPTED', 'SWAP_DECLINED', 'SWAP_APPROVED', 'SWAP_REJECTED', 'SWAP_CANCELLED', 'SWAP_EXPIRED');

-- CreateEnum
CREATE TYPE "PlanTier" AS ENUM ('STARTER', 'TEAM', 'BUSINESS');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('NO_SUBSCRIPTION', 'ACTIVE', 'PAST_DUE', 'RESTRICTED', 'CANCELED');

-- CreateEnum
CREATE TYPE "PaymentPurpose" AS ENUM ('INITIAL_CHECKOUT', 'RENEWAL', 'PRORATION_CHARGE', 'RENEWAL_RETRY');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'ABANDONED', 'AMOUNT_MISMATCH');

-- CreateEnum
CREATE TYPE "LedgerKind" AS ENUM ('PERIOD_CHARGE', 'PRORATION_CHARGE', 'PRORATION_CREDIT', 'REFUND', 'ADJUSTMENT', 'PAYMENT_FAILED', 'PLAN_CHANGE_SCHEDULED', 'CANCEL_REQUESTED');

-- CreateEnum
CREATE TYPE "QuoteEffective" AS ENUM ('NOW', 'PERIOD_END');

-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('SHIFTS', 'SWAPS', 'BILLING');

-- CreateEnum
CREATE TYPE "NotificationStatus" AS ENUM ('PENDING', 'SCHEDULED', 'SENT', 'SKIPPED_PREFERENCE', 'SKIPPED_NO_DEVICE', 'SKIPPED_OBSOLETE', 'FAILED');

-- CreateEnum
CREATE TYPE "IdempotencyStatus" AS ENUM ('IN_PROGRESS', 'COMPLETED');

-- CreateTable
CREATE TABLE "Plan" (
    "tier" "PlanTier" NOT NULL,
    "name" TEXT NOT NULL,
    "monthlyCents" INTEGER NOT NULL,
    "includedSeats" INTEGER NOT NULL,
    "extraSeatCents" INTEGER,

    CONSTRAINT "Plan_pkey" PRIMARY KEY ("tier")
);

-- CreateTable
CREATE TABLE "Team" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "displayName" TEXT NOT NULL,
    "joinedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invite" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "channel" "InviteChannel" NOT NULL,
    "email" TEXT,
    "role" "Role" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "status" "InviteStatus" NOT NULL DEFAULT 'PENDING',
    "createdByUserId" TEXT NOT NULL,
    "acceptedByUserId" TEXT,
    "acceptedAt" TIMESTAMPTZ(3),
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "assigneeUserId" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "title" TEXT,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByUserId" TEXT NOT NULL,
    "updatedByUserId" TEXT NOT NULL,
    "deletedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityRecord" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "type" "ActivityType" NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorName" TEXT NOT NULL,
    "shiftId" TEXT,
    "swapRequestId" TEXT,
    "summary" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActivityRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SwapRequest" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "status" "SwapStatus" NOT NULL DEFAULT 'PENDING_COLLEAGUE',
    "requesterNote" TEXT,
    "decisionReason" TEXT,
    "cancelReason" TEXT,
    "decidedByUserId" TEXT,
    "targetRespondedAt" TIMESTAMPTZ(3),
    "decidedAt" TIMESTAMPTZ(3),
    "shiftStartsAt" TIMESTAMPTZ(3) NOT NULL,
    "shiftEndsAt" TIMESTAMPTZ(3) NOT NULL,
    "shiftTitle" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SwapRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Subscription" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'NO_SUBSCRIPTION',
    "planTier" "PlanTier",
    "extraSeats" INTEGER NOT NULL DEFAULT 0,
    "billingAnchorDay" INTEGER NOT NULL,
    "currentPeriodStart" TIMESTAMPTZ(3),
    "currentPeriodEnd" TIMESTAMPTZ(3),
    "cancelAtPeriodEnd" BOOLEAN NOT NULL DEFAULT false,
    "pendingPlanTier" "PlanTier",
    "pendingExtraSeats" INTEGER,
    "pendingEffectiveAt" TIMESTAMPTZ(3),
    "graceEndsAt" TIMESTAMPTZ(3),
    "providerCustomerCode" TEXT,
    "providerAuthorizationEnc" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Subscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillingQuote" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "fromPlanTier" "PlanTier",
    "fromExtraSeats" INTEGER NOT NULL,
    "toPlanTier" "PlanTier" NOT NULL,
    "toExtraSeats" INTEGER NOT NULL,
    "periodDays" INTEGER NOT NULL,
    "daysRemaining" INTEGER NOT NULL,
    "chargeNowCents" INTEGER NOT NULL,
    "creditCents" INTEGER NOT NULL,
    "nextRenewalCents" INTEGER NOT NULL,
    "effective" "QuoteEffective" NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "usedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillingQuote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "purpose" "PaymentPurpose" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "amountCents" INTEGER NOT NULL,
    "providerReference" TEXT NOT NULL,
    "providerTransactionId" TEXT,
    "providerAmountMinor" INTEGER,
    "providerCurrency" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "targetPlanTier" "PlanTier",
    "targetExtraSeats" INTEGER,
    "periodStart" TIMESTAMPTZ(3),
    "periodEnd" TIMESTAMPTZ(3),
    "quoteId" TEXT,
    "failureCode" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LedgerEntry" (
    "id" TEXT NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "teamId" TEXT NOT NULL,
    "subscriptionId" TEXT NOT NULL,
    "kind" "LedgerKind" NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "creditDeltaCents" INTEGER NOT NULL DEFAULT 0,
    "grossCents" INTEGER,
    "catalogCurrency" TEXT NOT NULL DEFAULT 'USD',
    "providerCurrency" TEXT,
    "providerAmountMinor" INTEGER,
    "planTier" "PlanTier",
    "extraSeats" INTEGER,
    "periodStart" TIMESTAMPTZ(3),
    "periodEnd" TIMESTAMPTZ(3),
    "effectiveAt" TIMESTAMPTZ(3) NOT NULL,
    "pendingPlanTier" "PlanTier",
    "pendingExtraSeats" INTEGER,
    "paymentAttemptId" TEXT,
    "sourceEventId" TEXT,
    "idempotencyKey" TEXT,
    "reversesEntryId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LedgerEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IdempotencyRecord" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "status" "IdempotencyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
    "responseStatus" INTEGER,
    "responseBody" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "IdempotencyRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationLog" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "recipientUserId" TEXT NOT NULL,
    "category" "NotificationCategory" NOT NULL,
    "type" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "dedupeKey" TEXT NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'PENDING',
    "scheduledFor" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expoTicketIds" TEXT[],
    "payload" JSONB NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Membership_teamId_userId_key" ON "Membership"("teamId", "userId");

-- CreateIndex
CREATE INDEX "Membership_userId_idx" ON "Membership"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "Invite_tokenHash_key" ON "Invite"("tokenHash");

-- CreateIndex
CREATE INDEX "Invite_teamId_status_idx" ON "Invite"("teamId", "status");

-- CreateIndex
CREATE INDEX "Shift_teamId_startsAt_idx" ON "Shift"("teamId", "startsAt");

-- CreateIndex
CREATE INDEX "Shift_teamId_assigneeUserId_startsAt_idx" ON "Shift"("teamId", "assigneeUserId", "startsAt");

-- CreateIndex
CREATE INDEX "activity_team_created_id_idx" ON "ActivityRecord"("teamId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "SwapRequest_teamId_status_idx" ON "SwapRequest"("teamId", "status");

-- CreateIndex
CREATE INDEX "SwapRequest_targetUserId_status_idx" ON "SwapRequest"("targetUserId", "status");

-- CreateIndex
CREATE INDEX "SwapRequest_requesterUserId_status_idx" ON "SwapRequest"("requesterUserId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Subscription_teamId_key" ON "Subscription"("teamId");

-- CreateIndex
CREATE INDEX "Subscription_status_currentPeriodEnd_idx" ON "Subscription"("status", "currentPeriodEnd");

-- CreateIndex
CREATE INDEX "Subscription_graceEndsAt_idx" ON "Subscription"("graceEndsAt");

-- CreateIndex
CREATE INDEX "BillingQuote_teamId_createdAt_idx" ON "BillingQuote"("teamId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_providerReference_key" ON "PaymentAttempt"("providerReference");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_teamId_idempotencyKey_key" ON "PaymentAttempt"("teamId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "PaymentAttempt_teamId_createdAt_idx" ON "PaymentAttempt"("teamId", "createdAt");

-- CreateIndex
CREATE INDEX "PaymentAttempt_status_createdAt_idx" ON "PaymentAttempt"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_seq_key" ON "LedgerEntry"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "LedgerEntry_sourceEventId_kind_key" ON "LedgerEntry"("sourceEventId", "kind");

-- CreateIndex
CREATE INDEX "LedgerEntry_teamId_seq_idx" ON "LedgerEntry"("teamId", "seq");

-- CreateIndex
CREATE INDEX "LedgerEntry_teamId_createdAt_idx" ON "LedgerEntry"("teamId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "IdempotencyRecord_teamId_userId_key_key" ON "IdempotencyRecord"("teamId", "userId", "key");

-- CreateIndex
CREATE INDEX "IdempotencyRecord_expiresAt_idx" ON "IdempotencyRecord"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationLog_dedupeKey_key" ON "NotificationLog"("dedupeKey");

-- CreateIndex
CREATE INDEX "NotificationLog_status_scheduledFor_idx" ON "NotificationLog"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "NotificationLog_recipientUserId_createdAt_idx" ON "NotificationLog"("recipientUserId", "createdAt");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invite" ADD CONSTRAINT "Invite_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityRecord" ADD CONSTRAINT "ActivityRecord_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SwapRequest" ADD CONSTRAINT "SwapRequest_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SwapRequest" ADD CONSTRAINT "SwapRequest_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "Shift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillingQuote" ADD CONSTRAINT "BillingQuote_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "Subscription"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LedgerEntry" ADD CONSTRAINT "LedgerEntry_paymentAttemptId_fkey" FOREIGN KEY ("paymentAttemptId") REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationLog" ADD CONSTRAINT "NotificationLog_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- PRD Section 11.3: Custom PostgreSQL Constraints & Triggers
-- 1. No overlapping live shifts for one assignee in one team
ALTER TABLE "Shift" ADD CONSTRAINT shift_no_overlap
  EXCLUDE USING gist (
    "teamId" WITH =, "assigneeUserId" WITH =,
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  ) WHERE ("deletedAt" IS NULL);

-- 2. Time and size checks
ALTER TABLE "Shift" ADD CONSTRAINT shift_time_order CHECK ("endsAt" > "startsAt");
ALTER TABLE "Shift" ADD CONSTRAINT shift_max_24h CHECK ("endsAt" - "startsAt" <= interval '24 hours');
ALTER TABLE "Subscription" ADD CONSTRAINT extra_seats_nonneg CHECK ("extraSeats" >= 0);
ALTER TABLE "Invite" ADD CONSTRAINT invite_role_not_owner CHECK ("role" IN ('MANAGER', 'STAFF'));

-- 3. One active swap per shift (duplicate prevention)
CREATE UNIQUE INDEX swap_one_active_per_shift ON "SwapRequest" ("shiftId")
  WHERE "status" IN ('PENDING_COLLEAGUE', 'PENDING_MANAGER');

-- 4. Exactly one Owner per team
CREATE UNIQUE INDEX membership_one_owner ON "Membership" ("teamId") WHERE "role" = 'OWNER';

-- 5. Immutable ledger trigger
CREATE OR REPLACE FUNCTION ledger_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'LedgerEntry is append-only';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_no_update_delete BEFORE UPDATE OR DELETE ON "LedgerEntry"
  FOR EACH ROW EXECUTE FUNCTION ledger_block_mutation();

CREATE TRIGGER ledger_no_truncate BEFORE TRUNCATE ON "LedgerEntry"
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_block_mutation();
