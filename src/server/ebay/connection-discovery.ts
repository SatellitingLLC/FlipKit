import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { EbayAppConfig } from "@/lib/config/server";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionMissingField,
  EbayConnectionStatus,
  EbayLocationOption,
  EbayPolicyOption,
  EbayPolicyType,
} from "@/features/ebay/connection-types";
import {
  EBAY_NOT_CONNECTED_SETTINGS_MESSAGE,
  EbayNotConnectedError,
  EbayReconnectRequiredError,
} from "@/lib/errors";
import {
  ebayFetchWithToken,
  getEbayUserAccessToken,
  type EbayServerConfig,
} from "./client";
import {
  markEbayConnectionReconnectRequiredBestEffort,
  toEbayConnectionSummary,
  updateEbayConnectionSetup,
  type EbayConnectionRecord,
} from "./connection-store";

type SelectionState = Pick<
  EbayConnectionRecord,
  | "fulfillmentPolicyId"
  | "freeShippingFulfillmentPolicyId"
  | "paymentPolicyId"
  | "returnPolicyId"
  | "merchantLocationKey"
  | "merchantLocationName"
>;

type ApiCallResult = { status: number; data: unknown } | null;
type FailureKind = "network" | "scope" | "eligibility" | "generic";

type PolicyLists = {
  fulfillment: EbayPolicyOption[];
  payment: EbayPolicyOption[];
  return: EbayPolicyOption[];
};

const POLICY_NOT_ELIGIBLE_MESSAGE =
  "Your eBay seller account is not eligible for selling policies yet. Finish seller onboarding in eBay Seller Hub, then refresh eBay setup.";
const MISSING_SCOPE_MESSAGE =
  "eBay did not allow access to your seller policies or locations. Reconnect your eBay account in Settings and grant the requested permissions, then try again.";
const NETWORK_MESSAGE =
  "Could not reach eBay to load your seller setup. Check your connection and try refreshing setup.";
const ACCOUNT_LOAD_FAILED_MESSAGE =
  "Could not load your eBay selling policy enrollment right now. Try refreshing setup in a moment.";
const OPT_IN_FAILED_MESSAGE =
  "eBay did not accept the selling policy enrollment request. Try refreshing setup in a moment.";
const POLICY_LOAD_FAILED_MESSAGE =
  "Could not load your eBay selling policies right now. Try refreshing setup in a moment.";
const LOCATION_LOAD_FAILED_MESSAGE =
  "Could not load your eBay merchant locations right now. Try refreshing setup in a moment.";
const PENDING_OPT_IN_MESSAGE =
  "eBay is setting up selling policy access for your account. Refresh eBay setup in a moment to check again.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function trimString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractEbayError(data: unknown): {
  errorId: string | null;
  message: string | null;
} {
  if (!isRecord(data)) return { errorId: null, message: null };
  const errors = data.errors;
  if (Array.isArray(errors) && errors.length > 0 && isRecord(errors[0])) {
    const first = errors[0];
    const errorId =
      typeof first.errorId === "number" || typeof first.errorId === "string"
        ? String(first.errorId)
        : typeof first.code === "number" || typeof first.code === "string"
          ? String(first.code)
          : null;
    const message =
      trimString(first.longMessage) ??
      trimString(first.message) ??
      trimString(first.longmessage);
    return { errorId, message };
  }
  return {
    errorId:
      typeof data.errorId === "number" || typeof data.errorId === "string"
        ? String(data.errorId)
        : null,
    message: trimString(data.message) ?? trimString(data.longMessage),
  };
}

function isNotEligibleBusinessPolicy(status: number, data: unknown): boolean {
  if (status < 400) return false;
  const { errorId, message } = extractEbayError(data);
  if (errorId === "20403") return true;
  const lower = message?.toLowerCase() ?? "";
  return (
    lower.includes("not eligible for business policy") ||
    (lower.includes("business policy") && lower.includes("not eligible"))
  );
}

