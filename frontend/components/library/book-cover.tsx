"use client";

/* The real cover comes from Open Library when the book has an ISBN; the plain <img> avoids
   adding the remote host to next/image just for a cover that may not exist. */
/* eslint-disable @next/next/no-img-element */

import { useState } from "react";

import { cn } from "@/lib/utils";

type Palette = { from: string; via: string; to: string; accent: string };

/** Warm, editorial cover palettes (used when there is no ISBN or the cover cannot load). */
const PALETTES: Palette[] = [
  { from: "#1e1b4b", via: "#4338ca", to: "#111827", accent: "#fde68a" },
  { from: "#134e4a", via: "#0f766e", to: "#042f2e", accent: "#fef3c7" },
  { from: "#4c0519", via: "#be123c", to: "#1f0710", accent: "#fde68a" },
  { from: "#451a03", via: "#b45309", to: "#1c0a02", accent: "#fef3c7" },
  { from: "#172554", via: "#2563eb", to: "#0b1220", accent: "#bfdbfe" },
  { from: "#3b0764", via: "#7e22ce", to: "#1a052e", accent: "#f3e8ff" },
  { from: "#0f172a", via: "#475569", to: "#020617", accent: "#facc15" },
  { from: "#052e16", via: "#15803d", to: "#021a0c", accent: "#dcfce7" },
];

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

/** Open Library cover URL for a valid ISBN-10 / ISBN-13, or null when the ISBN is missing. */
export function bookCoverUrl(isbn?: string | null): string | null {
  const clean = (isbn ?? "").replace(/[^0-9Xx]/g, "");
  if (clean.length < 10) return null;
  return `https://covers.openlibrary.org/b/isbn/${clean}-L.jpg?default=false`;
}

type Props = {
  title: string;
  author?: string | null;
  isbn?: string | null;
  /** Smaller typography for thumbnails (loans, reminder cards). */
  compact?: boolean;
  className?: string;
};

/**
 * A 3:4 book cover. Tries the real cover from the ISBN first, then falls back to a
 * designed cover (deterministic colour, serif title, author) so no card is ever blank.
 */
export function BookCover({ title, author, isbn, compact = false, className }: Props) {
  const coverUrl = bookCoverUrl(isbn);
  // Store the URL that failed: editing the ISBN gives the same mounted card a fresh chance.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const showImage = Boolean(coverUrl) && failedUrl !== coverUrl;
  const palette = PALETTES[hashString(`${title}${author ?? ""}`) % PALETTES.length];
  const titleSize = compact
    ? title.length > 34
      ? "0.5rem"
      : title.length > 18
        ? "0.58rem"
        : "0.68rem"
    : title.length > 56
      ? "0.9rem"
      : title.length > 36
        ? "1.05rem"
        : title.length > 20
          ? "1.2rem"
          : "1.4rem";

  return (
    <div
      className={cn("relative h-full w-full overflow-hidden", className)}
      style={showImage ? undefined : { backgroundImage: `linear-gradient(145deg, ${palette.from} 0%, ${palette.via} 55%, ${palette.to} 100%)` }}
    >
      {showImage ? (
        <img
          src={coverUrl ?? undefined}
          alt={`Cover of ${title}`}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover"
          onError={() => setFailedUrl(coverUrl)}
        />
      ) : (
        <div className={cn("flex h-full w-full flex-col justify-between", compact ? "p-1.5" : "p-[9%]")}>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage:
                "radial-gradient(circle at 82% 8%, rgba(255,255,255,0.22), transparent 34%), linear-gradient(90deg, rgba(0,0,0,0.24) 0%, transparent 6%, transparent 94%, rgba(0,0,0,0.2) 100%)",
            }}
          />
          {!compact && (
            <div className="relative flex items-center justify-between text-[7px] font-semibold uppercase tracking-[0.26em] text-white/70 xl:text-[8px]">
              <span>LibraIA</span>
              <span>Reading edition</span>
            </div>
          )}
          <div className="relative my-auto">
            <div className="mb-2 h-px w-6" style={{ backgroundColor: palette.accent }} />
            <p
              className="line-clamp-4 font-serif font-bold leading-[1.14] text-white drop-shadow-sm"
              style={{ fontSize: titleSize }}
              title={title}
            >
              {title}
            </p>
            <div className={cn("mt-2 h-px w-8 opacity-80", compact && "mt-1 w-4")} style={{ backgroundColor: palette.accent }} />
          </div>
          <div className="relative">
            <p
              className={cn(
                "line-clamp-2 font-semibold uppercase tracking-[0.14em] text-white/80",
                compact ? "text-[5px]" : "text-[9px] xl:text-[10px]",
              )}
            >
              {author || "Unknown author"}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
