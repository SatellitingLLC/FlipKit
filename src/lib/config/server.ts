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

export function getOpenAiConfig(): {
  apiKey: string;
  baseUrl: string;
  visionModel: string;
  textModel: string;
} | null {
  const apiKey = env("OPENAI_API_KEY");
  if (!apiKey) return null;
  return {
    apiKey,
    baseUrl: (env("OPENAI_BASE_URL") ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
    visionModel: env("OPENAI_VISION_MODEL") ?? "gpt-4.1-mini",
    textModel: env("OPENAI_TEXT_MODEL") ?? "gpt-4.1-mini",
  };
}

export function getEbayEnvironment(): "production" | "sandbox" {
  return env("EBAY_ENVIRONMENT") === "sandbox" ? "sandbox" : "production";
}

export function getEbayConfig() {
  const environment = getEbayEnvironment();
  const clientId = env("EBAY_CLIENT_ID");
  const clientSecret = env("EBAY_CLIENT_SECRET");
  const refreshToken = env("EBAY_REFRESH_TOKEN");
  const fulfillmentPolicyId = env("EBAY_FULFILLMENT_POLICY_ID");
  const paymentPolicyId = env("EBAY_PAYMENT_POLICY_ID");
  const returnPolicyId = env("EBAY_RETURN_POLICY_ID");
  const merchantLocationKey = env("EBAY_MERCHANT_LOCATION_KEY");
  const marketplaceId = env("EBAY_MARKETPLACE_ID") ?? "EBAY_US";
  const researchConfigured = Boolean(clientId && clientSecret);
  const publishConfigured = Boolean(
    clientId &&
    clientSecret &&
    refreshToken &&
    fulfillmentPolicyId &&
    paymentPolicyId &&
    returnPolicyId &&
    merchantLocationKey,
  );
  return {
    environment,
    clientId: clientId ?? null,
    clientSecret: clientSecret ?? null,
    refreshToken: refreshToken ?? null,
    fulfillmentPolicyId: fulfillmentPolicyId ?? null,
    paymentPolicyId: paymentPolicyId ?? null,
    returnPolicyId: returnPolicyId ?? null,
    merchantLocationKey: merchantLocationKey ?? null,
    marketplaceId,
    researchConfigured,
    publishConfigured,
  };
}

function localModeProviderStatuses(): PublicConfig["providers"] {
  return {
    ai: {
      id: "demo",
      label: "Demo catalog analysis",
      demo: true,
      configured: true,
      note: "Deterministic note-based analysis from FlipKit's sample catalog. It never inspects photo pixels.",
      envVars: [],
    },
    research: {
      id: "demo",
      label: "Demo comps",
      demo: true,
      configured: true,
      note: "Synthetic sold comps for workflow testing — not live marketplace data.",
      envVars: [],
    },
    listing: {
      id: "demo",
      label: "Demo listing writer",
      demo: true,
      configured: true,
      note: "Deterministic listing drafts built from your item fields.",
      envVars: [],
    },
    imageEnhancement: {
      id: "sharp",
      label: "Studio enhance (local Sharp)",
      demo: false,
      configured: true,
      note: "Real local image processing: auto-rotate, exposure lift, color polish, gentle sharpen. Originals are kept.",
      envVars: [],
    },
    marketplace: {
      id: "demo",
      label: "Demo marketplace",
      demo: true,
      configured: true,
      note: "Sandbox publish simulation only — nothing is sent to eBay and no fees are charged.",
      envVars: [],
    },
  };
}

function connectedProviderStatuses(): PublicConfig["providers"] {
  const aiChoice = env("AI_PROVIDER") === "demo" ? "demo" : "openai";
  const listingChoice = env("LISTING_PROVIDER") === "demo" ? "demo" : "openai";
  const researchChoice = env("RESEARCH_PROVIDER") === "demo" ? "demo" : "ebay_browse";
  const marketplaceChoice = env("MARKETPLACE_PROVIDER") === "demo" ? "demo" : "ebay";
  const openAi = getOpenAiConfig();
  const ebay = getEbayConfig();
  const missingEbayResearch = ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET"].filter(
    (name) => !env(name),
  );
  const missingEbayPublish = [
    "EBAY_CLIENT_ID",
    "EBAY_CLIENT_SECRET",
    "EBAY_REFRESH_TOKEN",
    "EBAY_FULFILLMENT_POLICY_ID",
    "EBAY_PAYMENT_POLICY_ID",
    "EBAY_RETURN_POLICY_ID",
    "EBAY_MERCHANT_LOCATION_KEY",
  ].filter((name) => !env(name));

  const ai: ProviderStatus =
    aiChoice === "demo"
      ? {
          id: "demo",
          label: "Demo catalog analysis",
          demo: true,
          configured: true,
          note: "Demo provider explicitly enabled in connected mode. Results are labeled as demo.",
          envVars: [],
        }
      : {
          id: "openai",
          label: "OpenAI vision analysis",
          demo: false,
          configured: Boolean(openAi),
          note: openAi
            ? `Configured with ${openAi.visionModel}. Not verified by FlipKit until your first live request.`
            : "Add OPENAI_API_KEY on the server to enable live photo analysis.",
          envVars: ["OPENAI_API_KEY", "OPENAI_VISION_MODEL"],
        };

  const listing: ProviderStatus =
    listingChoice === "demo"
      ? {
          id: "demo",
          label: "Demo listing writer",
          demo: true,
          configured: true,
          note: "Demo provider explicitly enabled in connected mode. Drafts are labeled as demo.",
          envVars: [],
        }
      : {
          id: "openai",
          label: "OpenAI listing writer",
          demo: false,
          configured: Boolean(openAi),
          note: openAi
            ? `Configured with ${openAi.textModel}. Not verified by FlipKit until your first live request.`
            : "Add OPENAI_API_KEY on the server to enable AI listing drafts.",
          envVars: ["OPENAI_API_KEY", "OPENAI_TEXT_MODEL"],
        };

  const research: ProviderStatus =
    researchChoice === "demo"
      ? {
          id: "demo",
          label: "Demo comps",
          demo: true,
          configured: true,
          note: "Demo comps explicitly enabled in connected mode. Not live marketplace data.",
          envVars: [],
        }
      : {
          id: "ebay_browse",
          label: "eBay Browse API",
          demo: false,
          configured: ebay.researchConfigured,
          note: ebay.researchConfigured
            ? "Returns live active eBay listings — not sold comps. Not verified by FlipKit until your first live request."
            : `Add the missing eBay settings on the server: ${missingEbayResearch.join(", ")}.`,
          envVars: ["EBAY_CLIENT_ID", "EBAY_CLIENT_SECRET", "EBAY_ENVIRONMENT"],
        };

  const marketplace: ProviderStatus =
    marketplaceChoice === "demo"
      ? {
          id: "demo",
          label: "Demo marketplace",
          demo: true,
          configured: true,
          note: "Demo publish explicitly enabled in connected mode. Nothing is sent to eBay.",
          envVars: [],
        }
      : {
          id: "ebay",
          label: "eBay Sell API",
          demo: false,
          configured: ebay.publishConfigured,
          note: ebay.publishConfigured
            ? `eBay ${ebay.environment} credentials detected. FlipKit has not verified them — test with a low-risk item before relying on live publishing.`
            : `Add the missing eBay Sell settings on the server: ${missingEbayPublish.join(", ")}.`,
          envVars: [
            "EBAY_CLIENT_ID",
            "EBAY_CLIENT_SECRET",
            "EBAY_REFRESH_TOKEN",
            "EBAY_FULFILLMENT_POLICY_ID",
            "EBAY_PAYMENT_POLICY_ID",
            "EBAY_RETURN_POLICY_ID",
            "EBAY_MERCHANT_LOCATION_KEY",
            "EBAY_MARKETPLACE_ID",
            "EBAY_ENVIRONMENT",
          ],
        };

  return {
    ai,
    research,
    listing,
    marketplace,
    imageEnhancement: {
      id: "sharp",
      label: "Studio enhance (local Sharp)",
      demo: false,
      configured: true,
      note: "Real local image processing: auto-rotate, exposure lift, color polish, gentle sharpen. Originals are kept.",
      envVars: [],
    },
  };
}

/** Builds the browser-safe runtime configuration. Never includes private secrets. */
export function getPublicConfig(): PublicConfig {
  const mode = getAppMode();
  const supabase = mode === "connected" ? getSupabaseConfig() : null;
  const providerStatuses =
    mode === "local" ? localModeProviderStatuses() : connectedProviderStatuses();

  return {
    appName: "FlipKit",
    version: "0.1.0",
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
    providers: providerStatuses,
    features: {
      authRequired: mode === "connected",
      localReset: mode === "local",
      sampleData: mode === "local",
    },
  };
}
