import {
  MAX_LISTING_TITLE_LENGTH,
  MIN_DESCRIPTION_LENGTH,
  checkListingReadiness,
  draftReadyForPublish,
} from "@/features/listings/generation";
import type { ListingDraft, ListingReadinessCheck } from "@/features/listings/types";
import { parseMoneyToCents } from "@/lib/format";
import { listingDraftSchema } from "@/lib/schemas";
import type { InventoryItem } from "../types";

export type PricingValidation = {
  valid: boolean;
  priceCents: number | null;
  costCents: number | null;
  errors: { price?: string; cost?: string };
  firstInvalid: "price" | "cost" | null;
};

export function validatePricingInputs(
  priceInput: string,
  costInput: string,
): PricingValidation {
  const priceCents = parseMoneyToCents(priceInput);
  const costCents = parseMoneyToCents(costInput);
  const errors: PricingValidation["errors"] = {};
  if (priceCents === null || priceCents <= 0) {
    errors.price = "Enter an asking price greater than $0.";
  }
  if (costCents === null || costCents < 0) {
    errors.cost = "Enter a cost basis of $0 or more.";
  }
  const firstInvalid = errors.price ? "price" : errors.cost ? "cost" : null;
  return {
    valid: firstInvalid === null,
    priceCents,
    costCents,
    errors,
    firstInvalid,
  };
}

export const MAX_PACKAGE_WEIGHT_OZ = 1120;
export const MAX_PACKAGE_DIMENSION_IN = 108;

export function hasShippingMeasurements(input: {
  weightOz: number | null;
  dimensions: { lengthIn: number; widthIn: number; heightIn: number } | null;
}): boolean {
  if (
    typeof input.weightOz !== "number" ||
    !Number.isFinite(input.weightOz) ||
    input.weightOz <= 0
  ) {
    return false;
  }
  if (!input.dimensions) return false;
  return [
    input.dimensions.lengthIn,
    input.dimensions.widthIn,
    input.dimensions.heightIn,
  ].every((value) => typeof value === "number" && Number.isFinite(value) && value > 0);
}

export type ShippingInputs = {
  weight: string;
  length: string;
  width: string;
  height: string;
};

export type ShippingValidation = {
  valid: boolean;
  parsed: { w: number; l: number; wd: number; h: number } | null;
  errors: Partial<Record<keyof ShippingInputs, string>>;
  firstInvalid: keyof ShippingInputs | null;
};

export function validateShippingInputs(inputs: ShippingInputs): ShippingValidation {
  const { weight, length, width, height } = inputs;
  const errors: ShippingValidation["errors"] = {};
  const w = Number(weight);
  const l = Number(length);
  const wd = Number(width);
  const h = Number(height);

  if (weight.trim() === "" || !Number.isFinite(w) || w <= 0) {
    errors.weight = "Enter a packed weight greater than 0 oz.";
  } else if (w > MAX_PACKAGE_WEIGHT_OZ) {
    errors.weight = `Weight must be ${MAX_PACKAGE_WEIGHT_OZ} oz or less.`;
  }
  if (length.trim() === "" || !Number.isFinite(l) || l <= 0) {
    errors.length = "Enter a length greater than 0 in.";
  } else if (l > MAX_PACKAGE_DIMENSION_IN) {
    errors.length = `Length must be ${MAX_PACKAGE_DIMENSION_IN} in or less.`;
  }
  if (width.trim() === "" || !Number.isFinite(wd) || wd <= 0) {
    errors.width = "Enter a width greater than 0 in.";
  } else if (wd > MAX_PACKAGE_DIMENSION_IN) {
    errors.width = `Width must be ${MAX_PACKAGE_DIMENSION_IN} in or less.`;
  }
  if (height.trim() === "" || !Number.isFinite(h) || h <= 0) {
    errors.height = "Enter a height greater than 0 in.";
  } else if (h > MAX_PACKAGE_DIMENSION_IN) {
    errors.height = `Height must be ${MAX_PACKAGE_DIMENSION_IN} in or less.`;
  }

  const firstInvalid = (Object.keys(errors) as Array<keyof ShippingInputs>)[0] ?? null;
  return {
    valid: firstInvalid === null,
    parsed: firstInvalid === null ? { w, l, wd, h } : null,
    errors,
    firstInvalid,
  };
}

