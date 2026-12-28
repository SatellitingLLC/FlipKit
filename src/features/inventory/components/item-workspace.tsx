"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BarChart3,
  Camera,
  Check,
  FileText,
  ImageIcon,
  LayoutDashboard,
  Loader2,
  Package,
  RefreshCw,
  Sparkles,
  Images,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useFlipKit } from "@/components/providers/workspace-provider";
import {
  AlertDialog,
  AlertDialogActionButton,
  AlertDialogCancelButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { LoadingStatus } from "@/components/ui/loading-status";
import { Notice } from "@/components/ui/notice";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { conditionGradeMeta } from "@/features/condition/types";
import { postJson } from "@/features/providers/remote";
import { calculatePricing } from "@/features/research/pricing";
import { recommendShipping } from "@/features/shipping/service";
import { groupPhotoSlots } from "@/features/photos/types";
import { usePhotoUrlState } from "@/features/photos/use-photo-urls";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatMoney, formatRelativeDate } from "@/lib/format";
import { listingDraftSchema, type ItemDetailsPatch } from "@/lib/schemas";
import { cn } from "@/lib/utils";
import { useItemPhotos, useInventoryItem } from "../hooks";
import { runItemAnalysisPipeline } from "../pipeline";
import {
  inventoryStatusMeta,
  type InventoryItem,
  type InventoryUpdate,
  type ItemDimensions,
} from "../types";
import { hasShippingMeasurements } from "./form-validation";
import { ListingReadinessCard, ListingTab } from "./listing-tab";
import { OverviewTab } from "./overview-tab";
import { PhotosTab } from "./photos-tab";
import { PricingTab } from "./pricing-tab";
import { PublicShareLinks } from "./public-share-links";
import { ShippingTab } from "./shipping-tab";
import type { ListingDraft, MarketplacePublication } from "@/features/listings/types";

/** Statuses served by the public share RPC; links stay hidden for pending/unshareable items. */
const PUBLIC_SHARE_ELIGIBLE_STATUSES: ReadonlySet<InventoryItem["status"]> = new Set([
  "ready",
  "listed",
  "sold",
]);

const PROCESSING_STAGE_LABELS: Record<string, string> = {
  queued: "Queued for AI processing",
  starting: "Starting AI processing",
  saving: "Saving item and photos",
  enhancing: "Enhancing photos",
  stock_photos: "Finding matching stock photos",
  finding_stock_photos: "Finding matching stock photos",
  fetching_stock_photos: "Finding matching stock photos",
  analyzing: "Identifying the item with AI",
  researching: "Researching comparable listings",
  pricing: "Calculating pricing",
  shipping: "Planning shipping",
  drafting: "Writing the listing draft",
  finalizing: "Saving results",
};

/** Turns a stored processing stage identifier into a readable pending-view label. */
export function describeProcessingStage(stage: string | null): string | null {
  if (!stage) return null;
  const normalized = stage.trim();
  if (!normalized) return null;
  const known = PROCESSING_STAGE_LABELS[normalized.toLowerCase()];
  if (known) return known;
  const humanized = normalized.replace(/[_-]+/g, " ").trim();
  if (!humanized) return null;
  return humanized.charAt(0).toUpperCase() + humanized.slice(1);
}

function listingSyncAfterShipping(
  item: InventoryItem,
  shipping: InventoryItem["shipping"] | null,
  priceCents: number,
  nowIso: string,
): ListingDraft | null {
  if (!item.listing) return null;
  const base: ListingDraft = {
    ...item.listing,
    priceCents,
    updatedAt: nowIso,
  };
  if (!shipping) return base;
  return {
    ...base,
    shippingStrategy: shipping.freeShippingSuggested ? "free_shipping" : "buyer_pays",
    shippingCostCents: shipping.recommendedCostCents,
    package: {
      type: shipping.package.type,
      label: shipping.package.label,
      lengthIn: shipping.package.lengthIn,
      widthIn: shipping.package.widthIn,
      heightIn: shipping.package.heightIn,
      weightOz: shipping.package.weightOz,
    },
  };
}

