import { describe, expect, it } from "vitest";
import {
  getListingReadinessChecks,
  getPublishBlockReason,
  hasShippingMeasurements,
  listingFormFromListing,
  validateListingForm,
  validatePricingInputs,
  validateShippingInputs,
} from "@/features/inventory/components/form-validation";
import type { InventoryItem } from "@/features/inventory/types";
import type { ListingDraft } from "@/features/listings/types";

function listing(overrides: Partial<ListingDraft> = {}): ListingDraft {
  return {
    source: "manual",
    demo: false,
    generatedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    title: "Nikon FG-20 Film Camera",
    description: "A".repeat(120),
    categoryPath: "Cameras & Photo > Film Cameras",
    categoryId: "15230",
    conditionGrade: "good",
    conditionDescription: "Clean and working.",
    priceCents: 12000,
    currency: "USD",
    quantity: 1,
    itemSpecifics: [{ name: "Brand", value: "Nikon" }],
    keywords: ["film camera"],
    shippingStrategy: "buyer_pays",
    shippingCostCents: 800,
    returns: "30-day returns.",
    package: {
      type: "box",
      label: "Box",
      lengthIn: 10,
      widthIn: 8,
      heightIn: 6,
      weightOz: 32,
    },
    status: "ready",
    disclaimer: null,
    ...overrides,
  };
}

