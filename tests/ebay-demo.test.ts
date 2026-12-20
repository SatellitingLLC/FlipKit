import { describe, expect, it } from "vitest";
import {
  clearDemoEbayStateForUser,
  DemoEbayGateway,
  demoEbayStorageKey,
  type DemoKeyValueStorage,
} from "@/features/ebay/demo-gateway";
import { buildManualEbayEditDraft, patchFromDraft } from "@/features/ebay/edit-draft";

const NOW = new Date("2026-12-18T12:00:00.000Z");

class TestStorage implements DemoKeyValueStorage {
  readonly data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

function gateway(storage = new TestStorage(), userId = "user-a") {
  return {
    storage,
    ebay: new DemoEbayGateway({ storage, now: () => NOW, userId }),
  };
}

describe("demo eBay inventory gateway", () => {
  it("lists imported external listings alongside a FlipKit-created listing and labels everything demo", async () => {
    const { ebay } = gateway();
    const result = await ebay.list();
    expect(result.demo).toBe(true);
    expect(result.source).toBe("demo");
    expect(result.total).toBe(4);
    expect(result.listings).toHaveLength(4);
    expect(result.note).toContain("external listings that were not created in FlipKit");
    const external = result.listings.filter((listing) => listing.origin === "external");
    const flipkit = result.listings.filter((listing) => listing.origin === "flipkit");
    expect(external).toHaveLength(3);
    expect(flipkit).toHaveLength(1);
    expect(external.every((listing) => listing.management === "trading_api")).toBe(true);
    expect(flipkit[0]).toMatchObject({
      sku: "FK-222222",
      management: "inventory_api",
      format: "fixed_price",
      status: "active",
    });
    expect(result.listings.every((listing) => listing.currency === "USD")).toBe(true);
  });

  it("builds an AI refresh draft with before/after changes and FlipKit pricing from demo comps", async () => {
    const { ebay } = gateway();
    const draft = await ebay.aiEdit("204800000102");
    expect(draft.demo).toBe(true);
    expect(draft.source).toBe("demo");
    expect(draft.modelLabel).toBe("Demo refresh writer");
    expect(draft.disclaimer).toContain("Demo refresh");
    expect(draft.summary.length).toBeGreaterThan(20);
    expect(draft.proposed.title.length).toBeLessThanOrEqual(80);
    expect(draft.proposed.title).toContain("Mid-Century Ceramic Table Lamp");
    expect(draft.proposed.description).toContain("CONDITION");
    expect(draft.proposed.description).toContain("SHIPPING");
    expect(draft.proposed.itemSpecifics).toEqual(
      expect.arrayContaining([
        { name: "Style", value: "Mid-Century Modern" },
        { name: "Material", value: "Ceramic, linen" },
      ]),
    );
    expect(draft.pricing).not.toBeNull();
    expect(draft.pricing?.researchSource).toBe("demo");
    expect(draft.pricing?.currentCents).toBe(7200);
    expect(draft.pricing?.recommendedCents).toBeGreaterThan(0);
    expect(draft.proposed.priceCents).toBe(draft.pricing?.suggestedPriceCents);
    const fields = draft.changes.map((change) => change.field);
    expect(fields).toEqual(
      expect.arrayContaining([
        "title",
        "description",
        "conditionDescription",
        "itemSpecifics",
        "price",
      ]),
    );
    expect(
      draft.changes.every(
        (change) => change.before !== change.after || change.field === "keywords",
      ),
    ).toBe(true);
    expect(
      draft.changes.find((change) => change.field === "description")?.before,
    ).toContain("mid century lamp works good");
  });

  it("applies the condition multiplier for an as-is parts listing and keeps auction prices unchanged", async () => {
    const { ebay } = gateway();
    const draft = await ebay.aiEdit("204800000103");
    expect(draft.pricing?.conditionMultiplier).toBe(0.45);
    expect(draft.proposed.priceCents).toBeLessThan(11900);
    expect(draft.proposed.title).toContain("As-Is");
  });

  it("persists revisions for external listings and updates the active list", async () => {
    const shared = new TestStorage();
    const first = gateway(shared);
    const detail = await first.ebay.get("204800000101");
    expect(detail.origin).toBe("external");
    expect(detail.description).toContain("No returns");
    const updated = await first.ebay.revise("204800000101", {
      title: "Vintage Levi's 501 Denim Jeans — 34x32",
      priceCents: 5250,
      description: "Fresh structured description.",
      conditionDescription: "Good pre-owned condition.",
      itemSpecifics: [
        { name: "Brand", value: "Levi's" },
        { name: "Model", value: "501" },
        { name: "Size", value: "34" },
      ],
    });
    expect(updated).toMatchObject({
      title: "Vintage Levi's 501 Denim Jeans — 34x32",
      priceCents: 5250,
      description: "Fresh structured description.",
      conditionDescription: "Good pre-owned condition.",
      origin: "external",
    });
    expect(updated.itemSpecifics).toHaveLength(3);

    // New gateway instance using the same storage proves persistence.
    const reopened = gateway(shared);
    const list = await reopened.ebay.list();
    const revised = list.listings.find((listing) => listing.id === "204800000101");
    expect(revised?.title).toBe("Vintage Levi's 501 Denim Jeans — 34x32");
    expect(revised?.priceCents).toBe(5250);
    expect((await reopened.ebay.get("204800000101")).itemSpecifics[1]).toEqual({
      name: "Model",
      value: "501",
    });
  });

  it("rejects invalid demo patches before mutating state", async () => {
    const { ebay } = gateway();
    await expect(ebay.revise("204800000102", { title: "x".repeat(81) })).rejects.toThrow(
      "80 characters",
    );
    await expect(ebay.revise("204800000102", { priceCents: 0 })).rejects.toThrow(
      "greater than $0",
    );
    expect((await ebay.get("204800000102")).title).toBe(
      "Mid Century Ceramic Table Lamp Working",
    );
    await expect(ebay.revise("missing-listing", { title: "Nope" })).rejects.toThrow(
      "not found",
    );
  });

  it("ends a demo listing with a clearly labeled result and keeps it ended after reload", async () => {
    const shared = new TestStorage();
    const { ebay } = gateway(shared);
    const result = await ebay.end("204800000102");
    expect(result).toMatchObject({ listingId: "204800000102", demo: true });
    expect(result.message).toContain("Demo only");
    await expect(ebay.get("204800000102")).rejects.toThrow("ended");
    const list = await ebay.list();
    expect(list.total).toBe(3);
    expect(list.listings.some((listing) => listing.id === "204800000102")).toBe(false);
    await expect(ebay.aiEdit("204800000102")).rejects.toThrow("ended");

    const reopened = gateway(shared);
    expect((await reopened.ebay.list()).total).toBe(3);
  });

  it("restores ended and revised demo listings when the local workspace resets", async () => {
    const shared = new TestStorage();
    const { ebay } = gateway(shared);
    await ebay.end("204800000102");
    await ebay.revise("204800000101", { title: "Changed title" });
    expect((await ebay.list()).listings).toHaveLength(3);
    expect((await ebay.get("204800000101")).title).toBe("Changed title");

    ebay.reset();
    const reopened = gateway(shared);
    const list = await reopened.ebay.list();
    expect(list.listings).toHaveLength(4);
    expect((await reopened.ebay.get("204800000101")).title).toBe(
      "Vintage Levis 501 Denim Jeans 34x32",
    );
    expect((await reopened.ebay.get("204800000102")).title).toBe(
      "Mid Century Ceramic Table Lamp Working",
    );
  });

  it("isolates demo state between two users with opaque non-PII storage keys", async () => {
    const shared = new TestStorage();
    const userA = gateway(shared, "user-a@example.com");
    const userB = gateway(shared, "user-b@example.com");
    const keyA = demoEbayStorageKey("user-a@example.com");
    const keyB = demoEbayStorageKey("user-b@example.com");
    expect(keyA).not.toBe(keyB);
    expect(keyA).not.toContain("user-a");
    expect(keyA).not.toContain("example.com");
    expect(keyB).not.toContain("user-b");

    await userA.ebay.end("204800000102");
    await userA.ebay.revise("204800000101", { title: "User A changed" });
    expect((await userA.ebay.list()).listings).toHaveLength(3);

    expect((await userB.ebay.list()).listings).toHaveLength(4);
    expect((await userB.ebay.get("204800000101")).title).toBe(
      "Vintage Levis 501 Denim Jeans 34x32",
    );
    expect((await userB.ebay.get("204800000102")).title).toContain("Lamp");

    userA.ebay.reset();
    expect((await userA.ebay.list()).listings).toHaveLength(4);
    await userB.ebay.revise("204800000101", { title: "User B changed" });
    clearDemoEbayStateForUser("user-b@example.com", shared);
    expect((await userB.ebay.get("204800000101")).title).toBe(
      "Vintage Levis 501 Denim Jeans 34x32",
    );
  });

  it("clears only the signing-out user's demo state and removes legacy shared keys", async () => {
    const shared = new TestStorage();
    shared.setItem("flipkit-demo-ebay-v2", JSON.stringify({ overrides: {}, ended: [] }));
    const userA = gateway(shared, "user-a");
    const userB = gateway(shared, "user-b");
    await userA.ebay.revise("204800000101", { title: "A title" });
    await userB.ebay.revise("204800000101", { title: "B title" });

    clearDemoEbayStateForUser("user-a", shared);
    expect(shared.getItem("flipkit-demo-ebay-v2")).toBeNull();
    expect((await userA.ebay.get("204800000101")).title).toBe(
      "Vintage Levis 501 Denim Jeans 34x32",
    );
    expect((await userB.ebay.get("204800000101")).title).toBe("B title");
  });

  it("produces minimal patches from reviewed manual/AI drafts", async () => {
    const { ebay } = gateway();
    const detail = await ebay.get("204800000201");
    const manual = buildManualEbayEditDraft(detail, NOW);
    expect(manual.source).toBe("manual");
    expect(manual.demo).toBe(false);
    expect(manual.changes).toEqual([]);
    expect(manual.pricing).toBeNull();
    const unchanged = patchFromDraft(detail, manual, {
      title: manual.proposed.title,
      priceCents: manual.proposed.priceCents,
      description: manual.proposed.description,
      conditionDescription: manual.proposed.conditionDescription,
    });
    expect(unchanged).toEqual({});

    const ai = await ebay.aiEdit("204800000201");
    const patch = patchFromDraft(detail, ai, {
      title: `${ai.proposed.title} `.slice(0, 80),
      priceCents: ai.proposed.priceCents,
      description: ai.proposed.description,
      conditionDescription: ai.proposed.conditionDescription,
    });
    expect(patch.title).toBe(ai.proposed.title);
    expect(patch.description).toBe(ai.proposed.description);
    expect(patch.itemSpecifics).toEqual(ai.proposed.itemSpecifics);
    if (ai.proposed.priceCents === detail.priceCents) {
      expect(patch.priceCents).toBeUndefined();
    } else {
      expect(patch.priceCents).toBe(ai.proposed.priceCents);
    }

    // Auction price edits are ignored by patchFromDraft.
    const auction = { ...detail, format: "auction" as const };
    const auctionDraft = { ...ai, proposed: { ...ai.proposed, priceCents: 999 } };
    const auctionPatch = patchFromDraft(auction, auctionDraft, {
      title: auction.title,
      priceCents: 99999,
      description: auction.description,
      conditionDescription: auction.conditionDescription ?? "",
    });
    expect(auctionPatch.priceCents).toBeUndefined();
  });
});
