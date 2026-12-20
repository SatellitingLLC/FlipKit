import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Inventory",
  description:
    "Search, filter, and manage your resale inventory, pricing research, and listing drafts.",
};

export default function InventoryLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
