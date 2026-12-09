-- Enforce bounded lock timeout
SET lock_timeout = '3000ms';

-- AlterTable ProviderTransactionClaim
ALTER TABLE "ProviderTransactionClaim"
  ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'flutterwave';

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ProviderTransactionClaim_provider_check'
  ) THEN
    ALTER TABLE "ProviderTransactionClaim"
      ADD CONSTRAINT "ProviderTransactionClaim_provider_check" CHECK ("provider" IN ('paystack', 'flutterwave'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "ProviderTransactionClaim_provider_idx" ON "ProviderTransactionClaim"("provider");

-- Enforce provider check constraint on WebhookEvent
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'WebhookEvent_provider_check'
  ) THEN
    ALTER TABLE "WebhookEvent"
      ADD CONSTRAINT "WebhookEvent_provider_check" CHECK ("provider" IN ('paystack', 'flutterwave'));
  END IF;
END $$;
