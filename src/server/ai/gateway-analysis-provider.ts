import "server-only";
import { z } from "zod";
import { clampConditionScore, conditionGrades } from "@/features/condition/types";
import type {
  AiAnalysis,
  AiAnalysisProvider,
  AnalysisInput,
} from "@/features/analysis/types";
import type { AiGatewayConfig } from "@/lib/config/server";
import { ValidationError } from "@/lib/errors";
import { clampUnit } from "@/lib/math";
import {
  callAiGatewayJson,
  providerFormatError,
  type AiGatewayClientConfig,
} from "./gateway-client";

const analysisResponseSchema = z.object({
  title: z.string().min(1).max(140),
  brand: z.string().max(80),
  model: z.string().max(80),
  category: z.string().max(160),
  confidence: z.number(),
  description: z.string().max(4000),
  condition: z.object({
    grade: z.enum(conditionGrades),
    score: z.number(),
    confidence: z.number(),
    summary: z.string().max(600),
    defects: z.array(z.string().max(200)).max(15),
    positives: z.array(z.string().max(200)).max(15),
    recommendations: z.array(z.string().max(240)).max(10),
  }),
  attributes: z
    .array(z.object({ name: z.string().max(60), value: z.string().max(200) }))
    .max(20),
  keywords: z.array(z.string().max(80)).max(20),
  photoNotes: z.array(z.string().max(240)).max(10),
});

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "brand",
    "model",
    "category",
    "confidence",
    "description",
    "condition",
    "attributes",
    "keywords",
    "photoNotes",
  ],
  properties: {
    title: { type: "string" },
    brand: { type: "string" },
    model: { type: "string" },
    category: { type: "string" },
    confidence: { type: "number" },
    description: { type: "string" },
    condition: {
      type: "object",
      additionalProperties: false,
      required: [
        "grade",
        "score",
        "confidence",
        "summary",
        "defects",
        "positives",
        "recommendations",
      ],
      properties: {
        grade: { type: "string", enum: [...conditionGrades] },
        score: { type: "integer" },
        confidence: { type: "number" },
        summary: { type: "string" },
        defects: { type: "array", items: { type: "string" } },
        positives: { type: "array", items: { type: "string" } },
        recommendations: { type: "array", items: { type: "string" } },
      },
    },
    attributes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "value"],
        properties: { name: { type: "string" }, value: { type: "string" } },
      },
    },
    keywords: { type: "array", items: { type: "string" } },
    photoNotes: { type: "array", items: { type: "string" } },
  },
} as const;

export class GatewayAnalysisProvider implements AiAnalysisProvider {
  readonly id: string;
  readonly label: string;
  readonly demo = false;

  constructor(private readonly config: AiGatewayConfig) {
    this.id = config.provider;
    this.label = `${config.label} vision analysis`;
  }

  async analyze(input: AnalysisInput): Promise<AiAnalysis> {
    if (input.images.length === 0) {
      throw new ValidationError(
        "Live photo analysis needs at least one attached photo. Add a photo and try again.",
      );
    }
    const userText = [
      "Analyze these reseller photos and identify the item for an eBay-style listing.",
      "Be conservative: never invent serial numbers, authenticity, measurements, or testing that cannot be verified from the images.",
      "If the brand or model is not clearly visible, use 'Unbranded' or 'Unknown' and lower the confidence.",
      input.hint ? `Seller note: ${input.hint}` : "No seller note was provided.",
      "Return a concise, accurate title under 80 characters, a 2–4 paragraph description, visible condition issues and positives, item specifics, and search keywords.",
    ].join("\n");

    const raw = await callAiGatewayJson<unknown>({
      config: this.config as AiGatewayClientConfig,
      model: this.config.visionModel,
      jsonSchema: {
        name: "flipkit_item_analysis",
        schema: JSON_SCHEMA as unknown as Record<string, unknown>,
      },
      messages: [
        {
          role: "system",
          content:
            "You are FlipKit's resale product analyst. Identify products from photos and assess visible condition conservatively. Return only the requested JSON.",
        },
        {
          role: "user",
          content: [
            { type: "text", text: userText },
            ...input.images.map(
              (image) =>
                ({
                  type: "image_url",
                  image_url: { url: image.dataUrl, detail: "auto" },
                }) as const,
            ),
          ],
        },
      ],
    });

    const parsed = analysisResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw providerFormatError("analysis");
    }
    const data = parsed.data;
    const title = data.title.trim().slice(0, 80);
    if (!title) {
      throw providerFormatError("analysis");
    }
    const attributes: Record<string, string> = {};
    for (const { name, value } of data.attributes) {
      const key = name.trim();
      if (key && !(key in attributes)) attributes[key] = value.trim();
    }
    const now = new Date().toISOString();

    return {
      source: this.config.provider,
      demo: false,
      generatedAt: now,
      profileId: this.config.provider,
      identification: {
        title,
        brand: data.brand.trim(),
        model: data.model.trim(),
        category: data.category.trim(),
        confidence: clampUnit(data.confidence),
        description: data.description.trim(),
      },
      condition: {
        grade: data.condition.grade,
        score: clampConditionScore(data.condition.score),
        confidence: clampUnit(data.condition.confidence),
        summary: data.condition.summary.trim(),
        defects: data.condition.defects.map((d) => d.trim()).filter(Boolean),
        positives: data.condition.positives.map((d) => d.trim()).filter(Boolean),
        recommendations: data.condition.recommendations
          .map((d) => d.trim())
          .filter(Boolean),
      },
      attributes,
      keywords: data.keywords.map((k) => k.trim()).filter(Boolean),
      photoNotes: data.photoNotes.map((n) => n.trim()).filter(Boolean),
      disclaimer: `AI-generated analysis via ${this.config.label}. Verify identity, authenticity, measurements, and condition against the physical item before listing.`,
    };
  }
}
