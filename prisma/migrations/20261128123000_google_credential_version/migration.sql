-- Additive foundation for account credential generations.
-- No account is linked and no credential is revoked by this migration.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "credentialVersion" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "TvRefreshToken" ADD COLUMN IF NOT EXISTS "credentialVersion" INTEGER NOT NULL DEFAULT 0;
