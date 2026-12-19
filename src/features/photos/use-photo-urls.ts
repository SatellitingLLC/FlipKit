"use client";

import { useEffect, useState } from "react";
import type { PhotoRecord, PhotoRepository } from "./types";

function sameUrlMap(
  previous: Record<string, string>,
  next: Record<string, string>,
): boolean {
  const previousKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (previousKeys.length !== nextKeys.length) return false;
  return nextKeys.every((key) => previous[key] === next[key]);
}

/**
 * Resolves display URLs for photo records. Photos that already have a signed URL
 * are used directly; otherwise the blob is loaded through the repository and
 * exposed through a temporary object URL.
 */
export function usePhotoUrlMap(
  photos: PhotoRecord[],
  repository: PhotoRepository,
): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];

    async function resolve() {
      const next: Record<string, string> = {};
      for (const photo of photos) {
        if (photo.url) {
          next[photo.id] = photo.url;
          continue;
        }
        try {
          const blob = await repository.getBlob(photo);
          if (blob) {
            const objectUrl = URL.createObjectURL(blob);
            created.push(objectUrl);
            next[photo.id] = objectUrl;
          }
        } catch {
          // Leave this photo unresolved; other photos can still display.
        }
      }
      if (cancelled) {
        for (const url of created) URL.revokeObjectURL(url);
        return;
      }
      // Preserve existing URLs for unchanged records and skip state updates when nothing changed.
      setUrls((previous) => {
        const merged: Record<string, string> = {};
        for (const photo of photos) {
          const resolved = next[photo.id] ?? previous[photo.id];
          if (resolved) merged[photo.id] = resolved;
        }
        return sameUrlMap(previous, merged) ? previous : merged;
      });
    }

    void resolve();
    return () => {
      cancelled = true;
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [photos, repository]);

  return urls;
}
