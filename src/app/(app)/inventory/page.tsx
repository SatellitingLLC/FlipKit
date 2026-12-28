"use client";

import Link from "next/link";
import { Camera, Loader2, PackageOpen, Plus, Search, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { LoadingStatus } from "@/components/ui/loading-status";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { ItemCard } from "@/features/inventory/components/item-card";
import { useInventoryItems } from "@/features/inventory/hooks";
import {
  inventoryStatuses,
  inventoryStatusMeta,
  type InventoryItem,
  type InventoryStatus,
  type InventoryStatusFilter,
} from "@/features/inventory/types";
import { effectivePriceCents } from "@/features/inventory/components/item-card";
import { pluralize } from "@/lib/format";
import { cn } from "@/lib/utils";

export type SortKey = "newest" | "price-desc" | "price-asc" | "profit-desc";

export default function InventoryPage() {
  const { items, loading, error, refresh, refreshing } = useInventoryItems();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<InventoryStatusFilter>("all");
  const [sort, setSort] = useState<SortKey>("newest");

  const counts = useMemo(() => {
    const map = new Map<InventoryStatus, number>();
    for (const item of items) map.set(item.status, (map.get(item.status) ?? 0) + 1);
    return map;
  }, [items]);

  const analyzingCount = counts.get("analyzing") ?? 0;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let result = items.filter((item) => {
      if (statusFilter !== "all" && item.status !== statusFilter) return false;
      if (!q) return true;
      return [item.title, item.brand, item.model, item.category, item.sku, ...item.tags]
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
    result = [...result].sort((a, b) => compareInventoryItems(a, b, sort));
    return result;
  }, [items, query, statusFilter, sort]);

  const filterOptions: Array<{ value: InventoryStatusFilter; label: string }> = [
    { value: "all", label: "All items" },
    ...inventoryStatuses.map((status) => ({
      value: status,
      label: inventoryStatusMeta[status].label,
    })),
  ];

  if (error && items.length === 0) {
    return (
      <div className="mx-auto flex min-h-[60dvh] w-full max-w-lg flex-col items-center justify-center px-4 py-16 text-center">
        <div className="w-full">
          <Notice tone="danger" title="Could not load your inventory">
            {error}
          </Notice>
        </div>
        <Button className="mt-4" loading={refreshing} onClick={() => void refresh()}>
          Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-10">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-extrabold tracking-[0.2em] text-tangerine-deep uppercase">
            Your vault
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-[32px] leading-none font-semibold text-ink sm:text-[40px]">
              Inventory
            </h1>
            {!loading ? (
              <Badge tone="neutral" className="mt-1">
                {pluralize(items.length, "item")}
              </Badge>
            ) : null}
          </div>
        </div>
        <Button asChild variant="accent" className="hidden sm:inline-flex">
          <Link href="/inventory/new">
            <Plus className="size-4" />
            Add item
          </Link>
        </Button>
      </div>

      {analyzingCount > 0 ? (
        <p
          role="status"
          aria-live="polite"
          className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-info"
        >
          <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
          AI is processing {analyzingCount === 1
            ? "1 item"
            : `${analyzingCount} items`}{" "}
          in the background — this list updates automatically.
        </p>
      ) : null}

      {error ? (
        <div className="mt-5">
          <Notice
            tone="danger"
            title="Could not refresh inventory"
            action={
              <Button
                variant="secondary"
                size="sm"
                loading={refreshing}
                onClick={() => void refresh()}
              >
                Retry
              </Button>
            }
          >
            {error}
          </Notice>
        </div>
      ) : null}

      {/* Controls */}
      <div className="mt-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search title, brand, SKU, tag…"
            aria-label="Search inventory"
            className="pl-11"
          />
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-muted lg:hidden">
            {filtered.length} of {items.length} shown
          </span>
          <Select
            aria-label="Sort inventory"
            value={sort}
            onChange={(event) => setSort(event.target.value as SortKey)}
            wrapperClassName="w-[168px] shrink-0"
            className="h-11 rounded-full"
          >
            <option value="newest">Newest first</option>
            <option value="price-desc">Price: high to low</option>
            <option value="price-asc">Price: low to high</option>
            <option value="profit-desc">Profit: high to low</option>
          </Select>
        </div>
      </div>

      <div className="no-scrollbar -mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0">
        {filterOptions.map((option) => {
          const count =
            option.value === "all" ? items.length : (counts.get(option.value) ?? 0);
          const active = statusFilter === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => setStatusFilter(option.value)}
              aria-pressed={active}
              className={cn(
                "inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-[12px] font-bold transition-colors",
                active
                  ? "border-forest bg-forest text-paper"
                  : "border-line bg-paper text-muted hover:border-line-strong hover:text-ink",
              )}
            >
              {option.label}
              <span
                className={cn(
                  "tabular rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold",
                  active ? "bg-white/15 text-lime" : "bg-canvas text-muted",
                )}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      <h2 className="sr-only">Inventory items</h2>
      {/* Content */}
      {loading ? (
        <>
          <LoadingStatus label="Loading inventory" />
          <div
            className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4"
            aria-hidden="true"
          >
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <div
                key={index}
                className="overflow-hidden rounded-3xl border border-line bg-paper"
              >
                <Skeleton className="aspect-[4/3] w-full rounded-none" />
                <div className="space-y-2.5 p-4">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-4 w-full" />
                  <Skeleton className="h-4 w-2/3" />
                  <Skeleton className="mt-4 h-6 w-24" />
                </div>
              </div>
            ))}
          </div>
        </>
      ) : items.length === 0 ? (
        <div className="mt-6 overflow-hidden rounded-4xl border border-line/85 bg-paper shadow-soft">
          <div className="paper-grid relative flex flex-col items-center px-5 py-12 text-center sm:px-10 sm:py-16">
            <div className="flex size-16 items-center justify-center rounded-3xl bg-forest text-lime shadow-lift">
              <PackageOpen className="size-7" strokeWidth={1.7} />
            </div>
            <h2 className="mt-5 font-display text-[28px] leading-tight font-semibold sm:text-[34px]">
              Your vault is ready for its first find
            </h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
              Photograph something you want to sell and FlipKit will prepare the details,
              pricing, and listing draft.
            </p>
            <div className="mt-6 flex w-full flex-col justify-center gap-2.5 sm:w-auto sm:flex-row">
              <Button asChild variant="accent" size="lg">
                <Link href="/inventory/new">
                  <Camera className="size-[18px]" />
                  Capture an item
                </Link>
              </Button>
            </div>
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-6 flex flex-col items-center rounded-4xl border border-dashed border-line-strong bg-paper/60 px-5 py-14 text-center">
          <span className="flex size-13 items-center justify-center rounded-2xl bg-canvas text-muted">
            <SearchX className="size-6" />
          </span>
          <h2 className="mt-4 text-lg font-bold">No items match those filters</h2>
          <p className="mt-1 max-w-sm text-sm text-muted">
            Try a different search term or clear the filters to see your whole vault.
          </p>
          <Button
            variant="secondary"
            className="mt-5"
            onClick={() => {
              setQuery("");
              setStatusFilter("all");
            }}
          >
            Clear search &amp; filters
          </Button>
        </div>
      ) : (
        <>
          <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-3 xl:grid-cols-4">
            {filtered.map((item) => (
              <ItemCard key={`${item.id}:${item.status}`} item={item} />
            ))}
          </div>
          <p className="mt-6 text-center text-xs font-medium text-muted lg:hidden">
            Showing {pluralize(filtered.length, "item")} · pull up to capture something
            new
          </p>
        </>
      )}

      {/* Mobile floating quick action (above bottom nav) */}
      {items.length > 0 ? (
        <Link
          href="/inventory/new"
          aria-label="Add inventory item"
          className="fixed right-4 bottom-24 z-30 inline-flex size-12 items-center justify-center rounded-full bg-forest text-paper shadow-lift transition active:scale-95 sm:hidden"
        >
          <Plus className="size-5" />
        </Link>
      ) : null}
    </div>
  );
}

export function compareInventoryItems(
  a: InventoryItem,
  b: InventoryItem,
  sort: SortKey,
): number {
  const aAnalyzing = a.status === "analyzing";
  const bAnalyzing = b.status === "analyzing";
  if (aAnalyzing !== bAnalyzing) return aAnalyzing ? -1 : 1;
  if (sort === "newest") return b.updatedAt.localeCompare(a.updatedAt);
  const priceA = effectivePriceCents(a) ?? -1;
  const priceB = effectivePriceCents(b) ?? -1;
  if (sort === "price-desc") return priceB - priceA;
  if (sort === "price-asc") return priceA - priceB;
  const profitA = a.pricing?.profitCents ?? -Infinity;
  const profitB = b.pricing?.profitCents ?? -Infinity;
  return profitB - profitA;
}
