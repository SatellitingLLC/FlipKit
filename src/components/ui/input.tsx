"use client";

import * as React from "react";
import * as LabelPrimitive from "@radix-ui/react-label";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

const fieldBase =
  "w-full rounded-2xl border border-control bg-white px-4 text-base text-ink shadow-[inset_0_1px_2px_rgb(22_35_29/0.03)] transition-[border-color,box-shadow] placeholder:text-muted-soft focus:border-forest focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest disabled:cursor-not-allowed disabled:bg-canvas disabled:opacity-70 sm:text-sm";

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
  const generatedId = React.useId();
  const controlId = htmlFor ?? generatedId;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const describedBy =
    [error ? errorId : null, hint ? hintId : null].filter(Boolean).join(" ") || undefined;

  let control = children;
  if (React.isValidElement<Record<string, unknown>>(children)) {
    const childProps = children.props;
    const existingDescribedBy =
      typeof childProps["aria-describedby"] === "string"
        ? childProps["aria-describedby"]
        : undefined;
    control = React.cloneElement(children, {
      id: (childProps.id as string | undefined) ?? controlId,
      "aria-invalid": error ? true : childProps["aria-invalid"],
      "aria-describedby":
        [describedBy, existingDescribedBy].filter(Boolean).join(" ") || undefined,
    });
  }

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <Label htmlFor={controlId}>{label}</Label>
      {control}
      {error ? (
        <p id={errorId} className="text-xs font-medium text-danger" role="alert">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="text-xs leading-relaxed text-muted">
          {hint}
        </p>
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
        "flex h-12 items-center rounded-2xl border border-control bg-white shadow-[inset_0_1px_2px_rgb(22_35_29/0.03)] transition-[border-color,box-shadow] focus-within:border-forest has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-forest",
        className,
      )}
    >
      {prefix ? (
        <span className="pl-4 text-sm font-semibold text-muted">{prefix}</span>
      ) : null}
      <input
        className={cn(
          "h-full min-w-0 flex-1 rounded-xl bg-transparent px-3 text-base font-semibold text-ink placeholder:font-normal placeholder:text-muted-soft focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-forest sm:text-sm",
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
