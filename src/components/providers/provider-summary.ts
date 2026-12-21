import type { PublicConfig, ProviderStatus } from "@/lib/config/types";

export type ProviderMap = PublicConfig["providers"];
export type ProviderKey = keyof ProviderMap;

export function getProviderStatusLabel(provider: ProviderStatus): string {
  return provider.configured ? "Configured" : "Not configured";
}

/** Live provider readiness summary for the capture flow. */
export function getCaptureProviderStatus(providers: ProviderMap): {
  configured: boolean;
  label: string;
} {
  const missing: string[] = [];
  if (!providers.ai.configured) missing.push("AI analysis");
  if (!providers.research.configured) missing.push("market research");
  if (!providers.listing.configured) missing.push("listing writer");
  if (missing.length === 0) {
    return { configured: true, label: `AI: ${providers.ai.label}` };
  }
  return { configured: false, label: `Not configured: ${missing.join(", ")}` };
}

export function getFeaturedAnalysisLabel(
  item: { aiAnalysis?: unknown | null } | null | undefined,
): string {
  if (!item) return "Ready to capture";
  if (!item.aiAnalysis) return "Awaiting analysis";
  return "AI analyzed";
}
