export type EbayCallbackParams = Record<string, string | string[] | undefined>;

export type EbayCallbackOutcome =
  | { kind: "code"; code: string; state: string | null }
  | { kind: "declined" }
  | { kind: "error"; error: string }
  | { kind: "missing" };

const MAX_CODE_LENGTH = 4096;
const MAX_STATE_LENGTH = 512;
const MAX_ERROR_LENGTH = 64;

function firstValue(value: string | string[] | undefined): string | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  const trimmed = candidate?.trim();
  return trimmed ? trimmed : null;
}

export function parseEbayCallbackParams(params: EbayCallbackParams): EbayCallbackOutcome {
  const code = firstValue(params.code);
  if (code) {
    return {
      kind: "code",
      code: code.slice(0, MAX_CODE_LENGTH),
      state: firstValue(params.state)?.slice(0, MAX_STATE_LENGTH) ?? null,
    };
  }

  const error = firstValue(params.error);
  if (error?.toLowerCase() === "access_denied") return { kind: "declined" };
  if (error) {
    const safeError =
      error.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, MAX_ERROR_LENGTH) || "unknown_error";
    return { kind: "error", error: safeError };
  }
  return { kind: "missing" };
}
