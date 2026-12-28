import { describe, expect, it } from "vitest";
import {
  applyCaptureConditionPreference,
  resolvedConditionPreference,
  stockPhotoAllowance,
} from "@/features/capture/capture-flow";
import { makeLiveAnalysis } from "./helpers/live-stubs";

describe("capture flow rules", () => {
  it("treats the stock_photos flow as new in box and clears defects", () => {
    const analysis = makeLiveAnalysis();
    const resolved = applyCaptureConditionPreference(analysis, "stock_photos", "auto");
    expect(resolved.condition.grade).toBe("new");
    expect(resolved.condition.score).toBe(10);
    expect(resolved.condition.defects).toEqual([]);
    expect(resolved.identification.title).toBe(analysis.identification.title);
    expect(resolvedConditionPreference("stock_photos", "used")).toBe("new");
    expect(resolved.condition.summary).not.toContain("product photos");
    expect(resolved.condition.summary).not.toContain("stock photos");

    const withStock = applyCaptureConditionPreference(analysis, "stock_photos", "auto", {
      stockPhotosEnabled: true,
    });
    expect(withStock.condition.summary).toContain("product photos");
    expect(withStock.condition.summary).toContain("seller photos");
  });

  it("honors explicit new/used preferences for photo_only and leaves auto alone", () => {
    const analysis = makeLiveAnalysis();
    const auto = applyCaptureConditionPreference(analysis, "photo_only", "auto");
    expect(auto.condition.grade).toBe("good");
    expect(auto.condition.score).toBe(7);

    const asNew = applyCaptureConditionPreference(analysis, "photo_only", "new");
    expect(asNew.condition.grade).toBe("new");
    expect(asNew.condition.score).toBe(10);
    expect(asNew.condition.summary).toBe("New condition as selected during capture.");
    expect(asNew.condition.summary).not.toContain("in box");

    const newAnalysis = makeLiveAnalysis({
      condition: { ...analysis.condition, grade: "new", score: 10 },
    });
    const asUsed = applyCaptureConditionPreference(newAnalysis, "photo_only", "used");
    expect(asUsed.condition.grade).toBe("good");
    expect(asUsed.condition.score).toBe(7);
  });

  it("reserves room for seller photos inside the 10-photo limit", () => {
    expect(stockPhotoAllowance(0)).toBe(8);
    expect(stockPhotoAllowance(1)).toBe(8);
    expect(stockPhotoAllowance(2)).toBe(8);
    expect(stockPhotoAllowance(4)).toBe(6);
    expect(stockPhotoAllowance(8)).toBe(2);
    expect(stockPhotoAllowance(10)).toBe(0);
    expect(stockPhotoAllowance(12)).toBe(0);
  });
});
