import { clampConditionScore } from "@/features/condition/types";
import { detectDemoProfile } from "@/features/demo/demo-catalog";
import type { AiAnalysis, AiAnalysisProvider, AnalysisInput } from "./types";

const CONDITION_SCORES: Record<AiAnalysis["condition"]["grade"], number> = {
  new: 10,
  like_new: 9,
  good: 7,
  fair: 5,
  for_parts: 2,
};

/**
 * Deterministic local-development analysis provider.
 * It maps the optional note to a curated demo profile; it does not perform computer vision.
 */
export class DemoAiAnalysisProvider implements AiAnalysisProvider {
  readonly id = "demo";
  readonly label = "Demo catalog analysis";
  readonly demo = true;

  async analyze(input: AnalysisInput): Promise<AiAnalysis> {
    return buildDemoAnalysis(input);
  }
}

export const demoAiAnalysisProvider = new DemoAiAnalysisProvider();

export function buildDemoAnalysis(input: AnalysisInput, now = new Date()): AiAnalysis {
  const hint = input.hint.trim();
  const profile = detectDemoProfile(hint);
  const hasNote = hint.length > 0;
  const isMatched = profile.id !== "general";
  const confidence = isMatched ? profile.confidence : hasNote ? 0.52 : 0.3;
  const photoNotes = [...profile.photoNotes];
  if (input.photoCount === 0) {
    photoNotes.push("No photos attached — this demo result relies only on your note.");
  } else {
    photoNotes.push(
      `${input.photoCount} photo${input.photoCount === 1 ? "" : "s"} saved — demo mode does not inspect image pixels.`,
    );
  }
  photoNotes.push(
    "Add a short note like “film camera” or “table lamp” to steer the demo catalog.",
  );

  return {
    source: "demo",
    demo: true,
    generatedAt: now.toISOString(),
    profileId: profile.id,
    identification: {
      title: profile.title,
      brand: profile.brand,
      model: profile.model,
      category: profile.category,
      confidence,
      description: profile.description,
    },
    condition: {
      grade: profile.condition.grade,
      score: clampConditionScore(
        profile.condition.score ?? CONDITION_SCORES[profile.condition.grade],
      ),
      confidence: isMatched ? 0.82 : 0.45,
      summary: profile.condition.summary,
      defects: [...profile.condition.defects],
      positives: [...profile.condition.positives],
      recommendations: [...profile.condition.recommendations],
    },
    attributes: { ...profile.attributes },
    keywords: [...profile.keywords],
    photoNotes,
    disclaimer:
      "Demo analysis — generated deterministically from your note and FlipKit's sample catalog. It does not inspect your photos. Review every field before listing.",
  };
}
