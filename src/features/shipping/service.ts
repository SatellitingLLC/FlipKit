import { ValidationError } from "@/lib/errors";
import type {
  PackageSpec,
  PackageType,
  ShippingInput,
  ShippingQuote,
  ShippingRateProvider,
  ShippingRecommendation,
} from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;

export const SHIPPING_DISCLAIMER =
  "Planning estimates only — not live carrier rates. Confirm packed weight, dimensions, and current rates with a shipping platform before buying postage.";

export const MISSING_SHIPPING_MEASUREMENTS_MESSAGE =
  "Shipping measurements are missing. Add the packed weight and box dimensions before calculating a shipping estimate.";

/** Live shipping estimates need real packed measurements; demo defaults are never substituted. */
export function hasShippingMeasurements(
  input: Pick<ShippingInput, "weightOz" | "dimensions">,
): boolean {
  const weight = input.weightOz;
  if (typeof weight !== "number" || !Number.isFinite(weight) || weight <= 0) return false;
  const dims = input.dimensions;
  if (!dims) return false;
  return [dims.lengthIn, dims.widthIn, dims.heightIn].every(
    (value) => typeof value === "number" && Number.isFinite(value) && value > 0,
  );
}

function roundUpToFiveCents(cents: number): number {
  return Math.ceil(cents / 5) * 5;
}

function choosePackageType(
  weightOz: number,
  dims: Pick<PackageSpec, "lengthIn" | "widthIn" | "heightIn">,
  fragile: boolean,
): PackageType {
  const maxDim = Math.max(dims.lengthIn, dims.widthIn, dims.heightIn);
  const minDim = Math.min(dims.lengthIn, dims.widthIn, dims.heightIn);
  if (maxDim >= 26 && minDim <= 5) return "tube";
  if (!fragile && weightOz <= 16 && dims.heightIn <= 1.5 && maxDim <= 16)
    return "padded_envelope";
  if (!fragile && weightOz <= 48 && dims.heightIn <= 3 && maxDim <= 20)
    return "poly_mailer";
  return "box";
}

const packageLabels: Record<PackageType, string> = {
  box: "Shipping box",
  poly_mailer: "Poly mailer",
  padded_envelope: "Padded envelope",
  tube: "Shipping tube",
};

export function buildPackage(input: ShippingInput): PackageSpec {
  if (!hasShippingMeasurements(input)) {
    throw new ValidationError(MISSING_SHIPPING_MEASUREMENTS_MESSAGE);
  }
  const dims = input.dimensions!;
  const rawWeight = input.weightOz!;
  // Preserve explicit false: never OR with a demo/profile default.
  const fragile = input.fragile === true;
  const type = choosePackageType(rawWeight, dims, fragile);
  return {
    type,
    label: packageLabels[type],
    lengthIn: roundToStep(dims.lengthIn, 0.5),
    widthIn: roundToStep(dims.widthIn, 0.5),
    heightIn: roundToStep(dims.heightIn, 0.5),
    weightOz: Math.max(1, Math.round(rawWeight)),
    fragile,
  };
}

function roundToStep(value: number, step: number): number {
  return Math.max(step, Math.round(value / step) * step);
}

function cubicFeet(pkg: PackageSpec): number {
  return (pkg.lengthIn * pkg.widthIn * pkg.heightIn) / 1728;
}

function isBookCategory(category: string, title: string): boolean {
  return /\b(book|books|magazine|comics?|manga)\b/i.test(`${category} ${title}`);
}

