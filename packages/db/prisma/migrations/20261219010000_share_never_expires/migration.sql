-- Allow permanent share links that never expire until manually revoked or deleted
ALTER TABLE "ShareLink" ALTER COLUMN "expiresAt" DROP NOT NULL;
