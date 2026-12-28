import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AppError, RateLimitError } from "@/lib/errors";

export type RateLimitPolicy = {
  bucket: string;
  limit: number;
  windowSeconds: number;
};

/** Per-user limits for paid/external-call routes (enforced atomically in Postgres). */
export const RATE_LIMITS = {
  aiAnalyze: { bucket: "ai_analyze", limit: 20, windowSeconds: 60 * 60 },
  captureProcess: { bucket: "capture_process", limit: 20, windowSeconds: 60 * 60 },
  listingsGenerate: { bucket: "listings_generate", limit: 30, windowSeconds: 60 * 60 },
  research: { bucket: "research", limit: 60, windowSeconds: 60 * 60 },
  imageEnhance: { bucket: "image_enhance", limit: 40, windowSeconds: 60 * 60 },
} as const satisfies Record<string, RateLimitPolicy>;

type ConsumeRow = {
  allowed?: unknown;
  retry_after_seconds?: unknown;
  remaining?: unknown;
};

/**
 * Calls the security-definer `consume_api_rate_limit` RPC (migration 0002),
 * which atomically increments the caller's per-bucket window counter. Fails
 * closed when rate limiting cannot be verified.
 */
export async function enforceUserRateLimit(
  supabase: SupabaseClient,
  policy: RateLimitPolicy,
): Promise<void> {
  const { data, error } = await supabase.rpc("consume_api_rate_limit", {
    p_bucket: policy.bucket,
    p_limit: policy.limit,
    p_window_seconds: policy.windowSeconds,
  });
  if (error) {
    throw new AppError(
      "Rate limiting is unavailable right now. Please try again shortly.",
      { code: "RATE_LIMIT_UNAVAILABLE", status: 503, cause: error },
    );
  }
  const row = (Array.isArray(data) ? data[0] : data) as ConsumeRow | null;
  if (!row || typeof row.allowed !== "boolean") {
    throw new AppError(
      "Rate limiting is unavailable right now. Please try again shortly.",
      { code: "RATE_LIMIT_UNAVAILABLE", status: 503 },
    );
  }
  if (!row.allowed) {
    const retryAfter = Number(row.retry_after_seconds);
    throw new RateLimitError(
      Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : policy.windowSeconds,
    );
  }
}
