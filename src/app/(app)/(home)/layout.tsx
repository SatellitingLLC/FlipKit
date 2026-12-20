import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Home",
  description:
    "Your FlipKit resale desk: capture items, review AI-assisted analysis and pricing, and manage active listings.",
};

export default function HomeLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
