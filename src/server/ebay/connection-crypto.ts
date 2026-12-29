import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  isEbayConnectionEnvironment,
  type EbayConnectionEnvironment,
} from "@/features/ebay/connection-types";

const ENCRYPTION_VERSION = "v1";
const OAUTH_STATE_VERSION = 1;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const MAX_REFRESH_TOKEN_BYTES = 4096;
const MAX_ENCRYPTED_TOKEN_LENGTH = 8192;
const MAX_STATE_LENGTH = 512;
const MAX_USER_ID_LENGTH = 128;
const MAX_RETURN_TO_LENGTH = 512;
const MAX_OAUTH_STATE_TOKEN_LENGTH = 4096;
const OAUTH_STATE_DEFAULT_TTL_SECONDS = 600;
const OAUTH_STATE_MAX_TTL_SECONDS = 3600;
const OAUTH_STATE_MAX_CLOCK_SKEW_SECONDS = 60;

const KEY_DERIVATION_SALT = Buffer.from("flipkit-ebay-connection-keys-v1", "utf8");
const REFRESH_TOKEN_KEY_INFO_PREFIX = "flipkit:ebay:refresh-token:aes-256-gcm:v1:";
const OAUTH_STATE_KEY_INFO_PREFIX = "flipkit:ebay:oauth-state:hmac-sha256:v1:";

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Safe crypto failure for client-facing error handling; never includes secrets. */
export class EbayConnectionCryptoError extends Error {
  constructor(message = "Could not process the eBay seller connection.") {
    super(message);
    this.name = "EbayConnectionCryptoError";
  }
}

export type EbayConnectionCryptoContext = {
  userId: string;
  environment: EbayConnectionEnvironment;
  clientSecret: string;
};

export type EbayOAuthStatePayload = {
  v: 1;
  state: string;
  userId: string;
  environment: EbayConnectionEnvironment;
  returnTo: string;
  iat: number;
  exp: number;
};

export type SignEbayOAuthStateInput = {
  state: string;
  userId: string;
  environment: EbayConnectionEnvironment;
  returnTo: string;
  clientSecret: string;
  /** Epoch milliseconds; defaults to Date.now(). */
  nowMs?: number;
  /** Lifetime in seconds; defaults to 600 and must be 1..3600. */
  ttlSeconds?: number;
};

export type VerifyEbayOAuthStateInput = {
  clientSecret: string;
  environment: EbayConnectionEnvironment;
  userId: string;
  /** Epoch milliseconds; defaults to Date.now(). */
  nowMs?: number;
  /** Optional small leeway for expiry checks, capped at 60 seconds. */
  clockSkewSeconds?: number;
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function requireValidContext(context: EbayConnectionCryptoContext): void {
  if (!isNonEmptyString(context.userId)) {
    throw new EbayConnectionCryptoError("An eBay connection user is required.");
  }
  if (!isEbayConnectionEnvironment(context.environment)) {
    throw new EbayConnectionCryptoError("Unsupported eBay environment.");
  }
  if (!isNonEmptyString(context.clientSecret)) {
    throw new EbayConnectionCryptoError("eBay client secret is required.");
  }
}

/**
 * Derives a purpose- and environment-specific 32-byte key from the active eBay
 * client secret. Refresh-token encryption and OAuth-state HMAC use separate keys.
 */
function deriveKey(
  clientSecret: string,
  environment: EbayConnectionEnvironment,
  purpose: "refresh-token" | "oauth-state",
): Buffer {
  if (!isNonEmptyString(clientSecret)) {
    throw new EbayConnectionCryptoError("eBay client secret is required.");
  }
  if (!isEbayConnectionEnvironment(environment)) {
    throw new EbayConnectionCryptoError("Unsupported eBay environment.");
  }
  const infoPrefix =
    purpose === "refresh-token"
      ? REFRESH_TOKEN_KEY_INFO_PREFIX
      : OAUTH_STATE_KEY_INFO_PREFIX;
  const derived = hkdfSync(
    "sha256",
    Buffer.from(clientSecret, "utf8"),
    KEY_DERIVATION_SALT,
    Buffer.from(`${infoPrefix}${environment}`, "utf8"),
    KEY_BYTES,
  );
  return Buffer.from(derived);
}

function buildRefreshTokenAad(
  userId: string,
  environment: EbayConnectionEnvironment,
  version: string,
): Buffer {
  return Buffer.from(`${version}\u0000${environment}\u0000${userId}`, "utf8");
}

function encodeBase64Url(value: Buffer): string {
  return value.toString("base64url");
}

function decodeBase64UrlPart(value: string): Buffer | null {
  if (!BASE64URL_PATTERN.test(value)) return null;
  const decoded = Buffer.from(value, "base64url");
  if (decoded.length === 0) return null;
  if (decoded.toString("base64url") !== value) return null;
  return decoded;
}

/**
 * Encrypts an eBay refresh token as `v1.<iv>.<tag>.<ciphertext>` using
 * AES-256-GCM with AAD bound to the user, environment, and format version.
 */
export function encryptEbayRefreshToken(
  token: string,
  context: EbayConnectionCryptoContext,
): string {
  requireValidContext(context);
  if (!isNonEmptyString(token)) {
    throw new EbayConnectionCryptoError("eBay refresh token is required.");
  }
  if (Buffer.byteLength(token, "utf8") > MAX_REFRESH_TOKEN_BYTES) {
    throw new EbayConnectionCryptoError("eBay refresh token is too large.");
  }

  const key = deriveKey(context.clientSecret, context.environment, "refresh-token");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv, {
    authTagLength: AUTH_TAG_BYTES,
  });
  cipher.setAAD(
    buildRefreshTokenAad(context.userId, context.environment, ENCRYPTION_VERSION),
  );
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return [
    ENCRYPTION_VERSION,
    encodeBase64Url(iv),
    encodeBase64Url(authTag),
    encodeBase64Url(ciphertext),
  ].join(".");
}

