import { cn } from "@/lib/utils";

export function LogoMark({
  className,
  inverted = false,
}: {
  className?: string;
  inverted?: boolean;
}) {
  return (
    <span
      className={cn(
        "relative inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[14px] shadow-sm",
        inverted ? "bg-lime text-forest" : "bg-forest text-paper",
        className,
      )}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" fill="none" className="size-6">
        {/* Two opposing flip arrows */}
        <path
          d="M5 11.5h17.5m0 0-4.5-4.5m4.5 4.5L18 16"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M27 20.5H9.5m0 0 4.5 4.5M9.5 20.5 14 16"
          stroke="var(--color-tangerine)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="23.5" cy="8" r="2.2" fill="var(--color-tangerine)" />
      </svg>
    </span>
  );
}

export function Logo({
  className,
  inverted = false,
  compact = false,
}: {
  className?: string;
  inverted?: boolean;
  compact?: boolean;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark inverted={inverted} />
      {!compact ? (
        <span
          className={cn(
            "font-display text-[26px] leading-none font-semibold tracking-[-0.035em]",
            inverted ? "text-paper" : "text-ink",
          )}
        >
          FlipKit
          <span className="text-tangerine">.</span>
        </span>
      ) : null}
    </span>
  );
}
