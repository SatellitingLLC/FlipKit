import { afterEach, describe, expect, it, vi } from "vitest";
import { createDemoEbaySeeds } from "@/features/ebay/demo-data";
import { draftPricingFromRecommendation } from "@/features/ebay/edit-draft";
import type {
  ListingRevisionInput,
  ListingRevisionProvider,
  ListingRevisionProposal,
} from "@/features/ebay/types";
import type { AiGatewayConfig } from "@/lib/config/server";
import { ProviderRequestError } from "@/lib/errors";
import { ebayAiEditDraftSchema } from "@/lib/schemas";
import {
  buildDemoResearch,
  demoResearchProvider,
} from "@/features/research/demo-provider";
import { calculatePricing } from "@/features/research/pricing";
import type { MarketResearch, MarketResearchProvider } from "@/features/research/types";
import { generateEbayListingEditDraft } from "@/server/ebay/ai-edit-service";
import {
  DemoListingRevisionProvider,
  GatewayListingRevisionProvider,
} from "@/server/ebay/revision-provider";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const seeds = createDemoEbaySeeds(NOW);
const lamp = seeds.find((seed) => seed.detail.id === "204800000102")!.detail;
const usdResearch = buildDemoResearch(
  { query: lamp.title, category: lamp.categoryPath ?? "", conditionGrade: "good" },
  NOW,
);

function fakeResearchProvider(result: MarketResearch): MarketResearchProvider {
  return {
    id: "ebay_browse",
    label: "eBay Browse API",
    demo: false,
    research: vi.fn(async () => result),
  };
}

const proposal: ListingRevisionProposal = {
  title: "Mid-Century Ceramic Table Lamp with Linen Shade — Working, Tested",
  description:
    "Warm ceramic table lamp with linen shade.\n\nCONDITION\nWorking with a small chip on the rear base.\n\nDETAILS\nCeramic base, linen shade.\n\nSHIPPING\nDouble-boxed with tracking.\n\nRETURNS\n30-day returns.",
  conditionDescription: "Working; small glaze chip on the back of the base.",
  itemSpecifics: [
    { name: "Type", value: "Table lamp" },
    { name: "Style", value: "Mid-century modern" },
    { name: "Material", value: "Ceramic, linen" },
    { name: "Type", value: "Duplicate should be dropped" },
  ],
  keywords: ["mid century lamp", "ceramic lamp", "mid century lamp"],
  summary: "Clarified condition and added structured details.",
};

