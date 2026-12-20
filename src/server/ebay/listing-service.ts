import "server-only";
import type { ListingSpecific } from "@/features/listings/types";
import type {
  EbayEndResult,
  EbayListingDetail,
  EbayListingFormat,
  EbayListingOrigin,
  EbayListingPatch,
} from "@/features/ebay/types";
import { AppError, NotFoundError } from "@/lib/errors";
import type { EbayServerConfig } from "./client";
import { ebayApiError, ebayFetch } from "./client";
import {
  asArray,
  asNumber,
  asText,
  ebayTradingCall,
  escapeXml,
  parseXmlAmount,
} from "./trading-client";

type Dict = Record<string, unknown>;

// FlipKit SKUs carry the full UUID hex (32 chars); older builds used 6 chars.
const FLIPKIT_SKU_PATTERN = /^FK-[A-Z0-9]{6,80}$/;

// eBay Sell Inventory API Offer fields that are response-only/read-only and must not
// be sent back in a PUT /offer/{offerId} update payload.
const OFFER_READ_ONLY_FIELDS = new Set([
  "offerId",
  "status",
  "listing",
  "listedDate",
  "soldQuantity",
]);

function decodeNumericEntity(value: string, radix: 16 | 10): string {
  const codePoint = Number.parseInt(value, radix);
  if (
    !Number.isFinite(codePoint) ||
    codePoint < 0 ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return "";
  }
  return String.fromCodePoint(codePoint);
}

