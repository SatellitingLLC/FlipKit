import "server-only";
import type { AiAnalysisProvider } from "@/features/analysis/types";
import type { ListingGenerationProvider } from "@/features/listings/types";
import type { MarketplaceAdapter } from "@/features/marketplace/types";
import type { MarketResearchProvider } from "@/features/research/types";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ebayEnvVarName,
  getAiGatewayConfig,
  getAuthorizedEbaySellerUserIds,
  getEbayAppConfig,
  getEbayConfig,
  missingEbayAppEnvVars,
  resolveAiProviderId,
  type AiProviderId,
  type EbayEnvironmentScopedKey,
} from "@/lib/config/server";
import {
  EBAY_NOT_CONNECTED_SETTINGS_MESSAGE,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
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
import { buildEbayConnectionServerConfig } from "./ebay/connection-discovery";
import {
  getEbayConnection,
  markEbayConnectionReconnectRequiredBestEffort,
  resolveEbayConnectionRefreshToken,
} from "./ebay/connection-store";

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
    provider === "opencode" ? "OpenCode Console" : "OpenRouter (production route)";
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
  return `${prefix} ${config.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`;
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
export function resolveListingRevisionProvider(): ListingRevisionProvider {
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

export type ResolvedEbaySellerConfig = {
  config: EbayServerConfig;
  source: "connection" | "legacy";
};

function resolveUserId(userOrId: { id: string } | string): string {
  const userId = typeof userOrId === "string" ? userOrId : userOrId?.id;
  if (typeof userId !== "string" || userId.trim().length === 0) {
    throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
  }
  return userId.trim();
}

/**
 * Resolves the live eBay seller configuration for one signed-in FlipKit user.
 * Per-user connection rows take precedence; legacy deployment-wide seller env
 * vars remain a fallback only for allowlisted users when no row exists.
 */
export async function resolveEbaySellerConfigForUser(
  supabase: SupabaseClient,
  userOrId: { id: string } | string,
): Promise<ResolvedEbaySellerConfig> {
  const userId = resolveUserId(userOrId);
  const app = getEbayAppConfig();
  if (!app.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      `Live eBay selling is not configured. ${app.environmentIssue ?? "EBAY_API_ENV is required and must be sandbox or production."}`,
    );
  }
  if (!app.clientId || !app.clientSecret) {
    const missing = missingEbayAppEnvVars(app);
    throw new ProviderNotConfiguredError(
      `Live eBay selling is not configured. Add the missing ${app.environment} server settings: ${missing.join(", ")}.`,
    );
  }

  const connection = await getEbayConnection(supabase, userId, app.environment);
  if (connection) {
    const refreshToken = await resolveEbayConnectionRefreshToken(
      supabase,
      userId,
      app.environment,
      connection,
      app.clientSecret,
    );
    const config = buildEbayConnectionServerConfig(app, connection, refreshToken);
    return { config, source: "connection" };
  }

  const legacy = getEbayConfig();
  const allowlist = getAuthorizedEbaySellerUserIds();
  if (legacy.refreshToken && allowlist.includes(userId)) {
    return { config: legacy, source: "legacy" };
  }
  throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
}

/**
 * User-aware marketplace adapter resolver. Connection-level setup gaps return a
 * 409 setup-incomplete error directing the user back to Settings.
 */
export async function resolveMarketplaceAdapterForUser(
  supabase: SupabaseClient,
  userOrId: { id: string } | string,
): Promise<MarketplaceAdapter> {
  const resolved = await resolveEbaySellerConfigForUser(supabase, userOrId);
  if (!resolved.config.publishConfigured) {
    if (resolved.source === "legacy") {
      const missing = missingEbayEnvVars(resolved.config, [
        "FULFILLMENT_POLICY_ID",
        "PAYMENT_POLICY_ID",
        "RETURN_POLICY_ID",
        "MERCHANT_LOCATION_KEY",
      ]);
      throw new EbaySetupIncompleteError(
        `Finish eBay setup in Settings before publishing to eBay. For the legacy ${resolved.config.environment} environment setup, configure the missing server settings: ${missing.join(", ")}.`,
      );
    }
    throw new EbaySetupIncompleteError(EBAY_PUBLISH_SETUP_INCOMPLETE_MESSAGE);
  }
  return new EbayMarketplaceAdapter(resolved.config);
}

/**
 * Best-effort persistence when a live eBay call fails because the stored seller
 * grant was revoked or expired (e.g. invalid_grant while refreshing a token).
 * Only active rows are flagged; legacy env fallback (no row) and disconnected
 * tombstones are left untouched, and failures never mask the original error.
 */
export async function markEbayReconnectRequiredIfNeeded(
  supabase: SupabaseClient,
  userOrId: { id: string } | string,
  error: unknown,
): Promise<void> {
  if (!(error instanceof EbayReconnectRequiredError)) return;
  let userId: string;
  try {
    userId = resolveUserId(userOrId);
  } catch {
    return;
  }
  const app = getEbayAppConfig();
  if (!app.environmentConfigured) return;
  await markEbayConnectionReconnectRequiredBestEffort(supabase, userId, app.environment);
}
