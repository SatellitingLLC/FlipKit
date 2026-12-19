import "server-only";
import type { AppMode, ProviderStatus, PublicConfig } from "./types";

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export function getAppMode(): AppMode {
  return env("APP_MODE") === "connected" ? "connected" : "local";
}

export function isLocalMode(): boolean {
  return getAppMode() === "local";
}

export function getSupabaseConfig(): { url: string; anonKey: string } | null {
  const url = env("SUPABASE_URL") ?? env("NEXT_PUBLIC_SUPABASE_URL");
  const anonKey =
    env("SUPABASE_ANON_KEY") ??
    env("NEXT_PUBLIC_SUPABASE_ANON_KEY") ??
    env("SUPABASE_PUBLISHABLE_KEY");
  if (!url || !anonKey) return null;
  return { url, anonKey };
}

// ---------------------------------------------------------------------------
// AI routing: OpenCode Console for local testing, OpenRouter for production
// ---------------------------------------------------------------------------

export type AiProviderId = "opencode" | "openrouter";
export type AiProviderChoice = "auto" | "demo" | AiProviderId;

export type AiGatewayConfig = {
  provider: AiProviderId;
  label: string;
  keyEnvVar: "OPENCODE_API_KEY" | "OPENROUTER_API_KEY";
  apiKey: string;
  /** Base URL including the version segment, e.g. https://opencode.ai/inference/openai/v1 */
  baseUrl: string;
  visionModel: string;
  textModel: string;
  extraHeaders: Record<string, string>;
  role: "local" | "production";
};

const AI_ENV_VARS: Record<AiProviderId, string[]> = {
  opencode: [
    "OPENCODE_API_KEY",
    "OPENCODE_BASE_URL",
    "OPENCODE_MODEL",
    "OPENCODE_VISION_MODEL",
    "OPENCODE_TEXT_MODEL",
    "OPENCODE_SESSION_ID",
  ],
  openrouter: [
    "OPENROUTER_API_KEY",
    "OPENROUTER_BASE_URL",
    "OPENROUTER_MODEL",
    "OPENROUTER_VISION_MODEL",
    "OPENROUTER_TEXT_MODEL",
    "OPENROUTER_SITE_URL",
    "OPENROUTER_APP_NAME",
  ],
};

/**
 * `auto` (the default) routes local/development testing to OpenCode Console and
 * production builds to OpenRouter. The legacy value `openai` is treated as `auto`
 * so older .env files stop calling OpenAI directly and follow this routing instead.
 */
export function parseAiProviderChoice(raw: string | undefined): AiProviderChoice {
  const value = raw?.trim().toLowerCase();
  if (!value || value === "auto" || value === "openai") return "auto";
  if (value === "demo" || value === "opencode" || value === "openrouter") return value;
  return "auto";
}

export function getAiProviderSelection(kind: "analysis" | "listing"): AiProviderChoice {
  return parseAiProviderChoice(
    env(kind === "analysis" ? "AI_PROVIDER" : "LISTING_PROVIDER"),
  );
}

export function defaultAiProviderForEnvironment(
  nodeEnv: string | undefined = process.env.NODE_ENV,
): AiProviderId {
  return nodeEnv === "production" ? "openrouter" : "opencode";
}

