import { Hono } from "hono";

import { prismaFilesRepository } from "@/server/files/repository";
import {
  createMediaErrorResponse,
  MediaContentError,
} from "@/server/media/content-response";
import { createInlineContentResponse } from "@/server/media/derivative-content-response";
import { verifyMediaStreamToken } from "@/server/media/stream-token";
import {
  createStorageEntityUnavailableResponse,
  StorageEntityUnavailableError,
} from "@/server/storage-read-guard";

/**
 * Serves private audio/video streams (GET and HEAD) authenticated by a signed,
 * time-limited HMAC query token so AirPlay / Apple TV devices without browser
 * session cookies can stream and seek smoothly.
 */
export const mediaStreamRoutes = new Hono().on(
  ["GET", "HEAD"],
  "/api/media/stream/:fileId/:filename",
  async (c) => {
    const fileId = c.req.param("fileId");
    const payload = verifyMediaStreamToken(c.req.query("pt"));
    if (!payload || payload.f !== fileId) {
      return Response.json(
        { error: "Unauthorized media stream token." },
        { status: 401, headers: { "cache-control": "no-store" } },
      );
    }

    const file = await prismaFilesRepository.findFileById(fileId);
    if (
      !file ||
      file.deletedAt ||
      file.ownerUserId !== payload.u ||
      (file.storageRevision ?? 0) !== payload.r ||
      (file.viewerKind !== "video" && file.viewerKind !== "audio")
    ) {
      return Response.json(
        { error: "Media stream unavailable." },
        { status: 404, headers: { "cache-control": "no-store" } },
      );
    }

    try {
      const response = await createInlineContentResponse({
        request: c.req.raw,
        file,
        openEndedRangeBytes: null,
      });
      const headers = new Headers(response.headers);
      // Apple TV AirPlay refuses handoff or fails mid-seek if no-store is set,
      // and strict tvOS AVPlayer receivers prefer no Content-Disposition header
      // on inline streams. Keep strictly private on the short-lived HMAC URL.
      headers.delete("content-disposition");
      headers.set("cache-control", "private, max-age=60");
      headers.set("x-accel-buffering", "no");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } catch (error) {
      if (error instanceof StorageEntityUnavailableError) {
        return createStorageEntityUnavailableResponse(error);
      }
      if (error instanceof MediaContentError) {
        return createMediaErrorResponse(error);
      }
      return Response.json(
        { error: "Media stream unavailable." },
        { status: 404, headers: { "cache-control": "no-store" } },
      );
    }
  },
);
