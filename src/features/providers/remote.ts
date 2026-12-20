import type { AiAnalysisProvider, AnalysisInput } from "@/features/analysis/types";
import type { InventoryItem } from "@/features/inventory/types";
import { toListingGenerationInput } from "@/features/listings/generation";
import type {
  ListingDraft,
  ListingGenerationInput,
  ListingGenerationProvider,
  MarketplacePublication,
} from "@/features/listings/types";
import type {
  MarketplaceAdapter,
  MarketplacePublishRequest,
} from "@/features/marketplace/types";
import type { MarketResearchProvider, ResearchInput } from "@/features/research/types";
import {
  analysisSchema,
  inventoryItemSchema,
  listingDraftSchema,
  marketResearchSchema,
  marketplacePublicationSchema,
} from "@/lib/schemas";

export async function postJson<T>(path: string, body: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new Error(
      "FlipKit's server could not be reached. Check your connection and try again.",
    );
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = (payload as { error?: { message?: string } } | null)?.error?.message;
    if (response.status === 401) {
      throw new Error("Your session has expired. Sign in again to continue.");
    }
    throw new Error(message || `Request failed (${response.status}).`);
  }
  return payload as T;
}

export class RemoteAiAnalysisProvider implements AiAnalysisProvider {
  readonly id: string;
  readonly label: string;
  readonly demo = false;

  constructor(options?: { id?: string; label?: string }) {
    this.id = options?.id ?? "opencode";
    this.label = options?.label ?? "AI vision analysis";
  }

  async analyze(input: AnalysisInput) {
    if (!input.itemId) {
      throw new Error("Save the item and its photos before running live AI analysis.");
    }
    const data = await postJson<{ analysis: unknown }>("/api/ai/analyze", {
      itemId: input.itemId,
      photoIds: input.photoIds ?? [],
      hint: input.hint,
      photoCount: input.photoCount,
    });
    return analysisSchema.parse(data.analysis);
  }
}

export class RemoteMarketResearchProvider implements MarketResearchProvider {
  readonly id = "ebay_browse";
  readonly label = "eBay Browse API";
  readonly demo = false;

  async research(input: ResearchInput) {
    const data = await postJson<{ research: unknown }>("/api/research", input);
    return marketResearchSchema.parse(data.research);
  }
}

export class RemoteListingProvider implements ListingGenerationProvider {
  readonly id: string;
  readonly label: string;
  readonly demo = false;

  constructor(options?: { id?: string; label?: string }) {
    this.id = options?.id ?? "opencode";
    this.label = options?.label ?? "AI listing writer";
  }

  async generate(item: ListingGenerationInput): Promise<ListingDraft> {
    // Send only the allowlisted listing context; never internal notes, costs, research, etc.
    const data = await postJson<{ listing: unknown }>("/api/listings/generate", {
      item: toListingGenerationInput(item),
    });
    return listingDraftSchema.parse(data.listing);
  }
}

export type RemoteMarketplacePublishResult = {
  publication: MarketplacePublication;
  item: InventoryItem;
  alreadyPublished: boolean;
};

export class RemoteMarketplaceAdapter implements MarketplaceAdapter {
  readonly id = "ebay" as const;
  readonly label: string;
  readonly mode = "live" as const;
  readonly configured: boolean;

  constructor(options?: { configured?: boolean; label?: string }) {
    this.label = options?.label ?? "eBay Sell API";
    // Reflect runtime marketplace configuration; never claim live routes are ready
    // when `/api/config` reports the marketplace provider unconfigured.
    this.configured = options?.configured ?? false;
  }

  /** Full authoritative publish response, including the server-persisted inventory item. */
  async publishWithResult(
    request: MarketplacePublishRequest,
  ): Promise<RemoteMarketplacePublishResult> {
    const data = await postJson<{
      publication: unknown;
      item: unknown;
      alreadyPublished?: unknown;
    }>("/api/marketplace/publish", {
      itemId: request.item.id,
      listing: request.listing,
    });
    return {
      publication: marketplacePublicationSchema.parse(data.publication),
      item: inventoryItemSchema.parse(data.item),
      alreadyPublished: data.alreadyPublished === true,
    };
  }

  async publish(request: MarketplacePublishRequest) {
    return (await this.publishWithResult(request)).publication;
  }
}
