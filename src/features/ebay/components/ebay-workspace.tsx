"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import {
  ArrowUpRight,
  BadgeCheck,
  ExternalLink,
  ImageOff,
  PackageOpen,
  Plus,
  RefreshCw,
  Search,
  SearchX,
  ShoppingBag,
  Sparkles,
  Store,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { DemoNotice, Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { EbayListingsResult, EbayListingSummary } from "../types";
import { EbayListingDialog } from "./ebay-listing-dialog";

type OriginFilter = "all" | "external" | "flipkit";
type SortKey = "newest" | "price-desc" | "price-asc" | "ending";
type GatewayError = { message: string; code: string | null; status: number };

export function EbayWorkspace() {
  const { ebay, config } = useFlipKit();
  const [data, setData] = useState<EbayListingsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<GatewayError | null>(null);
  const [query, setQuery] = useState("");
  const [originFilter, setOriginFilter] = useState<OriginFilter>("all");
  const [sort, setSort] = useState<SortKey>("ending");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const actionsRef = useRef<HTMLDivElement | null>(null);
  const endedRef = useRef(false);

  const load = useCallback(
    async (options?: { silent?: boolean }): Promise<boolean> => {
      if (!options?.silent) setLoading(true);
      try {
        const result = await ebay.list();
        setData(result);
        setError(null);
        return true;
      } catch (err) {
        const typed = err as { message?: string; code?: string; status?: number };
        setError({
          message: typed?.message || "Could not load your eBay listings.",
          code: typed?.code ?? null,
          status: typeof typed?.status === "number" ? typed.status : 0,
        });
        return false;
      } finally {
        if (!options?.silent) setLoading(false);
      }
    },
    [ebay],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await ebay.list();
        if (cancelled) return;
        setData(result);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        const typed = err as { message?: string; code?: string; status?: number };
        setError({
          message: typed?.message || "Could not load your eBay listings.",
          code: typed?.code ?? null,
          status: typeof typed?.status === "number" ? typed.status : 0,
        });
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ebay]);

  const setupRequired =
    ebay.mode === "live" &&
    error !== null &&
    (error.code === "PROVIDER_NOT_CONFIGURED" || error.status === 503);

  async function refresh(silent = false) {
    const ok = await load({ silent });
    if (ok && !silent) toast.success("eBay listings refreshed");
    return ok;
  }

  function handleOpenListing(listingId: string, trigger: HTMLElement) {
    openerRef.current = trigger;
    endedRef.current = false;
    setSelectedId(listingId);
  }

  function handleCloseDialog() {
    const ended = endedRef.current;
    endedRef.current = false;
    setSelectedId(null);
    const restore = () => {
      if (!ended && openerRef.current?.isConnected) {
        openerRef.current.focus();
        return;
      }
      actionsRef.current
        ?.querySelector<HTMLButtonElement>('[data-testid="ebay-refresh"]')
        ?.focus();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(restore);
    else restore();
  }

  function handleResetDemo() {
    ebay.reset?.();
    toast.success("Demo data reset");
    void refresh(true);
  }

  const listings = useMemo(() => data?.listings ?? [], [data?.listings]);
  const externalCount = listings.filter((item) => item.origin === "external").length;
  const flipkitCount = listings.filter((item) => item.origin === "flipkit").length;
  const totalValue = listings.reduce((sum, item) => sum + item.priceCents, 0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const result = listings.filter((item) => {
      if (originFilter !== "all" && item.origin !== originFilter) return false;
      if (!q) return true;
      return [item.title, item.id, item.sku ?? "", item.categoryName ?? ""]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    return [...result].sort((a, b) => compareListings(a, b, sort));
  }, [listings, query, originFilter, sort]);

  const isDemo = ebay.mode === "demo";
  const demoNoticeText =
    config.providers.marketplace.id === "demo"
      ? "Demo seller account — includes external listings that were not created in FlipKit. AI refresh drafts, edits, and endings are simulated in demo mode; nothing is sent to eBay."
      : data?.note;

  return (
    <div
      className="mx-auto w-full max-w-[1240px] px-4 py-5 pb-28 sm:px-6 sm:py-7 lg:px-10 lg:py-10 lg:pb-12"
      aria-busy={loading}
    >
      <p
        role="status"
        aria-live="polite"
        className="sr-only"
        data-testid="ebay-workspace-status"
      >
        {loading
          ? "Loading eBay listings…"
          : error
            ? data
              ? "Could not refresh eBay listings. Showing the last loaded listings."
              : "Could not load eBay listings."
            : data
              ? `Loaded ${listings.length} eBay listing${listings.length === 1 ? "" : "s"}${isDemo ? " in demo mode" : " from eBay"}.`
              : ""}
      </p>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="text-[11px] font-extrabold tracking-[0.2em] text-tangerine-deep uppercase">
            Marketplace
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-[32px] leading-none font-semibold text-ink sm:text-[40px]">
              eBay listings
            </h1>
            <Badge tone={isDemo ? "amber" : "green"} data-testid="ebay-source-badge">
              {isDemo ? "Demo account" : "Live eBay"}
            </Badge>
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            Every active listing on your eBay seller account — including items you listed
            directly on eBay, not just listings created with FlipKit. Generate an AI
            refresh draft with FlipKit&apos;s formula, review the changes, then apply,
            edit manually, or end the listing. In live mode, applying edits or ending a
            listing sends those changes to eBay; publishing from an item sends the listing
            draft and uploaded photos to eBay.
          </p>
        </div>
        <div ref={actionsRef} className="flex shrink-0 flex-wrap gap-2">
          {isDemo && ebay.reset ? (
            <Button
              variant="secondary"
              onClick={handleResetDemo}
              disabled={loading}
              data-testid="ebay-reset-demo"
            >
              Reset demo data
            </Button>
          ) : null}
          <Button
            variant="secondary"
            onClick={() => void refresh()}
            loading={loading}
            disabled={setupRequired || loading}
            data-testid="ebay-refresh"
          >
            {!loading ? <RefreshCw className="size-4" /> : null}
            Refresh
          </Button>
          <Button asChild variant="accent">
            <Link href="/inventory/new">
              <Plus className="size-4" /> New listing
            </Link>
          </Button>
        </div>
      </div>

      {setupRequired ? (
        <SetupRequired
          message={error?.message ?? "eBay listing sync is not configured."}
          envVars={config.providers.marketplace.envVars}
        />
      ) : error && !data ? (
        <div className="mt-6">
          <Notice
            tone="danger"
            title="Could not load eBay listings"
            action={
              <Button variant="secondary" size="sm" onClick={() => void refresh()}>
                Retry
              </Button>
            }
          >
            {error.message}
          </Notice>
        </div>
      ) : (
        <>
          {loading && !data ? (
            <EbaySkeleton />
          ) : (
            <>
              {isDemo && demoNoticeText ? (
                <DemoNotice className="mt-5" title="Demo eBay seller account">
                  {demoNoticeText}
                </DemoNotice>
              ) : null}

              {error && data && !setupRequired ? (
                <div className="mt-4">
                  <Notice
                    tone="warning"
                    title="Could not refresh eBay listings"
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void refresh()}
                      >
                        Retry
                      </Button>
                    }
                  >
                    {error.message} Showing the last loaded listings.
                  </Notice>
                </div>
              ) : null}

              <section
                className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4"
                aria-label="eBay listings summary"
              >
                <StatTile
                  icon={Store}
                  tone="forest"
                  label="Active listings"
                  value={String(data?.total ?? listings.length)}
                  detail="All live listings on your account"
                />
                <StatTile
                  icon={ShoppingBag}
                  tone="tangerine"
                  label="Total asking value"
                  value={formatMoney(totalValue, { compact: true })}
                  detail="Current prices, all active listings"
                />
                <StatTile
                  icon={ExternalLink}
                  tone="sky"
                  label="Created outside FlipKit"
                  value={String(externalCount)}
                  detail="Imported from your existing eBay listings"
                />
                <StatTile
                  icon={BadgeCheck}
                  tone="sage"
                  label="Created with FlipKit"
                  value={String(flipkitCount)}
                  detail="Listings with a FlipKit SKU (FK-…)"
                />
              </section>

              {/* Controls */}
              <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                <div className="relative w-full lg:max-w-sm">
                  <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" />
                  <Input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search title, item ID, SKU, category…"
                    aria-label="Search eBay listings"
                    className="pl-11"
                    data-testid="ebay-search"
                  />
                </div>
                <div className="flex items-center justify-between gap-2">
                  <div
                    className="no-scrollbar flex gap-1.5 overflow-x-auto"
                    role="group"
                    aria-label="Filter by origin"
                  >
                    {(
                      [
                        { value: "all", label: "All", count: listings.length },
                        { value: "external", label: "Imported", count: externalCount },
                        { value: "flipkit", label: "FlipKit", count: flipkitCount },
                      ] as Array<{ value: OriginFilter; label: string; count: number }>
                    ).map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => setOriginFilter(option.value)}
                        aria-pressed={originFilter === option.value}
                        className={cn(
                          "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-colors focus-visible:ring-2 focus-visible:ring-forest focus-visible:ring-offset-2 focus-visible:ring-offset-canvas focus-visible:outline-none",
                          originFilter === option.value
                            ? "border-forest bg-forest text-paper"
                            : "border-line bg-paper text-muted hover:border-line-strong hover:text-ink",
                        )}
                      >
                        {option.label}
                        <span
                          className={cn(
                            "tabular rounded-full px-1.5 py-0.5 text-[10px] leading-none",
                            originFilter === option.value
                              ? "bg-white/15 text-lime"
                              : "bg-canvas text-muted",
                          )}
                        >
                          {option.count}
                        </span>
                      </button>
                    ))}
                  </div>
                  <Select
                    aria-label="Sort eBay listings"
                    value={sort}
                    onChange={(event) => setSort(event.target.value as SortKey)}
                    wrapperClassName="w-[156px] shrink-0"
                    className="h-10 rounded-full"
                  >
                    <option value="ending">Ending soonest</option>
                    <option value="price-desc">Price: high to low</option>
                    <option value="price-asc">Price: low to high</option>
                    <option value="newest">Newest listed</option>
                  </Select>
                </div>
              </div>

              {data && listings.length === 0 ? (
                <div className="mt-6 flex flex-col items-center rounded-4xl border border-dashed border-line-strong bg-paper/60 px-5 py-14 text-center">
                  <span className="flex size-14 items-center justify-center rounded-3xl bg-sage text-forest">
                    <PackageOpen className="size-6" />
                  </span>
                  <h2 className="mt-4 font-display text-2xl font-semibold">
                    No active eBay listings
                  </h2>
                  <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
                    {isDemo
                      ? "Every demo listing has been ended. Use Reset demo data to restore the demo account."
                      : "You don't have any active listings on this eBay account yet. Capture an item in FlipKit to create your first listing."}
                  </p>
                  {isDemo && ebay.reset ? (
                    <Button
                      variant="accent"
                      className="mt-5"
                      onClick={handleResetDemo}
                      data-testid="ebay-reset-demo-empty"
                    >
                      Reset demo data
                    </Button>
                  ) : (
                    <Button asChild variant="accent" className="mt-5">
                      <Link href="/inventory/new">
                        <Plus className="size-4" /> Create a listing in FlipKit
                      </Link>
                    </Button>
                  )}
                </div>
              ) : filtered.length === 0 ? (
                <div className="mt-6 flex flex-col items-center rounded-4xl border border-dashed border-line-strong bg-paper/60 px-5 py-12 text-center">
                  <span className="flex size-13 items-center justify-center rounded-2xl bg-canvas text-muted">
                    <SearchX className="size-5" />
                  </span>
                  <h2 className="mt-3 text-lg font-bold">No eBay listings match</h2>
                  <p className="mt-1 text-sm text-muted">
                    Try a broader search or switch the origin filter.
                  </p>
                  <Button
                    variant="secondary"
                    className="mt-4"
                    onClick={() => {
                      setQuery("");
                      setOriginFilter("all");
                    }}
                  >
                    Clear filters
                  </Button>
                </div>
              ) : (
                <div
                  className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3"
                  data-testid="ebay-listing-grid"
                >
                  {filtered.map((listing) => (
                    <EbayListingCard
                      key={listing.id}
                      listing={listing}
                      demo={isDemo}
                      onOpen={(trigger) => handleOpenListing(listing.id, trigger)}
                    />
                  ))}
                </div>
              )}

              <div className="mt-8 grid gap-4 lg:grid-cols-2">
                <div className="rounded-3xl border border-line/80 bg-paper/65 p-4 text-xs leading-relaxed text-muted">
                  <p className="flex items-center gap-2 text-[13px] font-bold text-ink">
                    <Wand2 className="size-4 text-forest" /> How AI Listing Refresh works
                  </p>
                  <ol className="mt-2.5 space-y-1.5">
                    <li>1. Open any active listing — imported or FlipKit-created.</li>
                    <li>
                      2. FlipKit drafts a clearer title, structured description, honest
                      condition, search-ready specifics, and a formula-based price
                      suggestion.
                    </li>
                    <li>
                      3. Review every before/after change, edit the draft, then apply it
                      to eBay or discard it. Nothing changes until you apply.
                    </li>
                  </ol>
                </div>
                <div className="rounded-3xl border border-line/80 bg-paper/65 p-4 text-xs leading-relaxed text-muted">
                  <p className="flex items-center gap-2 text-[13px] font-bold text-ink">
                    <Store className="size-4 text-forest" /> Add, edit, or end listings
                  </p>
                  <p className="mt-2.5">
                    Use <strong className="font-bold text-ink">New listing</strong> to
                    capture an item and publish through FlipKit. Open any listing to edit
                    it manually, apply an AI refresh, or end it early. Ending a listing
                    removes it from this active list; relisting or creating a replacement
                    starts from FlipKit.
                  </p>
                  {isDemo ? (
                    <p className="mt-2 text-[11px] text-muted-soft">
                      Demo account · changes persist in this browser for this signed-in
                      demo user only.
                    </p>
                  ) : null}
                </div>
              </div>
            </>
          )}
        </>
      )}

      {selectedId ? (
        <EbayListingDialog
          key={`${ebay.mode}-${selectedId}`}
          gateway={ebay}
          listingId={selectedId}
          onClose={handleCloseDialog}
          onChanged={() => void refresh(true)}
          onEnded={(endedId) => {
            endedRef.current = true;
            setData((current) =>
              current
                ? {
                    ...current,
                    listings: current.listings.filter((item) => item.id !== endedId),
                    total: Math.max(0, current.total - 1),
                  }
                : current,
            );
          }}
        />
      ) : null}
    </div>
  );
}

