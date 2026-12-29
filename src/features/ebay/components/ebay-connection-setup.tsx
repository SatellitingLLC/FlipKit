"use client";

import { ExternalLink, MapPin, RefreshCw, Save } from "lucide-react";
import { useId, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { LoadingStatus } from "@/components/ui/loading-status";
import { Notice } from "@/components/ui/notice";
import { Skeleton } from "@/components/ui/skeleton";
import {
  EBAY_BUSINESS_POLICIES_OPT_IN_URL,
  EBAY_BUSINESS_POLICIES_URL,
} from "../connection-client";
import type {
  EbayConnectionDiscoveryResult,
  EbayConnectionSetupPatch,
  EbayConnectionSummary,
  EbayLocationOption,
  EbayPolicyOption,
} from "../connection-types";

export type EbaySetupForm = {
  fulfillmentPolicyId: string;
  freeShippingFulfillmentPolicyId: string;
  paymentPolicyId: string;
  returnPolicyId: string;
  merchantLocationKey: string;
};

export type EbayLocationForm = {
  name: string;
  phone: string;
  addressLine1: string;
  city: string;
  stateOrProvince: string;
  postalCode: string;
  country: string;
};

export const EMPTY_SETUP_FORM: EbaySetupForm = {
  fulfillmentPolicyId: "",
  freeShippingFulfillmentPolicyId: "",
  paymentPolicyId: "",
  returnPolicyId: "",
  merchantLocationKey: "",
};

export const EMPTY_LOCATION_FORM: EbayLocationForm = {
  name: "",
  phone: "",
  addressLine1: "",
  city: "",
  stateOrProvince: "",
  postalCode: "",
  country: "US",
};

export function formFromSummary(summary: EbayConnectionSummary | null): EbaySetupForm {
  return {
    fulfillmentPolicyId: summary?.fulfillmentPolicyId ?? "",
    freeShippingFulfillmentPolicyId: summary?.freeShippingFulfillmentPolicyId ?? "",
    paymentPolicyId: summary?.paymentPolicyId ?? "",
    returnPolicyId: summary?.returnPolicyId ?? "",
    merchantLocationKey: summary?.merchantLocationKey ?? "",
  };
}

function pickSelection(
  saved: string | null,
  previous: string,
  validIds: string[],
): string {
  if (saved && saved.trim()) return saved;
  if (previous && validIds.includes(previous)) return previous;
  return "";
}

export function formFromDiscovery(
  previous: EbaySetupForm,
  result: EbayConnectionDiscoveryResult,
): EbaySetupForm {
  const summary = result.summary;
  return {
    fulfillmentPolicyId: pickSelection(
      summary.fulfillmentPolicyId,
      previous.fulfillmentPolicyId,
      result.fulfillmentPolicies.map((option) => option.id),
    ),
    freeShippingFulfillmentPolicyId: pickSelection(
      summary.freeShippingFulfillmentPolicyId,
      previous.freeShippingFulfillmentPolicyId,
      result.fulfillmentPolicies
        .filter((option) => option.freeShipping)
        .map((option) => option.id),
    ),
    paymentPolicyId: pickSelection(
      summary.paymentPolicyId,
      previous.paymentPolicyId,
      result.paymentPolicies.map((option) => option.id),
    ),
    returnPolicyId: pickSelection(
      summary.returnPolicyId,
      previous.returnPolicyId,
      result.returnPolicies.map((option) => option.id),
    ),
    merchantLocationKey: pickSelection(
      summary.merchantLocationKey,
      previous.merchantLocationKey,
      result.locations.map((location) => location.key),
    ),
  };
}

export function buildEbaySetupPatch(
  form: EbaySetupForm,
  discovery: EbayConnectionDiscoveryResult | null,
  connection: EbayConnectionSummary | null,
): EbayConnectionSetupPatch {
  const patch: EbayConnectionSetupPatch = {};
  if (!discovery) return patch;

  if (discovery.paymentPolicies.length > 0) {
    patch.paymentPolicyId = form.paymentPolicyId || null;
  }
  if (discovery.returnPolicies.length > 0) {
    patch.returnPolicyId = form.returnPolicyId || null;
  }
  if (discovery.fulfillmentPolicies.length > 0) {
    patch.fulfillmentPolicyId = form.fulfillmentPolicyId || null;
  }
  if (
    discovery.fulfillmentPolicies.some((option) => option.freeShipping) ||
    connection?.freeShippingFulfillmentPolicyId
  ) {
    patch.freeShippingFulfillmentPolicyId = form.freeShippingFulfillmentPolicyId || null;
  }
  if (discovery.locations.length > 0) {
    patch.merchantLocationKey = form.merchantLocationKey || null;
    const selected = discovery.locations.find(
      (location) => location.key === form.merchantLocationKey,
    );
    if (selected) {
      patch.merchantLocationName = selected.name;
    } else if (
      form.merchantLocationKey &&
      form.merchantLocationKey === connection?.merchantLocationKey
    ) {
      patch.merchantLocationName = connection?.merchantLocationName ?? null;
    } else {
      patch.merchantLocationName = null;
    }
  }
  return patch;
}

function formatNameWithKey(name: string | null | undefined, key: string): string {
  return name && name !== key ? `${name} (${key})` : key;
}

export function policyDisplay(options: EbayPolicyOption[], id: string | null): string {
  if (!id) return "Not set";
  const match = options.find((option) => option.id === id);
  return match ? formatNameWithKey(match.name, id) : id;
}

export function locationDisplay(
  connection: EbayConnectionSummary,
  locations: EbayLocationOption[],
): string {
  const key = connection.merchantLocationKey;
  if (!key) return "Not set";
  const match = locations.find((location) => location.key === key);
  const name = match?.name ?? connection.merchantLocationName;
  return formatNameWithKey(name, key);
}

function policyOptionLabel(option: EbayPolicyOption): string {
  const name = option.name.trim() || option.id;
  return option.freeShipping ? `${name} (Free shipping)` : name;
}

type SelectOption = { value: string; label: string };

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
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  const hasSelectedOption = options.some((option) => option.value === value);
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
        {value && !hasSelectedOption ? (
          <option value={value}>{value} (current)</option>
        ) : null}
      </Select>
    </Field>
  );
}

