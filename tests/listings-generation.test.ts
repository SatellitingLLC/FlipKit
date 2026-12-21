import { describe, expect, it } from "vitest";
import { SAMPLE_ITEM_IDS, buildSampleItem, type SampleSeed } from "./helpers/sample-item";
import {
  checkListingReadiness,
  defaultListingPackage,
  draftReadyForPublish,
  normalizeListingKeywords,
  normalizeListingQuantity,
  normalizeListingSpecifics,
  toListingGenerationInput,
  truncateTitle,
} from "@/features/listings/generation";
import { ValidationError } from "@/lib/errors";
import { listingDraftSchema } from "@/lib/schemas";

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

describe("listing generation helpers (live only)", () => {
  it("truncates long titles at a word boundary within 80 characters", () => {
    const long = "Vintage ".repeat(20).trim();
    const truncated = truncateTitle(long, 80);
    expect(truncated.length).toBeLessThanOrEqual(80);
    expect(truncated.endsWith("…")).toBe(false);
    expect(truncated.endsWith("Vintage")).toBe(true);
    expect(truncateTitle("Short title")).toBe("Short title");
  });

  it("normalizes listing specifics, keywords, and quantity to schema bounds", () => {
    expect(
      normalizeListingSpecifics([
        { name: "  Brand ", value: " Nikon " },
        { name: "brand", value: "duplicate" },
        { name: "   ", value: "dropped" },
      ]),
    ).toEqual([{ name: "Brand", value: "Nikon" }]);
    expect(
      normalizeListingKeywords(["  Camera ", "camera", "   ", "x".repeat(80)]),
    ).toEqual(["Camera", "x".repeat(60)]);
    expect(normalizeListingQuantity(250)).toBe(99);
    expect(normalizeListingQuantity(0)).toBe(1);
  });

  it("resolves a package from explicit measurements and fails closed when they are missing", () => {
    const camera = buildSampleItem(cameraSeed, "preview-user", NOW);
    const input = toListingGenerationInput({ ...camera, shipping: null });
    const pkg = defaultListingPackage(input);
    expect(pkg.weightOz).toBeGreaterThan(0);
    expect(pkg.lengthIn).toBeGreaterThan(0);

    const unmeasured = {
      ...input,
      weightOz: null,
      dimensions: null,
      shipping: null,
    };
    expect(() => defaultListingPackage(unmeasured)).toThrow(ValidationError);
    expect(() => defaultListingPackage(unmeasured)).toThrow(/measurements/i);
  });

  it("builds the minimal listing DTO without internal or sensitive inventory fields", () => {
    const base = buildSampleItem(cameraSeed, "preview-user", NOW);
    const item = {
      ...base,
      conditionNotes: "INTERNAL-NOTE-MARKER",
      costBasisCents: 432100,
      acquisitionSource: "ACQUISITION-MARKER",
      acquisitionDate: "2025-01-02",
      location: "LOCATION-MARKER",
    };
    const dto = toListingGenerationInput(item);
    for (const key of [
      "conditionNotes",
      "costBasisCents",
      "acquisitionSource",
      "acquisitionDate",
      "location",
      "research",
      "publication",
      "sku",
      "userId",
    ]) {
      expect(dto).not.toHaveProperty(key);
    }
    expect(JSON.stringify(dto)).not.toContain("INTERNAL-NOTE-MARKER");
    expect(dto.researchMedianCents).toBe(item.research?.stats.medianCents ?? null);
  });

  it("computes listing readiness with live requirements only", () => {
    const camera = buildSampleItem(cameraSeed, "preview-user", NOW);
    const checks = checkListingReadiness(camera, true);
    expect(checks.filter((c) => c.requiredFor === "draft").every((c) => c.passed)).toBe(
      true,
    );
    expect(draftReadyForPublish(camera, false, "live")).toBe(false);
    // Live publishing also requires a numeric category ID.
    expect(draftReadyForPublish(camera, true, "live")).toBe(false);
    const withCategory = {
      ...camera,
      listing: { ...camera.listing!, categoryId: "15230" },
    };
    expect(draftReadyForPublish(withCategory, true, "live")).toBe(true);
    expect(draftReadyForPublish(withCategory, true)).toBe(true);

    const lamp = buildSampleItem(lampSeed, "preview-user", NOW);
    expect(lamp.listing).toBeNull();
    expect(lamp.status).toBe("draft");
    const readiness = checkListingReadiness(lamp, true);
    expect(readiness.find((c) => c.id === "description")?.passed).toBe(false);
  });

  it("keeps fixture listing drafts within the shared schema", () => {
    const camera = buildSampleItem(cameraSeed, "preview-user", NOW);
    expect(listingDraftSchema.safeParse(camera.listing).success).toBe(true);
    expect(camera.listing).not.toHaveProperty("demo");
    expect(camera.aiAnalysis).not.toHaveProperty("demo");
    expect(camera.research).not.toHaveProperty("demo");
  });
});