function compareListings(
  a: EbayListingSummary,
  b: EbayListingSummary,
  sort: SortKey,
): number {
  if (sort === "price-desc") return b.priceCents - a.priceCents;
  if (sort === "price-asc") return a.priceCents - b.priceCents;
  if (sort === "newest") return (b.startTime ?? "").localeCompare(a.startTime ?? "");
  return (a.endTime ?? "9999").localeCompare(b.endTime ?? "9999");
}

export function EbayListingCard({
  listing,
  demo,
  onOpen,
}: {
  listing: EbayListingSummary;
  demo: boolean;
  onOpen: (trigger: HTMLElement) => void;
}) {
  const originTone: BadgeTone = listing.origin === "flipkit" ? "green" : "blue";
  const formatLabel =
    listing.format === "fixed_price"
      ? "Fixed price"
      : listing.format === "auction"
        ? "Auction"
        : "Format n/a";
  const originLabel =
    listing.origin === "flipkit" ? "Created with FlipKit" : "Imported from eBay";
  const statusLabel = listing.status === "active" ? "Active" : "Ended";
  const cardLabel = `Open eBay listing: ${listing.title}, ${formatMoney(listing.priceCents)}, ${statusLabel}, ${formatLabel}, ${originLabel}, ${demo ? "Demo listing" : "Live eBay listing"}`;
  return (
    <article
      className="group relative flex flex-col overflow-hidden rounded-3xl border border-line/85 bg-paper text-left shadow-soft transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-lift"
      data-testid="ebay-listing-card"
    >
      <div className="relative aspect-[16/10] overflow-hidden bg-canvas">
        {listing.imageUrl ? (
          <img
            src={listing.imageUrl}
            alt={listing.title}
            loading="lazy"
            className="size-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="gradient-warm paper-grid flex size-full flex-col items-center justify-center gap-2 text-tangerine-deep/70">
            <ImageOff className="size-7" />
            <span className="text-[10px] font-extrabold tracking-[0.14em] uppercase">
              No photo on listing
            </span>
          </div>
        )}
        <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5">
          <Badge tone={originTone} className="shadow-sm">
            {originLabel}
          </Badge>
          {demo ? (
            <Badge tone="amber" className="shadow-sm">
              Demo
            </Badge>
          ) : null}
        </div>
        {listing.format === "auction" ? (
          <span className="absolute right-2.5 bottom-2.5 rounded-full bg-paper/95 px-2.5 py-1 text-[10px] font-bold text-ink shadow-sm">
            Auction
          </span>
        ) : null}
      </div>
      <div className="flex flex-1 flex-col p-4">
        <h3
          className="line-clamp-2 min-h-[2.6em] text-[15px] leading-snug font-bold tracking-[-0.01em] text-ink"
          data-testid="ebay-card-title"
        >
          {listing.title}
        </h3>
        <div className="mt-2.5 flex items-end justify-between gap-3">
          <div>
            <p className="tabular font-display text-[24px] leading-none font-semibold text-ink">
              {formatMoney(listing.priceCents)}
            </p>
            <p className="mt-1.5 text-[11px] font-semibold text-muted">
              {statusLabel} · {formatLabel} · Qty{" "}
              {listing.quantityAvailable ?? listing.quantity}
              {listing.watchCount ? ` · ${listing.watchCount} watching` : ""}
            </p>
          </div>
          <span
            aria-hidden="true"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-canvas text-muted transition-colors group-hover:bg-forest group-hover:text-paper"
          >
            <ArrowUpRight className="size-4" />
          </span>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line/70 pt-3 text-[10px] font-semibold text-muted">
          <span className="truncate">
            {listing.sku ? `SKU ${listing.sku}` : `Item ${listing.id}`}
          </span>
          <span
            aria-hidden="true"
            className="inline-flex shrink-0 items-center gap-1 font-bold text-forest"
          >
            <Sparkles className="size-3" /> Review &amp; AI refresh
          </span>
        </div>
      </div>
      <button
        type="button"
        onClick={(event) => onOpen(event.currentTarget)}
        className="absolute inset-0 z-10 cursor-pointer rounded-3xl focus-visible:ring-2 focus-visible:ring-forest focus-visible:ring-offset-2 focus-visible:ring-offset-canvas focus-visible:outline-none"
        aria-label={cardLabel}
      >
        <span className="sr-only">Open listing details</span>
      </button>
    </article>
  );
}

