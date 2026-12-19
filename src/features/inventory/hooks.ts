"use client";

import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { errorMessage } from "@/lib/errors";
import type { PhotoRecord } from "@/features/photos/types";
import type { InventoryItem } from "./types";

const EMPTY_ITEMS: InventoryItem[] = [];
const EMPTY_PHOTOS: PhotoRecord[] = [];

export function useInventoryItems() {
  const { inventory, userId, config } = useFlipKit();
  const isLocal = config.mode === "local";
  const [remoteItems, setRemoteItems] = useState<InventoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const liveItems = useLiveQuery(
    async () => (isLocal ? inventory.list(userId) : []),
    [inventory, userId, isLocal],
    undefined,
  );

  const refresh = useCallback(async () => {
    if (isLocal) return;
    try {
      const items = await inventory.list(userId);
      setRemoteItems(items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load inventory."));
    }
  }, [inventory, userId, isLocal]);

  useEffect(() => {
    if (isLocal) return;
    let cancelled = false;
    inventory
      .list(userId)
      .then((items) => {
        if (!cancelled) {
          setRemoteItems(items);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, "Could not load inventory."));
      });
    return () => {
      cancelled = true;
    };
  }, [inventory, userId, isLocal]);

  const items = isLocal ? (liveItems ?? EMPTY_ITEMS) : (remoteItems ?? EMPTY_ITEMS);
  const loading = isLocal
    ? liveItems === undefined
    : remoteItems === null && error === null;
  return { items, loading, error, refresh };
}

export function useInventoryItem(itemId: string) {
  const { inventory, userId, config } = useFlipKit();
  const isLocal = config.mode === "local";
  const [remoteItem, setRemoteItem] = useState<InventoryItem | null | undefined>(
    undefined,
  );
  const [error, setError] = useState<string | null>(null);

  const liveItem = useLiveQuery(
    async () => (isLocal ? inventory.get(userId, itemId) : null),
    [inventory, userId, itemId, isLocal],
    undefined,
  );

  const refresh = useCallback(async () => {
    if (isLocal) return;
    try {
      const next = await inventory.get(userId, itemId);
      setRemoteItem(next);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load this item."));
    }
  }, [inventory, userId, itemId, isLocal]);

  useEffect(() => {
    if (isLocal) return;
    let cancelled = false;
    inventory
      .get(userId, itemId)
      .then((next) => {
        if (!cancelled) {
          setRemoteItem(next);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, "Could not load this item."));
      });
    return () => {
      cancelled = true;
    };
  }, [inventory, userId, itemId, isLocal]);

  const item = isLocal ? liveItem : remoteItem;
  const loading = isLocal
    ? liveItem === undefined
    : remoteItem === undefined && error === null;
  return { item: item ?? null, loading, error, refresh };
}

export function useItemPhotos(itemId: string) {
  const { photos, userId, config } = useFlipKit();
  const isLocal = config.mode === "local";
  const [remotePhotos, setRemotePhotos] = useState<PhotoRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const livePhotos = useLiveQuery(
    async () => (isLocal ? photos.listByItem(userId, itemId) : []),
    [photos, userId, itemId, isLocal],
    undefined,
  );

  const refresh = useCallback(async () => {
    if (isLocal) return;
    try {
      const next = await photos.listByItem(userId, itemId);
      setRemotePhotos(next);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load photos."));
    }
  }, [photos, userId, itemId, isLocal]);

  useEffect(() => {
    if (isLocal) return;
    let cancelled = false;
    photos
      .listByItem(userId, itemId)
      .then((next) => {
        if (!cancelled) {
          setRemotePhotos(next);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, "Could not load photos."));
      });
    return () => {
      cancelled = true;
    };
  }, [photos, userId, itemId, isLocal]);

  const list = isLocal ? (livePhotos ?? EMPTY_PHOTOS) : (remotePhotos ?? EMPTY_PHOTOS);
  const loading = isLocal
    ? livePhotos === undefined
    : remotePhotos === null && error === null;
  return { photos: list, loading, error, refresh };
}
