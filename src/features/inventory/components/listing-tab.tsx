"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Circle,
  Copy,
  Download,
  ExternalLink,
  FileText,
  History,
  ListChecks,
  Plus,
  RefreshCw,
  Rocket,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useId, useState } from "react";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, Input, InputAffix, Select, Textarea } from "@/components/ui/input";
import { DemoNotice, Notice } from "@/components/ui/notice";
import { conditionGradeMeta } from "@/features/condition/types";
import {
  MAX_LISTING_TITLE_LENGTH,
  MIN_DESCRIPTION_LENGTH,
  checkListingReadiness,
} from "@/features/listings/generation";
import type {
  ListingDraft,
  ListingReadinessCheck,
  MarketplacePublication,
} from "@/features/listings/types";
import { formatDate, formatMoney, parseMoneyToCents } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { InventoryItem } from "../types";
import {
  candidateItemFromForm,
  getListingReadinessChecks,
  getPublicationStatus,
  getPublishBlockReason,
  listingFormFromListing,
  validateListingForm,
  type ListingFieldKey,
  type ListingFormState,
} from "./form-validation";

export function ListingReadinessCard({
  item,
  hasPhotos,
  includeLive,
  checks: providedChecks,
  className,
}: {
  item: InventoryItem;
  hasPhotos: boolean;
  includeLive: boolean;
  checks?: ListingReadinessCheck[];
  className?: string;
}) {
  const checks = providedChecks ?? checkListingReadiness(item, hasPhotos);
  const shown = checks.filter((check) => {
    if (check.requiredFor === "draft") return true;
    if (check.id === "publicPhotos") return false; // covered by the draft photo check
    return includeLive;
  });
  const passed = shown.filter((check) => check.passed).length;
  const percent = shown.length > 0 ? Math.round((passed / shown.length) * 100) : 0;

  return (
    <Card className={className}>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="size-4 text-forest" /> Listing readiness
          </CardTitle>
          <span className="tabular text-xs font-extrabold text-forest">
            {passed}/{shown.length}
          </span>
        </div>
        <div
          className="mt-2 h-1.5 overflow-hidden rounded-full bg-canvas"
          role="progressbar"
          aria-label="Listing readiness"
          aria-valuemin={0}
          aria-valuemax={shown.length}
          aria-valuenow={passed}
          aria-valuetext={`${passed} of ${shown.length} readiness checks passed`}
        >
          <div
            aria-hidden="true"
            className={cn(
              "h-full rounded-full transition-[width] duration-500",
              percent === 100 ? "bg-success" : "bg-tangerine",
            )}
            style={{ width: `${percent}%` }}
          />
        </div>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2.5">
          {shown.map((check) => (
            <li key={check.id} className="flex items-start gap-2.5 text-xs leading-snug">
              {check.passed ? (
                <span
                  className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-success text-white"
                  aria-hidden="true"
                >
                  <Check className="size-2.5" strokeWidth={3} />
                </span>
              ) : (
                <Circle
                  className="mt-0.5 size-4 shrink-0 text-muted"
                  aria-hidden="true"
                />
              )}
              <div className="min-w-0">
                <p
                  className={cn(
                    "font-semibold",
                    check.passed ? "text-ink/80" : "text-ink",
                  )}
                >
                  <span className="sr-only">
                    {check.passed ? "Passed: " : "Needs attention: "}
                  </span>
                  {check.label}
                  {check.requiredFor === "live" ? (
                    <span className="ml-1.5 rounded-full bg-lilac px-1.5 py-0.5 text-[9px] font-extrabold tracking-wide text-[#58458f] uppercase">
                      Live
                    </span>
                  ) : null}
                </p>
                {!check.passed ? (
                  <p className="mt-0.5 text-[11px] text-muted">{check.hint}</p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function ListingTab({
  item,
  hasPhotos,
  coverUrl,
  busy,
  onGenerateListing,
  onSaveListing,
  onPublish,
  onRefresh,
  onOpenTab,
}: {
  item: InventoryItem;
  hasPhotos: boolean;
  coverUrl: string | null;
  busy: string | null;
  onGenerateListing: () => Promise<void>;
  onSaveListing: (listing: ListingDraft) => Promise<void>;
  onPublish: (listing: ListingDraft) => Promise<MarketplacePublication>;
  onRefresh?: () => Promise<void> | void;
  onOpenTab: (tab: string) => void;
}) {
  const { config } = useFlipKit();
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;
  const listing = item.listing;
  const [form, setForm] = useState<ListingFormState>(() =>
    listingFormFromListing(listing),
  );
  const [saving, setSaving] = useState(false);
  const [publishIssue, setPublishIssue] = useState<{
    tone: "warning" | "info" | "danger";
    title: string;
    message: string;
  } | null>(null);
  const syncToken = `${item.id}:${item.listing?.updatedAt ?? "none"}`;
  const [syncedToken, setSyncedToken] = useState(syncToken);
  if (syncedToken !== syncToken) {
    // Sync the editor when a draft is generated, saved, or replaced.
    setSyncedToken(syncToken);
    setForm(listingFormFromListing(item.listing));
  }

  const generated = listing !== null;
  const currentFormJson = generated && listing ? JSON.stringify(form) : "";
  const savedFormJson =
    generated && listing ? JSON.stringify(listingFormFromListing(listing)) : "";
  const dirty = generated && currentFormJson !== savedFormJson;
  const titleLength = form.title.trim().length;
  const descriptionLength = form.description.trim().length;
  const previewPrice = parseMoneyToCents(form.price);
  const gradeLabel = conditionGradeMeta[item.conditionGrade].label;
  const marketplace = config.providers.marketplace;
  const isLiveMarketplace = marketplace.id === "ebay" && !marketplace.demo;
  const includeLiveChecks = isLiveMarketplace;
  const generating = busy === "listing";
  const publishing = busy === "publishing";
  const publishMode = isLiveMarketplace ? "live" : "demo";

  function update<K extends keyof ListingFormState>(key: K, value: ListingFormState[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function focusInvalidField(key: ListingFieldKey | null) {
    if (!key) return;
    const ids: Record<ListingFieldKey, string> = {
      title: fieldId("title"),
      price: fieldId("price"),
      description: fieldId("description"),
      categoryPath: fieldId("category"),
      categoryId: fieldId("category-id"),
      conditionDescription: fieldId("condition"),
      itemSpecifics: fieldId("item-specifics-error"),
      keywords: fieldId("keywords"),
      returns: fieldId("returns"),
      shippingStrategy: fieldId("shipping"),
    };
    document.getElementById(ids[key])?.focus();
  }

  async function handleSave(): Promise<ListingDraft | null> {
    if (!listing) return null;
    const built = validateListingForm(listing, form);
    if (!built.ok) {
      focusInvalidField(built.firstInvalid);
      const message =
        (built.firstInvalid && built.errors[built.firstInvalid]) ||
        "Check the highlighted fields.";
      toast.error("Check your listing draft", { description: message });
      return null;
    }
    setSaving(true);
    try {
      await onSaveListing(built.listing);
      toast.success("Listing draft saved");
      return built.listing;
    } catch (error) {
      toast.error("Could not save listing draft", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handlePublish() {
    if (!listing) return;
    const built = validateListingForm(listing, form);
    if (!built.ok) {
      focusInvalidField(built.firstInvalid);
      toast.error("Check your listing draft", {
        description:
          (built.firstInvalid && built.errors[built.firstInvalid]) ||
          "Check the highlighted fields.",
      });
      return;
    }
    const blockReason = getPublishBlockReason(item, {
      hasPhotos,
      mode: publishMode,
      dirty,
      validation: built,
      form,
    });
    if (blockReason) {
      toast.error("Cannot publish yet", { description: blockReason });
      return;
    }
    setPublishIssue(null);
    try {
      const publication = await onPublish(built.listing);
      if (publication.mode === "demo") {
        toast.success("Demo publish complete", {
          description: "Nothing was sent to eBay. This item is marked as Demo listed.",
        });
      } else {
        toast.success("Published to eBay", {
          description: `Listing ${publication.externalId ?? ""} is live.`,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Please try again.";
      if (/already in progress/i.test(message)) {
        setPublishIssue({
          tone: "warning",
          title: "Publish already in progress",
          message:
            "A publish attempt is already in progress for this item. Wait for it to finish, then refresh and try again.",
        });
      } else if (/demo-only|cannot be published to live eBay/i.test(message)) {
        setPublishIssue({
          tone: "warning",
          title: "Demo draft cannot be published live",
          message,
        });
      } else if (/already (published|has a recorded publication)/i.test(message)) {
        setPublishIssue({
          tone: "info",
          title: "Listing already published",
          message,
        });
      } else {
        setPublishIssue({
          tone: "danger",
          title: isLiveMarketplace ? "eBay publish failed" : "Demo publish failed",
          message,
        });
        toast.error(isLiveMarketplace ? "eBay publish failed" : "Demo publish failed", {
          description: message,
          duration: 8000,
        });
      }
      if (isLiveMarketplace) void onRefresh?.();
    }
  }

  async function handleCopy() {
    const text = `${form.title}\n\n${form.description}`;
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Listing text copied");
    } catch {
      toast.error("Clipboard is unavailable in this browser.");
    }
  }

  function handleExport() {
    const payload = {
      title: form.title,
      price: previewPrice !== null ? previewPrice / 100 : null,
      currency: "USD",
      categoryPath: form.categoryPath,
      categoryId: form.categoryId || null,
      condition: gradeLabel,
      conditionDescription: form.conditionDescription,
      description: form.description,
      itemSpecifics: form.itemSpecifics.filter((s) => s.name && s.value),
      keywords: form.keywords
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean),
      shippingStrategy: form.shippingStrategy,
      returns: form.returns,
      source: listing?.source,
      demo: listing?.demo,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${item.sku.toLowerCase()}-listing.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    toast.success("Listing JSON downloaded");
  }

  if (!listing) {
    return (
      <div className="space-y-5">
        <ListingReadinessCard
          item={item}
          hasPhotos={hasPhotos}
          includeLive={includeLiveChecks}
        />
        <Card className="overflow-hidden">
          <div className="paper-grid flex flex-col items-center px-5 py-12 text-center">
            <span className="flex size-14 items-center justify-center rounded-3xl bg-forest text-lime">
              <FileText className="size-6" />
            </span>
            <h2 className="mt-4 font-display text-2xl font-semibold">
              Turn this item into a listing draft
            </h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
              FlipKit combines your photos, condition notes, pricing, and shipping plan
              into a marketplace-ready draft with a title, description, item specifics,
              and keywords. You stay in control of every word.
            </p>
            <Button
              variant="accent"
              className="mt-5"
              loading={generating}
              disabled={busy !== null && !generating}
              onClick={() => void onGenerateListing()}
              data-testid="generate-listing"
            >
              <Sparkles className="size-4" /> Generate listing draft
            </Button>
            {!item.aiAnalysis ? (
              <button
                type="button"
                onClick={() => onOpenTab("overview")}
                className="mt-3 cursor-pointer text-xs font-bold text-forest underline underline-offset-4"
              >
                Tip: run analysis first for richer copy
              </button>
            ) : null}
          </div>
        </Card>
      </div>
    );
  }

  const publication = item.publication;
  const validation = validateListingForm(listing, form);
  const fieldErrors = validation.errors;
  const readinessChecks = getListingReadinessChecks(item, form, hasPhotos);
  const candidateItem = candidateItemFromForm(item, form);
  const publishBlockReason = getPublishBlockReason(item, {
    hasPhotos,
    mode: publishMode,
    dirty,
    validation,
    form,
  });
  const canPublish = publishBlockReason === null && Boolean(candidateItem.listing);
  const demoLiveBadge = listing.demo
    ? "Demo draft"
    : listing.source === "manual"
      ? "Manual draft"
      : listing.source === "opencode"
        ? "OpenCode draft"
        : listing.source === "openrouter"
          ? "OpenRouter draft"
          : "AI draft";

  return (
    <div className="space-y-5">
      {listing.demo ? (
        <DemoNotice title="Demo listing draft — review before copying">
          {listing.disclaimer ??
            "This draft was written by FlipKit's deterministic demo writer. Review every claim before use."}
        </DemoNotice>
      ) : (
        <Notice tone="info" title="AI-assisted listing draft">
          {listing.disclaimer ??
            "Review every claim, measurement, and policy before publishing."}
        </Notice>
      )}

      <ListingReadinessCard
        item={item}
        hasPhotos={hasPhotos}
        includeLive={includeLiveChecks}
        checks={readinessChecks}
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)]">
        {/* Editor */}
        <Card>
          <CardHeader className="flex-row items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <FileText className="size-4 text-forest" /> Listing editor
              </CardTitle>
              <CardDescription className="mt-1">
                Last saved{" "}
                {formatDate(listing.updatedAt, {
                  month: "short",
                  day: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </CardDescription>
            </div>
            <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
              <Badge tone={listing.demo ? "amber" : "green"}>{demoLiveBadge}</Badge>
              {dirty ? <Badge tone="orange">Unsaved</Badge> : null}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <Field
              label="Listing title"
              htmlFor={fieldId("title")}
              error={fieldErrors.title}
              hint="Front-load brand, model, and key details. Marketplaces cut titles at 80 characters."
            >
              <Input
                id={fieldId("title")}
                value={form.title}
                onChange={(event) => update("title", event.target.value)}
                maxLength={MAX_LISTING_TITLE_LENGTH}
                placeholder="What are you selling?"
                data-testid="listing-title"
              />
              <div className="flex justify-end">
                <span
                  className={cn(
                    "tabular text-[11px] font-bold",
                    titleLength > MAX_LISTING_TITLE_LENGTH - 8
                      ? "text-tangerine-deep"
                      : "text-muted",
                  )}
                  data-testid="title-counter"
                >
                  {titleLength}/{MAX_LISTING_TITLE_LENGTH}
                </span>
              </div>
            </Field>

            <div className="grid gap-3 sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
              <Field
                label="Asking price"
                htmlFor={fieldId("price")}
                error={fieldErrors.price}
              >
                <InputAffix
                  id={fieldId("price")}
                  prefix="$"
                  inputMode="decimal"
                  value={form.price}
                  onChange={(event) => update("price", event.target.value)}
                  placeholder="0.00"
                  data-testid="listing-price"
                />
              </Field>
              <Field label="Shipping strategy" htmlFor={fieldId("shipping")}>
                <Select
                  id={fieldId("shipping")}
                  value={form.shippingStrategy}
                  onChange={(event) =>
                    update(
                      "shippingStrategy",
                      event.target.value as ListingFormState["shippingStrategy"],
                    )
                  }
                >
                  <option value="buyer_pays">Buyer pays calculated shipping</option>
                  <option value="free_shipping">Free shipping (absorb label cost)</option>
                </Select>
              </Field>
            </div>

            <Field
              label="Category"
              htmlFor={fieldId("category")}
              error={fieldErrors.categoryPath}
              hint="Marketplace category path used in the draft."
            >
              <Input
                id={fieldId("category")}
                value={form.categoryPath}
                onChange={(event) => update("categoryPath", event.target.value)}
                placeholder="e.g. Cameras & Photo > Film Cameras"
              />
            </Field>

            <Field
              label="eBay category ID"
              htmlFor={fieldId("category-id")}
              error={fieldErrors.categoryId}
              hint={
                isLiveMarketplace
                  ? "Required for live eBay publishing. Find it in eBay's category lookup for your exact category."
                  : "Only needed when you connect live eBay publishing. Demo publish does not use it."
              }
            >
              <Input
                id={fieldId("category-id")}
                value={form.categoryId}
                onChange={(event) =>
                  update("categoryId", event.target.value.replace(/[^\d]/g, ""))
                }
                inputMode="numeric"
                placeholder="e.g. 15230"
                maxLength={20}
              />
            </Field>

            <Field
              label="Condition description"
              htmlFor={fieldId("condition")}
              error={fieldErrors.conditionDescription}
              hint="Shown next to the condition grade on marketplaces."
            >
              <Textarea
                id={fieldId("condition")}
                value={form.conditionDescription}
                onChange={(event) => update("conditionDescription", event.target.value)}
                rows={3}
              />
            </Field>

            <Field
              label="Description"
              htmlFor={fieldId("description")}
              error={fieldErrors.description}
              hint={`${descriptionLength} characters · aim for at least ${MIN_DESCRIPTION_LENGTH}. Clear paragraphs outperform one giant block.`}
            >
              <Textarea
                id={fieldId("description")}
                value={form.description}
                onChange={(event) => update("description", event.target.value)}
                rows={14}
                className="min-h-72 leading-relaxed font-medium"
                data-testid="listing-description"
              />
            </Field>

            <div>
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-[13px] font-bold text-ink">Item specifics</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Structured fields buyers use to filter searches.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    update("itemSpecifics", [
                      ...form.itemSpecifics,
                      { name: "", value: "" },
                    ])
                  }
                  disabled={form.itemSpecifics.length >= 30}
                >
                  <Plus className="size-3.5" /> Add
                </Button>
              </div>
              {fieldErrors.itemSpecifics ? (
                <p
                  id={fieldId("item-specifics-error")}
                  tabIndex={-1}
                  role="alert"
                  className="mt-2 text-xs font-medium text-danger"
                >
                  {fieldErrors.itemSpecifics}
                </p>
              ) : null}
              <div className="mt-2.5 space-y-2">
                {form.itemSpecifics.length === 0 ? (
                  <p className="rounded-2xl bg-canvas/70 p-3 text-xs text-muted">
                    No specifics yet. Add brand, model, size, color, or other searchable
                    details.
                  </p>
                ) : (
                  form.itemSpecifics.map((specific, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <Input
                        value={specific.name}
                        onChange={(event) =>
                          update(
                            "itemSpecifics",
                            form.itemSpecifics.map((entry, i) =>
                              i === index
                                ? { ...entry, name: event.target.value }
                                : entry,
                            ),
                          )
                        }
                        placeholder="Name (e.g. Brand)"
                        aria-label={`Specific ${index + 1} name`}
                        className="h-10 rounded-xl sm:w-32"
                      />
                      <Input
                        value={specific.value}
                        onChange={(event) =>
                          update(
                            "itemSpecifics",
                            form.itemSpecifics.map((entry, i) =>
                              i === index
                                ? { ...entry, value: event.target.value }
                                : entry,
                            ),
                          )
                        }
                        placeholder="Value (e.g. Nikon)"
                        aria-label={`Specific ${index + 1} value`}
                        className="h-10 flex-1 rounded-xl"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          update(
                            "itemSpecifics",
                            form.itemSpecifics.filter((_, i) => i !== index),
                          )
                        }
                        className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-xl text-muted transition hover:bg-danger-soft hover:text-danger"
                        aria-label={`Remove specific ${index + 1}`}
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <Field
              label="Search keywords"
              htmlFor={fieldId("keywords")}
              error={fieldErrors.keywords}
              hint="Comma-separated. Used for tags and your own reference."
            >
              <Input
                id={fieldId("keywords")}
                value={form.keywords}
                onChange={(event) => update("keywords", event.target.value)}
                placeholder="vintage camera, 35mm film camera, nikon fg-20"
              />
            </Field>

            <Field
              label="Returns policy"
              htmlFor={fieldId("returns")}
              error={fieldErrors.returns}
            >
              <Textarea
                id={fieldId("returns")}
                value={form.returns}
                onChange={(event) => update("returns", event.target.value)}
                rows={2}
              />
            </Field>

            <div className="flex flex-col gap-3 border-t border-line/70 pt-4">
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy !== null}
                  >
                    <RefreshCw className="size-3.5" /> Regenerate draft
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>Regenerate the listing draft?</AlertDialogTitle>
                  <AlertDialogDescription>
                    FlipKit will write a fresh draft from the item&apos;s current fields,
                    pricing, and shipping plan. Manual edits in this editor will be lost.
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancelButton>Keep my edits</AlertDialogCancelButton>
                    <AlertDialogActionButton onClick={() => void onGenerateListing()}>
                      Regenerate
                    </AlertDialogActionButton>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={() => void handleSave()}
                  loading={saving}
                  disabled={!dirty || busy !== null || !validation.ok}
                  data-testid="save-listing"
                >
                  {!saving ? <Save className="size-4" /> : null}
                  {dirty ? "Save draft" : "Draft saved"}
                </Button>
                {isLiveMarketplace ? (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        type="button"
                        variant="default"
                        className="w-full"
                        loading={publishing}
                        disabled={!canPublish || busy !== null || !marketplace.configured}
                        data-testid="publish-listing"
                      >
                        {!publishing ? <Rocket className="size-4" /> : null}
                        Publish to eBay
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogTitle>Publish this listing live?</AlertDialogTitle>
                      <AlertDialogDescription>
                        This sends the listing to eBay through the Sell API and can create
                        real fees for your account. Double-check the title, condition,
                        price, category ID, and return policy first. You can end the
                        listing later in eBay Seller Hub.
                      </AlertDialogDescription>
                      <AlertDialogFooter>
                        <AlertDialogCancelButton>Not yet</AlertDialogCancelButton>
                        <AlertDialogActionButton onClick={() => void handlePublish()}>
                          Publish live
                        </AlertDialogActionButton>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                ) : (
                  <Button
                    type="button"
                    variant="default"
                    className="w-full"
                    onClick={() => void handlePublish()}
                    loading={publishing}
                    disabled={!canPublish || busy !== null || !marketplace.configured}
                    data-testid="publish-listing"
                  >
                    {!publishing ? <Sparkles className="size-4" /> : null}
                    Run demo publish
                  </Button>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Preview + publish */}
        <div className="space-y-5">
          <Card className="overflow-hidden xl:sticky xl:top-6">
            <CardHeader className="flex-row items-center justify-between gap-3 pb-3">
              <div>
                <CardTitle>Marketplace preview</CardTitle>
                <CardDescription className="mt-1">
                  A buyer&apos;s-eye view of your draft.
                </CardDescription>
              </div>
              <div className="flex gap-1.5">
                <Button
                  type="button"
                  variant="ghost"
                  size="iconSm"
                  onClick={() => void handleCopy()}
                  aria-label="Copy listing text"
                  title="Copy listing text"
                >
                  <Copy className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="iconSm"
                  onClick={handleExport}
                  aria-label="Download listing JSON"
                  title="Download listing JSON"
                >
                  <Download className="size-4" />
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              <div className="overflow-hidden rounded-3xl border border-line bg-white shadow-soft">
                <div className="relative aspect-[4/3] bg-canvas">
                  {coverUrl ? (
                    <img src={coverUrl} alt="" className="size-full object-cover" />
                  ) : (
                    <div className="paper-grid flex size-full items-center justify-center text-forest/35">
                      <FileText className="size-9" />
                    </div>
                  )}
                  <span className="absolute top-3 left-3 rounded-full bg-paper/95 px-2.5 py-1 text-[10px] font-extrabold tracking-wide text-muted uppercase shadow-sm backdrop-blur-sm">
                    Preview only
                  </span>
                </div>
                <div className="p-4">
                  <p className="line-clamp-2 text-[15px] leading-snug font-bold text-ink">
                    {form.title.trim() || "Your listing title will appear here"}
                  </p>
                  <div className="mt-2.5 flex items-baseline gap-2">
                    <span className="tabular font-display text-[28px] leading-none font-semibold text-ink">
                      {previewPrice !== null && previewPrice > 0
                        ? formatMoney(previewPrice)
                        : "$—"}
                    </span>
                    <span className="text-xs font-semibold text-muted">
                      {form.shippingStrategy === "free_shipping"
                        ? "· Free shipping"
                        : `· + ${formatMoney(item.shipping?.recommendedCostCents ?? listing.shippingCostCents)} shipping`}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <Badge tone="neutral">
                      {gradeLabel} · {item.conditionScore}/10
                    </Badge>
                    {form.categoryPath ? (
                      <Badge tone="neutral">
                        {form.categoryPath.split(">").pop()?.trim()}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-3 line-clamp-[10] text-[12px] leading-relaxed whitespace-pre-line text-muted">
                    {form.description.trim() ||
                      "Your description preview will appear here once you generate or write a draft."}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Publish panel */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="flex items-center gap-2">
                  {isLiveMarketplace ? (
                    <Rocket className="size-4 text-forest" />
                  ) : (
                    <Sparkles className="size-4 text-forest" />
                  )}
                  {isLiveMarketplace ? "Publish to eBay" : "Demo marketplace"}
                </CardTitle>
                <Badge
                  tone={
                    isLiveMarketplace
                      ? marketplace.configured
                        ? "green"
                        : "amber"
                      : "amber"
                  }
                >
                  {isLiveMarketplace
                    ? marketplace.configured
                      ? "Live adapter"
                      : "Not configured"
                    : "Demo only"}
                </Badge>
              </div>
              <CardDescription>
                {isLiveMarketplace
                  ? "Sends this listing to eBay through the Sell Inventory API using your saved draft, category ID, and uploaded photos."
                  : "Demo publishing simulates the complete flow for preview testing. Nothing is sent to eBay."}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {publishIssue ? (
                <Notice
                  tone={publishIssue.tone}
                  role={publishIssue.tone === "danger" ? "alert" : "status"}
                  title={publishIssue.title}
                  action={
                    onRefresh ? (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void onRefresh()}
                      >
                        Refresh
                      </Button>
                    ) : undefined
                  }
                >
                  {publishIssue.message}
                </Notice>
              ) : null}
              {publication ? (
                getPublicationStatus(publication) === "demo_only" ? (
                  <Notice
                    tone="demo"
                    title="Demo only — not listed on eBay"
                    action={<Badge tone="amber">Demo listed</Badge>}
                  >
                    <p>{publication.message}</p>
                    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                      <span className="font-bold">Ref: {publication.externalId}</span>
                      <span className="inline-flex items-center gap-1">
                        <History className="size-3" aria-hidden="true" />{" "}
                        {formatDate(publication.publishedAt, {
                          month: "short",
                          day: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                    </p>
                  </Notice>
                ) : getPublicationStatus(publication) === "published" ? (
                  <Notice
                    tone="success"
                    title="Published to eBay"
                    action={<Badge tone="green">Live</Badge>}
                  >
                    <p>{publication.message}</p>
                    <p className="mt-1 text-[11px]">
                      Listing ID:{" "}
                      <strong className="font-bold">{publication.externalId}</strong>
                    </p>
                    {publication.listingUrl ? (
                      <a
                        href={publication.listingUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1.5 text-xs font-bold text-forest underline underline-offset-4"
                      >
                        View listing on eBay <ExternalLink className="size-3.5" />
                      </a>
                    ) : null}
                  </Notice>
                ) : getPublicationStatus(publication) === "publishing" ? (
                  <Notice
                    tone="info"
                    role="status"
                    title="Publishing in progress"
                    action={<Badge tone="blue">Publishing</Badge>}
                  >
                    <p>
                      A publish attempt is already in progress for this item. Wait for it
                      to finish, then refresh to see the authoritative result before
                      trying again.
                    </p>
                  </Notice>
                ) : getPublicationStatus(publication) === "ended" ? (
                  <Notice
                    tone="info"
                    role="status"
                    title="Listing ended"
                    action={<Badge tone="neutral">Ended</Badge>}
                  >
                    <p>
                      {publication.message ||
                        "This listing was ended on eBay and can be republished when ready."}
                    </p>
                    {typeof (publication as { endedAt?: unknown }).endedAt ===
                    "string" ? (
                      <p className="mt-1 text-[11px]">
                        Ended{" "}
                        {formatDate(
                          (publication as { endedAt?: string | null }).endedAt ?? null,
                          {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          },
                        )}
                      </p>
                    ) : null}
                  </Notice>
                ) : (
                  <Notice tone="danger" title="Last publish attempt failed">
                    {publication.error ?? publication.message}
                  </Notice>
                )
              ) : null}

              {!isLiveMarketplace ? (
                <div className="rounded-2xl border border-dashed border-line-strong bg-canvas/50 p-4 text-xs leading-relaxed text-muted">
                  <p className="font-bold text-ink">
                    What happens when you run demo publish?
                  </p>
                  <ul className="mt-2 space-y-1.5">
                    <li>
                      • The item status changes to{" "}
                      <strong className="font-semibold text-ink">Demo listed</strong>.
                    </li>
                    <li>• A demo reference ID is stored with the item.</li>
                    <li>• Nothing is transmitted to eBay, and no fees are charged.</li>
                  </ul>
                </div>
              ) : !marketplace.configured ? (
                <Notice
                  tone="warning"
                  role="status"
                  title="eBay publishing is not configured"
                >
                  Add the required eBay Sell credentials, business policies, and merchant
                  location key on the server, then restart FlipKit. See{" "}
                  <Link
                    href="/settings"
                    className="font-bold underline underline-offset-4"
                  >
                    Settings
                  </Link>{" "}
                  for status. You can still save and copy this draft.
                </Notice>
              ) : (
                <p className="rounded-2xl bg-canvas/70 p-3 text-[11px] leading-relaxed text-muted">
                  {marketplace.note} Publishing is real and may create a live listing with
                  fees. Double-check the title, condition, price, category ID, and return
                  policy first.
                </p>
              )}

              {isLiveMarketplace && marketplace.configured ? (
                <AlertDialog>
                  <AlertDialogTrigger asChild>
                    <Button
                      variant="accent"
                      className="w-full"
                      disabled={!canPublish || busy !== null}
                      loading={publishing}
                      data-testid="live-publish"
                    >
                      <Rocket className="size-4" /> Publish live to eBay
                    </Button>
                  </AlertDialogTrigger>
                  <AlertDialogContent>
                    <AlertDialogTitle>Publish this listing live?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This sends the listing to eBay and can create real fees for your
                      account. Make sure the category ID and every detail are correct. You
                      can end the listing later in eBay Seller Hub.
                    </AlertDialogDescription>
                    <AlertDialogFooter>
                      <AlertDialogCancelButton>Not yet</AlertDialogCancelButton>
                      <AlertDialogActionButton onClick={() => void handlePublish()}>
                        Publish live
                      </AlertDialogActionButton>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              ) : null}

              {publishBlockReason ? (
                <p
                  className="flex items-start gap-2 text-[11px] leading-relaxed text-muted"
                  role="status"
                >
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  {publishBlockReason}
                </p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
