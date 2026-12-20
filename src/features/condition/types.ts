export const conditionGrades = ["new", "like_new", "good", "fair", "for_parts"] as const;

export type ConditionGrade = (typeof conditionGrades)[number];

type ConditionGradeMeta = {
  label: string;
  shortLabel: string;
  description: string;
  /** Multiplier applied to the "good" market baseline. */
  multiplier: number;
  defaultScore: number;
};

export const conditionGradeMeta: Record<ConditionGrade, ConditionGradeMeta> = {
  new: {
    label: "New",
    shortLabel: "New",
    description: "Unused, sealed, or with tags — no signs of wear.",
    multiplier: 1.15,
    defaultScore: 10,
  },
  like_new: {
    label: "Like new",
    shortLabel: "Like new",
    description: "Used briefly. Minimal to no visible wear; works as intended.",
    multiplier: 1.05,
    defaultScore: 9,
  },
  good: {
    label: "Good",
    shortLabel: "Good",
    description: "Gently used with light cosmetic wear; fully functional.",
    multiplier: 1,
    defaultScore: 7,
  },
  fair: {
    label: "Fair",
    shortLabel: "Fair",
    description: "Noticeable wear or minor flaws, but still usable.",
    multiplier: 0.82,
    defaultScore: 5,
  },
  for_parts: {
    label: "For parts",
    shortLabel: "Parts",
    description: "Not working or incomplete; sold for repair or parts.",
    multiplier: 0.45,
    defaultScore: 2,
  },
};

export function isConditionGrade(value: unknown): value is ConditionGrade {
  return (
    typeof value === "string" && (conditionGrades as readonly string[]).includes(value)
  );
}

export function clampConditionScore(score: number): number {
  if (!Number.isFinite(score)) return 5;
  return Math.min(10, Math.max(1, Math.round(score)));
}

export function conditionScoreForGrade(
  grade: ConditionGrade,
  score?: number | null,
): number {
  if (score !== undefined && score !== null && Number.isFinite(score)) {
    return clampConditionScore(score);
  }
  return conditionGradeMeta[grade].defaultScore;
}

export function gradeForScore(score: number): ConditionGrade {
  const clamped = clampConditionScore(score);
  if (clamped >= 10) return "new";
  if (clamped >= 9) return "like_new";
  if (clamped >= 6) return "good";
  if (clamped >= 4) return "fair";
  return "for_parts";
}

export function describeConditionGrade(grade: ConditionGrade): string {
  return conditionGradeMeta[grade].description;
}