function isScopeFailure(status: number, data: unknown): boolean {
  if (status === 403) return true;
  const { errorId, message } = extractEbayError(data);
  if (errorId === "403") return true;
  const lower = message?.toLowerCase() ?? "";
  return (
    status === 401 ||
    lower.includes("insufficient permission") ||
    lower.includes("missing scope") ||
    lower.includes("invalid scope")
  );
}

export function buildEbayConnectionServerConfig(
  appConfig: EbayAppConfig,
  connection: Pick<
    EbayConnectionRecord,
    | "fulfillmentPolicyId"
    | "freeShippingFulfillmentPolicyId"
    | "paymentPolicyId"
    | "returnPolicyId"
    | "merchantLocationKey"
  >,
  refreshToken: string,
): EbayServerConfig {
  return {
    environment: appConfig.environment,
    environmentConfigured: appConfig.environmentConfigured,
    environmentIssue: appConfig.environmentIssue,
    clientId: appConfig.clientId,
    clientSecret: appConfig.clientSecret,
    refreshToken,
    fulfillmentPolicyId: connection.fulfillmentPolicyId,
    freeShippingFulfillmentPolicyId: connection.freeShippingFulfillmentPolicyId,
    paymentPolicyId: connection.paymentPolicyId,
    returnPolicyId: connection.returnPolicyId,
    merchantLocationKey: connection.merchantLocationKey,
    marketplaceId: appConfig.marketplaceId,
    tradingCompatibilityLevel: appConfig.tradingCompatibilityLevel,
    researchConfigured: appConfig.researchConfigured,
    listingManagementConfigured: true,
    publishConfigured: Boolean(
      connection.fulfillmentPolicyId &&
      connection.paymentPolicyId &&
      connection.returnPolicyId &&
      connection.merchantLocationKey,
    ),
  };
}

function getMissingEbaySetupFields(
  record: Pick<
    EbayConnectionRecord,
    "fulfillmentPolicyId" | "paymentPolicyId" | "returnPolicyId" | "merchantLocationKey"
  >,
): EbayConnectionMissingField[] {
  const missing: EbayConnectionMissingField[] = [];
  if (!record.fulfillmentPolicyId) missing.push("fulfillmentPolicyId");
  if (!record.paymentPolicyId) missing.push("paymentPolicyId");
  if (!record.returnPolicyId) missing.push("returnPolicyId");
  if (!record.merchantLocationKey) missing.push("merchantLocationKey");
  return missing;
}

type DiscoveryResultOverrides = {
  status: EbayConnectionStatus;
  fulfillmentPolicies?: EbayPolicyOption[];
  paymentPolicies?: EbayPolicyOption[];
  returnPolicies?: EbayPolicyOption[];
  locations?: EbayLocationOption[];
  optInPending?: boolean;
  optInActive?: boolean;
  eligibilityMessage?: string | null;
  setupMessage?: string | null;
};

function createDiscoveryResult(
  record: EbayConnectionRecord,
  input: DiscoveryResultOverrides,
): EbayConnectionDiscoveryResult {
  const summary = toEbayConnectionSummary(record);
  return {
    summary,
    environment: summary.environment,
    status: input.status,
    fulfillmentPolicies: input.fulfillmentPolicies ?? [],
    paymentPolicies: input.paymentPolicies ?? [],
    returnPolicies: input.returnPolicies ?? [],
    locations: input.locations ?? [],
    missingFields: getMissingEbaySetupFields(record),
    optInPending: input.optInPending ?? false,
    optInActive: input.optInActive ?? false,
    eligibilityMessage: input.eligibilityMessage ?? null,
    setupMessage: input.setupMessage ?? null,
  };
}

/** Builds a safe local setup state when discovery itself could not finish. */
export function createEbayConnectionDiscoveryFallback(
  record: EbayConnectionRecord,
  options: {
    status?: EbayConnectionStatus;
    setupMessage?: string | null;
    eligibilityMessage?: string | null;
  } = {},
): EbayConnectionDiscoveryResult {
  const status = options.status ?? record.status;
  return createDiscoveryResult(record, {
    status,
    optInPending: status === "pending_opt_in",
    optInActive: false,
    setupMessage: options.setupMessage ?? null,
    eligibilityMessage: options.eligibilityMessage ?? null,
  });
}

