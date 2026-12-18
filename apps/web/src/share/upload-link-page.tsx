import { Check, CircleAlert, Clock, FolderUp, Sparkles, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { ItemIcon } from "@/components/file-list/file-list";
import { MiddleName } from "@/components/file-list/middle-name";
import { DayMonth } from "@/components/time-provider";
import { randomClientId } from "@/lib/client-id";
import { formatBytes } from "@/lib/format-bytes";
import type { Plain } from "@/lib/plain";
import {
  collectDirectoryDropSelection,
  createFolderUploadSelection,
  getDirectoryDropEntries,
  getUploadDirectoryPath,
  type FolderUploadSelection,
} from "@/lib/transfers/folder-upload";
import type { PublicShareView } from "@/server/sharing/public-view";
import { ProgressRing } from "@/src/workspace/transfers";
import { Button } from "@staaash/ui/components/button";
import { Card } from "@staaash/ui/components/card";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@staaash/ui/components/field";
import { Input } from "@staaash/ui/components/input";
import { toast } from "@staaash/ui/components/toast";
import { cn } from "@staaash/ui/utils";

import { prepareLinkUpload, sendLinkFile } from "./link-upload";
import { ShareShell } from "./share-shell";

type UploadLink = Extract<Plain<PublicShareView>, { kind: "upload" }>;

type Row = {
  key: string;
  name: string;
  size: number;
  mimeType: string;
  status: "waiting" | "sending" | "sent" | "failed";
  sentBytes: number;
  error?: string;
};

type Job = { key: string; file: File; folderId: string };

// Like the drive's own uploads: a few files at a time, the rest wait.
const FILES_AT_ONCE = 3;

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong. Try again.";

function useLinkUploads(token: string) {
  const [rows, setRows] = useState<Row[]>([]);
  const waiting = useRef<Job[]>([]);
  const running = useRef(new Map<string, AbortController>());
  const retryable = useRef(new Map<string, Job>());
  // Rows stopped while their folders were still being prepared.
  const stopped = useRef(new Set<string>());

  const update = (key: string, patch: Partial<Row>) =>
    setRows((current) =>
      current.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );

  const pump = () => {
    while (running.current.size < FILES_AT_ONCE && waiting.current.length) {
      const job = waiting.current.shift()!;
      const controller = new AbortController();
      running.current.set(job.key, controller);
      update(job.key, { status: "sending", sentBytes: 0, error: undefined });
      sendLinkFile({
        token,
        folderId: job.folderId,
        file: job.file,
        signal: controller.signal,
        onProgress: (sentBytes) => update(job.key, { sentBytes }),
      })
        .then(() => {
          retryable.current.delete(job.key);
          update(job.key, { status: "sent", sentBytes: job.file.size });
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted)
            update(job.key, { status: "failed", error: errorText(error) });
        })
        .finally(() => {
          running.current.delete(job.key);
          pump();
        });
    }
  };

  const busy = rows.some(
    (row) => row.status === "waiting" || row.status === "sending",
  );
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  return {
    rows,
    add: (added: Row[]) => setRows((current) => [...current, ...added]),
    fail: (keys: string[], error: unknown) => {
      for (const key of keys)
        update(key, { status: "failed", error: errorText(error) });
    },
    start: (jobs: Job[]) => {
      const live = jobs.filter((job) => !stopped.current.has(job.key));
      for (const job of live) retryable.current.set(job.key, job);
      waiting.current.push(...live);
      pump();
    },
    retry: (key: string) => {
      const job = retryable.current.get(key);
      if (!job) return;
      update(key, { status: "waiting", sentBytes: 0, error: undefined });
      waiting.current.push(job);
      pump();
    },
    canRetry: (key: string) => retryable.current.has(key),
    stop: (key: string) => {
      stopped.current.add(key);
      running.current.get(key)?.abort();
      waiting.current = waiting.current.filter((job) => job.key !== key);
      retryable.current.delete(key);
      setRows((current) => current.filter((row) => row.key !== key));
    },
  };
}

