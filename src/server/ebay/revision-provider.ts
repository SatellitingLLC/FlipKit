import "server-only";
import { z } from "zod";
import { buildGenericRevisionProposal } from "@/features/ebay/edit-draft";
import type {
  ListingRevisionInput,
  ListingRevisionProposal,
  ListingRevisionProvider,
} from "@/features/ebay/types";
import {
  MAX_CONDITION_DESCRIPTION_LENGTH,
  MAX_LISTING_DESCRIPTION_LENGTH,
  normalizeListingKeywords,
  normalizeListingSpecifics,
  truncateTitle,
} from "@/features/listings/generation";
import type { AiGatewayConfig } from "@/lib/config/server";
import { callAiGatewayJson } from "../ai/gateway-client";

const revisionResponseSchema = z.object({
  title: z.string().min(1).max(160),
  description: z.string().min(1).max(12000),
  conditionDescription: z.string().max(1400),
  itemSpecifics: z
    .array(
      z.object({ name: z.string().min(1).max(80), value: z.string().min(1).max(350) }),
    )
    .max(30),
  keywords: z.array(z.string().max(80)).max(20),
  summary: z.string().min(1).max(1200),
});

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "description",
    "conditionDescription",
    "itemSpecifics",
    "keywords",
    "summary",
  ],
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    conditionDescription: { type: "string" },
    itemSpecifics: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "value"],
        properties: { name: { type: "string" }, value: { type: "string" } },
      },
    },
    keywords: { type: "array", items: { type: "string" } },
    summary: { type: "string" },
  },
} as const;

/**
 * AI listing-refresh provider for existing eBay listings. Uses the same gateway routing as
 * FlipKit's listing writer (OpenCode locally, OpenRouter in production).
 */
export class GatewayListingRevisionProvider implements ListingRevisionProvider {
  readonly id: string;
  readonly label: string;
  readonly demo = false;

  constructor(private readonly config: AiGatewayConfig) {
    this.id = config.provider;
    this.label = `${config.label} listing refresh`;
  }

  async revise(input: ListingRevisionInput): Promise<ListingRevisionProposal> {
    const { listing, pricing } = input;
    const context = {
      currentListing: {
        title: listing.title,
        price: (listing.priceCents / 100).toFixed(2),
        currency: listing.currency,
        format: listing.format,
        condition: listing.condition,
        conditionDescription: listing.conditionDescription,
        categoryPath: listing.categoryPath,
        description: listing.description,
        itemSpecifics: listing.itemSpecifics,
        sku: listing.sku,
      },
      flipkitPricing: pricing
        ? {
            currentPrice: (pricing.currentCents / 100).toFixed(2),
            formulaSuggestedPrice: (pricing.suggestedPriceCents / 100).toFixed(2),
            quickSale: (pricing.quickSaleCents / 100).toFixed(2),
            highRange: (pricing.highCents / 100).toFixed(2),
            researchSource: pricing.researchSource,
            compCount: pricing.compCount,
            rationale: pricing.rationale,
          }
        : null,
    };

    const raw = await callAiGatewayJson<unknown>({
      config: this.config,
      model: this.config.textModel,
      jsonSchema: {
        name: "flipkit_ebay_listing_refresh",
        schema: JSON_SCHEMA as unknown as Record<string, unknown>,
      },
      messages: [
        {
          role: "system",
          content:
            "You are FlipKit's eBay listing refresh specialist. Improve an existing active listing using only facts present in the supplied listing data. Never invent measurements, authenticity, testing, accessories, or upgrades. If a fact is unstated, keep it unstated or advise verification only in the summary, not in customer-facing copy. Return only the requested JSON.",
        },
        {
          role: "user",
          content: [
            "Create a refreshed version of this active eBay listing for the seller to review before applying.",
            "title: 80 characters max, front-load brand/model/type/key attributes, no ALL CAPS, no keyword stuffing, preserve material facts such as 'body only', 'untested', or 'for parts'.",
            "description: plain text with short paragraphs and clear CONDITION, DETAILS, SHIPPING, and RETURNS sections. Be candid about flaws already visible in the listing data; do not add new flaws or claim testing that is not stated.",
            "conditionDescription: <= 1000 characters, factual and concise.",
            "itemSpecifics: 5–15 accurate name/value pairs combining existing specifics with useful category attributes supported by the listing data.",
            "keywords: <= 13 search phrases for the seller's reference.",
            "summary: 1–2 sentences explaining what you improved and why.",
            "The FlipKit pricing suggestion is provided for context only. Do not contradict it. Price is handled separately by FlipKit's formula.",
            JSON.stringify(context, null, 2),
          ].join("\n\n"),
        },
      ],
    });

    const parsed = revisionResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(
        "The AI listing refresh response did not match the expected format.",
      );
    }
    const data = parsed.data;
    const title = truncateTitle(data.title);
    const description = data.description.trim().slice(0, MAX_LISTING_DESCRIPTION_LENGTH);
    const summary = data.summary.trim();
    if (!title || !description || !summary) {
      throw new Error(
        "The AI listing refresh response did not match the expected format.",
      );
    }
    const specifics = normalizeListingSpecifics(data.itemSpecifics);
    return {
      title,
      description,
      conditionDescription: data.conditionDescription
        .trim()
        .slice(0, MAX_CONDITION_DESCRIPTION_LENGTH),
      itemSpecifics: specifics,
      keywords: normalizeListingKeywords(data.keywords, 20),
      summary,
    };
  }
}

/** Deterministic refresh for explicit demo mode in connected workspaces. */
export class DemoListingRevisionProvider implements ListingRevisionProvider {
  readonly id = "demo";
  readonly label = "Demo refresh writer";
  readonly demo = true;

  async revise(input: ListingRevisionInput): Promise<ListingRevisionProposal> {
    return buildGenericRevisionProposal(input.listing, input.pricing);
  }
}
