"use client";

import { useCallback, useEffect, useState } from "react";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { errorMessage } from "@/lib/errors";
import { defaultSettings, type AppSettings } from "./types";

export function useSettings() {
  const { settings: repo, userId } = useFlipKit();
  const [remoteSettings, setRemoteSettings] = useState<AppSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setRemoteSettings(await repo.get(userId));
      setError(null);
    } catch (err) {
      setError(errorMessage(err, "Could not load settings."));
    }
  }, [repo, userId]);

  useEffect(() => {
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
  }, [repo, userId]);

  const settings = remoteSettings ?? defaultSettings;
  const loading = remoteSettings === null && error === null;
  return { settings, loading, error, refresh };
}
