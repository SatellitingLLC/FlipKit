import { describe, expect, it } from "vitest";
import { applyAnalysisToItem, attachShipping } from "@/features/inventory/pipeline";
import { makeLiveAnalysis } from "./helpers/live-stubs";
import { buildSampleItem, SAMPLE_ITEM_IDS } from "./helpers/sample-item";
import { ValidationError } from "@/lib/errors";
import {
  buildPackage,
  hasShippingMeasurements,
  recommendShipping,
} from "@/features/shipping/service";

const NOW = new Date("2026-12-18T12:00:00.000Z");

type ShippingPlanInput = Parameters<typeof recommendShipping>[0];

function cameraInput(overrides: Partial<ShippingPlanInput> = {}): ShippingPlanInput {
  return {
    title: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
    category: "Cameras & Photo > Film Cameras",
    conditionGrade: "good",
    listingPriceCents: 18599,
    weightOz: 34,
    dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
    fragile: true,
    ...overrides,
  };
}

describe("shipping planning estimates", () => {
  it("recommends a tracked service and free shipping for a camera outfit", () => {
    const result = recommendShipping(cameraInput(), NOW);
    expect(result.source).toBe("estimate");
    expect(result.package).toMatchObject({ type: "box", fragile: true });
    expect(result.services.length).toBeGreaterThanOrEqual(3);
    const recommended = result.services.find((s) => s.id === result.recommendedServiceId);
    expect(recommended).toMatchObject({ recommended: true, tracking: true });
    expect(result.recommendedCostCents).toBe(
      Math.min(...result.services.map((s) => s.costCents)),
    );
    expect(result.freeShippingSuggested).toBe(true);
    expect(result.buyerShippingCents).toBe(0);
    expect(result.estimatedNetAtListingPriceCents).toBe(
      18599 - result.recommendedCostCents,
    );
    expect(result.disclaimer).toContain("not live carrier rates");
    expect(result.generatedAt).toBe(NOW.toISOString());
    expect(result.packagingNotes.length).toBeGreaterThan(0);
  });

  it("adds Media Mail for books and uses a padded envelope for light non-fragile items", () => {
    const result = recommendShipping(
      {
        title: "First Edition Hardcover Novel",
        category: "Books & Magazines > Books",
        conditionGrade: "good",
        listingPriceCents: 1999,
        weightOz: 10,
        dimensions: { lengthIn: 8, widthIn: 5, heightIn: 1 },
        fragile: false,
      },
      NOW,
    );
    expect(result.package.type).toBe("padded_envelope");
    expect(result.services.find((s) => s.id === "usps-media-mail")).toBeDefined();
    expect(result.recommendedServiceId).toBe("usps-media-mail");
    expect(result.freeShippingSuggested).toBe(false);
    expect(result.buyerShippingCents).toBe(result.recommendedCostCents);
  });

  it("uses a poly mailer for light, thin apparel", () => {
    const pkg = buildPackage(
      cameraInput({
        title: "Vintage Denim Chore Jacket",
        category: "Clothing",
        listingPriceCents: 6200,
        weightOz: 24,
        dimensions: { lengthIn: 13, widthIn: 10, heightIn: 2 },
        fragile: false,
      }),
    );
    expect(pkg).toMatchObject({ type: "poly_mailer", label: "Poly mailer" });
  });

  it("requires real packed measurements instead of substituting synthetic defaults", () => {
    expect(hasShippingMeasurements({ weightOz: null, dimensions: null })).toBe(false);
    const unmeasured = cameraInput({ weightOz: null, dimensions: null, fragile: false });
    expect(() => buildPackage(unmeasured)).toThrow(ValidationError);
    expect(() =>
      recommendShipping(cameraInput({ weightOz: null, fragile: false }), NOW),
    ).toThrow("packed weight and box dimensions");
  });

  it("preserves explicit fragile=false for camera-category items", () => {
    const input = cameraInput({ fragile: false });
    const pkg = buildPackage(input);
    expect(pkg).toMatchObject({ fragile: false, type: "box" });
    const shipping = recommendShipping(input, NOW);
    expect(shipping.package.fragile).toBe(false);
    expect(shipping.packagingNotes.join(" ")).not.toContain("Mark the parcel fragile");
  });

  it("suggests buyer-paid shipping on inexpensive items", () => {
    const result = recommendShipping(
      {
        title: "Vintage ceramic vase",
        category: "Home & Garden > Home Décor > Vases",
        conditionGrade: "good",
        listingPriceCents: 4200,
        weightOz: 36,
        dimensions: { lengthIn: 10, widthIn: 8, heightIn: 8 },
        fragile: true,
      },
      NOW,
    );
    expect(result.freeShippingSuggested).toBe(false);
    expect(result.buyerShippingCents).toBe(result.recommendedCostCents);
    expect(result.package.fragile).toBe(true);
  });

  it("adds an oversize surcharge and heavy-parcel notes", () => {
    const result = recommendShipping(
      cameraInput({
        title: "Oversized framed print",
        category: "Art",
        listingPriceCents: 20000,
        weightOz: 200,
        dimensions: { lengthIn: 30, widthIn: 24, heightIn: 6 },
      }),
      NOW,
    );
    expect(result.packagingNotes.join(" ")).toMatch(/oversize|Heavy parcel/);
    expect(result.services.every((service) => service.costCents > 3000)).toBe(true);
  });
});

describe("live analysis shipping behavior", () => {
  const cameraSeed = {
    key: "camera" as const,
    id: SAMPLE_ITEM_IDS.camera,
    slug: "camera",
    hint: "Nikon FG-20 35mm film camera with 50mm lens",
    costBasisCents: 6500,
    status: "ready" as const,
    daysAgo: 1,
  };

  it("keeps null measurements and explicit fragile=false with no shipping estimate", () => {
    const item = {
      ...buildSampleItem(cameraSeed, "preview-user", NOW),
      weightOz: null,
      dimensions: null,
      fragile: false,
      shipping: null,
    };
    const withAnalysis = applyAnalysisToItem(item, makeLiveAnalysis());
    expect(withAnalysis).toMatchObject({
      weightOz: null,
      dimensions: null,
      fragile: false,
      aiAnalysis: { source: "opencode" },
    });

    const withShipping = attachShipping(withAnalysis, NOW);
    expect(withShipping).toMatchObject({
      weightOz: null,
      dimensions: null,
      fragile: false,
      shipping: null,
    });
  });

  it("preserves seller-entered measurements and computes a live estimate", () => {
    const measured = buildSampleItem(cameraSeed, "preview-user", NOW);
    const withAnalysis = applyAnalysisToItem(
      { ...measured, shipping: null },
      makeLiveAnalysis(),
    );
    expect(withAnalysis).toMatchObject({
      weightOz: 34,
      dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
      fragile: true,
    });
    const withShipping = attachShipping(withAnalysis, NOW);
    expect(withShipping.shipping?.source).toBe("estimate");
    expect(withShipping.shipping?.package.fragile).toBe(true);
  });
});
