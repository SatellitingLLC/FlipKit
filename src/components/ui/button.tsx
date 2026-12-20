import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-[background-color,color,border-color,box-shadow,transform] duration-200 select-none active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "bg-forest text-paper shadow-sm hover:bg-forest-deep",
        accent:
          "bg-tangerine text-ink shadow-[0_12px_26px_-14px_rgba(255,107,61,0.9)] hover:bg-tangerine-hover",
        secondary:
          "border border-control bg-paper text-ink hover:border-ink hover:bg-white",
        outline: "border border-control bg-transparent text-ink hover:bg-paper",
        ghost: "text-ink hover:bg-ink/[0.06]",
        subtle: "bg-sage text-forest hover:bg-sage/75",
        danger: "bg-danger text-white hover:bg-danger/90",
        dangerGhost: "text-danger hover:bg-danger-soft",
        dark: "border border-white/40 bg-white/10 text-paper backdrop-blur-sm hover:bg-white/15",
        link: "h-auto rounded-md px-0 text-forest underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-9 gap-1.5 px-4 text-[13px]",
        default: "h-11 px-5 text-sm",
        lg: "h-12 px-6 text-[15px]",
        icon: "size-11",
        iconSm: "size-9",
        none: "",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    loading?: boolean;
  };

export function Button({
  className,
  variant,
  size,
  asChild = false,
  loading = false,
  disabled,
  children,
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size, className }));
  if (asChild) {
    return (
      <Slot className={classes} aria-busy={loading || undefined} {...props}>
        {children}
      </Slot>
    );
  }
  return (
    <button
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export { buttonVariants };
