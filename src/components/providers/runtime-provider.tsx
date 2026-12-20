"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { Toaster } from "sonner";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PublicConfig } from "@/lib/config/types";
import { createFlipKitBrowserClient } from "@/lib/supabase/client";

type RuntimeContextValue = {
  config: PublicConfig | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
  supabase: SupabaseClient | null;
};

const RuntimeContext = createContext<RuntimeContextValue | null>(null);

export function RuntimeProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/config", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok)
          throw new Error(`Configuration request failed (${response.status}).`);
        return (await response.json()) as PublicConfig;
      })
      .then((next) => {
        if (cancelled) return;
        setConfig(next);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : "FlipKit could not load its configuration.",
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  }, []);

  const supabase = useMemo(() => {
    if (!config?.supabase) return null;
    return createFlipKitBrowserClient(config.supabase.url, config.supabase.anonKey);
  }, [config]);

  if (loading && !config) {
    return <RuntimeSplash />;
  }

  if (error || !config) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas px-5 text-ink">
        <div
          className="w-full max-w-md rounded-3xl border border-line bg-paper p-7 text-center shadow-soft"
          role="alert"
        >
          <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-2xl bg-tangerine/15 text-2xl">
            !
          </div>
          <h1 className="font-display text-2xl font-semibold">FlipKit could not start</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {error ?? "Runtime configuration is unavailable."}
          </p>
          <button
            type="button"
            onClick={reload}
            className="mt-5 inline-flex h-11 items-center justify-center rounded-full bg-forest px-6 text-sm font-semibold text-paper transition hover:bg-forest/90"
          >
            Try again
          </button>
        </div>
      </main>
    );
  }

  return (
    <RuntimeContext.Provider value={{ config, loading, error, reload, supabase }}>
      {children}
      <Toaster
        position="top-center"
        toastOptions={{
          style: {
            borderRadius: "16px",
            border: "1px solid var(--color-line)",
            background: "var(--color-paper)",
            color: "var(--color-ink)",
            fontFamily: "var(--font-sans)",
          },
        }}
      />
    </RuntimeContext.Provider>
  );
}

export function RuntimeSplash() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-forest text-paper">
      <div className="flex flex-col items-center gap-4">
        <div className="flex items-center gap-2.5">
          <span className="flex size-10 items-center justify-center rounded-2xl bg-tangerine font-display text-2xl font-bold text-ink">
            F
          </span>
          <span className="font-display text-3xl font-semibold tracking-tight">
            FlipKit
          </span>
        </div>
        <span
          role="status"
          aria-live="polite"
          className="loading-dots text-xs font-semibold tracking-[0.22em] text-paper/80 uppercase"
        >
          Preparing your resale desk
        </span>
      </div>
    </main>
  );
}

export function useRuntime(): RuntimeContextValue {
  const context = useContext(RuntimeContext);
  if (!context) throw new Error("useRuntime must be used inside RuntimeProvider.");
  return context;
}