function item(overrides: Partial<InventoryItem> = {}): InventoryItem {
  const draft = listing();
  return {
    id: "item-1",
    userId: "user-1",
    sku: "FK-ABCDEF",
    title: draft.title,
    category: draft.categoryPath,
    brand: "Nikon",
    model: "FG-20",
    description: draft.description,
    status: "ready",
    conditionGrade: "good",
    conditionScore: 7,
    conditionSummary: "Clean and working.",
    conditionNotes: "",
    defects: [],
    costBasisCents: 4000,
    targetPriceCents: 12000,
    listingPriceCents: 12000,
    currency: "USD",
    quantity: 1,
    tags: ["film"],
    location: "",
    acquisitionSource: "",
    acquisitionDate: null,
    weightOz: 32,
    dimensions: { lengthIn: 10, widthIn: 8, heightIn: 6 },
    fragile: false,
    aiAnalysis: null,
    research: null,
    pricing: null,
    shipping: {
      package: {
        type: "box",
        label: "Box",
        lengthIn: 10,
        widthIn: 8,
        heightIn: 6,
        weightOz: 32,
        fragile: false,
      },
      listingPriceCentsUsed: 12000,
      recommendedServiceId: "usps-ground",
      services: [],
      recommendedCostCents: 800,
      buyerShippingCents: 800,
      freeShippingSuggested: false,
      estimatedNetAtListingPriceCents: 11200,
      packagingNotes: [],
      disclaimer: "",
    },
    listing: draft,
    publication: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as InventoryItem;
}

describe("pricing validation", () => {
  it("accepts valid price and cost inputs", () => {
    const result = validatePricingInputs("120.00", "40");
    expect(result.valid).toBe(true);
    expect(result.priceCents).toBe(12000);
    expect(result.costCents).toBe(4000);
    expect(result.errors).toEqual({});
    expect(result.firstInvalid).toBeNull();
  });

  it("reports persistent field errors and focuses price before cost", () => {
    const result = validatePricingInputs("", "-1");
    expect(result.valid).toBe(false);
    expect(result.errors.price).toContain("asking price");
    expect(result.errors.cost).toContain("cost basis");
    expect(result.firstInvalid).toBe("price");
  });
});

describe("shipping validation", () => {
  it("accepts positive measurements inside standard limits", () => {
    const result = validateShippingInputs({
      weight: "32",
      length: "10",
      width: "8",
      height: "6",
    });
    expect(result.valid).toBe(true);
    expect(result.parsed).toEqual({ w: 32, l: 10, wd: 8, h: 6 });
  });

  it("rejects blank, zero, and oversized measurements", () => {
    const result = validateShippingInputs({
      weight: "2000",
      length: "0",
      width: "",
      height: "120",
    });
    expect(result.valid).toBe(false);
    expect(result.errors.weight).toContain("1120");
    expect(result.errors.length).toContain("greater than 0");
    expect(result.errors.width).toContain("greater than 0");
    expect(result.errors.height).toContain("108");
    expect(result.firstInvalid).toBe("weight");
    expect(result.parsed).toBeNull();
  });

  it("detects missing shipping measurements", () => {
    expect(hasShippingMeasurements({ weightOz: null, dimensions: null })).toBe(false);
    expect(
      hasShippingMeasurements({
        weightOz: 0,
        dimensions: { lengthIn: 1, widthIn: 1, heightIn: 1 },
      }),
    ).toBe(false);
    expect(
      hasShippingMeasurements({
        weightOz: 12,
        dimensions: { lengthIn: 1, widthIn: 0, heightIn: 1 },
      }),
    ).toBe(false);
    expect(
      hasShippingMeasurements({
        weightOz: 12,
        dimensions: { lengthIn: 1, widthIn: 1, heightIn: 1 },
      }),
    ).toBe(true);
  });
});

describe("listing validation and publish gating", () => {
  const base = listing();
  const form = listingFormFromListing(base);

  it("validates a complete listing form", () => {
    const result = validateListingForm(base, form);
    expect(result.ok).toBe(true);
    expect(result.firstInvalid).toBeNull();
    if (result.ok) expect(result.listing.title).toBe(base.title);
  });

  it("reports field-level errors instead of toast-only failure", () => {
    const invalid = {
      ...form,
      title: "",
      price: "0",
      description: "",
      categoryId: "abc",
    };
    const result = validateListingForm(base, invalid);
    expect(result.ok).toBe(false);
    expect(result.errors.title).toBeTruthy();
    expect(result.errors.price).toBeTruthy();
    expect(result.errors.description).toBeTruthy();
    expect(result.errors.categoryId).toBeTruthy();
    expect(result.firstInvalid).toBe("title");
  });

  it("derives readiness from the current form candidate", () => {
    const ready = getListingReadinessChecks(item(), form, true);
    expect(ready.every((check) => check.passed)).toBe(true);

    const shortDescription = getListingReadinessChecks(
      item(),
      { ...form, description: "Too short" },
      true,
    );
    expect(shortDescription.find((check) => check.id === "description")?.passed).toBe(
      false,
    );
    expect(shortDescription.find((check) => check.id === "shipping")?.passed).toBe(true);
  });

  it("blocks publishing listed/sold/archived or already published items", () => {
    const validation = validateListingForm(base, form);
    for (const status of ["listed", "sold", "archived"] as const) {
      expect(
        getPublishBlockReason(item({ status }), {
          hasPhotos: true,
          dirty: false,
          validation,
          form,
        }),
      ).toBeTruthy();
    }
    expect(
      getPublishBlockReason(
        item({
          publication: {
            marketplace: "ebay",
            mode: "live",
            status: "published",
            externalId: "123",
            listingUrl: null,
            publishedAt: "2026-01-01T00:00:00.000Z",
            message: "",
            error: null,
          },
        }),
        { hasPhotos: true, dirty: false, validation, form },
      ),
    ).toContain("already has a recorded publication");
    expect(
      getPublishBlockReason(
        item({
          publication: {
            marketplace: "ebay",
            mode: "live",
            status: "publishing" as "failed",
            externalId: null,
            listingUrl: null,
            publishedAt: "2026-01-01T00:00:00.000Z",
            message: "",
            error: null,
          },
        }),
        { hasPhotos: true, dirty: false, validation, form },
      ),
    ).toContain("already in progress");
  });

  it("allows republishing ended or failed listings and blocks dirty/invalid drafts", () => {
    const validation = validateListingForm(base, form);
    for (const status of ["ended", "failed"]) {
      const reason = getPublishBlockReason(
        item({
          publication: {
            marketplace: "ebay",
            mode: "live",
            status: status as "failed",
            externalId: status === "ended" ? "123" : null,
            listingUrl: null,
            publishedAt: "2026-01-01T00:00:00.000Z",
            message: "",
            error: null,
          },
        }),
        { hasPhotos: true, dirty: false, validation, form },
      );
      expect(reason).toBeNull();
    }
    expect(
      getPublishBlockReason(item(), {
        hasPhotos: true,
        dirty: true,
        validation,
        form,
      }),
    ).toContain("Save");
    const invalid = validateListingForm(base, { ...form, title: "" });
    expect(
      getPublishBlockReason(item(), {
        hasPhotos: true,
        dirty: false,
        validation: invalid,
        form: { ...form, title: "" },
      }),
    ).toBeTruthy();
  });

  it("requires live readiness checks including category ID and hosted photos", () => {
    const validation = validateListingForm(base, form);
    const noCategory = listingFormFromListing(listing({ categoryId: "" }));
    expect(
      getPublishBlockReason(item(), {
        hasPhotos: true,
        dirty: false,
        validation: validateListingForm(listing(), noCategory),
        form: noCategory,
      }),
    ).toContain("readiness checks");
    expect(
      getPublishBlockReason(item(), {
        hasPhotos: false,
        dirty: false,
        validation,
        form,
      }),
    ).toContain("readiness checks");
  });
});
