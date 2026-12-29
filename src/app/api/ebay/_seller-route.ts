import "server-only";
import type { EbayConfig } from "@/lib/config/server";
import { AppError } from "@/lib/errors";
import { requireServerUser } from "@/lib/supabase/server";
import {
  markEbayReconnectRequiredIfNeeded,
  resolveEbaySellerConfigForUser,
} from "@/server/providers";

type EbaySellerAuthContext = Awaited<ReturnType<typeof requireServerUser>>;

export async function resolveEbaySellerContext(): Promise<
  EbaySellerAuthContext & { config: EbayConfig }
> {
  const auth = await requireServerUser();
  const { config } = await resolveEbaySellerConfigForUser(auth.supabase, auth.user);
  return { ...auth, config };
}

export async function withEbayReconnectMarking<T>(
  { supabase, user }: EbaySellerAuthContext,
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    await markEbayReconnectRequiredIfNeeded(supabase, user, error);
    throw error;
  }
}

export function normalizeListingId(raw: string): string {
  const id = raw.trim();
  if (!/^\d{8,20}$/.test(id)) {
    throw new AppError("Invalid eBay listing ID.", {
      code: "EBAY_LISTING_ID_INVALID",
      status: 400,
    });
  }
  return id;
}
