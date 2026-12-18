import { z } from "zod";
import { conditionGrades } from "@/features/condition/types";
import { inventoryStatuses } from "@/features/inventory/types";
import { listingStatuses } from "@/features/listings/types";
import type { AppSettings } from "@/features/settings/types";

const isoDateString = z.string().min(1);
const nullableIso = isoDateString.nullable();

export const conditionGradeSchema = z.enum(conditionGrades);
export const inventoryStatusSchema = z.enum(inventoryStatuses);

export const analysisSchema = z.object({
  source: z.enum(["demo", "openai"]),
  demo: z.boolean(),
  generatedAt: isoDateString,
  profileId: z.string().min(1),
  identification: z.object({
    title: z.string().min(1),
    brand: z.string(),
    model: z.string(),
    category: z.string(),
    confidence: z.number().min(0).max(1),
    description: z.string(),
  }),
  condition: z.object({
    grade: conditionGradeSchema,
    score: z.number().int().min(1).max(10),
    confidence: z.number().min(0).max(1),
    summary: z.string(),
    defects: z.array(z.string()),
    positives: z.array(z.string()),
    recommendations: z.array(z.string()),
  }),
  attributes: z.record(z.string(), z.string()),
  keywords: z.array(z.string()),
  photoNotes: z.array(z.string()),
  disclaimer: z.string(),
});

export const marketCompSchema = z.object({
  id: z.string(),
  title: z.string(),
  priceCents: z.number().int().nonnegative(),
  currency: z.literal("USD"),
  condition: z.string(),
  kind: z.enum(["sold", "active"]),
  date: nullableIso,
  platform: z.literal("eBay"),
  url: z.string().nullable(),
  matchScore: z.number().min(0).max(1),
});

export const marketResearchSchema = z.object({
  source: z.enum(["demo", "ebay_browse"]),
  demo: z.boolean(),
  compType: z.enum(["sold", "active"]),
  query: z.string(),
  currency: z.literal("USD"),
  generatedAt: isoDateString,
  stats: z.object({
    count: z.number().int().nonnegative(),
    lowCents: z.number().int().nonnegative(),
    medianCents: z.number().int().nonnegative(),
    highCents: z.number().int().nonnegative(),
    averageCents: z.number().int().nonnegative(),
    averageDaysToSell: z.number().nonnegative().nullable(),
    sellThroughRate: z.number().min(0).max(1).nullable(),
  }),
  comps: z.array(marketCompSchema),
  disclaimer: z.string(),
});

export const pricingRecommendationSchema = z.object({
  source: z.literal("calculated"),
  currency: z.literal("USD"),
  researchSource: z.enum(["demo", "ebay_browse"]),
  compCount: z.number().int().nonnegative(),
  conditionMultiplier: z.number(),
  quickSaleCents: z.number().int().nonnegative(),
  recommendedCents: z.number().int().nonnegative(),
  highCents: z.number().int().nonnegative(),
  marketplaceFeeRate: z.number(),
  fixedFeeCents: z.number().int().nonnegative(),
  estimatedFeeCents: z.number().int().nonnegative(),
  netProceedsCents: z.number().int(),
  profitCents: z.number().int(),
  marginPercent: z.number(),
  breakEvenCents: z.number().int().nonnegative(),
  rationale: z.array(z.string()),
  calculatedAt: isoDateString,
});

export const packageSpecSchema = z.object({
  type: z.enum(["poly_mailer", "padded_envelope", "box", "tube"]),
  label: z.string(),
  lengthIn: z.number().positive(),
  widthIn: z.number().positive(),
  heightIn: z.number().positive(),
  weightOz: z.number().positive(),
  fragile: z.boolean(),
});

export const shippingRecommendationSchema = z.object({
  source: z.literal("estimate"),
  currency: z.literal("USD"),
  package: packageSpecSchema,
  services: z.array(
    z.object({
      id: z.string(),
      carrier: z.string(),
      service: z.string(),
      costCents: z.number().int().nonnegative(),
      daysMin: z.number().int().nonnegative(),
      daysMax: z.number().int().nonnegative(),
      tracking: z.boolean(),
      recommended: z.boolean(),
      note: z.string().nullable(),
    }),
  ),
  recommendedServiceId: z.string(),
  recommendedCostCents: z.number().int().nonnegative(),
  buyerShippingCents: z.number().int().nonnegative(),
  freeShippingSuggested: z.boolean(),
  listingPriceCentsUsed: z.number().int().nonnegative(),
  estimatedNetAtListingPriceCents: z.number().int(),
  packagingNotes: z.array(z.string()),
  disclaimer: z.string(),
  generatedAt: isoDateString,
});

export const listingSpecificSchema = z.object({
  name: z.string().min(1).max(65),
  value: z.string().min(1).max(300),
});

export const listingPackageSchema = z.object({
  type: z.string(),
  label: z.string(),
  lengthIn: z.number().positive(),
  widthIn: z.number().positive(),
  heightIn: z.number().positive(),
  weightOz: z.number().positive(),
});

