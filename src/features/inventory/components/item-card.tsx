import Link from "next/link";
import { ArrowUpRight, Loader2 } from "lucide-react";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { conditionGradeMeta } from "@/features/condition/types";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { inventoryStatusMeta, type InventoryItem } from "../types";
import { ItemCover } from "./item-cover";

export function effectivePriceCents(item: InventoryItem): number | null {
  return (
    item.listingPriceCents ??
    item.targetPriceCents ??
    item.pricing?.recommendedCents ??
    null
  );
}

export function ItemCard({
  item,
  className,
}: {
  item: InventoryItem;
  className?: string;
}) {
  const status = inventoryStatusMeta[item.status];
  const isAnalyzing = item.status === "analyzing";
  const price = effectivePriceCents(item);
  const estimateFee =
    price && item.pricing
      ? Math.round(price * item.pricing.marketplaceFeeRate) + item.pricing.fixedFeeCents
      : null;
  const profit =
    price && estimateFee !== null
      ? price - estimateFee - item.costBasisCents
      : (item.pricing?.profitCents ?? null);

  return (
    <Link
      href={`/inventory/${item.id}`}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-3xl border border-line/85 bg-paper shadow-soft transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-lift focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest",
        isAnalyzing && "border-info/35 hover:border-info/50",
        className,
      )}
      aria-busy={isAnalyzing || undefined}
      data-testid="item-card"
      data-status={item.status}
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-canvas">
        <ItemCover
          itemId={item.id}
          title={item.title}
          className="size-full transition-transform duration-500 group-hover:scale-[1.035]"
        />
        <div className="absolute top-3 left-3">
          <Badge tone={status.tone as BadgeTone} className="shadow-sm">
            {isAnalyzing ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : null}
            {status.label}
          </Badge>
        </div>
        {item.status === "ready" && item.listing ? (
          <span className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full bg-paper/95 px-2.5 py-1 text-[10px] font-extrabold tracking-wide text-forest uppercase shadow-sm backdrop-blur-sm">
            Draft ready
          </span>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col p-3.5 sm:p-4">
        <p className="truncate text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
          {item.brand && item.brand !== "Unbranded" ? `${item.brand} · ` : ""}
          {item.category.split(">").pop()?.trim() || "Uncategorized"}
        </p>
        <h3 className="mt-1.5 line-clamp-2 min-h-[2.6em] text-[15px] leading-[1.3] font-bold tracking-[-0.01em] text-ink">
          {item.title}
        </h3>

        <div className="mt-3.5 flex items-end justify-between gap-2 border-t border-line/70 pt-3">
          <div className="min-w-0">
            {isAnalyzing ? (
              <>
                <p className="flex items-center gap-1.5 font-display text-[18px] leading-none font-semibold text-ink">
                  <Loader2
                    className="size-4 shrink-0 animate-spin text-info"
                    aria-hidden="true"
                  />
                  AI processing…
                </p>
                <p className="mt-1.5 truncate text-[11px] font-semibold text-muted">
                  Details unlock when analysis finishes
                </p>
              </>
            ) : (
              <>
                <p className="tabular font-display text-[22px] leading-none font-semibold text-ink">
                  {price !== null ? formatMoney(price) : "No price yet"}
                </p>
                <p className="mt-1.5 truncate text-[11px] font-semibold text-muted">
                  {conditionGradeMeta[item.conditionGrade].label}
                  {profit !== null ? (
                    <>
                      {" "}
                      ·{" "}
                      <span className={profit >= 0 ? "text-success" : "text-danger"}>
                        {profit >= 0 ? "+" : ""}
                        {formatMoney(profit)} est.
                      </span>
                    </>
                  ) : (
                    " · Needs analysis"
                  )}
                </p>
              </>
            )}
          </div>
          <span className="hidden size-8 shrink-0 items-center justify-center rounded-full bg-canvas text-muted transition-colors group-hover:bg-forest group-hover:text-paper sm:inline-flex">
            <ArrowUpRight className="size-4" />
          </span>
        </div>
      </div>
    </Link>
  );
}
