-- Richeh Files: default timezone Asia/Beirut, disable preview generation on upload, and default OCR off.

ALTER TABLE "SystemSettings"
  ALTER COLUMN "timeZone" SET DEFAULT 'Asia/Beirut',
  ALTER COLUMN "mediaPreviewGenerateOnUpload" SET DEFAULT false,
  ALTER COLUMN "ocrMode" SET DEFAULT 'off';
