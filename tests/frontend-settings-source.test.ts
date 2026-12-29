import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const settings = fs.readFileSync(
  path.join(root, "src/app/(app)/settings/page.tsx"),
  "utf8",
);

describe("settings privacy UI contract", () => {
  it("removes retired shipping/offer profile fields", () => {
    expect(settings).not.toContain("originZip");
    expect(settings).not.toContain("handlingTimeDays");
    expect(settings).not.toContain("acceptOffers");
    expect(settings).toContain('label="Your name"');
    expect(settings).toContain('label="Store name"');
  });

  it("wires account export and confirmed account erasure to Platform routes", () => {
    expect(settings).toContain('fetch("/api/account/export"');
    expect(settings).toContain('fetch("/api/account"');
    expect(settings).toContain('method: "DELETE"');
    expect(settings).toContain('JSON.stringify({ confirmation: "DELETE" })');
    expect(settings).toContain('deleteConfirm !== "DELETE"');
    expect(settings).toContain('data-testid="export-account-data"');
    expect(settings).toContain('data-testid="delete-account-confirm"');
  });

  it("removes demo eBay cleanup wiring", () => {
    expect(settings).not.toContain("clearDemoEbayStateForUser");
    expect(settings).not.toContain("clear-demo-state");
    expect(
      fs.existsSync(path.join(root, "src/features/settings/clear-demo-state.ts")),
    ).toBe(false);
  });

  it("discloses third-party AI and eBay processing", () => {
    const normalized = settings.replace(/\s+/g, " ");
    expect(normalized).toContain("Third-party processing");
    expect(normalized).toContain("AI analysis sends item photos and notes");
    expect(normalized).toContain("sends listing details and photos to eBay");
  });

  it("renders the in-app eBay connection card in an anchored Settings section", () => {
    expect(settings).toContain(
      'import { EbayConnectionCard } from "@/features/ebay/components/ebay-connection-card";',
    );
    expect(settings).toContain('<section id="ebay"');
    expect(settings).toContain("<EbayConnectionCard />");
  });
});
