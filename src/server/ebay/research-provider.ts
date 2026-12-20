import "server-only";
import { computeResearchStats } from "@/features/research/pricing";
import type {
  MarketComp,
  MarketResearch,
  MarketResearchProvider,
  ResearchInput,
} from "@/features/research/types";
import type { EbayServerConfig } from "./client";
import { EbayRateLimitError, ebayErrorMessage, ebayFetch } from "./client";
import { ProviderRequestError } from "@/lib/errors";

type BrowseItemSummary = {
  itemId?: string;
  title?: string;
  price?: { value?: string; currency?: string };
  condition?: string;
  itemWebUrl?: string;
  itemCreationDate?: string;
};

type BrowseSearchResponse = {
  itemSummaries?: BrowseItemSummary[];
  total?: number;
};

/**
 * Live comparable research via the eBay Buy Browse API.
 * Returns ACTIVE listings (asking prices), not sold comps. Sold comps would require
 * eBay Marketplace Insights access, which this build does not assume.
 */
export class EbayBrowseResearchProvider implements MarketResearchProvider {
  readonly id = "ebay_browse";
  readonly label = "eBay Browse API";
  readonly demo = false;

  constructor(private readonly config: EbayServerConfig) {}

  async research(input: ResearchInput): Promise<MarketResearch> {
    // Keep queries concise; eBay search works best with brand + model + key nouns.
    const query = input.query.replace(/\s+/g, " ").trim().slice(0, 100) || "resale item";
    const params = new URLSearchParams({
      q: query,
      limit: "20",
      filter: "buyingOptions:{FIXED_PRICE}",
    });
    const { status, data, retryAfter } = await ebayFetch(this.config, {
      method: "GET",
      path: `/buy/browse/v1/item_summary/search?${params.toString()}`,
      tokenKind: "app",
    });

    if (status < 200 || status >= 300) {
      if (status === 401 || status === 403) {
        throw new ProviderRequestError(
          "eBay rejected the research credentials or the Buy API scope. Confirm your eBay app keyset and OAuth scopes.",
          502,
        );
      }
      if (status === 429) {
        const suffix = retryAfter ? ` Retry-After: ${retryAfter}.` : "";
        throw new EbayRateLimitError(
          `eBay rate-limited the research request. Try again shortly.${suffix}`,
          retryAfter,
        );
      }
      throw new ProviderRequestError(
        `eBay Browse research failed (${status}): ${ebayErrorMessage(data, "unexpected response", [this.config.clientSecret, this.config.refreshToken])}`,
        502,
      );
    }

    const payload = (data ?? {}) as BrowseSearchResponse;
    const summaries = Array.isArray(payload.itemSummaries) ? payload.itemSummaries : [];
    const comps: MarketComp[] = [];
    for (const summary of summaries) {
      const rawPrice = Number.parseFloat(summary.price?.value ?? "");
      const currency = summary.price?.currency;
      if (!Number.isFinite(rawPrice) || rawPrice <= 0 || currency !== "USD") continue;
      if (!summary.title || !summary.itemId) continue;
      comps.push({
        id: `ebay-${summary.itemId}`,
        title: summary.title.slice(0, 160),
        priceCents: Math.round(rawPrice * 100),
        currency: "USD",
        condition: summary.condition?.replace(/_/g, " ") ?? "Unknown",
        kind: "active",
        date: summary.itemCreationDate ?? null,
        platform: "eBay",
        url: summary.itemWebUrl ?? null,
        matchScore: Math.max(0.5, 0.95 - comps.length * 0.02),
      });
    }

    const stats = computeResearchStats(comps);
    return {
      source: "ebay_browse",
      demo: false,
      compType: "active",
      query,
      currency: "USD",
      generatedAt: new Date().toISOString(),
      stats,
      comps,
      disclaimer:
        "Active eBay listings returned by the eBay Browse API. These are asking prices, not sold prices. Shipping, returns, and item accuracy vary by seller.",
    };
  }
}
