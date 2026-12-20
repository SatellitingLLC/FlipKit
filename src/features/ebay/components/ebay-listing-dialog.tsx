"use client";

/* eslint-disable @next/next/no-img-element */
import {
  AlertTriangle,
  BadgeCheck,
  CircleDollarSign,
  ExternalLink,
  ImageOff,
  OctagonX,
  Pencil,
  RefreshCw,
  Sparkles,
  Tag,
  Wand2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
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
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, Input, InputAffix, Textarea } from "@/components/ui/input";
import { DemoNotice, Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate, formatMoney, parseMoneyToCents } from "@/lib/format";
import { buildManualEbayEditDraft, patchFromDraft } from "../edit-draft";
import type {
  EbayInventoryGateway,
  EbayListingAiEditDraft,
  EbayListingDetail,
} from "../types";

type EditForm = {
  title: string;
  price: string;
  description: string;
  conditionDescription: string;
};

function formFromDetail(detail: EbayListingDetail): EditForm {
  return {
    title: detail.title,
    price: (detail.priceCents / 100).toFixed(2),
    description: detail.description,
    conditionDescription: detail.conditionDescription ?? "",
  };
}

function formFromDraft(draft: EbayListingAiEditDraft): EditForm {
  return {
    title: draft.proposed.title,
    price: (draft.proposed.priceCents / 100).toFixed(2),
    description: draft.proposed.description,
    conditionDescription: draft.proposed.conditionDescription,
  };
}

function formatLabel(format: EbayListingDetail["format"]): string {
  if (format === "fixed_price") return "Fixed price";
  if (format === "auction") return "Auction";
  return "Format unknown";
}

