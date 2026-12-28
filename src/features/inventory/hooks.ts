"use client";

import { useCallback, useEffect, useState } from "react";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { errorMessage } from "@/lib/errors";
import type { PhotoRecord } from "@/features/photos/types";
import { createRequestTracker, type RequestTracker } from "./request-tracker";
import type { InventoryItem } from "./types";

const EMPTY_ITEMS: InventoryItem[] = [];
const EMPTY_PHOTOS: PhotoRecord[] = [];

/** Poll interval while any item is still being processed by AI in the background. */
export const ANALYZING_POLL_INTERVAL_MS = 3000;

/**
 * Polls `refresh` on a fixed interval while `active` is true. The next poll is
 * scheduled only after the previous one settles, so requests never overlap, and
 * the hook's request tracker ignores stale responses and post-unmount updates.
 */
function useAnalyzingPoll(active: boolean, refresh: () => Promise<void>) {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const schedule = () => {
      timer = setTimeout(() => {
        if (cancelled) return;
        void refresh()
          .catch(() => undefined)
          .finally(() => {
            if (!cancelled) schedule();
          });
      }, ANALYZING_POLL_INTERVAL_MS);
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [active, refresh]);
}

export function useInventoryItems() {
  const { inventory, userId } = useFlipKit();
  const [remoteItems, setRemoteItems] = useState<InventoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tracker] = useState<RequestTracker>(() => createRequestTracker());

  const refresh = useCallback(async () => {
    const token = tracker.next();
    setRefreshing(true);
    try {
      const items = await inventory.list(userId);
      if (!tracker.isLatest(token)) return;
      setRemoteItems(items);
      setError(null);
    } catch (err) {
      if (tracker.isLatest(token))
        setError(errorMessage(err, "Could not load inventory."));
    } finally {
      if (tracker.isLatest(token)) setRefreshing(false);
    }
  }, [inventory, userId, tracker]);

  useEffect(() => {
    const token = tracker.next();
    let active = true;
    inventory
      .list(userId)
      .then((items) => {
        if (!active || !tracker.isLatest(token)) return;
        setRemoteItems(items);
        setError(null);
      })
      .catch((err: unknown) => {
        if (active && tracker.isLatest(token)) {
          setError(errorMessage(err, "Could not load inventory."));
        }
      });
    return () => {
      active = false;
      tracker.invalidate();
    };
  }, [inventory, userId, tracker]);

  const items = remoteItems ?? EMPTY_ITEMS;
  const hasAnalyzingItems = items.some((item) => item.status === "analyzing");
  useAnalyzingPoll(hasAnalyzingItems, refresh);
  const loading = remoteItems === null && error === null;
  return { items, loading, error, refresh, refreshing };
}

export function useInventoryItem(itemId: string) {
  const { inventory, userId } = useFlipKit();
  const [remoteItem, setRemoteItem] = useState<InventoryItem | null | undefined>(
    undefined,
  );
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tracker] = useState<RequestTracker>(() => createRequestTracker());

  const refresh = useCallback(async () => {
    const token = tracker.next();
    setRefreshing(true);
    try {
      const next = await inventory.get(userId, itemId);
      if (!tracker.isLatest(token)) return;
      setRemoteItem(next);
      setError(null);
    } catch (err) {
      if (tracker.isLatest(token))
        setError(errorMessage(err, "Could not load this item."));
    } finally {
      if (tracker.isLatest(token)) setRefreshing(false);
    }
  }, [inventory, userId, itemId, tracker]);

  useEffect(() => {
    const token = tracker.next();
    let active = true;
    inventory
      .get(userId, itemId)
      .then((next) => {
        if (!active || !tracker.isLatest(token)) return;
        setRemoteItem(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (active && tracker.isLatest(token)) {
          setError(errorMessage(err, "Could not load this item."));
        }
      });
    return () => {
      active = false;
      tracker.invalidate();
    };
  }, [inventory, userId, itemId, tracker]);

  const item = remoteItem ?? null;
  useAnalyzingPoll(item?.status === "analyzing", refresh);
  const loading = remoteItem === undefined && error === null;
  return { item, loading, error, refresh, refreshing };
}

export function useItemPhotos(itemId: string) {
  const { photos, userId } = useFlipKit();
  const [remotePhotos, setRemotePhotos] = useState<PhotoRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tracker] = useState<RequestTracker>(() => createRequestTracker());

  const refresh = useCallback(async () => {
    const token = tracker.next();
    setRefreshing(true);
    try {
      const next = await photos.listByItem(userId, itemId);
      if (!tracker.isLatest(token)) return;
      setRemotePhotos(next);
      setError(null);
    } catch (err) {
      if (tracker.isLatest(token)) setError(errorMessage(err, "Could not load photos."));
    } finally {
      if (tracker.isLatest(token)) setRefreshing(false);
    }
  }, [photos, userId, itemId, tracker]);

  useEffect(() => {
    const token = tracker.next();
    let active = true;
    photos
      .listByItem(userId, itemId)
      .then((next) => {
        if (!active || !tracker.isLatest(token)) return;
        setRemotePhotos(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (active && tracker.isLatest(token)) {
          setError(errorMessage(err, "Could not load photos."));
        }
      });
    return () => {
      active = false;
      tracker.invalidate();
    };
  }, [photos, userId, itemId, tracker]);

  const list = remotePhotos ?? EMPTY_PHOTOS;
  const loading = remotePhotos === null && error === null;
  return { photos: list, loading, error, refresh, refreshing };
}
