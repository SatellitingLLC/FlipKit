import "server-only";
import type { AiGatewayConfig } from "@/lib/config/server";
import { ProviderRequestError } from "@/lib/errors";

export type AiGatewayClientConfig = AiGatewayConfig;

export type ProviderErrorSubject = "analysis" | "listing" | "listing refresh";

/** Central safe error for model output that fails JSON/schema validation. */
export function providerFormatError(subject: ProviderErrorSubject): ProviderRequestError {
  return new ProviderRequestError(
    `The AI ${subject} response did not match the expected format.`,
    502,
  );
}

type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string; detail?: "auto" | "low" | "high" } };

export type ChatMessage = {
  role: "system" | "user";
  content: string | ChatContentPart[];
};

type JsonSchemaSpec = {
  name: string;
  schema: Record<string, unknown>;
};

/**
 * Calls an OpenAI-compatible Chat Completions endpoint (OpenCode Console for
 * non-production/preview builds, OpenRouter in production) with strict JSON-schema
 * output. Server-only: keys never reach the browser, and provider-specific headers
 * are added here.
 */
export async function callAiGatewayJson<T>(options: {
  config: AiGatewayConfig;
  model: string;
  messages: ChatMessage[];
  jsonSchema: JsonSchemaSpec;
}): Promise<T> {
  const { config, model, messages, jsonSchema } = options;
  let response: Response;
  try {
    response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        ...config.extraHeaders,
      },
      body: JSON.stringify({
        model,
        messages,
        response_format: {
          type: "json_schema",
          json_schema: {
            name: jsonSchema.name,
            strict: true,
            schema: jsonSchema.schema,
          },
        },
      }),
      signal: AbortSignal.timeout(75_000),
      cache: "no-store",
    });
  } catch (error) {
    throw new ProviderRequestError(
      `Could not reach ${config.label}. Try again shortly.`,
      502,
      error,
    );
  }

  const bodyText = await response.text();
  if (!response.ok) {
    // Never echo provider-controlled error bodies: they may contain arbitrary or sensitive text.
    if (response.status === 402) {
      throw new ProviderRequestError(
        `${config.label} reports insufficient credit for this request. Add credits or check your plan.`,
        502,
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new ProviderRequestError(
        `${config.label} rejected the configured credentials or model access. Check ${config.keyEnvVar} and that ${model} is available to your workspace.`,
        502,
      );
    }
    if (response.status === 429) {
      throw new ProviderRequestError(
        `${config.label} rate-limited this request. Try again shortly.`,
        429,
      );
    }
    throw new ProviderRequestError(
      `${config.label} request failed (${response.status}). Try again shortly.`,
      502,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    // Do not attach the parser error/cause: it can contain provider-controlled body text.
    throw new ProviderRequestError(
      `${config.label} returned an unreadable response.`,
      502,
    );
  }

  const content = extractMessageContent(parsed);
  if (!content) {
    throw new ProviderRequestError(`${config.label} returned an empty response.`, 502);
  }
  try {
    return JSON.parse(stripCodeFence(content)) as T;
  } catch {
    // Do not attach the parser error/cause: it can contain provider-controlled model text.
    throw new ProviderRequestError(`${config.label} returned malformed JSON.`, 502);
  }
}

function stripCodeFence(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
}

function extractMessageContent(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as { message?: { content?: unknown; refusal?: unknown } };
  const refusal = first?.message?.refusal;
  if (typeof refusal === "string" && refusal.length > 0) {
    // Refusal text is provider-controlled and must never be echoed to clients/logs.
    throw new ProviderRequestError(
      "The AI provider declined this request. Try again or adjust the item details.",
      502,
    );
  }
  const content = first?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) =>
        part && typeof part === "object" && "text" in part ? String(part.text) : "",
      )
      .join("");
  }
  return null;
}
