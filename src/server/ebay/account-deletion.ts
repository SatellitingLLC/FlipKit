import "server-only";
import { createHash, createVerify } from "node:crypto";
import { z } from "zod";
import {
  ebayEnvVarName,
  getEbayAppConfig,
  type EbayAppConfig,
} from "@/lib/config/server";
import { ProviderNotConfiguredError, ProviderRequestError } from "@/lib/errors";
import { ebayHosts, getEbayApplicationToken } from "./client";

export const EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN_ENV =
  "EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN";
export const EBAY_ACCOUNT_DELETION_ENDPOINT_ENV = "EBAY_ACCOUNT_DELETION_ENDPOINT";
export const EBAY_ACCOUNT_DELETION_MAX_BODY_BYTES = 256 * 1024;
export const EBAY_ACCOUNT_DELETION_TOPIC = "MARKETPLACE_ACCOUNT_DELETION";

const VERIFICATION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,80}$/;
const SIGNATURE_HEADER_MAX_LENGTH = 16 * 1024;
const PUBLIC_KEY_CACHE_TTL_MS = 60 * 60 * 1000;
const PUBLIC_KEY_CACHE_MAX_ENTRIES = 100;
const PUBLIC_KEY_TIMEOUT_MS = 15_000;

const signatureHeaderSchema = z.object({
  kid: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9._:-]+$/, "Invalid key id."),
  signature: z
    .string()
    .trim()
    .min(1)
    .max(12_000)
    .regex(/^[A-Za-z0-9+/=\s]+$/, "Invalid signature."),
});

export const ebayAccountDeletionNotificationSchema = z.object({
  metadata: z.object({
    topic: z.string().trim().min(1).max(120),
    schemaVersion: z.string().trim().max(40).optional(),
    deprecated: z.boolean().optional(),
  }),
  notification: z
    .object({
      notificationId: z.string().trim().max(200).optional(),
      eventDate: z.string().trim().max(80).optional(),
      publishDate: z.string().trim().max(80).optional(),
      publishAttemptCount: z.number().int().nonnegative().optional(),
      data: z
        .object({
          username: z.string().max(200).optional(),
          userId: z.string().max(200).optional(),
          eiasToken: z.string().max(2048).optional(),
        })
        .optional(),
    })
    .optional(),
});

export type EbayAccountDeletionNotification = z.infer<
  typeof ebayAccountDeletionNotificationSchema
>;

export type EbayAccountDeletionConfig = {
  verificationToken: string;
  endpoint: string | null;
};

export type EbayNotificationPublicKey = {
  key: string;
};

const publicKeyCache = new Map<string, { key: string; expiresAt: number }>();

/** Reads and validates the server-only challenge verification configuration. */
export function requireEbayAccountDeletionConfig(): EbayAccountDeletionConfig {
  const verificationToken =
    process.env[EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN_ENV]?.trim() ?? "";
  if (!VERIFICATION_TOKEN_PATTERN.test(verificationToken)) {
    throw new ProviderNotConfiguredError(
      `eBay account deletion verification is not configured. Set ${EBAY_ACCOUNT_DELETION_VERIFICATION_TOKEN_ENV} to a 32-80 character token using letters, digits, underscores, or hyphens.`,
    );
  }

  const rawEndpoint = process.env[EBAY_ACCOUNT_DELETION_ENDPOINT_ENV]?.trim();
  if (!rawEndpoint) {
    return { verificationToken, endpoint: null };
  }
  let parsed: URL;
  try {
    parsed = new URL(rawEndpoint);
  } catch {
    throw new ProviderNotConfiguredError(
      `${EBAY_ACCOUNT_DELETION_ENDPOINT_ENV} must be a valid HTTPS URL without a query string or fragment.`,
    );
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    !parsed.pathname ||
    parsed.pathname === "/"
  ) {
    throw new ProviderNotConfiguredError(
      `${EBAY_ACCOUNT_DELETION_ENDPOINT_ENV} must be a valid HTTPS URL without a query string or fragment.`,
    );
  }
  return { verificationToken, endpoint: rawEndpoint };
}

/**
 * The challenge hash must use the exact endpoint URL saved in the eBay
 * developer portal. Configure EBAY_ACCOUNT_DELETION_ENDPOINT when the public
 * origin cannot be derived reliably; otherwise use the incoming request origin
 * plus this route's path.
 */
export function resolveEbayAccountDeletionEndpoint(
  request: Request,
  configuredEndpoint: string | null,
): string {
  if (configuredEndpoint) return configuredEndpoint;
  const url = new URL(request.url);
  return `${url.origin}${url.pathname}`;
}

export function generateEbayAccountDeletionChallengeResponse(
  challengeCode: string,
  verificationToken: string,
  endpoint: string,
): string {
  return createHash("sha256")
    .update(challengeCode)
    .update(verificationToken)
    .update(endpoint)
    .digest("hex");
}

function parseSignatureHeader(
  header: string | null,
): { kid: string; signature: string } | null {
  if (!header) return null;
  const trimmed = header.trim();
  if (!trimmed || trimmed.length > SIGNATURE_HEADER_MAX_LENGTH) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(trimmed, "base64").toString("utf8");
  } catch {
    return null;
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(decoded);
  } catch {
    return null;
  }
  const parsed = signatureHeaderSchema.safeParse(parsedJson);
  if (!parsed.success) return null;
  if (!parsed.data.signature.replace(/\s+/g, "")) return null;
  return parsed.data;
}