export function ItemWorkspace({ itemId }: { itemId: string }) {
  const router = useRouter();
  const {
    inventory,
    photos: photoRepo,
    ai,
    research: researchProvider,
    listing: listingProvider,
    marketplace,
    userId,
  } = useFlipKit();
  const { item, loading, error, refresh } = useInventoryItem(itemId);
  const {
    photos,
    loading: photosLoading,
    error: photosError,
    refresh: refreshPhotos,
  } = useItemPhotos(itemId);
  const {
    urls: photoUrls,
    error: photoUrlError,
    retry: retryPhotoUrls,
    retryPhoto,
  } = usePhotoUrlState(photos, photoRepo);
  const routes = useMemo(() => groupPhotoSlots(photos), [photos]);
  const photoError = photosError ?? photoUrlError;
  const retryPhotos = () => {
    if (photosError) void refreshPhotos();
    retryPhotoUrls();
  };

  // When background processing finishes, reload photos so newly added stock
  // photos and enhanced copies appear without a manual page refresh.
  const previousStatusRef = useRef<InventoryItem["status"] | null>(null);
  useEffect(() => {
    if (!item) return;
    const previous = previousStatusRef.current;
    previousStatusRef.current = item.status;
    if (previous === "analyzing" && item.status !== "analyzing") {
      void refreshPhotos();
    }
  }, [item, refreshPhotos]);

  const [tab, setTab] = useState("overview");
  const [activeIndex, setActiveIndex] = useState(0);
  const [showOriginal, setShowOriginal] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const handlePhotoBusyChange = useCallback((active: boolean) => {
    setBusy((current) =>
      active ? (current ?? "photos") : current === "photos" ? null : current,
    );
  }, []);

  const slots = routes;
  const safeIndex = Math.min(activeIndex, Math.max(0, slots.length - 1));
  const activeSlot = slots[safeIndex] ?? null;
  const activeRecord = activeSlot
    ? showOriginal
      ? activeSlot.original
      : activeSlot.display
    : null;
  const activeUrl = activeRecord ? photoUrls[activeRecord.id] : undefined;
  const coverUrl = slots[0] ? (photoUrls[slots[0].display.id] ?? null) : null;
  const hasPhotos = slots.length > 0;

  async function handleSaveDetails(patch: ItemDetailsPatch) {
    if (!item) return;
    setBusy("saving-details");
    try {
      await saveDetails(patch);
    } finally {
      setBusy(null);
    }
  }

  async function saveDetails(patch: ItemDetailsPatch) {
    if (!item) return;
    const now = new Date();
    const nowIso = now.toISOString();
    const next: InventoryUpdate = { ...patch };
    const conditionChanged = patch.conditionGrade !== item.conditionGrade;
    const costChanged = patch.costBasisCents !== item.costBasisCents;
    if ((conditionChanged || costChanged) && item.research) {
      const pricing = calculatePricing({
        research: item.research,
        conditionGrade: patch.conditionGrade,
        costBasisCents: patch.costBasisCents,
        now,
      });
      const wasAtRecommended =
        item.listingPriceCents === null ||
        item.listingPriceCents === item.pricing?.recommendedCents;
      const listingPriceCents = wasAtRecommended
        ? pricing.recommendedCents
        : item.listingPriceCents;
      const shipping = hasShippingMeasurements({
        weightOz: item.weightOz,
        dimensions: item.dimensions,
      })
        ? recommendShipping(
            {
              title: patch.title,
              category: patch.category,
              conditionGrade: patch.conditionGrade,
              listingPriceCents,
              weightOz: item.weightOz,
              dimensions: item.dimensions,
              fragile: item.fragile,
            },
            now,
          )
        : null;
      next.pricing = pricing;
      next.targetPriceCents = pricing.recommendedCents;
      next.listingPriceCents = listingPriceCents;
      next.shipping = shipping;
      next.listing = listingSyncAfterShipping(
        item,
        shipping,
        listingPriceCents ?? pricing.recommendedCents,
        nowIso,
      );
    }
    await inventory.update(userId, item.id, next);
    await refresh();
  }

  async function handleReanalyze(hint: string) {
    if (!item) return;
    setBusy("analyzing");
    try {
      // Live analysis loads the persisted private photos server-side by id.
      // Prefer the seller's own photos over stock photos (which sort first in the gallery);
      // fall back to any available slots only when the item has no seller originals.
      const sellerSlots = slots.filter((slot) => slot.original.role === "original");
      const analysisSlots = (sellerSlots.length > 0 ? sellerSlots : slots).slice(0, 4);
      const photoIds = analysisSlots.map((slot) => slot.display.id);
      const result = await runItemAnalysisPipeline(
        { inventory, ai, research: researchProvider, listing: listingProvider },
        {
          item,
          hint: hint.trim(),
          photoCount: analysisSlots.length,
          photoIds,
          regenerateListing: true,
          preservePrice: true,
          captureFlow: item.captureFlow,
          conditionPreference: item.conditionPreference,
          stockPhotosEnabled: false,
        },
      );
      await refresh();
      if (result.warnings.length > 0) {
        toast.warning("Analysis refreshed with notes", {
          description: result.warnings[0],
        });
      } else {
        toast.success("Analysis refreshed", {
          description: "Review the updated fields and draft before publishing.",
        });
      }
    } catch (err) {
      toast.error("Analysis failed", {
        description: errorMessage(err, "Please try again."),
        duration: 8000,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete() {
    if (!item) return;
    setBusy("deleting");
    try {
      await photoRepo.deleteByItem(userId, item.id);
      await inventory.delete(userId, item.id);
      toast.success("Item deleted");
      router.push("/inventory");
    } catch (err) {
      toast.error("Could not delete item", { description: errorMessage(err) });
      setBusy(null);
    }
  }

  async function handleRefreshResearch() {
    if (!item) return;
    setBusy("researching");
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const result = await researchProvider.research({
        query: item.title,
        category: item.category,
        conditionGrade: item.conditionGrade,
      });
      const pricing = calculatePricing({
        research: result,
        conditionGrade: item.conditionGrade,
        costBasisCents: item.costBasisCents,
        now,
      });
      const listingPriceCents = item.listingPriceCents ?? pricing.recommendedCents;
      const shipping = hasShippingMeasurements({
        weightOz: item.weightOz,
        dimensions: item.dimensions,
      })
        ? recommendShipping(
            {
              title: item.title,
              category: item.category,
              conditionGrade: item.conditionGrade,
              listingPriceCents,
              weightOz: item.weightOz,
              dimensions: item.dimensions,
              fragile: item.fragile,
            },
            now,
          )
        : null;
      await inventory.update(userId, item.id, {
        research: result,
        pricing,
        targetPriceCents: pricing.recommendedCents,
        listingPriceCents,
        shipping,
        listing: listingSyncAfterShipping(item, shipping, listingPriceCents, nowIso),
      });
      await refresh();
      toast.success("eBay listings refreshed", {
        description: "Active eBay asking prices loaded — these are not sold comps.",
      });
    } catch (err) {
      toast.error("Research failed", {
        description: errorMessage(err, "Please try again."),
        duration: 8000,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSavePrice(priceCents: number, costBasisCents: number) {
    if (!item) return;
    setBusy("pricing");
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const pricing = item.research
        ? calculatePricing({
            research: item.research,
            conditionGrade: item.conditionGrade,
            costBasisCents,
            now,
          })
        : item.pricing;
      const shipping = hasShippingMeasurements({
        weightOz: item.weightOz,
        dimensions: item.dimensions,
      })
        ? recommendShipping(
            {
              title: item.title,
              category: item.category,
              conditionGrade: item.conditionGrade,
              listingPriceCents: priceCents,
              weightOz: item.weightOz,
              dimensions: item.dimensions,
              fragile: item.fragile,
            },
            now,
          )
        : null;
      await inventory.update(userId, item.id, {
        listingPriceCents: priceCents,
        costBasisCents,
        pricing,
        targetPriceCents: pricing?.recommendedCents ?? item.targetPriceCents,
        shipping,
        listing: listingSyncAfterShipping(item, shipping, priceCents, nowIso),
      });
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveShipping(
    weightOz: number,
    dimensions: ItemDimensions,
    fragile: boolean,
  ) {
    if (!item) return;
    if (!hasShippingMeasurements({ weightOz, dimensions })) {
      throw new Error(
        "Shipping measurements are missing. Add the packed weight and box dimensions before calculating an estimate.",
      );
    }
    setBusy("shipping");
    try {
      const now = new Date();
      const nowIso = now.toISOString();
      const priceCents = item.listingPriceCents ?? item.pricing?.recommendedCents ?? 0;
      const shipping = recommendShipping(
        {
          title: item.title,
          category: item.category,
          conditionGrade: item.conditionGrade,
          listingPriceCents: priceCents,
          weightOz,
          dimensions,
          fragile,
        },
        now,
      );
      await inventory.update(userId, item.id, {
        weightOz,
        dimensions,
        fragile,
        shipping,
        listing: listingSyncAfterShipping(item, shipping, priceCents, nowIso),
      });
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function handleGenerateListing() {
    if (!item) return;
    setBusy("listing");
    try {
      const draft = await listingProvider.generate(item);
      const nextStatus = item.status === "draft" ? "ready" : item.status;
      await inventory.update(userId, item.id, {
        listing: draft,
        listingPriceCents: draft.priceCents,
        targetPriceCents:
          item.targetPriceCents ?? item.pricing?.recommendedCents ?? draft.priceCents,
        status: nextStatus,
      });
      await refresh();
      toast.success("Listing draft generated", {
        description: "Review every claim before publishing.",
      });
    } catch (err) {
      toast.error("Could not generate listing", {
        description: errorMessage(err, "Please try again."),
        duration: 8000,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveListing(listing: ListingDraft) {
    if (!item) return;
    setBusy("saving-listing");
    try {
      const parsed = listingDraftSchema.parse(listing);
      const existing = item.listing;
      const saved: ListingDraft = existing
        ? {
            ...parsed,
            source: existing.source,
            disclaimer: existing.disclaimer,
            generatedAt: existing.generatedAt,
          }
        : parsed;
      await inventory.update(userId, item.id, {
        listing: saved,
        listingPriceCents: saved.priceCents,
        status: item.status === "draft" ? "ready" : item.status,
      });
      await refresh();
    } finally {
      setBusy(null);
    }
  }

  async function handlePublish(listing: ListingDraft): Promise<MarketplacePublication> {
    if (!item) throw new Error("Item is no longer available.");
    if (["listed", "sold", "archived"].includes(item.status)) {
      throw new Error("This item cannot be published again.");
    }
    const publicationStatus = item.publication?.status;
    if (
      item.publication &&
      publicationStatus !== "failed" &&
      publicationStatus !== "ended"
    ) {
      throw new Error("This item already has a recorded publication.");
    }
    setBusy("publishing");
    try {
      const request: {
        item: InventoryItem;
        listing: ListingDraft;
        imageUrls: string[];
      } = {
        item: { ...item, listing },
        listing,
        imageUrls: [],
      };
      const publishWithResult = (
        marketplace as typeof marketplace & {
          publishWithResult?: (request: {
            item: InventoryItem;
            listing: ListingDraft;
            imageUrls: string[];
          }) => Promise<{
            publication: MarketplacePublication;
            item: InventoryItem;
            alreadyPublished: boolean;
          }>;
        }
      ).publishWithResult;
      let publication: MarketplacePublication;
      if (marketplace.mode === "live" && typeof publishWithResult === "function") {
        // Marketplace contract: route persists the authoritative item and returns both.
        const result = await publishWithResult.call(marketplace, request);
        publication = result.publication;
        await refresh();
        return publication;
      }
      publication = await marketplace.publish(request);
      // Live publishing is persisted server-side; refresh for the authoritative item state.
      await refresh();
      return publication;
    } finally {
      setBusy(null);
    }
  }

  if (loading) {
    return <ItemLoading />;
  }

  if (error) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16 text-center">
        <Notice tone="danger" title="Could not load this item">
          {error}
        </Notice>
        <Button className="mt-4" onClick={() => void refresh()}>
          <RefreshCw className="size-4" /> Try again
        </Button>
      </div>
    );
  }

  if (!item) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16 text-center sm:py-24">
        <span className="mx-auto flex size-16 items-center justify-center rounded-3xl bg-sage text-forest">
          <Package className="size-7" />
        </span>
        <h1 className="mt-5 font-display text-3xl font-semibold">Item not found</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          This item may have been deleted, or it belongs to a different workspace. Head
          back to your inventory to keep going.
        </p>
        <Button asChild className="mt-5">
          <Link href="/inventory">
            <ArrowLeft className="size-4" /> Back to inventory
          </Link>
        </Button>
      </div>
    );
  }

  if (item.status === "analyzing") {
    return <ItemPendingView item={item} onRefresh={refresh} />;
  }

  const publicShareToken = PUBLIC_SHARE_ELIGIBLE_STATUSES.has(item.status)
    ? item.publicToken
    : null;
  const status = inventoryStatusMeta[item.status];

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/inventory"
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-muted transition hover:text-forest"
        >
          <ArrowLeft className="size-4" /> Inventory
        </Link>
        <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
          <Link href="/inventory/new">
            <Camera className="size-4" /> Capture another
          </Link>
        </Button>
      </div>

      <header className="mt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={status.tone as BadgeTone}>{status.label}</Badge>
          <span className="text-[10px] font-extrabold tracking-[0.16em] text-muted uppercase">
            {item.category.split(">").pop()?.trim() || "Uncategorized"}
          </span>
          <span className="text-line-strong">•</span>
          <span className="tabular text-[11px] font-semibold text-muted">{item.sku}</span>
        </div>
        <h1
          className="mt-2 max-w-4xl font-display text-[30px] leading-[1.05] font-semibold tracking-[-0.025em] text-ink sm:text-[38px]"
          data-testid="item-title"
        >
          {item.title}
        </h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>Updated {formatRelativeDate(item.updatedAt)}</span>
          <span className="text-line-strong">•</span>
          <span>
            {conditionGradeMeta[item.conditionGrade].label} condition ·{" "}
            {item.conditionScore}/10
          </span>
          <span className="text-line-strong">•</span>
          <span>Created {formatDate(item.createdAt)}</span>
        </p>
      </header>

      {item.processingError ? (
        <div className="mt-4" data-testid="processing-error">
          <Notice tone="danger" role="status" title="AI processing could not finish">
            {item.processingError}
          </Notice>
        </div>
      ) : null}

      {item.processingWarnings.length > 0 ? (
        <div className="mt-4" data-testid="processing-warnings">
          <Notice tone="warning" role="status" title="AI processing finished with notes">
            <ul className="list-disc space-y-1 pl-4">
              {item.processingWarnings.map((warning, index) => (
                <li key={`${index}-${warning}`}>{warning}</li>
              ))}
            </ul>
          </Notice>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)] lg:gap-7 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        {/* Gallery + aside */}
        <aside className="space-y-4">
          <Card className="overflow-hidden">
            <div className="relative aspect-[4/3] bg-canvas sm:aspect-square">
              {photosLoading ? (
                <>
                  <div className="shimmer size-full" aria-hidden="true" />
                  <LoadingStatus label="Loading photos" />
                </>
              ) : activeUrl && activeRecord ? (
                <img
                  src={activeUrl}
                  alt={`${item.title}${activeSlot?.original.role === "stock" ? " (stock photo)" : ""}${activeSlot?.enhanced && !showOriginal ? " (enhanced)" : ""} photo`}
                  className="size-full object-cover"
                  data-testid="item-hero-image"
                  onError={() => retryPhoto(activeRecord.id)}
                />
              ) : activeRecord ? (
                <>
                  <div className="shimmer size-full" aria-hidden="true" />
                  <LoadingStatus label="Loading photo" />
                </>
              ) : photoError ? (
                <div className="gradient-warm paper-grid flex size-full flex-col items-center justify-center gap-3 p-4 text-center">
                  <span className="flex size-14 items-center justify-center rounded-3xl bg-white/80 text-danger shadow-soft">
                    <ImageIcon className="size-6" />
                  </span>
                  <div>
                    <p className="text-sm font-bold">Photos could not be loaded</p>
                    <p className="mt-0.5 text-xs text-muted">{photoError}</p>
                  </div>
                  <Button variant="secondary" size="sm" onClick={retryPhotos}>
                    Retry photos
                  </Button>
                </div>
              ) : (
                <div className="gradient-warm paper-grid flex size-full flex-col items-center justify-center gap-3 text-center">
                  <span className="flex size-14 items-center justify-center rounded-3xl bg-white/80 text-tangerine-deep shadow-soft">
                    <ImageIcon className="size-6" />
                  </span>
                  <div>
                    <p className="text-sm font-bold">No photos yet</p>
                    <p className="mt-0.5 text-xs text-muted">
                      Add a clear cover photo to complete your listing.
                    </p>
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => setTab("photos")}>
                    Add photos
                  </Button>
                </div>
              )}

              <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
                <Badge tone={status.tone as BadgeTone} className="shadow-sm">
                  {status.label}
                </Badge>
                {activeSlot?.original.role === "stock" ? (
                  <Badge tone="violet" className="shadow-sm">
                    Stock
                  </Badge>
                ) : null}
                {activeSlot?.enhanced && !showOriginal ? (
                  <Badge tone="lime" className="shadow-sm">
                    <Sparkles className="size-3" /> Enhanced
                  </Badge>
                ) : null}
              </div>

              {activeSlot?.enhanced ? (
                <div
                  className="absolute right-3 bottom-3 inline-flex rounded-full bg-paper/95 p-1 text-[11px] font-bold shadow-soft backdrop-blur-sm"
                  role="group"
                  aria-label="Photo version"
                >
                  <button
                    type="button"
                    aria-pressed={showOriginal}
                    onClick={() => setShowOriginal(true)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest",
                      showOriginal ? "bg-forest text-paper" : "text-muted hover:text-ink",
                    )}
                  >
                    {showOriginal ? (
                      <Check className="size-3" aria-hidden="true" />
                    ) : null}
                    Original
                  </button>
                  <button
                    type="button"
                    aria-pressed={!showOriginal}
                    onClick={() => setShowOriginal(false)}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest",
                      !showOriginal
                        ? "bg-forest text-paper"
                        : "text-muted hover:text-ink",
                    )}
                  >
                    {!showOriginal ? (
                      <Check className="size-3" aria-hidden="true" />
                    ) : null}
                    Enhanced
                  </button>
                </div>
              ) : activeSlot ? (
                <span className="absolute right-3 bottom-3 rounded-full bg-paper/95 px-2.5 py-1.5 text-[11px] font-bold text-muted shadow-soft backdrop-blur-sm">
                  Original
                </span>
              ) : null}
            </div>

            {slots.length > 0 ? (
              <div className="no-scrollbar flex gap-2 overflow-x-auto p-3">
                {slots.map((slot, index) => {
                  const thumbUrl = photoUrls[slot.display.id];
                  const active = index === safeIndex;
                  return (
                    <button
                      key={slot.original.id}
                      type="button"
                      onClick={() => {
                        setActiveIndex(index);
                        setShowOriginal(false);
                      }}
                      className={cn(
                        "relative size-16 shrink-0 cursor-pointer overflow-hidden rounded-2xl border-2 bg-canvas transition",
                        active
                          ? "border-forest ring-2 ring-forest/15"
                          : "border-transparent opacity-75 hover:opacity-100",
                      )}
                      aria-label={`View photo ${index + 1}${index === 0 ? " (cover)" : ""}${slot.original.role === "stock" ? " (stock photo)" : ""}`}
                      aria-pressed={active}
                    >
                      {thumbUrl ? (
                        <img
                          src={thumbUrl}
                          alt=""
                          className="size-full object-cover"
                          onError={() => retryPhoto(slot.display.id)}
                        />
                      ) : (
                        <span className="shimmer block size-full" aria-hidden="true" />
                      )}
                      {index === 0 ? (
                        <span className="absolute inset-x-0 bottom-0 bg-forest/85 py-0.5 text-center text-[8px] font-extrabold tracking-wide text-lime uppercase">
                          Cover
                        </span>
                      ) : null}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => setTab("photos")}
                  className="flex size-16 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-line-strong text-muted transition hover:border-forest hover:text-forest"
                  aria-label="Manage photos"
                >
                  <Images className="size-4" />
                  <span className="text-[10px] font-bold">
                    {slots.length} photo{slots.length === 1 ? "" : "s"}
                  </span>
                </button>
              </div>
            ) : null}
          </Card>

          {publicShareToken ? <PublicShareLinks token={publicShareToken} /> : null}

          {/* Desktop-only readiness & quick facts; Listing tab repeats readiness on mobile */}
          <ListingReadinessCard
            item={item}
            hasPhotos={hasPhotos}
            includeLive
            className="hidden lg:block"
          />

          <Card className="hidden p-5 lg:block">
            <p className="text-[10px] font-extrabold tracking-[0.16em] text-muted uppercase">
              At a glance
            </p>
            <dl className="mt-3 space-y-2.5 text-[13px]">
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Asking price</dt>
                <dd className="tabular font-bold text-ink">
                  {(item.listingPriceCents ?? item.pricing?.recommendedCents)
                    ? formatMoney(
                        item.listingPriceCents ?? item.pricing?.recommendedCents,
                      )
                    : "Not set"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Cost basis</dt>
                <dd className="tabular font-semibold text-ink">
                  {formatMoney(item.costBasisCents)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="text-muted">Projected profit</dt>
                <dd
                  className={cn(
                    "tabular font-bold",
                    (item.pricing?.profitCents ?? 0) >= 0
                      ? "text-success"
                      : "text-danger",
                  )}
                >
                  {item.pricing ? formatMoney(item.pricing.profitCents) : "—"}
                </dd>
              </div>
            </dl>
          </Card>

          {photoError ? (
            <Notice
              tone="danger"
              compact
              action={
                <Button variant="secondary" size="sm" onClick={retryPhotos}>
                  Retry
                </Button>
              }
            >
              {photoError}
            </Notice>
          ) : null}
        </aside>

        {/* Tabs workspace */}
        <div className="min-w-0">
          <Tabs value={tab} onValueChange={setTab}>
            <TabsList aria-label="Item sections">
              <TabsTrigger value="overview">
                <LayoutDashboard className="size-4" /> Overview
              </TabsTrigger>
              <TabsTrigger value="photos">
                <Images className="size-4" /> Photos
                <span className="tabular rounded-full bg-ink/[0.07] px-1.5 py-0.5 text-[10px] font-extrabold text-current">
                  {slots.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="pricing">
                <BarChart3 className="size-4" /> Research &amp; price
              </TabsTrigger>
              <TabsTrigger value="shipping">
                <Package className="size-4" /> Shipping
              </TabsTrigger>
              <TabsTrigger value="listing">
                <FileText className="size-4" /> Listing
                {item.listing ? (
                  <span className="size-1.5 rounded-full bg-success" aria-hidden="true" />
                ) : null}
              </TabsTrigger>
            </TabsList>

            <TabsContent value="overview" forceMount hidden={tab !== "overview"}>
              <OverviewTab
                item={item}
                busy={busy}
                onSaveDetails={handleSaveDetails}
                onReanalyze={handleReanalyze}
                onDelete={handleDelete}
              />
            </TabsContent>

            <TabsContent value="photos" forceMount hidden={tab !== "photos"}>
              <PhotosTab
                item={item}
                photos={photos}
                photoUrls={photoUrls}
                loading={photosLoading}
                error={photoError}
                disabled={busy !== null && busy !== "photos"}
                onRetry={retryPhotos}
                onPhotoError={retryPhoto}
                onBusyChange={handlePhotoBusyChange}
                onPhotosChanged={refreshPhotos}
              />
            </TabsContent>

            <TabsContent value="pricing" forceMount hidden={tab !== "pricing"}>
              <PricingTab
                item={item}
                busy={busy}
                onRefreshResearch={handleRefreshResearch}
                onSavePrice={handleSavePrice}
              />
            </TabsContent>

            <TabsContent value="shipping" forceMount hidden={tab !== "shipping"}>
              <ShippingTab item={item} busy={busy} onSaveShipping={handleSaveShipping} />
            </TabsContent>

            <TabsContent value="listing" forceMount hidden={tab !== "listing"}>
              <ListingTab
                item={item}
                hasPhotos={hasPhotos}
                coverUrl={coverUrl}
                busy={busy}
                onGenerateListing={handleGenerateListing}
                onSaveListing={handleSaveListing}
                onPublish={handlePublish}
                onRefresh={refresh}
                onOpenTab={setTab}
              />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </div>
  );
}

function ItemPendingView({
  item,
  onRefresh,
}: {
  item: InventoryItem;
  onRefresh: () => Promise<void>;
}) {
  const router = useRouter();
  const { inventory, photos: photoRepo, userId } = useFlipKit();
  const [pendingBusy, setPendingBusy] = useState<"retrying" | "deleting" | null>(null);
  const status = inventoryStatusMeta[item.status];
  const stageLabel = describeProcessingStage(item.processingStage);

  async function handleRetry() {
    if (pendingBusy) return;
    setPendingBusy("retrying");
    try {
      const result = await postJson<{ started: boolean; itemId: string }>(
        "/api/capture/process",
        { itemId: item.id },
      );
      await onRefresh();
      if (result.started) {
        toast.success("Processing restarted", {
          description: "AI is working on this item in the background.",
        });
      } else {
        toast.info("Processing is already underway", {
          description: "This item is already being processed or is no longer waiting.",
        });
      }
    } catch (err) {
      toast.error("Could not restart processing", {
        description: errorMessage(err, "Please try again."),
      });
    } finally {
      setPendingBusy(null);
    }
  }

  async function handleDelete() {
    if (pendingBusy) return;
    setPendingBusy("deleting");
    try {
      await photoRepo.deleteByItem(userId, item.id);
      await inventory.delete(userId, item.id);
      toast.success("Item deleted");
      router.push("/inventory");
    } catch (err) {
      toast.error("Could not delete item", { description: errorMessage(err) });
      setPendingBusy(null);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[760px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-9">
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/inventory"
          className="inline-flex items-center gap-1.5 text-[13px] font-bold text-muted transition hover:text-forest"
        >
          <ArrowLeft className="size-4" /> Inventory
        </Link>
      </div>

      <header className="mt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={status.tone as BadgeTone}>
            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            {status.label}
          </Badge>
          <span className="text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
            {item.category.split(">").pop()?.trim() || "Uncategorized"}
          </span>
          <span className="text-line-strong">•</span>
          <span
            className="tabular text-[11px] font-semibold text-muted"
            data-testid="pending-item-sku"
          >
            {item.sku}
          </span>
        </div>
        <h1
          className="mt-2 max-w-4xl font-display text-[30px] leading-[1.05] font-semibold tracking-[-0.025em] text-ink sm:text-[38px]"
          data-testid="item-title"
        >
          {item.title}
        </h1>
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <span>Created {formatDate(item.createdAt)}</span>
          <span className="text-line-strong">•</span>
          <span>Updated {formatRelativeDate(item.updatedAt)}</span>
        </p>
      </header>

      <Card
        className="mt-6 overflow-hidden"
        data-testid="pending-item-view"
        aria-busy="true"
      >
        <div className="gradient-forest p-6 text-paper sm:p-8">
          <div className="flex items-start gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-lime">
              <Loader2 className="size-6 animate-spin" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-extrabold tracking-[0.18em] text-lime uppercase">
                AI processing
              </p>
              <h2 className="mt-1 font-display text-[26px] leading-tight font-semibold">
                AI is working in the background…
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-paper/80">
                FlipKit is analyzing your item, researching prices, and drafting the
                listing. Editing is locked until it finishes — this page updates
                automatically, and you can safely leave and come back from your inventory.
              </p>
              {stageLabel ? (
                <p
                  className="mt-3 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 text-xs font-semibold text-paper"
                  data-testid="processing-stage"
                >
                  Current stage: {stageLabel}
                </p>
              ) : null}
            </div>
          </div>
        </div>
        <div className="space-y-4 p-5 sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-relaxed text-muted">
              You can leave this page while AI works. Details, photos, pricing, and public
              share links unlock here as soon as processing finishes.
            </p>
            <Button asChild variant="secondary" className="shrink-0">
              <Link href="/inventory">
                <ArrowLeft className="size-4" /> Back to inventory
              </Link>
            </Button>
          </div>
          <div className="flex flex-col gap-3 border-t border-line/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-relaxed text-muted">
              Stuck on a stage? Retry processing or remove this pending item.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                type="button"
                variant="accent"
                loading={pendingBusy === "retrying"}
                disabled={pendingBusy !== null}
                onClick={() => void handleRetry()}
                data-testid="retry-processing"
              >
                {pendingBusy === "retrying" ? null : <RefreshCw className="size-4" />}
                Retry processing
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="dangerGhost"
                    disabled={pendingBusy !== null}
                    data-testid="delete-pending-item"
                  >
                    <Trash2 className="size-4" /> Delete item
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>Delete this pending item?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently removes{" "}
                    <strong className="font-semibold text-ink">{item.title}</strong> and
                    its photos from your workspace. Any processing still in progress will
                    be discarded. This cannot be undone.
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancelButton>Keep item</AlertDialogCancelButton>
                    <AlertDialogActionButton
                      destructive
                      onClick={() => void handleDelete()}
                    >
                      Delete permanently
                    </AlertDialogActionButton>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
        </div>
      </Card>

      <p role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        AI is processing this item in the background. Editing is locked until it finishes.
        {stageLabel ? ` Current stage: ${stageLabel}.` : ""}
      </p>
    </div>
  );
}

function ItemLoading() {
  return (
    <>
      <LoadingStatus label="Loading item details" />
      <div
        className="mx-auto w-full max-w-[1240px] space-y-5 px-4 py-6 sm:px-6 lg:px-10 lg:py-10"
        aria-hidden="true"
      >
        <div className="shimmer h-5 w-24 rounded-full" />
        <div className="shimmer h-10 w-3/4 max-w-2xl rounded-2xl" />
        <div className="grid gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] lg:gap-7">
          <div className="shimmer aspect-square w-full rounded-3xl" />
          <div className="space-y-4">
            <div className="shimmer h-11 w-full max-w-lg rounded-full" />
            <div className="shimmer h-96 w-full rounded-3xl" />
          </div>
        </div>
      </div>
    </>
  );
}
