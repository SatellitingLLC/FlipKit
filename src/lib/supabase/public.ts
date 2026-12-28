import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "@/lib/config/server";
import { ProviderNotConfiguredError } from "@/lib/errors";

function requirePublicSupabaseConfig(): { url: string; anonKey: string } {
  const config = getSupabaseConfig();
  if (!config) {
    throw new ProviderNotConfiguredError(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY on the server.",
    );
  }
  return config;
}

let cached: { url: string; anonKey: string; client: SupabaseClient } | null = null;

/**
 * Server-only Supabase client for unauthenticated public share reads. Uses the
 * public publishable key (never the service-role/secret key) so anon RPC and
 * storage RLS policies remain enforced.
 */
export function getPublicSupabaseClient(): SupabaseClient {
  const config = requirePublicSupabaseConfig();
  if (cached && cached.url === config.url && cached.anonKey === config.anonKey) {
    return cached.client;
  }
  const client = createClient(config.url, config.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  cached = { url: config.url, anonKey: config.anonKey, client };
  return client;
}
