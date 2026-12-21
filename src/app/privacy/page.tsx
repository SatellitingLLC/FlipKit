import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Privacy policy",
  description:
    "How FlipKit stores account, inventory, photo, and listing data and which third-party providers process it.",
};

export default function PrivacyPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-5 py-10 text-ink">
      <Card className="w-full max-w-3xl p-6 sm:p-8">
        <Badge tone="neutral">FlipKit</Badge>
        <h1 className="mt-3 font-display text-3xl leading-tight font-semibold">
          Privacy policy
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          FlipKit is an inventory and listing workspace operated by Satelliting LLC. This
          policy describes the data FlipKit handles and how it is used.
        </p>

        <div className="mt-6 space-y-5 text-sm leading-relaxed text-ink">
          <section>
            <h2 className="text-base font-bold">Data FlipKit stores</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted">
              <li>Account email and session data handled by Supabase Auth.</li>
              <li>
                Inventory items, settings, photo metadata, and photos stored in the
                private Supabase database and storage bucket.
              </li>
              <li>
                Rate-limit counters and security audit records used to protect the app.
              </li>
            </ul>
          </section>

          <section>
            <h2 className="text-base font-bold">How data is used</h2>
            <p className="mt-2 text-muted">
              FlipKit uses this data to sign you in, keep your workspace private, run AI
              analysis and listing-draft generation, estimate pricing and shipping, and
              research or manage eBay listings when you ask it to.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold">Third-party services</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-muted">
              <li>
                Supabase provides authentication, Postgres storage, and private photo
                storage.
              </li>
              <li>
                OpenCode Console processes item hints, listing fields, and compressed
                photo data to generate analysis and listing drafts.
              </li>
              <li>
                eBay APIs receive the listing data and signed photo URLs needed for
                research, listing management, and publishing that you request.
              </li>
            </ul>
            <p className="mt-2 text-muted">
              FlipKit does not include analytics or advertising services.
            </p>
          </section>

          <section>
            <h2 className="text-base font-bold">Access, export, and deletion</h2>
            <p className="mt-2 text-muted">
              User data is scoped to your account with row-level security. You can export
              your account data from the app and permanently erase your account and stored
              data using the account controls in Settings.
            </p>
          </section>
        </div>

        <Button asChild variant="secondary" className="mt-6">
          <Link href="/">
            <ArrowLeft className="size-4" /> Back to FlipKit
          </Link>
        </Button>
      </Card>
    </main>
  );
}
