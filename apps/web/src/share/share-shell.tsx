import { appPath } from "@/lib/app-path";
import type React from "react";
import { useQuery } from "@tanstack/react-query";

import { DriveGlyph } from "@staaash/ui/drive-glyph";
import { cn } from "@staaash/ui/utils";

import { entryQuery } from "@/src/queries";
import { Transfers } from "@/src/workspace/transfers";

export const useShareBranding = () => {
  const data = useQuery(entryQuery).data as
    | {
        instanceName?: string;
        shareBrandName?: string | null;
        shareLogoUrl?: string | null;
      }
    | undefined;
  return {
    instanceName: data?.instanceName ?? "Richeh Files",
    shareBrandName: data?.shareBrandName?.trim() || null,
    shareLogoUrl: data?.shareLogoUrl ?? null,
  };
};

export const useInstanceName = () => {
  const branding = useShareBranding();
  return branding.shareBrandName ?? branding.instanceName;
};

/**
 * Every public page: ambient animated backdrop, frosted header with custom
 * prominent logo + brand name (configurable in Settings and per share link),
 * and no app footer.
 */
export function ShareShell({
  children,
  brandName,
  width = "wide",
  label = "Shared with you",
}: {
  children: React.ReactNode;
  /** Per-share header name overriding the global setting. */
  brandName?: string | null;
  width?: "narrow" | "wide";
  /** A word on the right of the header; null leaves it out. */
  label?: string | null;
}) {
  const branding = useShareBranding();
  const displayName =
    brandName?.trim() || branding.shareBrandName || branding.instanceName;

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-clip bg-background">
      {/* Subtle animated ambient background */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      >
        <div className="share-dot-bg absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_78%)]" />
        <div className="share-orb-primary absolute -top-44 -left-32 size-[34rem] rounded-full blur-3xl will-change-transform" />
        <div className="share-orb-secondary absolute top-1/3 -right-40 size-[30rem] rounded-full blur-3xl will-change-transform" />
      </div>

      <header className="sticky top-0 z-20 border-b border-border/50 bg-background/72 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-3.5 px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {branding.shareLogoUrl ? (
              <img
                alt={displayName}
                className="h-10 w-auto max-w-44 shrink-0 object-contain transition-transform duration-300 hover:scale-[1.03] motion-reduce:transition-none"
                src={appPath(branding.shareLogoUrl)}
              />
            ) : (
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border/70 bg-card/90 shadow-xs transition-transform duration-300 hover:scale-[1.04] motion-reduce:transition-none">
                <DriveGlyph className="size-6" />
              </span>
            )}
            <span className="min-w-0 truncate font-heading text-xl font-semibold tracking-tight text-foreground">
              {displayName}
            </span>
          </div>
          {label ? (
            <span className="ms-auto inline-flex shrink-0 items-center gap-2 rounded-full border border-border/70 bg-card/80 px-3 py-1 text-label font-medium text-muted-foreground shadow-xs backdrop-blur-sm">
              <span
                aria-hidden
                className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse"
              />
              {label}
            </span>
          ) : null}
          {typeof window !== "undefined" && window.staaashDownloads ? (
            <Transfers />
          ) : null}
        </div>
      </header>

      <main
        className={cn(
          "relative mx-auto grid w-full flex-1 content-start gap-6 px-5 pt-8 pb-16",
          width === "narrow" ? "max-w-md" : "max-w-6xl",
        )}
      >
        {children}
      </main>
    </div>
  );
}
