import { createHash, randomUUID } from "node:crypto";

import { getPrisma } from "@staaash/db/client";
import { Hono } from "hono";

import { authCrypto } from "@/server/auth/crypto";
import { prismaAuthRepository } from "@/server/auth/repository";
import { createRangeResponseFromPath } from "@/server/downloads/range-response";
import { prismaFilesRepository } from "@/server/files/repository";
import { filesService } from "@/server/files/service";
import type { FilesActor, FolderSummary, StoredFile } from "@/server/files/types";
import { getSystemSettings } from "@/server/settings";
import { getStoragePath } from "@/server/storage";
import { getInstanceDiskInfo, getUserStorageUsed } from "@/server/user-storage";

const DAV_PREFIX = "/dav";
const DAV_ALLOW =
  "OPTIONS, PROPFIND, GET, HEAD, PUT, DELETE, MKCOL, MOVE, LOCK, UNLOCK";

const AUTH_CACHE_TTL_MS = 60_000;
const AUTH_CACHE_MAX = 32;
const EPHEMERAL_TTL_MS = 2 * 60_000;
const EPHEMERAL_MAX = 64;
const EPHEMERAL_MAX_BYTES = 64 * 1024;
const LOCK_TTL_MS = 5 * 60_000;
const LOCK_MAX = 256;

type CachedActor = { actor: FilesActor; expiresAt: number };
type EphemeralEntry = { data: Uint8Array; mime: string; updatedAt: Date; expiresAt: number };
type DavLock = { token: string; path: string; owner: string; expiresAt: number };

const authCache = new Map<string, CachedActor>();
const ephemeralMeta = new Map<string, EphemeralEntry>();
const davLocks = new Map<string, DavLock>();

export const escapeXml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

const encodeDavHref = (segments: string[], isCollection: boolean) => {
  const joined = segments.map((s) => encodeURIComponent(s)).join("/");
  if (!joined) return "/dav/";
  return isCollection ? `/dav/${joined}/` : `/dav/${joined}`;
};

const isMacNoiseFile = (name: string) =>
  name === ".DS_Store" || name.startsWith("._");

const parseDavSegments = (rawPath: string): string[] | null => {
  if (!rawPath.startsWith(DAV_PREFIX)) return null;
  const rest = rawPath.slice(DAV_PREFIX.length);
  if (rest && !rest.startsWith("/")) return null;
  const rawSegments = rest.split("/").filter(Boolean);
  const segments: string[] = [];
  for (const part of rawSegments) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    if (!decoded || decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\0")) {
      return null;
    }
    segments.push(decoded);
  }
  return segments;
};

const pruneMap = <T extends { expiresAt: number }>(
  map: Map<string, T>,
  max: number,
  nowMs: number,
) => {
  if (map.size < max) return;
  for (const [k, v] of map) {
    if (v.expiresAt <= nowMs) map.delete(k);
  }
  while (map.size >= max) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
};

const unauthorized = () =>
  new Response("Unauthorized", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="Richeh Files WebDAV"',
      "cache-control": "no-store",
    },
  });

const authenticateBasic = async (
  header: string | undefined,
): Promise<FilesActor | null> => {
  if (!header || !header.startsWith("Basic ")) return null;
  const nowMs = Date.now();
  const cacheKey = createHash("sha256").update(header).digest("hex");
  const cached = authCache.get(cacheKey);
  if (cached && cached.expiresAt > nowMs) return cached.actor;

  let decoded: string;
  try {
    decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  } catch {
    return null;
  }
  const sep = decoded.indexOf(":");
  if (sep <= 0) return null;
  const email = decoded.slice(0, sep).trim();
  const password = decoded.slice(sep + 1);
  if (!email || !password) return null;

  const user = await prismaAuthRepository.findUserByEmail(email);
  if (!user || user.disabledAt || !user.passwordHash) return null;
  const ok = await authCrypto.verifyPassword(password, user.passwordHash);
  if (!ok) return null;

  const actor: FilesActor = {
    actorUserId: user.id,
    actorRole: user.role,
    lockedOpen: false,
    sessionId: undefined,
  };
  pruneMap(authCache, AUTH_CACHE_MAX, nowMs);
  authCache.set(cacheKey, { actor, expiresAt: nowMs + AUTH_CACHE_TTL_MS });
  return actor;
};