function normalizePublicKeyPem(key: string): string | null {
  const body = key
    .replace(/-----BEGIN PUBLIC KEY-----/g, "")
    .replace(/-----END PUBLIC KEY-----/g, "")
    .replace(/\s+/g, "");
  if (!body || !/^[A-Za-z0-9+/]+={0,2}$/.test(body) || body.length % 4 !== 0) {
    return null;
  }
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PUBLIC KEY-----\n${lines.join("\n")}\n-----END PUBLIC KEY-----`;
}

function requireNotificationEbayConfig(): EbayAppConfig {
  const config = getEbayAppConfig();
  if (!config.environmentConfigured) {
    throw new ProviderNotConfiguredError(
      config.environmentIssue ??
        "Live eBay notification verification requires EBAY_API_ENV to be sandbox or production.",
    );
  }
  const clientIdVar = ebayEnvVarName(config.environment, "CLIENT_ID");
  const clientSecretVar = ebayEnvVarName(config.environment, "CLIENT_SECRET");
  if (!config.clientId || !config.clientSecret) {
    const missing = [
      !config.clientId ? clientIdVar : null,
      !config.clientSecret ? clientSecretVar : null,
    ]
      .filter(Boolean)
      .join(", ");
    throw new ProviderNotConfiguredError(
      `eBay notification verification is not configured. Add ${missing} on the server.`,
    );
  }
  return config;
}

async function fetchEbayNotificationPublicKey(kid: string): Promise<string | null> {
  const config = requireNotificationEbayConfig();
  const cacheKey = `${config.environment}:${kid}`;
  const cached = publicKeyCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.key;
  }
  if (cached) publicKeyCache.delete(cacheKey);

  const token = await getEbayApplicationToken(config);
  const hosts = ebayHosts(config.environment);
  const endpoint = `${hosts.api}/commerce/notification/v1/public_key/${encodeURIComponent(kid)}`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(PUBLIC_KEY_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    throw new ProviderRequestError(
      "Could not reach eBay's notification verification service.",
      502,
      error,
    );
  }

  if (response.status === 400 || response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new ProviderRequestError(
      `eBay notification public key lookup failed (${response.status}).`,
      response.status === 429 ? 429 : 502,
    );
  }

  let parsed: Partial<EbayNotificationPublicKey> | null = null;
  try {
    parsed = (await response.json()) as Partial<EbayNotificationPublicKey>;
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed.key !== "string") {
    throw new ProviderRequestError(
      "eBay returned an unreadable notification public key response.",
      502,
    );
  }
  const pem = normalizePublicKeyPem(parsed.key);
  if (!pem) {
    throw new ProviderRequestError(
      "eBay returned an invalid notification public key.",
      502,
    );
  }

  publicKeyCache.set(cacheKey, {
    key: pem,
    expiresAt: Date.now() + PUBLIC_KEY_CACHE_TTL_MS,
  });
  if (publicKeyCache.size > PUBLIC_KEY_CACHE_MAX_ENTRIES) {
    const oldest = publicKeyCache.keys().next().value;
    if (oldest !== undefined) publicKeyCache.delete(oldest);
  }
  return pem;
}

/**
 * Verifies eBay's X-EBAY-SIGNATURE header (base64-encoded JSON with kid and
 * signature) against the public key from the Notification API. Accepts either
 * the parsed payload's canonical JSON or the raw request body, matching eBay's
 * Node SDK verification behavior.
 */
export async function verifyEbayNotificationSignature(
  rawBody: Uint8Array | string,
  parsedPayload: unknown,
  signatureHeader: string | null,
): Promise<boolean> {
  const header = parseSignatureHeader(signatureHeader);
  if (!header) return false;

  const publicKey = await fetchEbayNotificationPublicKey(header.kid);
  if (!publicKey) return false;

  const rawText =
    typeof rawBody === "string" ? rawBody : new TextDecoder().decode(rawBody);
  const candidates = new Set<string>();
  try {
    candidates.add(JSON.stringify(parsedPayload));
  } catch {
    // Fall back to the raw body if the parsed payload cannot be serialized.
  }
  candidates.add(rawText);

  for (const candidate of candidates) {
    try {
      const verifier = createVerify("ssl3-sha1");
      verifier.update(candidate);
      if (verifier.verify(publicKey, header.signature, "base64")) {
        return true;
      }
    } catch {
      // Try the next payload representation.
    }
  }
  return false;
}

export type EbayAccountDeletionResult = {
  acknowledged: true;
  matchedTopic: boolean;
  recordsDeleted: 0;
};

/**
 * FlipKit stores the seller's own inventory data and public Browse listing
 * summaries; it does not keep marketplace buyer/user records keyed by eBay
 * username, userId, or eiasToken. Verified deletion notices therefore have no
 * matching account rows to remove and are acknowledged without retaining or
 * logging their payload. Keep this hook as the single place for future eBay
 * account-keyed data deletion.
 */
export function processEbayAccountDeletionNotification(
  payload: EbayAccountDeletionNotification,
): EbayAccountDeletionResult {
  return {
    acknowledged: true,
    matchedTopic: payload.metadata.topic === EBAY_ACCOUNT_DELETION_TOPIC,
    recordsDeleted: 0,
  };
}
