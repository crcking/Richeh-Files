import { useState, type FormEvent } from "react";
import { LockKeyhole, ShieldCheck } from "lucide-react";

import { appPath } from "@/lib/app-path";
import { ApiError } from "@/lib/api";

async function postFolderLock(url: string, body: Record<string, unknown>) {
  const res = await fetch(appPath(url), {
    method: "POST",
    headers: { "content-type": "application/json", Accept: "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!res.ok) {
    throw new ApiError(
      res.status,
      typeof data?.error === "string"
        ? data.error
        : `Request failed (${res.status}).`,
      typeof data?.code === "string" ? data.code : undefined,
      data,
    );
  }
  return data;
}
import { Button } from "@staaash/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@staaash/ui/components/dialog";
import { Input } from "@staaash/ui/components/input";
import { toast } from "@staaash/ui/components/toast";

type FolderPasswordDialogProps = {
  open: boolean;
  folderId: string;
  folderName: string;
  hasPassword: boolean;
  onClose: () => void;
  onChanged: (hasPassword: boolean) => void;
};

export function FolderPasswordDialog({
  open,
  folderId,
  folderName,
  hasPassword,
  onClose,
  onChanged,
}: FolderPasswordDialogProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setCurrentPassword("");
    setPassword("");
    setConfirmPassword("");
    setError(null);
  };

  const handleSave = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password.trim().length < 4) {
      setError("Use at least 4 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (hasPassword && !currentPassword.trim()) {
      setError("Enter the current password first.");
      return;
    }
    setBusy(true);
    try {
      await postFolderLock(
        `/api/files/folders/${encodeURIComponent(folderId)}/password`,
        {
          password: password.trim(),
          ...(hasPassword ? { currentPassword: currentPassword.trim() } : {}),
        },
      );
      toast.success(
        hasPassword ? "Folder password updated." : "Folder locked with password.",
      );
      reset();
      onChanged(true);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not save folder password.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setError(null);
    if (!currentPassword.trim()) {
      setError("Enter the current password to remove the lock.");
      return;
    }
    setBusy(true);
    try {
      await postFolderLock(
        `/api/files/folders/${encodeURIComponent(folderId)}/password/remove`,
        { currentPassword: currentPassword.trim() },
      );
      toast.success("Folder password removed.");
      reset();
      onChanged(false);
      onClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Could not remove folder password.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LockKeyhole aria-hidden className="size-4" />
            {hasPassword ? `Folder password — ${folderName}` : `Lock "${folderName}"`}
          </DialogTitle>
        </DialogHeader>

        <form className="grid gap-3.5" onSubmit={(e) => void handleSave(e)}>
          <p className="m-0 text-meta text-muted-foreground">
            {hasPassword
              ? "Change this folder's password or remove the lock."
              : "Protect this folder and everything inside it with its own password."}
          </p>

          {hasPassword ? (
            <label className="grid gap-1.5 text-label">
              <span>Current password</span>
              <Input
                autoComplete="current-password"
                disabled={busy}
                placeholder="Enter current password"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
              />
            </label>
          ) : null}

          <label className="grid gap-1.5 text-label">
            <span>{hasPassword ? "New password" : "Password"}</span>
            <Input
              autoComplete="new-password"
              disabled={busy}
              placeholder="At least 4 characters"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>

          <label className="grid gap-1.5 text-label">
            <span>Confirm password</span>
            <Input
              autoComplete="new-password"
              disabled={busy}
              placeholder="Re-enter password"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </label>

          {error ? (
            <p className="m-0 text-label text-destructive" role="alert">
              {error}
            </p>
          ) : null}

          <DialogFooter className="flex flex-wrap items-center justify-between gap-2 pt-1">
            {hasPassword ? (
              <Button
                disabled={busy}
                type="button"
                variant="destructive"
                onClick={() => void handleRemove()}
              >
                Remove lock
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button
                disabled={busy}
                type="button"
                variant="outline"
                onClick={() => {
                  reset();
                  onClose();
                }}
              >
                Cancel
              </Button>
              <Button disabled={busy} type="submit">
                {hasPassword ? "Update password" : "Lock folder"}
              </Button>
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type FolderPasswordGateProps = {
  folderId: string;
  folderName: string;
  onUnlocked: () => void;
};

export function FolderPasswordGate({
  folderId,
  folderName,
  onUnlocked,
}: FolderPasswordGateProps) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!password.trim()) {
      setError("Enter the folder password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await postFolderLock(
        `/api/files/folders/${encodeURIComponent(folderId)}/password/unlock`,
        { password: password.trim() },
      );
      setPassword("");
      onUnlocked();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Wrong folder password.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto grid w-full max-w-sm justify-items-center gap-4 py-16 text-center">
      <div className="flex size-12 items-center justify-center rounded-2xl border border-border bg-card">
        <ShieldCheck aria-hidden className="size-6 text-muted-foreground" />
      </div>
      <div className="grid gap-1">
        <h1 className="m-0 font-heading text-headline font-semibold">
          {folderName}
        </h1>
        <p className="m-0 text-meta text-muted-foreground">
          This folder is protected with a password.
        </p>
      </div>
      <form
        className="grid w-full gap-3 text-left"
        onSubmit={(e) => void handleSubmit(e)}
      >
        <Input
          autoFocus
          autoComplete="current-password"
          disabled={busy}
          placeholder="Folder password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error ? (
          <p className="m-0 text-label text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Button className="w-full" disabled={busy} type="submit">
          {busy ? "Unlocking..." : "Unlock folder"}
        </Button>
      </form>
    </div>
  );
}
