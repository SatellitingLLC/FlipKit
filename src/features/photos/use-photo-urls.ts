"use client";

import { useEffect, useState } from "react";
import type { PhotoRecord, PhotoRepository } from "./types";

/**
 * Resolves display URLs for photo records. Connected photos already have signed URLs;
 * local IndexedDB blobs are loaded and exposed through temporary object URLs.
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
        const blob = await repository.getBlob(photo);
        if (blob) {
          const objectUrl = URL.createObjectURL(blob);
          created.push(objectUrl);
          next[photo.id] = objectUrl;
        }
      }
      if (cancelled) {
        for (const url of created) URL.revokeObjectURL(url);
        return;
      }
      // Preserve existing URLs for unchanged records to avoid image flicker.
      setUrls((previous) => {
        const merged: Record<string, string> = {};
        for (const photo of photos) {
          const resolved = next[photo.id] ?? previous[photo.id];
          if (resolved) merged[photo.id] = resolved;
        }
        return merged;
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
