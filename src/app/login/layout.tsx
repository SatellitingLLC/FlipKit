import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Sign in or create your FlipKit account to access your private inventory.",
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
