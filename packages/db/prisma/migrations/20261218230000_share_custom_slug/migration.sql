ALTER TABLE "ShareLink"
  ADD COLUMN IF NOT EXISTS "customSlug" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "ShareLink_customSlug_key"
  ON "ShareLink"("customSlug");
