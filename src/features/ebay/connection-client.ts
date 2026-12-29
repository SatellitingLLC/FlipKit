import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSetupPatch,
  EbayConnectionSummary,
} from "./connection-types";

export const EBAY_OAUTH_START_HREF = "/api/ebay/oauth/start?next=/settings";
export const EBAY_BUSINESS_POLICIES_URL = "https://www.ebay.com/bp/manage";

export type EbayConnectionInfo = {
  appConfigured: boolean;
  environment: EbayConnectionSummary["environment"] | null;
  missingEnvVars: string[];
  connection: EbayConnectionSummary | null;
  setupComplete: boolean;
};

type LocationInput = {
  name?: string;
  phone: string;
  addressLine1: string;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
};

export class EbayConnectionRequestError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(message: string, status: number, code: string | null = null) {
    super(message);
    this.name = "EbayConnectionRequestError";
    this.status = status;
    this.code = code;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  }).catch(() => null);
  if (!response) {
    throw new EbayConnectionRequestError(
      "FlipKit's server could not be reached. Check your connection and try again.",
      0,
    );
  }

  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (payload as { error?: { message?: unknown; code?: unknown } } | null)
      ?.error;
    const unauthorized = response.status === 401;
    const message = unauthorized
      ? "Your session has expired. Sign in again to continue."
      : typeof error?.message === "string" && error.message
        ? error.message
        : `Request failed (${response.status}).`;
    throw new EbayConnectionRequestError(
      message,
      response.status,
      unauthorized ? "UNAUTHORIZED" : typeof error?.code === "string" ? error.code : null,
    );
  }
  if (!payload || typeof payload !== "object") {
    throw new EbayConnectionRequestError(
      "FlipKit returned an unexpected response. Please try again.",
      response.status,
    );
  }
  return payload as T;
}

export const getEbayConnection = () =>
  request<EbayConnectionInfo>("GET", "/api/ebay/connection");

export const discoverEbayConnection = () =>
  request<EbayConnectionDiscoveryResult>("POST", "/api/ebay/connection/discover", {});

export const updateEbayConnection = (patch: EbayConnectionSetupPatch) =>
  request<{ connection: EbayConnectionSummary; setupComplete: boolean }>(
    "PATCH",
    "/api/ebay/connection",
    patch,
  );

export const createEbayMerchantLocation = (input: LocationInput) =>
  request<EbayConnectionDiscoveryResult>("POST", "/api/ebay/connection/location", input);

export const disconnectEbayConnection = () =>
  request<{ disconnected: true }>("DELETE", "/api/ebay/connection");

const REQUIRED_SETUP_FIELDS = [
  "fulfillmentPolicyId",
  "paymentPolicyId",
  "returnPolicyId",
  "merchantLocationKey",
] as const;

export function missingEbaySetupFields(summary: EbayConnectionSummary | null) {
  if (!summary) return [...REQUIRED_SETUP_FIELDS];
  return REQUIRED_SETUP_FIELDS.filter((field) => !summary[field]?.trim());
}

export function isEbayConnectionSetupComplete(
  summary: EbayConnectionSummary | null,
): boolean {
  return summary?.status === "connected" && missingEbaySetupFields(summary).length === 0;
}
