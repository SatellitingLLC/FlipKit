import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";

const SAMPLE_PHOTO = path.resolve(process.cwd(), "public", "samples", "camera.jpg");

/** Next.js keeps recently visited routes mounted but hidden (React Activity); scope CSS/testid lookups to the visible route. */
function vis(locator: Locator): Locator {
  return locator.filter({ visible: true });
}

async function navTo(page: Page, name: string, isMobile: boolean) {
  if (isMobile) {
    await page
      .getByRole("navigation", { name: "Mobile primary" })
      .getByRole("link", { name, exact: true })
      .click();
  } else {
    await page.locator("aside").first().getByRole("link", { name, exact: true }).click();
  }
}

function cards(page: Page): Locator {
  return vis(page.locator('[data-testid="item-card"]'));
}

function toast(page: Page, text: string | RegExp): Locator {
  return vis(page.getByText(text)).first();
}

async function openCard(page: Page, title: RegExp) {
  await page.getByRole("link", { name: title }).click();
}

async function expectInventoryPage(page: Page) {
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole("heading", { name: "Inventory", level: 1 })).toBeVisible();
}

async function loadSamplesFromHome(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
  await page.getByRole("button", { name: "Load sample inventory" }).first().click();
  await expect(toast(page, "3 sample items loaded")).toBeVisible({ timeout: 20_000 });
  await expect(cards(page)).toHaveCount(3, { timeout: 15_000 });
}