function formatCountdown(timeLeft: string | null, endTime: string | null): string {
  if (endTime)
    return `Ends ${formatDate(endTime, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
  if (timeLeft) return timeLeft;
  return "End date unavailable";
}

export function EbayListingDialog({
  gateway,
  listingId,
  onClose,
  onChanged,
  onEnded,
}: {
  gateway: EbayInventoryGateway;
  listingId: string;
  onClose: () => void;
  onChanged: () => void;
  onEnded: (listingId: string) => void;
}) {
  const isDemo = gateway.mode === "demo";
  const [detail, setDetail] = useState<EbayListingDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [draft, setDraft] = useState<EbayListingAiEditDraft | null>(null);
  const [form, setForm] = useState<EditForm>({
    title: "",
    price: "",
    description: "",
    conditionDescription: "",
  });
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);
  const [ending, setEnding] = useState(false);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);
  const busy = draftLoading || applying || ending;

  useEffect(() => {
    let cancelled = false;
    gateway
      .get(listingId)
      .then((next) => {
        if (cancelled) return;
        setDetail(next);
        setForm(formFromDetail(next));
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(
          error instanceof Error ? error.message : "Could not load this eBay listing.",
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [gateway, listingId, reloadKey]);

  const parsedPrice = parseMoneyToCents(form.price);
  const priceInvalid =
    detail?.format === "fixed_price" && (parsedPrice === null || parsedPrice <= 0);
  const trimmedTitle = form.title.trim();
  const titleInvalid = trimmedTitle.length === 0 || trimmedTitle.length > 80;
  const trimmedDescription = form.description.trim();
  const descriptionInvalid =
    trimmedDescription.length === 0 || trimmedDescription.length > 20_000;

  const patch = useMemo(() => {
    if (!detail || !draft) return null;
    return patchFromDraft(detail, draft, {
      title: form.title,
      priceCents: parsedPrice,
      description: form.description,
      conditionDescription: form.conditionDescription,
    });
  }, [detail, draft, form, parsedPrice]);
  const hasChanges = Boolean(patch && Object.keys(patch).length > 0);

  async function generateAiDraft() {
    setDraftLoading(true);
    setDraftError(null);
    try {
      const next = await gateway.aiEdit(listingId);
      setDraft(next);
      setForm(formFromDraft(next));
    } catch (error) {
      setDraftError(
        error instanceof Error
          ? error.message
          : "Could not generate the AI refresh draft.",
      );
    } finally {
      setDraftLoading(false);
    }
  }

  function startManualEdit() {
    if (!detail) return;
    const manual = buildManualEbayEditDraft(detail);
    setDraft(manual);
    setDraftError(null);
    setForm({
      title: manual.proposed.title,
      price: (manual.proposed.priceCents / 100).toFixed(2),
      description: manual.proposed.description,
      conditionDescription: manual.proposed.conditionDescription,
    });
  }

  function discardDraft() {
    if (!detail) return;
    setDraft(null);
    setDraftError(null);
    setForm(formFromDetail(detail));
  }

  function requestClose() {
    if (busy) return;
    if (draft || hasChanges) {
      setConfirmCloseOpen(true);
      return;
    }
    onClose();
  }

  async function handleApply() {
    if (!detail || !draft || !patch) return;
    if (titleInvalid) {
      toast.error("Enter an eBay title between 1 and 80 characters.");
      return;
    }
    if (priceInvalid) {
      toast.error("Enter a valid asking price greater than $0.");
      return;
    }
    if (descriptionInvalid) {
      toast.error("Enter a listing description.");
      return;
    }
    if (!hasChanges) return;
    setApplying(true);
    try {
      const updated = await gateway.revise(detail.id, patch);
      setDetail(updated);
      setDraft(null);
      setForm(formFromDetail(updated));
      onChanged();
      toast.success(isDemo ? "Demo listing updated" : "eBay listing updated", {
        description: isDemo
          ? "Simulated in demo mode — nothing was sent to eBay."
          : `Applied ${Object.keys(patch).length} change${Object.keys(patch).length === 1 ? "" : "s"} to your live eBay listing.`,
      });
    } catch (error) {
      toast.error(
        isDemo ? "Could not update demo listing" : "eBay rejected the revision",
        {
          description: error instanceof Error ? error.message : "Please try again.",
          duration: 8000,
        },
      );
    } finally {
      setApplying(false);
    }
  }

  async function handleEnd() {
    if (!detail) return;
    setEnding(true);
    try {
      const result = await gateway.end(detail.id);
      toast.success(isDemo ? "Demo listing ended" : "eBay listing ended", {
        description: result.message,
      });
      onEnded(detail.id);
      onClose();
    } catch (error) {
      toast.error(
        isDemo ? "Could not end demo listing" : "eBay could not end the listing",
        {
          description: error instanceof Error ? error.message : "Please try again.",
          duration: 8000,
        },
      );
    } finally {
      setEnding(false);
    }
  }

  const originTone: BadgeTone = detail?.origin === "flipkit" ? "green" : "blue";
  const isManualDraft = draft?.source === "manual";

  return (
    <>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) requestClose();
        }}
      >
        <DialogContent
          className="sm:max-w-4xl"
          showClose={!busy}
          aria-busy={loading || busy}
          onEscapeKeyDown={(event) => {
            if (busy) {
              event.preventDefault();
              return;
            }
            if (draft || hasChanges) {
              event.preventDefault();
              setConfirmCloseOpen(true);
            }
          }}
          onInteractOutside={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          {loading ? (
            <div className="space-y-4" data-testid="ebay-detail-loading" aria-busy="true">
              <DialogHeader className="mb-0">
                <DialogTitle>Loading eBay listing</DialogTitle>
                <DialogDescription>
                  Fetching the listing title, price, details, and photos from eBay.
                </DialogDescription>
              </DialogHeader>
              <p role="status" aria-live="polite" className="sr-only">
                Loading eBay listing details…
              </p>
              <Skeleton className="h-7 w-2/3" />
              <Skeleton className="h-4 w-40" />
              <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
                <Skeleton className="aspect-square w-full rounded-2xl" />
                <div className="space-y-3">
                  <Skeleton className="h-5 w-full" />
                  <Skeleton className="h-5 w-4/5" />
                  <Skeleton className="h-24 w-full" />
                </div>
              </div>
            </div>
          ) : loadError || !detail ? (
            <div className="space-y-4" aria-busy="false">
              <DialogHeader>
                <DialogTitle>Could not open this listing</DialogTitle>
                <DialogDescription>
                  {loadError ?? "Listing unavailable."}
                </DialogDescription>
              </DialogHeader>
              <p role="status" aria-live="polite" className="sr-only">
                Could not load this eBay listing: {loadError ?? "Listing unavailable."}
              </p>
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  onClick={() => {
                    setLoading(true);
                    setLoadError(null);
                    setReloadKey((value) => value + 1);
                  }}
                >
                  <RefreshCw className="size-4" /> Try again
                </Button>
                <Button variant="ghost" onClick={onClose}>
                  Close
                </Button>
              </div>
            </div>
          ) : (
            <>
              <DialogHeader className="mb-2 gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={originTone}>
                    {detail.origin === "flipkit" ? (
                      <>
                        <BadgeCheck className="size-3" /> Created with FlipKit
                      </>
                    ) : (
                      "Imported from eBay"
                    )}
                  </Badge>
                  <Badge tone={detail.format === "fixed_price" ? "neutral" : "violet"}>
                    {formatLabel(detail.format)}
                  </Badge>
                  {detail.hasVariations ? (
                    <Badge tone="amber">Variation listing</Badge>
                  ) : null}
                  {isDemo ? (
                    <Badge tone="amber">Demo</Badge>
                  ) : (
                    <Badge tone="green">Live on eBay</Badge>
                  )}
                </div>
                <DialogTitle data-testid="ebay-detail-title">{detail.title}</DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-bold text-ink">
                    {formatMoney(detail.priceCents)}
                  </span>
                  <span>eBay item {detail.id}</span>
                  {detail.sku ? <span>SKU {detail.sku}</span> : null}
                  <span>{formatCountdown(detail.timeLeft, detail.endTime)}</span>
                  {detail.listingUrl ? (
                    <a
                      href={detail.listingUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-forest underline underline-offset-4"
                    >
                      View on eBay <ExternalLink className="size-3" />
                    </a>
                  ) : null}
                </DialogDescription>
              </DialogHeader>
              <p
                role="status"
                aria-live="polite"
                className="sr-only"
                data-testid="ebay-detail-announcement"
              >
                Loaded eBay listing: {detail.title}. Price{" "}
                {formatMoney(detail.priceCents)}.
              </p>
              <p
                role="status"
                aria-live="polite"
                className="sr-only"
                data-testid="ebay-action-status"
              >
                {draftLoading
                  ? "Generating AI refresh draft…"
                  : applying
                    ? isDemo
                      ? "Applying demo changes…"
                      : "Applying changes to eBay…"
                    : ending
                      ? isDemo
                        ? "Ending demo listing…"
                        : "Ending listing on eBay…"
                      : ""}
              </p>

              <div className="space-y-4">
                {isDemo ? (
                  <DemoNotice compact title="Demo listing — not connected to eBay">
                    {detail.listingUrl
                      ? "This sample listing is shown from FlipKit's demo marketplace."
                      : "Screenshots and listing IDs are synthetic. AI refresh, edits, and ending this listing are simulated in demo mode and persist in this browser for this signed-in demo user."}
                  </DemoNotice>
                ) : (
                  <Notice tone="info" compact title="Live eBay listing">
                    Changes you apply are sent to eBay using the connected seller account
                    and become visible to buyers immediately.
                  </Notice>
                )}

                {/* AI refresh entry or current read-only view */}
                {!draft ? (
                  <>
                    <Card className="overflow-hidden border-forest/20">
                      <div className="gradient-forest flex flex-col gap-4 p-5 text-paper sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-3.5">
                          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-lime">
                            <Wand2 className="size-5" />
                          </span>
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="font-display text-[22px] leading-none font-semibold">
                                AI Listing Refresh
                              </h3>
                              {isDemo ? <Badge tone="amber">Demo writer</Badge> : null}
                            </div>
                            <p className="mt-2 max-w-lg text-[13px] leading-relaxed text-paper/70">
                              Draft a stronger version of this listing with FlipKit&apos;s
                              formula: clearer title, structured description, candid
                              condition, search-ready specifics, and a comp-adjusted price
                              for fixed-price items. Nothing changes until you review and
                              apply it.
                            </p>
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                          <Button
                            variant="accent"
                            loading={draftLoading}
                            disabled={draftLoading}
                            onClick={() => void generateAiDraft()}
                            data-testid="generate-ai-refresh"
                          >
                            {!draftLoading ? <Sparkles className="size-4" /> : null}
                            {draftLoading
                              ? "Drafting refresh…"
                              : "Generate AI refresh draft"}
                          </Button>
                          <Button
                            variant="dark"
                            size="sm"
                            disabled={draftLoading}
                            onClick={startManualEdit}
                            data-testid="manual-edit"
                          >
                            <Pencil className="size-3.5" /> Edit manually instead
                          </Button>
                        </div>
                      </div>
                    </Card>

                    {draftError ? (
                      <Notice tone="danger" title="AI refresh could not be generated">
                        {draftError}
                      </Notice>
                    ) : null}

                    <div className="grid gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
                      <div className="overflow-hidden rounded-3xl border border-line bg-canvas">
                        <div className="aspect-square">
                          {detail.imageUrl ? (
                            <img
                              src={detail.imageUrl}
                              alt={detail.title}
                              className="size-full object-cover"
                            />
                          ) : (
                            <div className="gradient-warm paper-grid flex size-full flex-col items-center justify-center gap-1.5 text-tangerine-deep">
                              <ImageOff className="size-7" />
                              <span className="text-[10px] font-extrabold tracking-wide uppercase">
                                No photo on listing
                              </span>
                            </div>
                          )}
                        </div>
                        <div className="grid grid-cols-2 divide-x divide-line/70 border-t border-line/70 bg-paper text-center">
                          <div className="p-2.5">
                            <p className="text-[9px] font-extrabold tracking-wide text-muted uppercase">
                              Quantity
                            </p>
                            <p className="tabular text-sm font-bold">
                              {detail.quantityAvailable ?? detail.quantity}
                            </p>
                          </div>
                          <div className="p-2.5">
                            <p className="text-[9px] font-extrabold tracking-wide text-muted uppercase">
                              Watchers
                            </p>
                            <p className="tabular text-sm font-bold">
                              {detail.watchCount ?? "—"}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="min-w-0 space-y-3">
                        <div className="rounded-2xl border border-line bg-paper p-4">
                          <p className="text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
                            Current listing description
                          </p>
                          <p className="mt-2 max-h-56 overflow-y-auto text-[13px] leading-relaxed whitespace-pre-line text-ink/85">
                            {detail.description || "No description on this listing."}
                          </p>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="rounded-2xl bg-canvas/70 p-3.5">
                            <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                              Condition
                            </p>
                            <p className="mt-1 text-[13px] font-bold">
                              {detail.condition ?? "Not specified"}
                            </p>
                            {detail.conditionDescription ? (
                              <p className="mt-1 text-xs leading-relaxed text-muted">
                                {detail.conditionDescription}
                              </p>
                            ) : null}
                          </div>
                          <div className="rounded-2xl bg-canvas/70 p-3.5">
                            <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                              Category
                            </p>
                            <p className="mt-1 text-[13px] leading-snug font-bold">
                              {detail.categoryPath ??
                                detail.categoryName ??
                                "Uncategorized"}
                            </p>
                            {detail.categoryId ? (
                              <p className="mt-1 text-[11px] text-muted">
                                Category ID {detail.categoryId}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        <div className="rounded-2xl bg-canvas/70 p-3.5">
                          <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                            Item specifics ({detail.itemSpecifics.length})
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {detail.itemSpecifics.length === 0 ? (
                              <span className="text-xs text-muted">
                                No item specifics on this listing.
                              </span>
                            ) : (
                              detail.itemSpecifics.map((entry) => (
                                <span
                                  key={`${entry.name}-${entry.value}`}
                                  className="rounded-full border border-line bg-paper px-2.5 py-1 text-[11px] font-semibold text-ink"
                                >
                                  <span className="text-muted">{entry.name}:</span>{" "}
                                  {entry.value}
                                </span>
                              ))
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    {draft.demo ? (
                      <DemoNotice title="Demo refresh draft — review before applying">
                        {draft.disclaimer}
                      </DemoNotice>
                    ) : isManualDraft ? (
                      <Notice tone="info" title="Manual edit">
                        {draft.disclaimer}
                      </Notice>
                    ) : (
                      <Notice tone="info" title={`Draft from ${draft.modelLabel}`}>
                        {draft.disclaimer}
                      </Notice>
                    )}

                    {draftError ? (
                      <Notice tone="danger" title="The last refresh attempt failed">
                        {draftError}
                      </Notice>
                    ) : null}

                    {draft.warnings.length > 0 ? (
                      <Notice tone="warning" title="Refresh notes">
                        <ul className="list-disc space-y-1 pl-4">
                          {draft.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      </Notice>
                    ) : null}

                    <div className="rounded-2xl border border-line bg-paper p-4">
                      <p className="text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
                        What this draft changes
                      </p>
                      <p className="mt-1.5 text-[13px] leading-relaxed text-ink/85">
                        {draft.summary}
                      </p>
                    </div>

                    {draft.changes.length > 0 ? (
                      <Card data-testid="draft-changes">
                        <CardHeader className="pb-3">
                          <CardTitle className="flex items-center justify-between gap-3">
                            <span className="flex items-center gap-2">
                              <Sparkles className="size-4 text-forest" /> Proposed changes
                            </span>
                            <Badge tone="lime">{draft.changes.length}</Badge>
                          </CardTitle>
                          <CardDescription>
                            Before and after — edit the fields below before applying
                            anything.
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          {draft.changes.map((change) => (
                            <div
                              key={change.field}
                              className="rounded-2xl border border-line bg-canvas/45 p-3.5"
                              data-testid={`change-${change.field}`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-xs font-extrabold tracking-wide text-ink uppercase">
                                  {change.label}
                                </p>
                                <span className="text-[11px] text-muted">
                                  {change.reason}
                                </span>
                              </div>
                              <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                                <div className="rounded-xl bg-paper/80 p-2.5">
                                  <p className="text-[9px] font-extrabold tracking-wide text-muted uppercase">
                                    Before
                                  </p>
                                  <p className="mt-1 max-h-24 overflow-y-auto text-xs leading-relaxed whitespace-pre-line text-muted line-through decoration-muted-soft/60">
                                    {change.before}
                                  </p>
                                </div>
                                <div className="rounded-xl border border-success/15 bg-success-soft/50 p-2.5">
                                  <p className="text-[9px] font-extrabold tracking-wide text-success uppercase">
                                    After
                                  </p>
                                  <p className="mt-1 max-h-24 overflow-y-auto text-xs leading-relaxed whitespace-pre-line text-ink">
                                    {change.after}
                                  </p>
                                </div>
                              </div>
                            </div>
                          ))}
                        </CardContent>
                      </Card>
                    ) : null}

                    {draft.pricing ? (
                      <Card data-testid="draft-pricing" className="overflow-hidden">
                        <CardHeader className="pb-3">
                          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                            <span className="flex items-center gap-2">
                              <CircleDollarSign className="size-4 text-forest" /> FlipKit
                              price formula
                            </span>
                            <Badge
                              tone={
                                draft.pricing.researchSource === "demo" ? "amber" : "blue"
                              }
                            >
                              {draft.pricing.researchSource === "demo"
                                ? "Demo comps"
                                : "eBay active listings"}
                            </Badge>
                          </CardTitle>
                          <CardDescription>
                            {draft.pricing.researchSource === "demo"
                              ? "Synthetic sold comps from FlipKit's demo catalog — not live market data."
                              : "Live eBay asking prices (active listings, not sold comps)."}
                          </CardDescription>
                        </CardHeader>
                        <CardContent className="space-y-3">
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <div className="rounded-2xl bg-canvas/70 p-3">
                              <p className="text-[9px] font-extrabold tracking-wide text-muted uppercase">
                                Current
                              </p>
                              <p className="tabular mt-1 font-display text-lg leading-none font-semibold">
                                {formatMoney(draft.pricing.currentCents)}
                              </p>
                            </div>
                            <div className="rounded-2xl bg-forest p-3 text-paper">
                              <p className="text-[9px] font-extrabold tracking-wide text-lime uppercase">
                                Formula suggested
                              </p>
                              <p className="tabular mt-1 font-display text-lg leading-none font-semibold text-lime">
                                {formatMoney(draft.pricing.suggestedPriceCents)}
                              </p>
                            </div>
                            <div className="rounded-2xl bg-canvas/70 p-3">
                              <p className="text-[9px] font-extrabold tracking-wide text-muted uppercase">
                                Quick sale
                              </p>
                              <p className="tabular mt-1 font-display text-lg leading-none font-semibold">
                                {formatMoney(draft.pricing.quickSaleCents)}
                              </p>
                            </div>
                            <div className="rounded-2xl bg-canvas/70 p-3">
                              <p className="text-[9px] font-extrabold tracking-wide text-muted uppercase">
                                Patient seller
                              </p>
                              <p className="tabular mt-1 font-display text-lg leading-none font-semibold">
                                {formatMoney(draft.pricing.highCents)}
                              </p>
                            </div>
                          </div>
                          <ul className="space-y-1 text-xs leading-relaxed text-muted">
                            {draft.pricing.rationale.map((line) => (
                              <li key={line} className="flex gap-1.5">
                                <span className="text-tangerine">•</span>
                                {line}
                              </li>
                            ))}
                          </ul>
                          {detail.format === "fixed_price" &&
                          parsedPrice !== draft.pricing.suggestedPriceCents ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() =>
                                setForm((current) => ({
                                  ...current,
                                  price: (
                                    draft.pricing!.suggestedPriceCents / 100
                                  ).toFixed(2),
                                }))
                              }
                            >
                              <Tag className="size-3.5" /> Use{" "}
                              {formatMoney(draft.pricing.suggestedPriceCents)}
                            </Button>
                          ) : null}
                          {detail.format !== "fixed_price" ? (
                            <p className="text-[11px] text-muted">
                              {formatLabel(detail.format)} listing — FlipKit keeps the
                              current price unchanged.
                            </p>
                          ) : null}
                        </CardContent>
                      </Card>
                    ) : null}

                    <Card className="border-forest/20">
                      <CardHeader className="pb-3">
                        <CardTitle className="flex items-center justify-between gap-3">
                          <span className="flex items-center gap-2">
                            <Pencil className="size-4 text-forest" /> Review &amp; edit
                            draft
                          </span>
                          <Badge
                            tone={
                              draft.demo ? "amber" : isManualDraft ? "neutral" : "green"
                            }
                          >
                            {draft.demo
                              ? "Demo draft"
                              : isManualDraft
                                ? "Manual draft"
                                : draft.modelLabel}
                          </Badge>
                        </CardTitle>
                        <CardDescription>
                          These are the values that will be sent when you apply. Title,
                          price, condition description, and description can be edited
                          below; proposed item specifics are applied as listed and are not
                          editable in this dialog.
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <Field label="eBay title" htmlFor="ebay-draft-title">
                          <div>
                            <Input
                              id="ebay-draft-title"
                              data-testid="ebay-draft-title"
                              value={form.title}
                              maxLength={80}
                              className="focus:ring-forest focus:ring-offset-2"
                              aria-invalid={titleInvalid || undefined}
                              aria-describedby={
                                titleInvalid
                                  ? "ebay-draft-title-error"
                                  : "ebay-draft-title-hint"
                              }
                              onChange={(event) =>
                                setForm((current) => ({
                                  ...current,
                                  title: event.target.value,
                                }))
                              }
                            />
                            <div className="mt-1 flex justify-end">
                              <span className="tabular text-[11px] font-bold text-muted">
                                {form.title.trim().length}/80
                              </span>
                            </div>
                            {titleInvalid ? (
                              <p
                                id="ebay-draft-title-error"
                                role="alert"
                                className="text-xs font-medium text-danger"
                              >
                                Enter an eBay title between 1 and 80 characters.
                              </p>
                            ) : (
                              <p
                                id="ebay-draft-title-hint"
                                className="text-xs leading-relaxed text-muted"
                              >
                                Up to 80 characters. Front-load brand, model, and key
                                attributes.
                              </p>
                            )}
                          </div>
                        </Field>

                        <div className="grid gap-3 sm:grid-cols-[minmax(0,0.42fr)_minmax(0,1fr)]">
                          <Field label="Asking price" htmlFor="ebay-draft-price">
                            <div>
                              <InputAffix
                                id="ebay-draft-price"
                                data-testid="ebay-draft-price"
                                prefix="$"
                                inputMode="decimal"
                                value={form.price}
                                disabled={detail.format !== "fixed_price"}
                                className="focus-within:ring-forest focus-within:ring-offset-2"
                                aria-invalid={priceInvalid || undefined}
                                aria-describedby={
                                  priceInvalid
                                    ? "ebay-draft-price-error"
                                    : detail.format === "fixed_price"
                                      ? undefined
                                      : "ebay-draft-price-hint"
                                }
                                onChange={(event) =>
                                  setForm((current) => ({
                                    ...current,
                                    price: event.target.value,
                                  }))
                                }
                              />
                              {priceInvalid ? (
                                <p
                                  id="ebay-draft-price-error"
                                  role="alert"
                                  className="mt-1 text-xs font-medium text-danger"
                                >
                                  Enter a price greater than $0.
                                </p>
                              ) : detail.format !== "fixed_price" ? (
                                <p
                                  id="ebay-draft-price-hint"
                                  className="mt-1 text-xs leading-relaxed text-muted"
                                >
                                  Price edits are not supported for this listing format.
                                </p>
                              ) : null}
                            </div>
                          </Field>
                          <Field
                            label="Condition description"
                            htmlFor="ebay-draft-condition"
                            hint="Shown next to the condition on eBay."
                          >
                            <Textarea
                              id="ebay-draft-condition"
                              data-testid="ebay-draft-condition"
                              value={form.conditionDescription}
                              rows={3}
                              maxLength={1000}
                              onChange={(event) =>
                                setForm((current) => ({
                                  ...current,
                                  conditionDescription: event.target.value,
                                }))
                              }
                              className="min-h-24 focus:ring-forest focus:ring-offset-2"
                            />
                          </Field>
                        </div>

                        <Field label="Description" htmlFor="ebay-draft-description">
                          <div>
                            <Textarea
                              id="ebay-draft-description"
                              data-testid="ebay-draft-description"
                              value={form.description}
                              rows={14}
                              maxLength={20_000}
                              aria-invalid={descriptionInvalid || undefined}
                              aria-describedby={
                                descriptionInvalid
                                  ? "ebay-draft-description-error"
                                  : "ebay-draft-description-hint"
                              }
                              onChange={(event) =>
                                setForm((current) => ({
                                  ...current,
                                  description: event.target.value,
                                }))
                              }
                              className="min-h-72 leading-relaxed focus:ring-forest focus:ring-offset-2"
                            />
                            {descriptionInvalid ? (
                              <p
                                id="ebay-draft-description-error"
                                role="alert"
                                className="mt-1 text-xs font-medium text-danger"
                              >
                                Enter a description up to 20,000 characters.
                              </p>
                            ) : (
                              <p
                                id="ebay-draft-description-hint"
                                className="mt-1 text-xs leading-relaxed text-muted"
                              >
                                Plain text is converted to clean eBay-safe HTML
                                (paragraphs and line breaks) when applied.
                              </p>
                            )}
                          </div>
                        </Field>

                        <div className="rounded-2xl bg-canvas/70 p-3.5">
                          <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                            Proposed item specifics (applied as listed) —{" "}
                            {draft.proposed.itemSpecifics.length}
                          </p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {draft.proposed.itemSpecifics.map((entry) => (
                              <span
                                key={`${entry.name}-${entry.value}`}
                                className="rounded-full border border-line bg-paper px-2.5 py-1 text-[11px] font-semibold text-ink"
                              >
                                <span className="text-muted">{entry.name}:</span>{" "}
                                {entry.value}
                              </span>
                            ))}
                          </div>
                          {draft.proposed.keywords.length > 0 ? (
                            <>
                              <p className="mt-3 text-[10px] font-extrabold tracking-wide text-muted uppercase">
                                Keyword ideas (reference only)
                              </p>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {draft.proposed.keywords.map((keyword) => (
                                  <span
                                    key={keyword}
                                    className="rounded-full bg-sage px-2.5 py-1 text-[11px] font-semibold text-forest"
                                  >
                                    {keyword}
                                  </span>
                                ))}
                              </div>
                            </>
                          ) : null}
                        </div>

                        <div className="flex flex-col-reverse gap-2 border-t border-line/70 pt-4 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={discardDraft}
                              disabled={applying}
                              data-testid="discard-draft"
                            >
                              Discard draft
                            </Button>
                            {!isManualDraft ? (
                              <Button
                                type="button"
                                variant="ghost"
                                loading={draftLoading}
                                disabled={draftLoading || applying}
                                onClick={() => void generateAiDraft()}
                                data-testid="regenerate-ai-refresh"
                              >
                                <RefreshCw className="size-3.5" /> Regenerate
                              </Button>
                            ) : null}
                          </div>

                          {isDemo ? (
                            <Button
                              type="button"
                              variant="accent"
                              loading={applying}
                              disabled={
                                !hasChanges ||
                                priceInvalid ||
                                titleInvalid ||
                                descriptionInvalid ||
                                applying
                              }
                              onClick={() => void handleApply()}
                              data-testid="apply-draft"
                            >
                              {!applying ? <CheckIcon /> : null}
                              Apply demo changes
                            </Button>
                          ) : (
                            <AlertDialog>
                              <AlertDialogTrigger asChild>
                                <Button
                                  type="button"
                                  variant="accent"
                                  loading={applying}
                                  disabled={
                                    !hasChanges ||
                                    priceInvalid ||
                                    titleInvalid ||
                                    descriptionInvalid ||
                                    applying
                                  }
                                  data-testid="apply-draft"
                                >
                                  {!applying ? <CheckIcon /> : null}
                                  Apply changes to eBay
                                </Button>
                              </AlertDialogTrigger>
                              <AlertDialogContent>
                                <AlertDialogTitle>
                                  Apply changes to your live eBay listing?
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                  This revises listing {detail.id} on eBay right now. Your
                                  draft title, description, condition details, item
                                  specifics, and price are sent to eBay, and those changes
                                  become visible to buyers immediately. Review the draft
                                  fields one more time before continuing.
                                </AlertDialogDescription>
                                <AlertDialogFooter>
                                  <AlertDialogCancelButton>
                                    Keep reviewing
                                  </AlertDialogCancelButton>
                                  <AlertDialogActionButton
                                    onClick={() => void handleApply()}
                                  >
                                    Apply to eBay
                                  </AlertDialogActionButton>
                                </AlertDialogFooter>
                              </AlertDialogContent>
                            </AlertDialog>
                          )}
                        </div>
                        {!hasChanges &&
                        !priceInvalid &&
                        !titleInvalid &&
                        !descriptionInvalid ? (
                          <p className="text-right text-[11px] text-muted">
                            No changes compared with the current listing yet.
                          </p>
                        ) : null}
                        {titleInvalid || descriptionInvalid || priceInvalid ? (
                          <p className="text-right text-[11px] font-semibold text-danger">
                            Fix the highlighted fields before applying.
                          </p>
                        ) : null}
                      </CardContent>
                    </Card>
                  </>
                )}

                {/* End listing — always available once detail is loaded */}
                <div className="flex flex-col gap-2 rounded-2xl border border-danger/15 bg-danger-soft/35 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-start gap-2.5">
                    <OctagonX className="mt-0.5 size-4 shrink-0 text-danger" />
                    <div>
                      <p className="text-[13px] font-bold text-ink">
                        {isDemo ? "End demo listing" : "End listing early"}
                      </p>
                      <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                        {isDemo
                          ? "Removes this simulated listing from your demo seller account."
                          : "Ends the active listing on eBay before its scheduled end time. Buyers can no longer purchase it."}
                      </p>
                    </div>
                  </div>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="dangerGhost"
                        size="sm"
                        loading={ending}
                        disabled={busy}
                        data-testid="end-listing"
                      >
                        <OctagonX className="size-3.5" /> End listing
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogTitle>
                        {isDemo ? "End this demo listing?" : "End this listing on eBay?"}
                      </AlertDialogTitle>
                      <AlertDialogDescription>
                        {isDemo
                          ? `This removes “${detail.title}” from the demo seller account. It is only a demo simulation and can be restored with Reset demo data in the eBay workspace.`
                          : `This ends eBay listing ${detail.id} (“${detail.title}”) immediately. It cannot be undone — you would need to relist or create a new listing. The change is sent to eBay now.`}
                      </AlertDialogDescription>
                      <AlertDialogFooter>
                        <AlertDialogCancelButton>Keep listing</AlertDialogCancelButton>
                        <AlertDialogActionButton
                          destructive
                          onClick={() => void handleEnd()}
                        >
                          {isDemo ? "End demo listing" : "End listing on eBay"}
                        </AlertDialogActionButton>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
                {isDemo ? (
                  <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-soft">
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                    Demo refresh drafts, revisions, and endings never contact eBay. Live
                    mode uses the server&apos;s eBay Sell + Trading API credentials.
                  </p>
                ) : (
                  <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-soft">
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                    Live mode sends applied listing changes and end-listing requests to
                    eBay.
                  </p>
                )}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={confirmCloseOpen}
        onOpenChange={(open) => {
          if (!open) setConfirmCloseOpen(false);
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>Discard draft and close?</AlertDialogTitle>
          <AlertDialogDescription>
            You have an unsaved draft for this listing. Closing now discards your edits;
            nothing has been sent to eBay.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancelButton>Keep editing</AlertDialogCancelButton>
            <AlertDialogActionButton
              destructive
              onClick={() => {
                setConfirmCloseOpen(false);
                onClose();
              }}
            >
              Discard and close
            </AlertDialogActionButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="none" className="size-4" aria-hidden="true">
      <path
        d="m4.5 10.5 3.4 3.4 7.6-7.8"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
