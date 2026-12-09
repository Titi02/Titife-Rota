-- AlterTable
ALTER TABLE "MagicLinkToken" RENAME TO "EmailVerificationToken";

-- RenamePrimaryKey
ALTER TABLE "EmailVerificationToken" RENAME CONSTRAINT "MagicLinkToken_pkey" TO "EmailVerificationToken_pkey";

-- RenameIndexes
ALTER INDEX "MagicLinkToken_tokenHash_key" RENAME TO "EmailVerificationToken_tokenHash_key";
ALTER INDEX "MagicLinkToken_email_createdAt_idx" RENAME TO "EmailVerificationToken_email_createdAt_idx";