function cleanHtmlToText(input: string): string {
  return input
    .replace(/<\s*br\s*\/?\s*>/gi, "\n")
    .replace(/<\s*\/\s*(p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => decodeNumericEntity(hex, 16))
    .replace(/&#(\d+);/g, (_m, dec: string) => decodeNumericEntity(dec, 10))
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function plainTextToEbayHtml(plainText: string): string {
  return plainText
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeXml(paragraph).replace(/\n/g, "<br />")}</p>`)
    .join("");
}

function formatFromListingType(value: string): EbayListingFormat {
  const lower = value.toLowerCase();
  if (lower.includes("auction") || lower.includes("chinese")) return "auction";
  if (
    lower.includes("fixedprice") ||
    lower.includes("storesfixedprice") ||
    lower.includes("fixed") ||
    lower.includes("buyitnow")
  ) {
    return "fixed_price";
  }
  return "unknown";
}

function originFromSku(sku: string | null): EbayListingOrigin {
  return sku && FLIPKIT_SKU_PATTERN.test(sku) ? "flipkit" : "external";
}

function mapSummaryFields(
  item: Dict,
): Omit<
  EbayListingDetail,
  | "description"
  | "condition"
  | "conditionId"
  | "conditionDescription"
  | "itemSpecifics"
  | "imageUrls"
  | "categoryPath"
  | "hasVariations"
> {
  const selling = (item.SellingStatus ?? {}) as Dict;
  const details = (item.ListingDetails ?? {}) as Dict;
  const pictures = (item.PictureDetails ?? {}) as Dict;
  const primaryCategory = (item.PrimaryCategory ?? {}) as Dict;
  const amount =
    parseXmlAmount(selling.CurrentPrice) ??
    parseXmlAmount(item.BuyItNowPrice) ??
    parseXmlAmount(item.StartPrice);
  const skuRaw = asText(item.SKU);
  const sku = skuRaw || null;
  const origin = originFromSku(sku);
  const pictureUrls = asArray(pictures.PictureURL)
    .map((entry) => asText(entry))
    .filter(Boolean);
  const gallery = asText(pictures.GalleryURL) || pictureUrls[0] || null;
  const id = asText(item.ItemID);
  return {
    id,
    title: asText(item.Title) || "(Untitled listing)",
    priceCents: amount?.cents ?? 0,
    currency: amount?.currency ?? "USD",
    quantity: asNumber(item.Quantity, 1),
    quantityAvailable:
      item.QuantityAvailable !== undefined && asText(item.QuantityAvailable) !== ""
        ? asNumber(item.QuantityAvailable)
        : null,
    quantitySold:
      selling.QuantitySold !== undefined && asText(selling.QuantitySold) !== ""
        ? asNumber(selling.QuantitySold)
        : null,
    imageUrl: gallery,
    listingUrl:
      asText(details.ViewItemURL) || asText(details.ViewItemURLForNaturalSearch) || null,
    format: formatFromListingType(asText(item.ListingType)),
    startTime: asText(details.StartTime) || null,
    endTime: asText(details.EndTime) || null,
    timeLeft: asText(item.TimeLeft) || null,
    sku,
    origin,
    management: origin === "flipkit" ? "inventory_api" : "trading_api",
    status: "active",
    categoryId: asText(primaryCategory.CategoryID) || null,
    categoryName: asText(primaryCategory.CategoryName) || null,
    watchCount:
      item.WatchCount !== undefined && asText(item.WatchCount) !== ""
        ? asNumber(item.WatchCount)
        : null,
  };
}

function mapActiveItem(item: Dict): EbayListingDetail {
  const summary = mapSummaryFields(item);
  const condition = asText(item.ConditionDisplayName) || asText(item.Condition) || null;
  return {
    ...summary,
    description: "",
    condition,
    conditionId: item.ConditionID !== undefined ? asNumber(item.ConditionID) : null,
    conditionDescription: asText(item.ConditionDescription) || null,
    itemSpecifics: [],
    imageUrls: summary.imageUrl ? [summary.imageUrl] : [],
    categoryPath: summary.categoryName ? summary.categoryName.replace(/:/g, " > ") : null,
    hasVariations: false,
  };
}

/** Retrieves every active listing on the seller's account via Trading API GetMyeBaySelling. */
export async function listAllActiveListings(
  config: EbayServerConfig,
): Promise<{ listings: EbayListingDetail[]; total: number }> {
  const perPage = 200;
  const listings: EbayListingDetail[] = [];
  let page = 1;
  let totalPages = 1;
  let total = 0;

  while (page <= totalPages && page <= 50) {
    const root = await ebayTradingCall<Dict>(
      config,
      "GetMyeBaySelling",
      `<ActiveList><Pagination><EntriesPerPage>${perPage}</EntriesPerPage><PageNumber>${page}</PageNumber></Pagination></ActiveList><DetailLevel>ReturnAll</DetailLevel>`,
    );
    const activeList = (root.ActiveList ?? {}) as Dict;
    const itemArray = (activeList.ItemArray ?? {}) as Dict;
    const items = asArray(itemArray.Item as Dict | Dict[] | undefined).filter(
      (item) => asText(item.ItemID).length > 0,
    );
    for (const item of items) listings.push(mapActiveItem(item));
    const pagination = (activeList.PaginationResult ?? {}) as Dict;
    totalPages = Math.max(1, asNumber(pagination.TotalNumberOfPages, 1));
    total = asNumber(pagination.TotalNumberOfEntries, listings.length);
    if (items.length === 0) break;
    page += 1;
  }

  return { listings, total: Math.max(total, listings.length) };
}

/** Fetches full details (description, condition, item specifics, pictures) for one listing. */
export async function getEbayListingDetail(
  config: EbayServerConfig,
  itemId: string,
): Promise<EbayListingDetail> {
  const root = await ebayTradingCall<Dict>(
    config,
    "GetItem",
    `<DetailLevel>ReturnAll</DetailLevel><ItemID>${escapeXml(itemId)}</ItemID><IncludeItemSpecifics>true</IncludeItemSpecifics>`,
  );
  const item = asArray(root.Item as Dict | Dict[] | undefined)[0];
  if (!item) throw new NotFoundError("eBay listing not found.");
  const summary = mapSummaryFields(item);
  const specificsContainer = (item.ItemSpecifics ?? {}) as Dict;
  const itemSpecifics: ListingSpecific[] = asArray(
    specificsContainer.NameValueList as Dict | Dict[],
  )
    .map((entry) => {
      const record = (entry ?? {}) as Dict;
      return {
        name: asText(record.Name).slice(0, 65),
        value: asArray(record.Value)
          .map((value) => asText(value))
          .filter(Boolean)
          .join(", ")
          .slice(0, 300),
      };
    })
    .filter((entry) => entry.name && entry.value)
    .slice(0, 45);

  const pictures = (item.PictureDetails ?? {}) as Dict;
  const pictureUrls = asArray(pictures.PictureURL)
    .map((entry) => asText(entry))
    .filter(Boolean);
  if (pictureUrls.length === 0 && asText(pictures.GalleryURL)) {
    pictureUrls.push(asText(pictures.GalleryURL));
  }
  const primary = (item.PrimaryCategory ?? {}) as Dict;
  const categoryName = asText(primary.CategoryName);
  const variations = (item.Variations ?? {}) as Dict;
  const variationCount = asArray(variations.Variation as Dict | Dict[]).length;
  const descriptionRaw = asText(item.Description);

  return {
    ...summary,
    categoryId: summary.categoryId || asText(primary.CategoryID) || null,
    categoryName: summary.categoryName || categoryName || null,
    description: cleanHtmlToText(descriptionRaw),
    condition: asText(item.ConditionDisplayName) || asText(item.Condition) || null,
    conditionId: item.ConditionID !== undefined ? asNumber(item.ConditionID) : null,
    conditionDescription: asText(item.ConditionDescription) || null,
    itemSpecifics,
    imageUrls: pictureUrls.slice(0, 24),
    categoryPath: categoryName ? categoryName.replace(/:/g, " > ") : null,
    hasVariations: variationCount > 0,
  };
}

function specificsToAspects(specifics: ListingSpecific[]): Record<string, string[]> {
  const aspects: Record<string, string[]> = {};
  for (const entry of specifics) {
    const name = entry.name.trim().slice(0, 65);
    const value = entry.value.trim().slice(0, 300);
    if (!name || !value) continue;
    if (!aspects[name]) aspects[name] = [value];
    if (Object.keys(aspects).length >= 30) break;
  }
  return aspects;
}

function mergePatch(
  current: EbayListingDetail,
  patch: EbayListingPatch,
): EbayListingDetail {
  return {
    ...current,
    title: patch.title ?? current.title,
    description: patch.description ?? current.description,
    priceCents: patch.priceCents ?? current.priceCents,
    conditionDescription:
      patch.conditionDescription !== undefined
        ? patch.conditionDescription || null
        : current.conditionDescription,
    itemSpecifics: patch.itemSpecifics ?? current.itemSpecifics,
  };
}

function assertPatchAllowed(current: EbayListingDetail, patch: EbayListingPatch) {
  if (patch.title !== undefined) {
    const title = patch.title.trim();
    if (!title || title.length > 80) {
      throw new AppError("eBay titles must be between 1 and 80 characters.", {
        code: "EBAY_TITLE_INVALID",
        status: 400,
      });
    }
  }
  if (patch.priceCents !== undefined) {
    if (current.format !== "fixed_price") {
      throw new AppError("Price edits are only supported for fixed-price listings.", {
        code: "EBAY_PRICE_EDIT_UNSUPPORTED",
        status: 400,
      });
    }
    if (!Number.isInteger(patch.priceCents) || patch.priceCents <= 0) {
      throw new AppError("Enter a valid price greater than $0.", {
        code: "EBAY_PRICE_INVALID",
        status: 400,
      });
    }
  }
  if (patch.description !== undefined && !patch.description.trim()) {
    throw new AppError("Description cannot be empty.", {
      code: "EBAY_DESCRIPTION_EMPTY",
      status: 400,
    });
  }
  if (patch.itemSpecifics !== undefined && patch.itemSpecifics.length === 0) {
    throw new AppError("Keep at least one item specific when updating specifics.", {
      code: "EBAY_SPECIFICS_EMPTY",
      status: 400,
    });
  }
}

async function findPublishedInventoryOffer(
  config: EbayServerConfig,
  sku: string,
  listingId?: string,
): Promise<{ offerId: string; offer: Dict } | null> {
  const query = new URLSearchParams({
    sku,
    marketplace_id: config.marketplaceId,
    format: "FIXED_PRICE",
  });
  const response = await ebayFetch(config, {
    method: "GET",
    path: `/sell/inventory/v1/offer?${query.toString()}`,
    tokenKind: "user",
  });
  if (response.status < 200 || response.status >= 300) {
    throw ebayApiError(
      "offer lookup",
      response.status,
      response.data,
      response.retryAfter,
      [config.clientSecret, config.refreshToken],
    );
  }
  const offers = ((response.data ?? {}) as { offers?: Dict[] }).offers ?? [];
  const published = offers.filter((offer) => {
    if (offer.status !== "PUBLISHED") return false;
    const offerSku = asText(offer.sku);
    return !offerSku || offerSku === sku;
  });
  const match = listingId
    ? published.find(
        (offer) => asText((offer.listing as Dict | undefined)?.listingId) === listingId,
      )
    : published[0];
  if (!match || typeof match.offerId !== "string") return null;
  return { offerId: match.offerId, offer: match };
}

async function reviseInventoryApiListing(
  config: EbayServerConfig,
  current: EbayListingDetail,
  patch: EbayListingPatch,
): Promise<EbayListingDetail> {
  if (!current.sku) {
    throw new AppError(
      "This listing has no SKU, so its Inventory API offer cannot be located.",
      {
        code: "EBAY_SKU_MISSING",
        status: 409,
      },
    );
  }
  const found = await findPublishedInventoryOffer(config, current.sku, current.id);
  if (!found) {
    throw new AppError(
      `Could not find a published eBay Inventory API offer for SKU ${current.sku}. Manage this listing in eBay Seller Hub.`,
      { code: "EBAY_OFFER_NOT_FOUND", status: 409 },
    );
  }

  const itemRes = await ebayFetch(config, {
    method: "GET",
    path: `/sell/inventory/v1/inventory_item/${encodeURIComponent(current.sku)}`,
    tokenKind: "user",
  });
  if (itemRes.status < 200 || itemRes.status >= 300) {
    throw ebayApiError(
      "inventory item lookup",
      itemRes.status,
      itemRes.data,
      itemRes.retryAfter,
      [config.clientSecret, config.refreshToken],
    );
  }
  const inventory = (itemRes.data ?? {}) as Dict;
  const product = (inventory.product ?? {}) as Dict;
  const nextTitle = patch.title ?? current.title;
  const editedDescriptionHtml =
    patch.description !== undefined ? plainTextToEbayHtml(patch.description) : null;
  const aspects = patch.itemSpecifics
    ? specificsToAspects(patch.itemSpecifics)
    : ((product.aspects as Record<string, string[]> | undefined) ??
      specificsToAspects(current.itemSpecifics));
  const imageUrls = Array.isArray(product.imageUrls)
    ? (product.imageUrls as string[])
    : current.imageUrls;
  const nextProduct = {
    ...product,
    title: nextTitle.slice(0, 80),
    ...(editedDescriptionHtml !== null ? { description: editedDescriptionHtml } : {}),
    aspects,
    imageUrls,
  };
  const inventoryPayload: Dict = {
    product: nextProduct,
    availability: inventory.availability ?? {
      shipToLocationAvailability: { quantity: Math.max(1, current.quantity) },
    },
  };
  if (inventory.condition) inventoryPayload.condition = inventory.condition;
  const nextConditionDescription =
    patch.conditionDescription !== undefined
      ? patch.conditionDescription
      : asText(inventory.conditionDescription);
  if (nextConditionDescription)
    inventoryPayload.conditionDescription = nextConditionDescription;
  if (inventory.packageWeightAndSize) {
    inventoryPayload.packageWeightAndSize = inventory.packageWeightAndSize;
  }

  const replaceRes = await ebayFetch(config, {
    method: "PUT",
    path: `/sell/inventory/v1/inventory_item/${encodeURIComponent(current.sku)}`,
    tokenKind: "user",
    body: inventoryPayload,
  });
  if (replaceRes.status < 200 || replaceRes.status >= 300) {
    throw ebayApiError(
      "inventory update",
      replaceRes.status,
      replaceRes.data,
      replaceRes.retryAfter,
      [config.clientSecret, config.refreshToken],
    );
  }

  const offer = found.offer;
  const existingPolicies = (offer.listingPolicies ?? {}) as Dict;
  const existingPricing = (offer.pricingSummary ?? {}) as Dict;
  const existingPrice = (existingPricing.price ?? {}) as Dict;
  const currency = asText(existingPrice.currency) || current.currency || "USD";
  // Start from the existing published offer so writable fields we don't edit
  // (bestOfferTerms, shippingCostOverrides, listingDuration, tax, etc.) survive.
  const offerPayload: Dict = {};
  for (const [key, value] of Object.entries(offer)) {
    if (!OFFER_READ_ONLY_FIELDS.has(key) && value !== undefined) {
      offerPayload[key] = value;
    }
  }
  offerPayload.sku = current.sku;
  offerPayload.marketplaceId = config.marketplaceId;
  offerPayload.format = "FIXED_PRICE";
  offerPayload.availableQuantity = Math.max(
    1,
    asNumber(offer.availableQuantity, current.quantityAvailable ?? current.quantity ?? 1),
  );
  offerPayload.categoryId = asText(offer.categoryId) || current.categoryId || "";
  const existingOfferDescription =
    typeof offer.listingDescription === "string" && offer.listingDescription
      ? offer.listingDescription
      : null;
  const preservedDescription =
    typeof product.description === "string" && product.description
      ? product.description
      : plainTextToEbayHtml(current.description);
  offerPayload.listingDescription =
    editedDescriptionHtml ?? existingOfferDescription ?? preservedDescription;
  offerPayload.listingPolicies = {
    ...existingPolicies,
    fulfillmentPolicyId:
      asText(existingPolicies.fulfillmentPolicyId) || config.fulfillmentPolicyId,
    paymentPolicyId: asText(existingPolicies.paymentPolicyId) || config.paymentPolicyId,
    returnPolicyId: asText(existingPolicies.returnPolicyId) || config.returnPolicyId,
  };
  offerPayload.pricingSummary = {
    ...existingPricing,
    price: {
      ...existingPrice,
      value: ((patch.priceCents ?? current.priceCents) / 100).toFixed(2),
      currency,
    },
  };
  offerPayload.merchantLocationKey =
    asText(offer.merchantLocationKey) || config.merchantLocationKey;
  if (offerPayload.includeCatalogProductDetails === undefined) {
    offerPayload.includeCatalogProductDetails = false;
  }
  const offerRes = await ebayFetch(config, {
    method: "PUT",
    path: `/sell/inventory/v1/offer/${encodeURIComponent(found.offerId)}`,
    tokenKind: "user",
    body: offerPayload,
  });
  if (offerRes.status < 200 || offerRes.status >= 300) {
    throw ebayApiError(
      "offer update",
      offerRes.status,
      offerRes.data,
      offerRes.retryAfter,
      [config.clientSecret, config.refreshToken],
    );
  }
  return mergePatch(current, patch);
}

async function reviseTradingListing(
  config: EbayServerConfig,
  current: EbayListingDetail,
  patch: EbayListingPatch,
): Promise<EbayListingDetail> {
  const parts: string[] = [`<ItemID>${escapeXml(current.id)}</ItemID>`];
  if (patch.title !== undefined)
    parts.push(`<Title>${escapeXml(patch.title.trim())}</Title>`);
  if (patch.description !== undefined) {
    parts.push(
      `<Description>${escapeXml(plainTextToEbayHtml(patch.description))}</Description>`,
    );
    parts.push("<DescriptionReviseMode>Replace</DescriptionReviseMode>");
  }
  if (patch.priceCents !== undefined) {
    parts.push(
      `<StartPrice currencyID="${escapeXml(current.currency || "USD")}">${(patch.priceCents / 100).toFixed(2)}</StartPrice>`,
    );
  }
  if (patch.conditionDescription !== undefined) {
    parts.push(
      `<ConditionDescription>${escapeXml(patch.conditionDescription.slice(0, 1000))}</ConditionDescription>`,
    );
  }
  if (patch.itemSpecifics !== undefined) {
    const lists = patch.itemSpecifics
      .map(
        (entry) =>
          `<NameValueList><Name>${escapeXml(entry.name.trim().slice(0, 65))}</Name><Value>${escapeXml(entry.value.trim().slice(0, 300))}</Value></NameValueList>`,
      )
      .join("");
    parts.push(`<ItemSpecifics>${lists}</ItemSpecifics>`);
  }
  const callName =
    current.format === "fixed_price" ? "ReviseFixedPriceItem" : "ReviseItem";
  await ebayTradingCall<Dict>(config, callName, `<Item>${parts.join("")}</Item>`);
  return mergePatch(current, patch);
}

/** Revises an active listing. FlipKit-created listings use the Inventory API; everything else uses Trading API. */
export async function reviseEbayListing(
  config: EbayServerConfig,
  listingId: string,
  patch: EbayListingPatch,
): Promise<EbayListingDetail> {
  const current = await getEbayListingDetail(config, listingId);
  assertPatchAllowed(current, patch);
  if (Object.keys(patch).length === 0) {
    throw new AppError("No changes to apply.", { code: "EBAY_PATCH_EMPTY", status: 400 });
  }
  if (current.origin === "flipkit") {
    return reviseInventoryApiListing(config, current, patch);
  }
  return reviseTradingListing(config, current, patch);
}

/** Ends an active listing. FlipKit-created listings withdraw the Inventory API offer; external ones use Trading API. */
export async function endEbayListing(
  config: EbayServerConfig,
  listingId: string,
): Promise<EbayEndResult> {
  const current = await getEbayListingDetail(config, listingId);
  if (current.origin === "flipkit") {
    if (!current.sku) {
      throw new AppError(
        "This listing has no SKU, so its Inventory API offer cannot be located.",
        {
          code: "EBAY_SKU_MISSING",
          status: 409,
        },
      );
    }
    const found = await findPublishedInventoryOffer(config, current.sku, current.id);
    if (!found) {
      throw new AppError(
        `Could not find a published eBay Inventory API offer for SKU ${current.sku}. End this listing in eBay Seller Hub.`,
        { code: "EBAY_OFFER_NOT_FOUND", status: 409 },
      );
    }
    const response = await ebayFetch(config, {
      method: "POST",
      path: `/sell/inventory/v1/offer/${encodeURIComponent(found.offerId)}/withdraw`,
      tokenKind: "user",
    });
    if (response.status < 200 || response.status >= 300) {
      throw ebayApiError(
        "offer withdraw",
        response.status,
        response.data,
        response.retryAfter,
        [config.clientSecret, config.refreshToken],
      );
    }
  } else {
    const callName = current.format === "fixed_price" ? "EndFixedPriceItem" : "EndItem";
    await ebayTradingCall<Dict>(
      config,
      callName,
      `<ItemID>${escapeXml(current.id)}</ItemID><EndingReason>NotAvailable</EndingReason>`,
    );
  }
  return {
    listingId,
    endedAt: new Date().toISOString(),
    demo: false,
    message: `Ended eBay listing ${listingId}. You can relist or create a new listing from FlipKit anytime.`,
  };
}
