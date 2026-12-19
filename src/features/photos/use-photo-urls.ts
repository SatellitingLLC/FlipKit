"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { PhotoRecord, PhotoRepository } from "./types";

type CacheEntry = {
  source: string;
  url: string;
  objectUrl: boolean;
};

export type PhotoUrlState = {
  urls: Record<string, string>;
  error: string | null;
  retry: () => void;
  retryPhoto: (photoId: string) => void;
};

function sameUrlMap(
  previous: Record<string, string>,
  next: Record<string, string>,
): boolean {
  const previousKeys = Object.keys(previous);
  const nextKeys = Object.keys(next);
  if (previousKeys.length !== nextKeys.length) return false;
  return nextKeys.every((key) => previous[key] === next[key]);
}

/** Stable cache key for a photo's resolved display source. */
export function photoSourceKey(photo: PhotoRecord, forceBlob = false): string {
  if (photo.url && !forceBlob) return `url:${photo.url}`;
  return `blob:${photo.storagePath ?? photo.id}:${photo.role}:${photo.sizeBytes}:${photo.sortOrder}`;
}

/**
 * Resolves display URLs for photo records. Photos that already have a signed URL
 * are used directly unless that URL fails, in which case the photo is fetched
 * through the repository (which can re-sign the storage path) and exposed as a
 * temporary object URL. Resolved object URLs stay cached for the component's
 * lifetime and are revoked only when stale or on unmount.
 */
export function usePhotoUrlState(
  photos: PhotoRecord[],
  repository: PhotoRepository,
): PhotoUrlState {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const cacheRef = useRef<Map<string, CacheEntry>>(new Map());
  const forceBlobRef = useRef<Set<string>>(new Set());

  const retry = useCallback(() => {
    setVersion((value) => value + 1);
  }, []);

  const retryPhoto = useCallback((photoId: string) => {
    forceBlobRef.current.add(photoId);
    setVersion((value) => value + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const cache = cacheRef.current;
    const desired = new Map<string, string>();
    for (const photo of photos) {
      desired.set(photo.id, photoSourceKey(photo, forceBlobRef.current.has(photo.id)));
    }

    // Drop cached URLs that are no longer needed (or whose source changed) and revoke
    // only the object URLs we own. Signed URLs are never revoked.
    for (const [id, entry] of Array.from(cache.entries())) {
      if (desired.get(id) !== entry.source) {
        if (entry.objectUrl) URL.revokeObjectURL(entry.url);
        cache.delete(id);
      }
    }

    const failures = new Set<string>();
    function publish() {
      if (cancelled) return;
      const next: Record<string, string> = {};
      for (const photo of photos) {
        const entry = cache.get(photo.id);
        if (entry) next[photo.id] = entry.url;
      }
      setUrls((previous) => (sameUrlMap(previous, next) ? previous : next));
      setError(
        failures.size > 0
          ? "Some photos could not be loaded. Check your connection and try again."
          : null,
      );
    }

    publish();

    void (async () => {
      for (const photo of photos) {
        if (cancelled) return;
        const source = desired.get(photo.id);
        if (!source) continue;
        const existing = cache.get(photo.id);
        if (existing && existing.source === source) continue;
        if (photo.url && !forceBlobRef.current.has(photo.id)) {
          cache.set(photo.id, { source, url: photo.url, objectUrl: false });
          continue;
        }
        try {
          const blob = await repository.getBlob(photo);
          if (cancelled) return;
          if (!blob) {
            failures.add(photo.id);
            continue;
          }
          const objectUrl = URL.createObjectURL(blob);
          cache.set(photo.id, { source, url: objectUrl, objectUrl: true });
        } catch {
          if (!cancelled) failures.add(photo.id);
        }
      }
      if (!cancelled) publish();
    })();

    return () => {
      cancelled = true;
    };
  }, [photos, repository, version]);

  useEffect(
    () => () => {
      for (const entry of cacheRef.current.values()) {
        if (entry.objectUrl) URL.revokeObjectURL(entry.url);
      }
      cacheRef.current.clear();
      forceBlobRef.current.clear();
    },
    [],
  );

  return { urls, error, retry, retryPhoto };
}

export function usePhotoUrlMap(
  photos: PhotoRecord[],
  repository: PhotoRepository,
): Record<string, string> {
  return usePhotoUrlState(photos, repository).urls;
}
