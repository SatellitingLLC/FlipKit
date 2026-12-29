import "server-only";
import type { ProviderStatus, PublicConfig } from "./types";

function env(name: string): string | undefined {
  const value = process.env[name];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export type EnvParseResult<T> = { ok: true; value: T } | { ok: false; issue: string };

function parseEnumValue<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  envVar: string,
): EnvParseResult<T> {
  if (!raw) {
    return {
      ok: false,
      issue: `${envVar} is required and must be one of: ${allowed.join(", ")}.`,
    };
  }
  const value = raw.trim().toLowerCase();
  if ((allowed as readonly string[]).includes(value)) {
    return { ok: true, value: value as T };
  }
  return {
    ok: false,
    issue: `${envVar} has an invalid value. Use one of: ${allowed.join(", ")}.`,
  };
}

// ---------------------------------------------------------------------------
// Supabase configuration (public publishable key + server-only secret key)
// ---------------------------------------------------------------------------

function decodeBase64Url(value: string): string {
  const normalizedValue = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalizedValue.padEnd(
    normalizedValue.length + ((4 - (normalizedValue.length % 4)) % 4),
    "=",
  );
  return Buffer.from(padded, "base64").toString("utf8");
}

/** Rejects service-role / secret keys placed in a public client slot. */
export function isServiceRoleOrSecretKey(key: string): boolean {
  const trimmed = key.trim();
  if (/^sb_secret_/i.test(trimmed)) return true;
  const parts = trimmed.split(".");
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(decodeBase64Url(parts[1]!)) as { role?: unknown };
    return payload.role === "service_role";
  } catch {
    return false;
  }
}

function isPublicSupabaseKey(key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed || isServiceRoleOrSecretKey(trimmed)) return false;
  if (/^sb_publishable_/i.test(trimmed)) return true;
  const parts = trimmed.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(decodeBase64Url(parts[1]!)) as { role?: unknown };
      return payload.role === "anon" || payload.role === undefined;
    } catch {
      return false;
    }
  }
  // Non-JWT publishable keys from third-party/proxy setups are accepted as long as
  // they are not flagged as service-role/secret keys above.
  return true;
}

