import "server-only";
import { z } from "zod";
import { conditionGradeMeta } from "@/features/condition/types";
import type { InventoryItem } from "@/features/inventory/types";
import {
  MAX_CONDITION_DESCRIPTION_LENGTH,
  MAX_LISTING_DESCRIPTION_LENGTH,
  MAX_RETURNS_LENGTH,
  MIN_DESCRIPTION_LENGTH,
  defaultListingPackage,
  listingPriceForItem,
  normalizeListingKeywords,
  normalizeListingQuantity,
  normalizeListingSpecifics,
  normalizeNonNegativeCents,
  truncateTitle,
} from "@/features/listings/generation";
import type { ListingDraft, ListingGenerationProvider } from "@/features/listings/types";
import type { AiGatewayConfig } from "@/lib/config/server";
import { callAiGatewayJson, type AiGatewayClientConfig } from "./gateway-client";

const listingResponseSchema = z.object({
  title: z.string().min(1).max(160),
  description: z.string().min(1).max(12000),
  categoryPath: z.string().max(240),
  categoryId: z.string().max(24),
  conditionDescription: z.string().max(1200),
  itemSpecifics: z
    .array(
      z.object({ name: z.string().min(1).max(65), value: z.string().min(1).max(300) }),
    )
    .max(25),
  keywords: z.array(z.string().max(60)).max(20),
  shippingStrategy: z.enum(["buyer_pays", "free_shipping"]),
  returns: z.string().max(1000),
});

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "description",
    "categoryPath",
    "categoryId",
    "conditionDescription",
    "itemSpecifics",
    "keywords",
    "shippingStrategy",
    "returns",
  ],
  properties: {
    title: { type: "string" },
    description: { type: "string" },
    categoryPath: { type: "string" },
    categoryId: { type: "string" },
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
    shippingStrategy: {
      type: "string",
      enum: ["buyer_pays", "free_shipping"],
    },
    returns: { type: "string" },
  },
} as const;

export class GatewayListingProvider implements ListingGenerationProvider {
  readonly id: string;
  readonly label: string;
  readonly demo = false;

  constructor(private readonly config: AiGatewayConfig) {
    this.id = config.provider;
    this.label = `${config.label} listing writer`;
  }

  async generate(item: InventoryItem): Promise<ListingDraft> {
    const grade = conditionGradeMeta[item.conditionGrade];
    const priceCents = listingPriceForItem(item);
    const shipping = item.shipping;
    const packageInfo = defaultListingPackage(item);

    const listingContext = {
      title: item.title,
      brand: item.brand,
      model: item.model,
      category: item.category,
      description: item.description,
      condition: {
        grade: item.conditionGrade,
        gradeLabel: grade.label,
        score: item.conditionScore,
        summary: item.conditionSummary,
        notes: item.conditionNotes,
        defects: item.defects,
      },
      attributes: item.aiAnalysis?.attributes ?? {},
      keywords: item.aiAnalysis?.keywords ?? [],
      price: (priceCents / 100).toFixed(2),
      shipping: shipping
        ? {
            package: shipping.package,
            recommendedService: shipping.recommendedServiceId,
            estimatedCost: (shipping.recommendedCostCents / 100).toFixed(2),
            freeShippingSuggested: shipping.freeShippingSuggested,
          }
        : null,
    };

    const raw = await callAiGatewayJson<unknown>({
      config: this.config as AiGatewayClientConfig,
      model: this.config.textModel,
      jsonSchema: {
        name: "flipkit_listing_draft",
        schema: JSON_SCHEMA as unknown as Record<string, unknown>,
      },
      messages: [
        {
          role: "system",
          content:
            "You are FlipKit's listing copywriter for independent resellers. Write accurate, scannable marketplace listings using only the facts provided. Do not invent measurements, authenticity, testing, or accessories. Return only the requested JSON.",
        },
        {
          role: "user",
          content: [
            "Create a marketplace-ready listing draft from this inventory record.",
            "Title: 80 characters max, front-load brand/model/type/key attributes, no ALL CAPS or promotional fluff.",
            "Description: plain text with short paragraphs and clear CONDITION, DETAILS, SHIPPING, and RETURNS sections. Be honest about flaws.",
            "categoryId: numeric eBay category ID only if you are confident; otherwise return an empty string.",
            "shippingStrategy: use free_shipping only when the shipping data suggests it, otherwise buyer_pays.",
            JSON.stringify(listingContext, null, 2),
          ].join("\n\n"),
        },
      ],
    });

    const parsed = listingResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error("The AI listing response did not match the expected format.");
    }
    const data = parsed.data;
    const now = new Date().toISOString();
    const title = truncateTitle(data.title);
    const description = data.description.trim().slice(0, MAX_LISTING_DESCRIPTION_LENGTH);
    if (!title || !description) {
      throw new Error("The AI listing response did not match the expected format.");
    }
    const trimmedCategoryId = data.categoryId.trim();
    const categoryId = /^\d{1,20}$/.test(trimmedCategoryId) ? trimmedCategoryId : "";
    const specifics = normalizeListingSpecifics(data.itemSpecifics);
    const keywords = normalizeListingKeywords(data.keywords);

    return {
      source: this.config.provider,
      demo: false,
      generatedAt: now,
      updatedAt: now,
      title,
      description,
      categoryPath: data.categoryPath.trim() || item.category,
      categoryId,
      conditionGrade: item.conditionGrade,
      conditionDescription: data.conditionDescription
        .trim()
        .slice(0, MAX_CONDITION_DESCRIPTION_LENGTH),
      priceCents,
      currency: "USD",
      quantity: normalizeListingQuantity(item.quantity),
      itemSpecifics: specifics,
      keywords,
      shippingStrategy: data.shippingStrategy,
      shippingCostCents: normalizeNonNegativeCents(shipping?.recommendedCostCents),
      returns:
        data.returns.trim().slice(0, MAX_RETURNS_LENGTH) ||
        "30-day returns accepted. Buyer pays return shipping unless the item arrives not as described.",
      package: packageInfo,
      status:
        title.length > 0 && description.length >= MIN_DESCRIPTION_LENGTH
          ? "ready"
          : "draft",
      disclaimer: `Draft written by ${this.config.label} (${this.config.textModel}) from your inventory record. Verify every claim, measurement, and policy before publishing.`,
    };
  }
}
