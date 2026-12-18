import * as React from "react";
import * as LabelPrimitive from "@radix-ui/react-label";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

const fieldBase =
  "w-full rounded-2xl border border-line bg-white px-4 text-base text-ink shadow-[inset_0_1px_2px_rgb(22_35_29/0.03)] transition-[border-color,box-shadow] placeholder:text-muted-soft focus:border-forest focus:ring-4 focus:ring-forest/10 focus:outline-none disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-70 sm:text-sm";

export function Input({
  className,
  type = "text",
  ...props
}: React.ComponentProps<"input">) {
  return (
    <input type={type} className={cn(fieldBase, "h-12 py-2", className)} {...props} />
  );
}

export function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      className={cn(fieldBase, "min-h-28 resize-y py-3 leading-relaxed", className)}
      {...props}
    />
  );
}

export function Label({
  className,
  ...props
}: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      className={cn("text-[13px] leading-none font-bold text-ink", className)}
      {...props}
    />
  );
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
      {error ? (
        <p className="text-xs font-medium text-danger" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs leading-relaxed text-muted">{hint}</p>
      ) : null}
    </div>
  );
}

export function Select({
  className,
  wrapperClassName,
  children,
  ...props
}: React.ComponentProps<"select"> & { wrapperClassName?: string }) {
  return (
    <div className={cn("relative", wrapperClassName)}>
      <select
        className={cn(
          fieldBase,
          "h-12 cursor-pointer appearance-none py-2 pr-10",
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown
        className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted"
        aria-hidden="true"
      />
    </div>
  );
}

export function InputAffix({
  prefix,
  suffix,
  className,
  inputClassName,
  ...props
}: React.ComponentProps<"input"> & {
  prefix?: string;
  suffix?: string;
  inputClassName?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-12 items-center rounded-2xl border border-line bg-white shadow-[inset_0_1px_2px_rgb(22_35_29/0.03)] transition-[border-color,box-shadow] focus-within:border-forest focus-within:ring-4 focus-within:ring-forest/10",
        className,
      )}
    >
      {prefix ? (
        <span className="pl-4 text-sm font-semibold text-muted">{prefix}</span>
      ) : null}
      <input
        className={cn(
          "h-full min-w-0 flex-1 bg-transparent px-3 text-base font-semibold text-ink placeholder:font-normal placeholder:text-muted-soft focus:outline-none sm:text-sm",
          inputClassName,
        )}
        {...props}
      />
      {suffix ? (
        <span className="pr-4 text-xs font-semibold text-muted">{suffix}</span>
      ) : null}
    </div>
  );
}
