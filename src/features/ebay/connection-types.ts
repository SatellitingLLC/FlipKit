export const EBAY_CONNECTION_ENVIRONMENTS = ["sandbox", "production"] as const;

export type EbayConnectionEnvironment = (typeof EBAY_CONNECTION_ENVIRONMENTS)[number];

export const EBAY_CONNECTION_STATUSES = [
  "connected",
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

/** Client-safe connection metadata. Never includes tokens, ciphertext, or internal ids. */
export type EbayConnectionSummary = {
  environment: EbayConnectionEnvironment;
  status: EbayConnectionStatus;
  ebayUserId: string | null;
  ebayUsername: string | null;
  fulfillmentPolicyId: string | null;
  freeShippingFulfillmentPolicyId: string | null;
  paymentPolicyId: string | null;
  returnPolicyId: string | null;
  merchantLocationKey: string | null;
  merchantLocationName: string | null;
  connectedAt: string | null;
  updatedAt: string;
};

export type EbayConnectionSetupPatch = {
  fulfillmentPolicyId?: string | null;
  freeShippingFulfillmentPolicyId?: string | null;
  paymentPolicyId?: string | null;
  returnPolicyId?: string | null;
  merchantLocationKey?: string | null;
  merchantLocationName?: string | null;
};

export type EbayPolicyOption = {
  id: string;
  name: string;
  freeShipping?: boolean;
};

export type EbayLocationOption = {
  key: string;
  name: string;
};

export type EbayConnectionMissingField =
  "fulfillmentPolicyId" | "paymentPolicyId" | "returnPolicyId" | "merchantLocationKey";

export type EbayConnectionDiscoveryResult = {
  connection: EbayConnectionSummary;
  fulfillmentPolicies: EbayPolicyOption[];
  paymentPolicies: EbayPolicyOption[];
  returnPolicies: EbayPolicyOption[];
  locations: EbayLocationOption[];
  missingFields: EbayConnectionMissingField[];
  message: string | null;
};
