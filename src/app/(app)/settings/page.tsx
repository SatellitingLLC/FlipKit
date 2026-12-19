"use client";

import {
  AlertTriangle,
  BadgeCheck,
  Bot,
  Check,
  Cloud,
  Database,
  FlaskConical,
  HardDrive,
  LogOut,
  RefreshCw,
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
import { Field, Input, InputAffix } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { useSettings } from "@/features/settings/hooks";
import { formatRelativeDate, pluralize } from "@/lib/format";
import type { ProviderStatus } from "@/lib/config/types";

type ProfileForm = {
  displayName: string;
  storeName: string;
  location: string;
  originZip: string;
  handlingTimeDays: string;
  acceptOffers: boolean;
};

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
  if (provider.demo) return { label: "Demo", tone: "amber" };
  if (provider.configured) return { label: "Configured", tone: "green" };
  return { label: "Not configured", tone: "slate" };
}

export default function SettingsPage() {
  const router = useRouter();
  const runtime = useRuntime();
  const {
    config,
    settings: settingsRepo,
    userId,
    resetLocalData,
    loadSamples,
  } = useFlipKit();
  const {
    settings,
    loading,
    error: settingsError,
    refresh: refreshSettings,
  } = useSettings();
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;
  const [form, setForm] = useState<ProfileForm>({
    displayName: "",
    storeName: "",
    location: "",
    originZip: "",
    handlingTimeDays: "2",
    acceptOffers: true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const syncToken = loading ? null : settings.updatedAt;
  const [syncedToken, setSyncedToken] = useState<string | null>(syncToken);
  if (syncToken !== null && syncedToken !== syncToken) {
    // Sync the profile form whenever the persisted settings change (initial load or save).
    setSyncedToken(syncToken);
    setForm({
      displayName: settings.displayName,
      storeName: settings.storeName,
      location: settings.location,
      originZip: settings.originZip,
      handlingTimeDays: String(settings.handlingTimeDays),
      acceptOffers: settings.acceptOffers,
    });
  }

  const savedForm: ProfileForm = useMemo(
    () => ({
      displayName: settings.displayName,
      storeName: settings.storeName,
      location: settings.location,
      originZip: settings.originZip,
      handlingTimeDays: String(settings.handlingTimeDays),
      acceptOffers: settings.acceptOffers,
    }),
    [settings],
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
    if (form.originZip && !/^\d{0,10}$/.test(form.originZip.trim())) {
      nextErrors.originZip = "Use digits only for the ZIP / postal code.";
    }
    const handling = Number(form.handlingTimeDays);
    if (!Number.isInteger(handling) || handling < 1 || handling > 30) {
      nextErrors.handlingTimeDays = "Enter a whole number of days between 1 and 30.";
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await settingsRepo.update(userId, {
        displayName: form.displayName.trim(),
        storeName: form.storeName.trim(),
        location: form.location.trim(),
        originZip: form.originZip.trim(),
        handlingTimeDays: handling,
        acceptOffers: form.acceptOffers,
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

  async function handleLoadSamples() {
    if (!loadSamples) return;
    setSeeding(true);
    try {
      const result = await loadSamples();
      if (result.created > 0) {
        toast.success(`${pluralize(result.created, "sample item")} loaded`, {
          description: "Sample data is clearly labeled as demo throughout the workspace.",
        });
      } else {
        toast.info("Sample inventory is already loaded");
      }
      if (result.warnings.length > 0) toast.warning(result.warnings[0]);
    } catch (error) {
      toast.error("Could not load sample inventory", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setSeeding(false);
    }
  }

  async function handleReset() {
    if (!resetLocalData) return;
    setResetting(true);
    try {
      await resetLocalData();
      toast.success("Local workspace reset", {
        description:
          "All local inventory, photos, drafts, settings, and demo eBay changes were removed.",
      });
      router.replace("/");
    } catch (error) {
      setResetting(false);
      toast.error("Could not reset local data", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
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

  const isLocal = config.mode === "local";
  const localLiveAi =
    isLocal && (!config.providers.ai.demo || !config.providers.listing.demo);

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
          Your seller profile, connected services, and local workspace controls. API keys
          and tokens are never entered or stored in the browser.
        </p>
      </div>

      {/* Mode banner */}
      <Card className="mt-6 overflow-hidden border-forest/20">
        <div className="gradient-forest flex flex-col gap-4 p-5 text-paper sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-3.5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-lime">
              {isLocal ? <HardDrive className="size-5" /> : <Cloud className="size-5" />}
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-[22px] leading-none font-semibold">
                  {isLocal ? "Local demo workspace" : "Connected workspace"}
                </h2>
                <Badge tone={isLocal ? "lime" : "green"}>
                  {isLocal ? "APP_MODE=local" : "APP_MODE=connected"}
                </Badge>
              </div>
              <p className="mt-2 max-w-xl text-[13px] leading-relaxed text-paper/65">
                {isLocal
                  ? localLiveAi
                    ? "Inventory, photos, drafts, and settings live in this browser via IndexedDB (Dexie). AI analysis and listing copy use the server-configured OpenCode Console key for local testing; comps, eBay listing management, and publishing stay clearly labeled demo providers. Photo enhancement runs locally with Sharp."
                    : "Inventory, photos, drafts, and settings live in this browser via IndexedDB (Dexie). AI analysis, comps, and publishing are clearly labeled demo providers; photo enhancement runs locally with Sharp."
                  : "Inventory and photos are stored in Supabase with row-level security. AI, research, and publishing use server-side providers according to your environment configuration."}
              </p>
            </div>
          </div>
          {!isLocal ? (
            <Button
              variant="dark"
              size="sm"
              loading={signingOut}
              onClick={() => void handleSignOut()}
              className="self-start sm:self-auto"
            >
              <LogOut className="size-3.5" /> Sign out
            </Button>
          ) : null}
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
              Personalizes your workspace and pre-fills shipping and handling guidance on
              new listings.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading ? (
              <div className="space-y-3">
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
                <Skeleton className="h-12 w-full" />
              </div>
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
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,0.7fr)]">
                  <Field
                    label="Location"
                    htmlFor={fieldId("location")}
                    hint="City and state shown as your ship-from region."
                  >
                    <Input
                      id={fieldId("location")}
                      value={form.location}
                      onChange={(event) => update("location", event.target.value)}
                      placeholder="e.g. Tampa, FL"
                      maxLength={120}
                    />
                  </Field>
                  <Field
                    label="Origin ZIP"
                    htmlFor={fieldId("origin-zip")}
                    error={errors.originZip}
                  >
                    <Input
                      id={fieldId("origin-zip")}
                      value={form.originZip}
                      onChange={(event) =>
                        update("originZip", event.target.value.replace(/[^\d]/g, ""))
                      }
                      placeholder="33602"
                      inputMode="numeric"
                      maxLength={10}
                    />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,0.7fr)_minmax(0,1.3fr)]">
                  <Field
                    label="Handling time"
                    htmlFor={fieldId("handling-days")}
                    error={errors.handlingTimeDays}
                  >
                    <InputAffix
                      id={fieldId("handling-days")}
                      suffix="days"
                      inputMode="numeric"
                      value={form.handlingTimeDays}
                      onChange={(event) =>
                        update(
                          "handlingTimeDays",
                          event.target.value.replace(/[^\d]/g, ""),
                        )
                      }
                      placeholder="2"
                    />
                  </Field>
                  <div className="flex items-center justify-between gap-3 self-end rounded-2xl bg-canvas/70 px-4 py-3">
                    <div>
                      <p className="text-[13px] font-bold">Accept offers</p>
                      <p className="mt-0.5 text-[11px] leading-snug text-muted">
                        Preference for your listing workflow.
                      </p>
                    </div>
                    <Switch
                      checked={form.acceptOffers}
                      onCheckedChange={(checked) => update("acceptOffers", checked)}
                      aria-label="Accept offers"
                    />
                  </div>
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
                {config.storage.kind === "indexeddb" ? (
                  <HardDrive className="size-4" />
                ) : (
                  <Database className="size-4" />
                )}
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

            {!isLocal ? (
              <Notice tone="info" compact>
                “Configured” means the required environment variables are present. FlipKit
                does not call paid or external providers until you trigger an action, so
                live credentials and policies are only verified on your first real
                request. Test eBay publishing in sandbox first.
              </Notice>
            ) : (
              <Notice tone="info" compact>
                {localLiveAi
                  ? "Local testing is calling OpenCode Console for AI through server-side routes. Demo providers remain deterministic stand-ins and are labeled as such. Switch to connected mode with OpenRouter for production."
                  : "Demo providers are deterministic development stand-ins. Add OPENCODE_API_KEY on the server to test live AI locally, or switch to connected mode with OpenRouter for production — see the README for setup."}
              </Notice>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Local data controls */}
      {isLocal && resetLocalData ? (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <HardDrive className="size-4 text-forest" /> Local data
            </CardTitle>
            <CardDescription>
              Everything in local mode lives in this browser profile on this device.
              Clearing site data also removes it.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-3xl border border-line bg-canvas/50 p-4 sm:p-5">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl bg-butter text-warning">
                  <FlaskConical className="size-4" />
                </span>
                <div>
                  <p className="text-sm font-bold">Sample inventory</p>
                  <p className="text-[11px] text-muted">
                    Three curated demo items with photos &amp; drafts
                  </p>
                </div>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Adds a film camera, wireless headphones, and a ceramic lamp with complete
                demo analysis, comps, pricing, shipping, and listing data. Existing items
                are never overwritten.
              </p>
              <Button
                variant="secondary"
                className="mt-4"
                loading={seeding}
                disabled={seeding || resetting}
                onClick={() => void handleLoadSamples()}
                data-testid="load-samples-settings"
              >
                <Sparkles className="size-4" /> Load sample inventory
              </Button>
            </div>

            <div className="rounded-3xl border border-danger/20 bg-danger-soft/40 p-4 sm:p-5">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl bg-danger-soft text-danger">
                  <AlertTriangle className="size-4" />
                </span>
                <div>
                  <p className="text-sm font-bold text-danger">Reset local workspace</p>
                  <p className="text-[11px] text-muted">Permanently remove local data</p>
                </div>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-muted">
                Deletes every local inventory item, photo, analysis, draft, listing, and
                setting stored in this browser, and restores the demo eBay listings. This
                cannot be undone.
              </p>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button
                    variant="danger"
                    className="mt-4"
                    disabled={resetting || seeding}
                    data-testid="reset-open"
                  >
                    <Trash2 className="size-4" /> Reset local data…
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <div className="flex size-12 items-center justify-center rounded-2xl bg-danger-soft text-danger">
                    <AlertTriangle className="size-5" />
                  </div>
                  <AlertDialogTitle className="mt-4">
                    Reset all local data?
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    This permanently deletes{" "}
                    <strong className="font-semibold text-ink">
                      all inventory items, photos, analyses, drafts, listings, and profile
                      settings
                    </strong>{" "}
                    stored in this browser. There is no backup or undo. Sample items can
                    be reloaded, but your own items cannot be recovered.
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancelButton disabled={resetting}>
                      Keep my data
                    </AlertDialogCancelButton>
                    <AlertDialogActionButton
                      destructive
                      disabled={resetting}
                      onClick={() => void handleReset()}
                      data-testid="reset-confirm"
                    >
                      {resetting ? "Resetting…" : "Yes, delete everything"}
                    </AlertDialogActionButton>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="mt-6 flex items-start gap-3 rounded-3xl border border-line bg-paper/70 p-4 text-xs leading-relaxed text-muted">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-forest" />
          <p>
            <strong className="font-bold text-ink">Connected mode:</strong> workspace
            reset is disabled here on purpose. Manage rows and Storage objects from the
            Supabase dashboard with appropriate care, and make sure your project has
            backups enabled.{" "}
            {config.supabase
              ? "Supabase URL and publishable key were provided by the server at runtime."
              : ""}
          </p>
        </div>
      )}

      {isLocal ? (
        <div className="mt-5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
          <BadgeCheck className="size-4 text-success" />
          Demo outputs are labeled on every screen.
          <span className="text-line-strong">•</span>
          <Check className="size-3.5 text-success" />{" "}
          {localLiveAi
            ? "AI requests use OpenCode Console via server routes; eBay stays demo."
            : "No external calls are made in local mode except local image processing."}
          <span className="text-line-strong">•</span>
          <RefreshCw className="size-3.5" /> Reload-safe IndexedDB persistence.
        </div>
      ) : null}
    </div>
  );
}
