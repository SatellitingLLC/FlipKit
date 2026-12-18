import "server-only";
import { ProviderRequestError } from "@/lib/errors";

export type OpenAiConfig = {
  apiKey: string;
  baseUrl: string;
  visionModel: string;
  textModel: string;
};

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
 * Calls an OpenAI-compatible Chat Completions endpoint with structured JSON output.
 * Configured via server-only environment variables; never imported by browser code.
 */
export async function callOpenAiJson<T>(options: {
  config: OpenAiConfig;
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
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "network error";
    throw new ProviderRequestError(
      `Could not reach the AI provider: ${reason}`,
      502,
      error,
    );
  }

  const bodyText = await response.text();
  if (!response.ok) {
    const detail = extractErrorMessage(bodyText);
    if (response.status === 401 || response.status === 403) {
      throw new ProviderRequestError(
        "The AI provider rejected the configured credentials. Check OPENAI_API_KEY and model access.",
        502,
      );
    }
    if (response.status === 429) {
      throw new ProviderRequestError(
        "The AI provider rate-limited this request. Try again shortly.",
        429,
      );
    }
    throw new ProviderRequestError(
      `AI provider request failed (${response.status})${detail ? `: ${detail}` : "."}`,
      502,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch (error) {
    throw new ProviderRequestError(
      "The AI provider returned an unreadable response.",
      502,
      error,
    );
  }

  const content = extractMessageContent(parsed);
  if (!content) {
    throw new ProviderRequestError("The AI provider returned an empty response.", 502);
  }
  try {
    return JSON.parse(stripCodeFence(content)) as T;
  } catch (error) {
    throw new ProviderRequestError(
      "The AI provider returned malformed JSON.",
      502,
      error,
    );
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
    throw new ProviderRequestError(
      `The AI provider declined the request: ${refusal}`,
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

function extractErrorMessage(bodyText: string): string | null {
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: unknown } };
    if (typeof parsed.error?.message === "string")
      return parsed.error.message.slice(0, 240);
  } catch {
    // Non-JSON error body; do not echo it.
  }
  return null;
}
