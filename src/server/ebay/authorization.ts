import "server-only";
import { getAuthorizedEbaySellerUserIds } from "@/lib/config/server";
import { ForbiddenError, ProviderNotConfiguredError } from "@/lib/errors";

/**
 * Live eBay routes use the deployment-wide seller refresh token. Only explicitly
 * allowlisted seller owner accounts (Supabase user IDs) may use that token.
 */
export function assertAuthorizedEbaySeller(user: { id: string }): void {
  const allowed = getAuthorizedEbaySellerUserIds();
  if (allowed.length === 0) {
    throw new ProviderNotConfiguredError(
      "Live eBay selling is not configured for any user. Set EBAY_SELLER_USER_IDS on the server to the Supabase user ID(s) that own the connected eBay seller account.",
    );
  }
  if (!allowed.includes(user.id)) {
    throw new ForbiddenError(
      "This eBay seller account is restricted to its configured owner.",
    );
  }
}
