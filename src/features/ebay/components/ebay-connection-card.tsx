"use client";

import { Link2, Store } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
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
import { Field, Input, Select } from "@/components/ui/input";
import { LoadingStatus } from "@/components/ui/loading-status";
import { Notice } from "@/components/ui/notice";
import { errorMessage } from "@/lib/errors";
import {
  createEbayMerchantLocation,
  discoverEbayConnection,
  disconnectEbayConnection,
  EBAY_BUSINESS_POLICIES_URL,
  EBAY_OAUTH_START_HREF,
  EbayConnectionRequestError,
  getEbayConnection,
  isEbayConnectionSetupComplete,
  updateEbayConnection,
  type EbayConnectionInfo,
} from "../connection-client";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSetupPatch,
  EbayConnectionSummary,
} from "../connection-types";

export type EbayCallbackNotice = {
  tone: "info" | "success" | "warning" | "danger";
  title: string;
  message: string;
};

const CALLBACK_NOTICES: Record<string, [EbayCallbackNotice["tone"], string, string]> = {
  connected: ["success", "eBay connected", "Your eBay seller account is connected."],
  setup: ["info", "eBay connected — finish setup below", "Choose your policies below."],
  declined: ["danger", "eBay authorization was declined", "Try connecting again."],
  config_missing: ["warning", "eBay app setup is incomplete", "Missing server settings."],
};

export function ebayCallbackNotice(code: string): EbayCallbackNotice {
  const fallback: [EbayCallbackNotice["tone"], string, string] = [
    "danger",
    "eBay connection failed",
    "Try connecting again.",
  ];
  const [tone, title, message] = CALLBACK_NOTICES[code] ?? fallback;
  return { tone, title, message };
}

/** Reads the one-time OAuth outcome param after mount and clears it from the URL. */
export function useEbayCallbackNotice(): EbayCallbackNotice | null {
  const [notice, setNotice] = useState<EbayCallbackNotice | null>(null);

  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("ebay")?.trim();
    if (!code) return;
    const url = window.location.pathname + window.location.hash;
    window.history.replaceState(null, "", url);
    // Read after hydration so the server-rendered shell stays stable.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotice(ebayCallbackNotice(code));
  }, []);

  return notice;
}

const SETUP_FIELDS = [
  "fulfillmentPolicyId",
  "freeShippingFulfillmentPolicyId",
  "paymentPolicyId",
  "returnPolicyId",
  "merchantLocationKey",
] as const;
type SetupField = (typeof SETUP_FIELDS)[number];
type SetupForm = Record<SetupField, string>;

type LocationForm = {
  name: string;
  phone: string;
  addressLine1: string;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
};

type PolicyOption = { id: string; name: string; freeShipping?: boolean };
type LocationField = [keyof LocationForm, string, string, number];

const LOCATION_FIELDS: LocationField[] = [
  ["name", "Location name (optional)", "off", 256],
  ["phone", "Phone", "tel", 40],
  ["addressLine1", "Address line 1", "address-line1", 180],
  ["city", "City", "address-level2", 128],
  ["stateOrProvince", "State or province", "address-level1", 128],
  ["postalCode", "Postal code", "postal-code", 32],
  ["country", "Country", "country", 64],
];

const EMPTY_LOCATION = Object.fromEntries(
  LOCATION_FIELDS.map(([key]) => [key, key === "country" ? "US" : ""]),
) as LocationForm;

function setupFormFrom(connection: EbayConnectionSummary | null): SetupForm {
  return Object.fromEntries(
    SETUP_FIELDS.map((field) => [field, connection?.[field] ?? ""]),
  ) as SetupForm;
}

const EMPTY_SETUP = setupFormFrom(null);

export function buildEbaySetupPatch(
  form: SetupForm,
  discovery: EbayConnectionDiscoveryResult | null,
): EbayConnectionSetupPatch {
  if (!discovery) return {};
  const patch: EbayConnectionSetupPatch = {};
  const fields = [
    ["paymentPolicyId", discovery.paymentPolicies.length > 0],
    ["returnPolicyId", discovery.returnPolicies.length > 0],
    ["fulfillmentPolicyId", discovery.fulfillmentPolicies.length > 0],
    [
      "freeShippingFulfillmentPolicyId",
      discovery.fulfillmentPolicies.some((option) => option.freeShipping) ||
        Boolean(discovery.connection.freeShippingFulfillmentPolicyId),
    ],
    ["merchantLocationKey", discovery.locations.length > 0],
  ] as const;
  for (const [key, available] of fields) {
    if (available) patch[key] = form[key] || null;
  }
  return patch;
}

