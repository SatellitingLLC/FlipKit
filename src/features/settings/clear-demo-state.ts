/**
 * Clears the user's browser-scoped demo eBay state on sign-out or account erasure.
 * The Marketplace audit branch exports `clearDemoEbayStateForUser`; this guarded
 * dynamic import is a no-op until that branch is integrated with WorkspaceProvider.
 */
export function clearDemoEbayStateForUser(userId: string): void {
  void import("@/features/ebay/demo-gateway")
    .then((module) => {
      const clear = (
        module as unknown as { clearDemoEbayStateForUser?: (id: string) => void }
      ).clearDemoEbayStateForUser;
      if (typeof clear === "function") clear(userId);
    })
    .catch(() => {
      // Demo cleanup is best-effort and must never block sign-out or erasure.
    });
}
