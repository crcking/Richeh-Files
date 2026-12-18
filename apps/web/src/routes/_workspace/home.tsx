import { useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";

import { favoritesQuery } from "@/src/queries";
import { FavoritesView } from "@/src/workspace/favorites/favorites-view";
import { WorkspaceLoading } from "@/src/workspace/workspace-loading";

function HomePage() {
  const { data } = useSuspenseQuery(favoritesQuery);
  return (
    <FavoritesView
      currentPath="/home"
      items={data.items}
      title="Home"
      total={data.total}
    />
  );
}

export const Route = createFileRoute("/_workspace/home")({
  loader: ({ context }) => context.queryClient.ensureQueryData(favoritesQuery),
  pendingComponent: WorkspaceLoading,
  component: HomePage,
});
