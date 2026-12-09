-- Add profile-completion marker to Directory users.
-- Additive and non-destructive. Existing users (email/password and Google) are
-- backfilled as profile-complete so no existing account is re-gated. New Google
-- accounts are created with profileCompletedAt = NULL and must complete their
-- profile; new email/password accounts are created profile-complete.

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "profileCompletedAt" TIMESTAMPTZ(3);

-- Backfill every pre-existing user as profile-complete (column is brand new, so
-- all current rows are NULL before this update). "createdAt" is used purely as a
-- deterministic marker timestamp; no displayName value is modified.
UPDATE "User" SET "profileCompletedAt" = "createdAt" WHERE "profileCompletedAt" IS NULL;