function getSellingPolicyProgramState(data: unknown): "active" | "pending" | "absent" {
  const container = isRecord(data) ? data : {};
  const candidates = Array.isArray(data)
    ? data
    : Array.isArray(container.programs)
      ? container.programs
      : Array.isArray(container.optedInPrograms)
        ? container.optedInPrograms
        : [];
  for (const item of candidates) {
    if (typeof item === "string") {
      if (item.toUpperCase().includes("SELLING_POLICY_MANAGEMENT")) return "active";
      continue;
    }
    if (!isRecord(item)) continue;
    const programType =
      trimString(item.programType) ?? trimString(item.program) ?? trimString(item.name);
    if (
      !programType ||
      !programType.toUpperCase().includes("SELLING_POLICY_MANAGEMENT")
    ) {
      continue;
    }
    const status =
      trimString(item.programStatus) ?? trimString(item.status) ?? trimString(item.state);
    if (status && /PENDING|REQUESTED|ENROLLING|PROCESSING/i.test(status))
      return "pending";
    return "active";
  }
  return "absent";
}

function shippingCostIsZero(cost: unknown): boolean {
  const value = isRecord(cost) ? cost.value : cost;
  const amount =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim().length > 0
        ? Number(value)
        : Number.NaN;
  return Number.isFinite(amount) && amount <= 0;
}

function isFreeShippingPolicy(policy: Record<string, unknown>): boolean {
  if (policy.freeShipping === true) return true;
  const shippingOptions = Array.isArray(policy.shippingOptions)
    ? policy.shippingOptions
    : [];
  for (const option of shippingOptions) {
    if (!isRecord(option)) continue;
    const optionType = (trimString(option.optionType) ?? "").toUpperCase();
    if (optionType.includes("INTERNATIONAL")) continue;
    if (isRecord(option.shippingCost) && shippingCostIsZero(option.shippingCost)) {
      return true;
    }
    const services = Array.isArray(option.shippingServices)
      ? option.shippingServices
      : [];
    for (const service of services) {
      if (!isRecord(service)) continue;
      if (service.freeShipping === true) return true;
      if (shippingCostIsZero(service.shippingCost)) return true;
    }
  }
  return false;
}

function extractNamedValues(
  value: unknown,
  recordKeys: readonly string[],
): string[] | null {
  if (!Array.isArray(value)) return null;
  const names: string[] = [];
  for (const entry of value) {
    if (typeof entry === "string" && entry.trim()) {
      names.push(entry.trim());
    } else if (isRecord(entry)) {
      let name: string | null = null;
      for (const key of recordKeys) {
        name = trimString(entry[key]);
        if (name) break;
      }
      if (name) names.push(name);
    }
  }
  return names.length > 0 ? names : null;
}

function parsePolicyOption(raw: unknown, type: EbayPolicyType): EbayPolicyOption | null {
  if (!isRecord(raw)) return null;
  const idKey =
    type === "fulfillment"
      ? "fulfillmentPolicyId"
      : type === "payment"
        ? "paymentPolicyId"
        : "returnPolicyId";
  const id =
    trimString(raw[idKey]) ?? trimString(raw.policyId) ?? trimString(raw.id) ?? null;
  if (!id) return null;
  const categoryTypes = extractNamedValues(raw.categoryTypes, [
    "name",
    "categoryType",
    "type",
  ]);
  if (
    categoryTypes &&
    !categoryTypes.some((name) => name.toUpperCase() === "ALL_EXCLUDING_MOTORS_VEHICLES")
  ) {
    return null;
  }
  return {
    id,
    name: trimString(raw.name) ?? id,
    type,
    description: trimString(raw.description),
    freeShipping: type === "fulfillment" ? isFreeShippingPolicy(raw) : false,
  };
}

