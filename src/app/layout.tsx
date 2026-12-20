import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/manrope";
import "@fontsource-variable/fraunces";
import "./globals.css";
import { RuntimeProvider } from "@/components/providers/runtime-provider";

export const metadata: Metadata = {
  title: {
    default: "FlipKit — AI-assisted resale inventory & listing studio",
    template: "%s · FlipKit",
  },
  description:
    "Turn photos of resale inventory into researched, professional, marketplace-ready listings. Mobile-first capture, condition analysis, pricing, shipping, and listing drafts.",
  applicationName: "FlipKit",
  authors: [{ name: "Satelliting LLC" }],
  creator: "Satelliting LLC",
  keywords: ["resale", "inventory", "eBay", "listing", "AI", "flipping", "marketplace"],
  openGraph: {
    title: "FlipKit — From camera roll to listed.",
    description:
      "Mobile-first AI-assisted inventory and listing preparation for independent resellers.",
    type: "website",
    siteName: "FlipKit",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0c2820",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <RuntimeProvider>{children}</RuntimeProvider>
      </body>
    </html>
  );
}