export function getAiGatewayConfig(provider: AiProviderId): AiGatewayConfig | null {
  if (provider === "opencode") {
    const apiKey = env("OPENCODE_API_KEY");
    if (!apiKey) return null;
    const sharedModel = env("OPENCODE_MODEL");
    return {
      provider,
      label: "OpenCode Console",
      keyEnvVar: "OPENCODE_API_KEY",
      apiKey,
      baseUrl: (
        env("OPENCODE_BASE_URL") ?? "https://opencode.ai/inference/openai/v1"
      ).replace(/\/+$/, ""),
      visionModel: env("OPENCODE_VISION_MODEL") ?? sharedModel ?? "gpt-6-luna",
      textModel: env("OPENCODE_TEXT_MODEL") ?? sharedModel ?? "gpt-6-luna",
      extraHeaders: {
        // Console uses this to route a conversation consistently and reuse its prompt cache.
        // Go workspaces require it; pay-as-you-go workspaces accept it as well.
        "x-opencode-session": env("OPENCODE_SESSION_ID") ?? "ses_flipkit_gateway",
      },
      role: "local",
    };
  }

  const apiKey = env("OPENROUTER_API_KEY");
  if (!apiKey) return null;
  const sharedModel = env("OPENROUTER_MODEL");
  const extraHeaders: Record<string, string> = {};
  if (env("OPENROUTER_SITE_URL"))
    extraHeaders["HTTP-Referer"] = env("OPENROUTER_SITE_URL")!;
  extraHeaders["X-OpenRouter-Title"] = env("OPENROUTER_APP_NAME") ?? "FlipKit";
  return {
    provider,
    label: "OpenRouter",
    keyEnvVar: "OPENROUTER_API_KEY",
    apiKey,
    baseUrl: (env("OPENROUTER_BASE_URL") ?? "https://openrouter.ai/api/v1").replace(
      /\/+$/,
      "",
    ),
    visionModel: env("OPENROUTER_VISION_MODEL") ?? sharedModel ?? "openai/gpt-6-luna",
    textModel: env("OPENROUTER_TEXT_MODEL") ?? sharedModel ?? "openai/gpt-6-luna",
    extraHeaders,
    role: "production",
  };
}

export type ResolvedAiProvider = {
  /** Provider that will actually serve requests. `demo` is only used for explicit demo or local auto fallback. */
  provider: "demo" | AiProviderId;
  /** Intended live provider when `provider` is `demo` because a local auto route had no key. */
  intended: AiProviderId | null;
  fallbackToDemo: boolean;
  explicit: boolean;
};

export function resolveAiProviderId(
  kind: "analysis" | "listing",
  options?: { nodeEnv?: string; appMode?: AppMode },
): ResolvedAiProvider {
  const choice = getAiProviderSelection(kind);
  const appMode = options?.appMode ?? getAppMode();
  if (choice === "demo") {
    return { provider: "demo", intended: null, fallbackToDemo: false, explicit: true };
  }
  if (choice === "opencode" || choice === "openrouter") {
    return { provider: choice, intended: choice, fallbackToDemo: false, explicit: true };
  }
  const intended = defaultAiProviderForEnvironment(
    options?.nodeEnv ?? process.env.NODE_ENV,
  );
  if (getAiGatewayConfig(intended)) {
    return { provider: intended, intended, fallbackToDemo: false, explicit: false };
  }
  if (appMode === "local") {
    return { provider: "demo", intended, fallbackToDemo: true, explicit: false };
  }
  return { provider: intended, intended, fallbackToDemo: false, explicit: false };
}

function buildAiProviderStatus(kind: "analysis" | "listing"): ProviderStatus {
  const resolved = resolveAiProviderId(kind);
  const noun = kind === "analysis" ? "analysis" : "listing writer";

  if (resolved.provider === "demo") {
    const label = kind === "analysis" ? "Demo catalog analysis" : "Demo listing writer";
    if (resolved.fallbackToDemo && resolved.intended) {
      const keyVar =
        resolved.intended === "opencode" ? "OPENCODE_API_KEY" : "OPENROUTER_API_KEY";
      return {
        id: "demo",
        label,
        demo: true,
        configured: true,
        note: `No ${keyVar} found for the ${resolved.intended === "opencode" ? "local OpenCode" : "production OpenRouter"} route, so this local workspace is using the deterministic demo ${noun}. Add the key and restart to test live AI here.`,
        envVars: AI_ENV_VARS[resolved.intended],
      };
    }
    return {
      id: "demo",
      label,
      demo: true,
      configured: true,
      note: `Demo provider explicitly selected. ${kind === "analysis" ? "Analysis is deterministic and never inspects photo pixels." : "Drafts are generated deterministically from your item fields."}`,
      envVars: [],
    };
  }

  const provider = resolved.provider;
  const config = getAiGatewayConfig(provider);
  const labelName = provider === "opencode" ? "OpenCode Console" : "OpenRouter";
  const route = provider === "opencode" ? "Local/development route" : "Production route";
  const envKey = provider === "opencode" ? "OPENCODE_API_KEY" : "OPENROUTER_API_KEY";
  const keyMissing = !config;
  return {
    id: provider,
    label: `${labelName} ${noun}`,
    demo: false,
    configured: !keyMissing,
    note: config
      ? `${route} using ${config.baseUrl} · ${kind === "analysis" ? config.visionModel : config.textModel}. Not verified until your first live request.`
      : `Add ${envKey} on the server to enable the ${route.toLowerCase()} via ${labelName}.`,
    envVars: AI_ENV_VARS[provider],
  };
}

