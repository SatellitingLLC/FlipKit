"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Camera,
  ChevronRight,
  House,
  PackageOpen,
  Settings2,
  Sparkles,
  Store,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Logo, LogoMark } from "@/components/brand/logo";
import { useFlipKit } from "@/components/providers/workspace-provider";
import { cn } from "@/lib/utils";

type NavItem = {
  href: "/" | "/inventory" | "/ebay" | "/settings";
  label: string;
  icon: LucideIcon;
};

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Home", icon: House },
  { href: "/inventory", label: "Inventory", icon: PackageOpen },
  { href: "/ebay", label: "eBay", icon: Store },
  { href: "/settings", label: "Settings", icon: Settings2 },
];

function isActivePath(pathname: string, href: NavItem["href"]): boolean {
  if (href === "/") return pathname === "/";
  if (href === "/inventory")
    return pathname.startsWith("/inventory") && pathname !== "/inventory/new";
  return pathname.startsWith(href);
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const { config } = useFlipKit();
  const isLocal = config.mode === "local";
  const demoProvider =
    isLocal ||
    config.providers.ai.demo ||
    config.providers.research.demo ||
    config.providers.marketplace.demo;

  return (
    <div className="min-h-dvh">
      <a
        href="#main-content"
        className="sr-only z-50 rounded-full bg-forest px-4 py-2 text-sm font-semibold text-paper focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="gradient-forest fixed inset-y-0 left-0 z-40 hidden w-[268px] flex-col overflow-hidden px-5 py-6 text-paper lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-20 size-56 rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-28 -right-8 size-28 rounded-full bg-lime/10 blur-2xl"
        />
        <Link href="/" className="relative px-1" aria-label="FlipKit home">
          <Logo inverted />
        </Link>

        <p className="relative mt-10 px-2 text-[10px] font-extrabold tracking-[0.22em] text-paper/40 uppercase">
          Resale desk
        </p>
        <nav className="relative mt-3 flex flex-col gap-1" aria-label="Primary">
          {NAV_ITEMS.slice(0, 3).map((item) => {
            const active = isActivePath(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative flex h-11 items-center gap-3 rounded-2xl px-3.5 text-sm font-semibold transition-colors",
                  active
                    ? "bg-white/[0.11] text-paper"
                    : "text-paper/65 hover:bg-white/[0.06] hover:text-paper",
                )}
              >
                <Icon
                  className={cn("size-[18px]", active ? "text-lime" : "text-paper/55")}
                />
                {item.label}
                {active ? (
                  <span
                    className="absolute right-3 size-1.5 rounded-full bg-tangerine"
                    aria-hidden="true"
                  />
                ) : null}
              </Link>
            );
          })}
        </nav>

        <Link
          href="/inventory/new"
          className={cn(
            "group relative mt-5 flex items-center gap-3 rounded-[22px] bg-tangerine p-3.5 text-ink shadow-[0_18px_34px_-18px_rgba(255,107,61,0.85)] transition hover:bg-tangerine-hover",
            pathname === "/inventory/new" &&
              "ring-2 ring-lime ring-offset-2 ring-offset-forest",
          )}
        >
          <span className="flex size-10 items-center justify-center rounded-2xl bg-white/20">
            <Camera className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm leading-tight font-bold">Capture an item</span>
            <span className="mt-0.5 block text-[11px] font-medium text-ink/90">
              Snap photos → draft listing
            </span>
          </span>
          <ChevronRight className="size-4 opacity-70 transition group-hover:translate-x-0.5" />
        </Link>

        <div className="relative mt-auto space-y-3">
          <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-paper">
                {isLocal ? "Local workspace" : "Connected workspace"}
              </span>
              <span
                className={cn(
                  "size-2 rounded-full",
                  isLocal
                    ? "bg-lime shadow-[0_0_0_4px_rgba(217,242,122,0.15)]"
                    : "bg-tangerine",
                )}
                aria-hidden="true"
              />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-paper/55">
              {isLocal
                ? "Inventory and photos stay in this browser on this device."
                : "Synced through Supabase with private per-user data."}
            </p>
            {demoProvider ? (
              <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-bold tracking-wide text-lime uppercase">
                <Sparkles className="size-3" />
                {isLocal ? "Demo providers" : "Some demo providers"}
              </span>
            ) : null}
          </div>
          <Link
            href="/settings"
            className={cn(
              "flex h-11 items-center gap-3 rounded-2xl px-3.5 text-sm font-semibold transition-colors",
              isActivePath(pathname, "/settings")
                ? "bg-white/[0.11] text-paper"
                : "text-paper/65 hover:bg-white/[0.06] hover:text-paper",
            )}
          >
            <Settings2
              className={cn(
                "size-[18px]",
                isActivePath(pathname, "/settings") ? "text-lime" : "text-paper/55",
              )}
            />
            Settings
          </Link>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="glass safe-top sticky top-0 z-30 border-b border-line/65 lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Link href="/" aria-label="FlipKit home" className="flex items-center">
            <Logo />
          </Link>
          <Link
            href="/settings"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold",
              isLocal
                ? "border-line bg-paper text-forest"
                : "border-forest/15 bg-sage text-forest",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                isLocal ? "bg-tangerine" : "bg-forest",
              )}
              aria-hidden="true"
            />
            {isLocal ? "Local · Demo" : "Connected"}
          </Link>
        </div>
      </header>

      <div className="lg:pl-[268px]">
        <main id="main-content" className="min-h-dvh pb-28 lg:pb-0">
          {children}
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav
        aria-label="Mobile primary"
        className="glass safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-line/70 lg:hidden"
      >
        <div className="mx-auto grid h-[62px] max-w-xl grid-cols-5 items-center px-2">
          {NAV_ITEMS.slice(0, 2).map((item) => {
            const active = isActivePath(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-1 text-[10px] font-bold tracking-wide transition-colors",
                  active ? "text-forest" : "text-muted",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-11 items-center justify-center rounded-full transition-colors",
                    active && "bg-sage",
                  )}
                >
                  <Icon className="size-[19px]" />
                </span>
                {item.label}
              </Link>
            );
          })}

          <Link
            href="/inventory/new"
            aria-label="Capture an item"
            aria-current={pathname === "/inventory/new" ? "page" : undefined}
            className="flex h-full flex-col items-center justify-end gap-1 pb-2 text-[10px] font-bold tracking-wide text-forest"
          >
            <span className="flex size-13 -translate-y-3 items-center justify-center rounded-full bg-tangerine text-ink shadow-[0_14px_26px_-10px_rgba(255,107,61,0.85)] ring-4 ring-canvas transition hover:bg-tangerine-hover active:scale-95">
              <Camera className="size-[22px]" />
            </span>
            Capture
          </Link>

          {NAV_ITEMS.slice(2).map((item) => {
            const active = isActivePath(pathname, item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-1 text-[10px] font-bold tracking-wide transition-colors",
                  active ? "text-forest" : "text-muted",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-11 items-center justify-center rounded-full transition-colors",
                    active && "bg-sage",
                  )}
                >
                  <Icon className="size-[19px]" />
                </span>
                {item.label}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export function AppShellFallback() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas">
      <div className="flex flex-col items-center gap-3">
        <LogoMark className="size-11" />
        <span className="text-xs font-bold tracking-[0.18em] text-muted uppercase">
          Loading workspace
        </span>
      </div>
    </div>
  );
}