test.describe("FlipKit local workspace", () => {
  test("onboarding with sample inventory, search/filter, profile persistence, and confirmed data reset", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: /From camera roll to listed/i }),
    ).toBeVisible();
    await expect(page.getByText("Local demo workspace").first()).toBeVisible();
    if (isMobile) {
      await expect(
        page.getByRole("navigation", { name: "Mobile primary" }),
      ).toBeVisible();
    } else {
      await expect(page.locator("aside").first()).toBeVisible();
    }

    await loadSamplesFromHome(page);
    await expect(
      cards(page).filter({
        hasText: "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
      }),
    ).toHaveCount(1);
    await expect(
      cards(page).filter({
        hasText: "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
      }),
    ).toHaveCount(1);
    await expect(
      cards(page).filter({ hasText: "Mid-Century Ceramic Table Lamp with Linen Shade" }),
    ).toHaveCount(1);
    await expect(vis(page.getByText("Demo listed")).first()).toBeVisible();

    // Local persistence across reloads.
    await page.reload();
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
    await expect(cards(page)).toHaveCount(3, { timeout: 15_000 });

    // Inventory search & status filters.
    await navTo(page, "Inventory", isMobile);
    await expect(
      page.getByRole("heading", { name: "Inventory", level: 1 }),
    ).toBeVisible();
    await expect(cards(page)).toHaveCount(3);
    const search = vis(page.getByLabel("Search inventory"));
    await search.fill("nikon");
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText("Nikon FG-20");
    await search.fill("");
    await page.getByRole("button", { name: /^Draft/ }).click();
    await expect(cards(page)).toHaveCount(1);
    await expect(cards(page).first()).toContainText("Mid-Century Ceramic Table Lamp");
    await search.fill("no-such-item");
    await expect(vis(page.getByText("No items match those filters"))).toBeVisible();
    await page.getByRole("button", { name: /Clear search/ }).click();
    await expect(cards(page)).toHaveCount(3);

    // Profile settings & integrations status.
    await navTo(page, "Settings", isMobile);
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await expect(vis(page.getByTestId("provider-ai"))).toContainText(
      "Demo catalog analysis",
    );
    await expect(vis(page.getByTestId("provider-ai"))).toContainText("Demo");
    await expect(vis(page.getByTestId("provider-marketplace"))).toContainText(
      "Demo marketplace",
    );
    await expect(vis(page.getByTestId("provider-imageEnhancement"))).toContainText(
      "Studio enhance",
    );

    const nameField = vis(page.getByLabel("Your name", { exact: true }));
    const storeField = vis(page.getByLabel("Store name", { exact: true }));
    await nameField.fill("Jordan");
    await storeField.fill("Northside Finds");
    await vis(page.getByLabel("Location", { exact: true })).fill("Tampa, FL");
    await vis(page.getByLabel("Origin ZIP", { exact: true })).fill("33602");
    await vis(page.getByTestId("save-settings")).click();
    await expect(toast(page, "Seller profile saved")).toBeVisible();
    await page.reload();
    await expect(vis(page.getByLabel("Your name", { exact: true }))).toHaveValue(
      "Jordan",
    );
    await expect(vis(page.getByLabel("Store name", { exact: true }))).toHaveValue(
      "Northside Finds",
    );
    await expect(vis(page.getByLabel("Origin ZIP", { exact: true }))).toHaveValue(
      "33602",
    );

    // Reset requires explicit confirmation; cancelling is safe.
    await vis(page.getByTestId("reset-open")).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Reset all local data?")).toBeVisible();
    await dialog.getByRole("button", { name: "Keep my data" }).click();
    await expect(dialog).toBeHidden();
    await navTo(page, "Inventory", isMobile);
    await expectInventoryPage(page);
    await expect(cards(page)).toHaveCount(3);

    await navTo(page, "Settings", isMobile);
    await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
    await vis(page.getByTestId("reset-open")).click();
    await vis(page.getByRole("alertdialog").getByTestId("reset-confirm")).click();
    await page.waitForURL((url) => url.pathname === "/");
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
    await expect(
      vis(page.getByText("Your first listing takes about a minute")),
    ).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
    await expect(
      vis(page.getByRole("button", { name: "Load sample inventory" })).first(),
    ).toBeVisible();
    await expect(cards(page)).toHaveCount(0);
  });

  test("capture flow: upload, Sharp enhancement, demo analysis, edits, photos, price, shipping, listing, and demo publish", async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("/inventory/new");
    await expect(page.getByRole("heading", { name: "Capture an item" })).toBeVisible();
    const analyzeButton = vis(page.getByTestId("analyze-item"));
    await expect(analyzeButton).toBeDisabled();

    await page.getByTestId("photo-input").setInputFiles(SAMPLE_PHOTO);
    await expect(page.getByRole("button", { name: "Remove photo 1" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText("Studio enhance photos")).toBeVisible();
    await vis(page.getByTestId("item-hint")).fill(
      "Nikon FG-20 film camera with 50mm lens",
    );
    await expect(analyzeButton).toBeEnabled();
    await analyzeButton.click();

    await page.waitForURL(/\/inventory\/[0-9a-f-]{36}$/, { timeout: 45_000 });
    const itemTitle = vis(page.getByTestId("item-title"));
    await expect(itemTitle).toHaveText(
      "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
    );
    await expect(
      vis(page.getByText("Demo analysis — not computer vision")),
    ).toBeVisible();
    await expect(vis(page.getByTestId("item-hero-image"))).toBeVisible();
    await expect(vis(page.getByText("Enhanced", { exact: true })).first()).toBeVisible();
    await expect(page.locator("header").getByText("Ready to list")).toBeVisible();

    // Reload persistence: item, photo, analysis, listing draft.
    await page.reload();
    await expect(itemTitle).toHaveText(
      "Nikon FG-20 35mm Film Camera with 50mm f/1.8 Lens",
    );
    await expect(vis(page.getByTestId("item-hero-image"))).toBeVisible({
      timeout: 15_000,
    });

    // Edit identification fields and persist.
    const editedTitle = "Nikon FG-20 Film Camera Outfit — Tested";
    await vis(page.getByTestId("item-title-input")).fill(editedTitle);
    await vis(page.getByTestId("save-item-details")).click();
    await expect(toast(page, "Item details saved")).toBeVisible();
    await page.reload();
    await expect(itemTitle).toHaveText(editedTitle);

    // Photos: add a second photo, enhance all, compare, and change cover.
    await page.getByRole("tab", { name: /Photos/ }).click();
    await expect(vis(page.getByTestId("photo-slot"))).toHaveCount(1);
    await page.getByTestId("photos-tab-input").setInputFiles(SAMPLE_PHOTO);
    await expect(vis(page.getByTestId("photo-slot"))).toHaveCount(2, { timeout: 15_000 });
    await vis(page.getByTestId("enhance-all")).click();
    await expect(toast(page, "All photos enhanced")).toBeVisible({ timeout: 30_000 });
    await expect(
      vis(page.getByTestId("photo-slot")).filter({ hasText: "Studio enhanced" }),
    ).toHaveCount(2);

    await page
      .getByRole("button", { name: "Compare before and after for photo 1" })
      .click();
    const compareDialog = page.getByRole("dialog");
    await expect(compareDialog.getByText("Before & after")).toBeVisible();
    await expect(compareDialog.getByAltText("Original photo")).toBeVisible();
    await expect(compareDialog.getByAltText("Studio enhanced photo")).toBeVisible();
    await compareDialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(compareDialog).toBeHidden();

    await page.getByRole("button", { name: "Make photo 2 the cover" }).click();
    await expect(toast(page, "Cover photo updated")).toBeVisible();
    await page.reload();
    await expect(itemTitle).toHaveText(editedTitle);
    await page.getByRole("tab", { name: /Photos/ }).click();
    await expect(vis(page.getByTestId("photo-slot"))).toHaveCount(2);
    await expect(
      vis(page.getByTestId("photo-slot")).filter({ hasText: "Studio enhanced" }),
    ).toHaveCount(2);

    // Pricing: custom asking price + cost basis, persisted and pushed to listing.
    await page.getByRole("tab", { name: /Research & price/ }).click();
    await expect(vis(page.getByTestId("recommended-price"))).toHaveText("$185.99");
    await expect(
      vis(page.getByText("Demo comps — synthetic sold listings", { exact: true })),
    ).toBeVisible();
    await vis(page.getByTestId("asking-price")).fill("199.99");
    await vis(page.getByTestId("cost-basis")).fill("70.00");
    await vis(page.getByTestId("save-price")).click();
    await expect(toast(page, "Price saved")).toBeVisible();
    await page.reload();
    await page.getByRole("tab", { name: /Research & price/ }).click();
    await expect(vis(page.getByTestId("asking-price"))).toHaveValue("199.99");
    await expect(vis(page.getByTestId("cost-basis"))).toHaveValue("70.00");
    await expect(vis(page.getByTestId("recommended-price"))).toHaveText("$185.99");

    // Shipping: recalculate with a new packed weight and persist.
    await page.getByRole("tab", { name: /Shipping/ }).click();
    await expect(vis(page.getByTestId("recommended-service"))).toContainText(
      "USPS Ground Advantage",
    );
    await vis(page.getByTestId("shipping-weight")).fill("40");
    await vis(page.getByTestId("save-shipping")).click();
    await expect(toast(page, "Shipping plan updated")).toBeVisible();
    await page.reload();
    await page.getByRole("tab", { name: /Shipping/ }).click();
    await expect(vis(page.getByText("40 oz packed"))).toBeVisible();
    await expect(vis(page.getByTestId("recommended-service"))).toContainText(
      "USPS Ground Advantage",
    );

    // Listing: edit, save, demo publish, and verify the demo label survives reload.
    await page.getByRole("tab", { name: /Listing/ }).click();
    await expect(
      vis(page.getByText("Demo listing draft — review before copying")),
    ).toBeVisible();
    await expect(vis(page.getByTestId("listing-price"))).toHaveValue("199.99");
    const listingTitle = "Nikon FG-20 35mm Film Camera Outfit — Tested";
    await vis(page.getByTestId("listing-title")).fill(listingTitle);
    await expect(vis(page.getByTestId("title-counter"))).toHaveText("44/80");
    await vis(page.getByTestId("save-listing")).click();
    await expect(toast(page, "Listing draft saved")).toBeVisible();
    await vis(page.getByTestId("publish-listing")).click();
    await expect(toast(page, "Demo publish complete")).toBeVisible();
    await expect(vis(page.getByText("Demo only — not listed on eBay"))).toBeVisible();
    await expect(vis(page.getByText(/Ref: DEMO-/)).first()).toBeVisible();

    await page.reload();
    await expect(itemTitle).toHaveText(editedTitle);
    await expect(page.locator("header").getByText("Demo listed")).toBeVisible();
    await page.getByRole("tab", { name: /Listing/ }).click();
    await expect(vis(page.getByText("Demo only — not listed on eBay"))).toBeVisible();
    await expect(vis(page.getByText(/Ref: DEMO-/)).first()).toBeVisible();
    await expect(vis(page.getByTestId("listing-title"))).toHaveValue(listingTitle);
    await expect(vis(page.getByTestId("listing-price"))).toHaveValue("199.99");

    // The capture page is preserved by React Activity while hidden; after a completed capture it
    // must reset so the next "Capture an item" visit starts with a clean form rather than progress UI.
    await vis(page.getByRole("link", { name: /Capture an item/ }))
      .first()
      .click();
    await expect(page.getByRole("heading", { name: "Capture an item" })).toBeVisible();
    await expect(vis(page.getByTestId("analyze-item"))).toBeDisabled();
    await expect(
      page.getByText("Drop photos here, or choose how to add them"),
    ).toBeVisible();
    await expect(page.getByText("Keep this tab open.")).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });

  test("sample item workflow, regeneration, and confirmed deletion", async ({
    page,
    isMobile,
  }) => {
    await loadSamplesFromHome(page);
    await navTo(page, "Inventory", isMobile);
    await expectInventoryPage(page);
    await expect(cards(page)).toHaveCount(3);

    // Finish the draft sample item, publish in demo mode, then verify the demo label.
    await openCard(page, /Mid-Century Ceramic Table Lamp/);
    await expect(page).toHaveURL(/\/inventory\/33333333-3333-4333-8333-333333333333$/);
    let itemTitle = vis(page.getByTestId("item-title"));
    await expect(itemTitle).toHaveText("Mid-Century Ceramic Table Lamp with Linen Shade");
    await page.getByRole("tab", { name: /Listing/ }).click();
    await expect(
      vis(page.getByText("Demo listing draft — review before copying")),
    ).toHaveCount(0);
    await vis(page.getByTestId("generate-listing")).click();
    await expect(toast(page, "Listing draft generated")).toBeVisible();
    await expect(
      vis(page.getByText("Demo listing draft — review before copying")),
    ).toBeVisible();
    await expect(vis(page.getByTestId("publish-listing"))).toBeEnabled();
    await vis(page.getByTestId("publish-listing")).click();
    await expect(toast(page, "Demo publish complete")).toBeVisible();
    await expect(vis(page.getByText("Demo only — not listed on eBay"))).toBeVisible();

    // The pre-seeded headphones item is already in a labeled demo-listed state.
    await navTo(page, "Inventory", isMobile);
    await expectInventoryPage(page);
    await expect(cards(page)).toHaveCount(3);
    await openCard(page, /Sony WH-1000XM4 Wireless Noise-Canceling Headphones/);
    await expect(page).toHaveURL(/\/inventory\/22222222-2222-4222-8222-222222222222$/);
    itemTitle = vis(page.getByTestId("item-title"));
    await expect(itemTitle).toHaveText(
      "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
    );
    await page.getByRole("tab", { name: /Listing/ }).click();
    await expect(vis(page.getByText("Demo only — not listed on eBay"))).toBeVisible();
    await expect(vis(page.getByTestId("listing-title"))).toHaveValue(
      "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
    );

    await page.getByRole("tab", { name: /Research & price/ }).click();
    await vis(page.getByTestId("refresh-comps")).click();
    await expect(toast(page, "Demo comps refreshed")).toBeVisible();
    await expect(vis(page.getByTestId("recommended-price"))).toHaveText("$163.99");

    await page.getByRole("tab", { name: /Shipping/ }).click();
    await expect(vis(page.getByTestId("recommended-service"))).toBeVisible();
    await expect(
      vis(page.getByText("Planning estimates — not live carrier rates")),
    ).toBeVisible();

    // Delete flow requires confirmation; cancel first, then confirm.
    await navTo(page, "Inventory", isMobile);
    await expectInventoryPage(page);
    await openCard(page, /Mid-Century Ceramic Table Lamp/);
    await expect(page).toHaveURL(/\/inventory\/33333333-3333-4333-8333-333333333333$/);
    itemTitle = vis(page.getByTestId("item-title"));
    await expect(itemTitle).toHaveText("Mid-Century Ceramic Table Lamp with Linen Shade");
    // Returning to a previously visited item preserves its active tab (React Activity); open Overview for delete.
    await page.getByRole("tab", { name: /Overview/ }).click();
    await page.getByRole("button", { name: "Delete item" }).click();
    let dialog = page.getByRole("alertdialog");
    await expect(dialog.getByText("Delete this item?")).toBeVisible();
    await dialog.getByRole("button", { name: "Keep item" }).click();
    await expect(dialog).toBeHidden();
    await expect(itemTitle).toBeVisible();

    await page.getByRole("button", { name: "Delete item" }).click();
    dialog = page.getByRole("alertdialog");
    await dialog.getByRole("button", { name: "Delete permanently" }).click();
    await page.waitForURL((url) => url.pathname === "/inventory");
    await expectInventoryPage(page);
    await expect(cards(page)).toHaveCount(2, { timeout: 15_000 });
    await expect(
      cards(page).filter({ hasText: "Mid-Century Ceramic Table Lamp" }),
    ).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Inventory", level: 1 }),
    ).toBeVisible();
    await expect(cards(page)).toHaveCount(2, { timeout: 15_000 });
  });

  test("eBay workspace: every active listing, AI refresh review/apply, manual edit, and confirmed end", async ({
    page,
    isMobile,
  }) => {
    const pageErrors: string[] = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await page.goto("/");
    await navTo(page, "eBay", isMobile);
    await expect(page).toHaveURL(/\/ebay$/);
    await expect(
      page.getByRole("heading", { name: "eBay listings", level: 1 }),
    ).toBeVisible();
    await expect(vis(page.getByTestId("ebay-source-badge"))).toHaveText("Demo account");
    await expect(vis(page.getByText("Demo eBay seller account"))).toBeVisible();

    const ebayCards = () => vis(page.getByTestId("ebay-listing-card"));
    await expect(ebayCards()).toHaveCount(4, { timeout: 15_000 });
    await expect(ebayCards().filter({ hasText: "Imported from eBay" })).toHaveCount(3);
    await expect(ebayCards().filter({ hasText: "Created with FlipKit" })).toHaveCount(1);

    // Search and origin filters cover both imported and FlipKit-created listings.
    const search = vis(page.getByTestId("ebay-search"));
    await search.fill("lamp");
    await expect(ebayCards()).toHaveCount(1);
    await search.fill("");
    await expect(ebayCards()).toHaveCount(4);
    await vis(page.getByRole("button", { name: /^Imported/ })).click();
    await expect(ebayCards()).toHaveCount(3);
    await vis(page.getByRole("button", { name: /^FlipKit/ })).click();
    await expect(ebayCards()).toHaveCount(1);
    await expect(ebayCards().first()).toContainText("Sony WH-1000XM4");
    await vis(page.getByRole("button", { name: /^All/ })).click();
    await expect(ebayCards()).toHaveCount(4);

    // AI refresh on an imported listing: review before/after changes, edit, and apply.
    await ebayCards()
      .filter({ hasText: "Mid Century Ceramic Table Lamp Working" })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("ebay-detail-title")).toHaveText(
      "Mid Century Ceramic Table Lamp Working",
    );
    await dialog.getByTestId("generate-ai-refresh").click();
    await expect(dialog.getByTestId("draft-changes")).toBeVisible();
    await expect(dialog.getByTestId("change-title")).toBeVisible();
    await expect(dialog.getByTestId("change-price")).toBeVisible();
    await expect(dialog.getByTestId("draft-pricing")).toContainText(
      "FlipKit price formula",
    );
    await expect(
      dialog.getByText("Demo refresh draft — review before applying"),
    ).toBeVisible();

    const editedTitle = "Mid-Century Ceramic Table Lamp — Linen Shade, Tested Working";
    await dialog.getByTestId("ebay-draft-title").fill(editedTitle);
    await dialog.getByTestId("apply-draft").click();
    await expect(toast(page, "Demo listing updated")).toBeVisible();
    await expect(dialog.getByTestId("ebay-detail-title")).toHaveText(editedTitle);
    await dialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(dialog).toBeHidden();
    await expect(ebayCards().filter({ hasText: editedTitle })).toHaveCount(1);

    // Manual edit on the FlipKit-created listing.
    await ebayCards().filter({ hasText: "Sony WH-1000XM4" }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Created with FlipKit")).toBeVisible();
    await dialog.getByTestId("manual-edit").click();
    await expect(dialog.getByTestId("ebay-draft-title")).toHaveValue(
      "Sony WH-1000XM4 Wireless Noise-Canceling Headphones",
    );
    const editedSonyTitle = "Sony WH-1000XM4 Wireless Headphones — Black with Case";
    await dialog.getByTestId("ebay-draft-title").fill(editedSonyTitle);
    await dialog.getByTestId("apply-draft").click();
    await expect(toast(page, "Demo listing updated")).toBeVisible();
    await expect(dialog.getByTestId("ebay-detail-title")).toHaveText(editedSonyTitle);
    await dialog.getByRole("button", { name: "Close dialog" }).click();
    await expect(dialog).toBeHidden();

    // Changes persist across reloads in the local demo eBay seller account.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "eBay listings", level: 1 }),
    ).toBeVisible();
    await expect(ebayCards()).toHaveCount(4, { timeout: 15_000 });
    await expect(ebayCards().filter({ hasText: editedTitle })).toHaveCount(1);
    await expect(ebayCards().filter({ hasText: editedSonyTitle })).toHaveCount(1);

    // Ending requires explicit confirmation; cancel is safe, confirming removes the listing.
    await ebayCards()
      .filter({ hasText: "Nikon FG 20 Camera Body Only Untested" })
      .click();
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("end-listing").click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByText("End this demo listing?")).toBeVisible();
    await confirm.getByRole("button", { name: "Keep listing" }).click();
    await expect(confirm).toBeHidden();
    await expect(dialog).toBeVisible();

    await dialog.getByTestId("end-listing").click();
    await confirm.getByRole("button", { name: "End demo listing" }).click();
    await expect(toast(page, "Demo listing ended")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(ebayCards()).toHaveCount(3, { timeout: 10_000 });
    await expect(ebayCards().filter({ hasText: "Nikon FG 20" })).toHaveCount(0);

    await page.reload();
    await expect(ebayCards()).toHaveCount(3, { timeout: 15_000 });
    await expect(vis(page.getByText("Demo eBay seller account"))).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
