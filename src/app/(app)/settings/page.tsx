"use client";

import {
  AlertTriangle,
  BadgeCheck,
  Bot,
  Check,
  Cloud,
  Database,
  Download,
  LogOut,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Store,
  Trash2,
  Wand2,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";
import { getProviderStatusLabel } from "@/components/providers/provider-summary";
import { useRuntime } from "@/components/providers/runtime-provider";
import { useFlipKit } from "@/components/providers/workspace-provider";
import {
  AlertDialog,
  AlertDialogActionButton,
  AlertDialogCancelButton,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { LoadingStatus } from "@/components/ui/loading-status";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { EbayConnectionCard } from "@/features/ebay/components/ebay-connection-card";
import { useSettings } from "@/features/settings/hooks";
import { formatRelativeDate } from "@/lib/format";
import type { ProviderStatus } from "@/lib/config/types";

type ProfileForm = {
  displayName: string;
  storeName: string;
};

async function readApiError(response: Response, fallback: string): Promise<string> {
  try {
    const payload = (await response.json()) as {
      error?: { message?: string };
    };
    return payload.error?.message || fallback;
  } catch {
    return fallback;
  }
}

const PROVIDER_META: Array<{
  key: "ai" | "research" | "listing" | "imageEnhancement" | "marketplace";
  title: string;
  icon: LucideIcon;
}> = [
  { key: "ai", title: "AI analysis", icon: Bot },
  { key: "research", title: "Market research", icon: Search },
  { key: "listing", title: "Listing writer", icon: Sparkles },
  { key: "imageEnhancement", title: "Photo enhancement", icon: Wand2 },
  { key: "marketplace", title: "Marketplace publishing", icon: Store },
];

function providerBadge(provider: ProviderStatus): { label: string; tone: BadgeTone } {
  return provider.configured
    ? { label: getProviderStatusLabel(provider), tone: "green" }
    : { label: getProviderStatusLabel(provider), tone: "slate" };
}

export default function SettingsPage() {
  const router = useRouter();
  const runtime = useRuntime();
  const { config, settings: settingsRepo, userId } = useFlipKit();
  const {
    settings,
    loading,
    error: settingsError,
    refresh: refreshSettings,
  } = useSettings();
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;
  const [form, setForm] = useState<ProfileForm>({ displayName: "", storeName: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [accountError, setAccountError] = useState<string | null>(null);

  const syncToken = loading ? null : settings.updatedAt;
  const [syncedToken, setSyncedToken] = useState<string | null>(syncToken);
  if (syncToken !== null && syncedToken !== syncToken) {
    // Sync the profile form whenever the persisted settings change (initial load or save).
    setSyncedToken(syncToken);
    setForm({
      displayName: settings.displayName,
      storeName: settings.storeName,
    });
  }

  const savedForm: ProfileForm = useMemo(
    () => ({
      displayName: settings.displayName,
      storeName: settings.storeName,
    }),
    [settings.displayName, settings.storeName],
  );
  const dirty = JSON.stringify(form) !== JSON.stringify(savedForm);

  function update<K extends keyof ProfileForm>(key: K, value: ProfileForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function handleSaveProfile() {
    const nextErrors: Record<string, string> = {};
    if (form.displayName.length > 80)
      nextErrors.displayName = "Keep your name under 80 characters.";
    if (form.storeName.length > 100)
      nextErrors.storeName = "Keep the store name under 100 characters.";
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      const firstKey = Object.keys(nextErrors)[0];
      if (firstKey)
        document
          .getElementById(
            fieldId(firstKey === "displayName" ? "display-name" : "store-name"),
          )
          ?.focus();
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await settingsRepo.update(userId, {
        displayName: form.displayName.trim(),
        storeName: form.storeName.trim(),
      });
      await refreshSettings();
      toast.success("Seller profile saved");
    } catch (error) {
      toast.error("Could not save settings", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleSignOut() {
    if (!runtime.supabase) return;
    setSigningOut(true);
    try {
      await runtime.supabase.auth.signOut();
      router.replace("/login");
    } catch (error) {
      setSigningOut(false);
      toast.error("Could not sign out", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    }
  }

  async function handleExportData() {
    setAccountError(null);
    setExporting(true);
    try {
      const response = await fetch("/api/account/export", { cache: "no-store" });
      if (!response.ok) {
        throw new Error(await readApiError(response, "Could not export your data."));
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `flipkit-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      toast.success("Account data export downloaded");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Please try again.";
      setAccountError(message);
      toast.error("Could not export account data", { description: message });
    } finally {
      setExporting(false);
    }
  }

  async function handleDeleteAccount() {
    if (deleteConfirm !== "DELETE") return;
    setAccountError(null);
    setDeleting(true);
    try {
      const response = await fetch("/api/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "DELETE" }),
      });
      if (!response.ok) {
        throw new Error(await readApiError(response, "Could not delete your account."));
      }
      try {
        await runtime.supabase?.auth.signOut();
      } catch {
        // The server already erased the auth user; ignore local sign-out errors.
      }
      router.replace("/login");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Please try again.";
      setAccountError(message);
      setDeleting(false);
      toast.error("Could not delete account", { description: message });
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1040px] px-4 py-5 sm:px-6 sm:py-7 lg:px-10 lg:py-10">
      <div>
        <p className="text-[11px] font-extrabold tracking-[0.2em] text-tangerine-deep uppercase">
          Workspace
        </p>
        <h1 className="mt-1.5 font-display text-[32px] leading-none font-semibold text-ink sm:text-[40px]">
          Settings
        </h1>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
          Your seller profile, connected services, and integration status. API keys and
          tokens are never entered or stored in the browser.
        </p>
      </div>

      {/* Workspace banner */}
      <Card className="mt-6 overflow-hidden border-forest/20">
        <div className="gradient-forest flex flex-col gap-4 p-5 text-paper sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-lime">
              <Cloud className="size-5" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-[22px] leading-none font-semibold">
                  Connected workspace
                </h2>
                <Badge tone="green">Supabase Auth</Badge>
              </div>
              <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-paper/80">
                Inventory and photos are stored in Supabase with row-level security. AI,
                research, and publishing use server-side providers according to your
                environment configuration.
              </p>
            </div>
          </div>
          <Button
            variant="dark"
            size="sm"
            loading={signingOut}
            onClick={() => void handleSignOut()}
            className="self-start sm:self-auto"
          >
            <LogOut className="size-3.5" /> Sign out
          </Button>
        </div>
      </Card>

      {settingsError ? (
        <div className="mt-5">
          <Notice
            tone="danger"
            title="Could not load your seller profile"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refreshSettings()}
              >
                Retry
              </Button>
            }
          >
            {settingsError}
          </Notice>
        </div>
      ) : null}

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)]">
        {/* Seller profile */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Settings2 className="size-4 text-forest" /> Seller profile
            </CardTitle>
            <CardDescription>
              Personalizes your workspace greeting and saved seller display name.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading ? (
              <>
                <LoadingStatus label="Loading seller profile" />
                <div className="space-y-3" aria-hidden="true">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              </>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field
                    label="Your name"
                    htmlFor={fieldId("display-name")}
                    error={errors.displayName}
                  >
                    <Input
                      id={fieldId("display-name")}
                      value={form.displayName}
                      onChange={(event) => update("displayName", event.target.value)}
                      placeholder="e.g. Jordan"
                      maxLength={80}
                    />
                  </Field>
                  <Field
                    label="Store name"
                    htmlFor={fieldId("store-name")}
                    error={errors.storeName}
                  >
                    <Input
                      id={fieldId("store-name")}
                      value={form.storeName}
                      onChange={(event) => update("storeName", event.target.value)}
                      placeholder="e.g. Northside Finds"
                      maxLength={100}
                    />
                  </Field>
                </div>
                <div className="flex items-center justify-between gap-3 pt-1">
                  <p className="text-[11px] text-muted">
                    {settings.updatedAt !== "1970-01-01T00:00:00.000Z"
                      ? `Last saved ${formatRelativeDate(settings.updatedAt)}`
                      : "Not saved yet"}
                  </p>
                  <Button
                    loading={saving}
                    disabled={!dirty || saving}
                    onClick={() => void handleSaveProfile()}
                    data-testid="save-settings"
                  >
                    {!saving ? <Save className="size-4" /> : null}
                    {dirty ? "Save profile" : "Saved"}
                  </Button>
                </div>
              </>
            )}
          </CardContent>
        </Card>

        {/* Integrations */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Database className="size-4 text-forest" /> Storage &amp; integrations
            </CardTitle>
            <CardDescription>
              What powers this workspace right now. Configuration is read from server
              environment variables at runtime; secrets never reach the browser.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-start gap-3 rounded-2xl bg-canvas/70 p-3.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sage text-forest">
                <Database className="size-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[13px] font-bold">{config.storage.label}</p>
                  <Badge tone={config.storage.configured ? "green" : "danger"}>
                    {config.storage.configured ? "Active" : "Not configured"}
                  </Badge>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  {config.storage.note}
                </p>
              </div>
            </div>

            {PROVIDER_META.map(({ key, title, icon: Icon }) => {
              const provider = config.providers[key];
              const badge = providerBadge(provider);
              return (
                <div
                  key={key}
                  className="flex items-start gap-3 rounded-2xl bg-canvas/70 p-3.5"
                  data-testid={`provider-${key}`}
                >
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-white text-forest shadow-sm">
                    <Icon className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
                          {title}
                        </p>
                        <p className="mt-0.5 text-[13px] font-bold">{provider.label}</p>
                      </div>
                      <Badge tone={badge.tone}>{badge.label}</Badge>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted">
                      {provider.note}
                    </p>
                    {!provider.configured && provider.envVars.length > 0 ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {provider.envVars.map((name) => (
                          <code
                            key={name}
                            className="rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold text-forest"
                          >
                            {name}
                          </code>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}

            <Notice tone="info" compact>
              “Configured” means the required environment variables are present. FlipKit
              does not call paid or external providers until you trigger an action, so
              live credentials and policies are only verified on your first real request.
              Test eBay publishing in sandbox first.
            </Notice>
          </CardContent>
        </Card>
      </div>

      <section id="ebay" aria-label="eBay connection" className="mt-6 scroll-mt-24">
        <EbayConnectionCard />
      </section>

      <Card className="mt-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ShieldCheck className="size-4 text-forest" /> Account &amp; privacy
          </CardTitle>
          <CardDescription>
            Control your data. Export a JSON copy of your workspace or permanently erase
            your account and content.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {accountError && deleteConfirm === "" ? (
            <Notice tone="danger" role="alert" compact title="Account action failed">
              {accountError}
            </Notice>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-3xl border border-line bg-canvas/40 p-4 sm:p-5">
              <p className="text-sm font-bold text-ink">Download my data</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Exports your inventory, photo references, settings, and profile as a JSON
                file.
              </p>
              <Button
                variant="secondary"
                className="mt-4"
                loading={exporting}
                onClick={() => void handleExportData()}
                data-testid="export-account-data"
              >
                <Download className="size-4" /> Download my data
              </Button>
            </div>
            <div className="rounded-3xl border border-danger/20 bg-danger-soft/30 p-4 sm:p-5">
              <p className="flex items-center gap-2 text-sm font-bold text-danger">
                <AlertTriangle className="size-4" aria-hidden="true" /> Delete account
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Permanently deletes your inventory, photos, settings, and sign-in account.
                This cannot be undone.
              </p>
              <AlertDialog
                onOpenChange={(open) => {
                  if (!open) {
                    setDeleteConfirm("");
                    setAccountError(null);
                    setDeleting(false);
                  }
                }}
              >
                <AlertDialogTrigger asChild>
                  <Button
                    variant="danger"
                    className="mt-4"
                    loading={deleting}
                    data-testid="delete-account-open"
                  >
                    <Trash2 className="size-4" /> Delete account…
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle>Delete your account permanently?</AlertDialogTitle>
                  <AlertDialogDescription>
                    This erases every inventory item, photo, and setting in Supabase and
                    deletes your sign-in account. There is no undo.
                  </AlertDialogDescription>
                  <div className="mt-4 space-y-3">
                    <Field
                      label="Type DELETE to confirm"
                      htmlFor={fieldId("delete-confirm")}
                      hint="Must match exactly: DELETE"
                    >
                      <Input
                        id={fieldId("delete-confirm")}
                        value={deleteConfirm}
                        onChange={(event) => setDeleteConfirm(event.target.value)}
                        autoComplete="off"
                        disabled={deleting}
                      />
                    </Field>
                    {deleteConfirm === "DELETE" && accountError ? (
                      <Notice tone="danger" role="alert" compact>
                        {accountError}
                      </Notice>
                    ) : null}
                  </div>
                  <AlertDialogFooter>
                    <AlertDialogCancelButton disabled={deleting}>
                      Keep my account
                    </AlertDialogCancelButton>
                    <AlertDialogActionButton
                      destructive
                      disabled={deleting || deleteConfirm !== "DELETE"}
                      onClick={(event) => {
                        event.preventDefault();
                        void handleDeleteAccount();
                      }}
                      data-testid="delete-account-confirm"
                    >
                      {deleting ? "Deleting…" : "Delete account permanently"}
                    </AlertDialogActionButton>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </div>
          <Notice tone="info" compact>
            <strong className="font-bold text-ink">Third-party processing:</strong> AI
            analysis sends item photos and notes to your configured AI provider.
            Publishing sends listing details and photos to eBay. Photo enhancement runs on
            FlipKit&apos;s server.
          </Notice>
        </CardContent>
      </Card>

      <div className="mt-6 flex items-start gap-3 rounded-3xl border border-line bg-paper/70 p-4 text-xs leading-relaxed text-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-forest" />
        <p>
          <strong className="font-bold text-ink">Workspace data:</strong> Manage rows and
          Storage objects from the Supabase dashboard with appropriate care, and make sure
          your project has backups enabled.{" "}
          {config.supabase
            ? "Supabase URL and publishable key are provided by the server at runtime."
            : ""}
        </p>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
        <BadgeCheck className="size-4 text-success" />
        Provider status reflects live server configuration.
        <span className="text-line-strong">•</span>
        <Check className="size-3.5 text-success" /> Secrets stay on the server and never
        reach the browser.
      </div>
    </div>
  );
}
