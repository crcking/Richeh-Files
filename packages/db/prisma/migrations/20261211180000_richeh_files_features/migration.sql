-- Richeh Files: disable upstream update checks by default, add per-folder password lock, and add Direct Share mode.

ALTER TABLE "SystemSettings"
  ALTER COLUMN "updateCheckEnabled" SET DEFAULT false;

ALTER TABLE "Folder"
  ADD COLUMN "passwordHash" TEXT;

ALTER TABLE "ShareLink"
  ADD COLUMN "directMode" TEXT NOT NULL DEFAULT 'page';

CREATE TABLE "SessionFolderUnlock" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "folderId" TEXT NOT NULL,
  "unlockedUntil" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "SessionFolderUnlock_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SessionFolderUnlock_sessionId_folderId_key"
  ON "SessionFolderUnlock"("sessionId", "folderId");

CREATE INDEX "SessionFolderUnlock_unlockedUntil_idx"
  ON "SessionFolderUnlock"("unlockedUntil");

ALTER TABLE "SessionFolderUnlock"
  ADD CONSTRAINT "SessionFolderUnlock_sessionId_fkey"
  FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SessionFolderUnlock"
  ADD CONSTRAINT "SessionFolderUnlock_folderId_fkey"
  FOREIGN KEY ("folderId") REFERENCES "Folder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
