import type { Metadata } from "next";
import { EbayWorkspace } from "@/features/ebay/components/ebay-workspace";

export const metadata: Metadata = {
  title: "eBay listings",
  description:
    "View every active eBay listing, generate AI listing refresh drafts with FlipKit's formula, and apply edits, revisions, or end listings.",
};

export default function EbayPage() {
  return <EbayWorkspace />;
}