function SetupRequired({ message, envVars }: { message: string; envVars: string[] }) {
  return (
    <div className="mt-6">
      <Card className="overflow-hidden">
        <div className="gradient-forest p-6 text-paper sm:p-7">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-white/10 text-lime">
            <Store className="size-5" />
          </span>
          <h2 className="mt-4 font-display text-[26px] leading-tight font-semibold">
            Connect eBay to see every active listing
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-paper/70">
            Live eBay inventory sync, AI refresh drafts, revisions, ending listings, and
            publishing are available once your eBay API credentials are configured on the
            server. FlipKit reads all active listings through the eBay Trading API —
            including listings you created directly on eBay — not only listings created
            here.
          </p>
        </div>
        <div className="space-y-4 p-5 sm:p-6">
          <Notice tone="warning" title="eBay listing management is not configured">
            {message}
          </Notice>
          <div>
            <p className="text-[11px] font-extrabold tracking-[0.14em] text-muted uppercase">
              eBay server settings
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {envVars.map((name) => (
                <code
                  key={name}
                  className="rounded-md border border-line bg-canvas px-2 py-1 text-[11px] font-semibold text-forest"
                >
                  {name}
                </code>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Add these variables in your Vercel project (or other deployment) settings,
              then redeploy. The{" "}
              <Link
                href="/settings"
                className="font-bold text-forest underline underline-offset-4"
              >
                Settings page
              </Link>{" "}
              shows live integration status. Ensure your eBay refresh token includes Sell
              Inventory and Trading API scopes. Start with{" "}
              <code className="rounded bg-canvas px-1 py-0.5">
                EBAY_ENVIRONMENT=sandbox
              </code>
              .
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild variant="default">
              <Link href="/settings">Open settings &amp; integration status</Link>
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

function StatTile({
  icon: Icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: typeof Store;
  label: string;
  value: string;
  detail: string;
  tone: "forest" | "tangerine" | "sky" | "sage";
}) {
  const toneClass = {
    forest: "bg-forest text-lime",
    tangerine: "bg-tangerine-soft text-tangerine-deep",
    sky: "bg-sky text-info",
    sage: "bg-sage text-forest",
  }[tone];
  return (
    <Card className="p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2">
        <span
          className={cn("flex size-9 items-center justify-center rounded-xl", toneClass)}
        >
          <Icon className="size-[18px]" />
        </span>
        <span className="text-right text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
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

function EbaySkeleton() {
  return (
    <div
      className="mt-5 space-y-5"
      data-testid="ebay-loading"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="sr-only">Loading eBay listings…</span>
      <Skeleton className="h-20 w-full rounded-2xl" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-32" />
        ))}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between">
        <Skeleton className="h-12 w-full rounded-2xl sm:max-w-sm" />
        <Skeleton className="h-10 w-44 rounded-full" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3].map((index) => (
          <div
            key={index}
            className="overflow-hidden rounded-3xl border border-line bg-paper"
          >
            <Skeleton className="aspect-[16/10] w-full rounded-none" />
            <div className="space-y-3 p-4">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-2/3" />
              <Skeleton className="h-7 w-28" />
              <Skeleton className="h-3 w-full" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
