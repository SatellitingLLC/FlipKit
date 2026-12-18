import { buildDemoResearch } from "@/features/research/demo-provider";
import { calculatePricing } from "@/features/research/pricing";
import { createDemoEbaySeeds, applyDemoListingPatch } from "./demo-data";
import {
  assembleEbayEditDraft,
  buildGenericRevisionProposal,
  conditionGradeFromEbayText,
  draftPricingFromRecommendation,
} from "./edit-draft";
import type {
  EbayEndResult,
  EbayInventoryGateway,
  EbayListingAiEditDraft,
  EbayListingDetail,
  EbayListingPatch,
  EbayListingsResult,
  EbayListingSummary,
} from "./types";

export interface DemoKeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

class MemoryStorage implements DemoKeyValueStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

function defaultStorage(): DemoKeyValueStorage {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {
    // Storage can be blocked in private browsing; fall back to in-memory demo state.
  }
  return new MemoryStorage();
}

type DemoState = {
  overrides: Record<string, EbayListingPatch>;
  ended: string[];
};

const STATE_KEY = "flipkit-demo-ebay-v2";

export function toListingSummary(detail: EbayListingDetail): EbayListingSummary {
  const {
    description: _description,
    condition: _condition,
    conditionId: _conditionId,
    conditionDescription: _conditionDescription,
    itemSpecifics: _itemSpecifics,
    imageUrls: _imageUrls,
    categoryPath: _categoryPath,
    hasVariations: _hasVariations,
    ...summary
  } = detail;
  return summary;
}

/**
 * Local-development marketplace. It simulates an eBay seller account (including
 * listings that were not created in FlipKit) and persists edits/ended listings in
 * localStorage. Everything here is clearly labeled demo data in the UI.
 */
export class DemoEbayGateway implements EbayInventoryGateway {
  readonly mode = "demo" as const;
  private readonly storage: DemoKeyValueStorage;
  private readonly now: () => Date;
  private readonly stateKey: string;

  constructor(options?: {
    storage?: DemoKeyValueStorage;
    now?: () => Date;
    stateKey?: string;
  }) {
    this.storage = options?.storage ?? defaultStorage();
    this.now = options?.now ?? (() => new Date());
    this.stateKey = options?.stateKey ?? STATE_KEY;
  }

  private seeds() {
    return createDemoEbaySeeds(this.now());
  }

  private loadState(): DemoState {
    try {
      const raw = this.storage.getItem(this.stateKey);
      if (!raw) return { overrides: {}, ended: [] };
      const parsed = JSON.parse(raw) as Partial<DemoState>;
      return {
        overrides:
          parsed.overrides && typeof parsed.overrides === "object"
            ? parsed.overrides
            : {},
        ended: Array.isArray(parsed.ended) ? parsed.ended : [],
      };
    } catch {
      return { overrides: {}, ended: [] };
    }
  }

  private saveState(state: DemoState) {
    try {
      this.storage.setItem(this.stateKey, JSON.stringify(state));
    } catch {
      // If storage is unavailable, changes remain in the seed set for this page only.
    }
  }

  private detailFor(listingId: string, state: DemoState): EbayListingDetail | null {
    const seed = this.seeds().find((entry) => entry.detail.id === listingId);
    if (!seed) return null;
    const override = state.overrides[listingId];
    return override ? applyDemoListingPatch(seed.detail, override) : seed.detail;
  }

  async list(): Promise<EbayListingsResult> {
    const state = this.loadState();
    const listings = this.seeds()
      .filter((seed) => !state.ended.includes(seed.detail.id))
      .map((seed) => {
        const override = state.overrides[seed.detail.id];
        return toListingSummary(
          override ? applyDemoListingPatch(seed.detail, override) : seed.detail,
        );
      });
    return {
      listings,
      total: listings.length,
      source: "demo",
      demo: true,
      fetchedAt: this.now().toISOString(),
      note: "Demo eBay seller account — includes external listings that were not created in FlipKit. Connect eBay in connected mode to see your real active listings.",
    };
  }

  async get(listingId: string): Promise<EbayListingDetail> {
    const state = this.loadState();
    if (state.ended.includes(listingId)) throw new Error("This demo listing has ended.");
    const detail = this.detailFor(listingId, state);
    if (!detail) throw new Error("Demo listing not found.");
    return detail;
  }

  async revise(listingId: string, patch: EbayListingPatch): Promise<EbayListingDetail> {
    const state = this.loadState();
    if (state.ended.includes(listingId)) throw new Error("This demo listing has ended.");
    const current = this.detailFor(listingId, state);
    if (!current) throw new Error("Demo listing not found.");
    const updated = applyDemoListingPatch(current, patch);
    state.overrides[listingId] = {
      ...state.overrides[listingId],
      ...patch,
    };
    this.saveState(state);
    return updated;
  }

  async end(listingId: string): Promise<EbayEndResult> {
    const state = this.loadState();
    if (!state.ended.includes(listingId)) {
      const current = this.detailFor(listingId, state);
      if (!current) throw new Error("Demo listing not found.");
      state.ended.push(listingId);
      this.saveState(state);
    }
    return {
      listingId,
      endedAt: this.now().toISOString(),
      demo: true,
      message: "Demo only — the simulated listing was ended. Nothing was sent to eBay.",
    };
  }

  /** Restores the demo seller account to its initial seed listings. */
  reset(): void {
    try {
      this.storage.removeItem(this.stateKey);
    } catch {
      // Nothing else to clear when storage is unavailable.
    }
  }

  async aiEdit(listingId: string): Promise<EbayListingAiEditDraft> {
    const listing = await this.get(listingId);
    const now = this.now();
    const grade = conditionGradeFromEbayText(
      `${listing.condition ?? ""} ${listing.conditionDescription ?? ""}`,
    );
    const research = buildDemoResearch(
      {
        query: listing.title,
        category: listing.categoryPath ?? "",
        conditionGrade: grade,
      },
      now,
    );
    const pricing = calculatePricing({
      research,
      conditionGrade: grade,
      costBasisCents: 0,
      now,
    });
    const seed = this.seeds().find((entry) => entry.detail.id === listingId);
    const draftPricing = draftPricingFromRecommendation(listing, research, pricing);
    const proposal =
      seed?.suggestion ?? buildGenericRevisionProposal(listing, draftPricing);
    return assembleEbayEditDraft({
      listing,
      proposal,
      research,
      pricing,
      source: "demo",
      demo: true,
      modelLabel: "Demo refresh writer",
      generatedAt: now,
      disclaimer:
        "Demo refresh — deterministic copy and synthetic demo comps. Nothing here was generated by a live AI model or real eBay data. Review before applying.",
    });
  }
}
