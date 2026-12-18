import "server-only";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import { demoAiAnalysisProvider } from "@/features/analysis/demo-provider";
import type { ListingGenerationProvider } from "@/features/listings/types";
import { demoListingGenerationProvider } from "@/features/listings/generation";
import type { MarketplaceAdapter } from "@/features/marketplace/types";
import { demoMarketplaceAdapter } from "@/features/marketplace/demo-adapter";
import type { MarketResearchProvider } from "@/features/research/types";
import { demoResearchProvider } from "@/features/research/demo-provider";
import { getAppMode, getEbayConfig, getOpenAiConfig } from "@/lib/config/server";
import { ProviderNotConfiguredError } from "@/lib/errors";
import { OpenAiAnalysisProvider } from "./ai/openai-analysis-provider";
import { OpenAiListingProvider } from "./ai/openai-listing-provider";
import { EbayBrowseResearchProvider } from "./ebay/research-provider";
import { EbayMarketplaceAdapter } from "./ebay/marketplace-adapter";

function envChoice(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim() ? value.trim() : undefined;
}

export function resolveAiProvider(): AiAnalysisProvider {
  if (getAppMode() === "local" || envChoice("AI_PROVIDER") === "demo") {
    return demoAiAnalysisProvider;
  }
  const config = getOpenAiConfig();
  if (!config) {
    throw new ProviderNotConfiguredError(
      "Live AI analysis is not configured. Add OPENAI_API_KEY on the server or set AI_PROVIDER=demo explicitly.",
    );
  }
  return new OpenAiAnalysisProvider(config);
}

export function resolveListingProvider(): ListingGenerationProvider {
  if (getAppMode() === "local" || envChoice("LISTING_PROVIDER") === "demo") {
    return demoListingGenerationProvider;
  }
  const config = getOpenAiConfig();
  if (!config) {
    throw new ProviderNotConfiguredError(
      "Live AI listing generation is not configured. Add OPENAI_API_KEY on the server or set LISTING_PROVIDER=demo explicitly.",
    );
  }
  return new OpenAiListingProvider(config);
}

export function resolveResearchProvider(): MarketResearchProvider {
  if (getAppMode() === "local" || envChoice("RESEARCH_PROVIDER") === "demo") {
    return demoResearchProvider;
  }
  const config = getEbayConfig();
  if (!config.researchConfigured) {
    throw new ProviderNotConfiguredError(
      "eBay research is not configured. Add EBAY_CLIENT_ID and EBAY_CLIENT_SECRET, or set RESEARCH_PROVIDER=demo explicitly.",
    );
  }
  return new EbayBrowseResearchProvider(config);
}

export function resolveMarketplaceAdapter(): MarketplaceAdapter {
  if (getAppMode() === "local" || envChoice("MARKETPLACE_PROVIDER") === "demo") {
    return demoMarketplaceAdapter;
  }
  const config = getEbayConfig();
  if (!config.publishConfigured) {
    throw new ProviderNotConfiguredError(
      "eBay publishing is not configured. Add the required eBay Sell credentials and policies on the server.",
    );
  }
  return new EbayMarketplaceAdapter(config);
}
