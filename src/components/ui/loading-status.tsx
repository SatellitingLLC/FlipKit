import { cn } from "@/lib/utils";

/** Visually hidden polite live region for loading and background states. */
export function LoadingStatus({
  label,
  className,
}: {
  label: string;
  className?: string;
}) {
  return (
    <p
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn("sr-only", className)}
    >
      {label}
    </p>
  );
}
