"use client";

import Link from "next/link";
import {
  ArrowRight,
  Camera,
  ChevronRight,
  CircleDollarSign,
  ClipboardCheck,
  ImagePlus,
  PackageOpen,
  RefreshCw,
  ScanSearch,
  Sparkles,
  Tag,
  TrendingUp,
  Wallet,
  Wand2,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { inventoryStatusMeta, type InventoryItem } from "@/features/inventory/types";
import { effectivePriceCents, ItemCard } from "@/features/inventory/components/item-card";
import { ItemCover } from "@/features/inventory/components/item-cover";
import { useInventoryItems } from "@/features/inventory/hooks";
import { useSettings } from "@/features/settings/hooks";
import { formatMoney, pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";

function nextStepFor(item: InventoryItem): { label: string; hint: string } {
  if (item.status === "analyzing")
    return { label: "View progress", hint: "Analysis is in progress" };
  if (!item.aiAnalysis)
    return { label: "Run analysis", hint: "Identify item & assess condition" };
  if (!item.research || !item.pricing)
    return { label: "Research comps", hint: "Find comparables & set a price" };
  if (!item.listing) return { label: "Write listing", hint: "Generate a listing draft" };
  if (item.status === "ready")
    return { label: "Review & publish", hint: "Polish the draft and run demo publish" };
  if (item.status === "demo_listed")
    return { label: "View demo listing", hint: "Demo sandbox — not sent to eBay" };
  if (item.status === "listed") return { label: "View listing", hint: "Live on eBay" };
  return { label: "Open item", hint: "Review item details" };
}

const PIPELINE_STEPS = [
  {
    icon: ImagePlus,
    step: "01",
    title: "Capture",
    body: "Snap a few clear photos. FlipKit saves originals and creates a polished, enhanced copy.",
  },
  {
    icon: ScanSearch,
    step: "02",
    title: "Identify & price",
    body: "Get product details, a condition grade, comparable research, and a price you can trust.",
  },
  {
    icon: ClipboardCheck,
    step: "03",
    title: "Review & list",
    body: "Edit the draft, check packaging and profit, then publish — or run a clearly labeled demo.",
  },
];

export default function HomePage() {
  const { loadSamples, config, resetLocalData } = useFlipKit();
  const { items, loading, error: inventoryError, refresh } = useInventoryItems();
  const { settings, error: settingsError, refresh: refreshSettings } = useSettings();
  const loadError = inventoryError ?? settingsError;
  const [seeding, setSeeding] = useState(false);

  const active = items.filter((item) => !["sold", "archived"].includes(item.status));
  const readyCount = active.filter((item) => item.status === "ready").length;
  const listingValue = active.reduce(
    (sum, item) => sum + (effectivePriceCents(item) ?? 0),
    0,
  );
  const invested = active.reduce((sum, item) => sum + item.costBasisCents, 0);
  const projectedProfit = active.reduce((sum, item) => {
    const price = effectivePriceCents(item);
    if (price === null) return sum;
    const feeRate = item.pricing?.marketplaceFeeRate ?? 0.1325;
    const fixedFee = item.pricing?.fixedFeeCents ?? 30;
    return sum + price - (Math.round(price * feeRate) + fixedFee) - item.costBasisCents;
  }, 0);
  const margin = listingValue > 0 ? projectedProfit / listingValue : 0;

  const attention = [...active]
    .filter((item) => item.status !== "listed")
    .sort((a, b) => {
      const priority = (item: InventoryItem) =>
        item.status === "ready"
          ? 0
          : item.status === "draft"
            ? 1
            : item.status === "analyzing"
              ? 2
              : 3;
      return priority(a) - priority(b) || b.updatedAt.localeCompare(a.updatedAt);
    })
    .slice(0, 3);
  const recent = items.slice(0, 4);
  const featured = active[0] ?? items[0];

  async function handleLoadSamples() {
    if (!loadSamples) return;
    setSeeding(true);
    try {
      const result = await loadSamples();
      await refresh();
      if (result.created > 0) {
        toast.success(
          result.created === 1
            ? "Sample item loaded"
            : `${result.created} sample items loaded`,
          { description: "Demo data is clearly labeled throughout the workspace." },
        );
      } else {
        toast.info("Sample inventory is already loaded");
      }
      if (result.warnings.length > 0) {
        toast.warning(result.warnings[0]);
      }
    } catch (error) {
      toast.error("Could not load sample inventory", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSeeding(false);
    }
  }

  async function handleRetryLoad() {
    await Promise.all([refresh(), refreshSettings()]);
  }

  if (loading) {
    return <HomeSkeleton />;
  }

  if (loadError && items.length === 0) {
    return (
      <div className="mx-auto flex min-h-[60dvh] w-full max-w-lg flex-col items-center justify-center px-4 py-16 text-center">
        <div className="w-full">
          <Notice tone="danger" title="Could not load your workspace">
            {loadError}
          </Notice>
        </div>
        <Button className="mt-4" onClick={() => void handleRetryLoad()}>
          <RefreshCw className="size-4" /> Try again
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-10">
      <div className="mb-5 flex items-end justify-between gap-4 lg:mb-7">
        <div>
          <p className="text-[11px] font-extrabold tracking-[0.2em] text-tangerine-deep uppercase">
            {settings.storeName || "Your resale desk"}
          </p>
          <h1 className="mt-1.5 font-display text-[30px] leading-none font-semibold text-ink sm:text-[38px]">
            Welcome back
            {settings.displayName ? `, ${settings.displayName.split(" ")[0]}` : ""}
          </h1>
        </div>
        <Link
          href="/inventory"
          className="hidden items-center gap-1.5 text-sm font-bold text-forest transition hover:gap-2.5 sm:inline-flex"
        >
          View all inventory <ArrowRight className="size-4" />
        </Link>
      </div>

      {loadError ? (
        <div className="mb-5">
          <Notice
            tone="danger"
            title="Could not refresh workspace data"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleRetryLoad()}
              >
                Retry
              </Button>
            }
          >
            {loadError}
          </Notice>
        </div>
      ) : null}

      {/* Hero */}
      <section className="gradient-forest relative overflow-hidden rounded-4xl p-6 text-paper shadow-dark sm:p-8 lg:p-10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="paper-grid pointer-events-none absolute right-0 bottom-0 h-64 w-64 opacity-[0.12]"
        />
        <div className="relative grid grid-cols-1 items-center gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.08] px-3 py-1.5 text-[11px] font-bold tracking-wide text-lime">
              <Sparkles className="size-3.5" />
              {config.mode === "local" ? "Local demo workspace" : "Connected workspace"}
            </span>
            <h2 className="mt-4 max-w-xl font-display text-[38px] leading-[0.98] font-semibold tracking-[-0.03em] text-balance sm:text-[50px] lg:text-[56px]">
              From camera roll to{" "}
              <span className="font-display-italic font-medium text-lime">listed.</span>
            </h2>
            <p className="mt-4 max-w-md text-[14px] leading-relaxed text-paper/70 sm:text-[15px]">
              Snap a few photos. FlipKit identifies the item, grades condition, researches
              the market, and writes a listing draft — all before your coffee cools.
            </p>
            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <Button asChild variant="accent" size="lg" className="w-full sm:w-auto">
                <Link href="/inventory/new">
                  <Camera className="size-[18px]" />
                  Capture an item
                </Link>
              </Button>
              {items.length === 0 && loadSamples ? (
                <Button
                  variant="dark"
                  size="lg"
                  className="w-full sm:w-auto"
                  loading={seeding}
                  onClick={handleLoadSamples}
                >
                  <Sparkles className="size-4" />
                  Load sample inventory
                </Button>
              ) : (
                <Button asChild variant="dark" size="lg" className="w-full sm:w-auto">
                  <Link href="/inventory">
                    Browse inventory
                    <ArrowRight className="size-4" />
                  </Link>
                </Button>
              )}
            </div>
            {config.mode === "local" ? (
              <p className="mt-4 text-[11px] leading-relaxed text-paper/45">
                Local mode: inventory &amp; photos are saved in this browser. AI, comps
                &amp; marketplace are clearly labeled demo outputs.
              </p>
            ) : null}
          </div>

          {/* Feature card stack */}
          <div className="relative mx-auto hidden h-[340px] w-full max-w-[400px] sm:block">
            <div
              aria-hidden="true"
              className="absolute top-8 right-4 h-[250px] w-[250px] rotate-[7deg] rounded-[28px] border border-white/15 bg-white/[0.07] backdrop-blur-sm"
            />
            <div
              aria-hidden="true"
              className="absolute top-14 left-3 h-[240px] w-[245px] -rotate-[6deg] rounded-[28px] border border-white/15 bg-white/[0.1] backdrop-blur-sm"
            />
            <div className="absolute top-0 left-1/2 w-[270px] -translate-x-1/2 animate-float overflow-hidden rounded-[28px] bg-paper p-3 text-ink shadow-[0_30px_60px_-25px_rgba(0,0,0,0.55)]">
              <div className="relative aspect-[4/3] overflow-hidden rounded-[20px] bg-canvas">
                {featured ? (
                  <ItemCover
                    itemId={featured.id}
                    title={featured.title}
                    className="size-full object-cover"
                  />
                ) : (
                  <div className="gradient-warm flex size-full items-center justify-center">
                    <div className="flex size-16 items-center justify-center rounded-3xl bg-white/80 text-tangerine shadow-soft">
                      <Camera className="size-8" strokeWidth={1.6} />
                    </div>
                  </div>
                )}
                <span className="absolute top-2.5 left-2.5 rounded-full bg-forest px-2.5 py-1 text-[10px] font-bold text-lime">
                  {featured
                    ? (featured.aiAnalysis?.demo ?? true)
                      ? "Demo analysis"
                      : "AI analyzed"
                    : "Ready to capture"}
                </span>
              </div>
              <div className="px-1 pt-3 pb-1">
                <p className="truncate text-[10px] font-extrabold tracking-[0.15em] text-muted uppercase">
                  {featured
                    ? featured.category.split(">").pop()?.trim()
                    : "Your first flip"}
                </p>
                <p className="mt-1 line-clamp-1 text-sm font-bold">
                  {featured ? featured.title : "Snap it. FlipKit writes the listing."}
                </p>
                <div className="mt-2.5 flex items-center justify-between">
                  <span className="font-display text-2xl font-semibold">
                    {featured ? formatMoney(effectivePriceCents(featured) ?? 0) : "$—"}
                  </span>
                  <span className="inline-flex items-center gap-1 rounded-full bg-success-soft px-2.5 py-1 text-[11px] font-bold text-success">
                    <TrendingUp className="size-3" />
                    {featured?.pricing
                      ? `${Math.round(featured.pricing.marginPercent * 100)}% margin`
                      : "Price ready"}
                  </span>
                </div>
              </div>
            </div>
            <div className="absolute bottom-0 left-2 flex items-center gap-2 rounded-2xl border border-white/15 bg-forest-deep/80 px-3.5 py-2.5 text-xs font-semibold text-paper shadow-lg backdrop-blur-md">
              <span className="flex size-6 items-center justify-center rounded-full bg-lime text-forest">
                <Wand2 className="size-3.5" />
              </span>
              Listing draft written
            </div>
          </div>
        </div>
      </section>

      {/* Stats */}
      <section
        className="mt-4 grid grid-cols-2 gap-3 sm:mt-5 lg:grid-cols-4 lg:gap-4"
        aria-label="Inventory summary"
      >
        <StatCard
          icon={PackageOpen}
          tone="sage"
          label="Active items"
          value={String(active.length)}
          detail={
            active.length === 0
              ? "Nothing in your vault yet"
              : `${readyCount} ready for review`
          }
        />
        <StatCard
          icon={Tag}
          tone="tangerine"
          label="Listing value"
          value={formatMoney(listingValue, { compact: true })}
          detail="Total asking price of active items"
        />
        <StatCard
          icon={TrendingUp}
          tone="lime"
          label="Projected profit"
          value={formatMoney(projectedProfit, { compact: true })}
          detail={
            listingValue > 0
              ? `${Math.round(margin * 100)}% margin after est. fees`
              : "Add prices to see profit"
          }
        />
        <StatCard
          icon={Wallet}
          tone="sky"
          label="Cash invested"
          value={formatMoney(invested, { compact: true })}
          detail={`${pluralize(active.filter((item) => item.costBasisCents > 0).length, "item")} with cost basis`}
        />
      </section>

      {items.length === 0 ? (
        <section className="mt-8 lg:mt-12">
          <div className="flex flex-col gap-1.5">
            <p className="text-[11px] font-extrabold tracking-[0.18em] text-tangerine-deep uppercase">
              Getting started
            </p>
            <h2 className="font-display text-[28px] leading-tight font-semibold sm:text-[34px]">
              Your first listing takes about a minute
            </h2>
            <p className="max-w-xl text-sm leading-relaxed text-muted">
              No inventory yet. Capture a real item with your phone, or explore the
              workspace with three sample items and clearly labeled demo data.
            </p>
          </div>
          <div className="mt-5 grid gap-3 md:grid-cols-3 lg:gap-4">
            {PIPELINE_STEPS.map((step) => (
              <Card key={step.step} className="relative overflow-hidden p-5 sm:p-6">
                <div className="flex items-start justify-between">
                  <span className="flex size-11 items-center justify-center rounded-2xl bg-sage text-forest">
                    <step.icon className="size-5" />
                  </span>
                  <span className="font-display text-3xl font-semibold text-line-strong">
                    {step.step}
                  </span>
                </div>
                <h3 className="mt-4 text-[17px] font-bold">{step.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{step.body}</p>
              </Card>
            ))}
          </div>
          <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
            <Button asChild variant="accent" size="lg">
              <Link href="/inventory/new">
                <Camera className="size-[18px]" />
                Capture your first item
              </Link>
            </Button>
            {loadSamples ? (
              <Button
                variant="secondary"
                size="lg"
                loading={seeding}
                onClick={handleLoadSamples}
              >
                <Sparkles className="size-4" />
                Load sample inventory
              </Button>
            ) : null}
          </div>
        </section>
      ) : (
        <>
          <div className="mt-8 grid grid-cols-1 gap-6 lg:mt-11 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:gap-8">
            <section className="min-w-0">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <p className="text-[11px] font-extrabold tracking-[0.18em] text-tangerine-deep uppercase">
                    Next up
                  </p>
                  <h2 className="mt-1 font-display text-[28px] leading-none font-semibold sm:text-[32px]">
                    Needs a look
                  </h2>
                </div>
                <span className="pb-1 text-xs font-semibold text-muted">
                  {attention.length} items
                </span>
              </div>
              <Card className="mt-4 divide-y divide-line/70 overflow-hidden">
                {attention.length === 0 ? (
                  <div className="p-6 text-center">
                    <span className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-success-soft text-success">
                      <ClipboardCheck className="size-5" />
                    </span>
                    <p className="mt-3 text-sm font-bold">Everything is listed or sold</p>
                    <p className="mt-1 text-xs text-muted">
                      Capture something new to keep the pipeline moving.
                    </p>
                  </div>
                ) : (
                  attention.map((item) => {
                    const step = nextStepFor(item);
                    const status = inventoryStatusMeta[item.status];
                    return (
                      <Link
                        key={item.id}
                        href={`/inventory/${item.id}`}
                        className="group flex items-center gap-3.5 p-3.5 transition-colors hover:bg-white sm:p-4"
                      >
                        <div className="size-16 shrink-0 overflow-hidden rounded-2xl border border-line/80 bg-canvas sm:size-18">
                          <ItemCover
                            itemId={item.id}
                            title={item.title}
                            className="size-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={status.tone as BadgeTone}>{status.label}</Badge>
                            {item.pricing ? (
                              <span className="tabular text-xs font-bold text-ink">
                                {formatMoney(
                                  item.listingPriceCents ?? item.pricing.recommendedCents,
                                )}
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-1.5 truncate text-sm font-bold text-ink">
                            {item.title}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-muted">
                            {step.hint} · {formatMoney(item.costBasisCents)} cost
                          </p>
                        </div>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-canvas px-3 py-2 text-xs font-bold text-forest transition-colors group-hover:bg-forest group-hover:text-paper">
                          <span className="hidden sm:inline">{step.label}</span>
                          <ChevronRight className="size-4 sm:hidden" />
                        </span>
                      </Link>
                    );
                  })
                )}
              </Card>
            </section>

            <section className="min-w-0">
              <div className="flex items-end justify-between gap-4">
                <div>
                  <p className="text-[11px] font-extrabold tracking-[0.18em] text-tangerine-deep uppercase">
                    Vault
                  </p>
                  <h2 className="mt-1 font-display text-[28px] leading-none font-semibold sm:text-[32px]">
                    Recently added
                  </h2>
                </div>
                <Link
                  href="/inventory"
                  className="inline-flex items-center gap-1 pb-1 text-xs font-bold text-forest transition hover:gap-2"
                >
                  See all <ArrowRight className="size-3.5" />
                </Link>
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:gap-4">
                {recent.map((item) => (
                  <ItemCard key={item.id} item={item} />
                ))}
              </div>
            </section>
          </div>

          {config.mode === "local" &&
          items.length > 0 &&
          !items.some(
            (item) =>
              item.userId === "local-owner" &&
              item.acquisitionSource === "Sample inventory",
          ) &&
          loadSamples ? (
            <div className="mt-8 flex flex-col items-start justify-between gap-3 rounded-3xl border border-dashed border-line-strong bg-paper/60 p-5 sm:flex-row sm:items-center">
              <div className="flex items-center gap-3">
                <span className="flex size-10 items-center justify-center rounded-2xl bg-butter text-warning">
                  <CircleDollarSign className="size-5" />
                </span>
                <div>
                  <p className="text-sm font-bold">Want to explore with demo data?</p>
                  <p className="text-xs text-muted">
                    Load three sample items alongside your own inventory.
                  </p>
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={seeding}
                onClick={handleLoadSamples}
              >
                <Sparkles className="size-3.5" /> Load samples
              </Button>
            </div>
          ) : null}
        </>
      )}

      {config.mode === "local" && resetLocalData ? (
        <p className="mt-10 text-center text-[11px] text-muted-soft lg:mt-14">
          Local mode · Nothing leaves this browser except local image processing. Demo
          outputs are always labeled.
        </p>
      ) : null}
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: typeof PackageOpen;
  label: string;
  value: string;
  detail: string;
  tone: "sage" | "tangerine" | "lime" | "sky";
}) {
  const toneClass = {
    sage: "bg-sage text-forest",
    tangerine: "bg-tangerine-soft text-tangerine-deep",
    lime: "bg-lime/70 text-forest",
    sky: "bg-sky text-info",
  }[tone];
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn("flex size-9 items-center justify-center rounded-xl", toneClass)}
        >
          <Icon className="size-[18px]" />
        </span>
        <span className="text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
          {label}
        </span>
      </div>
      <p className="tabular mt-3.5 font-display text-[28px] leading-none font-semibold tracking-tight text-ink sm:text-[34px]">
        {value}
      </p>
      <p className="mt-2 line-clamp-2 text-[11px] leading-snug font-medium text-muted sm:text-xs">
        {detail}
      </p>
    </Card>
  );
}

function HomeSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1240px] space-y-5 px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
      <div className="space-y-2.5">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-9 w-64" />
      </div>
      <Skeleton className="h-[360px] w-full rounded-4xl sm:h-[400px]" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-32" />
        ))}
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-64" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}