function extractPolicyArray(data: unknown, keys: string[]): unknown[] {
  if (!isRecord(data)) return [];
  for (const key of keys) {
    const value = data[key];
    if (Array.isArray(value)) return value;
  }
  return [];
}

function parseLocations(rawLocations: unknown[]): EbayLocationOption[] {
  const options: EbayLocationOption[] = [];
  for (const raw of rawLocations) {
    if (!isRecord(raw)) continue;
    const key = trimString(raw.merchantLocationKey);
    if (!key) continue;
    const status =
      trimString(raw.merchantLocationStatus) ?? trimString(raw.status) ?? null;
    options.push({
      key,
      name: trimString(raw.name) ?? key,
      status,
      locationTypes:
        extractNamedValues(raw.locationTypes, ["name", "locationType", "type"]) ?? [],
    });
  }
  return options;
}

function pickDefaultNamedOption(options: EbayPolicyOption[]): EbayPolicyOption | null {
  if (options.length === 0) return null;
  return (
    options.find((option) => option.name.toLowerCase().includes("default")) ?? options[0]!
  );
}

function selectPolicyDefaults(
  existing: SelectionState,
  lists: PolicyLists,
): SelectionState {
  const payment =
    lists.payment.find((option) => option.id === existing.paymentPolicyId) ??
    pickDefaultNamedOption(lists.payment);
  const returnPolicy =
    lists.return.find((option) => option.id === existing.returnPolicyId) ??
    pickDefaultNamedOption(lists.return);

  const preservedPaid =
    lists.fulfillment.find((option) => option.id === existing.fulfillmentPolicyId) ??
    null;
  const nonFree = lists.fulfillment.filter((option) => !option.freeShipping);
  const paid =
    preservedPaid ??
    pickDefaultNamedOption(nonFree.length > 0 ? nonFree : lists.fulfillment);
  const freePolicies = lists.fulfillment.filter((option) => option.freeShipping);
  const free =
    freePolicies.find(
      (option) => option.id === existing.freeShippingFulfillmentPolicyId,
    ) ??
    freePolicies[0] ??
    null;

  return {
    fulfillmentPolicyId: paid?.id ?? null,
    freeShippingFulfillmentPolicyId: free?.id ?? null,
    paymentPolicyId: payment?.id ?? null,
    returnPolicyId: returnPolicy?.id ?? null,
    merchantLocationKey: existing.merchantLocationKey,
    merchantLocationName: existing.merchantLocationName,
  };
}

function selectLocationDefault(
  existing: SelectionState,
  locations: EbayLocationOption[],
): { merchantLocationKey: string | null; merchantLocationName: string | null } {
  if (locations.length === 0) {
    return { merchantLocationKey: null, merchantLocationName: null };
  }
  if (existing.merchantLocationKey) {
    const match = locations.find(
      (location) => location.key === existing.merchantLocationKey,
    );
    if (match) {
      return { merchantLocationKey: match.key, merchantLocationName: match.name };
    }
  }
  const enabledWarehouse = locations.find(
    (location) =>
      (location.status ?? "").toUpperCase() === "ENABLED" &&
      location.locationTypes.some((type) => type.toUpperCase() === "WAREHOUSE"),
  );
  const chosen = enabledWarehouse ?? locations[0]!;
  return { merchantLocationKey: chosen.key, merchantLocationName: chosen.name };
}

async function safeApiCall(
  config: EbayServerConfig,
  accessToken: string,
  options: { method: "GET" | "POST"; path: string; body?: unknown },
): Promise<ApiCallResult> {
  try {
    const response = await ebayFetchWithToken(config, accessToken, options);
    return { status: response.status, data: response.data };
  } catch {
    return null;
  }
}

async function fetchPolicyList(
  config: EbayServerConfig,
  accessToken: string,
  type: EbayPolicyType,
  path: string,
  responseKeys: string[],
): Promise<
  { ok: true; policies: EbayPolicyOption[] } | { ok: false; failure: FailureKind }
