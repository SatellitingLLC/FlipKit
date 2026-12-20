import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] leading-none font-bold tracking-[0.02em] whitespace-nowrap [&_svg]:size-3",
  {
    variants: {
      tone: {
        neutral: "border-line bg-canvas text-muted",
        green: "border-transparent bg-success-soft text-success",
        amber: "border-transparent bg-warning-soft text-warning",
        orange: "border-transparent bg-tangerine-soft text-tangerine-deep",
        violet: "border-transparent bg-lilac text-[#58458f]",
        blue: "border-transparent bg-info-soft text-info",
        slate: "border-transparent bg-ink/[0.06] text-muted",
        lime: "border-transparent bg-lime/80 text-forest",
        danger: "border-transparent bg-danger-soft text-danger",
        outline: "border-line-strong bg-transparent text-ink",
        dark: "border-white/15 bg-white/10 text-paper",
      },
      size: {
        default: "px-2.5 py-1 text-[11px]",
        lg: "px-3 py-1.5 text-xs",
      },
    },
    defaultVariants: {
      tone: "neutral",
      size: "default",
    },
  },
);

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export function Badge({
  className,
  tone,
  size,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone, size }), className)} {...props} />;
}

export { badgeVariants };
