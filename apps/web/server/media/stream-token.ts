import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "@/lib/env";

const NORMAL_STREAM_TTL_SECONDS = 6 * 60 * 60;
const LOCKED_STREAM_TTL_SECONDS = 15 * 60;

export type MediaStreamTokenPayload = {
  f: string;
  u: string;
  r: number;
  exp: number;
};

let cachedSecret: Buffer | null = null;

const getStreamSecret = () => {
  if (!cachedSecret) {
    cachedSecret = createHmac("sha256", "richeh-media-stream-token-v1")
      .update(env.DATABASE_URL)
      .digest();
  }
  return cachedSecret;
};

const sign = (encodedPayload: string) =>
  createHmac("sha256", getStreamSecret())
    .update(encodedPayload)
    .digest("base64url");

export const createMediaStreamToken = ({
  fileId,
  ownerUserId,
  storageRevision,
  locked = false,
  nowSeconds = Math.floor(Date.now() / 1000),
}: {
  fileId: string;
  ownerUserId: string;
  storageRevision: number;
  locked?: boolean;
  nowSeconds?: number;
}) => {
  const ttl = locked ? LOCKED_STREAM_TTL_SECONDS : NORMAL_STREAM_TTL_SECONDS;
  const payload: MediaStreamTokenPayload = {
    f: fileId,
    u: ownerUserId,
    r: storageRevision,
    exp: nowSeconds + ttl,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    "base64url",
  );
  return `${encodedPayload}.${sign(encodedPayload)}`;
};

export const verifyMediaStreamToken = (
  token: string | undefined | null,
  nowSeconds = Math.floor(Date.now() / 1000),
): MediaStreamTokenPayload | null => {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) return null;
  const encodedPayload = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = sign(encodedPayload);
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8"),
    ) as Partial<MediaStreamTokenPayload>;
    if (
      typeof parsed.f !== "string" ||
      typeof parsed.u !== "string" ||
      typeof parsed.r !== "number" ||
      typeof parsed.exp !== "number" ||
      parsed.exp < nowSeconds
    ) {
      return null;
    }
    return {
      f: parsed.f,
      u: parsed.u,
      r: parsed.r,
      exp: parsed.exp,
    };
  } catch {
    return null;
  }
};

export const resolveStreamFileName = (
  fileName: string,
  hasReadyMp4Preview: boolean,
) => {
  const base = fileName.split(/[\\/]/).pop() || "media";
  if (hasReadyMp4Preview) {
    return base.replace(/\.[^.]+$/, "") + ".mp4";
  }
  return base.replace(/(\.[^.]+)$/, (ext) => ext.toLowerCase());
};
