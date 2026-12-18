import type { ShareDirectMode, StoredShareLink } from "./types";
import type { ShareAccess, ShareSenderName } from "@staaash/db/client";

type ManagedShareStatus = "active" | "expired" | "revoked";

export type ManagedShareView = {
  id: string;
  shareUrl?: string;
  hasPassword: boolean;
  downloadDisabled: boolean;
  directMode: ShareDirectMode;
  brandName: string | null;
  customSlug: string | null;
  access: ShareAccess;
  uploadTitle: string | null;
  uploadNote: string | null;
  senderName: ShareSenderName;
  uploadLimitBytes: number | null;
  receivedFiles: number;
  receivedBytes: number;
  lastReceivedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
  status: ManagedShareStatus;
};

const getManagedShareStatus = (
  share: StoredShareLink,
  now: Date,
): ManagedShareStatus => {
  if (share.revokedAt) return "revoked";
  if (share.expiresAt && share.expiresAt.getTime() <= now.getTime())
    return "expired";
  return "active";
};

export const toManagedShareView = (
  share: StoredShareLink,
  shareUrl?: string,
  now = new Date(),
): ManagedShareView => ({
  id: share.id,
  ...(shareUrl ? { shareUrl } : {}),
  hasPassword: Boolean(share.passwordHash),
  downloadDisabled: share.downloadDisabled,
  directMode: share.directMode ?? "page",
  brandName: share.brandName ?? null,
  customSlug: share.customSlug ?? null,
  access: share.access,
  uploadTitle: share.uploadTitle,
  uploadNote: share.uploadNote,
  senderName: share.senderName,
  uploadLimitBytes:
    share.uploadLimitBytes === null ? null : Number(share.uploadLimitBytes),
  receivedFiles: share.receivedFiles,
  receivedBytes: Number(share.receivedBytes),
  lastReceivedAt: share.lastReceivedAt?.toISOString() ?? null,
  expiresAt: share.expiresAt?.toISOString() ?? null,
  revokedAt: share.revokedAt?.toISOString() ?? null,
  status: getManagedShareStatus(share, now),
});