> {
  const result = await safeApiCall(config, accessToken, {
    method: "GET",
    path,
  });
  if (!result) return { ok: false, failure: "network" };
  if (result.status < 200 || result.status >= 300) {
    if (isNotEligibleBusinessPolicy(result.status, result.data)) {
      return { ok: false, failure: "eligibility" };
    }
    if (isScopeFailure(result.status, result.data)) {
      return { ok: false, failure: "scope" };
    }
    return { ok: false, failure: "generic" };
  }
  const policies = extractPolicyArray(result.data, responseKeys)
    .map((raw) => parsePolicyOption(raw, type))
    .filter((option): option is EbayPolicyOption => option !== null);
  return { ok: true, policies };
}

async function fetchLocationList(
  config: EbayServerConfig,
  accessToken: string,
): Promise<
  { ok: true; locations: EbayLocationOption[] } | { ok: false; failure: FailureKind }
> {
  const locations: EbayLocationOption[] = [];
  const seen = new Set<string>();
  const limit = 100;
  for (let page = 0; page < 5; page += 1) {
    const offset = page * limit;
    const result = await safeApiCall(config, accessToken, {
      method: "GET",
      path: `/sell/inventory/v1/location?limit=${limit}&offset=${offset}`,
    });
    if (!result) return { ok: false, failure: "network" };
    if (result.status === 404) {
      return { ok: true, locations };
    }
    if (result.status < 200 || result.status >= 300) {
      if (isScopeFailure(result.status, result.data)) {
        return { ok: false, failure: "scope" };
      }
      return { ok: false, failure: "generic" };
    }
    const rawLocations =
      isRecord(result.data) && Array.isArray(result.data.locations)
        ? result.data.locations
        : [];
    for (const location of parseLocations(rawLocations)) {
      if (seen.has(location.key)) continue;
      seen.add(location.key);
      locations.push(location);
    }
    const totalRaw = isRecord(result.data) ? result.data.total : undefined;
    const totalValue =
      typeof totalRaw === "number" ||
      (typeof totalRaw === "string" && totalRaw.trim().length > 0)
        ? Number(totalRaw)
        : Number.NaN;
    const total = Number.isFinite(totalValue) ? totalValue : null;
    if (rawLocations.length < limit) break;
    if (total !== null && offset + limit >= total) break;
  }
  return { ok: true, locations };
}

function selectionFromRecord(record: EbayConnectionRecord): SelectionState {
  return {
    fulfillmentPolicyId: record.fulfillmentPolicyId,
    freeShippingFulfillmentPolicyId: record.freeShippingFulfillmentPolicyId,
    paymentPolicyId: record.paymentPolicyId,
    returnPolicyId: record.returnPolicyId,
    merchantLocationKey: record.merchantLocationKey,
    merchantLocationName: record.merchantLocationName,
  };
}

function failureMessages(
  failure: FailureKind,
  context: "policy" | "location",
): {
  eligibilityMessage: string | null;
  setupMessage: string | null;
} {
  if (failure === "eligibility") {
    return { eligibilityMessage: POLICY_NOT_ELIGIBLE_MESSAGE, setupMessage: null };
  }
  if (failure === "scope") {
    return { eligibilityMessage: null, setupMessage: MISSING_SCOPE_MESSAGE };
  }
  if (failure === "network") {
    return { eligibilityMessage: null, setupMessage: NETWORK_MESSAGE };
  }
  return {
    eligibilityMessage: null,
    setupMessage:
      context === "policy" ? POLICY_LOAD_FAILED_MESSAGE : LOCATION_LOAD_FAILED_MESSAGE,
  };
}

export type DiscoverEbayConnectionSetupInput = {
  supabase: SupabaseClient;
  userId: string;
  appConfig: EbayAppConfig;
  connection: EbayConnectionRecord;
  refreshToken: string;
  /** Optional fresh access token (e.g. from authorization-code exchange). */
  accessToken?: string;
};

