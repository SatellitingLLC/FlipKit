import type { ReactNode } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Info,
  ShieldAlert,
} from "lucide-react";
import { cn } from "@/lib/utils";

type NoticeTone = "demo" | "info" | "success" | "warning" | "danger";

const toneStyles: Record<
  NoticeTone,
  { wrapper: string; icon: string; Icon: typeof Info }
> = {
  demo: {
    wrapper: "border-warning/20 bg-warning-soft/75 text-[#6b470f]",
    icon: "bg-warning/15 text-warning",
    Icon: FlaskConical,
  },
  info: {
    wrapper: "border-info/15 bg-sky/80 text-[#244557]",
    icon: "bg-info/10 text-info",
    Icon: Info,
  },
  success: {
    wrapper: "border-success/20 bg-success-soft/80 text-[#1d5a3e]",
    icon: "bg-success/15 text-success",
    Icon: CheckCircle2,
  },
  warning: {
    wrapper: "border-warning/25 bg-warning-soft/80 text-[#6b470f]",
    icon: "bg-warning/15 text-warning",
    Icon: AlertTriangle,
  },
  danger: {
    wrapper: "border-danger/20 bg-danger-soft/80 text-[#7e2d1f]",
    icon: "bg-danger/15 text-danger",
    Icon: ShieldAlert,
  },
};

export function Notice({
  tone = "info",
  title,
  children,
  action,
  className,
  compact = false,
  role,
}: {
  tone?: NoticeTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  compact?: boolean;
  role?: "alert" | "status" | "none";
}) {
  const styles = toneStyles[tone];
  const Icon = styles.Icon;
  const resolvedRole =
    role ?? (tone === "danger" || tone === "warning" ? "alert" : "status");
  return (
    <div
      className={cn(
        "flex flex-col gap-3 rounded-2xl border sm:flex-row sm:items-start",
        compact ? "p-3" : "p-3.5 sm:p-4",
        styles.wrapper,
        className,
      )}
      role={resolvedRole === "none" ? undefined : resolvedRole}
      aria-live={
        resolvedRole === "alert"
          ? "assertive"
          : resolvedRole === "status"
            ? "polite"
            : undefined
      }
    >
      <span
        className={cn(
          "flex shrink-0 items-center justify-center rounded-xl",
          compact ? "size-7" : "size-8",
          styles.icon,
        )}
      >
        <Icon className={compact ? "size-3.5" : "size-4"} />
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-relaxed">
        {title ? <p className="font-bold">{title}</p> : null}
        {children ? (
          <div className={cn(title && "mt-0.5", "opacity-90")}>{children}</div>
        ) : null}
      </div>
      {action ? <div className="shrink-0 self-start">{action}</div> : null}
    </div>
  );
}

export function DemoNotice({
  title = "Demo output",
  children,
  className,
  compact,
}: {
  title?: string;
  children?: ReactNode;
  className?: string;
  compact?: boolean;
}) {
  return (
    <Notice tone="demo" title={title} className={className} compact={compact}>
      {children}
    </Notice>
  );
}