// ---------------------------------------------------------------------------
// eBay / marketplace configuration
// ---------------------------------------------------------------------------

export function getEbayEnvironment(): "production" | "sandbox" {
  return env("EBAY_ENVIRONMENT") === "sandbox" ? "sandbox" : "production";
}

export function getAuthorizedEbaySellerUserIds(): string[] {
  return (env("EBAY_SELLER_USER_IDS") ?? "")
    .split(/[,\s]+/)
    .map((id) => id.trim())
    .filter(Boolean);
}

export function getEbayConfig() {
  const environment = getEbayEnvironment();
  const clientId = env("EBAY_CLIENT_ID");
  const clientSecret = env("EBAY_CLIENT_SECRET");
  const refreshToken = env("EBAY_REFRESH_TOKEN");
  const fulfillmentPolicyId = env("EBAY_FULFILLMENT_POLICY_ID");
  const freeShippingFulfillmentPolicyId = env("EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID");
  const paymentPolicyId = env("EBAY_PAYMENT_POLICY_ID");
  const returnPolicyId = env("EBAY_RETURN_POLICY_ID");
  const merchantLocationKey = env("EBAY_MERCHANT_LOCATION_KEY");
  const marketplaceId = env("EBAY_MARKETPLACE_ID") ?? "EBAY_US";
  const sellerConfigured = getAuthorizedEbaySellerUserIds().length > 0;
  const researchConfigured = Boolean(clientId && clientSecret);
  // Every live action uses the deployment-wide eBay seller token, so an explicit
  // owner allowlist (Supabase user IDs) is required before enabling them.
  const listingManagementConfigured = Boolean(
    clientId && clientSecret && refreshToken && sellerConfigured,
  );
  const publishConfigured = Boolean(
    clientId &&
    clientSecret &&
    refreshToken &&
    fulfillmentPolicyId &&
    paymentPolicyId &&
    returnPolicyId &&
    merchantLocationKey &&
    sellerConfigured,
  );
  return {
    environment,
    clientId: clientId ?? null,
    clientSecret: clientSecret ?? null,
    refreshToken: refreshToken ?? null,
    fulfillmentPolicyId: fulfillmentPolicyId ?? null,
    freeShippingFulfillmentPolicyId: freeShippingFulfillmentPolicyId ?? null,
    paymentPolicyId: paymentPolicyId ?? null,
    returnPolicyId: returnPolicyId ?? null,
    merchantLocationKey: merchantLocationKey ?? null,
    marketplaceId,
    tradingCompatibilityLevel: env("EBAY_TRADING_COMPATIBILITY_LEVEL") ?? "1323",
    researchConfigured,
    listingManagementConfigured,
    publishConfigured,
  };
}

// ---------------------------------------------------------------------------
// Public runtime configuration (browser-safe)
// ---------------------------------------------------------------------------

function getResearchProviderStatus(): ProviderStatus {
  const localMode = getAppMode() === "local";
  const explicitDemo = env("RESEARCH_PROVIDER") === "demo";
  if (localMode || explicitDemo) {
    return {
      id: "demo",
      label: "Demo comps",
      demo: true,
      configured: true,
      note: localMode
        ? "Synthetic sold comps for workflow testing — not live marketplace data."
        : "Demo comps explicitly enabled in connected mode. Not live marketplace data.",
      envVars: localMode ? [] : ["RESEARCH_PROVIDER"],
    };
  }
  const ebay = getEbayConfig();
  const missing = ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET"].filter((name) => !env(name));
  return {
    id: "ebay_browse",
    label: "eBay Browse API",
    demo: false,
    configured: ebay.researchConfigured,
    note: ebay.researchConfigured
      ? "Returns live active eBay listings — not sold comps. Not verified by FlipKit until your first live request."
      : `Add the missing eBay settings on the server: ${missing.join(", ")}.`,
    envVars: ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET", "EBAY_ENVIRONMENT"],
  };
}

