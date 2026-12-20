"use client";

import { useCallback, useEffect, useState } from "react";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { errorMessage } from "@/lib/errors";
import type { PhotoRecord } from "@/features/photos/types";
import type { InventoryItem } from "./types";

const EMPTY_ITEMS: InventoryItem[] = [];
const EMPTY_PHOTOS: PhotoRecord[] = [];

export function useInventoryItems() {
  const { inventory, userId } = useFlipKit();
  const [remoteItems, setRemoteItems] = useState<InventoryItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const items = await inventory.list(userId);
      setRemoteItems(items);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load inventory."));
    }
  }, [inventory, userId]);

  useEffect(() => {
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
  }, [inventory, userId]);

  const items = remoteItems ?? EMPTY_ITEMS;
  const loading = remoteItems === null && error === null;
  return { items, loading, error, refresh };
}

export function useInventoryItem(itemId: string) {
  const { inventory, userId } = useFlipKit();
  const [remoteItem, setRemoteItem] = useState<InventoryItem | null | undefined>(
    undefined,
  );
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await inventory.get(userId, itemId);
      setRemoteItem(next);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load this item."));
    }
  }, [inventory, userId, itemId]);

  useEffect(() => {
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
  }, [inventory, userId, itemId]);

  const loading = remoteItem === undefined && error === null;
  return { item: remoteItem ?? null, loading, error, refresh };
}

export function useItemPhotos(itemId: string) {
  const { photos, userId } = useFlipKit();
  const [remotePhotos, setRemotePhotos] = useState<PhotoRecord[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await photos.listByItem(userId, itemId);
      setRemotePhotos(next);
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load photos."));
    }
  }, [photos, userId, itemId]);

  useEffect(() => {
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
  }, [photos, userId, itemId]);

  const list = remotePhotos ?? EMPTY_PHOTOS;
  const loading = remotePhotos === null && error === null;
  return { photos: list, loading, error, refresh };
}
