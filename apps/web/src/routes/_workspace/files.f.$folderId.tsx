import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import {
  createFileRoute,
  notFound,
  redirect,
  useRouter,
} from "@tanstack/react-router";

import { ApiError, isStorageBusy } from "@/lib/api";
import { filesQuery } from "@/src/queries";
import { FilesView } from "@/src/workspace/files/files-view";
import { FolderPasswordGate } from "@/src/workspace/files/folder-password-dialog";
import { WorkspaceLoading } from "@/src/workspace/workspace-loading";

function UnlockedFolderPage({ folderId }: { folderId: string }) {
  const { data } = useSuspenseQuery(filesQuery(folderId));
  return <FilesView {...data} currentPath={`/files/f/${folderId}`} />;
}

function FolderPage() {
  const { folderId } = Route.useParams();
  const loaderData = Route.useLoaderData();
  const queryClient = useQueryClient();
  const router = useRouter();

  if (loaderData?.lockedFolder) {
    return (
      <FolderPasswordGate
        folderId={loaderData.lockedFolder.folderId}
        folderName={loaderData.lockedFolder.folderName}
        onUnlocked={() => {
          void queryClient.invalidateQueries({
            queryKey: filesQuery(folderId).queryKey,
          });
          void router.invalidate();
        }}
      />
    );
  }

  return <UnlockedFolderPage folderId={folderId} />;
}

export const Route = createFileRoute("/_workspace/files/f/$folderId")({
  /**
   * The folder's listing, or the page that fits why it can't be shown:
   * storage busy, missing, or someone else's (which reads as missing).
   */
  // Redirects for missing, trashed, and unavailable folders before loading.
  // fallow-ignore-next-line complexity
  loader: async ({ context, params: { folderId } }) => {
    try {
      const props = await context.queryClient.ensureQueryData(
        filesQuery(folderId),
      );
      if (props.listing.currentFolder.isFilesRoot) {
        throw redirect({ to: "/files" });
      }
      if (props.listing.currentFolder.locked) {
        // Locked's pages keep what they load apart, so Lock can forget it.
        context.queryClient.removeQueries({
          queryKey: filesQuery(folderId).queryKey,
        });
        throw redirect({ href: `/locked/f/${folderId}` });
      }
      return { lockedFolder: null };
    } catch (error) {
      if (!(error instanceof ApiError)) throw error;
      if (error.code === "FOLDER_PASSWORD_LOCKED") {
        const details = error.body?.details as
          | { folderId?: string; folderName?: string }
          | undefined;
        return {
          lockedFolder: {
            folderId: details?.folderId ?? folderId,
            folderName: details?.folderName ?? "Protected folder",
          },
        };
      }
      if (error.code === "LOCKED") {
        throw redirect({ href: `/locked/f/${folderId}` });
      }
      if (isStorageBusy(error)) {
        throw redirect({
          to: "/files/storage-unavailable",
          search: { folderId },
        });
      }
      if (error.code === "FOLDER_NOT_FOUND") {
        throw notFound();
      }
      throw redirect({
        href: `/files?error=${encodeURIComponent(error.message)}`,
      });
    }
  },
  pendingComponent: WorkspaceLoading,
  component: FolderPage,
});
