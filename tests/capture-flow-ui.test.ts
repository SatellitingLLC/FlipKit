import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { compareInventoryItems, type SortKey } from "@/app/(app)/inventory/page";
import {
  PublicShareLinks,
  publicSharePath,
} from "@/features/inventory/components/public-share-links";
import type { InventoryItem } from "@/features/inventory/types";

const root = path.resolve(import.meta.dirname, "..");

function source(relativePath: string): string {
  return fs.readFileSync(path.join(root, relativePath), "utf8");
}

function section(text: string, start: string, end: string): string {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from + start.length);
  if (from === -1 || to === -1) throw new Error(`Missing section ${start} -> ${end}`);
  return text.slice(from, to);
}

function sortableItem(overrides: Partial<InventoryItem> & { id: string }): InventoryItem {
  return {
    status: "ready",
    updatedAt: "2026-12-20T00:00:00.000Z",
    listingPriceCents: null,
    targetPriceCents: null,
    pricing: null,
    ...overrides,
  } as InventoryItem;
}

describe("capture flow UI", () => {
  it("offers both capture flows, stock-photo toggle, and condition choices", () => {
    const page = source("src/app/(app)/inventory/new/page.tsx");
    expect(page).toContain("createPendingCapture");
    expect(page).not.toContain("captureNewItem");
    expect(page).not.toContain("CaptureProgress");
    expect(page).toContain('data-testid="capture-flow-stock_photos"');
    expect(page).toContain('data-testid="capture-flow-photo_only"');
    expect(page).toContain('aria-pressed={captureFlow === "stock_photos"}');
    expect(page).toContain('aria-pressed={captureFlow === "photo_only"}');
    expect(page).toContain("New in box + stock photos");
    expect(page).toContain("My photos only");
    expect(page).toContain("Use stock photos");
    expect(page).toContain("const [useStockPhotos, setUseStockPhotos] = useState(true);");
    expect(page).toContain("Condition is fixed to new in box for this flow.");
    expect(page).toContain('value: "auto", label: "Auto (AI decides)"');
    expect(page).toContain('value: "new", label: "New"');
    expect(page).toContain('value: "used", label: "Used"');
    expect(page).toContain(
      'const [conditionPreference, setConditionPreference] =\n    useState<ConditionPreference>("auto");',
    );
    expect(page).toContain('"/api/capture/process"');
    expect(page).toContain("Item added — AI is processing it in the background");
    expect(page).toContain('router.push("/inventory")');
    expect(page).toContain("photoRepo.deleteByItem(userId, createdItemId)");
    expect(page).toContain("inventory.delete(userId, createdItemId)");
    expect(page).toContain('setCaptureFlow("photo_only")');
    expect(page).toContain('setConditionPreference("auto")');
    expect(page).toContain("setUseStockPhotos(true)");
  });

  it("resets the capture draft on every successful submit, including hidden tabs", () => {
    const page = source("src/app/(app)/inventory/new/page.tsx");
    const reset = section(
      page,
      "const resetCaptureForm = useCallback(() => {",
      "}, []);",
    );
    for (const expected of [
      "setPhotos([])",
      "setProcessingCount(0)",
      'setHint("")',
      "setAutoEnhance(true)",
      'setCaptureFlow("photo_only")',
      'setConditionPreference("auto")',
      "setUseStockPhotos(true)",
      "setDragActive(false)",
      "setSubmitting(false)",
      "setSubmitError(null)",
    ]) {
      expect(reset).toContain(expected);
    }

    const submit = section(page, "async function handleSubmit()", "const readyCount");
    expect(submit).not.toContain("if (hiddenRef.current) {");
    expect(submit).not.toContain("if (!aliveRef.current) return;");
    expect(submit).not.toContain(
      "resetOnHideRef.current = true;\n        setSubmitting(false);",
    );
    expect(submit).toContain("resetCaptureForm();");
    expect(submit.indexOf("resetCaptureForm();")).toBeLessThan(
      submit.indexOf('router.push("/inventory")'),
    );
    // The success path must not return early before resetting and navigating.
    expect(submit).not.toMatch(
      /if \(!(aliveRef|hiddenRef)\.current\)[^{]*\{[\s\S]*?return;/,
    );
    expect(submit).toContain(
      'toast.success("Item added — AI is processing it in the background"',
    );
  });

  it("disables every capture form control while submitting and explains flow-specific covers", () => {
    const page = source("src/app/(app)/inventory/new/page.tsx");
    expect(page).toMatch(
      /data-testid="photo-input"[\s\S]{0,400}?disabled=\{submitting\}/,
    );
    expect(page).toMatch(
      /data-testid="camera-input"[\s\S]{0,400}?disabled=\{submitting\}/,
    );
    expect(page).toMatch(/id=\{stockPhotosId\}[\s\S]{0,200}?disabled=\{submitting\}/);
    expect(page).toMatch(/id=\{enhanceId\}[\s\S]{0,200}?disabled=\{submitting\}/);
    expect(page).toMatch(/data-testid="item-hint"[\s\S]{0,250}?disabled=\{submitting\}/);
    expect(page).toMatch(
      /aria-pressed=\{hint === suggestion\}[\s\S]{0,160}?disabled=\{submitting\}/,
    );
    expect(page).toMatch(
      /onClick=\{\(\) => removePhoto\(photo\.key\)\}[\s\S]{0,200}?disabled=\{submitting\}/,
    );
    const addMoreLabel = page.indexOf("Add more</span>");
    expect(addMoreLabel).toBeGreaterThan(-1);
    const addMoreButton = page.slice(
      page.lastIndexOf("<button", addMoreLabel),
      addMoreLabel,
    );
    expect(addMoreButton).toContain("disabled={submitting}");
    expect(page).toMatch(
      /onClick=\{\(\) => cameraInputRef\.current\?\.click\(\)\}\s+disabled=\{submitting\}/,
    );
    expect(page.match(/disabled=\{submitting\}/g)?.length ?? 0).toBeGreaterThanOrEqual(
      14,
    );

    expect(page).toContain("The first photo becomes your cover — include any flaws.");
    expect(page).toContain("Stock product photos are placed first when enabled");
    expect(page).toContain("your first photo may not be the cover");
    expect(page).toContain(
      "Stock product photos are placed first when enabled, then your photos are appended — so your first photo may not be the cover.",
    );
    expect(page).toContain("sellerFirstPhotoIsCover");
  });

  it("always decrements the preparing count, even after the route is hidden", () => {
    const page = source("src/app/(app)/inventory/new/page.tsx");
    const addFiles = section(
      page,
      "async function addFiles(",
      "function handleInputChange(",
    );
    expect(addFiles).toMatch(
      /finally \{[\s\S]*?setProcessingCount\(\(count\) => Math\.max\(0, count - 1\)\);/,
    );
    expect(addFiles).not.toMatch(/if \(aliveRef\.current\) \{\s*setProcessingCount/);
    expect(addFiles).toContain("if (!aliveRef.current || submitting) return;");
  });

  it("polls analyzing items in the inventory hooks and sorts pending items first", () => {
    const hooks = source("src/features/inventory/hooks.ts");
    expect(hooks).toContain("export const ANALYZING_POLL_INTERVAL_MS = 3000;");
    expect(hooks).toContain('item.status === "analyzing"');
    expect(hooks).toContain("useAnalyzingPoll(");
    expect(hooks).toContain("clearTimeout(timer)");
    expect(hooks).toContain("tracker.isLatest(token)");

    const page = source("src/app/(app)/inventory/page.tsx");
    expect(page).toContain(
      'const [statusFilter, setStatusFilter] = useState<InventoryStatusFilter>("all")',
    );
    expect(page).toContain('const [sort, setSort] = useState<SortKey>("newest")');
    expect(page).toContain('const aAnalyzing = a.status === "analyzing";');
    expect(page).toContain('const bAnalyzing = b.status === "analyzing";');
    expect(page).toContain("if (aAnalyzing !== bAnalyzing) return aAnalyzing ? -1 : 1;");
    expect(page).toContain("this list updates automatically");

    const compareSection = section(page, "export function compareInventoryItems(", "\n}");
    expect(compareSection.indexOf("if (aAnalyzing !== bAnalyzing)")).toBeLessThan(
      compareSection.indexOf('if (sort === "newest")'),
    );

    const pending = sortableItem({
      id: "pending",
      status: "analyzing",
      updatedAt: "2020-01-01T00:00:00.000Z",
    });
    const finished = sortableItem({
      id: "finished",
      status: "ready",
      updatedAt: "2026-12-20T00:00:00.000Z",
      listingPriceCents: 12500,
      pricing: { profitCents: 5000 } as InventoryItem["pricing"],
    });
    const sorts: SortKey[] = ["newest", "price-desc", "price-asc", "profit-desc"];
    for (const sort of sorts) {
      expect(compareInventoryItems(pending, finished, sort), sort).toBeLessThan(0);
      expect(compareInventoryItems(finished, pending, sort), sort).toBeGreaterThan(0);
    }

    const cheap = sortableItem({
      id: "cheap",
      listingPriceCents: 1000,
      pricing: { profitCents: 100 } as InventoryItem["pricing"],
    });
    const expensive = sortableItem({
      id: "expensive",
      listingPriceCents: 9000,
      pricing: { profitCents: 3000 } as InventoryItem["pricing"],
    });
    expect(compareInventoryItems(expensive, cheap, "price-desc")).toBeLessThan(0);
    expect(compareInventoryItems(cheap, expensive, "price-asc")).toBeLessThan(0);
    expect(compareInventoryItems(expensive, cheap, "profit-desc")).toBeLessThan(0);
  });

  it("keeps pending item cards visible and non-editable while analyzing", () => {
    const card = source("src/features/inventory/components/item-card.tsx");
    expect(card).toContain('const isAnalyzing = item.status === "analyzing";');
    expect(card).toContain("aria-busy={isAnalyzing || undefined}");
    expect(card).toContain("href={`/inventory/${item.id}`}");
    expect(card).toContain("AI processing…");
    expect(card).toContain("Details unlock when analysis finishes");
    expect(card).not.toContain("<input");
    expect(card).not.toContain("<button");
  });

  it("locks the item detail view while analyzing and surfaces processing stages", () => {
    const workspace = source("src/features/inventory/components/item-workspace.tsx");
    expect(workspace).toContain('if (item.status === "analyzing") {');
    expect(workspace).toContain(
      "return <ItemPendingView item={item} onRefresh={refresh} />;",
    );
    const pending = section(
      workspace,
      "function ItemPendingView(",
      "function ItemLoading()",
    );
    expect(pending).toContain('data-testid="pending-item-view"');
    expect(pending).toContain("AI is working in the background…");
    expect(pending).toContain("Editing is locked until it finishes");
    expect(pending).toContain('data-testid="processing-stage"');
    expect(pending).toContain("processingStage");
    expect(pending).toContain("Back to inventory");
    expect(pending).toContain("{item.sku}");
    expect(pending).not.toContain("<Tabs");
    expect(pending).not.toContain("PublicShareLinks");
    expect(pending).not.toContain("<input");
    expect(pending).not.toContain("OverviewTab");
    expect(pending).not.toContain("PhotosTab");

    // Recovery actions on the pending view: retry processing and delete the stuck item.
    expect(pending).toContain('data-testid="retry-processing"');
    expect(pending).toContain("Retry processing");
    expect(pending).toContain('"/api/capture/process"');
    expect(pending).toContain("{ itemId: item.id }");
    expect(pending).toContain("onRefresh");
    expect(pending).toContain("if (pendingBusy) return;");
    expect(pending).toContain("setPendingBusy");
    expect(pending).toContain("disabled={pendingBusy !== null}");
    expect(pending).toContain('data-testid="delete-pending-item"');
    expect(pending).toContain("Delete item");
    expect(pending).toContain("photoRepo.deleteByItem(userId, item.id)");
    expect(pending).toContain("inventory.delete(userId, item.id)");
    expect(pending).toContain('router.push("/inventory")');
    expect(pending).toContain("AlertDialog");
  });

  it("surfaces processing errors and warning notes separately", () => {
    const workspace = source("src/features/inventory/components/item-workspace.tsx");
    expect(workspace).toContain("item.processingError");
    expect(workspace).toContain('data-testid="processing-error"');
    expect(workspace).toContain('tone="danger"');
    expect(workspace).toContain('title="AI processing could not finish"');
    expect(workspace).toContain("item.processingWarnings.length > 0");
    expect(workspace).toContain('data-testid="processing-warnings"');
    expect(workspace).toContain('title="AI processing finished with notes"');
    expect(workspace).toContain("item.processingWarnings.map((warning, index) =>");
    expect(workspace).not.toContain("AI processing finished with a warning");
  });

  it("only renders public share links for finished shareable statuses", () => {
    const workspace = source("src/features/inventory/components/item-workspace.tsx");
    expect(workspace).toMatch(
      /const PUBLIC_SHARE_ELIGIBLE_STATUSES: ReadonlySet<InventoryItem\["status"\]> = new Set\(\[\s*"ready",\s*"listed",\s*"sold",\s*\]\);/,
    );
    expect(workspace).toContain(
      "const publicShareToken = PUBLIC_SHARE_ELIGIBLE_STATUSES.has(item.status)",
    );
    expect(workspace).not.toContain(
      'item.status === "analyzing" ? null : item.publicToken',
    );
    expect(workspace).toContain("<PublicShareLinks token={publicShareToken} />");
  });

  it("re-analyzes with seller photos instead of stock photos", () => {
    const workspace = source("src/features/inventory/components/item-workspace.tsx");
    const reanalyze = section(
      workspace,
      "async function handleReanalyze(",
      "async function handleDelete()",
    );
    expect(reanalyze).toContain(
      'const sellerSlots = slots.filter((slot) => slot.original.role === "original");',
    );
    expect(reanalyze).toContain(
      "const analysisSlots = (sellerSlots.length > 0 ? sellerSlots : slots).slice(0, 4);",
    );
    expect(reanalyze).toContain(
      "const photoIds = analysisSlots.map((slot) => slot.display.id);",
    );
    expect(reanalyze).toContain("photoCount: analysisSlots.length,");
    expect(reanalyze).not.toContain("slots.slice(0, 4)");
    expect(reanalyze).not.toContain("photoCount: slots.length");
    expect(reanalyze).toContain("stockPhotosEnabled: false,");
  });

  it("excludes pipeline-owned analyzing status from manual status edits", () => {
    const overview = source("src/features/inventory/components/overview-tab.tsx");
    expect(overview).toMatch(
      /const manualStatusOptions = inventoryStatuses\.filter\(\(status\) => status !== "analyzing"\);/,
    );
    expect(overview).toContain("manualStatusOptions.map((status) => (");
    expect(overview).not.toContain("inventoryStatuses.map((status) => (");
  });

  it("labels stock photos in the item gallery and photos tab", () => {
    const workspace = source("src/features/inventory/components/item-workspace.tsx");
    expect(workspace).toContain('activeSlot?.original.role === "stock"');
    expect(workspace).toMatch(/<Badge tone="violet"[\s\S]{0,120}Stock/);

    const photosTab = source("src/features/inventory/components/photos-tab.tsx");
    expect(photosTab).toContain('slot.original.role === "stock"');
    expect(photosTab).toMatch(/<Badge tone="violet"[\s\S]{0,120}Stock/);
    expect(photosTab).toContain("data-photo-role={slot.original.role}");
  });

  it("caps item photos at the 10-photo public-share limit", () => {
    const photosTab = source("src/features/inventory/components/photos-tab.tsx");
    expect(photosTab).toContain(
      'import { PUBLIC_SHARE_PHOTO_LIMIT } from "@/features/public-share/limits";',
    );
    expect(photosTab).toContain("const MAX_PHOTOS = PUBLIC_SHARE_PHOTO_LIMIT;");
    expect(photosTab).not.toContain("const MAX_PHOTOS = 12;");
    expect(photosTab).toContain("marketplace and public-share limit");
    expect(photosTab).toContain(
      "remaining = MAX_PHOTOS - slotCount - inFlightUploadsRef.current",
    );
    expect(photosTab).toContain("const accepted = incoming.slice(0, remaining);");
    expect(photosTab).toContain("slotCount + uploadingCount >= MAX_PHOTOS");
  });

  it("renders public AI/LLM share links for eBay and Facebook", () => {
    expect(publicSharePath("tok/en", "ebay")).toBe("/api/public/share/tok%2Fen/ebay");
    const sourceText = source("src/features/inventory/components/public-share-links.tsx");
    expect(sourceText).toContain("const subscribeToOrigin = () => noopSubscribe;");
    expect(sourceText).toContain("onFocus={(event) => event.currentTarget.select()}");
    expect(sourceText).not.toContain("<code");

    const html = renderToStaticMarkup(
      React.createElement(PublicShareLinks, { token: "public-token-123" }),
    );
    expect(html).toContain('data-testid="public-share-links"');
    expect(html).toContain("/api/public/share/public-token-123/ebay");
    expect(html).toContain("/api/public/share/public-token-123/facebook");
    expect(html).toContain("Public links for finished items");
    expect(html).toMatch(/eBay[\s\S]{0,200}10 photos max/);
    expect(html).toMatch(/Facebook[\s\S]{0,200}10 photos max/);
    expect(html).toContain("Anyone with a link can view this item");
    expect(html).toContain("update automatically as item edits save");
    expect(html).toContain('aria-label="Copy eBay public link"');
    expect(html).toContain('aria-label="Copy Facebook public link"');
    expect(html).toContain('aria-label="Open eBay public link in a new tab"');
    expect(html).toContain('aria-label="Open Facebook public link in a new tab"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');

    const ebayInput =
      html.match(/<input[^>]*data-testid="public-share-url-ebay"[^>]*>/)?.[0] ?? "";
    expect(ebayInput).not.toBe("");
    expect(ebayInput).toMatch(/readonly/i);
    expect(ebayInput).toContain('aria-label="eBay public link URL"');
    expect(ebayInput).toContain("/api/public/share/public-token-123/ebay");
    const facebookInput =
      html.match(/<input[^>]*data-testid="public-share-url-facebook"[^>]*>/)?.[0] ?? "";
    expect(facebookInput).not.toBe("");
    expect(facebookInput).toMatch(/readonly/i);
    expect(facebookInput).toContain('aria-label="Facebook public link URL"');
    expect(facebookInput).toContain("/api/public/share/public-token-123/facebook");
  });
});
