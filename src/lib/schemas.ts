import { z } from "zod";
import { captureFlows, conditionPreferences } from "@/features/capture/capture-flow";
import { conditionGrades } from "@/features/condition/types";
import type { EbayConnectionSetupPatch } from "@/features/ebay/connection-types";
import { inventoryStatuses, type InventoryStatus } from "@/features/inventory/types";
import { listingStatuses, type ListingGenerationInput } from "@/features/listings/types";
import type { AppSettings } from "@/features/settings/types";

const isoDateString = z.string().min(1);
const nullableIso = isoDateString.nullable();

export const conditionGradeSchema = z.enum(conditionGrades);
export const inventoryStatusSchema = z.enum(inventoryStatuses);
export type ManualInventoryStatus = Exclude<InventoryStatus, "analyzing">;
/** Status values selectable through manual item edits; "analyzing" is pipeline-owned. */
export const manualInventoryStatusSchema = z.enum(
  inventoryStatuses.filter(
    (status): status is ManualInventoryStatus => status !== "analyzing",
  ) as [ManualInventoryStatus, ...ManualInventoryStatus[]],
);
export const captureFlowSchema = z.enum(captureFlows);
export const conditionPreferenceSchema = z.enum(conditionPreferences);

export const analysisSchema = z.object({
  source: z.enum(["opencode", "openrouter", "openai"]),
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
  source: z.enum(["ebay_browse"]),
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
  researchSource: z.enum(["ebay_browse"]),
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
  source: z.enum(["opencode", "openrouter", "openai", "manual"]),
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

export const marketplacePublishClaimSchema = z.object({
  id: z.string().min(1),
  claimedAt: isoDateString,
  expiresAt: isoDateString,
});

export const marketplacePublicationSchema = z.object({
  marketplace: z.literal("ebay"),
  status: z.enum(["published", "failed", "ended", "publishing"]),
  externalId: z.string().nullable(),
  listingUrl: z.string().nullable(),
  publishedAt: isoDateString,
  message: z.string(),
  error: z.string().nullable(),
  endedAt: isoDateString.nullable().optional(),
  publishClaim: marketplacePublishClaimSchema.nullable().optional(),
});

export const dimensionsSchema = z.object({
  lengthIn: z.number().positive(),
  widthIn: z.number().positive(),
  heightIn: z.number().positive(),
});

export const inventoryItemSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  sku: z
    .string()
    .regex(
      /^FK-[A-Z0-9]{6,80}$/,
      "SKU must be FK- followed by 6–80 uppercase letters or digits.",
    ),
  title: z.string().min(1).max(200),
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
  captureFlow: captureFlowSchema.default("photo_only"),
  conditionPreference: conditionPreferenceSchema.default("auto"),
  stockPhotosEnabled: z.boolean().default(false),
  autoEnhance: z.boolean().default(true),
  captureHint: z.string().max(240).default(""),
  processingStage: z.string().max(40).nullable().default(null),
  processingError: z.string().max(1000).nullable().default(null),
  processingWarnings: z.array(z.string().max(1000)).max(20).default([]),
  publicToken: z.string().uuid(),
  createdAt: isoDateString,
  updatedAt: isoDateString,
});

export const settingsSchema = z
  .object({
    displayName: z.string().trim().max(80),
    storeName: z.string().trim().max(100),
    defaultMarketplace: z.literal("ebay"),
    currency: z.literal("USD"),
    updatedAt: isoDateString,
  })
  .strict() satisfies z.ZodType<AppSettings>;

/** Only privacy-minimized profile fields are patchable; unknown fields are rejected. */
export const settingsPatchSchema = z
  .object({
    displayName: z.string().trim().max(80).optional(),
    storeName: z.string().trim().max(100).optional(),
  })
  .strict();

/** Explicit confirmation required for destructive account erasure. */
export const accountDeletionRequestSchema = z
  .object({
    confirmation: z.literal("DELETE", {
      message: 'Type "DELETE" to confirm account erasure.',
    }),
  })
  .strict();

// ---- API request schemas -------------------------------------------------

export const analyzeRequestSchema = z
  .object({
    itemId: z.string().trim().min(1).max(128),
    photoIds: z.array(z.string().trim().min(1).max(128)).max(4).default([]),
    hint: z.string().trim().max(240).default(""),
    photoCount: z.number().int().min(0).max(12).default(0),
  })
  .strict();