const filterHiddenFolders = async (
  folders: FolderSummary[],
): Promise<FolderSummary[]> => {
  const unlocked = folders.filter((f) => !f.locked && !f.isLockedRoot);
  if (unlocked.length === 0) return [];
  const rows = await getPrisma().folder.findMany({
    where: {
      id: { in: unlocked.map((f) => f.id) },
      passwordHash: { not: null },
    },
    select: { id: true },
  });
  const passwordProtected = new Set(rows.map((r) => r.id));
  return unlocked.filter((f) => !passwordProtected.has(f.id));
};

type ResolvedDavNode =
  | { kind: "folder"; folder: FolderSummary; segments: string[]; parent: FolderSummary | null }
  | { kind: "file"; file: StoredFile; segments: string[]; parent: FolderSummary };

const resolveDavNode = async (
  actor: FilesActor,
  segments: string[],
): Promise<ResolvedDavNode | null> => {
  const root = await prismaFilesRepository.ensureFilesRoot(actor.actorUserId);
  if (segments.length === 0) {
    return { kind: "folder", folder: root, segments: [], parent: null };
  }

  let current = root;
  for (let i = 0; i < segments.length; i += 1) {
    const name = segments[i]!;
    const isLast = i === segments.length - 1;
    const childFolders = await filterHiddenFolders(
      await prismaFilesRepository.listChildFolders(actor.actorUserId, current.id, {
        names: [name],
      }),
    );
    const matchingFolder = childFolders.find((f) => f.name === name);
    if (matchingFolder) {
      if (isLast) {
        return { kind: "folder", folder: matchingFolder, segments, parent: current };
      }
      current = matchingFolder;
      continue;
    }
    if (!isLast) return null;
    const childFiles = await prismaFilesRepository.listChildFiles(
      actor.actorUserId,
      current.id,
      { names: [name] },
    );
    const matchingFile = childFiles.find((f) => f.name === name);
    if (!matchingFile) return null;
    return { kind: "file", file: matchingFile, segments, parent: current };
  }
  return null;
};

export const buildPropfindResponseXml = (
  entries: Array<{
    href: string;
    name: string;
    isCollection: boolean;
    sizeBytes?: number;
    mimeType?: string;
    modifiedAt: Date;
    etag?: string;
    quotaUsedBytes?: number;
    quotaAvailableBytes?: number | null;
  }>,
) => {
  const items = entries.map((entry) => {
    const resourceType = entry.isCollection ? "<d:collection/>" : "";
    const sizeXml = entry.isCollection
      ? ""
      : `<d:getcontentlength>${entry.sizeBytes ?? 0}</d:getcontentlength>`;
    const typeXml = entry.isCollection
      ? ""
      : `<d:getcontenttype>${escapeXml(entry.mimeType || "application/octet-stream")}</d:getcontenttype>`;
    const etagXml = entry.etag ? `<d:getetag>${escapeXml(entry.etag)}</d:getetag>` : "";
    const quotaXml =
      entry.quotaUsedBytes !== undefined
        ? `<d:quota-used-bytes>${entry.quotaUsedBytes}</d:quota-used-bytes>` +
          (entry.quotaAvailableBytes != null
            ? `<d:quota-available-bytes>${Math.max(0, entry.quotaAvailableBytes)}</d:quota-available-bytes>`
            : "")
        : "";
    return (
      `<d:response>` +
      `<d:href>${escapeXml(entry.href)}</d:href>` +
      `<d:propstat><d:prop>` +
      `<d:resourcetype>${resourceType}</d:resourcetype>` +
      `<d:displayname>${escapeXml(entry.name)}</d:displayname>` +
      `<d:getlastmodified>${entry.modifiedAt.toUTCString()}</d:getlastmodified>` +
      sizeXml +
      typeXml +
      etagXml +
      quotaXml +
      `</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>` +
      `</d:response>`
    );
  });
  return `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:">${items.join("")}</d:multistatus>`;
};

const ephemeralKey = (userId: string, segments: string[]) =>
  `${userId}:${segments.join("/")}`;

const davHeaders = {
  DAV: "1, 2",
  "MS-Author-Via": "DAV",
  Allow: DAV_ALLOW,
};