function supabaseUrl(): string | undefined {
  const raw = env("NEXT_PUBLIC_SUPABASE_URL");
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return raw.replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

function getSupabasePublicKeyStatus(): { key: string | null; issue: string | null } {
  const key = env("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
  if (!key) {
    return {
      key: null,
      issue:
        "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY on the server.",
    };
  }
  if (!isPublicSupabaseKey(key)) {
    return {
      key: null,
      issue:
        "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY must be a publishable key. Secret keys are rejected from public client configuration.",
    };
  }
  return { key, issue: null };
}

export function getSupabaseConfigStatus(): {
  config: { url: string; anonKey: string } | null;
  error: string | null;
} {
  const url = supabaseUrl();
  const { key, issue } = getSupabasePublicKeyStatus();
  if (!url || !key) {
    return {
      config: null,
      error: !url
        ? "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY on the server to enable Supabase storage and authentication."
        : (issue ?? "Supabase public configuration is incomplete."),
    };
  }
  return { config: { url, anonKey: key }, error: null };
}

export function getSupabaseConfig(): { url: string; anonKey: string } | null {
  return getSupabaseConfigStatus().config;
}

export function getSupabaseServiceRoleConfigStatus(): {
  config: { url: string; serviceRoleKey: string } | null;
  error: string | null;
} {
  const url = supabaseUrl();
  const secretKey = env("SUPABASE_SECRET_KEY");
  if (!url || !secretKey) {
    return {
      config: null,
      error:
        "Account deletion requires NEXT_PUBLIC_SUPABASE_URL and the server-only SUPABASE_SECRET_KEY.",
    };
  }
  if (!isServiceRoleOrSecretKey(secretKey)) {
    return {
      config: null,
      error:
        "SUPABASE_SECRET_KEY must be a server-only secret key, not a publishable key.",
    };
  }
  return { config: { url, serviceRoleKey: secretKey }, error: null };
}

export function getSignupEnabled(): boolean {
  return env("AUTH_SIGNUP_ENABLED")?.toLowerCase() === "true";
}

// ---------------------------------------------------------------------------
// AI routing: auto uses OpenCode Console for non-production (including Vercel
// Preview) and OpenRouter for production. Explicit selections must be valid.
// ---------------------------------------------------------------------------

export type AiProviderId = "opencode" | "openrouter";
export type AiProviderChoice = "auto" | AiProviderId;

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
  role: "preview" | "production";
};

const AI_ENV_VARS: Record<AiProviderId, string[]> = {
  opencode: ["OPENCODE_API_KEY", "OPENCODE_MODEL", "OPENCODE_SESSION_ID"],
  openrouter: [
    "OPENROUTER_API_KEY",
    "OPENROUTER_BASE_URL",
    "OPENROUTER_MODEL",
    "OPENROUTER_SITE_URL",
    "OPENROUTER_APP_NAME",
  ],
};

const AI_PROVIDER_CHOICES: readonly AiProviderChoice[] = [
  "auto",
  "opencode",
  "openrouter",
];

/**
 * Strict parser: trim + case-normalize and fail closed on unset/invalid values.
 * `auto` is only accepted when explicitly provided.
 */
export function parseAiProviderChoice(
  raw: string | undefined,
  envVar = "AI_PROVIDER",
): EnvParseResult<AiProviderChoice> {
  return parseEnumValue(raw, AI_PROVIDER_CHOICES, envVar);
}

export function getAiProviderSelection(
  kind: "analysis" | "listing",
): EnvParseResult<AiProviderChoice> {
  const envVar = kind === "analysis" ? "AI_PROVIDER" : "LISTING_PROVIDER";
  return parseAiProviderChoice(env(envVar), envVar);
}

/** Vercel Preview runs NODE_ENV=production; VERCEL_ENV disambiguates preview. */
export function defaultAiProviderForEnvironment(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
): AiProviderId {
  const normalizedVercel = vercelEnv?.trim().toLowerCase();
  if (normalizedVercel === "preview" || normalizedVercel === "development") {
    return "opencode";
  }
  if (normalizedVercel === "production") return "openrouter";
  return nodeEnv === "production" ? "openrouter" : "opencode";
}

function aiRouteLabel(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  vercelEnv: string | undefined = process.env.VERCEL_ENV,
): string {
  const normalizedVercel = vercelEnv?.trim().toLowerCase();
  if (normalizedVercel === "preview") return "Preview route";
  if (
    normalizedVercel === "production" ||
    (!normalizedVercel && nodeEnv === "production")
  ) {
    return "Production route";
  }
  return "Development route";
}

export function getAiGatewayConfig(provider: AiProviderId): AiGatewayConfig | null {
  if (provider === "opencode") {
    const apiKey = env("OPENCODE_API_KEY");
    if (!apiKey) return null;
    const model = env("OPENCODE_MODEL") ?? "gpt-6-luna";
    const extraHeaders: Record<string, string> = {};
    // Only send a session header when an operator explicitly configures one; never fall
    // back to a shared static identifier across users/requests.
    const sessionId = env("OPENCODE_SESSION_ID");
    if (sessionId) extraHeaders["x-opencode-session"] = sessionId;
    return {
      provider,
      label: "OpenCode Console",
      keyEnvVar: "OPENCODE_API_KEY",
      apiKey,
      baseUrl: "https://opencode.ai/inference/openai/v1",
      visionModel: model,
      textModel: model,
      extraHeaders,
      role: "preview",
    };
  }

  const apiKey = env("OPENROUTER_API_KEY");
  if (!apiKey) return null;
  const model = env("OPENROUTER_MODEL") ?? "openai/gpt-6-luna";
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
    visionModel: model,
    textModel: model,
    extraHeaders,
    role: "production",
  };
}

export type ResolvedAiProvider =
  | {
      provider: "invalid";
      intended: null;
      explicit: false;
      error: string;
    }
  | {
      /** Live provider that will actually serve requests. */
      provider: AiProviderId;
      /** Live provider chosen by auto/explicit routing. */
      intended: AiProviderId;
      explicit: boolean;
      error: null;
    };

export function resolveAiProviderId(
  kind: "analysis" | "listing",
  options?: { nodeEnv?: string; vercelEnv?: string },
): ResolvedAiProvider {
  const selection = getAiProviderSelection(kind);
  if (!selection.ok) {
    return {
      provider: "invalid",
      intended: null,
      explicit: false,
      error: selection.issue,
    };
  }
  if (selection.value === "opencode" || selection.value === "openrouter") {
    return {
      provider: selection.value,
      intended: selection.value,
      explicit: true,
      error: null,
    };
  }
  const intended = defaultAiProviderForEnvironment(
    options?.nodeEnv ?? process.env.NODE_ENV,
    options?.vercelEnv ?? process.env.VERCEL_ENV,
  );
  return { provider: intended, intended, explicit: false, error: null };
}

