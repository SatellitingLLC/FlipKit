"use client";

import { useCallback, useEffect, useState } from "react";
import { useFlipKit } from "@/components/providers/workspace-provider";
import {
  createRequestTracker,
  type RequestTracker,
} from "@/features/inventory/request-tracker";
import { errorMessage } from "@/lib/errors";
import { defaultSettings, type AppSettings } from "./types";

export function useSettings() {
  const { settings: repo, userId } = useFlipKit();
  const [remoteSettings, setRemoteSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [tracker] = useState<RequestTracker>(() => createRequestTracker());

  const refresh = useCallback(async () => {
    const token = tracker.next();
    setRefreshing(true);
    try {
      const next = await repo.get(userId);
      if (!tracker.isLatest(token)) return;
      setRemoteSettings(next);
      setError(null);
    } catch (err) {
      if (tracker.isLatest(token))
        setError(errorMessage(err, "Could not load settings."));
    } finally {
      if (tracker.isLatest(token)) setRefreshing(false);
    }
  }, [repo, userId, tracker]);

  useEffect(() => {
    const token = tracker.next();
    let active = true;
    repo
      .get(userId)
      .then((next) => {
        if (!active || !tracker.isLatest(token)) return;
        setRemoteSettings(next);
        setError(null);
      })
      .catch((err: unknown) => {
        if (active && tracker.isLatest(token)) {
          setError(errorMessage(err, "Could not load settings."));
        }
      });
    return () => {
      active = false;
      tracker.invalidate();
    };
  }, [repo, userId, tracker]);

  const settings = remoteSettings ?? defaultSettings;
  const loading = remoteSettings === null && error === null;
  return { settings, loading, error, refresh, refreshing };
}