export type ListingFormState = {
  title: string;
  price: string;
  conditionDescription: string;
  categoryPath: string;
  categoryId: string;
  description: string;
  itemSpecifics: Array<{ name: string; value: string }>;
  keywords: string;
  shippingStrategy: "buyer_pays" | "free_shipping";
  returns: string;
};

export function listingFormFromListing(listing: ListingDraft | null): ListingFormState {
  if (!listing) {
    return {
      title: "",
      price: "",
      conditionDescription: "",
      categoryPath: "",
      categoryId: "",
      description: "",
      itemSpecifics: [],
      keywords: "",
      shippingStrategy: "buyer_pays",
      returns: "",
    };
  }
  return {
    title: listing.title,
    price: (listing.priceCents / 100).toFixed(2),
    conditionDescription: listing.conditionDescription,
    categoryPath: listing.categoryPath,
    categoryId: listing.categoryId,
    description: listing.description,
    itemSpecifics: listing.itemSpecifics.map((specific) => ({ ...specific })),
    keywords: listing.keywords.join(", "),
    shippingStrategy: listing.shippingStrategy,
    returns: listing.returns,
  };
}

function candidateListingFromForm(
  base: ListingDraft,
  form: ListingFormState,
): ListingDraft {
  const priceCents = parseMoneyToCents(form.price);
  return {
    ...base,
    title: form.title.trim(),
    description: form.description.trim(),
    categoryPath: form.categoryPath.trim(),
    categoryId: form.categoryId.trim(),
    conditionDescription: form.conditionDescription.trim(),
    priceCents: priceCents ?? 0,
    itemSpecifics: form.itemSpecifics
      .map((specific) => ({ name: specific.name.trim(), value: specific.value.trim() }))
      .filter((specific) => specific.name.length > 0 && specific.value.length > 0),
    keywords: form.keywords
      .split(",")
      .map((keyword) => keyword.trim())
      .filter(Boolean),
    shippingStrategy: form.shippingStrategy,
    returns: form.returns.trim(),
    updatedAt: new Date().toISOString(),
    status:
      form.title.trim().length > 0 &&
      form.description.trim().length >= MIN_DESCRIPTION_LENGTH &&
      (priceCents ?? 0) > 0
        ? "ready"
        : "draft",
  };
}

export type ListingFieldKey =
  | "title"
  | "price"
  | "description"
  | "categoryPath"
  | "categoryId"
  | "conditionDescription"
  | "itemSpecifics"
  | "keywords"
  | "returns"
  | "shippingStrategy";

export type ListingFormErrors = Partial<Record<ListingFieldKey, string>>;

export type ListingValidationResult =
  | { ok: true; listing: ListingDraft; errors: ListingFormErrors; firstInvalid: null }
  | {
      ok: false;
      listing: null;
      errors: ListingFormErrors;
      firstInvalid: ListingFieldKey | null;
    };

const LISTING_FIELD_ORDER: ListingFieldKey[] = [
  "title",
  "price",
  "description",
  "categoryPath",
  "categoryId",
  "conditionDescription",
  "itemSpecifics",
  "keywords",
  "returns",
];

export function validateListingForm(
  base: ListingDraft,
  form: ListingFormState,
): ListingValidationResult {
  const errors: ListingFormErrors = {};
  const priceCents = parseMoneyToCents(form.price);
  if (priceCents === null || priceCents <= 0) {
    errors.price = "Enter a valid asking price greater than $0.";
  }
  if (!form.title.trim()) {
    errors.title = "Listing title is required.";
  } else if (form.title.trim().length > MAX_LISTING_TITLE_LENGTH) {
    errors.title = `Listing title must be ${MAX_LISTING_TITLE_LENGTH} characters or fewer.`;
  }
  if (!form.description.trim()) {
    errors.description = "Description is required.";
  }
  if (!/^\d*$/.test(form.categoryId.trim())) {
    errors.categoryId = "Category ID must be numeric.";
  }

  const candidate = candidateListingFromForm(base, form);
  const parsed = listingDraftSchema.safeParse(candidate);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "");
      switch (key) {
        case "title":
          errors.title ??= "Listing title must be 80 characters or fewer.";
          break;
        case "priceCents":
          errors.price ??= "Enter a valid asking price greater than $0.";
          break;
        case "description":
          errors.description ??= "Description must be between 1 and 20,000 characters.";
          break;
        case "categoryId":
          errors.categoryId ??= "Category ID must be numeric and 20 characters or fewer.";
          break;
        case "conditionDescription":
          errors.conditionDescription ??=
            "Condition description must be 1,000 characters or fewer.";
          break;
        case "itemSpecifics":
          errors.itemSpecifics ??=
            "Check item specifics (max 30; names up to 65 chars, values up to 300 chars).";
          break;
        case "keywords":
          errors.keywords ??= "Use 30 or fewer keywords, each 60 characters or fewer.";
          break;
        case "returns":
          errors.returns ??= "Returns policy must be 1,000 characters or fewer.";
          break;
        default:
          if (key === "categoryPath") {
            errors.categoryPath ??= "Category path is invalid.";
          }
      }
    }
  }

  const firstInvalid = LISTING_FIELD_ORDER.find((key) => Boolean(errors[key])) ?? null;
  if (firstInvalid || !parsed.success) {
    return { ok: false, listing: null, errors, firstInvalid };
  }
  return { ok: true, listing: parsed.data, errors: {}, firstInvalid: null };
}

