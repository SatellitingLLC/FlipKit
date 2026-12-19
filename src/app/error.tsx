"use client";

import { useEffect } from "react";
import Link from "next/link";
import { LogoMark } from "@/components/brand/logo";

export default function GlobalRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[flipkit] Route error:", error.message);
  }, [error]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10 text-ink">
      <div className="w-full max-w-md rounded-4xl border border-line bg-paper p-7 text-center shadow-soft sm:p-8">
        <LogoMark className="mx-auto size-12" />
        <h1 className="mt-5 font-display text-3xl leading-tight font-semibold">
          Something went sideways
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          FlipKit hit an unexpected error while opening this view. Your saved inventory is
          untouched. Try again, or return to your workspace.
        </p>
        {error.digest ? (
          <p className="mt-3 text-[11px] text-muted-soft">
            Reference: <span className="font-mono">{error.digest}</span>
          </p>
        ) : null}
        <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-11 cursor-pointer items-center justify-center rounded-full bg-forest px-5 text-sm font-semibold text-paper transition hover:bg-forest-deep"
          >
            Try again
          </button>
          <Link
            href="/"
            className="inline-flex h-11 items-center justify-center rounded-full border border-line bg-paper px-5 text-sm font-semibold text-ink transition hover:border-line-strong"
          >
            Back to home
          </Link>
        </div>
      </div>
    </main>
  );
}
