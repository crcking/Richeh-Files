import { getPrisma } from "@staaash/db/client";
import { z } from "zod";

import { authCrypto } from "@/server/auth/crypto";
import { claimTry, clearTries, readRetryAt } from "@/server/auth/wrong-tries";

/** How long a per-folder password unlock stays open in one browser session. */
export const FOLDER_UNLOCK_MS = 30 * 60_000;

const folderPasswordSchema = z
  .string()
  .trim()
  .min(4, "Use at least 4 characters.")
  .max(256, "Password is too long.");

const folderLockErrors = {
  FOLDER_NOT_FOUND: [404, "Folder not found."],
  FOLDER_LOCK_NOT_ALLOWED: [409, "This folder cannot be locked with a password."],
  FOLDER_PASSWORD_LOCKED: [423, "This folder is locked with a password."],
  FOLDER_PASSWORD_REQUIRED: [400, "Enter the current folder password."],
  FOLDER_PASSWORD_WRONG: [401, "That password is wrong."],
  FOLDER_NOT_LOCKED: [409, "This folder is not locked with a password."],
} as const satisfies Record<string, readonly [number, string]>;

export class FolderLockError extends Error {
  readonly status: number;

  constructor(
    readonly code: keyof typeof folderLockErrors,
    readonly details?: Record<string, unknown>,
  ) {
    super(folderLockErrors[code][1]);
    this.status = folderLockErrors[code][0];
  }
}

const tryKey = (userId: string, folderId: string) =>
  `folder-lock:${userId}:${folderId}`;

/**
 * Walks up the folder hierarchy from `folderId` to root and returns all
 * non-deleted ancestor folders (including itself) that have a password set,
 * ordered from closest ancestor to farthest.
 */
export async function findPasswordProtectedAncestors(
  folderId: string,
  ownerUserId: string,
): Promise<Array<{ id: string; name: string }>> {
  const prisma = getPrisma();
  const protectedAncestors: Array<{ id: string; name: string }> = [];
  const visited = new Set<string>();
  let currentId: string | null = folderId;

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const row: {
      id: string;
      name: string;
      parentId: string | null;
      passwordHash: string | null;
      deletedAt: Date | null;
    } | null = await prisma.folder.findFirst({
      where: { id: currentId, ownerUserId, deletedAt: null },
      select: {
        id: true,
        name: true,
        parentId: true,
        passwordHash: true,
        deletedAt: true,
      },
    });
    if (!row) break;
    if (row.passwordHash) {
      protectedAncestors.push({ id: row.id, name: row.name });
    }
    currentId = row.parentId;
  }

  return protectedAncestors;
}

/**
 * Returns the first password-protected folder in `folderId`'s chain that is
 * NOT currently unlocked for `sessionId`, or null if access is allowed.
 */
export async function getLockedFolderBlocker({
  sessionId,
  ownerUserId,
  folderId,
  now = new Date(),
}: {
  sessionId?: string;
  ownerUserId: string;
  folderId: string | null | undefined;
  now?: Date;
}): Promise<{ folderId: string; folderName: string } | null> {
  if (!folderId) return null;
  const protectedAncestors = await findPasswordProtectedAncestors(
    folderId,
    ownerUserId,
  );
  if (protectedAncestors.length === 0) return null;

  if (!sessionId) {
    const blocker = protectedAncestors[0]!;
    return { folderId: blocker.id, folderName: blocker.name };
  }

  const unlocks = await getPrisma().sessionFolderUnlock.findMany({
    where: {
      sessionId,
      folderId: { in: protectedAncestors.map((f) => f.id) },
      unlockedUntil: { gt: now },
    },
    select: { folderId: true },
  });
  const unlockedSet = new Set(unlocks.map((u) => u.folderId));

  for (const ancestor of protectedAncestors) {
    if (!unlockedSet.has(ancestor.id)) {
      return { folderId: ancestor.id, folderName: ancestor.name };
    }
  }
  return null;
}

/** Throws 423 FOLDER_PASSWORD_LOCKED if `folderId` (or an ancestor) is locked. */
export async function assertFolderPasswordUnlocked({
  sessionId,
  ownerUserId,
  folderId,
  now = new Date(),
}: {
  sessionId?: string;
  ownerUserId: string;
  folderId: string | null | undefined;
  now?: Date;
}): Promise<void> {
  const blocker = await getLockedFolderBlocker({
    sessionId,
    ownerUserId,
    folderId,
    now,
  });
  if (blocker) {
    throw new FolderLockError("FOLDER_PASSWORD_LOCKED", blocker);
  }
}

