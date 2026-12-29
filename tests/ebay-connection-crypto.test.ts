import { describe, expect, it } from "vitest";
import {
  EbayConnectionCryptoError,
  decryptEbayRefreshToken,
  encryptEbayRefreshToken,
  signEbayOAuthState,
  verifyEbayOAuthState,
  type EbayConnectionCryptoContext,
} from "@/server/ebay/connection-crypto";

const CLIENT_SECRET = "sandbox-ebay-client-secret-value";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "22222222-2222-4222-8222-222222222222";
const REFRESH_TOKEN = "v^1.1#i^1#refresh-token-value-abc123";
const CONTEXT = {
  userId: USER_ID,
  environment: "sandbox" as const,
  clientSecret: CLIENT_SECRET,
};
const NOW_MS = Date.UTC(2026, 11, 28, 12, 0, 0);

function captureDecryptError(
  encrypted: string,
  context: EbayConnectionCryptoContext = CONTEXT,
): EbayConnectionCryptoError {
  try {
    decryptEbayRefreshToken(encrypted, context);
  } catch (error) {
    expect(error).toBeInstanceOf(EbayConnectionCryptoError);
    return error as EbayConnectionCryptoError;
  }
  throw new Error("Expected decryptEbayRefreshToken to throw.");
}

function alterSegment(
  encrypted: string,
  index: number,
  mutate: (bytes: Buffer) => Buffer,
): string {
  const parts = encrypted.split(".");
  const part = parts[index];
  if (!part) throw new Error("Missing encrypted segment.");
  parts[index] = mutate(Buffer.from(part, "base64url")).toString("base64url");
  return parts.join(".");
}

