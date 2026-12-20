"use client";

import {
  ArrowUpRight,
  BarChart3,
  Calculator,
  Check,
  Clock3,
  ExternalLink,
  RefreshCw,
  Save,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, InputAffix } from "@/components/ui/input";
import { DemoNotice, Notice } from "@/components/ui/notice";
import { formatDate, formatMoney, formatPercent } from "@/lib/format";
import { validatePricingInputs } from "./form-validation";
import {
  DEFAULT_FIXED_FEE_CENTS,
  DEFAULT_MARKETPLACE_FEE_RATE,
  quoteAtPrice,
  researchSourceLabel,
} from "@/features/research/pricing";
import { cn } from "@/lib/utils";
import type { InventoryItem } from "../types";

function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return (cents / 100).toFixed(2);
}

export function PricingTab({
  item,
  busy,
  onRefreshResearch,
  onSavePrice,
}: {
  item: InventoryItem;
  busy: string | null;
  onRefreshResearch: () => Promise<void>;
  onSavePrice: (priceCents: number, costBasisCents: number) => Promise<void>;
}) {
  const uid = useId();
  const priceId = `${uid}-asking-price`;
  const costId = `${uid}-cost-basis`;
  const research = item.research;
  const pricing = item.pricing;
  const [priceInput, setPriceInput] = useState(() =>
    centsToInput(
      item.listingPriceCents ??
        pricing?.recommendedCents ??
        research?.stats.medianCents ??
        null,
    ),
  );
  const [costInput, setCostInput] = useState(() => centsToInput(item.costBasisCents));
  const [saving, setSaving] = useState(false);

  const syncToken = `${item.updatedAt}:${item.listingPriceCents ?? "none"}:${item.costBasisCents}:${item.pricing?.recommendedCents ?? "none"}:${item.research?.stats.medianCents ?? "none"}`;
  const [syncedToken, setSyncedToken] = useState(syncToken);
  if (syncedToken !== syncToken) {
    // Sync inputs when the persisted pricing, cost basis, research, or item changes.
    setSyncedToken(syncToken);
    setPriceInput(
      centsToInput(
        item.listingPriceCents ??
          item.pricing?.recommendedCents ??
          item.research?.stats.medianCents ??
          null,
      ),
    );
    setCostInput(centsToInput(item.costBasisCents));
  }

  const feeRate = pricing?.marketplaceFeeRate ?? DEFAULT_MARKETPLACE_FEE_RATE;
  const fixedFee = pricing?.fixedFeeCents ?? DEFAULT_FIXED_FEE_CENTS;
  const validation = validatePricingInputs(priceInput, costInput);
  const priceCents = validation.priceCents;
  const costCents = validation.costCents;
  const quote = useMemo(
    () =>
      priceCents !== null && priceCents > 0
        ? quoteAtPrice(priceCents, costCents ?? item.costBasisCents, feeRate, fixedFee)
        : null,
    [priceCents, costCents, feeRate, fixedFee, item.costBasisCents],
  );

  const researching = busy === "researching";
  const dirty =
    priceCents !== item.listingPriceCents || (costCents ?? 0) !== item.costBasisCents;

  async function handleSave() {
    if (!validation.valid) {
      const target = validation.firstInvalid === "price" ? priceId : costId;
      document.getElementById(target)?.focus();
      return;
    }
    if (priceCents === null || costCents === null) return;
    setSaving(true);
    try {
      await onSavePrice(priceCents, costCents);
      toast.success("Price saved", {
        description: "Shipping estimates and your listing draft were updated.",
      });
    } catch (error) {
      toast.error("Could not save price", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (!research || !pricing) {
    return (
      <Card className="overflow-hidden">
        <div className="paper-grid flex flex-col items-center px-5 py-12 text-center">
          <span className="flex size-14 items-center justify-center rounded-3xl bg-forest text-lime">
            <BarChart3 className="size-6" />
          </span>
          <h2 className="mt-4 font-display text-2xl font-semibold">
            Find out what the market is paying
          </h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
            Run comparable research to see price ranges, get a condition-adjusted
            recommendation, and calculate your fees and profit.
          </p>
          <Button
            variant="accent"
            className="mt-5"
            loading={researching}
            disabled={busy !== null && !researching}
            onClick={() => void onRefreshResearch()}
            data-testid="run-research"
          >
            <Sparkles className="size-4" /> Research comps
          </Button>
        </div>
      </Card>
    );
  }

  const quick = pricing.quickSaleCents;
  const recommended = pricing.recommendedCents;
  const high = pricing.highCents;
  const bandMin = Math.max(
    100,
    Math.round(Math.min(quick, research.stats.lowCents) * 0.85),
  );
  const bandMax = Math.max(high, research.stats.highCents, priceCents ?? 0) * 1.12;
  const position = (value: number) =>
    `${Math.min(100, Math.max(0, ((value - bandMin) / Math.max(1, bandMax - bandMin)) * 100))}%`;

  return (
    <div className="space-y-5">
      {research.demo ? (
        <DemoNotice title="Demo comps — synthetic sold listings">
          {research.disclaimer}
        </DemoNotice>
      ) : (
        <Notice tone="info" title="eBay active listings — asking prices, not sold comps">
          {research.disclaimer}
        </Notice>
      )}

      {/* Recommendation hero */}
      <Card className="overflow-hidden border-forest/20">
        <div className="gradient-forest relative p-5 text-paper sm:p-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-white/12 bg-white/[0.08] px-2.5 py-1 text-[10px] font-extrabold tracking-[0.14em] text-lime uppercase">
                  Recommended price
                </span>
                <Badge tone={research.demo ? "amber" : "blue"}>
                  {researchSourceLabel(research.source)}
                </Badge>
              </div>
              <p
                className="mt-4 font-display text-[48px] leading-[0.9] font-semibold tracking-tight sm:text-[56px]"
                data-testid="recommended-price"
              >
                {formatMoney(recommended)}
              </p>
              <p className="mt-3 text-[13px] leading-relaxed text-paper/80">
                {formatMoney(quick)} quick sale · {formatMoney(high)} patient seller
                <span className="mx-2 text-paper/80">|</span>
                {priceCents !== null
                  ? `You are asking ${formatMoney(priceCents)}`
                  : "Set your asking price below"}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="dark"
                size="sm"
                loading={researching}
                disabled={busy !== null && !researching}
                onClick={() => void onRefreshResearch()}
                data-testid="refresh-comps"
              >
                {!researching ? <RefreshCw className="size-3.5" /> : null}
                Refresh comps
              </Button>
              <Button
                variant="accent"
                size="sm"
                onClick={() => setPriceInput(centsToInput(recommended))}
                disabled={
                  priceCents === recommended && (costCents ?? 0) === item.costBasisCents
                }
              >
                <Check className="size-3.5" /> Use {formatMoney(recommended)}
              </Button>
            </div>
          </div>

          {/* Price band */}
          <div className="mt-6">
            <div className="relative h-2 rounded-full bg-gradient-to-r from-sage/60 via-lime to-tangerine">
              <span
                className="absolute -top-1 h-4 w-1 -translate-x-1/2 rounded-full bg-paper shadow"
                style={{ left: position(quick) }}
                title={`Quick sale ${formatMoney(quick)}`}
              />
              <span
                className="absolute -top-1.5 h-5 w-1.5 -translate-x-1/2 rounded-full bg-lime shadow-[0_0_0_2px_rgba(12,40,32,0.6)]"
                style={{ left: position(recommended) }}
                title={`Recommended ${formatMoney(recommended)}`}
              />
              <span
                className="absolute -top-1 h-4 w-1 -translate-x-1/2 rounded-full bg-paper shadow"
                style={{ left: position(high) }}
                title={`Patient seller ${formatMoney(high)}`}
              />
              {priceCents !== null ? (
                <span
                  className="absolute -top-2 h-6 w-0.5 -translate-x-1/2 rounded-full bg-tangerine shadow-[0_0_0_2px_rgba(255,255,255,0.7)]"
                  style={{ left: position(priceCents) }}
                  title={`Your price ${formatMoney(priceCents)}`}
                />
              ) : null}
            </div>
            <div className="mt-2.5 flex justify-between text-[11px] font-semibold text-paper/80">
              <span>Quick sale {formatMoney(quick)}</span>
              <span>Patient seller {formatMoney(high)}</span>
            </div>
          </div>
        </div>
        <div className="grid gap-0 divide-y divide-line/70 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <StatBlock
            label="Condition adjustment"
            value={`${pricing.conditionMultiplier.toFixed(2)}×`}
            hint={`${item.conditionGrade.replace("_", " ")} vs. good baseline`}
          />
          <StatBlock
            label="Est. marketplace fees"
            value={formatMoney(pricing.estimatedFeeCents)}
            hint={`${formatPercent(feeRate, 2)} + ${formatMoney(fixedFee)} at recommended`}
          />
          <StatBlock
            label="Profit at recommended"
            value={formatMoney(pricing.profitCents)}
            hint={`${formatPercent(pricing.marginPercent)} margin on ${formatMoney(costCents ?? item.costBasisCents)} cost`}
            valueClassName={pricing.profitCents >= 0 ? "text-success" : "text-danger"}
          />
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* Calculator */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calculator className="size-4 text-forest" /> Your price &amp; profit
            </CardTitle>
            <CardDescription>
              Pick a strategy or type your own price. Fees use a 13.25% + $0.30 estimate.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div
              className="grid grid-cols-3 gap-2"
              role="group"
              aria-label="Pricing strategy"
            >
              {[
                {
                  key: "quick",
                  label: "Quick sale",
                  value: quick,
                  hint: "Priced to move",
                },
                {
                  key: "recommended",
                  label: "Recommended",
                  value: recommended,
                  hint: "Balanced",
                },
                {
                  key: "high",
                  label: "Patient",
                  value: high,
                  hint: "Wait for right buyer",
                },
              ].map((option) => {
                const active = priceCents === option.value;
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={active}
                    disabled={busy !== null}
                    onClick={() => setPriceInput(centsToInput(option.value))}
                    className={cn(
                      "cursor-pointer rounded-2xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:opacity-60",
                      active
                        ? "border-forest bg-sage/60 ring-1 ring-forest"
                        : "border-control bg-white hover:border-ink",
                    )}
                  >
                    <p className="flex items-center gap-1 text-[10px] font-extrabold tracking-wide text-muted uppercase">
                      {active ? (
                        <Check className="size-3 text-forest" aria-hidden="true" />
                      ) : null}
                      {option.label}
                    </p>
                    <p className="tabular mt-1 font-display text-lg leading-none font-semibold text-ink">
                      {formatMoney(option.value, { compact: true })}
                    </p>
                    <p className="mt-1.5 hidden text-[10px] leading-snug text-muted sm:block">
                      {option.hint}
                    </p>
                  </button>
                );
              })}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Your asking price"
                htmlFor={priceId}
                error={validation.errors.price}
              >
                <InputAffix
                  id={priceId}
                  prefix="$"
                  inputMode="decimal"
                  value={priceInput}
                  onChange={(event) => setPriceInput(event.target.value)}
                  placeholder="0.00"
                  data-testid="asking-price"
                />
              </Field>
              <Field label="Cost basis" htmlFor={costId} error={validation.errors.cost}>
                <InputAffix
                  id={costId}
                  prefix="$"
                  inputMode="decimal"
                  value={costInput}
                  onChange={(event) => setCostInput(event.target.value)}
                  placeholder="0.00"
                  data-testid="cost-basis"
                />
              </Field>
            </div>

            {quote ? (
              <div className="space-y-2 rounded-2xl bg-canvas/75 p-4 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="text-muted">Buyer pays</span>
                  <span className="tabular font-bold text-ink">
                    {formatMoney(quote.priceCents)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Estimated marketplace fees</span>
                  <span className="tabular font-semibold text-danger">
                    − {formatMoney(quote.estimatedFeeCents)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Net proceeds</span>
                  <span className="tabular font-semibold text-ink">
                    {formatMoney(quote.netProceedsCents)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted">Cost basis</span>
                  <span className="tabular font-semibold text-ink">
                    − {formatMoney(costCents ?? 0)}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-line pt-2.5">
                  <span className="font-bold text-ink">Estimated profit</span>
                  <span
                    className={cn(
                      "tabular font-display text-xl font-semibold",
                      quote.profitCents >= 0 ? "text-success" : "text-danger",
                    )}
                  >
                    {formatMoney(quote.profitCents)}
                    <span className="ml-1.5 font-sans text-[11px] font-bold text-muted">
                      {formatPercent(quote.marginPercent)} margin
                    </span>
                  </span>
                </div>
                <p className="pt-1 text-[11px] leading-relaxed text-muted">
                  Break-even price:{" "}
                  <strong className="font-bold text-ink">
                    {formatMoney(quote.breakEvenCents)}
                  </strong>
                  . Profit excludes packing materials, outbound shipping if you offer free
                  shipping, and taxes.
                </p>
              </div>
            ) : (
              <p className="rounded-2xl bg-canvas/70 p-3 text-xs text-muted">
                Enter a valid asking price to see your estimated payout.
              </p>
            )}

            <Button
              className="w-full"
              loading={saving}
              disabled={!dirty || busy !== null || !validation.valid}
              onClick={() => void handleSave()}
              data-testid="save-price"
            >
              {!saving ? <Save className="size-4" /> : null}
              {dirty ? "Save price & update listing" : "Price saved"}
            </Button>
            <p className="text-center text-[11px] text-muted-soft">
              Fee rates vary by category and seller. Treat estimates as planning guidance.
            </p>
          </CardContent>
        </Card>

        {/* Stats + rationale */}
        <div className="space-y-5">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <TrendingUp className="size-4 text-forest" /> Market snapshot
              </CardTitle>
              <CardDescription>
                Based on {research.stats.count}{" "}
                {research.compType === "sold" ? "comparable sales" : "active listings"}{" "}
                for “{research.query}”.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                <MiniStat label="Low" value={formatMoney(research.stats.lowCents)} />
                <MiniStat
                  label="Median"
                  value={formatMoney(research.stats.medianCents)}
                  highlight
                />
                <MiniStat label="High" value={formatMoney(research.stats.highCents)} />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {research.stats.averageDaysToSell !== null ? (
                  <div className="flex items-center gap-2.5 rounded-2xl bg-canvas/70 p-3">
                    <Clock3 className="size-4 shrink-0 text-forest" />
                    <div>
                      <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                        Avg. days to sell
                      </p>
                      <p className="tabular mt-0.5 text-sm font-bold">
                        {research.stats.averageDaysToSell} days
                      </p>
                    </div>
                  </div>
                ) : null}
                {research.stats.sellThroughRate !== null ? (
                  <div className="flex items-center gap-2.5 rounded-2xl bg-canvas/70 p-3">
                    <ArrowUpRight className="size-4 shrink-0 text-forest" />
                    <div>
                      <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                        Sell-through
                      </p>
                      <p className="tabular mt-0.5 text-sm font-bold">
                        {formatPercent(research.stats.sellThroughRate)}
                      </p>
                    </div>
                  </div>
                ) : null}
                <div className="col-span-2 rounded-2xl bg-canvas/70 p-3">
                  <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                    Why this price
                  </p>
                  <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-muted">
                    {pricing.rationale.map((line) => (
                      <li key={line} className="flex gap-1.5">
                        <span className="text-tangerine">•</span>
                        {line}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex-row items-center justify-between gap-3">
              <div>
                <CardTitle>
                  Comparable {research.compType === "sold" ? "sales" : "listings"}
                </CardTitle>
                <CardDescription className="mt-1">
                  {research.demo
                    ? "Every row below is synthetic demo data."
                    : "Live asking prices from eBay Browse."}
                </CardDescription>
              </div>
              <Badge tone={research.demo ? "amber" : "blue"}>
                {research.demo ? "Demo" : "eBay live"}
              </Badge>
            </CardHeader>
            <CardContent className="pt-0">
              <ul className="divide-y divide-line/70">
                {research.comps.map((comp) => (
                  <li
                    key={comp.id}
                    className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="line-clamp-2 text-[13px] leading-snug font-bold text-ink">
                        {comp.title}
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted">
                        <span>{comp.condition}</span>
                        <span className="text-line-strong">•</span>
                        <span>
                          {comp.date
                            ? comp.kind === "sold"
                              ? `Sold ${formatDate(comp.date, { month: "short", day: "numeric", year: "numeric" })}`
                              : `Listed ${formatDate(comp.date, { month: "short", day: "numeric", year: "numeric" })}`
                            : comp.kind === "sold"
                              ? "Sold"
                              : "Active listing"}
                        </span>
                        {research.demo ? (
                          <>
                            <span className="text-line-strong">•</span>
                            <span className="font-semibold text-warning">Demo comp</span>
                          </>
                        ) : null}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="tabular font-display text-lg leading-none font-semibold text-ink">
                        {formatMoney(comp.priceCents)}
                      </span>
                      {comp.url ? (
                        <a
                          href={comp.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex size-8 items-center justify-center rounded-full bg-canvas text-muted transition hover:bg-forest hover:text-paper"
                          aria-label={`Open comparable listing: ${comp.title}`}
                        >
                          <ExternalLink className="size-3.5" />
                        </a>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function StatBlock({
  label,
  value,
  hint,
  valueClassName,
}: {
  label: string;
  value: string;
  hint: string;
  valueClassName?: string;
}) {
  return (
    <div className="p-4 sm:p-5">
      <p className="text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
        {label}
      </p>
      <p
        className={cn(
          "tabular mt-1.5 font-display text-[22px] leading-none font-semibold text-ink",
          valueClassName,
        )}
      >
        {value}
      </p>
      <p className="mt-1.5 text-[11px] leading-snug text-muted">{hint}</p>
    </div>
  );
}

function MiniStat({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl p-3",
        highlight ? "bg-forest text-paper" : "bg-canvas/70",
      )}
    >
      <p
        className={cn(
          "text-[10px] font-extrabold tracking-wide uppercase",
          highlight ? "text-lime" : "text-muted",
        )}
      >
        {label}
      </p>
      <p
        className={cn(
          "tabular mt-1 font-display text-lg leading-none font-semibold",
          highlight ? "text-paper" : "text-ink",
        )}
      >
        {value}
      </p>
    </div>
  );
}