function connectionName(connection: EbayConnectionSummary): string {
  const name = connection.ebayUsername?.trim() || connection.ebayUserId?.trim();
  return name || "eBay account";
}

function policyOptions(options: PolicyOption[]) {
  return options.map((option) => {
    const name = option.name.trim() || option.id;
    return {
      value: option.id,
      label: option.freeShipping ? `${name} (Free shipping)` : name,
    };
  });
}

function SelectField({
  id,
  label,
  placeholder,
  options,
  value,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  placeholder: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <Field label={label} htmlFor={id}>
      <Select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
      >
        <option value="">{placeholder}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
        {value && !options.some((option) => option.value === value) ? (
          <option value={value}>{value} (current)</option>
        ) : null}
      </Select>
    </Field>
  );
}

function EbayConnectionIdentity({ connection }: { connection: EbayConnectionSummary }) {
  const production = connection.environment === "production";
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-bold text-ink">
        Connected as {connectionName(connection)}
      </span>
      <Badge tone={production ? "green" : "amber"}>
        {production ? "Production" : "Sandbox"}
      </Badge>
    </div>
  );
}

export function EbayEnvVarList({ envVars }: { envVars: string[] }) {
  return <p className="mt-2 text-xs break-words text-muted">{envVars.join(", ")}</p>;
}

const reconnectError = (error: unknown) =>
  error instanceof EbayConnectionRequestError && error.code === "EBAY_RECONNECT_REQUIRED";

function updateInfo(
  info: EbayConnectionInfo | null,
  connection: EbayConnectionSummary | null,
  setupComplete = isEbayConnectionSetupComplete(connection),
) {
  return info ? { ...info, connection, setupComplete } : info;
}

function withReconnect(info: EbayConnectionInfo | null) {
  return info?.connection
    ? updateInfo(info, { ...info.connection, status: "reconnect_required" })
    : info;
}

type Pending = "discover" | "setup" | "location" | "disconnect";

