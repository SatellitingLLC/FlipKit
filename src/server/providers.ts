import "server-only";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import { demoAiAnalysisProvider } from "@/features/analysis/demo-provider";
import type { ListingGenerationProvider } from "@/features/listings/types";
import { demoListingGenerationProvider } from "@/features/listings/generation";
import type { MarketplaceAdapter } from "@/features/marketplace/types";
import { demoMarketplaceAdapter } from "@/features/marketplace/demo-adapter";
import type { MarketResearchProvider } from "@/features/research/types";
import { demoResearchProvider } from "@/features/research/demo-provider";
import {
  getAiGatewayConfig,
  getEbayConfig,
  getMarketplaceProviderSelection,
  getResearchProviderSelection,
  resolveAiProviderId,
  type AiProviderId,
} from "@/lib/config/server";
import { ProviderNotConfiguredError } from "@/lib/errors";
import type { ListingRevisionProvider } from "@/features/ebay/types";
import { GatewayAnalysisProvider } from "./ai/gateway-analysis-provider";
import { GatewayListingProvider } from "./ai/gateway-listing-provider";
import { EbayBrowseResearchProvider } from "./ebay/research-provider";
import { EbayMarketplaceAdapter } from "./ebay/marketplace-adapter";
import {
  DemoListingRevisionProvider,
  GatewayListingRevisionProvider,
} from "./ebay/revision-provider";
import type { EbayServerConfig } from "./ebay/client";

function envChoice(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

function aiNotConfiguredMessage(
  kind: "analysis" | "listing",
  provider: AiProviderId,
): string {
  const envKey = provider === "opencode" ? "OPENCODE_API_KEY" : "OPENROUTER_API_KEY";
  const flag = kind === "analysis" ? "AI_PROVIDER" : "LISTING_PROVIDER";
  const route =
    provider === "opencode"
      ? "OpenCode Console (non-production/preview route)"
      : "OpenRouter (production route)";
  return `${route} is not configured for ${kind === "analysis" ? "AI photo analysis" : "listing generation"}. Add ${envKey} on the server or set ${flag}=demo explicitly.`;
}

export function resolveAiProvider(): AiAnalysisProvider {
  const resolved = resolveAiProviderId("analysis");
  if (resolved.provider === "invalid") {
    throw new ProviderNotConfiguredError(resolved.error);
  }
  if (resolved.provider === "demo") return demoAiAnalysisProvider;
  const config = getAiGatewayConfig(resolved.provider);
  if (!config) {
    throw new ProviderNotConfiguredError(
      aiNotConfiguredMessage("analysis", resolved.provider),
    );
  }
  return new GatewayAnalysisProvider(config);
}

export function resolveListingProvider(): ListingGenerationProvider {
  const resolved = resolveAiProviderId("listing");
  if (resolved.provider === "invalid") {
    throw new ProviderNotConfiguredError(resolved.error);
  }
  if (resolved.provider === "demo") return demoListingGenerationProvider;
  const config = getAiGatewayConfig(resolved.provider);
  if (!config) {
    throw new ProviderNotConfiguredError(
      aiNotConfiguredMessage("listing", resolved.provider),
    );
  }
  return new GatewayListingProvider(config);
}

export function resolveResearchProvider(): MarketResearchProvider {
  const selection = getResearchProviderSelection();
  if (!selection.ok) throw new ProviderNotConfiguredError(selection.issue);
  if (selection.value === "demo") return demoResearchProvider;
  const config = getEbayConfig();
  if (!config.researchConfigured) {
    const missing = ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET"].filter(
      (name) => !envChoice(name),
    );
    if (!config.environmentConfigured) missing.push("EBAY_ENVIRONMENT");
    throw new ProviderNotConfiguredError(
      `eBay research is not configured. Add ${missing.join(", ") || "valid eBay settings"}, or set RESEARCH_PROVIDER=demo explicitly.`,
    );
  }
  return new EbayBrowseResearchProvider(config);
}

export function resolveMarketplaceAdapter(): MarketplaceAdapter {
  const selection = getMarketplaceProviderSelection();
  if (!selection.ok) throw new ProviderNotConfiguredError(selection.issue);
  if (selection.value === "demo") return demoMarketplaceAdapter;
  const config = getEbayConfig();
  if (!config.publishConfigured) {
    throw new ProviderNotConfiguredError(
      config.environmentIssue
        ? `eBay publishing is not configured. ${config.environmentIssue}`
        : "eBay publishing is not configured. Add the required eBay Sell credentials, policies, and EBAY_SELLER_USER_IDS allowlist on the server.",
    );
  }
  return new EbayMarketplaceAdapter(config);
}

/** AI provider for refreshing existing eBay listings (same routing as the listing writer). */
export function resolveListingRevisionProvider(): ListingRevisionProvider {
  const resolved = resolveAiProviderId("listing");
  if (resolved.provider === "invalid") {
    throw new ProviderNotConfiguredError(resolved.error);
  }
  if (resolved.provider === "demo") return new DemoListingRevisionProvider();
  const config = getAiGatewayConfig(resolved.provider);
  if (!config) {
    throw new ProviderNotConfiguredError(
      aiNotConfiguredMessage("listing", resolved.provider),
    );
  }
  return new GatewayListingRevisionProvider(config);
}

/** Live eBay listing-management configuration; routes require a server-verified seller. */
export function resolveEbayListingConfig(): EbayServerConfig {
  const selection = getMarketplaceProviderSelection();
  if (!selection.ok) throw new ProviderNotConfiguredError(selection.issue);
  if (selection.value === "demo") {
    throw new ProviderNotConfiguredError(
      "Marketplace provider is set to demo (MARKETPLACE_PROVIDER=demo). Remove that override and configure eBay to use live listing management.",
    );
  }
  const config = getEbayConfig();
  if (!config.listingManagementConfigured) {
    const missing = [
      "EBAY_CLIENT_ID",
      "EBAY_CLIENT_SECRET",
      "EBAY_REFRESH_TOKEN",
      "EBAY_SELLER_USER_IDS",
    ].filter((name) => !envChoice(name));
    if (!config.environmentConfigured) missing.push("EBAY_ENVIRONMENT");
    throw new ProviderNotConfiguredError(
      config.environmentIssue && missing.length === 1
        ? `Live eBay listing management is not configured. ${config.environmentIssue}`
        : `Live eBay listing management is not configured. Add the missing server settings: ${missing.join(", ")}. Your refresh token needs Sell Inventory and Trading API scopes, and EBAY_SELLER_USER_IDS must list the Supabase user ID(s) allowed to use this seller account.`,
    );
  }
  return config;
}
