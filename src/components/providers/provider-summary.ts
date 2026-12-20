import type { PublicConfig, ProviderStatus } from "@/lib/config/types";

export type ProviderMap = PublicConfig["providers"];
export type ProviderKey = keyof ProviderMap;

export function getDemoProviderKeys(providers: ProviderMap): ProviderKey[] {
  return (Object.keys(providers) as ProviderKey[]).filter((key) => providers[key].demo);
}

export function hasDemoProviders(providers: ProviderMap): boolean {
  return getDemoProviderKeys(providers).length > 0;
}

export function getProviderStatusLabel(provider: ProviderStatus): string {
  if (provider.demo) return "Demo";
  if (provider.configured) return "Configured";
  return "Not configured";
}

/** Compact badge copy for the capture flow; includes every demo provider that affects capture. */
export function getCaptureProviderBadge(providers: ProviderMap): {
  demo: boolean;
  label: string;
} {
  const parts: string[] = [];
  if (providers.ai.demo) parts.push("AI");
  if (providers.research.demo) parts.push("comps");
  if (providers.listing.demo) parts.push("writer");
  if (providers.marketplace.demo) parts.push("marketplace");
  if (parts.length === 0) {
    return { demo: false, label: `AI: ${providers.ai.label}` };
  }
  return { demo: true, label: `Demo: ${parts.join(", ")}` };
}

export function isLiveMarketplace(providers: ProviderMap): boolean {
  return providers.marketplace.id === "ebay" && !providers.marketplace.demo;
}

export type ItemDemoOutputs = {
  aiAnalysis?: { demo?: boolean } | null;
  research?: { demo?: boolean } | null;
  listing?: { demo?: boolean } | null;
  publication?: { mode?: string } | null;
};

export function hasDemoItemOutput(item: ItemDemoOutputs): boolean {
  return Boolean(
    item.aiAnalysis?.demo ||
    item.research?.demo ||
    item.listing?.demo ||
    item.publication?.mode === "demo",
  );
}

export function getItemProviderMode(
  item: ItemDemoOutputs,
  providers: ProviderMap,
): { demo: boolean; label: string } {
  const itemDemo = hasDemoItemOutput(item);
  const providerDemo =
    providers.ai.demo ||
    providers.research.demo ||
    providers.listing.demo ||
    providers.marketplace.demo;
  const demo = itemDemo || (item.aiAnalysis == null && providerDemo);
  return { demo, label: demo ? "Demo providers" : "Live providers" };
}

export function getFeaturedAnalysisLabel(
  item: ItemDemoOutputs | null | undefined,
): string {
  if (!item) return "Ready to capture";
  if (!item.aiAnalysis) return "Awaiting analysis";
  return item.aiAnalysis.demo ? "Demo analysis" : "AI analyzed";
}
