import { appPath } from "@/lib/app-path";
import React, { lazy, Suspense, useEffect, useState } from "react";
import { isGcodeFile } from "@staaash/config/media-types";
import { formatBytes } from "@/lib/format-bytes";
import { AppLink } from "@/components/app-link";
import { Clock, Download, FolderDown } from "lucide-react";
import { toast } from "@staaash/ui/components/toast";
import {
  saveSharedFolderUncompressed,
  supportsUncompressedFolderSave,
} from "./save-folder-uncompressed";
import { needsPhotoPreview } from "@staaash/config/media-types";

import { EntryShell } from "@/components/public/entry-shell";

import { TextFileViewer } from "@/src/text-file-viewer";
import { AudioPlayer } from "@/components/file-list/audio-player";
import { Button } from "@staaash/ui/components/button";
import { DayMonth } from "@/components/time-provider";

import { ShareFolderList } from "./share-folder-list";
import { SharePasswordForm } from "./share-password-form";
import { ShareShell, useInstanceName } from "./share-shell";
import { UploadLinkPage } from "./upload-link-page";
import type { ShareErrorCode } from "@/server/sharing/errors";
import type {
  PublicShareView,
  toPublicFile,
  toPublicShare,
} from "@/server/sharing/public-view";
import type { Plain } from "@/lib/plain";

// Only 3D files pay for the 3D engine.
const ModelViewer = lazy(() => import("@/src/model-viewer"));
const GcodeViewer = lazy(() => import("@/src/gcode-viewer"));

type PublicFile = Plain<ReturnType<typeof toPublicFile>>;
type PublicShare = Plain<ReturnType<typeof toPublicShare>>;
type ShareError = { code: ShareErrorCode; message: string };

/** Top right of every shared page: when the link stops, then Download. */
function ShareActions({
  expiresAt,
  downloadDisabled,
  downloadHref,
  label = "Download",
  children,
}: {
  expiresAt: Date | string | null;
  downloadDisabled: boolean;
  downloadHref?: string;
  label?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2.5">
      {expiresAt ? (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-3 py-1 text-label text-muted-foreground">
          <Clock aria-hidden className="size-3.5" />
          Expires <DayMonth value={expiresAt} />
        </span>
      ) : null}
      {children}
      {downloadDisabled ? (
        <span className="rounded-full border border-border/70 bg-background/70 px-3 py-1 text-label text-muted-foreground">
          Downloads are off
        </span>
      ) : downloadHref ? (
        <Button
          className="transition-transform duration-200 hover:-translate-y-0.5 active:translate-y-0 motion-reduce:transition-none"
          render={<a href={appPath(downloadHref)} />}
        >
          <Download aria-hidden />
          {label}
        </Button>
      ) : null}
    </div>
  );
}

const shareErrorCopy: Partial<
  Record<
    ShareError["code"],
    {
      title: string;
      description: string;
    }
  >
> = {
  SHARE_ACCESS_DENIED: {
    title: "This folder isn't part of the link",
    description:
      "The link only opens the folder that was shared and what's inside it.",
  },
  SHARE_DOWNLOAD_DISABLED: {
    title: "Downloads are off",
    description:
      "You can look at what's here, but this link doesn't allow downloads.",
  },
  SHARE_STORAGE_UNAVAILABLE: {
    title: "Back in a moment",
    description:
      "The drive is finishing a storage task. Try again in a minute.",
  },
};

// Dead links all read the same, so a visitor can't tell which ones existed.
const DEAD_LINK = new Set<ShareError["code"]>([
  "SHARE_EXPIRED",
  "SHARE_INVALID",
  "SHARE_NOT_FOUND",
  "SHARE_TARGET_UNAVAILABLE",
]);

/** Before a visitor is let in, the page is the halftone, like sign-in. */
function HalftonePage({ children }: { children: React.ReactNode }) {
  return (
    <EntryShell instanceName={useInstanceName()}>
      <div className="grid justify-items-center gap-3 text-center [text-shadow:0_1px_12px_rgb(0_0_0/0.7)]">
        {children}
      </div>
    </EntryShell>
  );
}