/** Builds a candidate item from the current form so readiness reflects unsaved edits. */
export function candidateItemFromForm(
  item: InventoryItem,
  form: ListingFormState,
): InventoryItem {
  const base: ListingDraft = item.listing ?? {
    source: "manual",
    demo: false,
    generatedAt: item.createdAt,
    updatedAt: item.updatedAt,
    title: item.title,
    description: item.description,
    categoryPath: item.category,
    categoryId: "",
    conditionGrade: item.conditionGrade,
    conditionDescription: item.conditionSummary,
    priceCents: 0,
    currency: "USD",
    quantity: item.quantity,
    itemSpecifics: [],
    keywords: [],
    shippingStrategy: "buyer_pays",
    shippingCostCents: 0,
    returns: "",
    package: {
      type: "box",
      label: "Box",
      lengthIn: item.dimensions?.lengthIn ?? 0,
      widthIn: item.dimensions?.widthIn ?? 0,
      heightIn: item.dimensions?.heightIn ?? 0,
      weightOz: item.weightOz ?? 0,
    },
    status: "draft",
    disclaimer: null,
  };
  return { ...item, listing: candidateListingFromForm(base, form) };
}

export function getListingReadinessChecks(
  item: InventoryItem,
  form: ListingFormState,
  hasPhotos: boolean,
): ListingReadinessCheck[] {
  return checkListingReadiness(candidateItemFromForm(item, form), hasPhotos);
}

export function getPublicationStatus(
  publication: { status?: unknown } | null | undefined,
): string | null {
  return publication && typeof publication.status === "string"
    ? publication.status
    : null;
}

export function getPublishBlockReason(
  item: InventoryItem,
  options: {
    hasPhotos: boolean;
    mode: "demo" | "live";
    dirty: boolean;
    validation: ListingValidationResult;
    form: ListingFormState;
  },
): string | null {
  if (["listed", "sold", "archived"].includes(item.status)) {
    return "This item is already listed, sold, or archived and cannot be published again.";
  }
  if (
    options.mode === "live" &&
    (item.listing?.demo || item.listing?.source === "demo")
  ) {
    return "This is a demo draft and cannot be published live to eBay. Create or convert to a live draft first.";
  }
  const publicationStatus = getPublicationStatus(item.publication);
  if (publicationStatus === "publishing") {
    return "A publish attempt is already in progress for this item. Wait for it to finish, then refresh and try again.";
  }
  if (publicationStatus && !["failed", "ended"].includes(publicationStatus)) {
    return "This item already has a recorded publication.";
  }
  if (publicationStatus === "ended" && item.status !== "ready") {
    return "This ended listing can be republished once the item is ready.";
  }
  if (!options.validation.ok) {
    return "Fix the highlighted listing fields before publishing.";
  }
  if (options.dirty) {
    return "Save your draft changes before publishing.";
  }
  const candidate = candidateItemFromForm(item, options.form);
  if (!draftReadyForPublish(candidate, options.hasPhotos, options.mode)) {
    return options.mode === "live"
      ? "Complete the readiness checks above — including a numeric eBay category ID, shipping plan, and hosted photos."
      : "Complete the readiness checks above before running demo publish.";
  }
  return null;
}