export const captureProcessRequestSchema = z
  .object({
    itemId: z.string().trim().min(1).max(128),
  })
  .strict();

export const researchRequestSchema = z.object({
  query: z.string().trim().min(1).max(200),
  category: z.string().trim().max(160).default(""),
  conditionGrade: conditionGradeSchema.default("good"),
  hint: z.string().trim().max(240).optional(),
});

/**
 * Minimal listing-generation context accepted by POST /api/listings/generate.
 * Sensitive/internal inventory fields are intentionally absent and stripped by Zod.
 */
export const listingGenerationInputSchema = z.object({
  title: z.string().min(1).max(200),
  brand: z.string().max(120),
  model: z.string().max(120),
  category: z.string().max(200),
  description: z.string().max(12000),
  conditionGrade: conditionGradeSchema,
  conditionScore: z.number().int().min(1).max(10),
  conditionSummary: z.string().max(1000),
  defects: z.array(z.string().max(300)).max(30),
  tags: z.array(z.string().max(80)).max(30),
  quantity: z.number().int().min(1),
  weightOz: z.number().positive().nullable(),
  dimensions: dimensionsSchema.nullable(),
  fragile: z.boolean(),
  aiAnalysis: z
    .object({
      attributes: z.record(z.string(), z.string()),
      keywords: z.array(z.string()),
      condition: z.object({ positives: z.array(z.string()) }),
    })
    .nullable(),
  listingPriceCents: z.number().int().nonnegative().nullable(),
  targetPriceCents: z.number().int().nonnegative().nullable(),
  pricing: z.object({ recommendedCents: z.number().int().nonnegative() }).nullable(),
  researchMedianCents: z.number().int().nonnegative().nullable().optional(),
  shipping: z
    .object({
      package: z.object({
        type: z.string(),
        label: z.string(),
        lengthIn: z.number().positive(),
        widthIn: z.number().positive(),
        heightIn: z.number().positive(),
        weightOz: z.number().positive(),
        fragile: z.boolean(),
      }),
      recommendedServiceId: z.string(),
      recommendedCostCents: z.number().int().nonnegative(),
      freeShippingSuggested: z.boolean(),
    })
    .nullable(),
}) satisfies z.ZodType<ListingGenerationInput>;

export const generateListingRequestSchema = z.object({
  item: listingGenerationInputSchema,
});

export const publishRequestSchema = z.object({
  itemId: z.string().min(1),
  listing: listingDraftSchema,
});

// ---- eBay inventory workspace ---------------------------------------------

export const ebayListingSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  priceCents: z.number().int().nonnegative(),
  currency: z.string(),
  quantity: z.number().int().nonnegative(),
  quantityAvailable: z.number().int().nonnegative().nullable(),
  quantitySold: z.number().int().nonnegative().nullable(),
  imageUrl: z.string().nullable(),
  listingUrl: z.string().nullable(),
  format: z.enum(["fixed_price", "auction", "unknown"]),
  startTime: z.string().nullable(),
  endTime: z.string().nullable(),
  timeLeft: z.string().nullable(),
  sku: z.string().nullable(),
  origin: z.enum(["flipkit", "external"]),
  management: z.enum(["inventory_api", "trading_api"]),
  status: z.enum(["active", "ended"]),
  categoryId: z.string().nullable(),
  categoryName: z.string().nullable(),
  watchCount: z.number().int().nonnegative().nullable(),
});

export const ebayListingDetailSchema = ebayListingSummarySchema.extend({
  description: z.string(),
  condition: z.string().nullable(),
  conditionId: z.number().int().nullable(),
  conditionDescription: z.string().nullable(),
  itemSpecifics: z.array(listingSpecificSchema).max(45),
  imageUrls: z.array(z.string()).max(24),
  categoryPath: z.string().nullable(),
  hasVariations: z.boolean(),
});

export const ebayListingsResultSchema = z.object({
  listings: z.array(ebayListingSummarySchema),
  total: z.number().int().nonnegative(),
  fetchedAt: isoDateString,
  note: z.string(),
});

export const ebayListingPatchSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Title is required.")
      .max(80, "eBay titles are limited to 80 characters.")
      .optional(),
    description: z
      .string()
      .trim()
      .min(1, "Description cannot be empty.")
      .max(18000)
      .optional(),
    priceCents: z
      .number()
      .int()
      .positive("Price must be greater than $0.")
      .max(100_000_000)
      .optional(),
    conditionDescription: z.string().trim().max(1000).optional(),
    itemSpecifics: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(65),
          value: z.string().trim().min(1).max(300),
        }),
      )
      .max(30)
      .optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "No changes to apply.");

