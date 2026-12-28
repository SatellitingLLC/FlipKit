"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Check, Copy, ExternalLink, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  PUBLIC_SHARE_PHOTO_LIMITS,
  publicSharePlatforms,
  type PublicSharePlatform,
} from "@/features/public-share/limits";
import { cn } from "@/lib/utils";

const PLATFORM_LABELS: Record<PublicSharePlatform, string> = {
  ebay: "eBay",
  facebook: "Facebook",
};

export function publicSharePath(token: string, platform: PublicSharePlatform): string {
  return `/api/public/share/${encodeURIComponent(token)}/${platform}`;
}

const noopSubscribe = () => {};
const subscribeToOrigin = () => noopSubscribe;

function getBrowserOrigin() {
  return window.location.origin;
}

function getServerOrigin() {
  return "";
}

export function PublicShareLinks({
  token,
  className,
}: {
  token: string;
  className?: string;
}) {
  // Resolve the browser origin after hydration while keeping SSR markup stable.
  const origin = useSyncExternalStore(
    subscribeToOrigin,
    getBrowserOrigin,
    getServerOrigin,
  );
  const [copied, setCopied] = useState<PublicSharePlatform | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2200);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copyLink(platform: PublicSharePlatform, url: string) {
    setCopyError(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard is not available.");
      }
      await navigator.clipboard.writeText(url);
      setCopied(platform);
    } catch {
      setCopied(null);
      setCopyError("Could not copy automatically. Select the link and copy it manually.");
    }
  }

  if (!token) return null;

  const base = origin.replace(/\/+$/, "");

  return (
    <Card className={cn("p-5", className)} data-testid="public-share-links">
      <div className="flex items-start gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-sage text-forest">
          <Link2 className="size-4" aria-hidden="true" />
        </span>
        <div>
          <p className="text-[10px] font-extrabold tracking-[0.16em] text-muted uppercase">
            Public share
          </p>
          <h2 className="mt-0.5 text-[15px] font-bold text-ink">AI / LLM links</h2>
        </div>
      </div>
      <p className="mt-2.5 text-xs leading-relaxed text-muted">
        Public links for finished items, for AI assistants or LLMs. Anyone with a link can
        view this item, and the links update automatically as item edits save.
      </p>

      <ul className="mt-4 space-y-3">
        {publicSharePlatforms.map((platform) => {
          const label = PLATFORM_LABELS[platform];
          const path = publicSharePath(token, platform);
          const url = base ? `${base}${path}` : path;
          const photoLimit = PUBLIC_SHARE_PHOTO_LIMITS[platform];
          const isCopied = copied === platform;
          return (
            <li
              key={platform}
              className="rounded-2xl border border-line/80 bg-canvas/45 p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13px] font-bold text-ink">
                  {label}{" "}
                  <span className="font-semibold text-muted">
                    ({photoLimit} photos max)
                  </span>
                </p>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer noopener"
                  aria-label={`Open ${label} public link in a new tab`}
                  className="inline-flex items-center gap-1 rounded-md text-[11px] font-bold text-forest transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
                >
                  Open
                  <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              </div>
              <div className="mt-2 flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={url}
                  onFocus={(event) => event.currentTarget.select()}
                  onClick={(event) => event.currentTarget.select()}
                  aria-label={`${label} public link URL`}
                  spellCheck={false}
                  data-testid={`public-share-url-${platform}`}
                  className="min-w-0 flex-1 rounded-xl border border-line bg-white px-2.5 py-2 text-[11px] leading-snug text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="shrink-0 px-3"
                  onClick={() => void copyLink(platform, url)}
                  aria-label={
                    isCopied ? `${label} public link copied` : `Copy ${label} public link`
                  }
                  data-testid={`copy-public-share-${platform}`}
                >
                  {isCopied ? (
                    <>
                      <Check className="size-3.5" aria-hidden="true" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5" aria-hidden="true" /> Copy
                    </>
                  )}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>

      <p role="status" aria-live="polite" className="sr-only">
        {copied ? `${PLATFORM_LABELS[copied]} public link copied to clipboard.` : ""}
      </p>
      {copyError ? (
        <p role="alert" className="mt-3 text-xs font-semibold text-danger">
          {copyError}
        </p>
      ) : null}
    </Card>
  );
}