export function ShareErrorView({ error }: { error: ShareError }) {
  if (DEAD_LINK.has(error.code)) {
    return (
      <HalftonePage>
        <h1 className="m-0 font-heading text-[clamp(2.25rem,6vw,3rem)] leading-tight font-normal tracking-tight">
          This link doesn&apos;t work
          <br />
          any more.
        </h1>
        <p className="m-0 max-w-90 text-body text-foreground/80">
          It may have expired or been turned off. Ask the person who sent it for
          a new one.
        </p>
      </HalftonePage>
    );
  }
  const copy = shareErrorCopy[error.code] ?? {
    title: "Something went wrong",
    description: "Try again in a minute.",
  };
  return (
    <ShareShell width="narrow">
      <div className="grid justify-items-center gap-2 pt-16 text-center">
        <h1 className="m-0 font-heading text-headline font-semibold">
          {copy.title}
        </h1>
        <p className="m-0 text-body text-muted-foreground">
          {copy.description}
        </p>
      </div>
    </ShareShell>
  );
}

export function ShareLockedView({ token }: { token: string }) {
  return (
    <HalftonePage>
      <div className="grid justify-items-center gap-3" data-share-locked>
        <h1 className="m-0 font-heading text-[clamp(2rem,5vw,2.5rem)] leading-tight font-normal tracking-tight">
          Something is waiting
          <br />
          for you.
        </h1>
        <p className="m-0 text-body text-foreground/80">
          Enter the password you were given.
        </p>
        <SharePasswordForm token={token} />
      </div>
    </HalftonePage>
  );
}

// The share page covers every viewer kind, password, expiry and download rule.
// fallow-ignore-next-line complexity
export function ShareFilePage({
  backHref,
  backLabel = "Back",
  contentHref,
  downloadHref,
  file,
  nativeInline: safeNativeInline,
  previewComing,
  share,
}: {
  backHref?: string;
  backLabel?: string;
  contentHref: string;
  downloadHref?: string;
  file: PublicFile;
  /** Whether the browser may show the file itself; the server decides. */
  nativeInline: boolean;
  /** A photo whose JPEG is still being made. */
  previewComing: boolean;
  share: PublicShare;
}) {
  const canViewTextSource =
    file.viewerKind === "text" && (safeNativeInline || !share.downloadDisabled);
  // The 3D and G-code views read the file's bytes, which only a link with
  // downloads on hands out. Without them the card picture stands in.
  const printFile =
    file.viewerKind === "model"
      ? "model"
      : isGcodeFile(file.name)
        ? "gcode"
        : null;
  // A first visit can ask before the worker has drawn the picture, so a
  // missing one is asked for again for about 30 seconds.
  const [pictureTry, setPictureTry] = useState(0);
  const [pictureLoaded, setPictureLoaded] = useState(false);
  // The thumbnail route sits beside /content, which may carry ?v=.
  const picture = contentHref.replace(/\/content(?=\?|$)/, "/thumbnail");

  return (
    <ShareShell brandName={share.brandName}>
      <div className="relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl border border-border/70 bg-card/85 px-5 py-4 shadow-md shadow-black/5 backdrop-blur-md animate-in fade-in slide-in-from-bottom-3 duration-400 motion-reduce:animate-none">
        <div
          aria-hidden
          className="share-top-line pointer-events-none absolute inset-x-0 top-0 h-px"
        />
        <div className="grid min-w-0 gap-1">
          <h1 className="m-0 truncate font-heading text-headline font-semibold tracking-tight">
            {file.name}
          </h1>
          <p className="m-0 text-meta text-muted-foreground tabular-nums">
            {formatBytes(file.sizeBytes)}
          </p>
        </div>
        <ShareActions
          downloadDisabled={share.downloadDisabled}
          downloadHref={downloadHref}
          expiresAt={share.expiresAt}
        >
          {backHref ? (
            <Button render={<AppLink href={backHref} />} variant="outline">
              {backLabel}
            </Button>
          ) : null}
        </ShareActions>
      </div>

      {printFile && !share.downloadDisabled ? (
        <section className="flex h-[72vh] min-h-80 items-center justify-center overflow-hidden rounded-xl bg-black p-4 text-white">
          <Suspense>
            {printFile === "model" ? (
              <ModelViewer
                contentHref={contentHref}
                key={contentHref}
                name={file.name}
              />
            ) : (
              <GcodeViewer
                contentHref={contentHref}
                name={file.name}
                text={
                  <TextFileViewer
                    contentHref={contentHref}
                    mimeType={file.mimeType}
                    name={file.name}
                  />
                }
              />
            )}
          </Suspense>
        </section>
      ) : printFile ? (
        <figure className="m-0 grid justify-items-center gap-3">
          {pictureTry <= 10 ? (
            <img
              alt={`Picture of ${file.name}`}
              className={`aspect-[3/2] w-full max-w-2xl rounded-xl border border-border object-cover${pictureLoaded ? "" : " invisible"}`}
              onError={() =>
                window.setTimeout(() => setPictureTry((n) => n + 1), 3000)
              }
              onLoad={() => setPictureLoaded(true)}
              src={
                pictureTry
                  ? `${picture}${picture.includes("?") ? "&" : "?"}try=${pictureTry}`
                  : picture
              }
            />
          ) : null}
          <figcaption className="text-center text-meta text-muted-foreground">
            {printFile === "model"
              ? "Downloads are off for this link, so the model can't be turned around in 3D."
              : "Downloads are off for this link, so the print details can't be shown."}
          </figcaption>
        </figure>
      ) : file.viewerKind === "audio" && safeNativeInline ? (
        <AudioPlayer name={file.name} src={contentHref} />
      ) : file.viewerKind === "pdf" && safeNativeInline ? (
        <embed
          src={contentHref}
          type="application/pdf"
          className="h-[75vh] w-full rounded-xl border border-border"
        />
      ) : canViewTextSource ? (
        <div className="flex max-h-[75vh] flex-col overflow-hidden rounded-xl border border-border bg-card">
          <TextFileViewer
            contentHref={contentHref}
            mimeType={file.mimeType}
            name={file.name}
          />
        </div>
      ) : (file.viewerKind === "image" || file.viewerKind === "video") &&
        safeNativeInline ? (
        <section className="relative flex min-h-64 items-center justify-center overflow-hidden rounded-xl bg-black">
          {file.viewerKind === "image" ? (
            <>
              {/* The photo at its own size, on a blur of itself. */}
              <img
                alt=""
                aria-hidden
                src={contentHref}
                className="absolute inset-0 size-full scale-110 object-cover opacity-50 blur-2xl"
              />
              <img
                alt={file.name}
                src={contentHref}
                className="relative block max-h-[72vh] max-w-full object-contain"
              />
            </>
          ) : (
            <video
              controls
              loop
              playsInline={
                typeof navigator === "undefined"
                  ? true
                  : !(
                      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
                      (navigator.platform === "MacIntel" &&
                        navigator.maxTouchPoints > 1)
                    )
              }
              preload="metadata"
              src={contentHref}
              className="block max-h-[72vh] max-w-full"
              {...({ "x-webkit-airplay": "allow" } as Record<string, string>)}
            >
              Your browser can't play this video.
            </video>
          )}
        </section>
      ) : (
        <p className="m-0 rounded-xl border border-dashed border-border px-4 py-10 text-center text-body text-muted-foreground">
          {file.viewerKind !== "image" || !needsPhotoPreview(file)
            ? "This file can't be shown here."
            : previewComing
              ? "This photo's preview isn't ready yet. Reload the page in a moment."
              : "This photo has no preview."}
          {!share.downloadDisabled && downloadHref
            ? " Download it to open it."
            : ""}
        </p>
      )}
    </ShareShell>
  );
}

