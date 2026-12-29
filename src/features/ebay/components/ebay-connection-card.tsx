"use client";

import { Link2, RefreshCw, ShieldCheck, Store, Unlink } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { LoadingStatus } from "@/components/ui/loading-status";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import {
  createEbayMerchantLocation,
  discoverEbayConnection,
  disconnectEbayConnection,
  EBAY_OAUTH_START_HREF,
  EbayConnectionRequestError,
  getEbayConnection,
  isEbayConnectionSetupComplete,
  missingEbaySetupFields,
  needsEbayConnectionSetupDiscovery,
  updateEbayConnection,
  type EbayConnectionInfo,
} from "../connection-client";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSummary,
} from "../connection-types";
import { EbayCallbackNoticeBanner, useEbayCallbackNotice } from "./ebay-callback-notice";
import {
  buildEbaySetupPatch,
  EbayConnectionSetupPanel,
  EbayRecheckButton,
  EMPTY_LOCATION_FORM,
  EMPTY_SETUP_FORM,
  formFromDiscovery,
  formFromSummary,
  locationDisplay,
  policyDisplay,
  type EbayLocationForm,
  type EbaySetupForm,
} from "./ebay-connection-setup";

type ConnectionCardInfo = Pick<
  EbayConnectionInfo,
  "appConfigured" | "appIssue" | "missingEnvVars" | "legacy"
>;

function connectionIdentity(connection: EbayConnectionSummary): string | null {
  return connection.ebayUsername?.trim() || connection.ebayUserId?.trim() || null;
}

function connectionIdentityText(connection: EbayConnectionSummary): string {
  return connectionIdentity(connection) ?? "eBay account";
}

function lastConnectionSummary(connection: EbayConnectionSummary | null): string | null {
  if (!connection) return null;
  const identity = connectionIdentity(connection);
  if (!identity && !connection.disconnectedAt) return null;
  const parts: string[] = [];
  if (identity) parts.push(`Last eBay account: ${identity}`);
  if (connection.disconnectedAt) {
    parts.push(`Disconnected ${formatDate(connection.disconnectedAt)}`);
  }
  return parts.join(" · ");
}

function isReconnectRequiredRequestError(error: unknown): boolean {
  return (
    error instanceof EbayConnectionRequestError &&
    error.code === "EBAY_RECONNECT_REQUIRED"
  );
}

function markConnectionReconnectRequired(
  connection: EbayConnectionSummary | null,
): EbayConnectionSummary | null {
  return connection
    ? { ...connection, status: "reconnect_required" as const }
    : connection;
}

export function EbayConnectionIdentity({
  connection,
}: {
  connection: EbayConnectionSummary;
}) {
  const environment = connection.environment;
  const environmentLabel = environment === "production" ? "Production" : "Sandbox";
  const environmentTone = environment === "production" ? "green" : "amber";
  return (
    <div
      className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5"
      data-testid="ebay-identity"
    >
      <span className="inline-flex items-center gap-1.5 text-sm font-bold text-ink">
        <ShieldCheck className="size-4 text-forest" aria-hidden="true" />
        Connected as {connectionIdentityText(connection)}
      </span>
      <Badge tone={environmentTone} data-testid="ebay-environment-badge">
        {environmentLabel}
      </Badge>
      <span className="text-xs text-muted">
        Connected {formatDate(connection.connectedAt ?? connection.createdAt)}
      </span>
    </div>
  );
}

export function EbayConnectPrompt({
  legacy,
  lastConnection,
}: {
  legacy: boolean;
  lastConnection: EbayConnectionSummary | null;
}) {
  const lastSummary = lastConnectionSummary(lastConnection);
  return (
    <div className="space-y-4" data-testid={legacy ? "ebay-legacy" : "ebay-connect"}>
      {legacy ? (
        <Notice tone="info" compact title="Connected via server environment (legacy)">
          FlipKit is using the shared eBay seller credentials configured on the server.
          Connect your own eBay account to manage your own policies and listings.
        </Notice>
      ) : (
        <p className="text-sm leading-relaxed text-muted">
          Sign in to eBay and approve access. FlipKit will find your policies and
          warehouse location automatically.
        </p>
      )}
      {lastSummary ? <p className="text-xs text-muted">{lastSummary}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button asChild variant="default">
          <a href={EBAY_OAUTH_START_HREF}>
            <Link2 className="size-4" />
            {legacy ? "Connect your own eBay account" : "Connect eBay"}
          </a>
        </Button>
      </div>
    </div>
  );
}

export function EbayEnvVarList({ envVars }: { envVars: string[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {envVars.map((name) => (
        <code
          key={name}
          className="rounded-md border border-line bg-canvas px-2 py-1 text-[11px] font-semibold text-forest"
        >
          {name}
        </code>
      ))}
    </div>
  );
}

function SummaryItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] font-extrabold tracking-[0.14em] text-muted uppercase">
        {label}
      </dt>
      <dd className="mt-1 text-[13px] leading-snug font-semibold break-words text-ink">
        {value}
      </dd>
    </div>
  );
}