function PolicySelect({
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
  options: EbayPolicyOption[];
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <SelectField
      id={id}
      label={label}
      placeholder={placeholder}
      options={options.map((option) => ({
        value: option.id,
        label: policyOptionLabel(option),
      }))}
      value={value}
      onChange={onChange}
      disabled={disabled}
    />
  );
}

function EbayLocationFormFields({
  fieldId,
  form,
  disabled,
  onChange,
}: {
  fieldId: (name: string) => string;
  form: EbayLocationForm;
  disabled: boolean;
  onChange: (patch: Partial<EbayLocationForm>) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Location name (optional)" htmlFor={fieldId("location-name")}>
        <Input
          id={fieldId("location-name")}
          value={form.name}
          onChange={(event) => onChange({ name: event.target.value })}
          placeholder="FlipKit Warehouse"
          maxLength={256}
          disabled={disabled}
        />
      </Field>
      <Field label="Phone" htmlFor={fieldId("location-phone")}>
        <Input
          id={fieldId("location-phone")}
          type="tel"
          value={form.phone}
          onChange={(event) => onChange({ phone: event.target.value })}
          autoComplete="tel"
          required
          maxLength={40}
          disabled={disabled}
        />
      </Field>
      <Field
        label="Address line 1"
        htmlFor={fieldId("location-address1")}
        className="sm:col-span-2"
      >
        <Input
          id={fieldId("location-address1")}
          value={form.addressLine1}
          onChange={(event) => onChange({ addressLine1: event.target.value })}
          autoComplete="address-line1"
          required
          maxLength={180}
          disabled={disabled}
        />
      </Field>
      <Field label="City" htmlFor={fieldId("location-city")}>
        <Input
          id={fieldId("location-city")}
          value={form.city}
          onChange={(event) => onChange({ city: event.target.value })}
          autoComplete="address-level2"
          required
          maxLength={128}
          disabled={disabled}
        />
      </Field>
      <Field label="State or province" htmlFor={fieldId("location-state")}>
        <Input
          id={fieldId("location-state")}
          value={form.stateOrProvince}
          onChange={(event) => onChange({ stateOrProvince: event.target.value })}
          autoComplete="address-level1"
          required
          maxLength={128}
          disabled={disabled}
        />
      </Field>
      <Field label="Postal code" htmlFor={fieldId("location-postal")}>
        <Input
          id={fieldId("location-postal")}
          value={form.postalCode}
          onChange={(event) => onChange({ postalCode: event.target.value })}
          autoComplete="postal-code"
          required
          maxLength={32}
          disabled={disabled}
        />
      </Field>
      <Field label="Country" htmlFor={fieldId("location-country")}>
        <Input
          id={fieldId("location-country")}
          value={form.country}
          onChange={(event) => onChange({ country: event.target.value })}
          autoComplete="country"
          required
          maxLength={64}
          disabled={disabled}
        />
      </Field>
    </div>
  );
}

export function EbayRecheckButton({
  discovering,
  onRecheck,
}: {
  discovering: boolean;
  onRecheck: () => void;
}) {
  return (
    <Button
      variant="secondary"
      onClick={onRecheck}
      loading={discovering}
      disabled={discovering}
      data-testid="ebay-recheck"
    >
      {!discovering ? <RefreshCw className="size-4" /> : null}
      Re-check eBay
    </Button>
  );
}

