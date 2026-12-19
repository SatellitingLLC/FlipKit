import {
  ebayAiEditDraftSchema,
  ebayEndResultSchema,
  ebayListingDetailSchema,
  ebayListingsResultSchema,
} from "@/lib/schemas";
import type {
  EbayEndResult,
  EbayInventoryGateway,
  EbayListingAiEditDraft,
  EbayListingDetail,
  EbayListingPatch,
  EbayListingsResult,
} from "./types";

export class EbayGatewayRequestError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "EbayGatewayRequestError";
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  body?: unknown,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    });
  } catch {
    throw new EbayGatewayRequestError(
      "FlipKit's server could not be reached. Check your connection and try again.",
      0,
    );
  }
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const error = (payload as { error?: { message?: string; code?: string } } | null)
      ?.error;
    if (response.status === 401) {
      throw new EbayGatewayRequestError(
        "Your session has expired. Sign in again to continue.",
        401,
        "UNAUTHORIZED",
      );
    }
    throw new EbayGatewayRequestError(
      error?.message || `Request failed (${response.status}).`,
      response.status,
      error?.code ?? null,
    );
  }
  return payload as T;
}

/** Connected-mode eBay gateway. All credentials stay on the server API routes. */
export class RemoteEbayGateway implements EbayInventoryGateway {
  readonly mode = "live" as const;

  async list(): Promise<EbayListingsResult> {
    const data = await requestJson<unknown>("GET", "/api/ebay/listings");
    return ebayListingsResultSchema.parse(data);
  }

  async get(listingId: string): Promise<EbayListingDetail> {
    const data = await requestJson<unknown>(
      "GET",
      `/api/ebay/listings/${encodeURIComponent(listingId)}`,
    );
    return ebayListingDetailSchema.parse((data as { listing: unknown }).listing);
  }

  async revise(listingId: string, patch: EbayListingPatch): Promise<EbayListingDetail> {
    const data = await requestJson<unknown>(
      "PATCH",
      `/api/ebay/listings/${encodeURIComponent(listingId)}`,
      { patch },
    );
    return ebayListingDetailSchema.parse((data as { listing: unknown }).listing);
  }

  async end(listingId: string): Promise<EbayEndResult> {
    const data = await requestJson<unknown>(
      "DELETE",
      `/api/ebay/listings/${encodeURIComponent(listingId)}`,
    );
    return ebayEndResultSchema.parse((data as { result: unknown }).result);
  }

  async aiEdit(listingId: string): Promise<EbayListingAiEditDraft> {
    const data = await requestJson<unknown>(
      "POST",
      `/api/ebay/listings/${encodeURIComponent(listingId)}/ai-edit`,
      {},
    );
    return ebayAiEditDraftSchema.parse((data as { draft: unknown }).draft);
  }
}