export function EbayConnectionCard() {
  const callbackNotice = useEbayCallbackNotice();
  const [info, setInfo] = useState<ConnectionCardInfo | null>(null);
  const [connection, setConnection] = useState<EbayConnectionSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [discovery, setDiscovery] = useState<EbayConnectionDiscoveryResult | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [setupForm, setSetupForm] = useState<EbaySetupForm>(EMPTY_SETUP_FORM);
  const [locationForm, setLocationForm] = useState<EbayLocationForm>(EMPTY_LOCATION_FORM);
  const [saving, setSaving] = useState(false);
  const [savingLocation, setSavingLocation] = useState(false);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setLoadError(null);
      setDiscoveryError(null);
      try {
        const result = await getEbayConnection();
        if (cancelled) return;
        setInfo({
          appConfigured: result.appConfigured,
          appIssue: result.appIssue,
          missingEnvVars: result.missingEnvVars,
          legacy: result.legacy,
        });
        setConnection(result.connection);
        setDiscovery(null);
        setSetupForm(formFromSummary(result.connection));
        setLoading(false);

        if (
          result.appConfigured &&
          needsEbayConnectionSetupDiscovery(result.connection)
        ) {
          setDiscovering(true);
          try {
            const found = await discoverEbayConnection();
            if (cancelled) return;
            setConnection(found.summary);
            setDiscovery(found);
            setSetupForm((previous) => formFromDiscovery(previous, found));
          } catch (error) {
            if (cancelled) return;
            if (isReconnectRequiredRequestError(error)) {
              setConnection(markConnectionReconnectRequired);
              setDiscovery(null);
              setDiscoveryError(null);
            } else {
              setDiscoveryError(errorMessage(error, "Could not check your eBay setup."));
            }
          } finally {
            if (!cancelled) setDiscovering(false);
          }
        }
      } catch (error) {
        if (cancelled) return;
        setLoadError(errorMessage(error, "Could not load your eBay connection."));
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  function updateSetupForm(patch: Partial<EbaySetupForm>) {
    setSetupForm((current) => ({ ...current, ...patch }));
  }

  function updateLocationForm(patch: Partial<EbayLocationForm>) {
    setLocationForm((current) => ({ ...current, ...patch }));
  }

  async function handleDiscover() {
    if (discovering) return;
    setDiscovering(true);
    setDiscoveryError(null);
    setActionError(null);
    setSuccessMessage(null);
    try {
      const result = await discoverEbayConnection();
      setConnection(result.summary);
      setDiscovery(result);
      setSetupForm((previous) => formFromDiscovery(previous, result));
      setSuccessMessage(
        isEbayConnectionSetupComplete(result.summary)
          ? "eBay connection checked. Setup is complete."
          : "eBay connection checked. Finish setup below.",
      );
      toast.success("eBay connection checked");
    } catch (error) {
      const message = errorMessage(error, "Could not check your eBay connection.");
      if (isReconnectRequiredRequestError(error)) {
        setConnection(markConnectionReconnectRequired);
        setDiscovery(null);
        setDiscoveryError(null);
        toast.error("Reconnect required", { description: message });
        return;
      }
      setDiscoveryError(message);
      toast.error("Could not re-check eBay", { description: message });
    } finally {
      setDiscovering(false);
    }
  }

  async function handleSaveSetup() {
    if (!connection || saving) return;
    const patch = buildEbaySetupPatch(setupForm, discovery, connection);
    if (Object.keys(patch).length === 0) {
      setActionError(
        "Re-check eBay to load your policies and warehouse location before saving.",
      );
      return;
    }
    setSaving(true);
    setActionError(null);
    setSuccessMessage(null);
    try {
      const result = await updateEbayConnection(patch);
      setConnection(result.connection);
      setDiscovery((current) =>
        current
          ? {
              ...current,
              summary: result.connection,
              status: result.connection.status,
              missingFields: missingEbaySetupFields(result.connection),
            }
          : current,
      );
      setSetupForm(formFromSummary(result.connection));
      setSuccessMessage(
        isEbayConnectionSetupComplete(result.connection)
          ? "eBay setup saved. Your account is ready to publish."
          : "eBay setup saved. Finish the remaining selections to complete setup.",
      );
      toast.success("eBay setup saved");
    } catch (error) {
      const message = errorMessage(error, "Could not save eBay setup.");
      setActionError(message);
      toast.error("Could not save eBay setup", { description: message });
    } finally {
      setSaving(false);
    }
  }

  async function handleLocationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingLocation) return;
    setSavingLocation(true);
    setLocationError(null);
    setActionError(null);
    setSuccessMessage(null);
    const name = locationForm.name.trim();
    try {
      const result = await createEbayMerchantLocation({
        ...(name ? { name } : {}),
        phone: locationForm.phone.trim(),
        addressLine1: locationForm.addressLine1.trim(),
        city: locationForm.city.trim(),
        stateOrProvince: locationForm.stateOrProvince.trim(),
        postalCode: locationForm.postalCode.trim(),
        country: locationForm.country.trim().toUpperCase(),
      });
      setConnection(result.summary);
      setDiscovery(result);
      setSetupForm((previous) => formFromDiscovery(previous, result));
      setLocationForm(EMPTY_LOCATION_FORM);
      setSuccessMessage("Warehouse location saved.");
      toast.success("eBay warehouse location saved");
    } catch (error) {
      setLocationError(
        errorMessage(error, "Could not save your eBay warehouse location."),
      );
    } finally {
      setSavingLocation(false);
    }
  }

  async function handleDisconnect() {
    if (disconnecting) return;
    setDisconnecting(true);
    setActionError(null);
    try {
      const result = await disconnectEbayConnection();
      setConnection(result.connection);
      setDiscovery(null);
      setDiscoveryError(null);
      setLocationError(null);
      setSetupForm(EMPTY_SETUP_FORM);
      setLocationForm(EMPTY_LOCATION_FORM);
      setSuccessMessage("eBay account disconnected.");
      toast.success("eBay account disconnected");
    } catch (error) {
      const message = errorMessage(error, "Could not disconnect your eBay account.");
      setActionError(message);
      toast.error("Could not disconnect eBay", { description: message });
    } finally {
      setDisconnecting(false);
      setDisconnectOpen(false);
    }
  }

  const disconnectDialog =
    connection && connection.status !== "disconnected" ? (
      <AlertDialog
        open={disconnectOpen}
        onOpenChange={(open) => {
          if (!disconnecting) setDisconnectOpen(open);
        }}
      >
        <AlertDialogTrigger asChild>
          <Button
            variant="secondary"
            disabled={disconnecting}
            data-testid="ebay-disconnect-open"
          >
            <Unlink className="size-4" /> Disconnect
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Disconnect eBay account?</AlertDialogTitle>
          <AlertDialogDescription>
            FlipKit will stop syncing listings and publishing to{" "}
            {connectionIdentityText(connection)}. You can reconnect at any time.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancelButton disabled={disconnecting}>
              Cancel
            </AlertDialogCancelButton>
            <AlertDialogActionButton
              destructive
              disabled={disconnecting}
              onClick={(event) => {
                event.preventDefault();
                void handleDisconnect();
              }}
              data-testid="ebay-disconnect-confirm"
            >
              {disconnecting ? "Disconnecting…" : "Disconnect eBay"}
            </AlertDialogActionButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ) : null;

  const setupComplete = isEbayConnectionSetupComplete(connection);
  const connectPrompt = (
    <EbayConnectPrompt legacy={Boolean(info?.legacy)} lastConnection={connection} />
  );

  let body: ReactNode;
  if (loading) {
    body = (
      <div className="space-y-3">
        <LoadingStatus label="Loading eBay connection" />
        <div className="space-y-3" aria-hidden="true">
          <Skeleton className="h-5 w-52" />
          <Skeleton className="h-20 w-full" />
        </div>
      </div>
    );
  } else if (loadError) {
    body = (
      <Notice
        tone="danger"
        title="Could not load your eBay connection"
        action={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setReloadKey((key) => key + 1)}
          >
            Retry
          </Button>
        }
      >
        {loadError}
      </Notice>
    );
  } else if (info && !info.appConfigured) {
    body = (
      <div className="space-y-3" data-testid="ebay-config-missing">
        <Notice tone="warning" title="eBay app setup is incomplete on this deployment">
          <p>
            eBay app setup on this deployment is incomplete. Add the missing server
            settings, then redeploy before connecting an eBay account.
          </p>
          {info.appIssue ? <p className="mt-1">{info.appIssue}</p> : null}
        </Notice>
        {info.missingEnvVars.length > 0 ? (
          <div>
            <p className="text-[11px] font-extrabold tracking-[0.14em] text-muted uppercase">
              Missing server settings
            </p>
            <EbayEnvVarList envVars={info.missingEnvVars} />
          </div>
        ) : null}
      </div>
    );
  } else if (!connection || connection.status === "disconnected") {
    body = connectPrompt;
  } else if (connection.status === "reconnect_required") {
    body = (
      <div className="space-y-4" data-testid="ebay-reconnect">
        <EbayConnectionIdentity connection={connection} />
        <Notice tone="warning" title="Reconnect your eBay account">
          eBay authorization expired or was revoked. Reconnect your eBay account to keep
          syncing listings and publishing.
        </Notice>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="default">
            <a href={EBAY_OAUTH_START_HREF}>
              <RefreshCw className="size-4" /> Reconnect eBay
            </a>
          </Button>
          {disconnectDialog}
        </div>
      </div>
    );
  } else if (
    connection.status === "connected" ||
    connection.status === "pending_opt_in" ||
    connection.status === "needs_setup"
  ) {
    const paymentPolicies = discovery?.paymentPolicies ?? [];
    const returnPolicies = discovery?.returnPolicies ?? [];
    const fulfillmentPolicies = discovery?.fulfillmentPolicies ?? [];
    const locations = discovery?.locations ?? [];
    body = (
      <div className="space-y-4" data-testid="ebay-connected">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <EbayConnectionIdentity connection={connection} />
          {setupComplete ? (
            <Badge tone="green">Setup complete</Badge>
          ) : connection.status === "pending_opt_in" ? (
            <Badge tone="amber">Policies pending</Badge>
          ) : (
            <Badge tone="amber">Setup needed</Badge>
          )}
        </div>

        {discoveryError ? (
          <Notice tone="danger" compact title="Could not check eBay setup">
            {discoveryError}
          </Notice>
        ) : null}

        {setupComplete ? (
          <div className="space-y-4" data-testid="ebay-connected-complete">
            <dl className="grid gap-3 rounded-2xl border border-line bg-canvas/40 p-4 sm:grid-cols-2">
              <SummaryItem
                label="Payment policy"
                value={policyDisplay(paymentPolicies, connection.paymentPolicyId)}
              />
              <SummaryItem
                label="Return policy"
                value={policyDisplay(returnPolicies, connection.returnPolicyId)}
              />
              <SummaryItem
                label="Shipping policy"
                value={policyDisplay(fulfillmentPolicies, connection.fulfillmentPolicyId)}
              />
              {connection.freeShippingFulfillmentPolicyId ? (
                <SummaryItem
                  label="Free-shipping policy"
                  value={policyDisplay(
                    fulfillmentPolicies,
                    connection.freeShippingFulfillmentPolicyId,
                  )}
                />
              ) : null}
              <SummaryItem
                label="Warehouse location"
                value={locationDisplay(connection, locations)}
              />
            </dl>
            <div className="flex flex-wrap gap-2">
              <EbayRecheckButton
                discovering={discovering}
                onRecheck={() => void handleDiscover()}
              />
              {disconnectDialog}
            </div>
          </div>
        ) : (
          <EbayConnectionSetupPanel
            connection={connection}
            discovery={discovery}
            setupForm={setupForm}
            locationForm={locationForm}
            discovering={discovering}
            saving={saving}
            savingLocation={savingLocation}
            locationError={locationError}
            onSetupFormChange={updateSetupForm}
            onLocationFormChange={updateLocationForm}
            onDiscover={() => void handleDiscover()}
            onSaveSetup={() => void handleSaveSetup()}
            onLocationSubmit={(event) => void handleLocationSubmit(event)}
            disconnectAction={disconnectDialog}
          />
        )}
      </div>
    );
  } else {
    body = connectPrompt;
  }

  return (
    <Card
      data-testid="ebay-connection-card"
      aria-busy={loading || undefined}
      className="scroll-mt-24 overflow-hidden"
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Store className="size-4 text-forest" aria-hidden="true" /> eBay connection
        </CardTitle>
        <CardDescription>
          Connect your eBay seller account to sync listings, manage selling policies, and
          publish directly from FlipKit.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {callbackNotice ? <EbayCallbackNoticeBanner notice={callbackNotice} /> : null}
        {successMessage ? (
          <div data-testid="ebay-success-notice">
            <Notice tone="success" compact role="status">
              {successMessage}
            </Notice>
          </div>
        ) : null}
        {actionError ? (
          <div data-testid="ebay-action-error">
            <Notice tone="danger" compact role="alert">
              {actionError}
            </Notice>
          </div>
        ) : null}
        {body}
      </CardContent>
    </Card>
  );
}