export const listingDraftSchema = z.object({
  source: z.enum(["demo", "openai", "manual"]),
  demo: z.boolean(),
  generatedAt: isoDateString,
  updatedAt: isoDateString,
  title: z.string().min(1).max(80),
  description: z.string().min(1).max(20000),
  categoryPath: z.string(),
  categoryId: z.string().regex(/^\d*$/, "Category ID must be numeric").max(20),
  conditionGrade: conditionGradeSchema,
  conditionDescription: z.string().max(1000),
  priceCents: z.number().int().positive(),
  currency: z.literal("USD"),
  quantity: z.number().int().min(1).max(99),
  itemSpecifics: z.array(listingSpecificSchema).max(30),
  keywords: z.array(z.string().max(60)).max(30),
  shippingStrategy: z.enum(["buyer_pays", "free_shipping"]),
  shippingCostCents: z.number().int().nonnegative(),
  returns: z.string().max(1000),
  package: listingPackageSchema,
  status: z.enum(listingStatuses),
  disclaimer: z.string().nullable(),
});

export const marketplacePublicationSchema = z.object({
  marketplace: z.literal("ebay"),
  mode: z.enum(["demo", "live"]),
  status: z.enum(["demo_only", "published", "failed"]),
  externalId: z.string().nullable(),
  listingUrl: z.string().nullable(),
  publishedAt: isoDateString,
  message: z.string(),
  error: z.string().nullable(),
});

export const dimensionsSchema = z.object({
  lengthIn: z.number().positive(),
  widthIn: z.number().positive(),
  heightIn: z.number().positive(),
});

export const inventoryItemSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  sku: z.string().min(1),
  title: z.string().min(1),
  category: z.string(),
  brand: z.string(),
  model: z.string(),
  description: z.string(),
  status: inventoryStatusSchema,
  conditionGrade: conditionGradeSchema,
  conditionScore: z.number().int().min(1).max(10),
  conditionSummary: z.string(),
  conditionNotes: z.string(),
  defects: z.array(z.string()),
  costBasisCents: z.number().int().nonnegative(),
  targetPriceCents: z.number().int().nonnegative().nullable(),
  listingPriceCents: z.number().int().nonnegative().nullable(),
  currency: z.literal("USD"),
  quantity: z.number().int().min(1),
  tags: z.array(z.string()),
  location: z.string(),
  acquisitionSource: z.string(),
  acquisitionDate: z.string().nullable(),
  weightOz: z.number().positive().nullable(),
  dimensions: dimensionsSchema.nullable(),
  fragile: z.boolean(),
  aiAnalysis: analysisSchema.nullable(),
  research: marketResearchSchema.nullable(),
  pricing: pricingRecommendationSchema.nullable(),
  shipping: shippingRecommendationSchema.nullable(),
  listing: listingDraftSchema.nullable(),
  publication: marketplacePublicationSchema.nullable(),
  createdAt: isoDateString,
  updatedAt: isoDateString,
});

export const settingsSchema = z.object({
  displayName: z.string().max(80),
  storeName: z.string().max(100),
  location: z.string().max(120),
  originZip: z.string().regex(/^\d{0,10}$/, "Use a valid ZIP or postal code"),
  handlingTimeDays: z.number().int().min(1).max(30),
  defaultMarketplace: z.literal("ebay"),
  acceptOffers: z.boolean(),
  currency: z.literal("USD"),
  updatedAt: isoDateString,
}) satisfies z.ZodType<AppSettings>;

// ---- API request schemas -------------------------------------------------

export const analysisImageSchema = z.object({
  mimeType: z.enum(["image/jpeg", "image/png", "image/webp"]),
  dataUrl: z
    .string()
    .min(32)
    .max(8_000_000)
    .refine(
      (value) => /^data:image\/(jpeg|png|webp);base64,/.test(value),
      "Invalid image data URL",
    ),
});

export const analyzeRequestSchema = z.object({
  hint: z.string().trim().max(240).default(""),
  photoCount: z.number().int().min(0).max(12).default(0),
  images: z.array(analysisImageSchema).max(4).default([]),
});

export const researchRequestSchema = z.object({
  query: z.string().trim().min(1).max(200),
  category: z.string().trim().max(160).default(""),
  conditionGrade: conditionGradeSchema.default("good"),
  hint: z.string().trim().max(240).optional(),
});

export const generateListingRequestSchema = z.object({
  item: inventoryItemSchema,
});

export const publishRequestSchema = z.object({
  itemId: z.string().min(1),
  listing: listingDraftSchema,
});

export const itemDetailsPatchSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(120, "Title is too long"),
  brand: z.string().trim().max(80),
  model: z.string().trim().max(80),
  category: z.string().trim().max(140),
  description: z.string().trim().max(6000),
  conditionGrade: conditionGradeSchema,
  conditionScore: z.number().int().min(1).max(10),
  conditionSummary: z.string().trim().max(600),
  conditionNotes: z.string().trim().max(2500),
  defects: z.array(z.string().trim().min(1).max(180)).max(20),
  costBasisCents: z.number().int().min(0).max(100_000_000),
  status: inventoryStatusSchema,
});

export type ItemDetailsPatch = z.infer<typeof itemDetailsPatchSchema>;
