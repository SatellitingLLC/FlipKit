import "server-only";
import type { ConditionGrade } from "@/features/condition/types";
import type { MarketplacePublication } from "@/features/listings/types";
import type {
  MarketplaceAdapter,
  MarketplacePublishRequest,
} from "@/features/marketplace/types";
import { ebayEnvVarName } from "@/lib/config/server";
import { AppError, ProviderRequestError } from "@/lib/errors";
import type { EbayServerConfig } from "./client";
import { ebayApiError, ebayFetch, ebayHosts } from "./client";

const CONDITION_MAP: Record<ConditionGrade, string> = {
  new: "NEW",
  like_new: "LIKE_NEW",
  good: "USED_GOOD",
  fair: "USED_ACCEPTABLE",
  for_parts: "FOR_PARTS_OR_NOT_WORKING",
};

type OfferListResponse = {
  offers?: Array<{
    offerId?: string;
    sku?: unknown;
    status?: string;
    listing?: { listingId?: string };
    listingPolicies?: {
      fulfillmentPolicyId?: unknown;
      returnPolicyId?: unknown;
    };
  }>;
};

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function toEbayDescription(plainText: string): string {
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#1f2933;">${plainText
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br />")}</p>`)
    .join("")}</div>`;
}

function buildAspects(request: MarketplacePublishRequest): Record<string, string[]> {
  const aspects: Record<string, string[]> = {};
  for (const specific of request.listing.itemSpecifics) {
    const name = specific.name.trim();
    const value = specific.value.trim();
    if (!name || !value || name.length > 65 || value.length > 300) continue;
    if (name.toLowerCase() === "condition") continue;
    if (!aspects[name]) aspects[name] = [value];
    if (Object.keys(aspects).length >= 30) break;
  }
  if (!aspects.Brand && request.item.brand) aspects.Brand = [request.item.brand];
  if (
    !aspects.Model &&
    request.item.model &&
    request.item.model.toLowerCase() !== "unknown"
  ) {
    aspects.Model = [request.item.model];
  }
  return aspects;
}

/**
 * Live eBay Sell Inventory API adapter (create/replace inventory item → create or update
 * offer → publish offer). Uses server-only env credentials. This adapter has not been
 * authenticated or verified against a live eBay account in this build; test in sandbox first.
 */
export class EbayMarketplaceAdapter implements MarketplaceAdapter {
  readonly id = "ebay" as const;
  readonly label = "eBay Sell API";
  readonly mode = "live" as const;
  readonly configured: boolean;

  constructor(private readonly config: EbayServerConfig) {
    this.configured = config.publishConfigured;
  }

  async publish(request: MarketplacePublishRequest): Promise<MarketplacePublication> {
    const now = new Date();
    const { item, listing, imageUrls } = request;
    const config = this.config;
    if (!config.publishConfigured) {
      throw new ProviderRequestError(
        "eBay publishing credentials are incomplete on the server.",
        503,
      );
    }
    if (listing.demo || listing.source === "demo") {
      throw new AppError(
        "This listing draft is demo-only and cannot be published to live eBay. Create a live listing draft or convert the draft to manual/live content before publishing.",
        { code: "EBAY_DEMO_DRAFT_LIVE_PUBLISH", status: 400 },
      );
    }
    if (!/^\d+$/.test(listing.categoryId)) {
      throw new AppError(
        "A numeric eBay category ID is required before live publishing.",
        {
          code: "EBAY_CATEGORY_REQUIRED",
          status: 400,
        },
      );
    }
    if (imageUrls.length === 0) {
      throw new AppError(
        "At least one marketplace-ready photo is required before live publishing.",
        {
          code: "EBAY_PHOTOS_REQUIRED",
          status: 400,
        },
      );
    }
    if (imageUrls.length > 24) {
      throw new AppError("eBay accepts a maximum of 24 images per listing.", {
        code: "EBAY_TOO_MANY_PHOTOS",
        status: 400,
      });
    }

    const sku = item.sku;
    const baseFulfillmentPolicyId = config.fulfillmentPolicyId;
    const paymentPolicyId = config.paymentPolicyId;
    const returnPolicyId = config.returnPolicyId;
    const merchantLocationKey = config.merchantLocationKey;
    if (
      !baseFulfillmentPolicyId ||
      !paymentPolicyId ||
      !returnPolicyId ||
      !merchantLocationKey
    ) {
      throw new ProviderRequestError(
        `eBay publishing credentials are incomplete on the server for the ${config.environment} environment. Add ${ebayEnvVarName(config.environment, "FULFILLMENT_POLICY_ID")}, ${ebayEnvVarName(config.environment, "PAYMENT_POLICY_ID")}, ${ebayEnvVarName(config.environment, "RETURN_POLICY_ID")}, and ${ebayEnvVarName(config.environment, "MERCHANT_LOCATION_KEY")}.`,
        503,
      );
    }
    const usesFreeShipping = listing.shippingStrategy === "free_shipping";
    const fulfillmentPolicyId = usesFreeShipping
      ? config.freeShippingFulfillmentPolicyId
      : baseFulfillmentPolicyId;
    if (!fulfillmentPolicyId) {
      throw new AppError(
        `This draft uses free shipping, but no free-shipping eBay fulfillment policy is configured on the server for the ${config.environment} environment. Add ${ebayEnvVarName(config.environment, "FREE_SHIPPING_FULFILLMENT_POLICY_ID")} with a fulfillment policy that offers free shipping, or change the draft to buyer-pays shipping.`,
        { code: "EBAY_FULFILLMENT_POLICY_UNSUPPORTED", status: 409 },
      );
    }
    const marketplaceId = config.marketplaceId;
    const secrets = [config.clientSecret, config.refreshToken];

    // 1. Look up existing offers before mutating anything on eBay so recovery,
    // refusal, and lookup failures never touch the live inventory item or offer.
    const existingRes = await ebayFetch(config, {
      method: "GET",
      path: `/sell/inventory/v1/offer?sku=${encodeURIComponent(sku)}&marketplace_id=${encodeURIComponent(
        marketplaceId,
      )}&format=FIXED_PRICE`,
      tokenKind: "user",
    });
    if (existingRes.status < 200 || existingRes.status >= 300) {
      throw ebayApiError(
        "offer lookup",
        existingRes.status,
        existingRes.data,
        existingRes.retryAfter,
        secrets,
      );
    }
    let offerId: string | null = null;
    const existing = (existingRes.data ?? {}) as OfferListResponse;
    const offers = (existing.offers ?? []).filter((candidate) => {
      const candidateSku = nonEmptyString(candidate.sku);
      return !candidateSku || candidateSku === sku;
    });
    // Prefer any published offer even if the lookup returns other offers first, so an
    // interrupted attempt is reconciled instead of publishing a duplicate listing.
    const publishedOffers = offers.filter(
      (candidate) => candidate.status === "PUBLISHED",
    );
    const publishedOffer =
      publishedOffers.find((candidate) => candidate.listing?.listingId) ??
      publishedOffers[0];
    const offer = publishedOffer ?? offers[0];
    const recordedLivePublication =
      item.publication?.mode === "live" && item.publication.status === "published";
    if (recordedLivePublication) {
      const listingId =
        publishedOffer?.listing?.listingId ?? item.publication?.externalId ?? null;
      const listingRef = listingId ? ` as listing ${listingId}` : "";
      throw new AppError(
        `SKU ${sku} is already published on eBay${listingRef}. Edit or end it in the eBay workspace or Seller Hub instead of republishing.`,
        { code: "EBAY_ALREADY_PUBLISHED", status: 409 },
      );
    }
    if (publishedOffer) {
      const listingId = publishedOffer.listing?.listingId;
      if (!listingId) {
        throw new AppError(
          `SKU ${sku} has a published eBay offer but no listing ID was returned. Check eBay Seller Hub before retrying.`,
          { code: "EBAY_PUBLISHED_OFFER_INCOMPLETE", status: 409 },
        );
      }
      const existingPolicies = publishedOffer.listingPolicies ?? {};
      const recoveredFulfillmentPolicyId =
        nonEmptyString(existingPolicies.fulfillmentPolicyId) ?? fulfillmentPolicyId;
      const recoveredReturnPolicyId =
        nonEmptyString(existingPolicies.returnPolicyId) ?? returnPolicyId;
      // A previous publish may have reached eBay and then failed before FlipKit
      // saved the publication. Recover that live listing instead of creating a duplicate.
      const hosts = ebayHosts(config.environment);
      return {
        marketplace: "ebay",
        mode: "live",
        status: "published",
        externalId: listingId,
        listingUrl: `${hosts.web}/itm/${listingId}`,
        publishedAt: now.toISOString(),
        message: `Recovered existing eBay ${config.environment} listing ${listingId} for SKU ${sku} instead of creating a duplicate. Shipping and returns use the existing listing's eBay business policies (fulfillment policy ${recoveredFulfillmentPolicyId}, return policy ${recoveredReturnPolicyId}).`,
        error: null,
      };
    }

    const aspects = buildAspects(request);
    const inventoryItemPayload = {
      availability: {
        shipToLocationAvailability: { quantity: Math.max(1, listing.quantity) },
      },
      condition: CONDITION_MAP[listing.conditionGrade],
      conditionDescription: listing.conditionDescription.slice(0, 1000),
      product: {
        title: listing.title,
        description: toEbayDescription(listing.description),
        aspects,
        imageUrls,
      },
    };

    // 2. Create or replace the inventory item for this SKU.
    const inventoryRes = await ebayFetch(config, {
      method: "PUT",
      path: `/sell/inventory/v1/inventory_item/${encodeURIComponent(sku)}`,
      tokenKind: "user",
      body: inventoryItemPayload,
    });
    if (inventoryRes.status < 200 || inventoryRes.status >= 300) {
      throw ebayApiError(
        "inventory item",
        inventoryRes.status,
        inventoryRes.data,
        inventoryRes.retryAfter,
        secrets,
      );
    }

    // 3. Reuse an unpublished offer for this SKU if one exists; create one otherwise.
    const offerPayload = {
      sku,
      marketplaceId,
      format: "FIXED_PRICE",
      availableQuantity: Math.max(1, listing.quantity),
      categoryId: listing.categoryId,
      listingDescription: toEbayDescription(listing.description),
      listingPolicies: {
        fulfillmentPolicyId,
        paymentPolicyId,
        returnPolicyId,
      },
      pricingSummary: {
        price: {
          value: (listing.priceCents / 100).toFixed(2),
          currency: "USD",
        },
      },
      merchantLocationKey,
      includeCatalogProductDetails: false,
    };

    if (offer?.offerId) {
      const updateRes = await ebayFetch(config, {
        method: "PUT",
        path: `/sell/inventory/v1/offer/${encodeURIComponent(offer.offerId)}`,
        tokenKind: "user",
        body: offerPayload,
      });
      if (updateRes.status < 200 || updateRes.status >= 300) {
        throw ebayApiError(
          "offer update",
          updateRes.status,
          updateRes.data,
          updateRes.retryAfter,
          secrets,
        );
      }
      offerId = offer.offerId;
    }

    if (!offerId) {
      const createRes = await ebayFetch(config, {
        method: "POST",
        path: "/sell/inventory/v1/offer",
        tokenKind: "user",
        body: offerPayload,
      });
      if (createRes.status < 200 || createRes.status >= 300) {
        throw ebayApiError(
          "offer creation",
          createRes.status,
          createRes.data,
          createRes.retryAfter,
          secrets,
        );
      }
      const created = (createRes.data ?? {}) as { offerId?: unknown };
      if (typeof created.offerId !== "string" || !created.offerId) {
        throw new ProviderRequestError(
          "eBay created an offer but did not return an offer ID.",
          502,
        );
      }
      offerId = created.offerId;
    }

    // 4. Publish the offer to create the live listing.
    const publishRes = await ebayFetch(config, {
      method: "POST",
      path: `/sell/inventory/v1/offer/${encodeURIComponent(offerId)}/publish`,
      tokenKind: "user",
    });
    if (publishRes.status < 200 || publishRes.status >= 300) {
      throw ebayApiError(
        "publish",
        publishRes.status,
        publishRes.data,
        publishRes.retryAfter,
        secrets,
      );
    }
    const published = (publishRes.data ?? {}) as { listingId?: unknown };
    if (typeof published.listingId !== "string" || !published.listingId) {
      throw new ProviderRequestError(
        "eBay published the offer but did not return a listing ID.",
        502,
      );
    }

    const hosts = ebayHosts(config.environment);
    return {
      marketplace: "ebay",
      mode: "live",
      status: "published",
      externalId: published.listingId,
      listingUrl: `${hosts.web}/itm/${published.listingId}`,
      publishedAt: now.toISOString(),
      message: `Published to eBay ${config.environment} as listing ${published.listingId}. Shipping and returns use configured eBay business policies (fulfillment policy ${fulfillmentPolicyId}, return policy ${returnPolicyId}); draft shipping cost and return notes are not sent separately.`,
      error: null,
    };
  }
}
