import { appPath } from "@/lib/app-path";

type DirectoryPickerWindow = Window & {
  showDirectoryPicker?: (options?: {
    mode?: "read" | "readwrite";
  }) => Promise<FileSystemDirectoryHandle>;
};

export type FolderManifest = {
  rootName: string;
  files: Array<{
    id: string;
    name: string;
    relativeParts: string[];
    sizeBytes: number;
    downloadUrl: string;
  }>;
};

export const supportsUncompressedFolderSave = () =>
  typeof window !== "undefined" &&
  typeof (window as DirectoryPickerWindow).showDirectoryPicker === "function";

const sanitizeSegment = (segment: string) =>
  segment.replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").trim() || "item";

export async function saveSharedFolderUncompressed({
  token,
  folderId,
  onProgress,
}: {
  token: string;
  folderId?: string;
  onProgress?: (completed: number, total: number, currentName?: string) => void;
}): Promise<{ savedCount: number; cancelled: boolean }> {
  const picker = (window as DirectoryPickerWindow).showDirectoryPicker;
  if (!picker) {
    throw new Error("Your browser does not support saving folders directly.");
  }

  let parentHandle: FileSystemDirectoryHandle;
  try {
    parentHandle = await picker({ mode: "readwrite" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return { savedCount: 0, cancelled: true };
    }
    throw err;
  }

  const query = folderId ? `?folderId=${encodeURIComponent(folderId)}` : "";
  const manifestRes = await fetch(
    appPath(`/s/${encodeURIComponent(token)}/manifest${query}`),
    { headers: { Accept: "application/json" } },
  );
  if (!manifestRes.ok) {
    throw new Error("Could not load folder contents.");
  }
  const manifest = (await manifestRes.json()) as FolderManifest;
  const rootDir = await parentHandle.getDirectoryHandle(
    sanitizeSegment(manifest.rootName),
    { create: true },
  );

  const total = manifest.files.length;
  onProgress?.(0, total);

  let savedCount = 0;
  for (const item of manifest.files) {
    onProgress?.(savedCount, total, item.name);
    const parts = item.relativeParts.map(sanitizeSegment);
    const fileName = parts.pop() ?? sanitizeSegment(item.name);

    let dir = rootDir;
    for (const part of parts) {
      dir = await dir.getDirectoryHandle(part, { create: true });
    }

    const fileHandle = await dir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    const res = await fetch(appPath(item.downloadUrl));
    if (!res.ok) {
      await writable.abort();
      throw new Error(`Could not download ${item.name}.`);
    }
    if (res.body) {
      await res.body.pipeTo(writable);
    } else {
      await writable.write(await res.blob());
      await writable.close();
    }
    savedCount += 1;
    onProgress?.(savedCount, total, item.name);
  }

  return { savedCount, cancelled: false };
}