type ShareViewProps = {
  resolution: Plain<PublicShareView>;
  nativeInline: boolean;
  previewComing: boolean;
  folderSizeBytes: number;
  token: string;
};

function DirectShareRedirect({ href, name }: { href: string; name: string }) {
  useEffect(() => {
    window.location.replace(href);
  }, [href]);

  return (
    <ShareShell width="narrow">
      <div className="grid justify-items-center gap-3 pt-16 text-center">
        <p className="m-0 text-body text-muted-foreground">
          Opening <strong className="text-foreground">{name}</strong>…
        </p>
        <Button render={<a href={href} />} variant="outline">
          <Download aria-hidden />
          Open directly
        </Button>
      </div>
    </ShareShell>
  );
}

export function ShareView({
  resolution,
  nativeInline,
  previewComing,
  folderSizeBytes,
  token,
}: ShareViewProps) {
  if (resolution.kind === "locked") return <ShareLockedView token={token} />;

  if (resolution.kind === "upload")
    return <UploadLinkPage link={resolution} token={token} />;

  if (resolution.kind === "file") {
    if (resolution.share.directMode !== "page") {
      const targetHref =
        resolution.share.directMode === "direct" && nativeInline
          ? `/s/${encodeURIComponent(token)}/content?v=${resolution.file.storageRevision}`
          : !resolution.share.downloadDisabled
            ? `/s/${encodeURIComponent(token)}/download`
            : null;
      if (targetHref) {
        return (
          <DirectShareRedirect
            href={appPath(targetHref)}
            name={resolution.file.name}
          />
        );
      }
    }
    return (
      <ShareFilePage
        contentHref={`/s/${encodeURIComponent(token)}/content?v=${resolution.file.storageRevision}`}
        downloadHref={`/s/${encodeURIComponent(token)}/download`}
        file={resolution.file}
        nativeInline={nativeInline}
        previewComing={previewComing}
        share={resolution.share}
      />
    );
  }

  const { listing, share } = resolution;
  return (
    <SharedFolderPage
      folderSizeBytes={folderSizeBytes}
      listing={listing}
      share={share}
      token={token}
    />
  );
}