function buildAiProviderStatus(kind: "analysis" | "listing"): ProviderStatus {
  const envVar = kind === "analysis" ? "AI_PROVIDER" : "LISTING_PROVIDER";
  const resolved = resolveAiProviderId(kind);
  const noun = kind === "analysis" ? "analysis" : "listing writer";

  if (resolved.provider === "invalid") {
    return {
      id: "invalid",
      label: "AI configuration invalid",
      configured: false,
      note: resolved.error,
      envVars: [envVar],
    };
  }

  const provider = resolved.provider;
  const config = getAiGatewayConfig(provider);
  const labelName = provider === "opencode" ? "OpenCode Console" : "OpenRouter";
  const route = aiRouteLabel();
  const envKey = provider === "opencode" ? "OPENCODE_API_KEY" : "OPENROUTER_API_KEY";
  const keyMissing = !config;
  return {
    id: provider,
    label: `${labelName} ${noun}`,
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

export type EbayEnvironment = "production" | "sandbox";

export const EBAY_API_ENV_SCOPED_KEYS = [
  "CLIENT_ID",
  "CLIENT_SECRET",
  "RUNAME",
  "REFRESH_TOKEN",
  "FULFILLMENT_POLICY_ID",
  "FREE_SHIPPING_FULFILLMENT_POLICY_ID",
  "PAYMENT_POLICY_ID",
  "RETURN_POLICY_ID",
  "MERCHANT_LOCATION_KEY",
] as const;

export type EbayEnvironmentScopedKey = (typeof EBAY_API_ENV_SCOPED_KEYS)[number];

export function ebayEnvVarName(
  environment: EbayEnvironment,
  key: EbayEnvironmentScopedKey,
): string {
  return environment === "sandbox" ? `EBAY_SANDBOX_${key}` : `EBAY_PRODUCTION_${key}`;
}

function parseEbayEnvironment(): EnvParseResult<EbayEnvironment> {
  return parseEnumValue(
    env("EBAY_API_ENV"),
    ["sandbox", "production"] as const,
    "EBAY_API_ENV",
  );
}

export function getEbayEnvironment(): EbayEnvironment | null {
  const parsed = parseEbayEnvironment();
  return parsed.ok ? parsed.value : null;
}

export function getAuthorizedEbaySellerUserIds(): string[] {
  return (env("EBAY_SELLER_USER_IDS") ?? "")
    .split(/[,\s]+/)
    .map((id) => id.trim())
    .filter(Boolean);
}

export type EbayAppConfig = {
  environment: EbayEnvironment;
  environmentConfigured: boolean;
  environmentIssue: string | null;
  clientId: string | null;
  clientSecret: string | null;
  ruName: string | null;
  marketplaceId: string;
  tradingCompatibilityLevel: string;
  /** Browse app token readiness: active environment + client ID + client secret. */
  researchConfigured: boolean;
  /** In-app seller OAuth readiness: active environment + client ID + client secret + RuName. */
  oauthConfigured: boolean;
};

export type EbayConfig = {
  environment: EbayEnvironment;
  environmentConfigured?: boolean;
  environmentIssue?: string | null;
  clientId: string | null;
  clientSecret: string | null;
  refreshToken: string | null;
  fulfillmentPolicyId: string | null;
  freeShippingFulfillmentPolicyId: string | null;
  paymentPolicyId: string | null;
  returnPolicyId: string | null;
  merchantLocationKey: string | null;
  marketplaceId: string;
  tradingCompatibilityLevel: string;
  researchConfigured: boolean;
  listingManagementConfigured: boolean;
  publishConfigured: boolean;
};

export function missingEbayAppEnvVars(
  appConfig: EbayAppConfig,
  options: { requireRuName?: boolean } = {},
): string[] {
  if (!appConfig.environmentConfigured) return ["EBAY_API_ENV"];
  const missing: string[] = [];
  if (!appConfig.clientId) {
    missing.push(ebayEnvVarName(appConfig.environment, "CLIENT_ID"));
  }
  if (!appConfig.clientSecret) {
    missing.push(ebayEnvVarName(appConfig.environment, "CLIENT_SECRET"));
  }
  if (options.requireRuName && !appConfig.ruName) {
    missing.push(ebayEnvVarName(appConfig.environment, "RUNAME"));
  }
  return missing;
}

type EbayEnvironmentContext = {
  environment: EbayEnvironment;
  environmentConfigured: boolean;
  environmentIssue: string | null;
  scopedEnv: (key: EbayEnvironmentScopedKey) => string | undefined;
};

function readEbayEnvironmentContext(): EbayEnvironmentContext {
  const environmentParsed = parseEbayEnvironment();
  const environmentConfigured = environmentParsed.ok;
  // Compatibility placeholder for adapters; live flags are always false when unset/invalid,
  // so this value is never used for an outbound request unless environmentConfigured is true.
  const environment: EbayEnvironment = environmentParsed.ok
    ? environmentParsed.value
    : "production";
  return {
    environment,
    environmentConfigured,
    environmentIssue: environmentParsed.ok ? null : environmentParsed.issue,
    scopedEnv: (key) =>
      environmentParsed.ok ? env(ebayEnvVarName(environment, key)) : undefined,
  };
}

function buildEbayAppConfig(context: EbayEnvironmentContext): EbayAppConfig {
  const clientId = context.scopedEnv("CLIENT_ID") ?? null;
  const clientSecret = context.scopedEnv("CLIENT_SECRET") ?? null;
  const ruName = context.scopedEnv("RUNAME") ?? null;
  const researchConfigured = Boolean(
    context.environmentConfigured && clientId && clientSecret,
  );
  const oauthConfigured = Boolean(
    context.environmentConfigured && clientId && clientSecret && ruName,
  );
  return {
    environment: context.environment,
    environmentConfigured: context.environmentConfigured,
    environmentIssue: context.environmentIssue,
    clientId,
    clientSecret,
    ruName,
    marketplaceId: env("EBAY_MARKETPLACE_ID") ?? "EBAY_US",
    tradingCompatibilityLevel: env("EBAY_TRADING_COMPATIBILITY_LEVEL") ?? "1323",
    researchConfigured,
    oauthConfigured,
  };
}

/** App-level eBay configuration shared by research and in-app seller OAuth. */
export function getEbayAppConfig(): EbayAppConfig {
  return buildEbayAppConfig(readEbayEnvironmentContext());
}

/**
 * Full eBay configuration including legacy deployment-wide seller credentials.
 * Legacy seller fields remain readable for migration fallback, but new seller
 * flows use per-user connections.
 */
export function getEbayConfig(): EbayConfig {
  const context = readEbayEnvironmentContext();
  const app = buildEbayAppConfig(context);
  const scopedEnv = context.scopedEnv;
  const refreshToken = scopedEnv("REFRESH_TOKEN");
  const fulfillmentPolicyId = scopedEnv("FULFILLMENT_POLICY_ID");
  const freeShippingFulfillmentPolicyId = scopedEnv(
    "FREE_SHIPPING_FULFILLMENT_POLICY_ID",
  );
  const paymentPolicyId = scopedEnv("PAYMENT_POLICY_ID");
  const returnPolicyId = scopedEnv("RETURN_POLICY_ID");
  const merchantLocationKey = scopedEnv("MERCHANT_LOCATION_KEY");
  const sellerConfigured = getAuthorizedEbaySellerUserIds().length > 0;
  // Every legacy live action uses the deployment-wide eBay seller token, so an explicit
  // owner allowlist (Supabase user IDs) is required before enabling them.
  const listingManagementConfigured = Boolean(
    app.environmentConfigured &&
    app.clientId &&
    app.clientSecret &&
    refreshToken &&
    sellerConfigured,
  );
  const publishConfigured = Boolean(
    app.environmentConfigured &&
    app.clientId &&
    app.clientSecret &&
    refreshToken &&
    fulfillmentPolicyId &&
    paymentPolicyId &&
    returnPolicyId &&
    merchantLocationKey &&
    sellerConfigured,
  );
  return {
    environment: app.environment,
    environmentConfigured: app.environmentConfigured,
    environmentIssue: app.environmentIssue,
    clientId: app.clientId,
    clientSecret: app.clientSecret,
    refreshToken: refreshToken ?? null,
    fulfillmentPolicyId: fulfillmentPolicyId ?? null,
    freeShippingFulfillmentPolicyId: freeShippingFulfillmentPolicyId ?? null,
    paymentPolicyId: paymentPolicyId ?? null,
    returnPolicyId: returnPolicyId ?? null,
    merchantLocationKey: merchantLocationKey ?? null,
    marketplaceId: app.marketplaceId,
    tradingCompatibilityLevel: app.tradingCompatibilityLevel,
    researchConfigured: app.researchConfigured,
    listingManagementConfigured,
    publishConfigured,
  };
}

// ---------------------------------------------------------------------------
// Public runtime configuration (browser-safe)
// ---------------------------------------------------------------------------

function getResearchProviderStatus(): ProviderStatus {
  const ebay = getEbayConfig();
  if (!ebay.environmentConfigured) {
    return {
      id: "ebay_browse",
      label: "eBay Browse API",
      configured: false,
      note:
        ebay.environmentIssue ??
        "EBAY_API_ENV is required and must be sandbox or production.",
      envVars: ["EBAY_API_ENV"],
    };
  }
  const clientIdVar = ebayEnvVarName(ebay.environment, "CLIENT_ID");
  const clientSecretVar = ebayEnvVarName(ebay.environment, "CLIENT_SECRET");
  const envVars = ["EBAY_API_ENV", clientIdVar, clientSecretVar];
  const missing = [clientIdVar, clientSecretVar].filter((name) => !env(name));
  return {
    id: "ebay_browse",
    label: "eBay Browse API",
    configured: ebay.researchConfigured,
    note: ebay.researchConfigured
      ? "Returns live active eBay listings — not sold comps. Not verified by FlipKit until your first live request."
      : `Add the missing eBay research settings for the ${ebay.environment} environment on the server: ${missing.join(", ")}.`,
    envVars,
  };
}

function getMarketplaceProviderStatus(): ProviderStatus {
  const ebay = getEbayAppConfig();
  if (!ebay.environmentConfigured) {
    return {
      id: "ebay",
      label: "eBay Sell + Trading APIs",
      configured: false,
      note:
        ebay.environmentIssue ??
        "EBAY_API_ENV is required and must be sandbox or production.",
      envVars: ["EBAY_API_ENV"],
    };
  }
  const envName = (key: EbayEnvironmentScopedKey) =>
    ebayEnvVarName(ebay.environment, key);
  const envVars = [
    "EBAY_API_ENV",
    envName("CLIENT_ID"),
    envName("CLIENT_SECRET"),
    envName("RUNAME"),
    "EBAY_MARKETPLACE_ID",
    "EBAY_TRADING_COMPATIBILITY_LEVEL",
  ];
  const missing = [
    envName("CLIENT_ID"),
    envName("CLIENT_SECRET"),
    envName("RUNAME"),
  ].filter((name) => !env(name));
  return {
    id: "ebay",
    label: "eBay Sell + Trading APIs",
    configured: ebay.oauthConfigured,
    note: ebay.oauthConfigured
      ? `eBay ${ebay.environment} app configured. Connect your seller account in Settings.`
      : `Add the missing eBay app settings for the ${ebay.environment} environment on the server: ${missing.join(", ")}. Sellers connect their own eBay accounts in Settings.`,
    envVars,
  };
}

/** Builds the browser-safe runtime configuration. Never includes private secrets. */
export function getPublicConfig(): PublicConfig {
  const supabaseStatus = getSupabaseConfigStatus();
  const supabase = supabaseStatus.config;
  const ai = buildAiProviderStatus("analysis");
  const listing = buildAiProviderStatus("listing");

  return {
    appName: "FlipKit",
    version: "0.2.0",
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? "development",
    storage: {
      kind: "supabase",
      label: "Supabase (Postgres + Storage)",
      configured: Boolean(supabase),
      note: supabase
        ? "Data is stored in your Supabase project and protected with row-level security."
        : (supabaseStatus.error ??
          "Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY on the server to enable Supabase storage and authentication."),
    },
    supabase,
    auth: {
      signupEnabled: getSignupEnabled(),
    },
    providers: {
      ai,
      research: getResearchProviderStatus(),
      listing,
      marketplace: getMarketplaceProviderStatus(),
      imageEnhancement: {
        id: "sharp",
        label: "Studio enhance (Sharp)",
        configured: true,
        note: "Real server-side image processing: auto-rotate, exposure lift, color polish, gentle sharpen. Originals are kept.",
        envVars: [],
      },
    },
  };
}