const handleWebDav = async (rawRequest: Request) => {
  const url = new URL(rawRequest.url);
  const method = rawRequest.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, { status: 200, headers: davHeaders });
  }

  const actor = await authenticateBasic(
    rawRequest.headers.get("authorization") ?? undefined,
  );
  if (!actor) return unauthorized();

  const segments = parseDavSegments(url.pathname);
  if (!segments) return new Response("Bad Request", { status: 400 });

  const lastName = segments.at(-1) ?? "";
  const isEphemeral = lastName.length > 0 && isMacNoiseFile(lastName);

  if (method === "LOCK") {
    const nowMs = Date.now();
    pruneMap(davLocks, LOCK_MAX, nowMs);
    const token = `opaquelocktoken:${randomUUID()}`;
    davLocks.set(token, {
      token,
      path: url.pathname,
      owner: actor.actorUserId,
      expiresAt: nowMs + LOCK_TTL_MS,
    });
    const xml =
      `<?xml version="1.0" encoding="utf-8"?>` +
      `<d:prop xmlns:d="DAV:"><d:lockdiscovery><d:activelock>` +
      `<d:locktype><d:write/></d:locktype>` +
      `<d:lockscope><d:exclusive/></d:lockscope>` +
      `<d:depth>0</d:depth>` +
      `<d:timeout>Second-${Math.floor(LOCK_TTL_MS / 1000)}</d:timeout>` +
      `<d:locktoken><d:href>${token}</d:href></d:locktoken>` +
      `</d:activelock></d:lockdiscovery></d:prop>`;
    return new Response(xml, {
      status: 200,
      headers: {
        "content-type": "application/xml; charset=utf-8",
        "Lock-Token": `<${token}>`,
      },
    });
  }

  if (method === "UNLOCK") {
    const rawToken = rawRequest.headers.get("lock-token") ?? "";
    const cleaned = rawToken.replace(/^<|>$/g, "");
    if (cleaned) davLocks.delete(cleaned);
    return new Response(null, { status: 204 });
  }

  if (isEphemeral) {
    const key = ephemeralKey(actor.actorUserId, segments);
    const nowMs = Date.now();
    if (method === "PUT") {
      const len = Number(rawRequest.headers.get("content-length") ?? 0);
      if (len > EPHEMERAL_MAX_BYTES) {
        return new Response(null, { status: 201 });
      }
      const data = new Uint8Array(await rawRequest.arrayBuffer());
      if (data.byteLength <= EPHEMERAL_MAX_BYTES) {
        pruneMap(ephemeralMeta, EPHEMERAL_MAX, nowMs);
        ephemeralMeta.set(key, {
          data,
          mime: rawRequest.headers.get("content-type") ?? "application/octet-stream",
          updatedAt: new Date(),
          expiresAt: nowMs + EPHEMERAL_TTL_MS,
        });
      }
      return new Response(null, { status: 201 });
    }
    const entry = ephemeralMeta.get(key);
    if (!entry || entry.expiresAt <= nowMs) {
      ephemeralMeta.delete(key);
      return new Response("Not Found", { status: 404 });
    }
    if (method === "DELETE") {
      ephemeralMeta.delete(key);
      return new Response(null, { status: 204 });
    }
    if (method === "GET" || method === "HEAD") {
      return new Response(method === "HEAD" ? null : new Uint8Array(entry.data), {
        status: 200,
        headers: {
          "content-type": entry.mime,
          "content-length": String(entry.data.byteLength),
          "last-modified": entry.updatedAt.toUTCString(),
        },
      });
    }
    if (method === "PROPFIND") {
      const xml = buildPropfindResponseXml([
        {
          href: encodeDavHref(segments, false),
          name: lastName,
          isCollection: false,
          sizeBytes: entry.data.byteLength,
          mimeType: entry.mime,
          modifiedAt: entry.updatedAt,
        },
      ]);
      return new Response(xml, {
        status: 207,
        headers: { "content-type": "application/xml; charset=utf-8" },
      });
    }
  }

  if (method === "PROPFIND") {
    const depth = (rawRequest.headers.get("depth") ?? "1").trim().toLowerCase();
    if (depth === "infinity") {
      return new Response("Infinite depth PROPFIND is disabled.", {
        status: 403,
      });
    }
    const node = await resolveDavNode(actor, segments);
    if (!node) return new Response("Not Found", { status: 404 });

    if (node.kind === "file") {
      const xml = buildPropfindResponseXml([
        {
          href: encodeDavHref(segments, false),
          name: node.file.name,
          isCollection: false,
          sizeBytes: node.file.sizeBytes,
          mimeType: node.file.mimeType,
          modifiedAt: node.file.updatedAt,
          etag: `"${node.file.id}-${node.file.storageRevision ?? 0}"`,
        },
      ]);
      return new Response(xml, {
        status: 207,
        headers: { "content-type": "application/xml; charset=utf-8" },
      });
    }

    const [usage, disk] =
      segments.length === 0
        ? await Promise.all([
            getUserStorageUsed(actor.actorUserId),
            getInstanceDiskInfo(),
          ])
        : [null, null];
    const entries: Parameters<typeof buildPropfindResponseXml>[0] = [
      {
        href: encodeDavHref(segments, true),
        name: segments.length === 0 ? "Richeh Files" : node.folder.name,
        isCollection: true,
        modifiedAt: node.folder.updatedAt,
        ...(usage
          ? {
              quotaUsedBytes: Number(usage.usedBytes),
              quotaAvailableBytes: disk
                ? Number(disk.capacityBytes - disk.usedBytes)
                : null,
            }
          : {}),
      },
    ];

    if (depth !== "0") {
      const [rawFolders, childFiles] = await Promise.all([
        prismaFilesRepository.listChildFolders(actor.actorUserId, node.folder.id),
        prismaFilesRepository.listChildFiles(actor.actorUserId, node.folder.id),
      ]);
      const childFolders = await filterHiddenFolders(rawFolders);
      for (const f of childFolders) {
        entries.push({
          href: encodeDavHref([...segments, f.name], true),
          name: f.name,
          isCollection: true,
          modifiedAt: f.updatedAt,
        });
      }
      for (const f of childFiles) {
        entries.push({
          href: encodeDavHref([...segments, f.name], false),
          name: f.name,
          isCollection: false,
          sizeBytes: f.sizeBytes,
          mimeType: f.mimeType,
          modifiedAt: f.updatedAt,
          etag: `"${f.id}-${f.storageRevision ?? 0}"`,
        });
      }
    }

    return new Response(buildPropfindResponseXml(entries), {
      status: 207,
      headers: { "content-type": "application/xml; charset=utf-8" },
    });
  }

  if (method === "GET" || method === "HEAD") {
    const node = await resolveDavNode(actor, segments);
    if (!node) return new Response("Not Found", { status: 404 });
    if (node.kind === "folder") {
      return new Response(method === "HEAD" ? null : "WebDAV collection", {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    const response = await createRangeResponseFromPath(
      rawRequest,
      getStoragePath(node.file.storageKey),
      node.file.sizeBytes,
      node.file.mimeType || "application/octet-stream",
      node.file.name,
      { checksum: node.file.contentChecksum },
    );
    if (!response) return new Response("Not Found", { status: 404 });
    return response;
  }

  if (method === "MKCOL") {
    if (segments.length === 0) {
      return new Response("Already exists", { status: 405 });
    }
    const existing = await resolveDavNode(actor, segments);
    if (existing) return new Response("Already exists", { status: 405 });
    const parent = await resolveDavNode(actor, segments.slice(0, -1));
    if (!parent || parent.kind !== "folder") {
      return new Response("Parent missing", { status: 409 });
    }
    await filesService.createFolder({
      ...actor,
      parentId: parent.folder.id,
      name: lastName,
      idempotencyKey: `webdav-mkcol-${randomUUID()}`,
    });
    return new Response(null, { status: 201 });
  }

  if (method === "PUT") {
    if (segments.length === 0) {
      return new Response("Method Not Allowed", { status: 405 });
    }
    const parent = await resolveDavNode(actor, segments.slice(0, -1));
    if (!parent || parent.kind !== "folder") {
      return new Response("Parent missing", { status: 409 });
    }
    const existing = await resolveDavNode(actor, segments);
    if (existing?.kind === "folder") {
      return new Response("Conflict", { status: 409 });
    }
    const settings = await getSystemSettings();
    const contentLength = Number(rawRequest.headers.get("content-length") ?? 0);
    if (
      Number.isFinite(contentLength) &&
      BigInt(Math.max(0, Math.floor(contentLength))) > settings.maxUploadBytes
    ) {
      return new Response("Payload Too Large", { status: 413 });
    }
    const bytes = new Uint8Array(await rawRequest.arrayBuffer());
    if (BigInt(bytes.byteLength) > settings.maxUploadBytes) {
      return new Response("Payload Too Large", { status: 413 });
    }
    const fileObj = new File([bytes], lastName, {
      type: rawRequest.headers.get("content-type") ?? "application/octet-stream",
    });
    await filesService.uploadFiles({
      ...actor,
      folderId: parent.folder.id,
      items: [
        {
          clientKey: "webdav-put",
          originalName: lastName,
          conflictStrategy: "replace",
          file: fileObj,
        },
      ],
      idempotencyKey: `webdav-put-${randomUUID()}`,
    });
    return new Response(null, { status: existing ? 204 : 201 });
  }

  if (method === "DELETE") {
    if (segments.length === 0) {
      return new Response("Forbidden", { status: 403 });
    }
    const node = await resolveDavNode(actor, segments);
    if (!node) return new Response("Not Found", { status: 404 });
    if (node.kind === "file") {
      await filesService.trashFile({
        ...actor,
        fileId: node.file.id,
        idempotencyKey: `webdav-del-f-${randomUUID()}`,
      });
    } else {
      await filesService.trashFolder({
        ...actor,
        folderId: node.folder.id,
        idempotencyKey: `webdav-del-d-${randomUUID()}`,
      });
    }
    return new Response(null, { status: 204 });
  }

  if (method === "MOVE") {
    if (segments.length === 0) {
      return new Response("Forbidden", { status: 403 });
    }
    const destHeader = rawRequest.headers.get("destination");
    if (!destHeader) return new Response("Bad Request", { status: 400 });
    let destPath: string;
    try {
      destPath = new URL(destHeader, url.origin).pathname;
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    const destSegments = parseDavSegments(destPath);
    if (!destSegments || destSegments.length === 0) {
      return new Response("Bad Request", { status: 400 });
    }
    const srcNode = await resolveDavNode(actor, segments);
    if (!srcNode || !srcNode.parent) {
      return new Response("Not Found", { status: 404 });
    }
    const destParent = await resolveDavNode(actor, destSegments.slice(0, -1));
    if (!destParent || destParent.kind !== "folder") {
      return new Response("Conflict", { status: 409 });
    }
    const destName = destSegments.at(-1)!;
    const destExists = await resolveDavNode(actor, destSegments);
    const sameParent = srcNode.parent.id === destParent.folder.id;
    const currentName =
      srcNode.kind === "file" ? srcNode.file.name : srcNode.folder.name;

    if (!sameParent) {
      if (srcNode.kind === "file") {
        await filesService.moveFile({
          ...actor,
          fileId: srcNode.file.id,
          destinationFolderId: destParent.folder.id,
          idempotencyKey: `webdav-mv-f-${randomUUID()}`,
        });
      } else {
        await filesService.moveFolder({
          ...actor,
          folderId: srcNode.folder.id,
          destinationFolderId: destParent.folder.id,
          idempotencyKey: `webdav-mv-d-${randomUUID()}`,
        });
      }
    }
    if (currentName !== destName) {
      if (srcNode.kind === "file") {
        await filesService.renameFile({
          ...actor,
          fileId: srcNode.file.id,
          name: destName,
          idempotencyKey: `webdav-rn-f-${randomUUID()}`,
        });
      } else {
        await filesService.renameFolder({
          ...actor,
          folderId: srcNode.folder.id,
          name: destName,
          idempotencyKey: `webdav-rn-d-${randomUUID()}`,
        });
      }
    }
    return new Response(null, { status: destExists ? 204 : 201 });
  }

  return new Response("Method Not Allowed", { status: 405, headers: davHeaders });
};

const DAV_METHODS = [
  "OPTIONS",
  "PROPFIND",
  "GET",
  "HEAD",
  "PUT",
  "DELETE",
  "MKCOL",
  "MOVE",
  "LOCK",
  "UNLOCK",
];

export const webdavRoutes = new Hono()
  .on(DAV_METHODS, "/dav", (c) => handleWebDav(c.req.raw))
  .on(DAV_METHODS, "/dav/*", (c) => handleWebDav(c.req.raw));