export function EbayConnectionSetupPanel({
  connection,
  discovery,
  setupForm,
  locationForm,
  discovering,
  saving,
  savingLocation,
  locationError,
  onSetupFormChange,
  onLocationFormChange,
  onDiscover,
  onSaveSetup,
  onLocationSubmit,
  disconnectAction,
}: {
  connection: EbayConnectionSummary;
  discovery: EbayConnectionDiscoveryResult | null;
  setupForm: EbaySetupForm;
  locationForm: EbayLocationForm;
  discovering: boolean;
  saving: boolean;
  savingLocation: boolean;
  locationError: string | null;
  onSetupFormChange: (patch: Partial<EbaySetupForm>) => void;
  onLocationFormChange: (patch: Partial<EbayLocationForm>) => void;
  onDiscover: () => void;
  onSaveSetup: () => void;
  onLocationSubmit: (event: FormEvent<HTMLFormElement>) => void;
  disconnectAction: ReactNode;
}) {
  const uid = useId();
  const fieldId = (name: string) => `${uid}-${name}`;
  const paymentPolicies = discovery?.paymentPolicies ?? [];
  const returnPolicies = discovery?.returnPolicies ?? [];
  const fulfillmentPolicies = discovery?.fulfillmentPolicies ?? [];
  const freeShippingPolicies = fulfillmentPolicies.filter(
    (option) => option.freeShipping,
  );
  const locations = discovery?.locations ?? [];
  const hasAnyPolicyOptions =
    paymentPolicies.length + returnPolicies.length + fulfillmentPolicies.length > 0;
  const missingPolicyList =
    paymentPolicies.length === 0 ||
    returnPolicies.length === 0 ||
    fulfillmentPolicies.length === 0;
  const showFreeShippingPolicy =
    freeShippingPolicies.length > 0 ||
    Boolean(connection.freeShippingFulfillmentPolicyId);
  const showLocationForm =
    !connection.merchantLocationKey && locations.length === 0 && !discovering;
  const optInPending =
    connection.status === "pending_opt_in" || Boolean(discovery?.optInPending);
  const formDisabled = saving || discovering;

  return (
    <div className="space-y-4" data-testid="ebay-setup">
      {optInPending ? (
        <Notice tone="info" compact title="Selling policies are being enabled">
          eBay is still enabling selling policies for your account. This can take up to 24
          hours. Click Re-check eBay to check again.
        </Notice>
      ) : null}
      {discovery?.eligibilityMessage ? (
        <Notice tone="warning" compact title="eBay seller eligibility">
          {discovery.eligibilityMessage}
        </Notice>
      ) : null}
      {discovery?.setupMessage ? (
        <Notice tone="warning" compact title="eBay setup">
          {discovery.setupMessage}
        </Notice>
      ) : null}
      {!optInPending && !discovery?.eligibilityMessage && !discovery?.setupMessage ? (
        <Notice tone="info" compact title="Finish eBay setup">
          Choose your eBay selling policies and warehouse location below, then click Save
          setup.
        </Notice>
      ) : null}

      {discovering ? (
        <LoadingStatus label="Checking your eBay policies and locations" />
      ) : null}

      {discovery ? (
        <>
          <div className="space-y-4 rounded-2xl border border-line bg-canvas/40 p-4">
            <div>
              <p className="text-[13px] font-bold text-ink">Selling policies</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Choose the policies FlipKit should use when publishing.
              </p>
            </div>
            {!hasAnyPolicyOptions ? (
              <Notice tone="info" compact>
                <p>
                  Create payment, shipping, and return policies in{" "}
                  <a
                    href={EBAY_BUSINESS_POLICIES_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-bold text-forest underline underline-offset-4"
                  >
                    eBay Seller Hub → Business policies
                  </a>
                  , then click Re-check eBay.
                </p>
                {!discovery.eligibilityMessage ? (
                  <p className="mt-1.5">
                    New to business policies?{" "}
                    <a
                      href={EBAY_BUSINESS_POLICIES_OPT_IN_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-bold text-forest underline underline-offset-4"
                    >
                      Opt in on eBay
                      <ExternalLink className="size-3" aria-hidden="true" />
                    </a>
                  </p>
                ) : null}
              </Notice>
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  {paymentPolicies.length > 0 ? (
                    <PolicySelect
                      id={fieldId("payment-policy")}
                      label="Payment policy"
                      placeholder="Select a payment policy"
                      options={paymentPolicies}
                      value={setupForm.paymentPolicyId}
                      onChange={(paymentPolicyId) =>
                        onSetupFormChange({ paymentPolicyId })
                      }
                      disabled={formDisabled}
                    />
                  ) : null}
                  {returnPolicies.length > 0 ? (
                    <PolicySelect
                      id={fieldId("return-policy")}
                      label="Return policy"
                      placeholder="Select a return policy"
                      options={returnPolicies}
                      value={setupForm.returnPolicyId}
                      onChange={(returnPolicyId) => onSetupFormChange({ returnPolicyId })}
                      disabled={formDisabled}
                    />
                  ) : null}
                  {fulfillmentPolicies.length > 0 ? (
                    <PolicySelect
                      id={fieldId("fulfillment-policy")}
                      label="Shipping policy (buyer-pays)"
                      placeholder="Select a shipping policy"
                      options={fulfillmentPolicies}
                      value={setupForm.fulfillmentPolicyId}
                      onChange={(fulfillmentPolicyId) =>
                        onSetupFormChange({ fulfillmentPolicyId })
                      }
                      disabled={formDisabled}
                    />
                  ) : null}
                  {showFreeShippingPolicy ? (
                    <PolicySelect
                      id={fieldId("free-shipping-policy")}
                      label="Free-shipping policy (optional)"
                      placeholder="No free-shipping policy"
                      options={freeShippingPolicies}
                      value={setupForm.freeShippingFulfillmentPolicyId}
                      onChange={(freeShippingFulfillmentPolicyId) =>
                        onSetupFormChange({ freeShippingFulfillmentPolicyId })
                      }
                      disabled={formDisabled}
                    />
                  ) : null}
                </div>
                {missingPolicyList ? (
                  <p className="text-xs leading-relaxed text-muted">
                    Missing a policy? Create payment, shipping, and return policies in{" "}
                    <a
                      href={EBAY_BUSINESS_POLICIES_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-bold text-forest underline underline-offset-4"
                    >
                      eBay Seller Hub → Business policies
                    </a>
                    , then click Re-check eBay.
                  </p>
                ) : null}
              </>
            )}
          </div>

          <div className="space-y-4 rounded-2xl border border-line bg-canvas/40 p-4">
            <div>
              <p className="flex items-center gap-2 text-[13px] font-bold text-ink">
                <MapPin className="size-4 text-forest" aria-hidden="true" />
                Warehouse location
              </p>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                FlipKit uses this location for shipping and fulfillment.
              </p>
            </div>
            {locations.length > 0 ? (
              <SelectField
                id={fieldId("merchant-location")}
                label="Merchant location"
                placeholder="Select a warehouse location"
                options={locations.map((location) => ({
                  value: location.key,
                  label: formatNameWithKey(location.name, location.key),
                }))}
                value={setupForm.merchantLocationKey}
                onChange={(merchantLocationKey) =>
                  onSetupFormChange({ merchantLocationKey })
                }
                disabled={formDisabled}
              />
            ) : connection.merchantLocationKey ? (
              <p className="text-xs leading-relaxed text-muted">
                Using saved warehouse location:{" "}
                <span className="font-semibold text-ink">
                  {locationDisplay(connection, locations)}
                </span>
              </p>
            ) : showLocationForm ? (
              <form
                className="space-y-4"
                onSubmit={onLocationSubmit}
                data-testid="ebay-location-form"
              >
                <p className="text-xs leading-relaxed text-muted">
                  No eBay warehouse location was found. Add one so FlipKit can calculate
                  shipping and publish listings.
                </p>
                <EbayLocationFormFields
                  fieldId={fieldId}
                  form={locationForm}
                  disabled={savingLocation}
                  onChange={onLocationFormChange}
                />
                {locationError ? (
                  <div data-testid="ebay-location-error">
                    <Notice tone="danger" role="alert" compact>
                      {locationError}
                    </Notice>
                  </div>
                ) : null}
                <Button
                  type="submit"
                  loading={savingLocation}
                  disabled={savingLocation}
                  data-testid="ebay-save-location"
                >
                  {!savingLocation ? (
                    <MapPin className="size-4" aria-hidden="true" />
                  ) : null}
                  Save warehouse location
                </Button>
              </form>
            ) : null}
          </div>
        </>
      ) : discovering ? (
        <div className="space-y-3" aria-hidden="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-28 w-full" />
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <EbayRecheckButton discovering={discovering} onRecheck={onDiscover} />
        <Button
          variant="default"
          onClick={onSaveSetup}
          loading={saving}
          disabled={saving || discovering || !discovery}
          data-testid="ebay-save-setup"
        >
          {!saving ? <Save className="size-4" /> : null}
          Save setup
        </Button>
        {disconnectAction}
      </div>
    </div>
  );
}
