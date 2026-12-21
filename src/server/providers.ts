import "server-only";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import type { ListingGenerationProvider } from "@/features/listings/types";
import type { MarketplaceAdapter } from "@/features/marketplace/types";
import type { MarketResearchProvider } from "@/features/research/types";
import {
  ebayEnvVarName,
  getAiGatewayConfig,
  getEbayConfig,
  resolveAiProviderId,
  type AiProviderId,
  type EbayEnvironmentScopedKey,
} from "@/lib/config/server";
import { ProviderNotConfiguredError } from "@/lib/errors";
import type { ListingRevisionProvider } from "@/features/ebay/types";
import { GatewayAnalysisProvider } from "./ai/gateway-analysis-provider";
import { GatewayListingProvider } from "./ai/gateway-listing-provider";
import { EbayBrowseResearchProvider } from "./ebay/research-provider";
import { EbayMarketplaceAdapter } from "./ebay/marketplace-adapter";
import { GatewayListingRevisionProvider } from "./ebay/revision-provider";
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
  const route =
    provider === "opencode"
      ? "OpenCode Console (non-production/preview route)"
      : "OpenRouter (production route)";
  return `${route} is not configured for ${kind === "analysis" ? "AI photo analysis" : "listing generation"}. Add ${envKey} on the server.`;
}

function missingEbayEnvVars(
  config: EbayServerConfig,
  keys: EbayEnvironmentScopedKey[],
): string[] {
  return keys
    .map((key) => ebayEnvVarName(config.environment, key))
    .filter((name) => !envChoice(name));
}

function ebayEnvironmentMissingMessage(prefix: string, config: EbayServerConfig): string {
  return `${prefix} ${config.environmentIssue ?? "EBAY_ENVIRONMENT is required and must be sandbox or production."}`;
}

export function resolveAiProvider(): AiAnalysisProvider {
  const resolved = resolveAiProviderId("analysis");
  if (resolved.provider === "invalid") {
    throw new ProviderNotConfiguredError(resolved.error);
  }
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
  const config = getAiGatewayConfig(resolved.provider);
  if (!config) {
    throw new ProviderNotConfiguredError(
      aiNotConfiguredMessage("listing", resolved.provider),
    );
  }
  return new GatewayListingProvider(config);
}

export function resolveResearchProvider(): MarketResearchProvider {
  const config = getEbayConfig();
  if (!config.researchConfigured) {
    if (!config.environmentConfigured) {
      throw new ProviderNotConfiguredError(
        ebayEnvironmentMissingMessage("Live eBay research is not configured.", config),
      );
    }
    const missing = missingEbayEnvVars(config, ["CLIENT_ID", "CLIENT_SECRET"]);
    throw new ProviderNotConfiguredError(
      `Live eBay research is not configured. Add the missing ${config.environment} server settings: ${missing.join(", ")}.`,
    );
  }
  return new EbayBrowseResearchProvider(config);
}

export function resolveMarketplaceAdapter(): MarketplaceAdapter {
  const config = getEbayConfig();
  if (!config.publishConfigured) {
    if (!config.environmentConfigured) {
      throw new ProviderNotConfiguredError(
        ebayEnvironmentMissingMessage("eBay publishing is not configured.", config),
      );
    }
    const missing = missingEbayEnvVars(config, [
      "CLIENT_ID",
      "CLIENT_SECRET",
      "REFRESH_TOKEN",
      "FULFILLMENT_POLICY_ID",
      "PAYMENT_POLICY_ID",
      "RETURN_POLICY_ID",
      "MERCHANT_LOCATION_KEY",
    ]);
    if (!envChoice("EBAY_SELLER_USER_IDS")) missing.push("EBAY_SELLER_USER_IDS");
    throw new ProviderNotConfiguredError(
      `eBay publishing is not configured. Add the missing ${config.environment} server settings: ${missing.join(", ")}. Live eBay actions are also restricted to Supabase user IDs listed in EBAY_SELLER_USER_IDS.`,
    );
  }
  return new EbayMarketplaceAdapter(config);
}

/** AI provider for refreshing existing eBay listings (same routing as the listing writer). */
export function resolveListingRevisionProvider(): Omit<ListingRevisionProvider, "demo"> {
  const resolved = resolveAiProviderId("listing");
  if (resolved.provider === "invalid") {
    throw new ProviderNotConfiguredError(resolved.error);
  }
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
  const config = getEbayConfig();
  if (!config.listingManagementConfigured) {
    if (!config.environmentConfigured) {
      throw new ProviderNotConfiguredError(
        ebayEnvironmentMissingMessage(
          "Live eBay listing management is not configured.",
          config,
        ),
      );
    }
    const missing = missingEbayEnvVars(config, [
      "CLIENT_ID",
      "CLIENT_SECRET",
      "REFRESH_TOKEN",
    ]);
    if (!envChoice("EBAY_SELLER_USER_IDS")) missing.push("EBAY_SELLER_USER_IDS");
    throw new ProviderNotConfiguredError(
      `Live eBay listing management is not configured. Add the missing ${config.environment} server settings: ${missing.join(", ")}. Your refresh token needs Sell Inventory and Trading API scopes, and EBAY_SELLER_USER_IDS must list the Supabase user ID(s) allowed to use this seller account.`,
    );
  }
  return config;
}
