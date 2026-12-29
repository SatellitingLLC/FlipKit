import "server-only";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import type { ListingGenerationProvider } from "@/features/listings/types";
import type { MarketplaceAdapter } from "@/features/marketplace/types";
import type { MarketResearchProvider } from "@/features/research/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getAiGatewayConfig,
  getEbayAppConfig,
  missingEbayAppEnvVars,
  resolveAiProviderId,
  type AiGatewayConfig,
  type AiProviderId,
} from "@/lib/config/server";
import {
  EBAY_NOT_CONNECTED_SETTINGS_MESSAGE,
  EbayNotConnectedError,
  EbaySetupIncompleteError,
  ProviderNotConfiguredError,
} from "@/lib/errors";
import type { ListingRevisionProvider } from "@/features/ebay/types";
import { GatewayAnalysisProvider } from "./ai/gateway-analysis-provider";
import { GatewayListingProvider } from "./ai/gateway-listing-provider";
import { EbayBrowseResearchProvider } from "./ebay/research-provider";
import {
  EBAY_PUBLISH_SETUP_INCOMPLETE_MESSAGE,
  EbayMarketplaceAdapter,
} from "./ebay/marketplace-adapter";
import { GatewayListingRevisionProvider } from "./ebay/revision-provider";
import type { EbayServerConfig } from "./ebay/client";
import { resolveEbayConnectionServerConfig } from "./ebay/connection";

function aiNotConfiguredMessage(
  kind: "analysis" | "listing",
  provider: AiProviderId,
): string {
  const envKey = provider === "opencode" ? "OPENCODE_API_KEY" : "OPENROUTER_API_KEY";
  const route =
    provider === "opencode" ? "OpenCode Console" : "OpenRouter (production route)";
  return `${route} is not configured for ${kind === "analysis" ? "AI photo analysis" : "listing generation"}. Add ${envKey} on the server.`;
}

function resolveAiGatewayConfig(kind: "analysis" | "listing"): AiGatewayConfig {
  const resolved = resolveAiProviderId(kind);
  if (resolved.provider === "invalid") {
    throw new ProviderNotConfiguredError(resolved.error);
  }
  const config = getAiGatewayConfig(resolved.provider);
  if (!config) {
    throw new ProviderNotConfiguredError(aiNotConfiguredMessage(kind, resolved.provider));
  }
  return config;
}

export function resolveAiProvider(): AiAnalysisProvider {
  return new GatewayAnalysisProvider(resolveAiGatewayConfig("analysis"));
}

export function resolveListingProvider(): ListingGenerationProvider {
  return new GatewayListingProvider(resolveAiGatewayConfig("listing"));
}

/** AI provider for refreshing existing eBay listings (same routing as the listing writer). */
export function resolveListingRevisionProvider(): ListingRevisionProvider {
  return new GatewayListingRevisionProvider(resolveAiGatewayConfig("listing"));
}

export function resolveResearchProvider(): MarketResearchProvider {
  const config = getEbayAppConfig();
  if (!config.researchConfigured) {
    if (!config.environmentConfigured) {
      throw new ProviderNotConfiguredError(
        `Live eBay research is not configured. ${config.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
      );
    }
    const missing = missingEbayAppEnvVars(config);
    throw new ProviderNotConfiguredError(
      `Live eBay research is not configured. Add the missing ${config.environment} server settings: ${missing.join(", ")}.`,
    );
  }
  return new EbayBrowseResearchProvider(config);
}

function resolveUserId(userOrId: { id: string } | string): string {
  const userId = typeof userOrId === "string" ? userOrId : userOrId?.id;
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  return userId.trim();
}

/** Resolves runtime eBay seller credentials for one signed-in FlipKit user. */
export async function resolveEbaySellerConfigForUser(
  supabase: SupabaseClient,
  userOrId: { id: string } | string,
): Promise<EbayServerConfig> {
  const userId = resolveUserId(userOrId);
  const appConfig = getEbayAppConfig();
  if (!appConfig.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      `Live eBay selling is not configured. ${appConfig.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
    );
  }
  if (!appConfig.clientId || !appConfig.clientSecret) {
    const missing = missingEbayAppEnvVars(appConfig);
    throw new ProviderNotConfiguredError(
      `Live eBay selling is not configured. Add the missing ${appConfig.environment} server settings: ${missing.join(", ")}.`,
    );
  }
  return resolveEbayConnectionServerConfig(supabase, userId, appConfig);
}

/** Resolves the user's marketplace adapter, requiring complete publish setup. */
export async function resolveMarketplaceAdapterForUser(
  supabase: SupabaseClient,
  userOrId: { id: string } | string,
): Promise<MarketplaceAdapter> {
  const config = await resolveEbaySellerConfigForUser(supabase, userOrId);
  if (
    !config.fulfillmentPolicyId ||
    !config.paymentPolicyId ||
    !config.returnPolicyId ||
    !config.merchantLocationKey
  ) {
    throw new EbaySetupIncompleteError(EBAY_PUBLISH_SETUP_INCOMPLETE_MESSAGE);
  }
  return new EbayMarketplaceAdapter(config);
}
