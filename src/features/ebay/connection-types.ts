export const EBAY_CONNECTION_ENVIRONMENTS = ["sandbox", "production"] as const;

export type EbayConnectionEnvironment = (typeof EBAY_CONNECTION_ENVIRONMENTS)[number];

export const EBAY_CONNECTION_STATUSES = [
  "connected",
  "pending_opt_in",
  "needs_setup",
  "reconnect_required",
  "disconnected",
] as const;

export type EbayConnectionStatus = (typeof EBAY_CONNECTION_STATUSES)[number];

export function isEbayConnectionEnvironment(
  value: unknown,
): value is EbayConnectionEnvironment {
  return (
    typeof value === "string" &&
    (EBAY_CONNECTION_ENVIRONMENTS as readonly string[]).includes(value)
  );
}

export function isEbayConnectionStatus(value: unknown): value is EbayConnectionStatus {
  return (
    typeof value === "string" &&
    (EBAY_CONNECTION_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * Client-safe connection metadata returned to routes and UI. Never includes the
 * refresh token, its ciphertext, or internal user identifiers.
 */
export type EbayConnectionSummary = {
  environment: EbayConnectionEnvironment;
  status: EbayConnectionStatus;
  ebayUserId: string | null;
  ebayUsername: string | null;
  scopes: string[];
  fulfillmentPolicyId: string | null;
  freeShippingFulfillmentPolicyId: string | null;
  paymentPolicyId: string | null;
  returnPolicyId: string | null;
  merchantLocationKey: string | null;
  merchantLocationName: string | null;
  refreshTokenExpiresAt: string | null;
  connectedAt: string | null;
  disconnectedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

/** Client-editable eBay business policy and merchant location selections. */
export type EbayConnectionSetupPatch = {
  fulfillmentPolicyId?: string | null;
  freeShippingFulfillmentPolicyId?: string | null;
  paymentPolicyId?: string | null;
  returnPolicyId?: string | null;
  merchantLocationKey?: string | null;
  merchantLocationName?: string | null;
};

export type EbayPolicyType = "fulfillment" | "payment" | "return";

/** Selectable eBay business policy discovered for the connected seller. */
export type EbayPolicyOption = {
  id: string;
  name: string;
  type: EbayPolicyType;
  description: string | null;
  /** True when this fulfillment policy offers domestic free shipping. */
  freeShipping: boolean;
};

/** Selectable eBay inventory location discovered for the connected seller. */
export type EbayLocationOption = {
  key: string;
  name: string;
  status: string | null;
  locationTypes: string[];
};

export type EbayConnectionMissingField =
  "fulfillmentPolicyId" | "paymentPolicyId" | "returnPolicyId" | "merchantLocationKey";

/** Client-safe result of refreshing seller setup from eBay. */
export type EbayConnectionDiscoveryResult = {
  summary: EbayConnectionSummary;
  environment: EbayConnectionEnvironment;
  status: EbayConnectionStatus;
  fulfillmentPolicies: EbayPolicyOption[];
  paymentPolicies: EbayPolicyOption[];
  returnPolicies: EbayPolicyOption[];
  locations: EbayLocationOption[];
  missingFields: EbayConnectionMissingField[];
  optInPending: boolean;
  optInActive: boolean;
  eligibilityMessage: string | null;
  setupMessage: string | null;
};
