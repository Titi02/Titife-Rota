-- Enforce bounded lock timeout
SET lock_timeout = '3000ms';

-- AlterTable PaymentAttempt
ALTER TABLE "PaymentAttempt"
  ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'flutterwave';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'PaymentAttempt_provider_check'
  ) THEN
    ALTER TABLE "PaymentAttempt"
      ADD CONSTRAINT "PaymentAttempt_provider_check" CHECK ("provider" IN ('paystack', 'flutterwave'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "PaymentAttempt_provider_idx" ON "PaymentAttempt"("provider");

-- AlterTable Subscription
ALTER TABLE "Subscription"
  ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'flutterwave';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'Subscription_provider_check'
  ) THEN
    ALTER TABLE "Subscription"
      ADD CONSTRAINT "Subscription_provider_check" CHECK ("provider" IN ('paystack', 'flutterwave'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "Subscription_provider_idx" ON "Subscription"("provider");
