import { describe, expect, it } from "vitest";
import {
  buildDemoAnalysis,
  demoAiAnalysisProvider,
} from "@/features/analysis/demo-provider";
import {
  buildDemoResearch,
  demoResearchProvider,
} from "@/features/research/demo-provider";
import { detectDemoProfile } from "@/features/demo/demo-catalog";
import { SAMPLE_ITEM_IDS, buildSampleItem, type SampleSeed } from "./helpers/sample-item";
import {
  buildDemoListing,
  checkListingReadiness,
  defaultListingPackage,
  draftReadyForPublish,
  truncateTitle,
} from "@/features/listings/generation";
import { demoListingGenerationProvider } from "@/features/listings/generation";
import { ValidationError } from "@/lib/errors";
import { inventoryItemSchema, listingDraftSchema } from "@/lib/schemas";

const NOW = new Date("2026-12-18T12:00:00.000Z");

const cameraSeed: SampleSeed = {
  key: "camera",
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon FG-20 35mm film camera with 50mm lens",
  costBasisCents: 6500,
  status: "ready",
  daysAgo: 1,
};

const lampSeed: SampleSeed = {
  key: "lamp",
  id: SAMPLE_ITEM_IDS.lamp,
  slug: "lamp",
  hint: "Mid-century ceramic table lamp with linen shade",
  costBasisCents: 3200,
  status: "draft",
  skipListing: true,
  daysAgo: 3,
};

