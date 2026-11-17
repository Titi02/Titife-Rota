-- AlterEnum
ALTER TYPE "PaymentStatus" ADD VALUE 'HELD_FOR_RECONCILIATION';

-- AlterTable
ALTER TABLE "PaymentAttempt" ADD COLUMN "appliedCreditCents" INTEGER NOT NULL DEFAULT 0;