describe("eBay refresh token encryption", () => {
  it("roundtrips with a versioned AES-256-GCM payload and never embeds plaintext", () => {
    const encrypted = encryptEbayRefreshToken(REFRESH_TOKEN, CONTEXT);
    expect(encrypted).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    const parts = encrypted.split(".");
    expect(parts).toHaveLength(4);
    expect(parts[0]).toBe("v1");
    expect(Buffer.from(parts[1]!, "base64url")).toHaveLength(12);
    expect(Buffer.from(parts[2]!, "base64url")).toHaveLength(16);
    expect(Buffer.from(parts[3]!, "base64url").length).toBeGreaterThan(0);
    expect(encrypted).not.toContain(REFRESH_TOKEN);
    expect(encrypted).not.toContain(CLIENT_SECRET);
    expect(decryptEbayRefreshToken(encrypted, CONTEXT)).toBe(REFRESH_TOKEN);
  });

  it("uses a fresh random IV for every encryption", () => {
    const first = encryptEbayRefreshToken(REFRESH_TOKEN, CONTEXT);
    const second = encryptEbayRefreshToken(REFRESH_TOKEN, CONTEXT);
    expect(first).not.toBe(second);
    expect(first.split(".")[1]).not.toBe(second.split(".")[1]);
    expect(first.split(".")[3]).not.toBe(second.split(".")[3]);
    expect(decryptEbayRefreshToken(first, CONTEXT)).toBe(REFRESH_TOKEN);
    expect(decryptEbayRefreshToken(second, CONTEXT)).toBe(REFRESH_TOKEN);
  });

  it("binds ciphertext to user, environment, and client secret via AAD and derived keys", () => {
    const encrypted = encryptEbayRefreshToken(REFRESH_TOKEN, CONTEXT);

    const wrongUser = captureDecryptError(encrypted, {
      ...CONTEXT,
      userId: OTHER_USER_ID,
    });
    expect(wrongUser.message).toBe("Could not decrypt the eBay refresh token.");
    expect(wrongUser.message).not.toContain(REFRESH_TOKEN);
    expect(wrongUser.message).not.toContain(encrypted);

    captureDecryptError(encrypted, {
      ...CONTEXT,
      environment: "production",
    });
    captureDecryptError(encrypted, {
      ...CONTEXT,
      clientSecret: "different-client-secret",
    });

    const productionCiphertext = encryptEbayRefreshToken(REFRESH_TOKEN, {
      ...CONTEXT,
      environment: "production",
    });
    expect(
      decryptEbayRefreshToken(productionCiphertext, {
        ...CONTEXT,
        environment: "production",
      }),
    ).toBe(REFRESH_TOKEN);
    captureDecryptError(productionCiphertext, CONTEXT);
  });

  it("rejects tampered IV, tag, ciphertext, and unknown versions", () => {
    const encrypted = encryptEbayRefreshToken(REFRESH_TOKEN, CONTEXT);

    const tamperedCiphertext = alterSegment(encrypted, 3, (bytes) => {
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      return bytes;
    });
    captureDecryptError(tamperedCiphertext);

    const tamperedTag = alterSegment(encrypted, 2, (bytes) => {
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      return bytes;
    });
    captureDecryptError(tamperedTag);

    const tamperedIv = alterSegment(encrypted, 1, (bytes) => {
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      return bytes;
    });
    captureDecryptError(tamperedIv);

    const parts = encrypted.split(".");
    const upgraded = ["v2", parts[1], parts[2], parts[3]].join(".");
    const versionError = captureDecryptError(upgraded);
    expect(versionError.message).toBe("Could not decrypt the eBay refresh token.");

    for (const malformed of [
      "",
      "v1",
      "v1.only.two",
      "v1.!!!.!!!.!!!",
      `${encrypted}.extra`,
      `${encrypted}=`,
      `v2.${parts[1]}.${parts[2]}.${parts[3]}`,
    ]) {
      captureDecryptError(malformed);
    }
  });

  it("validates encryption inputs without leaking sensitive values", () => {
    expect(() => encryptEbayRefreshToken("", CONTEXT)).toThrow(EbayConnectionCryptoError);
    expect(() => encryptEbayRefreshToken("x".repeat(4097), CONTEXT)).toThrow(
      EbayConnectionCryptoError,
    );
    expect(() =>
      encryptEbayRefreshToken(REFRESH_TOKEN, {
        ...CONTEXT,
        clientSecret: "",
      }),
    ).toThrow(EbayConnectionCryptoError);
    expect(() =>
      encryptEbayRefreshToken(REFRESH_TOKEN, {
        ...CONTEXT,
        userId: " ",
      }),
    ).toThrow(EbayConnectionCryptoError);
    expect(() =>
      encryptEbayRefreshToken(REFRESH_TOKEN, {
        ...CONTEXT,
        environment: "invalid" as unknown as "sandbox",
      }),
    ).toThrow(EbayConnectionCryptoError);
  });
});

