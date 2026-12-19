"use client";

import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { errorMessage } from "@/lib/errors";
import { defaultSettings, type AppSettings } from "./types";

export function useSettings() {
  const { settings: repo, userId, config } = useFlipKit();
  const isLocal = config.mode === "local";
  const [remoteSettings, setRemoteSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  const liveSettings = useLiveQuery(
    async () => (isLocal ? repo.get(userId) : null),
    [repo, userId, isLocal],
    undefined,
  );

  const refresh = useCallback(async () => {
    if (isLocal) return;
    try {
      setRemoteSettings(await repo.get(userId));
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load settings."));
    }
  }, [repo, userId, isLocal]);

  useEffect(() => {
    if (isLocal) return;
    let cancelled = false;
    repo
      .get(userId)
      .then((next) => {
        if (!cancelled) {
          setRemoteSettings(next);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(errorMessage(err, "Could not load settings."));
      });
    return () => {
      cancelled = true;
    };
  }, [repo, userId, isLocal]);

  const settings = isLocal
    ? (liveSettings ?? defaultSettings)
    : (remoteSettings ?? defaultSettings);
  const loading = isLocal
    ? liveSettings === undefined
    : remoteSettings === null && error === null;
  return { settings, loading, error, refresh };
}