function getMarketplaceProviderStatus(): ProviderStatus {
  const localMode = getAppMode() === "local";
  const explicitDemo = env("MARKETPLACE_PROVIDER") === "demo";
  if (localMode || explicitDemo) {
    return {
      id: "demo",
      label: "Demo marketplace",
      demo: true,
      configured: true,
      note: localMode
        ? "Sandbox eBay listings and actions only — nothing is sent to eBay and no fees are charged."
        : "Demo marketplace explicitly enabled in connected mode. Nothing is sent to eBay.",
      envVars: localMode ? [] : ["MARKETPLACE_PROVIDER"],
    };
  }
  const ebay = getEbayConfig();
  const missing = [
    "EBAY_CLIENT_ID",
    "EBAY_CLIENT_SECRET",
    "EBAY_REFRESH_TOKEN",
    "EBAY_FULFILLMENT_POLICY_ID",
    "EBAY_PAYMENT_POLICY_ID",
    "EBAY_RETURN_POLICY_ID",
    "EBAY_MERCHANT_LOCATION_KEY",
    "EBAY_SELLER_USER_IDS",
  ].filter((name) => !env(name));
  return {
    id: "ebay",
    label: "eBay Sell + Trading APIs",
    demo: false,
    configured: ebay.publishConfigured,
    note: ebay.publishConfigured
      ? `eBay ${ebay.environment} credentials detected. Live actions are restricted to the seller user IDs in EBAY_SELLER_USER_IDS. Importing all active listings, AI refresh drafts, revisions, ending listings, and publishing use real eBay APIs. Publishing uses the configured eBay business policies; free-shipping drafts require EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID. Not verified until your first live call — test in sandbox with a low-risk listing first.`
      : `Add the missing eBay Sell settings on the server: ${missing.join(", ")}. Live eBay actions are also restricted to Supabase user IDs listed in EBAY_SELLER_USER_IDS.`,
    envVars: [
      "EBAY_CLIENT_ID",
      "EBAY_CLIENT_SECRET",
      "EBAY_REFRESH_TOKEN",
      "EBAY_FULFILLMENT_POLICY_ID",
      "EBAY_FREE_SHIPPING_FULFILLMENT_POLICY_ID",
      "EBAY_PAYMENT_POLICY_ID",
      "EBAY_RETURN_POLICY_ID",
      "EBAY_MERCHANT_LOCATION_KEY",
      "EBAY_MARKETPLACE_ID",
      "EBAY_ENVIRONMENT",
      "EBAY_TRADING_COMPATIBILITY_LEVEL",
      "EBAY_SELLER_USER_IDS",
    ],
  };
}

/** Builds the browser-safe runtime configuration. Never includes private secrets. */
export function getPublicConfig(): PublicConfig {
  const mode = getAppMode();
  const supabase = mode === "connected" ? getSupabaseConfig() : null;
  const ai = buildAiProviderStatus("analysis");
  const listing = buildAiProviderStatus("listing");

  return {
    appName: "FlipKit",
    version: "0.2.0",
    mode,
    environment: process.env.NODE_ENV ?? "development",
    storage:
      mode === "local"
        ? {
            kind: "indexeddb",
            label: "Local IndexedDB (Dexie)",
            configured: true,
            note: "Inventory, photos, drafts, and settings stay in this browser on this device.",
          }
        : {
            kind: "supabase",
            label: "Supabase (Postgres + Storage)",
            configured: Boolean(supabase),
            note: supabase
              ? "Data is stored in your Supabase project and protected with row-level security."
              : "Add SUPABASE_URL and SUPABASE_ANON_KEY on the server to enable connected mode.",
          },
    supabase,
    providers: {
      ai,
      research: getResearchProviderStatus(),
      listing,
      marketplace: getMarketplaceProviderStatus(),
      imageEnhancement: {
        id: "sharp",
        label: "Studio enhance (local Sharp)",
        demo: false,
        configured: true,
        note: "Real local image processing: auto-rotate, exposure lift, color polish, gentle sharpen. Originals are kept.",
        envVars: [],
      },
    },
    features: {
      authRequired: mode === "connected",
      localReset: mode === "local",
      sampleData: mode === "local",
    },
  };
}
