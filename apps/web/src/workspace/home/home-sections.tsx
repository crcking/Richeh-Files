import { AppLink } from "@/components/app-link";
import { ArrowRight, Link2 } from "lucide-react";

import { DashboardItemContextMenu } from "@/src/dashboard-context-menu";
import { useTime } from "@/components/time-provider";
import {
  ItemIcon,
  ItemPreview,
  thumbnailUrlFor,
} from "@/components/file-list/file-list";
import { MiddleName } from "@/components/file-list/middle-name";
import { formatRelativeTime, formatTimeUntil } from "@/lib/time";
import { cn } from "@staaash/ui/utils";

import type { RecentClientItem } from "../recent/recent-helpers";
import { PinnedChips } from "../workspace-list-parts";
import {
  liveItemMenu,
  useWorkspaceItemActions,
} from "../use-workspace-item-actions";

export type HomeShare = {
  id: string;
  name: string;
  kind: "file" | "folder";
  mimeType?: string;
  downloadDisabled: boolean;
  hasPassword: boolean;
  expiresAt: string | null;
};

function SectionTitle({
  title,
  href,
  linkLabel,
}: {
  title: string;
  href?: string;
  linkLabel?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 className="m-0 font-sans text-body font-semibold">{title}</h2>
      {href ? (
        <AppLink
          className="inline-flex items-center gap-1 rounded-sm text-meta text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          href={href}
        >
          {linkLabel}
          <ArrowRight aria-hidden className="size-3.5" />
        </AppLink>
      ) : null}
    </div>
  );
}

/** Pick up where you left off, Pinned, and Shared links. */
export function HomeSections({
  pickUp,
  pinned,
  shares,
}: {
  pickUp: RecentClientItem[];
  pinned: RecentClientItem[];
  shares: HomeShare[];
}) {
  const { now, timeZone } = useTime();
  const actions = useWorkspaceItemActions("/home");

  const menuFor = (item: RecentClientItem) =>
    liveItemMenu(actions, item, [item]);

  return (
    <div className="grid gap-7">
      {pickUp.length > 0 ? (
        <section aria-labelledby="home-pick-up" className="grid gap-3">
          <h2
            className="m-0 font-sans text-body font-semibold"
            id="home-pick-up"
          >
            Pick up where you left off
          </h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 3xl:grid-cols-6">
            {pickUp.map((item, index) => (
              <DashboardItemContextMenu groups={menuFor(item)} key={item.id}>
                <button
                  className={cn(
                    "grid min-w-0 cursor-pointer overflow-hidden rounded-xl border border-border bg-card text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring",
                    // The fifth and sixth only fill the wide row.
                    index >= 4 && "hidden 3xl:grid",
                  )}
                  type="button"
                  onClick={() => actions.open(item)}
                >
                  <ItemPreview
                    className="aspect-video rounded-none"
                    item={{ ...item, thumbnailUrl: thumbnailUrlFor(item) }}
                  />
                  <span className="flex min-w-0 items-start gap-2 px-3 py-2.5">
                    <ItemIcon
                      className="mt-0.5 size-4 [&_svg]:size-4"
                      item={item}
                    />
                    <span className="grid min-w-0">
                      <MiddleName
                        className="text-body font-medium"
                        name={item.name}
                      />
                      <span className="truncate text-label text-muted-foreground">
                        {formatRelativeTime(item.at, now, timeZone, "long")}
                      </span>
                    </span>
                  </span>
                </button>
              </DashboardItemContextMenu>
            ))}
          </div>
        </section>
      ) : null}

      {pinned.length > 0 ? (
        <section aria-labelledby="home-pinned" className="grid gap-3">
          <SectionTitle
            href="/favorites"
            linkLabel="Favorites"
            title="Pinned"
          />
          <PinnedChips
            id="home-pinned"
            items={pinned}
            menuFor={menuFor}
            onOpen={actions.open}
          />
        </section>
      ) : null}

      <section aria-labelledby="home-shared" className="grid min-w-0 gap-2">
        <SectionTitle
          href="/shared"
          linkLabel="Manage"
          title="Shared links"
        />
        {shares.length === 0 ? (
          <p className="m-0 py-6 text-meta text-muted-foreground">
            No active links. Choose Share on any file or folder.
          </p>
        ) : (
          <ul className="m-0 grid list-none gap-px p-0">
            {shares.map((share) => (
              <li key={share.id}>
                <AppLink
                  className="grid min-h-12 grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2 py-1.5 outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
                  href={`/shared#${share.id}`}
                >
                  <ItemIcon item={share} />
                  <span className="grid min-w-0">
                    <MiddleName
                      className="text-body font-medium"
                      name={share.name}
                    />
                    <span className="truncate text-label text-muted-foreground">
                      {share.hasPassword ? "Password, " : ""}
                      {share.downloadDisabled ? "view only, " : ""}
                      {share.expiresAt
                        ? `expires in ${formatTimeUntil(share.expiresAt, now)}`
                        : "never expires"}
                    </span>
                  </span>
                  <Link2
                    aria-hidden
                    className="size-4 text-muted-foreground"
                  />
                </AppLink>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