describe("eBay OAuth state HMAC", () => {
  const stateInput = {
    state: "state-token-abc123",
    userId: USER_ID,
    environment: "sandbox" as const,
    returnTo: "/settings/ebay?connected=1",
    clientSecret: CLIENT_SECRET,
    nowMs: NOW_MS,
    ttlSeconds: 600,
  };

  it("signs and verifies a compact expiring payload bound to user and environment", () => {
    const signed = signEbayOAuthState(stateInput);
    expect(signed).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(signed).not.toContain(CLIENT_SECRET);

    const payload = verifyEbayOAuthState(signed, {
      clientSecret: CLIENT_SECRET,
      environment: "sandbox",
      userId: USER_ID,
      nowMs: NOW_MS + 1_000,
    });
    const iat = Math.floor(NOW_MS / 1000);
    expect(payload).toEqual({
      v: 1,
      state: "state-token-abc123",
      userId: USER_ID,
      environment: "sandbox",
      returnTo: "/settings/ebay?connected=1",
      iat,
      exp: iat + 600,
    });
  });

  it("rejects tampered payloads and signatures", () => {
    const signed = signEbayOAuthState(stateInput);
    const [payloadPart, signaturePart] = signed.split(".");

    const tamperedPayload = alterSegment(signed, 0, (bytes) => {
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      return bytes;
    });
    const tamperedSignature = alterSegment(signed, 1, (bytes) => {
      bytes[0] = (bytes[0] ?? 0) ^ 0x01;
      return bytes;
    });
    const verifyOptions = {
      clientSecret: CLIENT_SECRET,
      environment: "sandbox" as const,
      userId: USER_ID,
      nowMs: NOW_MS,
    };

    expect(tamperedPayload).not.toBe(signed);
    expect(tamperedSignature).not.toBe(signed);
    expect(verifyEbayOAuthState(tamperedPayload, verifyOptions)).toBeNull();
    expect(verifyEbayOAuthState(tamperedSignature, verifyOptions)).toBeNull();

    for (const malformed of [
      "",
      "not-a-state",
      `${payloadPart}.`,
      `.${signaturePart}`,
      `${payloadPart}.${signaturePart}.extra`,
      `${payloadPart}=.${signaturePart}`,
    ]) {
      expect(verifyEbayOAuthState(malformed, verifyOptions)).toBeNull();
    }
  });

  it("enforces expiry and optional clock skew", () => {
    const signed = signEbayOAuthState(stateInput);
    const base = {
      clientSecret: CLIENT_SECRET,
      environment: "sandbox" as const,
      userId: USER_ID,
    };
    const expiresAtMs = NOW_MS + 600 * 1000;

    expect(
      verifyEbayOAuthState(signed, {
        ...base,
        nowMs: expiresAtMs - 1000,
      }),
    ).not.toBeNull();
    expect(
      verifyEbayOAuthState(signed, {
        ...base,
        nowMs: expiresAtMs,
      }),
    ).toBeNull();
    expect(
      verifyEbayOAuthState(signed, {
        ...base,
        nowMs: expiresAtMs + 30_000,
        clockSkewSeconds: 60,
      }),
    ).not.toBeNull();
    expect(
      verifyEbayOAuthState(signed, {
        ...base,
        nowMs: expiresAtMs + 61_000,
        clockSkewSeconds: 60,
      }),
    ).toBeNull();
  });

  it("rejects wrong environment, user, and secret", () => {
    const signed = signEbayOAuthState(stateInput);
    const base = {
      clientSecret: CLIENT_SECRET,
      environment: "sandbox" as const,
      userId: USER_ID,
      nowMs: NOW_MS,
    };

    expect(
      verifyEbayOAuthState(signed, {
        ...base,
        environment: "production",
      }),
    ).toBeNull();
    expect(
      verifyEbayOAuthState(signed, {
        ...base,
        userId: OTHER_USER_ID,
      }),
    ).toBeNull();
    expect(
      verifyEbayOAuthState(signed, {
        ...base,
        clientSecret: "wrong-secret",
      }),
    ).toBeNull();
  });

  it("validates state inputs and return paths when signing", () => {
    for (const returnTo of [
      "https://evil.example/",
      "//evil.example/",
      "/\\evil.example",
      "/settings\nnext",
      "",
    ]) {
      expect(() =>
        signEbayOAuthState({
          ...stateInput,
          returnTo,
        }),
      ).toThrow(EbayConnectionCryptoError);
    }

    expect(() =>
      signEbayOAuthState({
        ...stateInput,
        state: "",
      }),
    ).toThrow(EbayConnectionCryptoError);
    expect(() =>
      signEbayOAuthState({
        ...stateInput,
        userId: "",
      }),
    ).toThrow(EbayConnectionCryptoError);
    expect(() =>
      signEbayOAuthState({
        ...stateInput,
        ttlSeconds: 0,
      }),
    ).toThrow(EbayConnectionCryptoError);
    expect(() =>
      signEbayOAuthState({
        ...stateInput,
        ttlSeconds: 3601,
      }),
    ).toThrow(EbayConnectionCryptoError);
    expect(() =>
      signEbayOAuthState({
        ...stateInput,
        clientSecret: "",
      }),
    ).toThrow(EbayConnectionCryptoError);
  });
});
