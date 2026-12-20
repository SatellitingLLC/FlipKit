import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Item details",
  description:
    "Review an inventory item's photos, condition, research, pricing, shipping plan, and listing draft.",
};

export default function ItemLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
