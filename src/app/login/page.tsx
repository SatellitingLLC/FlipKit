"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  Mail,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Logo } from "@/components/brand/logo";
import { useRuntime } from "@/components/providers/runtime-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { resolveLoginNextPath } from "./login-redirect";

function readNextPath(): string {
  if (typeof window === "undefined") return "/";
  const value = new URLSearchParams(window.location.search).get("next");
  return resolveLoginNextPath(value, window.location.origin);
}

export default function LoginPage() {
  const router = useRouter();
  const { config, supabase } = useRuntime();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [urlError] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const code = new URLSearchParams(window.location.search).get("error");
    if (code === "config")
      return "Supabase environment variables are missing on the server.";
    if (code === "auth" || code === "missing_code") {
      return "That sign-in link could not be verified. Request a new one or sign in with your password.";
    }
    return null;
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setInfo(null);
    if (!supabase) {
      setError("Authentication is not configured.");
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    setSubmitting(true);
    try {
      if (mode === "signin") {
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInError) {
          setError(
            signInError.message.toLowerCase().includes("invalid")
              ? "Email or password is incorrect. Check your details or create an account."
              : signInError.message,
          );
          return;
        }
        router.replace(readNextPath());
        router.refresh();
      } else {
        const next = readNextPath();
        const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: redirectTo },
        });
        if (signUpError) {
          setError(signUpError.message);
          return;
        }
        if (data.session) {
          router.replace(next);
          router.refresh();
        } else {
          setInfo(
            "Account created. Check your email for a confirmation link, then sign in.",
          );
          setMode("signin");
          setPassword("");
        }
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Authentication failed. Please try again.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  if (!config) {
    return (
      <AuthFrame>
        <Card className="p-6 sm:p-8">
          <Badge tone="amber">Configuration unavailable</Badge>
          <h1 className="mt-3 font-display text-3xl leading-tight font-semibold">
            FlipKit could not load its configuration
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            The app could not read its runtime settings. Reload the page or try again in a
            moment. If this keeps happening, check the deployment configuration.
          </p>
          <Button asChild variant="secondary" className="mt-5">
            <Link href="/">
              <ArrowLeft className="size-4" /> Back to home
            </Link>
          </Button>
        </Card>
      </AuthFrame>
    );
  }

  if (!supabase) {
    return (
      <AuthFrame>
        <Card className="p-6 sm:p-8">
          <Badge tone="amber">Authentication unavailable</Badge>
          <h1 className="mt-3 font-display text-3xl leading-tight font-semibold">
            Connect Supabase to sign in
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            FlipKit could not initialize Supabase Auth because the server is missing
            public Supabase credentials. Add these variables in your deployment settings
            and redeploy:
          </p>
          <pre className="mt-4 overflow-x-auto rounded-2xl bg-forest p-4 text-xs leading-relaxed text-paper">
            {`NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=your-publishable-key`}
          </pre>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            Apply the SQL migration in <code>supabase/migrations/</code> and configure
            your auth redirect URLs for your deployed origin.
          </p>
          <Button asChild variant="secondary" className="mt-5">
            <Link href="/">
              <ArrowLeft className="size-4" /> Back to home
            </Link>
          </Button>
        </Card>
      </AuthFrame>
    );
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      {/* Brand panel */}
      <aside className="gradient-forest relative hidden flex-col justify-between overflow-hidden p-10 text-paper lg:flex xl:p-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 -right-24 size-96 rounded-full border border-white/10"
        />
        <div
          aria-hidden="true"
          className="paper-grid pointer-events-none absolute right-0 bottom-0 h-72 w-72 opacity-[0.12]"
        />
        <div className="relative">
          <Logo inverted />
        </div>
        <div className="relative max-w-md">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.08] px-3 py-1.5 text-[11px] font-bold tracking-wide text-lime">
            <Sparkles className="size-3.5" /> Your resale back office
          </span>
          <h2 className="mt-5 font-display text-[46px] leading-[0.98] font-semibold tracking-[-0.03em] xl:text-[54px]">
            Every find deserves a{" "}
            <span className="font-display-italic font-medium text-lime">
              proper listing.
            </span>
          </h2>
          <p className="mt-5 text-[15px] leading-relaxed text-paper/80">
            Capture items from your phone, let FlipKit handle the research and copy, and
            keep every draft, photo, and price in one calm workspace.
          </p>
          <ul className="mt-8 space-y-3 text-sm text-paper/75">
            {[
              "Private per-user inventory protected by Supabase row-level security",
              "Photo storage, Studio enhance, pricing, shipping, and listing drafts",
              "Review-first workflow — nothing publishes until you confirm",
            ].map((line) => (
              <li key={line} className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-lime" />
                {line}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-[11px] text-paper/80">
          FlipKit · Connected workspace · Sign in to access your private inventory.
        </p>
      </aside>

      {/* Form panel */}
      <main className="flex flex-col px-4 py-6 sm:px-8 lg:justify-center lg:px-12 xl:px-20">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-8 flex items-center justify-between lg:hidden">
            <Logo />
            <Badge tone="neutral">Connected</Badge>
          </div>

          <div className="mb-6 hidden items-center gap-2 text-xs font-bold text-muted lg:flex">
            <ShieldCheck className="size-4 text-success" /> Secure workspace sign-in
          </div>

          <div
            className="inline-flex rounded-full border border-line bg-paper p-1"
            role="group"
            aria-label="Account access mode"
          >
            <button
              type="button"
              aria-pressed={mode === "signin"}
              onClick={() => {
                setMode("signin");
                setError(null);
              }}
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest ${
                mode === "signin"
                  ? "bg-forest text-paper shadow-sm"
                  : "text-muted hover:bg-ink/[0.05] hover:text-ink"
              }`}
            >
              {mode === "signin" ? (
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
              ) : null}
              Sign in
            </button>
            <button
              type="button"
              aria-pressed={mode === "signup"}
              onClick={() => {
                setMode("signup");
                setError(null);
              }}
              className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[13px] font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest ${
                mode === "signup"
                  ? "bg-forest text-paper shadow-sm"
                  : "text-muted hover:bg-ink/[0.05] hover:text-ink"
              }`}
            >
              {mode === "signup" ? (
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
              ) : null}
              Create account
            </button>
          </div>

          <h1 className="mt-5 font-display text-[34px] leading-[1.05] font-semibold tracking-tight sm:text-[40px]">
            {mode === "signin"
              ? "Welcome back to FlipKit"
              : "Start your FlipKit workspace"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {mode === "signin"
              ? "Sign in with your email and password to open your private inventory."
              : "Create an account with your email. If email confirmation is enabled in Supabase, you’ll receive a link before signing in."}
          </p>

          {urlError ? (
            <Notice tone="warning" role="status" className="mt-4" compact>
              {urlError}
            </Notice>
          ) : null}
          {error ? (
            <Notice tone="danger" className="mt-4" compact>
              {error}
            </Notice>
          ) : null}
          {info ? (
            <Notice tone="success" className="mt-4" compact>
              {info}
            </Notice>
          ) : null}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            <Field label="Email address" htmlFor="login-email">
              <div className="relative">
                <Mail className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" />
                <Input
                  id="login-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className="pl-11"
                  required
                />
              </div>
            </Field>
            <Field
              label="Password"
              htmlFor="login-password"
              hint={mode === "signup" ? "At least 8 characters." : undefined}
            >
              <div className="relative">
                <LockKeyhole className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" />
                <Input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                  className="pr-12 pl-11"
                  minLength={8}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  className="absolute top-1/2 right-2 inline-flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted transition hover:bg-canvas hover:text-ink"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </Field>
            <Button
              type="submit"
              variant="accent"
              size="lg"
              className="w-full"
              loading={submitting}
              data-testid="login-submit"
            >
              {submitting ? null : mode === "signin" ? (
                <ArrowRight className="size-4" />
              ) : (
                <Sparkles className="size-4" />
              )}
              {mode === "signin" ? "Sign in" : "Create account"}
            </Button>
          </form>

          {submitting ? (
            <p
              className="mt-3 flex items-center justify-center gap-2 text-xs text-muted"
              role="status"
              aria-live="polite"
            >
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />{" "}
              {mode === "signin" ? "Signing in…" : "Creating your account…"}
            </p>
          ) : null}

          <p className="mt-6 text-center text-xs leading-relaxed text-muted">
            {mode === "signin" ? "New to this workspace?" : "Already have an account?"}{" "}
            <button
              type="button"
              onClick={() => {
                setMode(mode === "signin" ? "signup" : "signin");
                setError(null);
              }}
              className="cursor-pointer font-bold text-forest underline underline-offset-4"
            >
              {mode === "signin" ? "Create an account" : "Sign in instead"}
            </button>
          </p>
          <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-soft">
            Authentication is handled by Supabase Auth. FlipKit never sees or stores your
            password.
          </p>
        </div>
      </main>
    </div>
  );
}

function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="mb-6">
        <Logo />
      </div>
      <div className="w-full max-w-lg">{children}</div>
      <p className="mt-6 text-center text-[11px] text-muted-soft">
        FlipKit · Mobile-first resale inventory studio
      </p>
    </main>
  );
}
