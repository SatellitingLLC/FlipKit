import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Capture an item",
  description:
    "Add photos and an optional note, then let FlipKit prepare analysis, pricing, shipping, and a listing draft.",
};

export default function CaptureLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