export function recommendShipping(
  input: ShippingInput,
  now = new Date(),
): ShippingRecommendation {
  const pkg = buildPackage(input);
  const weightOz = pkg.weightOz;
  const oversizeSurcharge =
    Math.max(pkg.lengthIn, pkg.widthIn, pkg.heightIn) > 22 ||
    pkg.lengthIn + 2 * (pkg.widthIn + pkg.heightIn) > 84
      ? 700
      : 0;
  const heavySurcharge = weightOz > 160 ? Math.round((weightOz - 160) * 7) : 0;
  const surcharge = oversizeSurcharge + heavySurcharge;
  const vol = cubicFeet(pkg);

  const quotes: ShippingQuote[] = [];

  // USPS Ground Advantage — economy ground with tracking and $100 insurance included.
  if (weightOz <= 1120) {
    const cost = 550 + Math.round(weightOz * 16) + surcharge + (vol > 3 ? 350 : 0);
    quotes.push({
      id: "usps-ground-advantage",
      carrier: "USPS",
      service: "Ground Advantage",
      costCents: roundUpToFiveCents(cost),
      daysMin: 2,
      daysMax: 5,
      tracking: true,
      recommended: false,
      note: "$100 insurance included",
    });
  }

  // USPS Priority Mail — faster option; capped near a flat-rate box price for small parcels.
  if (weightOz <= 1120) {
    const raw = 895 + Math.round(weightOz * 20) + surcharge;
    const capped = vol <= 1.5 ? Math.min(raw, 2195) : raw;
    quotes.push({
      id: "usps-priority",
      carrier: "USPS",
      service: "Priority Mail",
      costCents: roundUpToFiveCents(capped),
      daysMin: 1,
      daysMax: 3,
      tracking: true,
      recommended: false,
      note: pkg.fragile ? "Good choice for fragile items" : "$100 insurance included",
    });
  }

  // USPS Media Mail — only for eligible books and media.
  if (isBookCategory(input.category, input.title)) {
    const cost = 425 + Math.round(weightOz * 6) + heavySurcharge;
    quotes.push({
      id: "usps-media-mail",
      carrier: "USPS",
      service: "Media Mail",
      costCents: roundUpToFiveCents(cost),
      daysMin: 2,
      daysMax: 8,
      tracking: true,
      recommended: false,
      note: "Eligible books and media only",
    });
  }

  // UPS Ground — reliable for heavier parcels.
  if (weightOz <= 1120) {
    const cost = 1050 + Math.round(weightOz * 15) + surcharge + (vol > 4 ? 450 : 0);
    quotes.push({
      id: "ups-ground",
      carrier: "UPS",
      service: "Ground",
      costCents: roundUpToFiveCents(cost),
      daysMin: 1,
      daysMax: 5,
      tracking: true,
      recommended: false,
      note: "Commercial and residential delivery",
    });
  }

  // FedEx Ground — alternative heavy-parcel option.
  if (weightOz <= 1120) {
    const cost = 1090 + Math.round(weightOz * 14) + surcharge + (vol > 4 ? 400 : 0);
    quotes.push({
      id: "fedex-ground",
      carrier: "FedEx",
      service: "Ground",
      costCents: roundUpToFiveCents(cost),
      daysMin: 1,
      daysMax: 5,
      tracking: true,
      recommended: false,
      note: "Residential delivery estimate",
    });
  }

  if (quotes.length === 0) {
    quotes.push({
      id: "freight-estimate",
      carrier: "Freight",
      service: "Oversize freight estimate",
      costCents: roundUpToFiveCents(3995 + Math.round(weightOz * 4)),
      daysMin: 3,
      daysMax: 10,
      tracking: true,
      recommended: false,
      note: "Parcel exceeds common carrier limits — confirm freight options",
    });
  }

  // Lowest-cost tracked service is recommended, with a slight preference for speed on fragile items.
  const sorted = [...quotes].sort((a, b) => a.costCents - b.costCents);
  let recommended = sorted[0];
  if (pkg.fragile) {
    const priority = quotes.find((q) => q.id === "usps-priority");
    if (priority && recommended && priority.costCents <= recommended.costCents * 1.35) {
      recommended = priority;
    }
  }
  if (!recommended) recommended = quotes[0]!;
  const services = quotes.map((quote) => ({
    ...quote,
    recommended: quote.id === recommended.id,
  }));

  const listingPrice = Math.max(0, input.listingPriceCents ?? 0);
  const recommendedCost = recommended.costCents;
  const freeShippingSuggested =
    listingPrice >= 5000 &&
    recommendedCost <= listingPrice * 0.24 &&
    !["for_parts"].includes(input.conditionGrade);
  const buyerShippingCents = freeShippingSuggested ? 0 : recommendedCost;
  const netBeforeFees =
    listingPrice > 0 ? listingPrice - (freeShippingSuggested ? recommendedCost : 0) : 0;

  const packagingNotes = [
    "Planning estimate based on the packed weight and box dimensions you entered. Confirm measurements after packing.",
  ];
  if (pkg.fragile)
    packagingNotes.push("Mark the parcel fragile and consider adding carrier insurance.");
  if (oversizeSurcharge > 0)
    packagingNotes.push(
      "An oversize surcharge is included — trimming the box by a few inches can lower cost.",
    );
  if (weightOz > 160)
    packagingNotes.push(
      "Heavy parcel: compare UPS/FedEx ground and freight options before shipping.",
    );
  if (vol > 4)
    packagingNotes.push(
      "Dimensional volume is large — carrier dimensional weight may apply.",
    );
  if (input.conditionGrade === "for_parts")
    packagingNotes.push(
      "Parts-only items may ship in a more economical mailer if adequately protected.",
    );

  return {
    source: "estimate",
    currency: "USD",
    package: pkg,
    services,
    recommendedServiceId: recommended.id,
    recommendedCostCents: recommendedCost,
    buyerShippingCents,
    freeShippingSuggested,
    listingPriceCentsUsed: listingPrice,
    estimatedNetAtListingPriceCents: netBeforeFees,
    packagingNotes: Array.from(new Set(packagingNotes)).slice(0, 6),
    disclaimer: SHIPPING_DISCLAIMER,
    generatedAt: now.toISOString(),
  };
}

export class EstimateShippingProvider implements ShippingRateProvider {
  readonly id = "estimate";
  readonly label = "Carrier planning estimates";
  readonly demo = true;

  async recommend(input: ShippingInput): Promise<ShippingRecommendation> {
    return recommendShipping(input);
  }
}

export const estimateShippingProvider = new EstimateShippingProvider();

export function shippingFreshnessMs(
  recommendation: ShippingRecommendation,
  now = Date.now(),
): number {
  return now - new Date(recommendation.generatedAt).getTime();
}

export { DAY_MS };
