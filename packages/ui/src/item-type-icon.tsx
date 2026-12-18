import {
  Archive,
  Box,
  File,
  FileText,
  Folder,
  Image,
  Music,
  Video,
  type LucideIcon,
} from "lucide-react";
import { useId, type CSSProperties } from "react";

import type { ItemVisual, ItemVisualKind } from "./item-visuals";

const itemVisualIconMap: Record<ItemVisualKind, LucideIcon> = {
  archive: Archive,
  audio: Music,
  file: File,
  folder: Folder,
  image: Image,
  model: Box,
  pdf: FileText,
  text: FileText,
  video: Video,
};

/**
 * Zima-inspired golden folder icon with a clean white paper sheet peeking out
 * from behind the front pocket. Supports custom tint colors and optional overlay icons.
 */
export function FolderGlyph({
  className,
  color,
  icon: CustomIcon,
  size,
}: {
  className?: string;
  color?: string | null;
  icon?: LucideIcon;
  size?: number;
}) {
  const id = useId().replace(/:/g, "");
  const backId = `folder-back-${id}`;
  const frontId = `folder-front-${id}`;
  const highlightId = `folder-edge-${id}`;

  const backTop = color
    ? `color-mix(in oklab, ${color} 86%, white)`
    : "#f6a818";
  const backBottom = color
    ? `color-mix(in oklab, ${color} 88%, black)`
    : "#db7d00";
  const frontTop = color
    ? `color-mix(in oklab, ${color} 78%, white)`
    : "#ffc32b";
  const frontMid = color ?? "#f89f0c";
  const frontBottom = color
    ? `color-mix(in oklab, ${color} 86%, black)`
    : "#e37b00";

  return (
    <span
      className={
        className
          ? `relative inline-flex shrink-0 items-center justify-center ${className}`
          : "relative inline-flex shrink-0 items-center justify-center"
      }
      style={
        size !== undefined
          ? { width: size, height: Math.round(size * 0.84) }
          : undefined
      }
    >
      <svg
        aria-hidden
        className="size-full overflow-visible"
        viewBox="0 0 100 84"
      >
        <defs>
          <linearGradient id={backId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={backTop} />
            <stop offset="100%" stopColor={backBottom} />
          </linearGradient>
          <linearGradient id={frontId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={frontTop} />
            <stop offset="55%" stopColor={frontMid} />
            <stop offset="100%" stopColor={frontBottom} />
          </linearGradient>
          <linearGradient id={highlightId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="rgba(255,255,255,0.45)" />
            <stop offset="100%" stopColor="rgba(255,255,255,0)" />
          </linearGradient>
        </defs>
        {/* Back folder tab + body */}
        <path
          d="M2 14C2 8.5 6.5 4 12 4H34.5C38.6 4 42.3 5.9 44.6 9.1L47.1 12.6C48.3 14.1 50.1 15 52 15H88C93.5 15 98 19.5 98 25V70C98 76.6 92.6 82 86 82H14C7.4 82 2 76.6 2 70V14Z"
          fill={`url(#${backId})`}
        />
        {/* Crisp white paper sheet peeking out */}
        <rect
          x="7"
          y="18.5"
          width="86"
          height="22"
          rx="4.5"
          fill="#ffffff"
        />
        {/* Front golden folder pocket */}
        <path
          d="M2 31C2 26.6 5.6 23 10 23H90C94.4 23 98 26.6 98 31V70C98 76.6 92.6 82 86 82H14C7.4 82 2 76.6 2 70V31Z"
          fill={`url(#${frontId})`}
        />
        {/* Subtle top rim highlight */}
        <path
          d="M10 23.5H90C94.1 23.5 97.5 26.9 97.5 31V32.5C97.5 28.4 94.1 25 90 25H10C5.9 25 2.5 28.4 2.5 32.5V31C2.5 26.9 5.9 23.5 10 23.5Z"
          fill={`url(#${highlightId})`}
        />
      </svg>
      {CustomIcon ? (
        <CustomIcon
          aria-hidden
          className="pointer-events-none absolute top-[57%] left-1/2 size-[36%] -translate-x-1/2 -translate-y-1/2 text-white/95 drop-shadow-[0_1px_1px_rgba(0,0,0,0.2)]"
          strokeWidth={2}
        />
      ) : null}
    </span>
  );
}

export function ItemTypeIcon({
  className = "inline-flex size-6.5 shrink-0 items-center justify-center rounded-sm lg:size-7.5",
  icon,
  size = 14,
  tone = "filled",
  color,
  visual,
}: {
  className?: string;
  icon?: LucideIcon;
  size?: number;
  tone?: "filled" | "plain";
  /** Overrides the type color, for colored folders. */
  color?: string;
  visual: ItemVisual;
}) {
  if (visual.kind === "folder") {
    return (
      <span
        aria-label={visual.label}
        className={className}
        title={visual.label}
      >
        <FolderGlyph color={color} icon={icon} size={size} />
      </span>
    );
  }

  const Icon = icon ?? itemVisualIconMap[visual.kind];
  const filled = tone === "filled";
  const style: CSSProperties = {
    color: color ?? visual.color,
    ...(filled ? { background: visual.background } : {}),
  };

  return (
    <span
      aria-label={visual.label}
      className={className}
      style={style}
      title={visual.label}
    >
      <Icon size={size} strokeWidth={1.8} color="currentColor" aria-hidden />
    </span>
  );
}
