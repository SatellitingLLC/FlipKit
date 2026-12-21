import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { parseEbayCallbackParams, type EbayCallbackOutcome } from "./callback-params";

export const metadata: Metadata = {
  title: "eBay sandbox authorization",
  description:
    "Complete eBay sandbox authorization and copy the short-lived code for FlipKit setup.",
};

function outcomeCopy(outcome: EbayCallbackOutcome): {
  tone: "green" | "amber";
  badge: string;
  title: string;
  description: string;
} {
  switch (outcome.kind) {
    case "code":
      return {
        tone: "green",
        badge: "Authorization received",
        title: "Copy this eBay code",
        description:
          "eBay authorized the sandbox request. Copy the short-lived code below and use it to finish the one-time refresh-token setup. Do not share this code.",
      };
    case "declined":
      return {
        tone: "amber",
        badge: "Access declined",
        title: "eBay authorization was declined",
        description:
          "The eBay account did not grant access. Start the sandbox sign-in again and choose Agree to authorize FlipKit.",
      };
    case "error":
      return {
        tone: "amber",
        badge: "Authorization error",
        title: "eBay authorization did not complete",
        description: `eBay returned an authorization error (${outcome.error}). Start the sandbox sign-in again to retry.`,
      };
    default:
      return {
        tone: "amber",
        badge: "No code provided",
        title: "Nothing to copy yet",
        description:
          "Open the eBay sandbox sign-in link again and approve access to return here with an authorization code.",
      };
  }
}

export default async function EbayCallbackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const outcome = parseEbayCallbackParams(await searchParams);
  const copy = outcomeCopy(outcome);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-5 py-10 text-ink">
      <Card className="w-full max-w-2xl p-6 sm:p-8">
        <Badge tone={copy.tone}>{copy.badge}</Badge>
        <h1 className="mt-3 font-display text-3xl leading-tight font-semibold">
          {copy.title}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">{copy.description}</p>

        {outcome.kind === "code" ? (
          <>
            <pre
              data-testid="ebay-authorization-code"
              className="mt-5 max-h-64 overflow-auto rounded-2xl bg-forest p-4 text-xs leading-relaxed break-all whitespace-pre-wrap text-paper select-all"
            >
              {outcome.code}
            </pre>
            {outcome.state ? (
              <p className="mt-2 text-xs leading-relaxed break-all text-muted">
                State: <code className="select-all">{outcome.state}</code>
              </p>
            ) : null}
            <p className="mt-3 text-xs leading-relaxed text-muted">
              Keep this code private. It expires quickly and can be exchanged only with
              the sandbox App ID and Cert ID.
            </p>
          </>
        ) : null}

        <Button asChild variant="secondary" className="mt-5">
          <Link href="/">
            <ArrowLeft className="size-4" /> Back to FlipKit
          </Link>
        </Button>
      </Card>
    </main>
  );
}
