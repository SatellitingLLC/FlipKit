"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { demoAiAnalysisProvider } from "@/features/analysis/demo-provider";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import { SupabaseInventoryRepository } from "@/features/inventory/supabase-repository";
import type { InventoryRepository } from "@/features/inventory/types";
import { demoListingGenerationProvider } from "@/features/listings/generation";
import type { ListingGenerationProvider } from "@/features/listings/types";
import { demoMarketplaceAdapter } from "@/features/marketplace/demo-adapter";
import type { MarketplaceAdapter } from "@/features/marketplace/types";
import { SupabasePhotoRepository } from "@/features/photos/supabase-repository";
import type { PhotoRepository } from "@/features/photos/types";
import {
  RemoteAiAnalysisProvider,
  RemoteListingProvider,
  RemoteMarketplaceAdapter,
  RemoteMarketResearchProvider,
} from "@/features/providers/remote";
import { demoResearchProvider } from "@/features/research/demo-provider";
import type { MarketResearchProvider } from "@/features/research/types";
import { SupabaseSettingsRepository } from "@/features/settings/supabase-repository";
import type { SettingsRepository } from "@/features/settings/types";
import { clearDemoEbayStateForUser, DemoEbayGateway } from "@/features/ebay/demo-gateway";
import { RemoteEbayGateway } from "@/features/ebay/remote-gateway";
import type { EbayInventoryGateway } from "@/features/ebay/types";
import type { PublicConfig } from "@/lib/config/types";
import { useRuntime } from "./runtime-provider";

export type FlipKitWorkspace = {
  userId: string;
  config: PublicConfig;
  inventory: InventoryRepository;
  photos: PhotoRepository;
  settings: SettingsRepository;
  ai: AiAnalysisProvider;
  research: MarketResearchProvider;
  listing: ListingGenerationProvider;
  marketplace: MarketplaceAdapter;
  ebay: EbayInventoryGateway;
};

const WorkspaceContext = createContext<FlipKitWorkspace | null>(null);

function clientProviders(config: PublicConfig) {
  const ai =
    config.providers.ai.id === "demo"
      ? demoAiAnalysisProvider
      : new RemoteAiAnalysisProvider({
          id: config.providers.ai.id,
          label: config.providers.ai.label,
        });
  const research =
    config.providers.research.id === "demo"
      ? demoResearchProvider
      : new RemoteMarketResearchProvider();
  const listing =
    config.providers.listing.id === "demo"
      ? demoListingGenerationProvider
      : new RemoteListingProvider({
          id: config.providers.listing.id,
          label: config.providers.listing.label,
        });
  const marketplace =
    config.providers.marketplace.id === "demo"
      ? demoMarketplaceAdapter
      : new RemoteMarketplaceAdapter({
          configured: config.providers.marketplace.configured,
          label: config.providers.marketplace.label,
        });
  return { ai, research, listing, marketplace };
}

function buildWorkspace(
  supabase: SupabaseClient,
  userId: string,
  config: PublicConfig,
): FlipKitWorkspace {
  const inventory = new SupabaseInventoryRepository(supabase);
  const photos = new SupabasePhotoRepository(supabase);
  const settings = new SupabaseSettingsRepository(supabase);
  return {
    userId,
    config,
    inventory,
    photos,
    settings,
    ...clientProviders(config),
    ebay:
      config.providers.marketplace.id === "demo"
        ? new DemoEbayGateway({ userId })
        : new RemoteEbayGateway(),
  };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const { config, supabase, reload } = useRuntime();
  const [workspace, setWorkspace] = useState<FlipKitWorkspace | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);

  useEffect(() => {
    if (!config) return;
    let cancelled = false;

    async function initialise() {
      if (!config) return;
      if (!supabase) {
        if (!cancelled) setError("SUPABASE_NOT_CONFIGURED");
        return;
      }
      try {
        const {
          data: { user },
          error: authError,
        } = await supabase.auth.getUser();
        if (cancelled) return;
        if (authError || !user) {
          const next = `${window.location.pathname}${window.location.search}`;
          window.location.replace(`/login?next=${encodeURIComponent(next)}`);
          return;
        }
        setError(null);
        setWorkspace(buildWorkspace(supabase, user.id, config));
      } catch (err) {
        if (!cancelled)
          setError(err instanceof Error ? err.message : "Could not open your workspace.");
      }
    }

    void initialise();
    return () => {
      cancelled = true;
    };
  }, [config, supabase, retryAttempt]);

  function retryBootstrap() {
    setError(null);
    setWorkspace(null);
    setRetryAttempt((attempt) => attempt + 1);
    reload();
  }

  // Clear per-user demo eBay browser state whenever the Supabase session signs out.
  useEffect(() => {
    if (!supabase || !workspace?.userId) return;
    const userId = workspace.userId;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") clearDemoEbayStateForUser(userId);
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [supabase, workspace?.userId]);

  if (error === "SUPABASE_NOT_CONFIGURED") {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas px-5 text-ink">
        <div className="w-full max-w-lg rounded-3xl border border-line bg-paper p-7 shadow-soft">
          <p className="text-xs font-bold tracking-[0.2em] text-tangerine uppercase">
            Setup required
          </p>
          <h1 className="mt-2 font-display text-3xl font-semibold">
            Configure Supabase to continue
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            FlipKit uses Supabase for authentication, Postgres, and photo storage. Add
            these environment variables to your deployment (for example in Vercel →
            Project Settings → Environment Variables), then redeploy:
          </p>
          <pre className="mt-4 overflow-x-auto rounded-2xl bg-forest p-4 text-xs leading-relaxed text-paper">
            {`SUPABASE_URL=https://your-project.supabase.co
SUPABASE_ANON_KEY=your-anon-or-publishable-key`}
          </pre>
          <p className="mt-3 text-xs text-muted">
            See SETUP.md for the full deployment and credential setup instructions.
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 inline-flex h-11 items-center rounded-full bg-forest px-6 text-sm font-semibold text-paper"
          >
            Reload
          </button>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-canvas px-5 text-ink">
        <div className="w-full max-w-md rounded-3xl border border-line bg-paper p-7 text-center shadow-soft">
          <h1 className="font-display text-2xl font-semibold">
            Could not open your workspace
          </h1>
          <p className="mt-2 text-sm text-muted">{error}</p>
          <button
            type="button"
            onClick={retryBootstrap}
            className="mt-5 inline-flex h-11 items-center rounded-full bg-forest px-6 text-sm font-semibold text-paper"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  if (!workspace) {
    return <WorkspaceLoading />;
  }

  return (
    <WorkspaceContext.Provider value={workspace}>{children}</WorkspaceContext.Provider>
  );
}

function WorkspaceLoading() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-5">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="size-9 animate-spin rounded-full border-2 border-line border-t-tangerine" />
        <p className="text-sm font-semibold text-muted">Opening your workspace…</p>
      </div>
    </div>
  );
}

export function useFlipKit(): FlipKitWorkspace {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useFlipKit must be used inside WorkspaceProvider.");
  return context;
}
