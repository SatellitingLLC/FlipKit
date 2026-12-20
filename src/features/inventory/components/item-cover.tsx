"use client";

/* eslint-disable @next/next/no-img-element */
import { ImageIcon } from "lucide-react";
import { useMemo } from "react";
import { useItemPhotos } from "@/features/inventory/hooks";
import { groupPhotoSlots, type GallerySlot } from "@/features/photos/types";
import { usePhotoUrlState } from "@/features/photos/use-photo-urls";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { cn } from "@/lib/utils";

export function pickCoverSlot(slots: GallerySlot[]): GallerySlot | null {
  if (slots.length === 0) return null;
  return slots[0] ?? null;
}

export function ItemCover({
  itemId,
  title,
  className,
  imageClassName,
  preferOriginal = false,
}: {
  itemId: string;
  title: string;
  className?: string;
  imageClassName?: string;
  preferOriginal?: boolean;
}) {
  const { photos: photosRepo } = useFlipKit();
  const { photos, loading } = useItemPhotos(itemId);
  const record = useMemo(() => {
    const slot = pickCoverSlot(groupPhotoSlots(photos));
    return slot ? (preferOriginal ? slot.original : slot.display) : null;
  }, [photos, preferOriginal]);
  const coverPhotos = useMemo(() => (record ? [record] : []), [record]);
  const { urls, retryPhoto } = usePhotoUrlState(coverPhotos, photosRepo);
  const url = record ? urls[record.id] : undefined;

  if (loading) {
    return <div className={cn("shimmer bg-canvas", className)} aria-hidden="true" />;
  }

  if (!url) {
    return (
      <div
        className={cn(
          "paper-grid flex items-center justify-center bg-gradient-to-br from-sage/70 via-canvas to-tangerine-soft/60 text-forest/35",
          className,
        )}
        role="img"
        aria-label={`${title} — no photo yet`}
      >
        <ImageIcon className="size-9" strokeWidth={1.5} />
      </div>
    );
  }

  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      decoding="async"
      className={cn("size-full object-cover", imageClassName, className)}
      onError={() => {
        if (record) retryPhoto(record.id);
      }}
    />
  );
}
