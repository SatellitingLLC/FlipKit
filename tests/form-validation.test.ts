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
import type { ListingDraft, MarketplacePublication } from "@/features/listings/types";
import { buildSampleItem, SAMPLE_ITEM_IDS } from "./helpers/sample-item";

const NOW = new Date("2026-01-01T00:00:00.000Z");
const cameraSeed = {
  key: "camera" as const,
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon camera",
  costBasisCents: 4000,
  status: "ready" as const,
  daysAgo: 1,
};

function listing(overrides: Partial<ListingDraft> = {}): ListingDraft {
  const base = buildSampleItem(cameraSeed, "user-1", NOW).listing!;
  return {
    ...base,
    title: "Nikon FG-20 Film Camera",
    description: "A".repeat(120),
    categoryId: "15230",
    priceCents: 12000,
    shippingCostCents: 800,
    returns: "30-day returns.",
    ...overrides,
  };
}

function item(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    ...buildSampleItem(cameraSeed, "user-1", NOW),
    ...overrides,
  };
}

describe("pricing validation", () => {
  it("accepts valid price and cost inputs", () => {
    const result = validatePricingInputs("120.00", "40");
    expect(result).toMatchObject({
      valid: true,
      priceCents: 12000,
      costCents: 4000,
      errors: {},
      firstInvalid: null,
    });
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
    for (const [input, expected] of [
      [{ weightOz: null, dimensions: null }, false],
      [{ weightOz: 0, dimensions: { lengthIn: 1, widthIn: 1, heightIn: 1 } }, false],
      [{ weightOz: 12, dimensions: { lengthIn: 1, widthIn: 0, heightIn: 1 } }, false],
      [{ weightOz: 12, dimensions: { lengthIn: 1, widthIn: 1, heightIn: 1 } }, true],
    ] as const) {
      expect(hasShippingMeasurements(input)).toBe(expected);
    }
  });
});

describe("listing validation and publish gating", () => {
  const base = listing();
  const form = listingFormFromListing(base);
  const validation = validateListingForm(base, form);

  function publishReason(
    itemOverrides: Partial<InventoryItem> = {},
    options: Partial<Parameters<typeof getPublishBlockReason>[1]> = {},
  ) {
    return getPublishBlockReason(item(itemOverrides), {
      hasPhotos: true,
      dirty: false,
      validation,
      form,
      ...options,
    });
  }

  function publication(
    status: MarketplacePublication["status"],
    externalId: string | null = null,
  ): MarketplacePublication {
    return {
      marketplace: "ebay",
      status,
      externalId,
      listingUrl: null,
      publishedAt: "2026-01-01T00:00:00.000Z",
      message: "",
      error: null,
    };
  }

  it("validates a complete listing form", () => {
    const result = validateListingForm(base, form);
    expect(result).toMatchObject({ ok: true, firstInvalid: null });
    if (result.ok) expect(result.listing.title).toBe(base.title);
  });

  it("reports field-level errors instead of toast-only failure", () => {
    const result = validateListingForm(base, {
      ...form,
      title: "",
      price: "0",
      description: "",
      categoryId: "abc",
    });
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
    for (const status of ["listed", "sold", "archived"] as const) {
      expect(publishReason({ status })).toBeTruthy();
    }
    expect(publishReason({ publication: publication("published", "123") })).toContain(
      "already has a recorded publication",
    );
    expect(
      publishReason({ publication: publication("publishing" as "failed") }),
    ).toContain("already in progress");
  });

  it("allows republishing ended or failed listings and blocks dirty/invalid drafts", () => {
    for (const status of ["ended", "failed"] as const) {
      expect(
        publishReason({
          publication: publication(status, status === "ended" ? "123" : null),
        }),
      ).toBeNull();
    }
    expect(publishReason({}, { dirty: true })).toContain("Save");
    expect(
      publishReason(
        {},
        { validation: validateListingForm(base, { ...form, title: "" }) },
      ),
    ).toBeTruthy();
  });

  it("requires live readiness checks including category ID and hosted photos", () => {
    const noCategory = listingFormFromListing(listing({ categoryId: "" }));
    expect(
      publishReason(
        {},
        {
          validation: validateListingForm(listing(), noCategory),
          form: noCategory,
        },
      ),
    ).toContain("readiness checks");
    expect(publishReason({}, { hasPhotos: false })).toContain("readiness checks");
  });
});