/** Takes in files over the whole window, so a drop anywhere sends them. */
function useWindowDrop(
  onDrop: (selection: Promise<FolderUploadSelection>) => void,
) {
  const [over, setOver] = useState(false);
  const depth = useRef(0);
  const latest = useRef(onDrop);
  latest.current = onDrop;

  useEffect(() => {
    const carriesFiles = (event: DragEvent) =>
      event.dataTransfer?.types.includes("Files") ?? false;
    const enter = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      depth.current += 1;
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setOver(false);
    };
    const overHandler = (event: DragEvent) => {
      if (carriesFiles(event)) event.preventDefault();
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event) || !event.dataTransfer) return;
      event.preventDefault();
      depth.current = 0;
      setOver(false);
      // Entries must be read before the drop event ends.
      const entries = getDirectoryDropEntries([...event.dataTransfer.items]);
      const files = [...event.dataTransfer.files];
      latest.current(
        entries.some((entry) => entry.isDirectory)
          ? collectDirectoryDropSelection(entries)
          : Promise.resolve(createFolderUploadSelection(files)),
      );
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", overHandler);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", overHandler);
      window.removeEventListener("drop", drop);
    };
  }, []);

  return over;
}

function UploadRow({
  row,
  canRetry,
  onRetry,
  onStop,
}: {
  row: Row;
  canRetry: boolean;
  onRetry: () => void;
  onStop: () => void;
}) {
  const progress = row.size ? (row.sentBytes / row.size) * 100 : 100;
  return (
    <li className="relative flex min-h-14 items-center gap-3 overflow-hidden border-t border-border/60 px-4 py-2.5 animate-in fade-in slide-in-from-bottom-1 duration-250 first:border-t-0 motion-reduce:animate-none">
      {row.status === "sending" ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 bg-primary/10 transition-[width] duration-200 ease-out"
          style={{ width: `${Math.min(100, Math.max(0, progress))}%` }}
        />
      ) : null}
      <ItemIcon
        item={{ kind: "file", mimeType: row.mimeType, name: row.name }}
      />
      <span className="relative grid min-w-0 flex-1 gap-0.5">
        <MiddleName className="text-body font-medium" name={row.name} />
        <span
          className={cn(
            "text-label tabular-nums",
            row.status === "failed"
              ? "text-destructive-foreground"
              : "text-muted-foreground",
          )}
        >
          {row.status === "failed"
            ? row.error
            : row.status === "sending"
              ? `${formatBytes(row.sentBytes)} of ${formatBytes(row.size)}`
              : formatBytes(row.size)}
        </span>
      </span>
      {row.status === "sent" ? (
        <span className="relative inline-flex items-center gap-1.5 rounded-full bg-primary/12 px-2.5 py-1 text-label font-medium text-foreground">
          <Check aria-hidden className="size-3.5 text-primary" />
          Sent
        </span>
      ) : row.status === "failed" ? (
        <>
          <CircleAlert
            aria-hidden
            className="relative size-4 text-destructive-foreground"
          />
          {canRetry ? (
            <Button
              className="relative"
              size="xs"
              variant="outline"
              onClick={onRetry}
            >
              Try again
            </Button>
          ) : null}
        </>
      ) : (
        <>
          {row.status === "sending" ? (
            <span className="relative">
              <ProgressRing value={progress} />
            </span>
          ) : (
            <span className="relative text-label text-muted-foreground">
              Waiting
            </span>
          )}
          <Button
            aria-label={`Stop ${row.name}`}
            className="relative"
            size="icon-sm"
            variant="ghost-muted"
            onClick={onStop}
          >
            <X aria-hidden />
          </Button>
        </>
      )}
    </li>
  );
}

