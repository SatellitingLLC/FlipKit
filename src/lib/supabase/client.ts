import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

let cached: { url: string; client: SupabaseClient } | null = null;

export function createFlipKitBrowserClient(url: string, anonKey: string): SupabaseClient {
  if (typeof window === "undefined") {
    // SSR fallback (should not be used for authenticated browser flows).
    return createBrowserClient(url, anonKey);
  }
  if (cached && cached.url === url) return cached.client;
  const client = createBrowserClient(url, anonKey);
  cached = { url, client };
  return client;
}
