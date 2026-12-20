import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseServiceRoleConfigStatus } from "@/lib/config/server";
import { ProviderNotConfiguredError } from "@/lib/errors";

/**
 * Server-only Supabase admin client for auth user deletion. Uses the
 * server-only service-role key after validating it is not a public key.
 * Never import this module from client components or expose its key via config.
 */
export function createSupabaseAdminClient(): SupabaseClient {
  const status = getSupabaseServiceRoleConfigStatus();
  if (!status.config) {
    throw new ProviderNotConfiguredError(
      status.error ?? "Supabase service-role credentials are not configured.",
    );
  }
  return createClient(status.config.url, status.config.serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