export const ebayReviseRequestSchema = z.object({
  patch: ebayListingPatchSchema,
});

export const ebayEndResultSchema = z.object({
  listingId: z.string(),
  endedAt: isoDateString,
  message: z.string(),
});

export const ebayEditChangeSchema = z.object({
  field: z.enum([
    "title",
    "description",
    "price",
    "conditionDescription",
    "itemSpecifics",
    "keywords",
  ]),
  label: z.string(),
  before: z.string(),
  after: z.string(),
  reason: z.string(),
});

export const ebayDraftPricingSchema = z.object({
  currentCents: z.number().int().nonnegative(),
  recommendedCents: z.number().int().nonnegative(),
  quickSaleCents: z.number().int().nonnegative(),
  highCents: z.number().int().nonnegative(),
  suggestedPriceCents: z.number().int().nonnegative(),
  researchSource: z.literal("ebay_browse"),
  compCount: z.number().int().nonnegative(),
  conditionMultiplier: z.number(),
  rationale: z.array(z.string()),
});

export const ebayAiEditDraftSchema = z.object({
  listingId: z.string(),
  generatedAt: isoDateString,
  source: z.enum(["opencode", "openrouter", "openai", "manual"]),
  modelLabel: z.string(),
  current: z.object({
    title: z.string(),
    priceCents: z.number().int().nonnegative(),
    description: z.string(),
    conditionDescription: z.string(),
    itemSpecifics: z.array(listingSpecificSchema),
  }),
  proposed: z.object({
    title: z.string().max(80),
    priceCents: z.number().int().nonnegative(),
    description: z.string(),
    conditionDescription: z.string().max(1000),
    itemSpecifics: z.array(listingSpecificSchema).max(30),
    keywords: z.array(z.string()).max(20),
  }),
  changes: z.array(ebayEditChangeSchema),
  pricing: ebayDraftPricingSchema.nullable(),
  summary: z.string(),
  warnings: z.array(z.string()),
  disclaimer: z.string(),
});

// ---- eBay seller connection setup ----------------------------------------

/** Strict patch for saved eBay business policy and merchant location selections. */
export const ebayConnectionSetupPatchSchema = z
  .object({
    fulfillmentPolicyId: z.string().trim().max(128).nullable().optional(),
    freeShippingFulfillmentPolicyId: z.string().trim().max(128).nullable().optional(),
    paymentPolicyId: z.string().trim().max(128).nullable().optional(),
    returnPolicyId: z.string().trim().max(128).nullable().optional(),
    merchantLocationKey: z.string().trim().max(128).nullable().optional(),
    merchantLocationName: z.string().trim().max(256).nullable().optional(),
  })
  .strict()
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one eBay connection setting to update.",
  ) satisfies z.ZodType<EbayConnectionSetupPatch>;

/** Strict address payload for creating an eBay inventory merchant location. */
export const ebayMerchantLocationAddressSchema = z
  .object({
    name: z.string().trim().max(256, "Location name is too long.").nullable().optional(),
    merchantLocationKey: z
      .string()
      .trim()
      .max(36, "Merchant location key is too long.")
      .nullable()
      .optional(),
    phone: z
      .string()
      .trim()
      .min(1, "Phone number is required.")
      .max(40, "Phone number is too long."),
    addressLine1: z
      .string()
      .trim()
      .min(1, "Address line 1 is required.")
      .max(180, "Address line 1 is too long."),
    addressLine2: z
      .string()
      .trim()
      .max(180, "Address line 2 is too long.")
      .nullable()
      .optional(),
    city: z.string().trim().min(1, "City is required.").max(128, "City is too long."),
    stateOrProvince: z
      .string()
      .trim()
      .min(1, "State or province is required.")
      .max(128, "State or province is too long."),
    postalCode: z
      .string()
      .trim()
      .min(1, "Postal code is required.")
      .max(32, "Postal code is too long."),
    country: z
      .string()
      .trim()
      .min(1, "Country is required.")
      .max(64, "Country is too long.")
      .default("US"),
  })
  .strict();

export const itemDetailsPatchSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200, "Title is too long"),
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
  status: manualInventoryStatusSchema,
});

export type ItemDetailsPatch = z.infer<typeof itemDetailsPatchSchema>;
