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

const LEGACY_STATE_KEY = "flipkit-demo-ebay-v2";
const FALLBACK_STATE_KEY = "flipkit-demo-ebay-v3:anonymous";

function opaqueHash(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Builds a collision-resistant, non-reversible storage key that never contains the raw user id. */
export function demoEbayStorageKey(userId: string): string {
  const normalized = userId.trim();
  const digest = [
    opaqueHash(normalized, 0x811c9dc5),
    opaqueHash(`${normalized}\u0000a`, 0x9e3779b9),
    opaqueHash(`${normalized}\u0001b`, 0x85ebca6b),
    opaqueHash(`${normalized}\u0002c`, 0xc2b2ae35),
  ].join("");
  return `flipkit-demo-ebay-v3:${digest}`;
}

/** Clears demo marketplace state for a user on sign-out or account erasure. */
export function clearDemoEbayStateForUser(
  userId: string,
  storage: DemoKeyValueStorage = defaultStorage(),
): void {
  try {
    storage.removeItem(demoEbayStorageKey(userId));
    storage.removeItem(LEGACY_STATE_KEY);
  } catch {
    // Nothing else to clear when storage is unavailable.
  }
}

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
 * Demo marketplace for deployed preview/testing only. It simulates an eBay seller
 * account (including listings not created in FlipKit) and persists edits/ended
 * listings in browser storage scoped to an opaque user id. Everything here is
 * clearly labeled demo data in the UI and never contacts eBay.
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
    userId?: string;
  }) {
    const scoped = Boolean(options?.stateKey || options?.userId?.trim());
    this.storage = options?.storage ?? (scoped ? defaultStorage() : new MemoryStorage());
    this.now = options?.now ?? (() => new Date());
    // Without an explicit user scope, keep state in memory only so two browser users
    // can never share persisted demo data.
    this.stateKey =
      options?.stateKey ??
      (options?.userId?.trim() ? demoEbayStorageKey(options.userId) : FALLBACK_STATE_KEY);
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
      note: "Demo eBay seller account — includes external listings that were not created in FlipKit. Disable demo marketplace mode and configure live eBay credentials to see real active listings.",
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
