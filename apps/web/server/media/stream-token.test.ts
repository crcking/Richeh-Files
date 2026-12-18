import { describe, expect, it } from "vite-plus/test";

import {
  createMediaStreamToken,
  resolveStreamFileName,
  verifyMediaStreamToken,
} from "@/server/media/stream-token";

describe("media stream tokens", () => {
  it("creates and verifies a valid token for normal and locked files", () => {
    const now = 1_750_000_000;
    const normal = createMediaStreamToken({
      fileId: "file-1",
      ownerUserId: "user-1",
      storageRevision: 3,
      locked: false,
      nowSeconds: now,
    });
    expect(verifyMediaStreamToken(normal, now + 60)).toEqual({
      f: "file-1",
      u: "user-1",
      r: 3,
      exp: now + 6 * 60 * 60,
    });

    const locked = createMediaStreamToken({
      fileId: "file-2",
      ownerUserId: "user-1",
      storageRevision: 0,
      locked: true,
      nowSeconds: now,
    });
    expect(verifyMediaStreamToken(locked, now + 15 * 60)).not.toBeNull();
    expect(verifyMediaStreamToken(locked, now + 15 * 60 + 1)).toBeNull();
  });

  it("rejects tampered, malformed, or expired tokens", () => {
    const now = 1_750_000_000;
    const token = createMediaStreamToken({
      fileId: "file-1",
      ownerUserId: "user-1",
      storageRevision: 1,
      nowSeconds: now,
    });
    const [payload, sig] = token.split(".");
    const flipped =
      sig!.slice(0, -1) + (sig!.endsWith("a") ? "b" : "a");

    expect(verifyMediaStreamToken(`${payload}.${flipped}`, now)).toBeNull();
    expect(verifyMediaStreamToken("not-a-token", now)).toBeNull();
    expect(verifyMediaStreamToken("", now)).toBeNull();
    expect(
      verifyMediaStreamToken(token, now + 6 * 60 * 60 + 10),
    ).toBeNull();
  });

  it("resolves stream filenames with .mp4 when a preview copy is ready", () => {
    expect(resolveStreamFileName("movie.mkv", true)).toBe("movie.mp4");
    expect(resolveStreamFileName("movie.mkv", false)).toBe("movie.mkv");
    expect(resolveStreamFileName("clip.MOV", false)).toBe("clip.mov");
    expect(resolveStreamFileName("HH14.MP4", false)).toBe("HH14.mp4");
  });
});