/**
 * Refreshes the seller's selling-policy enrollment, business policies, and
 * merchant locations. Transient/eligibility failures preserve existing stored
 * selections and return a safe setup state instead of throwing.
 */
export async function discoverEbayConnectionSetup(
  input: DiscoverEbayConnectionSetupInput,
): Promise<EbayConnectionDiscoveryResult> {
  const { supabase, userId, appConfig, connection, refreshToken } = input;
  const serverConfig = buildEbayConnectionServerConfig(
    appConfig,
    connection,
    refreshToken,
  );
  const existing = selectionFromRecord(connection);

  const persist = async (
    state: Omit<DiscoveryResultOverrides, "status"> & {
      status: Exclude<EbayConnectionStatus, "disconnected">;
      selections: SelectionState;
    },
  ): Promise<EbayConnectionDiscoveryResult> => {
    const updated = await updateEbayConnectionSetup(
      supabase,
      userId,
      appConfig.environment,
      {
        status: state.status,
        fulfillmentPolicyId: state.selections.fulfillmentPolicyId,
        freeShippingFulfillmentPolicyId: state.selections.freeShippingFulfillmentPolicyId,
        paymentPolicyId: state.selections.paymentPolicyId,
        returnPolicyId: state.selections.returnPolicyId,
        merchantLocationKey: state.selections.merchantLocationKey,
        merchantLocationName: state.selections.merchantLocationName,
      },
    );
    if (!updated) {
      throw new EbayNotConnectedError(EBAY_NOT_CONNECTED_SETTINGS_MESSAGE);
    }
    return createDiscoveryResult(updated, state);
  };

  const failWithExisting = (state: {
    eligibilityMessage?: string | null;
    setupMessage?: string | null;
    status?: Exclude<EbayConnectionStatus, "disconnected">;
    optInPending?: boolean;
    optInActive?: boolean;
  }) =>
    persist({
      status: state.status ?? "needs_setup",
      selections: existing,
      // Preserve any existing stored values; no newly discovered options are returned.
      optInPending: state.optInPending ?? false,
      optInActive: state.optInActive ?? false,
      eligibilityMessage: state.eligibilityMessage ?? null,
      setupMessage: state.setupMessage ?? null,
    });

  let accessToken = input.accessToken ?? null;
  if (!accessToken) {
    try {
      accessToken = await getEbayUserAccessToken(serverConfig, refreshToken);
    } catch (error) {
      if (error instanceof EbayReconnectRequiredError) {
        await markEbayConnectionReconnectRequiredBestEffort(
          supabase,
          userId,
          appConfig.environment,
        );
        throw error;
      }
      return failWithExisting({ setupMessage: NETWORK_MESSAGE });
    }
  }

  const programs = await safeApiCall(serverConfig, accessToken, {
    method: "GET",
    path: "/sell/account/v1/program/get_opted_in_programs",
  });
  if (!programs) {
    return failWithExisting({ setupMessage: NETWORK_MESSAGE });
  }
  if (programs.status < 200 || programs.status >= 300) {
    if (isNotEligibleBusinessPolicy(programs.status, programs.data)) {
      return failWithExisting({ eligibilityMessage: POLICY_NOT_ELIGIBLE_MESSAGE });
    }
    if (isScopeFailure(programs.status, programs.data)) {
      return failWithExisting({ setupMessage: MISSING_SCOPE_MESSAGE });
    }
    return failWithExisting({ setupMessage: ACCOUNT_LOAD_FAILED_MESSAGE });
  }

  let optInPending = false;
  const programState = getSellingPolicyProgramState(programs.data);
  if (programState === "pending") {
    optInPending = true;
  } else if (programState === "absent") {
    const optIn = await safeApiCall(serverConfig, accessToken, {
      method: "POST",
      path: "/sell/account/v1/program/opt_in",
      body: { programType: "SELLING_POLICY_MANAGEMENT" },
    });
    if (!optIn) {
      return failWithExisting({ setupMessage: NETWORK_MESSAGE });
    }
    if (optIn.status >= 200 && optIn.status < 300) {
      optInPending = true;
    } else if (optIn.status === 409) {
      // Duplicate enrollment request means it is already pending/requested.
      optInPending = true;
    } else if (isNotEligibleBusinessPolicy(optIn.status, optIn.data)) {
      return failWithExisting({ eligibilityMessage: POLICY_NOT_ELIGIBLE_MESSAGE });
    } else if (isScopeFailure(optIn.status, optIn.data)) {
      return failWithExisting({ setupMessage: MISSING_SCOPE_MESSAGE });
    } else {
      return failWithExisting({ setupMessage: OPT_IN_FAILED_MESSAGE });
    }
  }

  if (optInPending) {
    return persist({
      status: "pending_opt_in",
      selections: existing,
      optInPending: true,
      optInActive: false,
      setupMessage: PENDING_OPT_IN_MESSAGE,
    });
  }

  const marketplaceQuery = `marketplace_id=${encodeURIComponent(appConfig.marketplaceId)}`;
  const fulfillmentResult = await fetchPolicyList(
    serverConfig,
    accessToken,
    "fulfillment",
    `/sell/account/v1/fulfillment_policy?${marketplaceQuery}`,
    ["fulfillmentPolicies", "policies"],
  );
  if (!fulfillmentResult.ok) {
    return failWithExisting({
      ...failureMessages(fulfillmentResult.failure, "policy"),
      optInActive: true,
    });
  }
  const paymentResult = await fetchPolicyList(
    serverConfig,
    accessToken,
    "payment",
    `/sell/account/v1/payment_policy?${marketplaceQuery}`,
    ["paymentPolicies", "policies"],
  );
  if (!paymentResult.ok) {
    return failWithExisting({
      ...failureMessages(paymentResult.failure, "policy"),
      optInActive: true,
    });
  }
  const returnResult = await fetchPolicyList(
    serverConfig,
    accessToken,
    "return",
    `/sell/account/v1/return_policy?${marketplaceQuery}`,
    ["returnPolicies", "policies"],
  );
  if (!returnResult.ok) {
    return failWithExisting({
      ...failureMessages(returnResult.failure, "policy"),
      optInActive: true,
    });
  }

  const lists: PolicyLists = {
    fulfillment: fulfillmentResult.policies,
    payment: paymentResult.policies,
    return: returnResult.policies,
  };
  const policySelections = selectPolicyDefaults(existing, lists);

  const locationsResult = await fetchLocationList(serverConfig, accessToken);
  if (!locationsResult.ok) {
    const messages = failureMessages(locationsResult.failure, "location");
    return persist({
      status: "needs_setup",
      selections: {
        ...policySelections,
        // Preserve the existing location selection when location discovery fails.
        merchantLocationKey: existing.merchantLocationKey,
        merchantLocationName: existing.merchantLocationName,
      },
      fulfillmentPolicies: lists.fulfillment,
      paymentPolicies: lists.payment,
      returnPolicies: lists.return,
      locations: [],
      optInPending: false,
      optInActive: true,
      eligibilityMessage: messages.eligibilityMessage,
      setupMessage: messages.setupMessage,
    });
  }

  const selectedLocation = selectLocationDefault(existing, locationsResult.locations);
  const selections: SelectionState = {
    ...policySelections,
    merchantLocationKey: selectedLocation.merchantLocationKey,
    merchantLocationName: selectedLocation.merchantLocationName,
  };
  const complete = Boolean(
    selections.fulfillmentPolicyId &&
    selections.paymentPolicyId &&
    selections.returnPolicyId &&
    selections.merchantLocationKey,
  );
  return persist({
    status: complete ? "connected" : "needs_setup",
    selections,
    fulfillmentPolicies: lists.fulfillment,
    paymentPolicies: lists.payment,
    returnPolicies: lists.return,
    locations: locationsResult.locations,
    optInPending: false,
    optInActive: true,
    eligibilityMessage: null,
    setupMessage: null,
  });
}