function DropZone({
  dragging,
  onPick,
}: {
  dragging: boolean;
  onPick: (files: File[]) => void;
}) {
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const pick = (input: HTMLInputElement) => {
    if (input.files?.length) onPick([...input.files]);
    input.value = "";
  };

  return (
    <div
      className={cn(
        "group relative grid min-h-56 place-items-center overflow-hidden rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-all duration-300 ease-out motion-reduce:transition-none",
        dragging
          ? "scale-[1.015] border-primary bg-primary/8 shadow-lg shadow-primary/15 ring-4 ring-primary/15"
          : "border-foreground/15 bg-background/55 hover:border-primary/45 hover:bg-primary/4",
      )}
    >
      <div className="grid justify-items-center gap-3.5">
        <span
          className={cn(
            "grid size-14 place-items-center rounded-2xl border shadow-sm transition-all duration-300 motion-reduce:transition-none",
            dragging
              ? "scale-110 border-primary/40 bg-primary/15 text-primary"
              : "share-icon-float border-border/70 bg-card text-foreground/80 group-hover:border-primary/35 group-hover:text-primary",
          )}
        >
          <Upload aria-hidden className="size-6" />
        </span>
        <div className="grid gap-1">
          <p className="m-0 text-body font-semibold pointer-coarse:hidden">
            {dragging ? "Drop files to send" : "Drag files or folders here"}
          </p>
          <p className="m-0 text-label text-muted-foreground">
            Or pick directly from your device
          </p>
        </div>
        <div className="mt-1.5 flex flex-wrap justify-center gap-2.5">
          <Button
            className="transition-transform duration-200 hover:-translate-y-0.5 active:translate-y-0 motion-reduce:transition-none"
            onClick={() => filesInput.current?.click()}
          >
            <Upload aria-hidden />
            Choose files
          </Button>
          <Button
            className="transition-transform duration-200 hover:-translate-y-0.5 active:translate-y-0 motion-reduce:transition-none"
            variant="outline"
            onClick={() => folderInput.current?.click()}
          >
            <FolderUp aria-hidden />
            Choose a folder
          </Button>
        </div>
      </div>
      <input
        ref={filesInput}
        hidden
        multiple
        type="file"
        onChange={(event) => pick(event.currentTarget)}
      />
      <input
        ref={folderInput}
        hidden
        type="file"
        {...{ webkitdirectory: "" }}
        onChange={(event) => pick(event.currentTarget)}
      />
    </div>
  );
}

function SentFiles({
  uploads,
}: {
  uploads: ReturnType<typeof useLinkUploads>;
}) {
  const { rows } = uploads;
  if (rows.length === 0) return null;
  const sentCount = rows.filter((row) => row.status === "sent").length;
  const failedCount = rows.filter((row) => row.status === "failed").length;
  const allSent = sentCount === rows.length && failedCount === 0;
  return (
    <section
      aria-labelledby="sent-files"
      className="grid gap-2.5 animate-in fade-in slide-in-from-bottom-2 duration-300 motion-reduce:animate-none"
    >
      <h2
        className="m-0 flex items-center justify-between gap-3 text-body font-semibold"
        id="sent-files"
      >
        <span>Your files</span>
        <span
          aria-live="polite"
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-label font-medium tabular-nums",
            allSent
              ? "bg-primary/12 text-foreground"
              : "text-muted-foreground",
          )}
        >
          {allSent ? <Sparkles aria-hidden className="size-3.5 text-primary" /> : null}
          {allSent
            ? "All files delivered"
            : `${sentCount} of ${rows.length} sent${failedCount ? `, ${failedCount} failed` : ""}`}
        </span>
      </h2>
      <Card
        render={<ul />}
        className="m-0 list-none overflow-hidden rounded-2xl border-border/70 bg-card/85 p-0 shadow-sm backdrop-blur-sm"
      >
        {rows.map((row) => (
          <UploadRow
            canRetry={uploads.canRetry(row.key)}
            key={row.key}
            row={row}
            onRetry={() => uploads.retry(row.key)}
            onStop={() => uploads.stop(row.key)}
          />
        ))}
      </Card>
    </section>
  );
}