function SharedFolderPage({
  token,
  share,
  listing,
  folderSizeBytes,
}: {
  token: string;
  share: PublicShare;
  listing: Extract<Plain<PublicShareView>, { kind: "folder" }>["listing"];
  folderSizeBytes: number;
}) {
  const [saving, setSaving] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const canSaveUncompressed = supportsUncompressedFolderSave();

  const handleSaveFolder = async () => {
    setSaving({ completed: 0, total: 0 });
    try {
      const result = await saveSharedFolderUncompressed({
        token,
        folderId: listing.currentFolder.id,
        onProgress: (completed, total) => setSaving({ completed, total }),
      });
      if (!result.cancelled) {
        toast.success(
          `Saved ${result.savedCount} ${result.savedCount === 1 ? "file" : "files"} without compression.`,
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not save folder.",
      );
    } finally {
      setSaving(null);
    }
  };

  return (
    <ShareShell brandName={share.brandName}>
      <div className="relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl border border-border/70 bg-card/85 px-5 py-4 shadow-md shadow-black/5 backdrop-blur-md animate-in fade-in slide-in-from-bottom-3 duration-400 motion-reduce:animate-none">
        <div
          aria-hidden
          className="share-top-line pointer-events-none absolute inset-x-0 top-0 h-px"
        />
        <div className="grid min-w-0 gap-1">
          {listing.breadcrumbs.length > 1 ? (
            <nav
              aria-label="Breadcrumb"
              className="flex flex-wrap items-baseline gap-1.5 text-meta text-muted-foreground"
            >
              {listing.breadcrumbs.slice(0, -1).map((crumb) => (
                <span className="flex items-baseline gap-1.5" key={crumb.id}>
                  <AppLink className="hover:text-foreground" href={crumb.href}>
                    {crumb.name}
                  </AppLink>
                  <span aria-hidden>/</span>
                </span>
              ))}
            </nav>
          ) : null}
          <h1 className="m-0 truncate font-heading text-headline font-semibold tracking-tight">
            {listing.currentFolder.name}
          </h1>
          <p className="m-0 text-meta text-muted-foreground tabular-nums">
            {formatBytes(folderSizeBytes)}
          </p>
        </div>
        <ShareActions
          downloadDisabled={share.downloadDisabled}
          downloadHref={`/s/${encodeURIComponent(token)}/archive`}
          expiresAt={share.expiresAt}
          label={canSaveUncompressed ? "Download ZIP" : "Download all"}
        >
          {!share.downloadDisabled && canSaveUncompressed ? (
            <Button
              className="transition-transform duration-200 hover:-translate-y-0.5 active:translate-y-0 motion-reduce:transition-none"
              disabled={saving !== null}
              variant="outline"
              onClick={() => void handleSaveFolder()}
            >
              <FolderDown aria-hidden />
              {saving
                ? saving.total > 0
                  ? `Saving ${saving.completed}/${saving.total}…`
                  : "Preparing…"
                : "Save folder"}
            </Button>
          ) : null}
        </ShareActions>
      </div>

      <ShareFolderList
        downloadDisabled={share.downloadDisabled}
        entries={[
          ...listing.childFolders.map((folder) => ({
            id: folder.id,
            kind: "folder" as const,
            name: folder.name,
            updatedAt: folder.updatedAt,
          })),
          ...listing.files.map((file) => ({
            id: file.id,
            kind: "file" as const,
            name: file.name,
            mimeType: file.mimeType,
            sizeBytes: file.sizeBytes,
            hasViewer: Boolean(file.viewerKind),
            updatedAt: file.updatedAt,
          })),
        ]}
        token={token}
      />
    </ShareShell>
  );
}
