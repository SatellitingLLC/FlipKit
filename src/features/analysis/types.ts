import type { ConditionGrade } from "@/features/condition/types";

/** `openai` is retained only so items saved by older builds still validate. */
export type AnalysisSource = "demo" | "opencode" | "openrouter" | "openai";

export type AnalysisCondition = {
  grade: ConditionGrade;
  score: number;
  confidence: number;
  summary: string;
  defects: string[];
  positives: string[];
  recommendations: string[];
};

export type AnalysisIdentification = {
  title: string;
  brand: string;
  model: string;
  category: string;
  confidence: number;
  description: string;
};

export type AiAnalysis = {
  source: AnalysisSource;
  /** True whenever the result was produced by the deterministic demo provider. */
  demo: boolean;
  generatedAt: string;
  profileId: string;
  identification: AnalysisIdentification;
  condition: AnalysisCondition;
  attributes: Record<string, string>;
  keywords: string[];
  photoNotes: string[];
  disclaimer: string;
};

export type AnalysisImageInput = {
  mimeType: string;
  /** Data URL (data:image/jpeg;base64,...). */
  dataUrl: string;
};

export type AnalysisInput = {
  hint: string;
  photoCount: number;
  /** Resolved image inputs used by server-side vision providers. */
  images: AnalysisImageInput[];
  /** Persisted item id so remote providers can load private photos server-side. */
  itemId?: string;
  /** Persisted photo ids to analyze, in display order (max 4). */
  photoIds?: string[];
};

export interface AiAnalysisProvider {
  readonly id: string;
  readonly label: string;
  readonly demo: boolean;
  analyze(input: AnalysisInput): Promise<AiAnalysis>;
}
