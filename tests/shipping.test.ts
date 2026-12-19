import { describe, expect, it } from "vitest";
import { buildDemoAnalysis } from "@/features/analysis/demo-provider";
import { applyAnalysisToItem, attachShipping } from "@/features/inventory/pipeline";
import { buildDemoListing } from "@/features/listings/generation";
import { buildSampleItem, SAMPLE_ITEM_IDS } from "./helpers/sample-item";
import { ValidationError } from "@/lib/errors";
import {
  buildPackage,
  hasShippingMeasurements,
  recommendShipping,
} from "@/features/shipping/service";

const NOW = new Date("2026-12-18T12:00:00.000Z");

describe("shipping planning estimates", () => {
  it("recommends a tracked service and free shipping for a camera outfit", () => {
    const result = recommendShipping(
      {
        title: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
        category: "Cameras & Photo > Film Cameras",
        conditionGrade: "good",
        listingPriceCents: 18599,
        weightOz: 34,
        dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
        fragile: true,
      },
      NOW,
    );
    expect(result.source).toBe("estimate");
    expect(result.package.type).toBe("box");
    expect(result.package.fragile).toBe(true);
    expect(result.services.length).toBeGreaterThanOrEqual(3);
    const recommended = result.services.find((s) => s.id === result.recommendedServiceId);
    expect(recommended?.recommended).toBe(true);
    expect(recommended?.tracking).toBe(true);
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
    const media = result.services.find((s) => s.id === "usps-media-mail");
    expect(media).toBeDefined();
    expect(result.recommendedServiceId).toBe("usps-media-mail");
    expect(result.freeShippingSuggested).toBe(false);
    expect(result.buyerShippingCents).toBe(result.recommendedCostCents);
  });

  it("uses a poly mailer for light, thin apparel", () => {
    const pkg = buildPackage({
      title: "Vintage Denim Chore Jacket",
      category: "Clothing",
      conditionGrade: "good",
      listingPriceCents: 6200,
      weightOz: 24,
      dimensions: { lengthIn: 13, widthIn: 10, heightIn: 2 },
      fragile: false,
    });
    expect(pkg.type).toBe("poly_mailer");
    expect(pkg.label).toBe("Poly mailer");
  });

  it("requires real packed measurements instead of substituting demo-catalog defaults", () => {
    expect(hasShippingMeasurements({ weightOz: null, dimensions: null })).toBe(false);
    expect(() =>
      buildPackage({
        title: "Nikon FG-20 35mm Film Camera",
        category: "Cameras & Photo > Film Cameras",
        conditionGrade: "good",
        listingPriceCents: 18599,
        weightOz: null,
        dimensions: null,
        fragile: false,
      }),
    ).toThrow(ValidationError);
    expect(() =>
      recommendShipping(
        {
          title: "Nikon FG-20 35mm Film Camera",
          category: "Cameras & Photo > Film Cameras",
          conditionGrade: "good",
          listingPriceCents: 18599,
          weightOz: null,
          dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
          fragile: false,
        },
        NOW,
      ),
    ).toThrow("packed weight and box dimensions");
  });

  it("preserves explicit fragile=false even for demo-catalog fragile categories", () => {
    const pkg = buildPackage({
      title: "Nikon FG-20 35mm Film Camera with lens",
      category: "Cameras & Photo > Film Cameras",
      conditionGrade: "good",
      listingPriceCents: 18599,
      weightOz: 34,
      dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
      fragile: false,
    });
    expect(pkg.fragile).toBe(false);
    expect(pkg.type).toBe("box");
    const shipping = recommendShipping(
      {
        title: "Nikon FG-20 35mm Film Camera with lens",
        category: "Cameras & Photo > Film Cameras",
        conditionGrade: "good",
        listingPriceCents: 18599,
        weightOz: 34,
        dimensions: { lengthIn: 8, widthIn: 7, heightIn: 6 },
        fragile: false,
      },
      NOW,
    );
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
      {
        title: "Oversized framed print",
        category: "Art",
        conditionGrade: "good",
        listingPriceCents: 20000,
        weightOz: 200,
        dimensions: { lengthIn: 30, widthIn: 24, heightIn: 6 },
        fragile: true,
      },
      NOW,
    );
    expect(result.packagingNotes.join(" ")).toMatch(/oversize|Heavy parcel/);
    expect(result.services.every((service) => service.costCents > 3000)).toBe(true);
  });

  it("is deterministic for the same inputs", () => {
    const input = {
      title: "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
      category: "Consumer Electronics > Headphones",
      conditionGrade: "good",
      listingPriceCents: 16399,
      weightOz: 22,
      dimensions: { lengthIn: 9, widthIn: 8, heightIn: 4 },
      fragile: false,
    };
    expect(recommendShipping(input, NOW)).toEqual(recommendShipping(input, NOW));
  });
});

describe("live analysis shipping defaults", () => {
  const cameraSeed = {
    key: "camera" as const,
    id: SAMPLE_ITEM_IDS.camera,
    slug: "camera",
    hint: "Nikon FG-20 35mm film camera with 50mm lens",
    costBasisCents: 6500,
    status: "ready" as const,
    daysAgo: 1,
  };

  function unmeasuredItem() {
    return {
      ...buildSampleItem(cameraSeed, "preview-user", NOW),
      weightOz: null,
      dimensions: null,
      fragile: false,
      shipping: null,
    };
  }

  function liveAnalysis() {
    const base = buildDemoAnalysis(
      { hint: "Nikon FG-20 camera", photoCount: 1, images: [] },
      NOW,
    );
    return {
      ...base,
      source: "openrouter" as const,
      demo: false,
      profileId: "openrouter",
    };
  }

  it("keeps null measurements and explicit fragile=false for live analysis with no shipping estimate", () => {
    const item = unmeasuredItem();
    const withAnalysis = applyAnalysisToItem(item, liveAnalysis());
    expect(withAnalysis.weightOz).toBeNull();
    expect(withAnalysis.dimensions).toBeNull();
    expect(withAnalysis.fragile).toBe(false);
    expect(withAnalysis.aiAnalysis?.demo).toBe(false);

    const withShipping = attachShipping(withAnalysis, NOW);
    expect(withShipping.weightOz).toBeNull();
    expect(withShipping.dimensions).toBeNull();
    expect(withShipping.fragile).toBe(false);
    expect(withShipping.shipping).toBeNull();
  });

  it("still seeds demo measurements and labels demo analysis/listing for demo items", () => {
    const item = unmeasuredItem();
    const demoAnalysis = buildDemoAnalysis(
      { hint: "Nikon FG-20 camera", photoCount: 1, images: [] },
      NOW,
    );
    expect(demoAnalysis.demo).toBe(true);
    const withAnalysis = applyAnalysisToItem(item, demoAnalysis);
    expect(withAnalysis.weightOz).toBeGreaterThan(0);
    expect(withAnalysis.dimensions).not.toBeNull();
    expect(withAnalysis.aiAnalysis?.demo).toBe(true);
    const withShipping = attachShipping(withAnalysis, NOW);
    expect(withShipping.shipping?.source).toBe("estimate");
    expect(withShipping.fragile).toBe(true);
    const listing = buildDemoListing(withShipping, NOW);
    expect(listing.demo).toBe(true);
    expect(listing.source).toBe("demo");
    expect(listing.disclaimer).toContain("demo writer");
  });
});
