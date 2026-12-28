import type { AiAnalysis } from "@/features/analysis/types";
import { PUBLIC_SHARE_PHOTO_LIMIT } from "@/features/public-share/limits";

export const captureFlows = ["stock_photos", "photo_only"] as const;

export type CaptureFlow = (typeof captureFlows)[number];

export const conditionPreferences = ["auto", "new", "used"] as const;

export type ConditionPreference = (typeof conditionPreferences)[number];

/** Maximum stock/product photos added for the new-in-box flow. */
export const MAX_STOCK_PHOTOS = 8;

/** Maximum seller photos accepted by capture creation and background processing. */
export const MAX_CAPTURE_PHOTOS = 12;

/**
 * How many stock photos fit while leaving room for the seller's own photos
 * inside the 10-photo marketplace limit.
 */
export function stockPhotoAllowance(userPhotoCount: number): number {
  const reserved = Math.max(0, Math.trunc(userPhotoCount));
  return Math.min(MAX_STOCK_PHOTOS, Math.max(0, PUBLIC_SHARE_PHOTO_LIMIT - reserved));
}

export function resolvedConditionPreference(
  flow: CaptureFlow,
  preference: ConditionPreference,
): ConditionPreference {
  if (flow === "stock_photos") return "new";
  return preference;
}

/**
 * Applies the capture flow's condition rules after AI identification without
 * changing the identified product details.
 *
 * - stock_photos flow always treats the item as new in box.
 * - photo_only flow respects an explicit new/used preference; auto keeps AI's grade.
 */
export type CaptureConditionContext = {
  stockPhotosEnabled?: boolean;
};

export function applyCaptureConditionPreference(
  analysis: AiAnalysis,
  flow: CaptureFlow,
  preference: ConditionPreference,
  context: CaptureConditionContext = {},
): AiAnalysis {
  const resolved = resolvedConditionPreference(flow, preference);
  if (resolved === "new") {
    const summary =
      flow === "stock_photos"
        ? context.stockPhotosEnabled
          ? "New in box. Item is listed as new with original product photos and seller photos."
          : "New in box. Item is listed as new with seller photos."
        : "New condition as selected during capture.";
    return {
      ...analysis,
      condition: {
        ...analysis.condition,
        grade: "new",
        score: 10,
        confidence: Math.max(analysis.condition.confidence, 0.85),
        summary,
        defects: [],
        recommendations: [],
      },
    };
  }
  if (resolved === "used" && analysis.condition.grade === "new") {
    return {
      ...analysis,
      condition: {
        ...analysis.condition,
        grade: "good",
        score: 7,
        summary: "Used condition as selected during capture.",
      },
    };
  }
  return analysis;
}
