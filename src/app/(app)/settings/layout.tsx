import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Settings",
  description:
    "Manage your seller profile, connected services, integrations, and account data.",
};

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
