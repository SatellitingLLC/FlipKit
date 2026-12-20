import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSampleItem, SAMPLE_ITEM_IDS, type SampleSeed } from "./helpers/sample-item";
import { ProviderRequestError, ValidationError } from "@/lib/errors";
import { analysisSchema, listingDraftSchema } from "@/lib/schemas";
import { getAiGatewayConfig, type AiGatewayConfig } from "@/lib/config/server";
import { GatewayAnalysisProvider } from "@/server/ai/gateway-analysis-provider";
import { GatewayListingProvider } from "@/server/ai/gateway-listing-provider";

const NOW = new Date("2026-12-18T12:00:00.000Z");

type MockCall = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: string | null;
};
type MockResponse = { status: number; body?: unknown };

function stubFetch(handler: (call: MockCall) => MockResponse) {
  const calls: MockCall[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const headers: Record<string, string> = {};
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const body = typeof init?.body === "string" ? init.body : null;
    const call: MockCall = { url, method: init?.method ?? "GET", headers, body };
    calls.push(call);
    const mocked = handler(call);
    const responseBody =
      mocked.body === undefined
        ? null
        : typeof mocked.body === "string"
          ? mocked.body
          : JSON.stringify(mocked.body);
    return new Response(responseBody, { status: mocked.status });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const cameraSeed: SampleSeed = {
  key: "camera",
  id: SAMPLE_ITEM_IDS.camera,
  slug: "camera",
  hint: "Nikon FG-20 35mm film camera with 50mm lens",
  costBasisCents: 6500,
  status: "ready",
  daysAgo: 1,
};

function chatResponse(payload: unknown): MockResponse {
  return {
    status: 200,
    body: { choices: [{ message: { content: JSON.stringify(payload) } }] },
  };
}

const openCodeConfig: AiGatewayConfig = {
  provider: "opencode",
  label: "OpenCode Console",
  keyEnvVar: "OPENCODE_API_KEY",
  apiKey: "oc_sk_test_opencode_secret",
  baseUrl: "https://opencode.ai/inference/openai/v1",
  visionModel: "gpt-6-luna",
  textModel: "gpt-6-luna",
  extraHeaders: { "x-opencode-session": "ses_flipkit_test" },
  role: "preview",
};

const openRouterConfig: AiGatewayConfig = {
  provider: "openrouter",
  label: "OpenRouter",
  keyEnvVar: "OPENROUTER_API_KEY",
  apiKey: "sk-or-v1-test-openrouter-secret",
  baseUrl: "https://openrouter.ai/api/v1",
  visionModel: "openai/gpt-6-luna",
  textModel: "openai/gpt-6-luna",
  extraHeaders: {
    "HTTP-Referer": "https://flipkit.example",
    "X-OpenRouter-Title": "FlipKit",
  },
  role: "production",
};

const analysisPayload = {
  title: "Nikon FG-20 35mm Film Camera",
  brand: "Nikon",
  model: "FG-20",
  category: "Cameras & Photo > Film Cameras",
  confidence: 1.4,
  description: "A clean film camera with a 50mm lens.",
  condition: {
    grade: "like_new",
    score: 11,
    confidence: 0.82,
    summary: "Light wear only.",
    defects: ["Minor base scuff"],
    positives: ["Clean glass"],
    recommendations: ["Photograph the lens"],
  },
  attributes: [
    { name: "Brand", value: "Nikon" },
    { name: "Color", value: "Black" },
    { name: "Brand", value: "Duplicate ignored" },
  ],
  keywords: ["nikon fg-20", "film camera"],
  photoNotes: ["Lens is clearly visible"],
};

const listingPayload = {
  title: `Nikon FG-20 ${"very long descriptive phrase ".repeat(5)}`,
  description:
    "A well-written listing paragraph with condition and shipping details. ".repeat(4),
  categoryPath: "Cameras & Photo > Film Cameras",
  categoryId: "15230",
  conditionDescription: "Good condition with light wear.",
  itemSpecifics: [
    { name: "Brand", value: "Nikon" },
    { name: "Model", value: "FG-20" },
  ],
  keywords: ["nikon fg-20", "film camera"],
  shippingStrategy: "free_shipping",
  returns: "30-day returns.",
};

const sampleImage = {
  mimeType: "image/jpeg" as const,
  dataUrl: "data:image/jpeg;base64,AAAA",
};

describe("OpenCode Console gateway (non-production / preview provider)", () => {
  it("calls the OpenCode Console endpoint with its key + session header and maps vision analysis", async () => {
    const { calls } = stubFetch(() => chatResponse(analysisPayload));
    const provider = new GatewayAnalysisProvider(openCodeConfig);
    const analysis = await provider.analyze({
      hint: "Nikon camera",
      photoCount: 1,
      images: [sampleImage],
    });

    expect(provider.demo).toBe(false);
    expect(provider.id).toBe("opencode");
    expect(provider.label).toBe("OpenCode Console vision analysis");
    expect(analysis).toMatchObject({
      source: "opencode",
      demo: false,
      profileId: "opencode",
      identification: {
        title: "Nikon FG-20 35mm Film Camera",
        brand: "Nikon",
        model: "FG-20",
        confidence: 1,
      },
      condition: { grade: "like_new", score: 10, confidence: 0.82 },
      attributes: { Brand: "Nikon", Color: "Black" },
    });
    expect(analysis.disclaimer).toContain("OpenCode Console");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://opencode.ai/inference/openai/v1/chat/completions",
    );
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.headers.authorization).toBe("Bearer oc_sk_test_opencode_secret");
    expect(calls[0]?.headers["x-opencode-session"]).toBe("ses_flipkit_test");
    const request = JSON.parse(calls[0]!.body!);
    expect(request.model).toBe("gpt-6-luna");
    expect(request.response_format).toMatchObject({
      type: "json_schema",
      json_schema: { name: "flipkit_item_analysis", strict: true },
    });
    expect(request.messages[1].content[1]).toEqual({
      type: "image_url",
      image_url: { url: "data:image/jpeg;base64,AAAA", detail: "auto" },
    });
  });

  it("truncates oversized analysis titles to 80 characters and satisfies analysisSchema", async () => {
    stubFetch(() => chatResponse({ ...analysisPayload, title: "T".repeat(140) }));
    const analysis = await new GatewayAnalysisProvider(openCodeConfig).analyze({
      hint: "Nikon camera",
      photoCount: 1,
      images: [sampleImage],
    });
    expect(analysis.identification.title).toHaveLength(80);
    expect(analysisSchema.safeParse(analysis).success).toBe(true);
  });

  it("rejects whitespace-only analysis titles with a safe 502 provider error", async () => {
    stubFetch(() => chatResponse({ ...analysisPayload, title: "   " }));
    const failure = new GatewayAnalysisProvider(openCodeConfig).analyze({
      hint: "Nikon camera",
      photoCount: 1,
      images: [sampleImage],
    });
    await expect(failure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(failure).rejects.toMatchObject({
      code: "PROVIDER_REQUEST_FAILED",
      status: 502,
    });
    await expect(failure).rejects.toThrow("did not match the expected format");
  });

  it("writes listing drafts through OpenCode Console with the configured text model", async () => {
    const item = buildSampleItem(cameraSeed, "preview-user", NOW);
    const { calls } = stubFetch(() => chatResponse(listingPayload));
    const provider = new GatewayListingProvider(openCodeConfig);
    const listing = await provider.generate(item);

    expect(listing.source).toBe("opencode");
    expect(listing.demo).toBe(false);
    expect(listing.disclaimer).toContain("OpenCode Console");
    expect(listing.title.length).toBeLessThanOrEqual(80);
    expect(calls[0]?.url).toBe(
      "https://opencode.ai/inference/openai/v1/chat/completions",
    );
    expect(JSON.parse(calls[0]!.body!).model).toBe("gpt-6-luna");
  });

  it("requires a photo for live vision analysis with a ValidationError(400) without calling the API", async () => {
    const { fn } = stubFetch(() => chatResponse({}));
    const provider = new GatewayAnalysisProvider(openCodeConfig);
    const failure = provider.analyze({ hint: "camera", photoCount: 0, images: [] });
    await expect(failure).rejects.toBeInstanceOf(ValidationError);
    await expect(failure).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
    });
    await expect(failure).rejects.toThrow("at least one attached photo");
    expect(fn).not.toHaveBeenCalled();
  });

  it("never echoes provider-controlled error bodies or refusal text into client errors", async () => {
    const marker = "SYNTHETIC-PII-MARKER-9f3a";
    stubFetch(() => ({
      status: 500,
      body: { error: { message: `upstream failure for ${marker}` } },
    }));
    const failure = new GatewayAnalysisProvider(openCodeConfig).analyze({
      hint: "camera",
      photoCount: 1,
      images: [sampleImage],
    });
    await expect(failure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(failure).rejects.toThrow("request failed (500)");
    await expect(failure).rejects.not.toThrow(marker);

    stubFetch(() => ({
      status: 200,
      body: {
        choices: [{ message: { refusal: `I cannot process ${marker}`, content: null } }],
      },
    }));
    const refusalFailure = new GatewayAnalysisProvider(openCodeConfig).analyze({
      hint: "camera",
      photoCount: 1,
      images: [sampleImage],
    });
    await expect(refusalFailure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(refusalFailure).rejects.toMatchObject({
      code: "PROVIDER_REQUEST_FAILED",
      status: 502,
    });
    await expect(refusalFailure).rejects.not.toThrow(marker);
  });

  it("omits x-opencode-session by default so two users never share a static identifier", async () => {
    vi.stubEnv("OPENCODE_API_KEY", "oc_sk_preview_only");
    vi.stubEnv("OPENCODE_SESSION_ID", "");
    const config = getAiGatewayConfig("opencode");
    expect(config).not.toBeNull();
    expect(config!.extraHeaders["x-opencode-session"]).toBeUndefined();

    const { calls } = stubFetch(() => chatResponse(analysisPayload));
    await new GatewayAnalysisProvider(config!).analyze({
      hint: "user A camera",
      photoCount: 1,
      images: [sampleImage],
    });
    await new GatewayAnalysisProvider(config!).analyze({
      hint: "user B camera",
      photoCount: 1,
      images: [sampleImage],
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.headers["x-opencode-session"]).toBeUndefined();
    expect(calls[1]!.headers["x-opencode-session"]).toBeUndefined();

    vi.stubEnv("OPENCODE_SESSION_ID", "ses_explicit_operator");
    const explicit = getAiGatewayConfig("opencode");
    expect(explicit?.extraHeaders["x-opencode-session"]).toBe("ses_explicit_operator");
  });

  it("does not send internal condition notes or sensitive inventory fields to the live listing prompt", async () => {
    const item = {
      ...buildSampleItem(cameraSeed, "preview-user", NOW),
      conditionNotes: "INTERNAL-NOTES-MARKER-7c1b",
      costBasisCents: 987654,
      acquisitionSource: "ACQUISITION-MARKER",
      acquisitionDate: "2025-05-05",
      location: "LOCATION-MARKER",
    };
    const { calls } = stubFetch(() => chatResponse(listingPayload));
    const listing = await new GatewayListingProvider(openCodeConfig).generate(item);
    const outbound = calls[0]!.body!;
    expect(outbound).not.toContain("INTERNAL-NOTES-MARKER-7c1b");
    expect(outbound).not.toContain("ACQUISITION-MARKER");
    expect(outbound).not.toContain("LOCATION-MARKER");
    expect(outbound).not.toContain("conditionNotes");
    expect(outbound).not.toContain("costBasisCents");
    expect(outbound).not.toContain("987654");
    expect(listing.description).not.toContain("INTERNAL-NOTES-MARKER-7c1b");
  });

  it("requires explicit shipping measurements for live listing generation instead of demo defaults", async () => {
    const item = {
      ...buildSampleItem(cameraSeed, "preview-user", NOW),
      weightOz: null,
      dimensions: null,
      fragile: false,
      shipping: null,
    };
    const { fn } = stubFetch(() => chatResponse(listingPayload));
    const failure = new GatewayListingProvider(openCodeConfig).generate(item);
    await expect(failure).rejects.toBeInstanceOf(ValidationError);
    await expect(failure).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      status: 400,
    });
    await expect(failure).rejects.toThrow("packed weight and package dimensions");
    expect(fn).not.toHaveBeenCalled();
  });

  it("maps auth, credit, and malformed responses to safe errors without leaking keys", async () => {
    stubFetch(() => ({
      status: 401,
      body: { error: { message: "Invalid API key: oc_sk_test_opencode_secret" } },
    }));
    const authFailure = new GatewayAnalysisProvider(openCodeConfig).analyze({
      hint: "camera",
      photoCount: 1,
      images: [sampleImage],
    });
    await expect(authFailure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(authFailure).rejects.toThrow(
      "OpenCode Console rejected the configured credentials",
    );
    await expect(authFailure).rejects.toThrow("OPENCODE_API_KEY");
    await expect(authFailure).rejects.not.toThrow("oc_sk_test_opencode_secret");

    stubFetch(() => ({ status: 402, body: {} }));
    await expect(
      new GatewayAnalysisProvider(openCodeConfig).analyze({
        hint: "camera",
        photoCount: 1,
        images: [sampleImage],
      }),
    ).rejects.toThrow("insufficient credit");

    stubFetch(() => ({
      status: 200,
      body: { choices: [{ message: { content: "not json" } }] },
    }));
    await expect(
      new GatewayAnalysisProvider(openCodeConfig).analyze({
        hint: "camera",
        photoCount: 1,
        images: [sampleImage],
      }),
    ).rejects.toThrow("malformed JSON");

    stubFetch(() => chatResponse({ title: "", brand: 12 }));
    await expect(
      new GatewayAnalysisProvider(openCodeConfig).analyze({
        hint: "camera",
        photoCount: 1,
        images: [sampleImage],
      }),
    ).rejects.toThrow("did not match the expected format");
  });
});

describe("OpenRouter gateway (production provider)", () => {
  it("uses the OpenRouter base URL, key, and attribution headers with model slugs", async () => {
    const { calls } = stubFetch(() => chatResponse(analysisPayload));
    const provider = new GatewayAnalysisProvider(openRouterConfig);
    const analysis = await provider.analyze({
      hint: "Nikon camera",
      photoCount: 1,
      images: [sampleImage],
    });

    expect(analysis.source).toBe("openrouter");
    expect(analysis.profileId).toBe("openrouter");
    expect(analysis.disclaimer).toContain("OpenRouter");
    expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0]?.headers.authorization).toBe(
      "Bearer sk-or-v1-test-openrouter-secret",
    );
    expect(calls[0]?.headers["http-referer"]).toBe("https://flipkit.example");
    expect(calls[0]?.headers["x-openrouter-title"]).toBe("FlipKit");
    expect(calls[0]?.headers["x-opencode-session"]).toBeUndefined();
    expect(JSON.parse(calls[0]!.body!).model).toBe("openai/gpt-6-luna");
  });

  it("truncates oversized condition descriptions to the listing schema contract", async () => {
    const item = buildSampleItem(cameraSeed, "preview-user", NOW);
    stubFetch(() =>
      chatResponse({ ...listingPayload, conditionDescription: "c".repeat(1200) }),
    );
    const provider = new GatewayListingProvider(openRouterConfig);
    const listing = await provider.generate(item);
    expect(listing.conditionDescription).toHaveLength(1000);
    expect(listingDraftSchema.safeParse(listing).success).toBe(true);
  });

  it("normalizes every listing draft field to the shared listingDraftSchema bounds", async () => {
    const item = {
      ...buildSampleItem(cameraSeed, "preview-user", NOW),
      quantity: 150,
    };
    stubFetch(() =>
      chatResponse({
        ...listingPayload,
        title: "N".repeat(160),
        description: "D".repeat(12000),
        conditionDescription: "C".repeat(1200),
        categoryId: "123456789012345678901234",
        itemSpecifics: [
          { name: "  Brand ", value: " Nikon " },
          { name: "brand", value: "Duplicate" },
          { name: "   ", value: "Dropped" },
          { name: "Model", value: "FG-20" },
        ],
        keywords: ["  Film Camera  ", "film camera", "   ", "k".repeat(60)],
        returns: "   ",
      }),
    );
    const listing = await new GatewayListingProvider(openRouterConfig).generate(item);

    expect(listing.title.length).toBeLessThanOrEqual(80);
    expect(listing.description).toHaveLength(12000);
    expect(listing.conditionDescription).toHaveLength(1000);
    expect(listing.categoryId).toBe("");
    expect(listing.quantity).toBe(99);
    expect(listing.itemSpecifics).toEqual([
      { name: "Brand", value: "Nikon" },
      { name: "Model", value: "FG-20" },
    ]);
    expect(listing.keywords).toEqual(["Film Camera", "k".repeat(60)]);
    expect(listing.returns.length).toBeGreaterThan(0);
    expect(listing.returns.length).toBeLessThanOrEqual(1000);
    expect(listingDraftSchema.safeParse(listing).success).toBe(true);
  });

  it("maps listing response format mismatches to a safe 502 ProviderRequestError", async () => {
    const item = buildSampleItem(cameraSeed, "preview-user", NOW);
    stubFetch(() => chatResponse({ title: "" }));
    const failure = new GatewayListingProvider(openRouterConfig).generate(item);
    await expect(failure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(failure).rejects.toMatchObject({
      code: "PROVIDER_REQUEST_FAILED",
      status: 502,
    });
    await expect(failure).rejects.toThrow("did not match the expected format");
  });

  it("creates OpenRouter listing drafts, truncates titles, and drops non-numeric category IDs", async () => {
    const item = buildSampleItem(cameraSeed, "preview-user", NOW);
    const { calls } = stubFetch(() =>
      chatResponse({ ...listingPayload, categoryId: "cameras-not-a-number" }),
    );
    const provider = new GatewayListingProvider(openRouterConfig);
    const listing = await provider.generate(item);

    expect(provider.id).toBe("openrouter");
    expect(listing.source).toBe("openrouter");
    expect(listing.demo).toBe(false);
    expect(listing.title.length).toBeLessThanOrEqual(80);
    expect(listing.categoryId).toBe("");
    expect(listing.categoryPath).toBe("Cameras & Photo > Film Cameras");
    expect(listing.priceCents).toBe(item.listingPriceCents);
    expect(listing.shippingCostCents).toBe(item.shipping?.recommendedCostCents);
    expect(listing.itemSpecifics).toEqual([
      { name: "Brand", value: "Nikon" },
      { name: "Model", value: "FG-20" },
    ]);
    expect(listing.status).toBe("ready");
    expect(listing.disclaimer).toContain("OpenRouter");

    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    const request = JSON.parse(calls[0]!.body!);
    expect(request.model).toBe("openai/gpt-6-luna");
    expect(request.response_format.json_schema.name).toBe("flipkit_listing_draft");
    expect(request.messages[1].content).toContain("Nikon FG-20");
  });
});