export const folderLockService = {
  async setPassword({
    userId,
    sessionId,
    folderId,
    password,
    currentPassword,
    now = new Date(),
  }: {
    userId: string;
    sessionId: string;
    folderId: string;
    password: string;
    currentPassword?: string;
    now?: Date;
  }) {
    const parsedPassword = folderPasswordSchema.parse(password);
    const prisma = getPrisma();
    const folder = await prisma.folder.findFirst({
      where: { id: folderId, ownerUserId: userId, deletedAt: null },
      select: {
        id: true,
        isFilesRoot: true,
        isLockedRoot: true,
        passwordHash: true,
      },
    });
    if (!folder) throw new FolderLockError("FOLDER_NOT_FOUND");
    if (folder.isFilesRoot || folder.isLockedRoot) {
      throw new FolderLockError("FOLDER_LOCK_NOT_ALLOWED");
    }

    if (folder.passwordHash) {
      if (!currentPassword?.trim()) {
        throw new FolderLockError("FOLDER_PASSWORD_REQUIRED");
      }
      await claimTry(tryKey(userId, folderId), now);
      const valid = await authCrypto.verifyPassword(
        currentPassword.trim(),
        folder.passwordHash,
      );
      if (!valid) {
        const retryAt = await readRetryAt(tryKey(userId, folderId), now);
        throw new FolderLockError(
          "FOLDER_PASSWORD_WRONG",
          retryAt ? { retryAt: retryAt.toISOString() } : undefined,
        );
      }
      await clearTries(tryKey(userId, folderId));
    }

    const hash = await authCrypto.hashPassword(parsedPassword);
    const unlockedUntil = new Date(now.getTime() + FOLDER_UNLOCK_MS);

    await prisma.$transaction([
      prisma.folder.update({
        where: { id: folder.id },
        data: { passwordHash: hash },
      }),
      prisma.sessionFolderUnlock.deleteMany({
        where: { folderId: folder.id, sessionId: { not: sessionId } },
      }),
      prisma.sessionFolderUnlock.upsert({
        where: {
          sessionId_folderId: { sessionId, folderId: folder.id },
        },
        create: { sessionId, folderId: folder.id, unlockedUntil },
        update: { unlockedUntil },
      }),
    ]);

    return { ok: true as const, hasPassword: true };
  },

  async removePassword({
    userId,
    folderId,
    currentPassword,
    now = new Date(),
  }: {
    userId: string;
    folderId: string;
    currentPassword: string;
    now?: Date;
  }) {
    const prisma = getPrisma();
    const folder = await prisma.folder.findFirst({
      where: { id: folderId, ownerUserId: userId, deletedAt: null },
      select: { id: true, passwordHash: true },
    });
    if (!folder) throw new FolderLockError("FOLDER_NOT_FOUND");
    if (!folder.passwordHash) throw new FolderLockError("FOLDER_NOT_LOCKED");

    await claimTry(tryKey(userId, folderId), now);
    const valid = await authCrypto.verifyPassword(
      currentPassword.trim(),
      folder.passwordHash,
    );
    if (!valid) {
      const retryAt = await readRetryAt(tryKey(userId, folderId), now);
      throw new FolderLockError(
        "FOLDER_PASSWORD_WRONG",
        retryAt ? { retryAt: retryAt.toISOString() } : undefined,
      );
    }
    await clearTries(tryKey(userId, folderId));

    await prisma.$transaction([
      prisma.folder.update({
        where: { id: folder.id },
        data: { passwordHash: null },
      }),
      prisma.sessionFolderUnlock.deleteMany({
        where: { folderId: folder.id },
      }),
    ]);

    return { ok: true as const, hasPassword: false };
  },

  async unlock({
    userId,
    sessionId,
    folderId,
    password,
    now = new Date(),
  }: {
    userId: string;
    sessionId: string;
    folderId: string;
    password: string;
    now?: Date;
  }) {
    const prisma = getPrisma();
    const folder = await prisma.folder.findFirst({
      where: { id: folderId, ownerUserId: userId, deletedAt: null },
      select: { id: true, passwordHash: true },
    });
    if (!folder) throw new FolderLockError("FOLDER_NOT_FOUND");
    if (!folder.passwordHash) {
      return { ok: true as const };
    }

    await claimTry(tryKey(userId, folderId), now);
    const valid = await authCrypto.verifyPassword(
      password.trim(),
      folder.passwordHash,
    );
    if (!valid) {
      const retryAt = await readRetryAt(tryKey(userId, folderId), now);
      throw new FolderLockError(
        "FOLDER_PASSWORD_WRONG",
        retryAt ? { retryAt: retryAt.toISOString() } : undefined,
      );
    }
    await clearTries(tryKey(userId, folderId));

    const unlockedUntil = new Date(now.getTime() + FOLDER_UNLOCK_MS);
    await prisma.sessionFolderUnlock.upsert({
      where: {
        sessionId_folderId: { sessionId, folderId: folder.id },
      },
      create: { sessionId, folderId: folder.id, unlockedUntil },
      update: { unlockedUntil },
    });

    return { ok: true as const };
  },

  async relock({
    sessionId,
    folderId,
  }: {
    sessionId: string;
    folderId: string;
  }) {
    await getPrisma().sessionFolderUnlock.deleteMany({
      where: { sessionId, folderId },
    });
    return { ok: true as const };
  },
};
