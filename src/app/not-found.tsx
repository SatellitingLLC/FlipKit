import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import { LogoMark } from "@/components/brand/logo";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10 text-ink">
      <div className="w-full max-w-md rounded-4xl border border-line bg-paper p-7 text-center shadow-soft sm:p-8">
        <LogoMark className="mx-auto size-12" />
        <span className="mt-5 inline-flex items-center gap-1.5 rounded-full bg-butter px-3 py-1 text-[11px] font-extrabold tracking-wide text-warning uppercase">
          <Compass className="size-3.5" /> 404 · Lost in the vault
        </span>
        <h1 className="mt-3 font-display text-3xl leading-tight font-semibold">
          This page isn&apos;t on the shelf
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          The link may be outdated or the page may have moved. Your inventory is safe and
          sound.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-full bg-forest px-5 text-sm font-semibold text-paper transition hover:bg-forest-deep"
        >
          <ArrowLeft className="size-4" /> Back to FlipKit
        </Link>
      </div>
    </main>
  );
}