describe("deterministic demo providers", () => {
  it("labels demo analysis and never claims computer vision", async () => {
    const analysis = await demoAiAnalysisProvider.analyze({
      hint: "Nikon FG-20 film camera",
      photoCount: 2,
      images: [],
    });
    expect(analysis.demo).toBe(true);
    expect(analysis.source).toBe("demo");
    expect(analysis.profileId).toBe("camera");
    expect(analysis.identification.title).toContain("Nikon FG-20");
    expect(analysis.disclaimer).toContain("does not inspect your photos");
    expect(analysis.photoNotes.join(" ")).toContain("does not inspect image pixels");
  });

  it("produces identical analysis for identical inputs and clock", () => {
    const input = { hint: "Sony wireless headphones", photoCount: 1, images: [] };
    expect(buildDemoAnalysis(input, NOW)).toEqual(buildDemoAnalysis(input, NOW));
  });

  it("matches specific profiles before broad ones (lamp vs ceramic decor regression)", () => {
    expect(detectDemoProfile("Mid-century ceramic table lamp with linen shade").id).toBe(
      "lamp",
    );
    expect(detectDemoProfile("Handmade studio pottery vase with speckled glaze").id).toBe(
      "decor",
    );
    expect(detectDemoProfile("Nikon film camera with lens").id).toBe("camera");
    expect(detectDemoProfile("Sony WH-1000XM4 headphones").id).toBe("headphones");
  });

  it("falls back to a low-confidence general profile using the seller note", () => {
    const analysis = buildDemoAnalysis(
      { hint: "vintage brass desk organizer", photoCount: 1, images: [] },
      NOW,
    );
    expect(analysis.profileId).toBe("general");
    expect(analysis.identification.title).toBe("Vintage Brass Desk Organizer");
    expect(analysis.identification.confidence).toBeLessThan(0.6);
    expect(analysis.condition.summary.length).toBeGreaterThan(10);
  });

  it("generates clearly-labeled synthetic sold comps deterministically", async () => {
    const input = {
      query: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
      category: "Cameras & Photo > Film Cameras",
      conditionGrade: "good",
    };
    const research = await demoResearchProvider.research(input);
    expect(research.source).toBe("demo");
    expect(research.demo).toBe(true);
    expect(research.compType).toBe("sold");
    expect(research.comps).toHaveLength(6);
    expect(
      research.comps.every((comp) => comp.kind === "sold" && comp.url === null),
    ).toBe(true);
    expect(research.comps.every((comp) => comp.platform === "eBay")).toBe(true);
    expect(research.disclaimer).toContain("not live eBay data");
    expect(research.stats.count).toBe(6);
    expect(research.stats.averageDaysToSell).toBe(16);
    expect(research.stats.sellThroughRate).toBeCloseTo(0.78, 2);

    const first = buildDemoResearch(input, NOW);
    const second = buildDemoResearch(input, NOW);
    expect(first).toEqual(second);
    expect(
      first.comps.every((comp) => comp.date !== null && new Date(comp.date) < NOW),
    ).toBe(true);
  });

  it("writes deterministic demo listings under the 80-character title limit", async () => {
    const item = buildSampleItem(cameraSeed, "preview-user", NOW);
    const listing = await demoListingGenerationProvider.generate(item);
    expect(listing.source).toBe("demo");
    expect(listing.demo).toBe(true);
    expect(listing.title.length).toBeLessThanOrEqual(80);
    expect(listing.description).toContain("CONDITION");
    expect(listing.description).toContain("SHIPPING");
    expect(listing.description).toContain("RETURNS");
    expect(
      listing.itemSpecifics.some((s) => s.name === "Brand" && s.value === "Nikon"),
    ).toBe(true);
    expect(listing.priceCents).toBe(item.listingPriceCents);
    expect(listing.disclaimer).toContain("demo writer");
    expect(buildDemoListing(item, NOW)).toEqual(buildDemoListing(item, NOW));
  });

  it("keeps demo listings within shared schema bounds for extreme schema-valid item values", () => {
    const base = buildSampleItem(cameraSeed, "preview-user", NOW);
    const item = {
      ...base,
      title: "   ",
      quantity: 250,
      listingPriceCents: 0,
      targetPriceCents: 0,
      pricing: null,
      research: null,
      conditionSummary: "S".repeat(1500),
      tags: ["t".repeat(80), "Camera", "camera"],
    };
    expect(inventoryItemSchema.safeParse(item).success).toBe(true);

    const listing = buildDemoListing(item, NOW);
    expect(listingDraftSchema.safeParse(listing).success).toBe(true);
    expect(listing.title.length).toBeGreaterThan(0);
    expect(listing.title.length).toBeLessThanOrEqual(80);
    expect(listing.conditionDescription).toHaveLength(1000);
    expect(listing.description.length).toBeLessThanOrEqual(20000);
    expect(listing.priceCents).toBe(1999);
    expect(listing.quantity).toBe(99);
    expect(listing.keywords.every((keyword) => keyword.length <= 60)).toBe(true);
    expect(listing.keywords.filter((k) => k.toLowerCase() === "camera")).toHaveLength(1);
    expect(listing.returns.length).toBeLessThanOrEqual(1000);
  });

  it("does not use demo-profile package defaults for live listing package resolution", () => {
    const base = buildSampleItem(cameraSeed, "preview-user", NOW);
    const unmeasured = {
      ...base,
      weightOz: null,
      dimensions: null,
      shipping: null,
      fragile: false,
    };
    expect(() => defaultListingPackage(unmeasured)).toThrow(ValidationError);
    expect(() => defaultListingPackage(unmeasured)).toThrow(/measurements/i);
    expect(defaultListingPackage(unmeasured, { allowDemoFallback: true }).weightOz).toBe(
      base.weightOz,
    );
  });

  it("never copies internal condition notes into public listing copy", () => {
    const base = buildSampleItem(cameraSeed, "preview-user", NOW);
    const marker = "INTERNAL-NOTES-MARKER-demo-44";
    const item = {
      ...base,
      conditionNotes: marker,
      conditionSummary: "Light cosmetic wear.",
    };
    const listing = buildDemoListing(item, NOW);
    expect(listing.description).not.toContain(marker);
    expect(listing.conditionDescription).not.toContain(marker);
    expect(listing.description).toContain("Light cosmetic wear.");
  });

  it("truncates long titles at a word boundary within 80 characters", () => {
    const long = "Vintage ".repeat(20).trim();
    const truncated = truncateTitle(long, 80);
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.endsWith("…")).toBe(false);
    expect(truncated.endsWith("Vintage")).toBe(true);
    expect(truncateTitle("Short title")).toBe("Short title");
  });

  it("computes draft and live readiness checks independently", () => {
    const camera = buildSampleItem(cameraSeed, "preview-user", NOW);
    const checks = checkListingReadiness(camera, true);
    expect(checks.filter((c) => c.requiredFor === "draft").every((c) => c.passed)).toBe(
      true,
    );
    expect(draftReadyForPublish(camera, true, "demo")).toBe(true);
    expect(draftReadyForPublish(camera, false, "demo")).toBe(false);
    // Live publishing also requires a numeric eBay category ID.
    expect(draftReadyForPublish(camera, true, "live")).toBe(false);
    const withCategory = {
      ...camera,
      listing: { ...camera.listing!, categoryId: "15230" },
    };
    expect(draftReadyForPublish(withCategory, true, "live")).toBe(true);
  });

  it("sample items are complete and demo-labeled", () => {
    const camera = buildSampleItem(cameraSeed, "preview-user", NOW);
    expect(camera.aiAnalysis?.demo).toBe(true);
    expect(camera.research?.demo).toBe(true);
    expect(camera.pricing?.recommendedCents).toBeGreaterThan(0);
    expect(camera.shipping?.source).toBe("estimate");
    expect(camera.listing?.demo).toBe(true);
    expect(camera.acquisitionSource).toBe("Sample inventory");
    expect(camera.publication).toBeNull();

    const lamp = buildSampleItem(lampSeed, "preview-user", NOW);
    expect(lamp.aiAnalysis?.profileId).toBe("lamp");
    expect(lamp.listing).toBeNull();
    expect(lamp.status).toBe("draft");
    const readiness = checkListingReadiness(lamp, true);
    expect(readiness.find((c) => c.id === "description")?.passed).toBe(false);
  });
});
