import { adminRoutes } from "@/server/http/routes/admin";
import { authRoutes } from "@/server/http/routes/auth";
import { desktopRoutes } from "@/server/http/routes/desktop";
import { filesRoutes } from "@/server/http/routes/files";
import { healthRoutes } from "@/server/http/routes/health";
import { lockedRoutes } from "@/server/http/routes/locked";
import { mediaStreamRoutes } from "@/server/http/routes/media-stream";
import { mcpRoutes } from "@/server/http/routes/mcp";
import { publicShareRoutes } from "@/server/http/routes/public-shares";
import { publicUploadRoutes } from "@/server/http/routes/public-uploads";
import { searchRoutes } from "@/server/http/routes/search";
import { shareRoutes } from "@/server/http/routes/shares";
import { syncRoutes } from "@/server/http/routes/sync";
import { uploadRoutes } from "@/server/http/routes/uploads";
import { viewRoutes } from "@/server/http/routes/views";
import { webdavRoutes } from "@/server/http/routes/webdav";
import { createApp } from "@/server/http/core";

const app = createApp()
  .route("/", healthRoutes)
  .route("/", authRoutes)
  .route("/", desktopRoutes)
  .route("/", filesRoutes)
  .route("/", mediaStreamRoutes)
  .route("/", uploadRoutes)
  .route("/", shareRoutes)
  .route("/", publicShareRoutes)
  .route("/", publicUploadRoutes)
  .route("/", searchRoutes)
  .route("/", lockedRoutes)
  .route("/", syncRoutes)
  .route("/", adminRoutes)
  .route("/", mcpRoutes)
  .route("/", viewRoutes)
  .route("/", webdavRoutes);

export type AppType = typeof app;
export { app };
