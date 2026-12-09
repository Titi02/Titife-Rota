BEGIN;

-- 1. Invalidate all legacy unexpired verification and password reset tokens
UPDATE "EmailVerificationToken" 
  SET "expiresAt" = NOW() 
  WHERE "usedAt" IS NULL AND "expiresAt" > NOW();

UPDATE "PasswordResetToken" 
  SET "expiresAt" = NOW() 
  WHERE "usedAt" IS NULL AND "expiresAt" > NOW();

-- 2. Add columns to EmailVerificationToken
ALTER TABLE "EmailVerificationToken" 
  ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0;

-- 3. Add columns to PasswordResetToken
ALTER TABLE "PasswordResetToken" 
  ADD COLUMN IF NOT EXISTS "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "purpose" VARCHAR(32) NOT NULL DEFAULT 'OTP_CHALLENGE';

-- 4. Enforce attempt bounds and purpose domain check constraints
ALTER TABLE "EmailVerificationToken" 
  ADD CONSTRAINT "chk_email_verification_attempts" 
  CHECK ("attempts" >= 0 AND "attempts" <= 5);

ALTER TABLE "PasswordResetToken" 
  ADD CONSTRAINT "chk_password_reset_attempts" 
  CHECK ("attempts" >= 0 AND "attempts" <= 5),
  ADD CONSTRAINT "chk_password_reset_purpose" 
  CHECK ("purpose" IN ('OTP_CHALLENGE', 'RESET_GRANT'));

-- 5. Add optimized composite active-lookup indexes matching Prisma custom names
CREATE INDEX IF NOT EXISTS "idx_email_verification_active" 
  ON "EmailVerificationToken" ("email", "expiresAt", "usedAt");

CREATE INDEX IF NOT EXISTS "idx_password_reset_active" 
  ON "PasswordResetToken" ("userId", "purpose", "expiresAt", "usedAt");

COMMIT;