/**
 * Decrypts a stored refresh token. Any malformed input, version mismatch,
 * context mismatch (user/environment/secret), or authentication failure throws
 * a safe error that never contains the token or ciphertext.
 */
export function decryptEbayRefreshToken(
  encrypted: string,
  context: EbayConnectionCryptoContext,
): string {
  try {
    requireValidContext(context);
    if (
      typeof encrypted !== "string" ||
      encrypted.length === 0 ||
      encrypted.length > MAX_ENCRYPTED_TOKEN_LENGTH
    ) {
      throw new Error("Invalid encrypted payload.");
    }
    const parts = encrypted.split(".");
    if (parts.length !== 4) throw new Error("Invalid encrypted payload.");
    const [version, ivPart, tagPart, ciphertextPart] = parts;
    if (
      !version ||
      !ivPart ||
      !tagPart ||
      !ciphertextPart ||
      version !== ENCRYPTION_VERSION
    ) {
      throw new Error("Unsupported encrypted payload version.");
    }
    const iv = decodeBase64UrlPart(ivPart);
    const authTag = decodeBase64UrlPart(tagPart);
    const ciphertext = decodeBase64UrlPart(ciphertextPart);
    if (
      !iv ||
      iv.length !== IV_BYTES ||
      !authTag ||
      authTag.length !== AUTH_TAG_BYTES ||
      !ciphertext
    ) {
      throw new Error("Invalid encrypted payload.");
    }

    const key = deriveKey(context.clientSecret, context.environment, "refresh-token");
    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength: AUTH_TAG_BYTES,
    });
    decipher.setAAD(buildRefreshTokenAad(context.userId, context.environment, version));
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
    if (!plaintext) throw new Error("Invalid encrypted payload.");
    return plaintext;
  } catch {
    throw new EbayConnectionCryptoError("Could not decrypt the eBay refresh token.");
  }
}

function isSafeReturnTo(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_RETURN_TO_LENGTH
  ) {
    return false;
  }
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (value.includes("\\")) return false;
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  return true;
}

function normalizeNowMs(value: number | undefined): number {
  const nowMs = value ?? Date.now();
  if (!Number.isFinite(nowMs) || nowMs < 0) {
    throw new EbayConnectionCryptoError("Invalid OAuth state timestamp.");
  }
  return nowMs;
}

