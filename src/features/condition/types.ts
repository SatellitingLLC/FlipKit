export const conditionGrades = ["new", "like_new", "good", "fair", "for_parts"] as const;

export type ConditionGrade = (typeof conditionGrades)[number];

type ConditionGradeMeta = {
  label: string;
  description: string;
  /** Multiplier applied to the "good" market baseline. */
  multiplier: number;
};

export const conditionGradeMeta: Record<ConditionGrade, ConditionGradeMeta> = {
  new: {
    label: "New",
    description: "Unused, sealed, or with tags — no signs of wear.",
    multiplier: 1.15,
  },
  like_new: {
    label: "Like new",
    description: "Used briefly. Minimal to no visible wear; works as intended.",
    multiplier: 1.05,
  },
  good: {
    label: "Good",
    description: "Gently used with light cosmetic wear; fully functional.",
    multiplier: 1,
  },
  fair: {
    label: "Fair",
    description: "Noticeable wear or minor flaws, but still usable.",
    multiplier: 0.82,
  },
  for_parts: {
    label: "For parts",
    description: "Not working or incomplete; sold for repair or parts.",
    multiplier: 0.45,
  },
};

export function clampConditionScore(score: number): number {
  if (!Number.isFinite(score)) return 5;
  return Math.min(10, Math.max(1, Math.round(score)));
}
