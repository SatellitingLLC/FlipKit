import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { EbayListingSummary } from "@/features/ebay/types";
import { EbayListingCard } from "@/features/ebay/components/ebay-workspace";

const listing: EbayListingSummary = {
  id: "204800000101",
  title: "Nikon FG-20 35mm Film Camera",
  priceCents: 18599,
  currency: "USD",
  quantity: 1,
  quantityAvailable: 1,
  quantitySold: 0,
  imageUrl: null,
  listingUrl: "https://www.ebay.com/itm/204800000101",
  format: "fixed_price",
  startTime: null,
  endTime: null,
  timeLeft: null,
  sku: "FK-11111111111111111111111111111111",
  origin: "flipkit",
  management: "inventory_api",
  status: "active",
  categoryId: "15230",
  categoryName: "Film Cameras",
  watchCount: 2,
};

function readOwnedComponent(name: string): string {
  return fs.readFileSync(
    path.resolve(import.meta.dirname, "../src/features/ebay/components", name),
    "utf8",
  );
}

describe("eBay listing card accessibility", () => {
  it("renders a valid article with an action button whose accessible name includes key details", () => {
    const html = renderToStaticMarkup(
      React.createElement(EbayListingCard, {
        listing,
        onOpen: () => undefined,
      }),
    );
    expect(html).toContain("<article");
    expect(html).toContain("<h3");
    expect(html.indexOf("<h3")).toBeLessThan(html.indexOf("<button"));
    expect(html).not.toMatch(/<button[^>]*>\s*<div/);
    expect(html).toContain("Open eBay listing:");
    expect(html).toContain("Nikon FG-20 35mm Film Camera");
    expect(html).toContain("$185.99");
    expect(html).toContain("Active");
    expect(html).toContain("Fixed price");
    expect(html).toContain("Created with FlipKit");
    expect(html).toContain("Live eBay listing");
    expect(html).not.toContain("Demo");
    expect(html).toContain("focus-visible:ring-forest");
  });
});

describe("eBay workspace and dialog accessibility contracts", () => {
  const dialogSource = readOwnedComponent("ebay-listing-dialog.tsx");
  const workspaceSource = readOwnedComponent("ebay-workspace.tsx");

  it("keeps dialog titles/descriptions, busy state, and status announcements in every state", () => {
    expect(dialogSource).toContain("Loading eBay listing");
    expect(dialogSource).toContain(
      "Fetching the listing title, price, details, and photos",
    );
    expect(dialogSource).toContain('role="status"');
    expect(dialogSource).toContain('aria-live="polite"');
    expect(dialogSource).toContain("aria-busy={loading || busy}");
    expect(dialogSource).toContain("Loaded eBay listing:");
    expect(dialogSource).toContain("Generating AI refresh draft");
  });

  it("validates title/description persistently with aria-invalid and described-by ids", () => {
    expect(dialogSource).toContain("aria-invalid={titleInvalid || undefined}");
    expect(dialogSource).toContain("ebay-draft-title-error");
    expect(dialogSource).toContain("aria-invalid={descriptionInvalid || undefined}");
    expect(dialogSource).toContain("ebay-draft-description-error");
    expect(dialogSource).toContain("Fix the highlighted fields before applying.");
  });

  it("confirms discarding drafts and blocks closing while busy", () => {
    expect(dialogSource).toContain("Discard draft and close?");
    expect(dialogSource).toContain("showClose={!busy}");
    expect(dialogSource).toContain("onEscapeKeyDown");
    expect(dialogSource).toContain("onInteractOutside");
  });

  it("has no demo marketplace UI and keeps live disclosures, focus rings, and status", () => {
    expect(workspaceSource).not.toContain("Reset demo data");
    expect(workspaceSource).not.toContain("ebay.reset");
    expect(workspaceSource).not.toContain("DemoNotice");
    expect(workspaceSource).not.toContain("Demo account");
    expect(workspaceSource).not.toContain("clear browser site data");
    expect(workspaceSource).toContain("focus-visible:ring-forest");
    expect(workspaceSource).toContain("Live eBay");
    expect(workspaceSource).toContain("uploaded photos to eBay");
    expect(dialogSource).not.toContain("DemoNotice");
    expect(dialogSource).not.toContain("Apply demo changes");
    expect(dialogSource).not.toContain("End demo listing");
    expect(dialogSource).toContain("are sent to eBay");
    expect(dialogSource).not.toContain("connected mode");
  });

  it("routes connection errors to the in-app card and keeps app-setup copy for missing credentials", () => {
    expect(workspaceSource).toContain("EBAY_NOT_CONNECTED");
    expect(workspaceSource).toContain("EBAY_RECONNECT_REQUIRED");
    expect(workspaceSource).toContain("EBAY_SETUP_INCOMPLETE");
    expect(workspaceSource).toContain("PROVIDER_NOT_CONFIGURED");
    expect(workspaceSource).toContain('href="/settings#ebay"');
    expect(workspaceSource).toContain("Connect your eBay account in Settings");
    expect(workspaceSource).toContain("Reconnect eBay in Settings");
    expect(workspaceSource).toContain("Finish eBay setup in Settings");
    expect(workspaceSource).toContain("<EbayConnectionCard");
    expect(workspaceSource).toContain("useEbayCallbackNotice");
    expect(workspaceSource).toContain("eBay app setup is incomplete on this deployment");
    expect(workspaceSource).toContain("client ID, client secret, and RuName");
    expect(workspaceSource).not.toContain("Ensure your eBay refresh token includes");
  });
});