/** Signs a compact, expiring OAuth state token bound to the user and environment. */
export function signEbayOAuthState(input: SignEbayOAuthStateInput): string {
  if (!isNonEmptyString(input.clientSecret)) {
    throw new EbayConnectionCryptoError("eBay client secret is required.");
  }
  if (!isEbayConnectionEnvironment(input.environment)) {
    throw new EbayConnectionCryptoError("Unsupported eBay environment.");
  }
  if (!isNonEmptyString(input.state) || input.state.length > MAX_STATE_LENGTH) {
    throw new EbayConnectionCryptoError("Invalid OAuth state value.");
  }
  if (!isNonEmptyString(input.userId) || input.userId.length > MAX_USER_ID_LENGTH) {
    throw new EbayConnectionCryptoError("Invalid OAuth state user.");
  }
  if (!isSafeReturnTo(input.returnTo)) {
    throw new EbayConnectionCryptoError("Invalid OAuth state return path.");
  }

  const ttlSeconds = input.ttlSeconds ?? OAUTH_STATE_DEFAULT_TTL_SECONDS;
  if (
    !Number.isInteger(ttlSeconds) ||
    ttlSeconds < 1 ||
    ttlSeconds > OAUTH_STATE_MAX_TTL_SECONDS
  ) {
    throw new EbayConnectionCryptoError("Invalid OAuth state lifetime.");
  }
  const nowMs = normalizeNowMs(input.nowMs);
  const iat = Math.floor(nowMs / 1000);
  const exp = iat + ttlSeconds;
  const payload: EbayOAuthStatePayload = {
    v: OAUTH_STATE_VERSION,
    state: input.state,
    userId: input.userId,
    environment: input.environment,
    returnTo: input.returnTo,
    iat,
    exp,
  };
  const payloadPart = encodeBase64Url(Buffer.from(JSON.stringify(payload), "utf8"));
  const signature = createHmac(
    "sha256",
    deriveKey(input.clientSecret, input.environment, "oauth-state"),
  )
    .update(payloadPart)
    .digest();
  return `${payloadPart}.${encodeBase64Url(signature)}`;
}

function parseOAuthStatePayload(value: unknown): EbayOAuthStatePayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.v !== OAUTH_STATE_VERSION) return null;
  if (!isNonEmptyString(record.state) || record.state.length > MAX_STATE_LENGTH) {
    return null;
  }
  if (!isNonEmptyString(record.userId) || record.userId.length > MAX_USER_ID_LENGTH) {
    return null;
  }
  if (!isEbayConnectionEnvironment(record.environment)) return null;
  if (!isSafeReturnTo(record.returnTo)) return null;
  if (typeof record.iat !== "number" || !Number.isInteger(record.iat) || record.iat < 0) {
    return null;
  }
  if (
    typeof record.exp !== "number" ||
    !Number.isInteger(record.exp) ||
    record.exp <= record.iat
  ) {
    return null;
  }
  if (record.exp - record.iat > OAUTH_STATE_MAX_TTL_SECONDS) return null;
  return {
    v: OAUTH_STATE_VERSION,
    state: record.state,
    userId: record.userId,
    environment: record.environment,
    returnTo: record.returnTo,
    iat: record.iat,
    exp: record.exp,
  };
}

/**
 * Verifies signature, version, expiry, environment, and user binding. Returns
 * null for any invalid, expired, or mismatched state instead of throwing.
 */
export function verifyEbayOAuthState(
  token: string,
  input: VerifyEbayOAuthStateInput,
): EbayOAuthStatePayload | null {
  try {
    if (
      typeof token !== "string" ||
      token.length === 0 ||
      token.length > MAX_OAUTH_STATE_TOKEN_LENGTH
    ) {
      return null;
    }
    if (
      !isNonEmptyString(input.clientSecret) ||
      !isEbayConnectionEnvironment(input.environment) ||
      !isNonEmptyString(input.userId)
    ) {
      return null;
    }
    const parts = token.split(".");
    if (parts.length !== 2) return null;
    const [payloadPart, signaturePart] = parts;
    if (!payloadPart || !signaturePart) return null;

    const providedSignature = decodeBase64UrlPart(signaturePart);
    if (!providedSignature || providedSignature.length !== 32) return null;
    const expectedSignature = createHmac(
      "sha256",
      deriveKey(input.clientSecret, input.environment, "oauth-state"),
    )
      .update(payloadPart)
      .digest();
    if (
      providedSignature.length !== expectedSignature.length ||
      !timingSafeEqual(providedSignature, expectedSignature)
    ) {
      return null;
    }

    const payloadBytes = decodeBase64UrlPart(payloadPart);
    if (!payloadBytes) return null;
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(payloadBytes.toString("utf8"));
    } catch {
      return null;
    }
    const payload = parseOAuthStatePayload(parsedJson);
    if (!payload) return null;
    if (payload.environment !== input.environment || payload.userId !== input.userId) {
      return null;
    }

    const nowMs = normalizeNowMs(input.nowMs);
    const nowSeconds = Math.floor(nowMs / 1000);
    const rawSkew = input.clockSkewSeconds ?? 0;
    if (!Number.isFinite(rawSkew) || rawSkew < 0) return null;
    const clockSkewSeconds = Math.min(
      Math.floor(rawSkew),
      OAUTH_STATE_MAX_CLOCK_SKEW_SECONDS,
    );
    if (nowSeconds >= payload.exp + clockSkewSeconds) return null;
    if (nowSeconds + clockSkewSeconds < payload.iat) return null;
    return payload;
  } catch {
    return null;
  }
}