export function EbayConnectionCard() {
  const callbackNotice = useEbayCallbackNotice();
  const [info, setInfo] = useState<EbayConnectionInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [discovery, setDiscovery] = useState<EbayConnectionDiscoveryResult | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [setupForm, setSetupForm] = useState<SetupForm>(EMPTY_SETUP);
  const [locationForm, setLocationForm] = useState<LocationForm>(EMPTY_LOCATION);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setError(null);
      setDiscovery(null);
      try {
        const result = await getEbayConnection();
        if (cancelled) return;
        setInfo(result);
        setSetupForm(setupFormFrom(result.connection));
        const status = result.connection?.status;
        if (
          !result.appConfigured ||
          result.setupComplete ||
          (status !== "connected" && status !== "needs_setup")
        ) {
          return;
        }
        setPending("discover");
        const found = await discoverEbayConnection();
        if (cancelled) return;
        setInfo((current) => updateInfo(current, found.connection));
        setDiscovery(found);
        setSetupForm(setupFormFrom(found.connection));
      } catch (loadError) {
        if (!cancelled) {
          if (reconnectError(loadError)) setInfo(withReconnect);
          else setError(errorMessage(loadError, "Could not load your eBay connection."));
        }
      } finally {
        if (!cancelled) {
          setPending(null);
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [reloadKey]);

  const connection = info?.connection ?? null;
  const setupComplete = isEbayConnectionSetupComplete(connection);

  function applyDiscovery(result: EbayConnectionDiscoveryResult) {
    setInfo((current) => updateInfo(current, result.connection));
    setDiscovery(result);
    setSetupForm(setupFormFrom(result.connection));
  }

  async function perform(kind: Pending, action: () => Promise<void>, fallback: string) {
    if (pending) return;
    setPending(kind);
    setError(null);
    try {
      await action();
    } catch (actionError) {
      if (kind === "discover" && reconnectError(actionError)) {
        setInfo(withReconnect);
        setDiscovery(null);
      } else {
        setError(errorMessage(actionError, fallback));
      }
    } finally {
      setPending(null);
    }
  }

  function handleDiscover() {
    void perform(
      "discover",
      async () => {
        applyDiscovery(await discoverEbayConnection());
      },
      "Could not check your eBay connection.",
    );
  }

  function handleSaveSetup() {
    if (!discovery) return;
    const patch = buildEbaySetupPatch(setupForm, discovery);
    if (Object.keys(patch).length === 0) {
      setError(
        "Re-check eBay to load your policies and warehouse location before saving.",
      );
      return;
    }
    void perform(
      "setup",
      async () => {
        const result = await updateEbayConnection(patch);
        setInfo((current) =>
          updateInfo(current, result.connection, result.setupComplete),
        );
        setDiscovery((current) =>
          current ? { ...current, connection: result.connection } : current,
        );
        setSetupForm(setupFormFrom(result.connection));
      },
      "Could not save eBay setup.",
    );
  }

  function handleLocationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = locationForm.name.trim();
    void perform(
      "location",
      async () => {
        applyDiscovery(
          await createEbayMerchantLocation({
            ...locationForm,
            name: name || undefined,
            country: locationForm.country.trim().toUpperCase(),
          }),
        );
        setLocationForm(EMPTY_LOCATION);
      },
      "Could not save your eBay warehouse location.",
    );
  }

  function handleDisconnect() {
    void perform(
      "disconnect",
      async () => {
        await disconnectEbayConnection();
        setInfo((current) => updateInfo(current, null, false));
        setDiscovery(null);
        setSetupForm(EMPTY_SETUP);
        setLocationForm(EMPTY_LOCATION);
      },
      "Could not disconnect your eBay account.",
    );
  }

  const disconnectDialog =
    connection && connection.status !== "disconnected" ? (
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="secondary" disabled={pending !== null}>
            Disconnect
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogTitle>Disconnect eBay account?</AlertDialogTitle>
          <AlertDialogDescription>
            FlipKit will stop syncing listings and publishing to{" "}
            {connectionName(connection)}. You can reconnect at any time.
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancelButton>Cancel</AlertDialogCancelButton>
            <AlertDialogActionButton destructive onClick={handleDisconnect}>
              Disconnect eBay
            </AlertDialogActionButton>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ) : null;

  let body: ReactNode;
  if (loading) {
    body = <LoadingStatus label="Loading eBay connection" />;
  } else if (!info) {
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
        {error}
      </Notice>
    );
  } else if (!info.appConfigured) {
    body = (
      <div className="space-y-3">
        <Notice tone="warning" title="eBay app setup is incomplete on this deployment">
          Add the missing server settings, then redeploy before connecting an eBay
          account.
        </Notice>
        {info.missingEnvVars.length > 0 ? (
          <EbayEnvVarList envVars={info.missingEnvVars} />
        ) : null}
      </div>
    );
  } else if (!connection || connection.status === "disconnected") {
    body = (
      <div className="space-y-3">
        <p className="text-sm text-muted">
          Approve access on eBay to connect your seller account.
        </p>
        <Button asChild>
          <a href={EBAY_OAUTH_START_HREF}>
            <Link2 className="size-4" />
            Connect eBay
          </a>
        </Button>
      </div>
    );
  } else if (connection.status === "reconnect_required") {
    body = (
      <div className="space-y-4">
        <EbayConnectionIdentity connection={connection} />
        <Notice tone="warning" title="Reconnect your eBay account">
          eBay authorization expired or was revoked. Reconnect to keep syncing listings
          and publishing.
        </Notice>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <a href={EBAY_OAUTH_START_HREF}>Reconnect eBay</a>
          </Button>
          {disconnectDialog}
        </div>
      </div>
    );
  } else {
    const paymentPolicies = discovery?.paymentPolicies ?? [];
    const returnPolicies = discovery?.returnPolicies ?? [];
    const fulfillmentPolicies = discovery?.fulfillmentPolicies ?? [];
    const freeShippingPolicies = fulfillmentPolicies.filter(
      (option) => option.freeShipping,
    );
    const locations = discovery?.locations ?? [];
    const missingPolicyType =
      paymentPolicies.length === 0 ||
      returnPolicies.length === 0 ||
      fulfillmentPolicies.length === 0;
    const policyFields: [SetupField, string, string, PolicyOption[]][] = [
      ["paymentPolicyId", "Payment policy", "Select a payment policy", paymentPolicies],
      ["returnPolicyId", "Return policy", "Select a return policy", returnPolicies],
      [
        "fulfillmentPolicyId",
        "Shipping policy (buyer-pays)",
        "Select a shipping policy",
        fulfillmentPolicies,
      ],
    ];
    if (freeShippingPolicies.length > 0 || connection.freeShippingFulfillmentPolicyId) {
      policyFields.push([
        "freeShippingFulfillmentPolicyId",
        "Free-shipping policy (optional)",
        "No free-shipping policy",
        freeShippingPolicies,
      ]);
    }

    body = (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <EbayConnectionIdentity connection={connection} />
          <Badge tone={setupComplete ? "green" : "amber"}>
            {setupComplete ? "Setup complete" : "Setup needed"}
          </Badge>
        </div>

        {setupComplete ? null : (
          <div className="space-y-4">
            {discovery?.message ? (
              <p className="text-xs text-muted">{discovery.message}</p>
            ) : null}
            {pending === "discover" ? (
              <LoadingStatus label="Checking your eBay policies and locations" />
            ) : null}
            {discovery ? (
              <>
                <div className="space-y-4 rounded-2xl border border-line bg-canvas/40 p-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    {policyFields.map(([key, label, placeholder, options]) => (
                      <SelectField
                        key={key}
                        id={`ebay-${key}`}
                        label={label}
                        placeholder={placeholder}
                        options={policyOptions(options)}
                        value={setupForm[key]}
                        onChange={(value) =>
                          setSetupForm((form) => ({ ...form, [key]: value }))
                        }
                        disabled={pending !== null}
                      />
                    ))}
                  </div>
                  {missingPolicyType ? (
                    <p className="text-xs text-muted">
                      Missing a policy? Manage them in{" "}
                      <a
                        href={EBAY_BUSINESS_POLICIES_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-bold text-forest underline underline-offset-4"
                      >
                        eBay Seller Hub → Business policies
                      </a>
                      , then re-check.
                    </p>
                  ) : null}
                </div>

                <div className="space-y-4 rounded-2xl border border-line bg-canvas/40 p-4">
                  {locations.length > 0 ? (
                    <SelectField
                      id="ebay-merchant-location"
                      label="Merchant location"
                      placeholder="Select a warehouse location"
                      options={locations.map((location) => ({
                        value: location.key,
                        label: location.name || location.key,
                      }))}
                      value={setupForm.merchantLocationKey}
                      onChange={(merchantLocationKey) =>
                        setSetupForm((form) => ({ ...form, merchantLocationKey }))
                      }
                      disabled={pending !== null}
                    />
                  ) : connection.merchantLocationKey ? (
                    <p className="text-xs text-muted">
                      Using saved location:{" "}
                      {connection.merchantLocationName || connection.merchantLocationKey}
                    </p>
                  ) : (
                    <form className="space-y-4" onSubmit={handleLocationSubmit}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        {LOCATION_FIELDS.map(([key, label, autoComplete, maxLength]) => (
                          <Field
                            key={key}
                            label={label}
                            htmlFor={`ebay-location-${key}`}
                            className={
                              key === "addressLine1" ? "sm:col-span-2" : undefined
                            }
                          >
                            <Input
                              id={`ebay-location-${key}`}
                              type={key === "phone" ? "tel" : undefined}
                              value={locationForm[key]}
                              onChange={(event) =>
                                setLocationForm((form) => ({
                                  ...form,
                                  [key]: event.target.value,
                                }))
                              }
                              autoComplete={autoComplete}
                              required={key !== "name"}
                              maxLength={maxLength}
                              placeholder={
                                key === "name" ? "FlipKit Warehouse" : undefined
                              }
                              disabled={pending === "location"}
                            />
                          </Field>
                        ))}
                      </div>
                      <Button
                        type="submit"
                        loading={pending === "location"}
                        disabled={pending !== null}
                      >
                        Save warehouse location
                      </Button>
                    </form>
                  )}
                </div>
              </>
            ) : null}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={handleDiscover}
            loading={pending === "discover"}
            disabled={pending !== null}
          >
            Re-check eBay
          </Button>
          {setupComplete ? null : (
            <Button
              variant="default"
              onClick={handleSaveSetup}
              loading={pending === "setup"}
              disabled={pending !== null || !discovery}
            >
              Save setup
            </Button>
          )}
          {disconnectDialog}
        </div>
      </div>
    );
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
        {callbackNotice ? (
          <Notice tone={callbackNotice.tone} compact title={callbackNotice.title}>
            {callbackNotice.message}
          </Notice>
        ) : null}
        {error && info ? (
          <Notice tone="danger" compact title="eBay request failed">
            {error}
          </Notice>
        ) : null}
        {body}
      </CardContent>
    </Card>
  );
}