function fakeRevisionProvider(
  overrides: Partial<ListingRevisionProvider> = {},
): ListingRevisionProvider {
  return {
    id: "opencode",
    label: "OpenCode Console listing refresh",
    demo: false,
    revise: vi.fn(async () => proposal),
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AI listing refresh service", () => {
  it("combines provider copy, FlipKit pricing formula, before/after changes, and source metadata", async () => {
    const revision = fakeRevisionProvider();
    const draft = await generateEbayListingEditDraft({
      listing: lamp,
      revision,
      research: demoResearchProvider,
      now: NOW,
    });

    expect(revision.revise).toHaveBeenCalledTimes(1);
    const passed = (revision.revise as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as ListingRevisionInput;
    expect(passed.pricing?.researchSource).toBe("demo");
    expect(passed.pricing?.recommendedCents).toBeGreaterThan(0);
    expect(passed.listing.id).toBe(lamp.id);

    expect(draft).toMatchObject({
      listingId: lamp.id,
      source: "opencode",
      demo: false,
      modelLabel: "OpenCode Console listing refresh",
      generatedAt: NOW.toISOString(),
      warnings: [],
    });
    expect(draft.disclaimer).toContain("applying revises your live eBay listing");
    expect(draft.summary).toBe("Clarified condition and added structured details.");
    expect(draft.pricing).toMatchObject({
      currentCents: 7200,
      researchSource: "demo",
      suggestedPriceCents: draft.proposed.priceCents,
    });
    expect(draft.proposed.priceCents).toBe(draft.pricing?.recommendedCents);
    expect(draft.proposed.itemSpecifics).toEqual([
      { name: "Type", value: "Table lamp" },
      { name: "Style", value: "Mid-century modern" },
      { name: "Material", value: "Ceramic, linen" },
    ]);
    expect(draft.changes.map((change) => change.field)).toEqual(
      expect.arrayContaining([
        "title",
        "description",
        "conditionDescription",
        "itemSpecifics",
        "price",
        "keywords",
      ]),
    );
    expect(draft.current.priceCents).toBe(7200);
    expect(draft.proposed.title.length).toBeLessThanOrEqual(80);
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("keeps the current price and records a warning when market research is unavailable", async () => {
    const failingResearch = {
      id: "ebay_browse",
      label: "eBay Browse API",
      demo: false,
      research: vi.fn(async () => {
        throw new Error("eBay research credentials missing");
      }),
    };
    const draft = await generateEbayListingEditDraft({
      listing: lamp,
      revision: fakeRevisionProvider(),
      research: failingResearch,
      now: NOW,
    });
    expect(draft.pricing).toBeNull();
    expect(draft.proposed.priceCents).toBe(7200);
    expect(draft.warnings.join(" ")).toContain("eBay research credentials missing");
    expect(draft.changes.some((change) => change.field === "price")).toBe(false);
    expect(draft.source).toBe("opencode");
  });

  it("skips USD formula pricing and keeps the current price for a non-USD listing", async () => {
    const gbpListing = { ...lamp, currency: "GBP", priceCents: 18500 };
    const revision = fakeRevisionProvider();
    const draft = await generateEbayListingEditDraft({
      listing: gbpListing,
      revision,
      research: demoResearchProvider,
      now: NOW,
    });
    expect(draft.pricing).toBeNull();
    expect(draft.current.priceCents).toBe(18500);
    expect(draft.proposed.priceCents).toBe(18500);
    expect(draft.changes.some((change) => change.field === "price")).toBe(false);
    const warning = draft.warnings.join(" ");
    expect(warning).toContain("GBP");
    expect(warning).toContain("only supports USD");
    expect(warning).toContain("current price was kept");
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
    const passed = (revision.revise as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as ListingRevisionInput;
    expect(passed.pricing).toBeNull();
  });

  it("skips formula pricing when research currency is not USD", async () => {
    const cadResearch = { ...usdResearch, currency: "CAD" } as unknown as MarketResearch;
    const revision = fakeRevisionProvider();
    const draft = await generateEbayListingEditDraft({
      listing: lamp,
      revision,
      research: fakeResearchProvider(cadResearch),
      now: NOW,
    });
    expect(draft.pricing).toBeNull();
    expect(draft.proposed.priceCents).toBe(lamp.priceCents);
    expect(draft.changes.some((change) => change.field === "price")).toBe(false);
    const warning = draft.warnings.join(" ");
    expect(warning).toContain("CAD");
    expect(warning).toContain("only supports USD");
    expect(warning).toContain("current price was kept");
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
    const passed = (revision.revise as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as ListingRevisionInput;
    expect(passed.pricing).toBeNull();
  });

  it("skips formula pricing when research includes non-USD comparables", async () => {
    const mixedResearch = {
      ...usdResearch,
      comps: [
        { ...usdResearch.comps[0]!, currency: "EUR" },
        ...usdResearch.comps.slice(1),
      ],
    } as unknown as MarketResearch;
    const revision = fakeRevisionProvider();
    const draft = await generateEbayListingEditDraft({
      listing: lamp,
      revision,
      research: fakeResearchProvider(mixedResearch),
      now: NOW,
    });
    expect(draft.pricing).toBeNull();
    expect(draft.proposed.priceCents).toBe(lamp.priceCents);
    expect(draft.changes.some((change) => change.field === "price")).toBe(false);
    const warning = draft.warnings.join(" ");
    expect(warning).toContain("non-USD comparables");
    expect(warning).toContain("EUR");
    expect(warning).toContain("current price was kept");
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("keeps the current price instead of the 999-cent placeholder when research returns no comps", async () => {
    const highPricedListing = {
      ...lamp,
      priceCents: 129900,
      format: "fixed_price" as const,
    };
    const emptyResearch: MarketResearch = {
      ...usdResearch,
      comps: [],
      stats: {
        count: 0,
        lowCents: 0,
        medianCents: 0,
        highCents: 0,
        averageCents: 0,
        averageDaysToSell: null,
        sellThroughRate: null,
      },
    };
    const revision = fakeRevisionProvider();
    const draft = await generateEbayListingEditDraft({
      listing: highPricedListing,
      revision,
      research: fakeResearchProvider(emptyResearch),
      now: NOW,
    });
    expect(draft.pricing).toBeNull();
    expect(draft.current.priceCents).toBe(129900);
    expect(draft.proposed.priceCents).toBe(129900);
    expect(draft.changes.some((change) => change.field === "price")).toBe(false);
    const warning = draft.warnings.join(" ");
    expect(warning).toContain("market research was unavailable");
    expect(warning).toContain("current price was kept");
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
    const passed = (revision.revise as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as ListingRevisionInput;
    expect(passed.pricing).toBeNull();
  });

  it("treats research with unusable stats as unavailable and keeps the current price", async () => {
    const highPricedListing = {
      ...lamp,
      priceCents: 129900,
      format: "fixed_price" as const,
    };
    const unusableStatsResearch: MarketResearch = {
      ...usdResearch,
      stats: { ...usdResearch.stats, count: 6, medianCents: 0 },
    };
    const revision = fakeRevisionProvider();
    const draft = await generateEbayListingEditDraft({
      listing: highPricedListing,
      revision,
      research: fakeResearchProvider(unusableStatsResearch),
      now: NOW,
    });
    expect(draft.pricing).toBeNull();
    expect(draft.proposed.priceCents).toBe(129900);
    expect(draft.changes.some((change) => change.field === "price")).toBe(false);
    const warning = draft.warnings.join(" ");
    expect(warning).toContain("market research was unavailable");
    expect(warning).toContain("comparable statistics were empty or unusable");
    expect(warning).toContain("current price was kept");
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("treats research without usable USD comparables as unavailable and keeps the current price", async () => {
    const highPricedListing = {
      ...lamp,
      priceCents: 129900,
      format: "fixed_price" as const,
    };
    const zeroPriceCompsResearch: MarketResearch = {
      ...usdResearch,
      comps: [{ ...usdResearch.comps[0]!, priceCents: 0 }],
    };
    const revision = fakeRevisionProvider();
    const draft = await generateEbayListingEditDraft({
      listing: highPricedListing,
      revision,
      research: fakeResearchProvider(zeroPriceCompsResearch),
      now: NOW,
    });
    expect(draft.pricing).toBeNull();
    expect(draft.proposed.priceCents).toBe(129900);
    expect(draft.changes.some((change) => change.field === "price")).toBe(false);
    const warning = draft.warnings.join(" ");
    expect(warning).toContain("market research was unavailable");
    expect(warning).toContain("no usable USD comparable listings were returned");
    expect(warning).toContain("current price was kept");
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
  });

  it("marks demo-mode revisions clearly and never mislabels them as live AI", async () => {
    const draft = await generateEbayListingEditDraft({
      listing: lamp,
      revision: new DemoListingRevisionProvider(),
      research: demoResearchProvider,
      now: NOW,
    });
    expect(draft).toMatchObject({
      source: "demo",
      demo: true,
      modelLabel: "Demo refresh writer",
    });
    expect(draft.disclaimer).toContain("No live AI model was called");
    expect(draft.proposed.description).toContain("CONDITION");
    expect(draft.pricing?.researchSource).toBe("demo");
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
  });
});

describe("GatewayListingRevisionProvider (OpenRouter production route)", () => {
  const config: AiGatewayConfig = {
    provider: "openrouter",
    label: "OpenRouter",
    keyEnvVar: "OPENROUTER_API_KEY",
    apiKey: "sk-or-v1-test-refresh-secret",
    baseUrl: "https://openrouter.ai/api/v1",
    visionModel: "openai/gpt-6-luna",
    textModel: "openai/gpt-6-luna",
    extraHeaders: { "X-OpenRouter-Title": "FlipKit" },
    role: "production",
  };

  it("requests structured JSON with the listing + pricing context and normalizes the response", async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: string }> =
      [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers: Record<string, string> = {};
        new Headers(init?.headers).forEach((value, key) => {
          headers[key.toLowerCase()] = value;
        });
        calls.push({
          url: String(input),
          headers,
          body: typeof init?.body === "string" ? init.body : "",
        });
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    ...proposal,
                    title: `Mid-Century Ceramic Table Lamp ${"with linen shade and extras ".repeat(3)}`,
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );

    const research = buildDemoResearch(
      { query: lamp.title, category: lamp.categoryPath ?? "", conditionGrade: "good" },
      NOW,
    );
    const pricing = calculatePricing({
      research,
      conditionGrade: "good",
      costBasisCents: 0,
      now: NOW,
    });
    const provider = new GatewayListingRevisionProvider(config);
    expect(provider).toMatchObject({
      id: "openrouter",
      demo: false,
      label: "OpenRouter listing refresh",
    });
    const result = await provider.revise({
      listing: lamp,
      pricing: draftPricingFromRecommendation(lamp, research, pricing),
    });
    expect(result.title.length).toBeLessThanOrEqual(80);
    expect(result.itemSpecifics).toEqual([
      { name: "Type", value: "Table lamp" },
      { name: "Style", value: "Mid-century modern" },
      { name: "Material", value: "Ceramic, linen" },
    ]);
    expect(result.keywords).toEqual(["mid century lamp", "ceramic lamp"]);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(calls[0]!.headers.authorization).toBe("Bearer sk-or-v1-test-refresh-secret");
    const request = JSON.parse(calls[0]!.body);
    expect(request.model).toBe("openai/gpt-6-luna");
    expect(request.response_format.json_schema.name).toBe("flipkit_ebay_listing_refresh");
    expect(request.response_format.json_schema.strict).toBe(true);
    expect(request.messages[1].content).toContain(
      "Mid Century Ceramic Table Lamp Working",
    );
    expect(request.messages[1].content).toContain("formulaSuggestedPrice");
    expect(request.messages[1].content).toContain("Do not contradict it");
  });

  it("normalizes oversized refresh proposals to the shared edit-draft bounds", async () => {
    const oversized = {
      ...proposal,
      title: `Mid-Century Ceramic Table Lamp ${"with linen shade and extras ".repeat(3)}`,
      description: "D".repeat(12000),
      conditionDescription: "C".repeat(1400),
      itemSpecifics: [
        { name: "N".repeat(80), value: "V".repeat(350) },
        { name: "n".repeat(80), value: "Duplicate after truncation" },
        { name: "   ", value: "Dropped" },
        { name: "Brand", value: "  Nikon  " },
      ],
      keywords: [
        "K".repeat(80),
        "k".repeat(80),
        "  lamp  ",
        "   ",
        ...Array.from({ length: 16 }, (_, index) => `keyword-${index}`),
      ],
      summary: "  Clarified condition.  ",
    };
    const calls: Array<{ url: string; body: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({
          url: String(input),
          body: typeof init?.body === "string" ? init.body : "",
        });
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(oversized) } }],
          }),
          { status: 200 },
        );
      }),
    );

    const provider = new GatewayListingRevisionProvider(config);
    const result = await provider.revise({ listing: lamp, pricing: null });
    expect(calls).toHaveLength(1);
    expect(result.title.length).toBeLessThanOrEqual(80);
    expect(result.description).toHaveLength(12000);
    expect(result.conditionDescription).toHaveLength(1000);
    expect(result.itemSpecifics).toEqual([
      { name: "N".repeat(65), value: "V".repeat(300) },
      { name: "Brand", value: "Nikon" },
    ]);
    expect(result.keywords).toHaveLength(18);
    expect(result.keywords[0]).toBe("K".repeat(60));
    expect(result.keywords).toContain("lamp");
    expect(result.keywords.every((keyword) => keyword.length <= 60)).toBe(true);
    expect(result.summary).toBe("Clarified condition.");

    const draft = await generateEbayListingEditDraft({
      listing: lamp,
      revision: {
        id: provider.id,
        label: provider.label,
        demo: provider.demo,
        revise: async () => result,
      },
      research: null,
      now: NOW,
    });
    expect(ebayAiEditDraftSchema.safeParse(draft).success).toBe(true);
    expect(draft.proposed.title.length).toBeLessThanOrEqual(80);
    expect(draft.proposed.conditionDescription).toHaveLength(1000);
  });

  it("rejects whitespace-only refresh content instead of returning empty copy", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({ ...proposal, summary: "   " }),
                  },
                },
              ],
            }),
            { status: 200 },
          ),
      ),
    );
    const provider = new GatewayListingRevisionProvider(config);
    const failure = provider.revise({ listing: lamp, pricing: null });
    await expect(failure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(failure).rejects.toMatchObject({
      code: "PROVIDER_REQUEST_FAILED",
      status: 502,
    });
    await expect(failure).rejects.toThrow("did not match the expected format");
  });

  it("rejects schema-invalid model output with a safe 502 ProviderRequestError", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: JSON.stringify({ title: "" }) } }],
            }),
            { status: 200 },
          ),
      ),
    );
    const provider = new GatewayListingRevisionProvider(config);
    const failure = provider.revise({ listing: lamp, pricing: null });
    await expect(failure).rejects.toBeInstanceOf(ProviderRequestError);
    await expect(failure).rejects.toMatchObject({
      code: "PROVIDER_REQUEST_FAILED",
      status: 502,
    });
    await expect(failure).rejects.toThrow("did not match the expected format");
  });
});
