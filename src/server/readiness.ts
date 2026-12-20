import "server-only";
import { getSupabaseConfigStatus } from "@/lib/config/server";

const READINESS_TIMEOUT_MS = 2500;

export type ReadinessResult = {
  status: "ready" | "degraded";
  httpStatus: 200 | 503;
  checks: {
    supabase: {
      ok: boolean;
      configured: boolean;
      latencyMs: number | null;
      detail: string;
    };
  };
  timestamp: string;
};

/** Short-timeout readiness probe for Supabase Auth/PostgREST gateway. Never returns secrets or URLs. */
export async function checkReadiness(
  fetchImpl: typeof fetch = fetch,
): Promise<ReadinessResult> {
  const configStatus = getSupabaseConfigStatus();
  const timestamp = new Date().toISOString();
  if (!configStatus.config) {
    return {
      status: "degraded",
      httpStatus: 503,
      checks: {
        supabase: {
          ok: false,
          configured: false,
          latencyMs: null,
          detail: "Supabase is not configured or its public key was rejected.",
        },
      },
      timestamp,
    };
  }

  const started = Date.now();
  try {
    const response = await fetchImpl(`${configStatus.config.url}/auth/v1/health`, {
      method: "GET",
      headers: {
        apikey: configStatus.config.anonKey,
        Authorization: `Bearer ${configStatus.config.anonKey}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(READINESS_TIMEOUT_MS),
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        status: "degraded",
        httpStatus: 503,
        checks: {
          supabase: {
            ok: false,
            configured: true,
            latencyMs,
            detail: "Supabase health check returned an unexpected status.",
          },
        },
        timestamp,
      };
    }
    return {
      status: "ready",
      httpStatus: 200,
      checks: {
        supabase: { ok: true, configured: true, latencyMs, detail: "Reachable." },
      },
      timestamp,
    };
  } catch {
    return {
      status: "degraded",
      httpStatus: 503,
      checks: {
        supabase: {
          ok: false,
          configured: true,
          latencyMs: Date.now() - started,
          detail: "Supabase health check failed or timed out.",
        },
      },
      timestamp,
    };
  }
}