export function UploadLinkPage({
  link,
  token,
}: {
  link: UploadLink;
  token: string;
}) {
  const uploads = useLinkUploads(token);
  const [senderName, setSenderName] = useState("");
  const [nameMissing, setNameMissing] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);

  const send = async (selection: FolderUploadSelection) => {
    if (selection.files.length === 0) return;
    const name = senderName.trim();
    if (link.senderName === "required" && !name) {
      setNameMissing(true);
      nameInput.current?.focus();
      return;
    }
    const keyed = selection.files.map((entry) => ({
      ...entry,
      key: randomClientId(),
    }));
    uploads.add(
      keyed.map(({ key, file, relativePath }) => ({
        key,
        name: relativePath,
        size: file.size,
        mimeType: file.type,
        status: "waiting",
        sentBytes: 0,
      })),
    );
    try {
      const target = await prepareLinkUpload(
        token,
        link.senderName === "off" ? "" : name,
        selection.directoryPaths,
      );
      const folders = new Map(
        target.folders.map((folder) => [folder.path, folder.folderId]),
      );
      uploads.start(
        keyed.map(({ key, file, relativePath }) => ({
          key,
          file,
          folderId:
            folders.get(getUploadDirectoryPath(relativePath)) ??
            target.folderId,
        })),
      );
    } catch (error) {
      uploads.fail(
        keyed.map(({ key }) => key),
        error,
      );
    }
  };

  const dragging = useWindowDrop((selection) => {
    void selection.then(send).catch((error: unknown) => {
      toast.error(errorText(error));
    });
  });

  return (
    <ShareShell brandName={link.brandName} label="Upload portal">
      <div className="mx-auto grid w-full max-w-xl gap-6 pt-2 animate-in fade-in slide-in-from-bottom-4 duration-500 motion-reduce:animate-none">
        <div className="relative overflow-hidden rounded-3xl border border-border/70 bg-card/85 p-6 shadow-xl shadow-black/5 backdrop-blur-md sm:p-8">
          <div
            aria-hidden
            className="share-top-line pointer-events-none absolute inset-x-0 top-0 h-px"
          />
          <div className="grid gap-7">
            <div className="grid gap-2.5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <h1 className="m-0 font-heading text-2xl font-semibold tracking-tight break-words sm:text-3xl">
                  {link.title}
                </h1>
                {link.expiresAt ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-3 py-1 text-label text-muted-foreground">
                    <Clock aria-hidden className="size-3.5" />
                    Expires <DayMonth value={link.expiresAt} />
                  </span>
                ) : null}
              </div>
              {link.note ? (
                <p className="m-0 text-body whitespace-pre-line text-foreground/80">
                  {link.note}
                </p>
              ) : null}
            </div>

            {link.senderName === "off" ? null : (
              <Field>
                <FieldLabel htmlFor="sender-name">
                  Your name
                  {link.senderName === "optional" ? (
                    <span className="font-normal text-muted-foreground">
                      Optional
                    </span>
                  ) : null}
                </FieldLabel>
                <Input
                  ref={nameInput}
                  aria-invalid={nameMissing || undefined}
                  aria-required={link.senderName === "required"}
                  autoComplete="name"
                  className="bg-background/70"
                  id="sender-name"
                  maxLength={80}
                  value={senderName}
                  onChange={(event) => {
                    setSenderName(event.target.value);
                    setNameMissing(false);
                  }}
                />
                <FieldDescription
                  className={cn(nameMissing && "text-destructive-foreground")}
                >
                  {nameMissing
                    ? "Add your name to send files."
                    : "Your files go into a folder with this name."}
                </FieldDescription>
              </Field>
            )}

            <DropZone
              dragging={dragging}
              onPick={(files) => void send(createFolderUploadSelection(files))}
            />
          </div>
        </div>

        <SentFiles uploads={uploads} />
      </div>
    </ShareShell>
  );
}
