"use client";

import {
  Box,
  CheckCircle2,
  Info,
  Package,
  RefreshCw,
  Ruler,
  Save,
  Truck,
  Weight,
} from "lucide-react";
import { useId, useState } from "react";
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
import { Switch } from "@/components/ui/switch";
import { Notice } from "@/components/ui/notice";
import { formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { InventoryItem, ItemDimensions } from "../types";
import { validateShippingInputs } from "./form-validation";

function numToInput(value: number | null | undefined): string {
  if (value === null || value === undefined) return "";
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

export function ShippingTab({
  item,
  busy,
  onSaveShipping,
}: {
  item: InventoryItem;
  busy: string | null;
  onSaveShipping: (
    weightOz: number,
    dimensions: ItemDimensions,
    fragile: boolean,
  ) => Promise<void>;
}) {
  const uid = useId();
  const weightId = `${uid}-shipping-weight`;
  const lengthId = `${uid}-shipping-length`;
  const widthId = `${uid}-shipping-width`;
  const heightId = `${uid}-shipping-height`;
  const shipping = item.shipping;
  const [weight, setWeight] = useState(() =>
    numToInput(item.weightOz ?? shipping?.package.weightOz),
  );
  const [length, setLength] = useState(() =>
    numToInput(item.dimensions?.lengthIn ?? shipping?.package.lengthIn),
  );
  const [width, setWidth] = useState(() =>
    numToInput(item.dimensions?.widthIn ?? shipping?.package.widthIn),
  );
  const [height, setHeight] = useState(() =>
    numToInput(item.dimensions?.heightIn ?? shipping?.package.heightIn),
  );
  const [fragile, setFragile] = useState(
    item.fragile ?? shipping?.package.fragile ?? false,
  );
  const [saving, setSaving] = useState(false);

  const syncToken = `${item.id}:${item.updatedAt}`;
  const [syncedToken, setSyncedToken] = useState(syncToken);
  if (syncedToken !== syncToken) {
    // Sync measurements when the persisted item or shipping plan changes.
    const current = item.shipping;
    setSyncedToken(syncToken);
    setWeight(numToInput(item.weightOz ?? current?.package.weightOz));
    setLength(numToInput(item.dimensions?.lengthIn ?? current?.package.lengthIn));
    setWidth(numToInput(item.dimensions?.widthIn ?? current?.package.widthIn));
    setHeight(numToInput(item.dimensions?.heightIn ?? current?.package.heightIn));
    setFragile(item.fragile ?? current?.package.fragile ?? false);
  }

  const validation = validateShippingInputs({ weight, length, width, height });
  const fieldIds = {
    weight: weightId,
    length: lengthId,
    width: widthId,
    height: heightId,
  };

  async function handleSave() {
    if (!validation.valid || !validation.parsed) {
      if (validation.firstInvalid) {
        document.getElementById(fieldIds[validation.firstInvalid])?.focus();
      }
      return;
    }
    setSaving(true);
    try {
      await onSaveShipping(
        Math.round(validation.parsed.w),
        {
          lengthIn: validation.parsed.l,
          widthIn: validation.parsed.wd,
          heightIn: validation.parsed.h,
        },
        fragile,
      );
      toast.success("Shipping plan updated", {
        description: "Your listing draft now uses the new package and shipping strategy.",
      });
    } catch (error) {
      toast.error("Could not update shipping", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  if (!shipping) {
    return (
      <div className="space-y-5">
        <Notice tone="warning" role="status" title="Shipping measurements missing">
          Add the packed weight and box dimensions below to calculate a shipping estimate.
          FlipKit will not generate estimates from demo defaults. Estimates are planning
          guidance, not live carrier rates.
        </Notice>
        <PackageForm
          weightId={weightId}
          lengthId={lengthId}
          widthId={widthId}
          heightId={heightId}
          weight={weight}
          setWeight={setWeight}
          length={length}
          setLength={setLength}
          width={width}
          setWidth={setWidth}
          height={height}
          setHeight={setHeight}
          fragile={fragile}
          setFragile={setFragile}
          saving={saving}
          disabled={busy !== null}
          errors={validation.errors}
          onSave={handleSave}
          buttonLabel="Calculate shipping plan"
        />
      </div>
    );
  }

  const recommended =
    shipping.services.find((service) => service.id === shipping.recommendedServiceId) ??
    shipping.services[0];
  const desiredPrice =
    item.listingPriceCents ?? item.targetPriceCents ?? shipping.listingPriceCentsUsed;
  const stale = desiredPrice !== shipping.listingPriceCentsUsed;

  return (
    <div className="space-y-5">
      <Notice tone="info" title="Planning estimates — not live carrier rates">
        {shipping.disclaimer}
      </Notice>
      {stale ? (
        <Notice
          tone="warning"
          role="status"
          title="Your asking price changed since this estimate"
          action={
            <Button
              variant="secondary"
              size="sm"
              loading={saving}
              disabled={busy !== null}
              onClick={() => void handleSave()}
            >
              <RefreshCw className="size-3.5" /> Recalculate
            </Button>
          }
        >
          The shipping suggestion below was calculated at{" "}
          {formatMoney(shipping.listingPriceCentsUsed)}. Recalculate to refresh the
          free-shipping recommendation for your current price of{" "}
          {formatMoney(desiredPrice)}.
        </Notice>
      ) : null}

      {recommended ? (
        <Card className="overflow-hidden">
          <div className="gradient-forest relative p-5 text-paper sm:p-6">
            <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <span className="rounded-full border border-white/12 bg-white/[0.08] px-2.5 py-1 text-[10px] font-extrabold tracking-[0.14em] text-lime uppercase">
                  Recommended service
                </span>
                <p
                  className="mt-4 font-display text-[34px] leading-none font-semibold sm:text-[42px]"
                  data-testid="recommended-service"
                >
                  {recommended.carrier} {recommended.service}
                </p>
                <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-paper/80">
                  <span className="font-bold text-paper">
                    {formatMoney(recommended.costCents)} estimated label
                  </span>
                  <span className="text-paper/80">|</span>
                  <span>
                    {recommended.daysMin}–{recommended.daysMax} business days
                  </span>
                  {recommended.tracking ? (
                    <>
                      <span className="text-paper/80">|</span>
                      <span>Tracking included</span>
                    </>
                  ) : null}
                </p>
              </div>
              <div className="rounded-3xl bg-white/[0.08] p-4 sm:min-w-[210px]">
                <p className="text-[10px] font-extrabold tracking-[0.14em] text-paper/80 uppercase">
                  Suggested listing strategy
                </p>
                <p className="mt-1.5 text-lg font-bold text-lime">
                  {shipping.freeShippingSuggested
                    ? "Offer free shipping"
                    : "Buyer pays shipping"}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-paper/80">
                  {shipping.freeShippingSuggested
                    ? `Absorb the ${formatMoney(shipping.recommendedCostCents)} label — about ${Math.round((shipping.recommendedCostCents / Math.max(1, shipping.listingPriceCentsUsed)) * 100)}% of your asking price.`
                    : `Charge buyers ${formatMoney(shipping.buyerShippingCents)} at checkout.`}
                </p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-x-5 gap-y-2 border-t border-white/10 pt-4 text-xs font-semibold text-paper/80">
              <span className="inline-flex items-center gap-1.5">
                <Box className="size-3.5 text-lime" /> {shipping.package.label} ·{" "}
                {shipping.package.lengthIn} × {shipping.package.widthIn} ×{" "}
                {shipping.package.heightIn} in
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Weight className="size-3.5 text-lime" /> {shipping.package.weightOz} oz
                packed
              </span>
              {shipping.package.fragile ? (
                <span className="inline-flex items-center gap-1.5 text-tangerine">
                  Fragile · pack with extra care
                </span>
              ) : null}
            </div>
          </div>
          <div className="grid divide-y divide-line/70 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-4">
              <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                Asking price used
              </p>
              <p className="tabular mt-1 font-display text-xl font-semibold">
                {formatMoney(shipping.listingPriceCentsUsed)}
              </p>
            </div>
            <div className="p-4">
              <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                Net after label cost
              </p>
              <p className="tabular mt-1 font-display text-xl font-semibold">
                {formatMoney(shipping.estimatedNetAtListingPriceCents)}
              </p>
              <p className="mt-1 text-[11px] text-muted">
                Before marketplace fees &amp; cost basis
              </p>
            </div>
            <div className="p-4">
              <p className="text-[10px] font-extrabold tracking-wide text-muted uppercase">
                {shipping.freeShippingSuggested
                  ? "If buyer pays instead"
                  : "If you offer free shipping"}
              </p>
              <p className="tabular mt-1 font-display text-xl font-semibold">
                {formatMoney(
                  shipping.freeShippingSuggested
                    ? shipping.estimatedNetAtListingPriceCents +
                        shipping.recommendedCostCents
                    : shipping.estimatedNetAtListingPriceCents -
                        shipping.recommendedCostCents,
                )}
              </p>
              <p className="mt-1 text-[11px] text-muted">Alternative shipping strategy</p>
            </div>
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Truck className="size-4 text-forest" /> Carrier options
            </CardTitle>
            <CardDescription>
              Deterministic planning estimates based on weight, dimensions, fragility, and
              category. Confirm current rates with your carrier or shipping platform
              before buying postage.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <ul className="divide-y divide-line/70">
              {shipping.services.map((service) => (
                <li
                  key={service.id}
                  className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="text-sm font-bold text-ink">
                        {service.carrier} {service.service}
                      </p>
                      {service.recommended ? (
                        <Badge tone="green">
                          <CheckCircle2 className="size-3" /> Recommended
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-[11px] text-muted">
                      {service.daysMin}–{service.daysMax} business days
                      {service.note ? ` · ${service.note}` : ""}
                    </p>
                  </div>
                  <span
                    className={cn(
                      "tabular shrink-0 font-display text-xl leading-none font-semibold",
                      service.recommended ? "text-forest" : "text-ink",
                    )}
                  >
                    {formatMoney(service.costCents)}
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <div className="space-y-5">
          <PackageForm
            weightId={weightId}
            lengthId={lengthId}
            widthId={widthId}
            heightId={heightId}
            weight={weight}
            setWeight={setWeight}
            length={length}
            setLength={setLength}
            width={width}
            setWidth={setWidth}
            height={height}
            setHeight={setHeight}
            fragile={fragile}
            setFragile={setFragile}
            saving={saving}
            disabled={busy !== null}
            errors={validation.errors}
            onSave={handleSave}
            buttonLabel="Save & recalculate"
            compact
          />
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Package className="size-4 text-forest" /> Packing notes
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <ul className="space-y-2.5">
                {shipping.packagingNotes.map((note) => (
                  <li
                    key={note}
                    className="flex gap-2.5 text-[13px] leading-relaxed text-ink/85"
                  >
                    <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-sage text-forest">
                      <Info className="size-2.5" />
                    </span>
                    {note}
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

function PackageForm({
  weightId,
  lengthId,
  widthId,
  heightId,
  weight,
  setWeight,
  length,
  setLength,
  width,
  setWidth,
  height,
  setHeight,
  fragile,
  setFragile,
  saving,
  disabled,
  errors,
  onSave,
  buttonLabel,
  compact = false,
}: {
  weightId: string;
  lengthId: string;
  widthId: string;
  heightId: string;
  weight: string;
  setWeight: (value: string) => void;
  length: string;
  setLength: (value: string) => void;
  width: string;
  setWidth: (value: string) => void;
  height: string;
  setHeight: (value: string) => void;
  fragile: boolean;
  setFragile: (value: boolean) => void;
  saving: boolean;
  disabled: boolean;
  errors: Partial<Record<"weight" | "length" | "width" | "height", string>>;
  onSave: () => void;
  buttonLabel: string;
  compact?: boolean;
}) {
  const hasErrors = Object.values(errors).some(Boolean);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Ruler className="size-4 text-forest" /> Packed weight &amp; box size
        </CardTitle>
        <CardDescription>
          Measure the parcel as it will ship — including padding.{" "}
          {compact ? "Saving updates the listing draft." : ""}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Field
          label="Packed weight"
          htmlFor={weightId}
          error={errors.weight}
          hint="Ounces (16 oz = 1 lb). Include box and packing material."
        >
          <InputAffix
            id={weightId}
            data-testid="shipping-weight"
            inputMode="decimal"
            suffix="oz"
            value={weight}
            onChange={(event) => setWeight(event.target.value)}
            placeholder="e.g. 32"
          />
        </Field>
        <div className="grid grid-cols-3 gap-2.5">
          <Field label="Length" htmlFor={lengthId} error={errors.length}>
            <InputAffix
              id={lengthId}
              inputMode="decimal"
              suffix="in"
              value={length}
              onChange={(event) => setLength(event.target.value)}
              placeholder="12"
              inputClassName="px-2.5"
            />
          </Field>
          <Field label="Width" htmlFor={widthId} error={errors.width}>
            <InputAffix
              id={widthId}
              inputMode="decimal"
              suffix="in"
              value={width}
              onChange={(event) => setWidth(event.target.value)}
              placeholder="10"
              inputClassName="px-2.5"
            />
          </Field>
          <Field label="Height" htmlFor={heightId} error={errors.height}>
            <InputAffix
              id={heightId}
              inputMode="decimal"
              suffix="in"
              value={height}
              onChange={(event) => setHeight(event.target.value)}
              placeholder="6"
              inputClassName="px-2.5"
            />
          </Field>
        </div>
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-canvas/70 px-4 py-3">
          <div>
            <p className="text-[13px] font-bold text-ink">Fragile item</p>
            <p className="mt-0.5 text-[11px] leading-snug text-muted">
              Prefers faster tracked services and adds packing reminders.
            </p>
          </div>
          <Switch
            checked={fragile}
            onCheckedChange={setFragile}
            aria-label="Fragile item"
          />
        </div>
        <Button
          className="w-full"
          loading={saving}
          disabled={disabled || hasErrors}
          onClick={onSave}
          data-testid="save-shipping"
        >
          {!saving ? <Save className="size-4" /> : null}
          {buttonLabel}
        </Button>
      </CardContent>
    </Card>
  );
}
